"""Browser OAuth for Google Device Access and North American Tesla Fleet accounts."""
import json
from pathlib import Path
import time
from urllib.parse import urlencode, urlsplit

import aiohttp
import env_store

from integration_setup import field, SetupError


def _tesla(session, params):
    from tesla_fleet_api import TeslaFleetOAuth
    return TeslaFleetOAuth(session, region="na", **params)


async def _register(api, params, domain):
    from tesla_fleet_api.const import Scope
    import tesla_tools
    key = Path(tesla_tools._KEY)
    public = key.parent.parent / "tesla_wellknown/.well-known/appspecific/com.tesla.3p.public-key.pem"
    key.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if public.exists() and not key.exists():
        raise SetupError("Restore the host’s original Tesla signing key before linking.")
    await api.get_private_key(str(key))
    key.chmod(0o600)
    public.parent.mkdir(parents=True, exist_ok=True)
    if public.exists():
        if public.read_text().strip() != api.public_pem.strip():
            raise SetupError("The host’s Tesla keys don’t match. Restore the original pair.")
    else:
        public.write_text(api.public_pem)
    token = await api.partner_login(params["client_id"], params["client_secret"],
                                    [Scope.OPENID, Scope.VEHICLE_DEVICE_DATA, Scope.VEHICLE_CMDS])
    api._access_token = token["access_token"]
    api.expires = int(time.time()) + int(token.get("expires_in", 28800))
    try:
        await api.partner.register(domain)
    except Exception:
        # Existing partners may reject a second registration.
        await api.partner.public_key(domain)


def credentials(name):
    prefix = name.upper()
    params = {"client_id": env_store.get(prefix + "_CLIENT_ID"),
              "client_secret": env_store.get(prefix + "_CLIENT_SECRET")}
    if name == "nest":
        params["project"] = env_store.get("NEST_PROJECT_ID")
    return params if all(params.values()) else None


async def start(name, data, redirect, state):
    if data.get("reuse") is True:
        data = credentials(name) or {}
    params = {"client_id": field(data, "client_id", r"[a-zA-Z0-9._-]+"),
              "client_secret": field(data, "client_secret"), "redirect_uri": redirect}
    if name == "nest":
        project = field(data, "project", r"[a-zA-Z0-9_-]+")
        query = urlencode({"client_id": params["client_id"], "redirect_uri": redirect,
                           "response_type": "code", "access_type": "offline", "prompt": "consent",
                           "state": state, "scope": "https://www.googleapis.com/auth/sdm.service"})
        url = f"https://nestservices.google.com/partnerconnections/{project}/auth?{query}"
        return url, (params, project)
    if not redirect.startswith("https://"):
        raise SetupError("Connect Tesla from your signed-in public HTTPS address.")
    from tesla_fleet_api.const import Scope
    domain = urlsplit(redirect).hostname
    async with aiohttp.ClientSession() as session:
        api = _tesla(session, params)
        await _register(api, params, domain)
        scopes = [Scope.OPENID, Scope.OFFLINE_ACCESS, Scope.USER_DATA, Scope.VEHICLE_DEVICE_DATA,
                  Scope.VEHICLE_LOCATION, Scope.VEHICLE_CMDS, Scope.VEHICLE_CHARGING_CMDS]
        return api.get_login_url(scopes, state=state), (params, domain)


async def finish(name, context, code):
    if not code:
        raise SetupError("Sign-in was canceled. Your settings haven’t changed.")
    params, account = context
    async with aiohttp.ClientSession() as session:
        if name == "tesla":
            api = _tesla(session, params)
            await api.get_refresh_token(code)
            products = (await api.products())["response"]
            token = json.dumps({"access_token": api._access_token, "refresh_token": api.refresh_token,
                                "expires": api.expires})
            return [(p.get("display_name") or "Car · " + p["vin"][-4:], {
                "TESLA_TOKEN_JSON": token, "TESLA_CLIENT_ID": params["client_id"],
                "TESLA_CLIENT_SECRET": params["client_secret"], "TESLA_DOMAIN": account,
                "TESLA_REDIRECT_URI": params["redirect_uri"], "TESLA_VIN": p["vin"]})
                for p in products if p.get("vin")]
        async with session.post("https://oauth2.googleapis.com/token",
                                data={**params, "code": code, "grant_type": "authorization_code"}) as r:
            token = await r.json()
        if not token.get("refresh_token"):
            raise SetupError("Google didn’t grant offline access. Check the project and authorize again.")
        url = f"https://smartdevicemanagement.googleapis.com/v1/enterprises/{account}/devices"
        async with session.get(url, headers={"Authorization": "Bearer " + token["access_token"]}) as r:
            r.raise_for_status()
            devices = (await r.json()).get("devices", [])
        return [(next((p["displayName"] for p in d.get("parentRelations", []) if p.get("displayName")),
                      "Thermostat · " + d["name"][-4:]), {
            "NEST_PROJECT_ID": account, "NEST_CLIENT_ID": params["client_id"],
            "NEST_CLIENT_SECRET": params["client_secret"], "NEST_REFRESH_TOKEN": token["refresh_token"],
            "NEST_DEVICE_ID": d["name"].split("/")[-1]})
            for d in devices if d.get("type") == "sdm.devices.types.THERMOSTAT"]
