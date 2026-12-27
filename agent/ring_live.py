"""Ring onboarding, camera discovery and WebRTC signaling behind the web app's /live route."""
import asyncio
from collections import deque
import logging
import os
from pathlib import Path
import time
from urllib.parse import urlsplit
import uuid

from aiohttp import web, WSMsgType
from dotenv import load_dotenv
from ring_doorbell.exceptions import AuthenticationError, Requires2FAError
from ring_doorbell.webrtcstream import RingWebRtcMessage

import integration_web
import ring_account
import ring_auth
import ring_tools

_log = logging.getLogger("ring_live")
_VIEWERS = web.AppKey("viewers", set)
_SIGNINS = web.AppKey("signins", deque)
_CHANGE = web.AppKey("change", asyncio.Lock)
_LOCAL = {"localhost", "127.0.0.1", "::1"}


@web.middleware
async def _browser(request, handler):
    # Public requests have already passed Caddy's session check. Local Vite
    # and the static dev server call the loopback broker across ports.
    origin = request.headers.get("Origin", "")
    host = request.host
    local = urlsplit("//" + host).hostname in _LOCAL
    dev = local and origin in {f"http://{h}:{p}" for h in ("localhost", "127.0.0.1")
                               for p in (8000, 5173)}
    if origin and not (dev or origin == f"https://{host}" or (local and origin == f"http://{host}")):
        raise web.HTTPForbidden()
    if (request.path == "/live/ws" or request.method == "POST") and not origin:
        raise web.HTTPForbidden()
    setup = request.path.startswith("/live/integrations")
    callback = request.method == "GET" and request.path == integration_web.CALLBACK
    header = "integrations" if setup else "cameras"
    if (request.method != "OPTIONS" and request.path != "/live/ws" and not callback
            and request.headers.get("X-Kronik") != header):
        raise web.HTTPForbidden()
    response = await handler(request)
    if not response.prepared:
        response.headers["Cache-Control"] = "private, no-store"
        if dev:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
    return response


async def _options(request):
    return web.Response(headers={"Access-Control-Allow-Methods": "GET, POST",
                                 "Access-Control-Allow-Headers": "Content-Type, X-Kronik"})


async def _devices(request):
    account = ring_account.settings()
    if not ring_account.enabled() or not account["RING_TOKEN_JSON"]:
        return web.json_response({"status": "disconnected", "cameras": [],
                                  "descriptions": ring_tools.vision_enabled()})
    try:
        cams = await asyncio.wait_for(
            ring_tools.cameras(refresh=request.query.get("refresh") == "1"), 15)
        devices = [{"id": str(c.id), "name": c.name or "Ring camera"} for c in cams]
        return web.json_response({"status": "connected", "cameras": devices})
    except AuthenticationError:
        return web.json_response({"status": "expired", "cameras": [],
                                  "descriptions": ring_tools.vision_enabled()})
    except Exception as exc:
        _log.warning("Ring discovery failed (%s)", type(exc).__name__)
        return web.json_response({"error": "Ring is unavailable. Try refreshing."}, status=503)


async def _account(request):
    if request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()
    try:
        body = await request.json()
    except (ValueError, UnicodeError):
        raise web.HTTPBadRequest()
    if not isinstance(body, dict):
        raise web.HTTPBadRequest()
    async with request.app[_CHANGE]:
        if request.path == "/live/disconnect":
            ring_account.replace(None)
        else:
            email, password, code = (body.get(k, "") for k in ("email", "password", "code"))
            if not all(isinstance(v, str) for v in (email, password, code)) or not email.strip() or not password:
                return web.json_response({"error": "Enter your Ring email and password."}, status=400)
            attempts = request.app[_SIGNINS]
            if len(attempts) == attempts.maxlen and time.monotonic() - attempts[0] < 60:
                return web.json_response({"error": "Wait a minute before trying again."}, status=429)
            attempts.append(time.monotonic())
            try:
                await asyncio.wait_for(ring_auth.login(email.strip(), password, code.strip() or None), 25)
            except Requires2FAError:
                if not code:
                    return web.json_response({"status": "verification"})
                return web.json_response({"error": "Check your code or request another."}, status=400)
            except AuthenticationError:
                message = "Check your verification code." if code else "Check your Ring email and password."
                return web.json_response({"error": message}, status=400)
            except Exception as exc:
                _log.warning("Ring connection failed (%s)", type(exc).__name__)
                return web.json_response({"error": "Couldn’t connect to Ring. Try again."}, status=503)
        # No stream from the previous account may outlive a relink.
        for ws in list(request.app[_VIEWERS]):
            await ws.close()
        await ring_tools.close_session()
    return web.json_response({"status": "ok"})


async def _ws(request):
    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=128 * 1024)
    await ws.prepare(request)
    request.app[_VIEWERS].add(ws)
    try:
        camera = await asyncio.wait_for(ring_tools.camera_by_id(request.query.get("id", "")), 15)
        if not camera:
            await ws.send_json({"type": "error", "message": "Camera not found. Refresh the list."})
        else:
            await _stream(ws, camera)
    except AuthenticationError:
        if not ws.closed:
            await ws.send_json({"type": "error", "message": ring_tools.RELINK})
    except Exception as exc:
        _log.warning("Live view stopped (%s)", type(exc).__name__)
        if not ws.closed:
            await ws.send_json({"type": "error", "message": "Couldn’t start this camera. Try again."})
    finally:
        request.app[_VIEWERS].discard(ws)
        await ws.close()
    return ws


async def _stream(ws, cam):
    # The camera owns both ICE discovery and the session. Send the settings
    # over this socket so the browser can't accidentally negotiate with another device.
    servers = cam.get_ice_servers()
    await ws.send_json({"type": "ready", "iceServers": [{"urls": servers}] if servers else []})
    session_id = uuid.uuid4().hex
    outbox = asyncio.Queue()
    started = False

    def on_message(msg: RingWebRtcMessage):
        if msg.answer is not None:
            outbox.put_nowait({"type": "answer", "sdp": msg.answer})
        elif msg.candidate is not None:
            outbox.put_nowait({"type": "ice", "candidate": msg.candidate,
                               "sdpMLineIndex": msg.sdp_m_line_index or 0})
        elif msg.error_code is not None or msg.error_message:
            outbox.put_nowait({"type": "error", "message": "Ring ended this live view."})

    async def send_updates():
        try:
            while not ws.closed:
                try:
                    item = await asyncio.wait_for(outbox.get(), timeout=30)
                except asyncio.TimeoutError:
                    if started:
                        await cam.keep_alive_webrtc_stream(session_id)
                    continue
                await ws.send_json(item)
                if item["type"] == "error":
                    break
        except Exception:
            pass
        if not ws.closed:
            await ws.close()

    pump = asyncio.create_task(send_updates())
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                break
            data = msg.json()
            if data["type"] == "offer" and not started:
                started = True
                await asyncio.wait_for(
                    cam.generate_async_webrtc_stream(data["sdp"], session_id, on_message), 15)
            elif data["type"] == "ice" and started:
                try:
                    await cam.on_webrtc_candidate(
                        session_id, data["candidate"], int(data.get("sdpMLineIndex") or 0))
                except Exception as exc:
                    # Candidates can arrive after negotiation or while the peer is closing.
                    _log.debug("Skipped ICE candidate (%s)", type(exc).__name__)
            elif data["type"] == "stop":
                break
    finally:
        pump.cancel()
        await asyncio.gather(pump, return_exceptions=True)
        if started:
            await cam.close_webrtc_stream(session_id)


def create_app():
    app = web.Application(middlewares=[_browser], client_max_size=8192)
    app[_VIEWERS] = set()
    app[_CHANGE] = asyncio.Lock()
    app[_SIGNINS] = deque(maxlen=8)
    integration_web.install(app, _options)
    app.add_routes([web.get("/live/cameras", _devices),
                    web.post("/live/connect", _account),
                    web.post("/live/disconnect", _account),
                    web.get("/live/ws", _ws),
                    web.options("/live/{path}", _options)])
    return app


if __name__ == "__main__":
    load_dotenv(Path(__file__).with_name(".env.local"))
    logging.basicConfig(level=logging.INFO)
    web.run_app(create_app(), host=os.getenv("RING_BIND", "127.0.0.1"), port=8791, access_log=None)
