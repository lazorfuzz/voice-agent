"""Household integration setup on the existing same-origin live broker."""
import asyncio
import logging
import os
import secrets
import sys
from urllib.parse import urlsplit

from aiohttp import web

import config
import env_store
import integration_oauth as oauth
import integration_setup as setup
from integration_setup import SetupError
from web_session import valid_session

CALLBACK = "/live/integrations/callback"
_PENDING = web.AppKey("pending_setup", dict)
_LOCKS = web.AppKey("setup_locks", dict)
# The browser can neither request arbitrary settings nor choose persistence keys.
_MANAGED = {
    "wiz": "LIGHTS LAMPS", "tv": "HOST", "roomba": "BLID PASSWORD IP",
    "petlibro": "EMAIL PWD_MD5 COUNTRY TOKEN DEVICE_SN",
    "nest": "PROJECT_ID CLIENT_ID CLIENT_SECRET REFRESH_TOKEN DEVICE_ID",
    "tesla": "CLIENT_ID CLIENT_SECRET DOMAIN REDIRECT_URI TOKEN_JSON VIN",
    "imessage": "ALLOW TO START_ROW", "opencode": "", "doordash": "",
}
_ERRORS = {
    "tv": "Check that the TV is awake, on this network and showing a fresh pairing code.",
    "wiz": "Check that local communication is on in the WiZ app and try again.",
    "nest": "Check the Device Access project, OAuth credentials and redirect URL.",
    "tesla": "Check your Fleet API app, domain, public key and redirect URL.",
    "petlibro": "Check your US PetLibro email and password and try again.",
    "roomba": "Check the iRobot login and local IP. Close the iRobot app and try again.",
    "doordash": "Check the DoorDash CLI and sign in again on the host.",
}


def _authorized(request):
    # The LAN site is otherwise open. Never let a LAN visitor edit the
    # iMessage allowlist, enable purchases, or link an account.
    local = (request.remote in ("127.0.0.1", "::1") and "X-Forwarded-For" not in request.headers
             and urlsplit("//" + request.host).hostname in ("localhost", "127.0.0.1", "::1"))
    if local:
        return True
    if (os.getenv("KRONIK_SETUP_PROXY") == "1" and request.headers.get("X-Kronik-Local") == "1"
            and urlsplit("//" + request.host).hostname in ("localhost", "127.0.0.1", "::1")):
        return True
    return valid_session(request.headers.get("Cookie"), os.getenv("WEB_AUTH_SECRET", ""))


def _redirect(request):
    local = urlsplit("//" + request.host).hostname in ("localhost", "127.0.0.1", "::1")
    return ("http://" if local else "https://") + request.host + CALLBACK


def _result(**data):
    return web.json_response({"status": "ok", **data})


def _error(message, status=400):
    return web.json_response({"error": message}, status=status)


async def overview(request):
    if not _authorized(request):
        if os.getenv("KRONIK_SETUP_PROXY") == "1":
            return _error("Open the host’s private setup page on localhost (default port 8081).", 403)
        return _error("Open the signed-in Kronik site or localhost on the host to manage integrations.", 403)
    import wiz_tools
    import tv_tools
    import opencode_setup
    import doordash_tools
    enabled = sorted(config.enabled_integrations())
    if env_store.get("IMESSAGE_ALLOW"):
        enabled.append("imessage")
    return _result(enabled=enabled, callback=_redirect(request),
                   reusable=[name for name in ("nest", "tesla") if oauth.credentials(name)],
                   tvHost=tv_tools._remote_host() if "tv" in enabled else "",
                   lights=[{"name": n, "mac": m} for n, m in wiz_tools.lights()],
                   mac=sys.platform == "darwin", opencode=bool(opencode_setup.binary()),
                   doordash=os.access(doordash_tools._binary(), os.X_OK))


def _expire(pending, ticket):
    step = pending.pop(ticket, None)
    if step:
        step["timer"].cancel()
        if remote := step.get("remote"):
            remote.disconnect()


def _hold(request, name, link, status, **values):
    pending = request.app[_PENDING]
    if len(pending) >= 16:
        _expire(pending, next(iter(pending)))
    ticket = secrets.token_urlsafe()
    timer = asyncio.get_running_loop().call_later(180 if status == "pin" else 600, _expire, pending, ticket)
    pending[ticket] = dict(name=name, link=link, status=status, timer=timer, **values)
    return {"status": status, "ticket": ticket}


async def callback(request):
    # Only the original tab has the separate, one-use ticket for exchange.
    state = request.query.get("state", "")
    if _authorized(request) and state:
        for step in request.app[_PENDING].values():
            if step.get("state") == state and step["redirect"] == _redirect(request):
                del step["state"]
                step["code"] = request.query.get("code")
                return web.Response(status=303, headers={"Location": step["origin"] + "/#finish-link",
                                                         "Referrer-Policy": "no-referrer"})
    return web.Response(text="This setup link expired. Return to Kronik Settings and try again.", status=400)


def _save(name, changes, link):
    prefix = name.upper() + "_"
    keys = {prefix + k for k in _MANAGED[name].split()}
    if changes is not None and set(changes) != keys:
        raise RuntimeError("Unexpected integration settings")
    values = changes if changes is not None else dict.fromkeys(keys, "")
    flag = {} if name == "imessage" else {config.INTEGRATIONS[name]["flag"]: str(changes is not None).lower()}
    revision = prefix + "LINK_ID"
    if not env_store.save({**values, **flag, revision: secrets.token_hex(16)}, expected={revision: link}):
        raise SetupError("Another user changed this connection. Reopen Integrations and try again.")
    return _result()


def _choices(request, name, link, choices):
    if not choices:
        raise SetupError("No compatible devices found. Check that you’ve granted access to the right account.")
    return _result(**_hold(request, name, link, "choose", choices=choices),
                   choices=[label for label, _ in choices])


async def _operate(request, name, action, data):
    link = env_store.get(name.upper() + "_LINK_ID")
    if action == "disconnect":
        return _save(name, None, link)
    if action == "discover" and name in ("wiz", "tv"):
        return _result(devices=await asyncio.to_thread(setup.discover, name))
    if action in ("pin", "choose", "authorize", "cancel"):
        ticket = setup.field(data, "ticket")
        pending = request.app[_PENDING]
        step = pending.get(ticket)
        if not step or step["name"] != name or step["link"] != link:
            raise SetupError("This setup expired. Start again.")
        if action == "cancel":
            _expire(pending, ticket)
            return _result()
        if step["status"] != action:
            raise SetupError("Unexpected setup step.")
        pending.pop(ticket)
        step["timer"].cancel()
        if action == "authorize":
            choices = await oauth.finish(name, step["context"], step.get("code"))
            return _choices(request, name, link, choices)
        if action == "pin":
            remote = step["remote"]
            try:
                await remote.async_finish_pairing(setup.field(data, "pin", "[0-9a-fA-F]{6}"))
                await remote.async_connect()
            finally:
                remote.disconnect()
            return _save(name, {"TV_HOST": step["host"]}, link)
        index = data.get("index")
        if type(index) is not int or not 0 <= index < len(step["choices"]):
            raise SetupError("Pick a device from the list.")
        changes = step["choices"][index][1]
        if name == "roomba":
            await asyncio.to_thread(setup.verify_robot, changes)
        return _save(name, changes, link)
    if action == "adb" and name == "tv" and config.is_enabled("tv"):
        import tv_tools
        if not await asyncio.to_thread(tv_tools.adb_available):
            raise SetupError("Allow debugging on the TV, then check again. The host needs Android platform tools.")
        return _result()
    if action != "connect":
        raise SetupError("Unknown setup action.")
    if name in ("imessage", "doordash", "opencode") and data.get("confirm") is not True:
        raise SetupError("Confirm the permissions first.")
    if name in ("tesla", "nest"):
        state = secrets.token_urlsafe()
        redirect = _redirect(request)
        url, context = await oauth.start(name, data, redirect, state)
        return _result(**_hold(request, name, link, "authorize", state=state, context=context,
                               redirect=redirect, origin=request.headers["Origin"]), url=url)
    if name in ("roomba", "petlibro"):
        return _choices(request, name, link, await setup.appliances(name, data))
    if name == "tv":
        host = setup.local_ip(data)
        remote = await setup.pair(host)
        return _result(**_hold(request, name, link, "pin", remote=remote, host=host))
    if name == "wiz":
        return _save(name, setup.lights(data), link)
    if name == "imessage":
        result = _save(name, await asyncio.to_thread(setup.messages, data), link)
        await setup.start_messages()
        return result
    if name == "opencode":
        import opencode_setup
        await asyncio.to_thread(opencode_setup.configure)
    if name == "doordash":
        await setup.doordash(data.get("login") is True)
    return _save(name, {}, link)


async def operate(request):
    if not _authorized(request):
        return _error("Sign in to manage integrations.", 403)
    name, action = request.match_info["name"], request.match_info["action"]
    if name not in _MANAGED or request.content_type != "application/json":
        return _error("Invalid setup request.")
    try:
        data = await request.json()
        if not isinstance(data, dict):
            return _error("Invalid setup request.")
        lock = request.app[_LOCKS][name]
        if lock.locked():
            return _error("Setup is already in progress.", 409)
        async with lock, asyncio.timeout(150 if name == "doordash" else 45):
            return await _operate(request, name, action, data)
    except SetupError as exc:
        return _error(str(exc))
    except TimeoutError:
        return _error("Connection timed out. Check the device or account and try again.")
    except Exception as exc:
        logging.warning("Integration setup failed: %s %s", name, type(exc).__name__)
        return _error(_ERRORS.get(name, "Couldn’t save these settings. Check the host and try again."))


async def _cleanup(app):
    for ticket in list(app[_PENDING]):
        _expire(app[_PENDING], ticket)


def install(app, options):
    app[_PENDING] = {}
    app[_LOCKS] = {name: asyncio.Lock() for name in _MANAGED}
    app.on_cleanup.append(_cleanup)
    app.add_routes([web.get("/live/integrations", overview), web.get(CALLBACK, callback),
                    web.post("/live/integrations/{name}/{action}", operate),
                    web.options("/live/integrations/{name}/{action}", options)])
