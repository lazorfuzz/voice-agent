"""Household account and WebRTC behavior with isolated account files and fake Ring devices."""
import asyncio
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

from aiohttp.test_utils import TestClient, TestServer
from ring_doorbell.exceptions import AuthenticationError, Requires2FAError
from ring_doorbell.webrtcstream import RingWebRtcMessage

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import config
import ring_account
import ring_auth
import ring_live
import ring_tools


class CameraSetup(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / ".env.local"
        self.path.write_text("RING_ENABLED=false\nOTHER_SETTING=unrelated\n")
        self.enterContext(patch.object(ring_account, "_PATH", self.path))
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.client = TestClient(TestServer(ring_live.create_app()))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": "http://localhost:8000", "X-Kronik": "cameras"}

    async def test_credentials_only_become_active_after_verification(self):
        auth = AsyncMock()
        auth.async_fetch_token.side_effect = [
            Requires2FAError(), AuthenticationError("bad verification"),
            {"access_token": "demo-access", "refresh_token": "demo-refresh"},
        ]
        before = self.path.read_text()
        params = {"email": "user@example.test", "password": "sent-only-once-per-step"}
        with patch.object(ring_auth, "Auth", return_value=auth):
            first = await self.client.post("/live/connect", json=params, headers=self.headers)
            self.assertEqual((await first.json())["status"], "verification")
            self.assertEqual(first.headers["Cache-Control"], "private, no-store")
            retry = await self.client.post("/live/connect", json={**params, "code": "111111"}, headers=self.headers)
            self.assertEqual(retry.status, 400)
            self.assertEqual(self.path.read_text(), before)
            complete = await self.client.post("/live/connect", json={**params, "code": "654321"}, headers=self.headers)
            self.assertEqual(await complete.json(), {"status": "ok"})
            auth.async_fetch_token.assert_awaited_with(params["email"], params["password"], "654321")
        self.assertTrue(config.is_enabled("ring"))
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        text = self.path.read_text()
        self.assertIn("OTHER_SETTING=unrelated", text)
        for secret in (*params.values(), "654321"):
            self.assertNotIn(secret, text)
        previous = ring_account.settings()["RING_LINK_ID"]
        await self.client.post("/live/disconnect", json={}, headers=self.headers)
        ring_account.refresh(previous, {"access_token": "late"})
        self.assertFalse(config.is_enabled("ring"))
        self.assertEqual(ring_account.settings()["RING_TOKEN_JSON"], "")

    async def test_origins_and_form_posts_cannot_change_the_household(self):
        before = self.path.read_text()
        for origin in ("https://other.example", "null", ""):
            res = await self.client.post("/live/disconnect", json={}, headers={**self.headers, "Origin": origin})
            self.assertEqual(res.status, 403)
        res = await self.client.post("/live/disconnect", data="{}", headers=self.headers)
        self.assertEqual(res.status, 415)
        self.assertEqual(self.path.read_text(), before)

    async def test_expired_session_returns_reconnect_state(self):
        ring_account.replace({"access_token": "old"})
        with patch.object(ring_tools, "cameras", side_effect=AuthenticationError("private")):
            data = await self.client.get("/live/cameras", headers=self.headers)
            self.assertEqual(await data.json(), {"status": "expired", "cameras": [], "descriptions": False})

    async def test_duplicate_names_and_stale_ids_do_not_open_the_wrong_feed(self):
        ring_account.replace({"access_token": "demo"})
        first, second = Mock(), Mock()
        for i, cam in enumerate([first, second], start=1):
            cam.id, cam.name = i, "Door"
            cam.get_ice_servers.return_value = ["stun:demo.invalid"]
            cam.close_webrtc_stream = AsyncMock()
        async def start(offer, session, callback):
            callback(RingWebRtcMessage(answer="answer"))
        second.generate_async_webrtc_stream = AsyncMock(side_effect=start)
        with patch.object(ring_tools, "cameras", return_value=[first, second]):
            data = await self.client.get("/live/cameras", headers=self.headers)
            self.assertEqual((await data.json())["cameras"], [
                {"id": "1", "name": "Door"}, {"id": "2", "name": "Door"}])
            async with self.client.ws_connect("/live/ws?id=3", headers=self.headers) as stale:
                self.assertEqual((await stale.receive_json())["type"], "error")
            async with self.client.ws_connect("/live/ws?id=2", headers=self.headers) as ws:
                ready = await ws.receive_json()
                self.assertEqual(ready["iceServers"][0]["urls"], ["stun:demo.invalid"])
                await ws.send_json({"type": "offer", "sdp": "offer"})
                self.assertEqual(await ws.receive_json(timeout=2), {"type": "answer", "sdp": "answer"})
                await ws.send_json({"type": "stop"})
                await asyncio.wait_for(ws.receive(), 2)
            first.generate_async_webrtc_stream.assert_not_called()
            second.close_webrtc_stream.assert_awaited_once()
