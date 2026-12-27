"""Real HTTP setup flows with isolated host settings and simulated providers."""
import hashlib
import hmac
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, Mock, patch
from urllib.parse import urlsplit, parse_qs

from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import automations
import config
import env_store
import integration_oauth as oauth
import integration_setup as setup
import integration_web as api
import petlibro_tools as feeder
import ring_account
import ring_live
import tv_tools
import wiz_tools


class IntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / ".env.local"
        self.before = "RING_ENABLED=true\nRING_TOKEN_JSON=hidden\nOTHER=keep\n"
        self.path.write_text(self.before)
        self.enterContext(patch.object(env_store, "PATH", self.path))
        self.enterContext(patch.object(ring_account, "_PATH", self.path))
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.client = TestClient(TestServer(ring_live.create_app()))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": "http://localhost:8000", "X-Kronik": "integrations"}

    async def post(self, path, expected=200, **data):
        response = await self.client.post("/live/integrations/" + path, json=data, headers=self.headers)
        body = await response.json()
        self.assertEqual(response.status, expected, body)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return body

    async def test_registry_and_management_boundary(self):
        self.assertEqual(set(api._MANAGED) - {"imessage"}, set(config.INTEGRATIONS) - {"ring"})
        url = "/live/integrations"
        for headers in ({}, {"X-Kronik": "cameras"}, {**self.headers, "Origin": "https://other.test"},
                        {**self.headers, "X-Forwarded-For": "192.168.1.12"}):
            res = await self.client.get(url, headers=headers)
            self.assertEqual(res.status, 403)
        forwarded = {"Host": "home.test", "Origin": "https://home.test", "X-Kronik": "integrations"}
        os.environ["WEB_AUTH_SECRET"] = "demo"
        exp = str(int(time.time()) + 120)
        sig = hmac.new(b"demo", exp.encode(), hashlib.sha256).hexdigest()
        forwarded["Cookie"] = f"kronik_session={exp}.{sig}"
        res = await self.client.get(url, headers=forwarded)
        self.assertEqual(res.status, 200)
        self.assertEqual((await res.json())["callback"], "https://home.test" + api.CALLBACK)
        self.assertNotIn("hidden", await res.text())
        res = await self.client.options(url + "/wiz/connect", headers=self.headers)
        self.assertEqual(res.headers["Access-Control-Allow-Origin"], self.headers["Origin"])
        await self.post("anything/connect", 400)
        self.assertEqual(self.path.read_text(), self.before)

    async def test_lights_refresh_for_existing_worker_and_scheduler(self):
        self.enterContext(patch.object(wiz_tools, "_link", ""))
        self.enterContext(patch.object(wiz_tools, "_LIGHTS", []))
        bulb = {"name": "Desk", "mac": "01:02:03:04:05:06"}
        await self.post("wiz/connect", 400, lights=[bulb, bulb])
        await self.post("wiz/connect", 400, lights=[{**bulb, "name": "Desk\nOPENCODE_ENABLED=true"}])
        self.assertEqual(self.path.read_text(), self.before)
        await self.post("wiz/connect", lights=[bulb], OPENCODE_ENABLED=True)
        os.environ.clear()  # separate worker still sees the saved file
        self.assertEqual(wiz_tools.resolve("desk"), [("desk", "010203040506")])
        self.assertIn("control_lights", automations._allowed_tools())
        self.assertNotIn("run_agent", config.enabled_tool_names())
        self.assertIn(self.before, self.path.read_text())
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        await self.post("wiz/disconnect")
        self.assertNotIn("control_lights", automations._allowed_tools())
        self.assertEqual(wiz_tools.resolve("all"), [])

    async def test_tv_code_consumed_once_and_canceled_pair_is_closed(self):
        remote = Mock(async_finish_pairing=AsyncMock(), async_connect=AsyncMock())
        with patch.object(setup, "pair", AsyncMock(return_value=remote)) as pair:
            for host in ("localhost", "127.0.0.1", "8.8.8.8", "169.254.169.254", "10.1.2.3:123"):
                await self.post("tv/connect", 400, host=host)
            pair.assert_not_called()
            ticket = (await self.post("tv/connect", host="192.168.1.42"))["ticket"]
            await self.post("tv/cancel", ticket=ticket)
            remote.disconnect.assert_called_once()
            ticket = (await self.post("tv/connect", host="192.168.1.42"))["ticket"]
        self.assertFalse(config.is_enabled("tv"))
        await self.post("tv/pin", ticket=ticket, pin="12AB34")
        remote.async_connect.assert_awaited_once()
        self.assertEqual(env_store.get("TV_HOST"), "192.168.1.42")
        await self.post("tv/pin", 400, ticket=ticket, pin="12AB34")
        self.assertNotIn("12AB34", self.path.read_text())

    async def test_disconnected_tv_does_not_fall_back_to_a_nearby_device(self):
        await self.post("tv/disconnect")
        cast = Mock()
        with patch.dict(sys.modules, pychromecast=cast), patch.object(tv_tools, "_CAST", None), \
                patch.object(tv_tools, "_CACHE", self.path.parent / "tv.json"), \
                patch.object(tv_tools, "_log"), patch.object(tv_tools.subprocess, "run") as adb:
            tv_tools.control("pause")
            self.assertFalse(tv_tools.adb_available())
        cast.get_chromecasts.assert_not_called()
        adb.assert_not_called()

    async def test_only_selected_feeder_is_eligible_and_old_refresh_cannot_reconnect(self):
        devices = [{"name": "A", "deviceSn": "first"}, {"name": "B", "deviceSn": "second"}]
        credentials = {"email": "demo@example.com", "password": "plaintext"}
        with patch.object(feeder, "_post", AsyncMock(side_effect=[
                {"code": 0, "data": {"token": "sensitive"}}, {"code": 0, "data": devices}])) as post:
            step = await self.post("petlibro/connect", **credentials)
            self.assertEqual([call.args[0] for call in post.await_args_list],
                             ["/member/auth/login", "/device/device/list"])
        self.assertNotIn("sensitive", str(step))
        self.assertEqual(step["choices"], ["A", "B"])
        self.assertEqual(self.path.read_text(), self.before)
        await self.post("petlibro/choose", ticket=step["ticket"], index=1)
        self.assertNotIn("plaintext", self.path.read_text())
        with patch.object(feeder, "devices", AsyncMock(side_effect=[devices, devices[:1]])):
            self.assertEqual((await feeder._first())["name"], "B")
            self.assertIsNone(await feeder._first())
        old = env_store.get("PETLIBRO_LINK_ID")
        await self.post("petlibro/disconnect")
        with self.assertRaises(RuntimeError):
            feeder._upsert_env("PETLIBRO_TOKEN", "late", old)
        self.assertNotIn("sensitive", self.path.read_text())
        self.assertFalse(config.is_enabled("petlibro"))

    async def test_invalid_credentials_and_stale_selection_do_not_replace_login(self):
        credentials = {"email": "demo@example.com", "password": "plaintext", "host": "10.1.2.3"}
        with patch("roomba_cloud_pw.robots", side_effect=ValueError("plaintext")):
            result = await self.post("roomba/connect", 400, **credentials)
            self.assertNotIn("plaintext", str(result))
        with patch("roomba_cloud_pw.robots", return_value=[("Robot", "identity", "private")]):
            step = await self.post("roomba/connect", **credentials)
            self.assertNotIn("private", str(step))
            self.assertEqual(self.path.read_text(), self.before)
            with patch.object(setup, "verify_robot") as check:
                await self.post("roomba/choose", ticket=step["ticket"], index=0)
                check.assert_called_once()
            self.assertTrue(config.is_enabled("roomba"))
            step = await self.post("roomba/connect", **credentials)
            await self.post("roomba/disconnect")
            await self.post("roomba/choose", 400, ticket=step["ticket"], index=0)
            self.assertNotIn("private", self.path.read_text())

    async def test_oauth_state_ticket_and_explicit_device_selection(self):
        step = await self.post("nest/connect", client_id="demo", client_secret="sensitive", project="project")
        self.assertNotIn("sensitive", str(step))
        params = parse_qs(urlsplit(step["url"]).query)
        self.assertEqual(params["access_type"], ["offline"])
        params = {"state": params["state"][0], "code": "topsecret"}
        for state, expected in (("wrong", 400), (params["state"], 303), (params["state"], 400)):
            r = await self.client.get(api.CALLBACK, params={**params, "state": state}, allow_redirects=False)
            self.assertEqual(r.status, expected)
            if expected == 303:
                self.assertEqual(r.headers["Location"], "http://localhost:8000/#finish-link")
        values = {f"NEST_{k}": "demo" for k in api._MANAGED["nest"].split()}
        with patch.object(oauth, "finish", AsyncMock(return_value=[("Dining", values)])) as finish:
            choose = await self.post("nest/authorize", ticket=step["ticket"])
            self.assertEqual(finish.await_args.args[-1], "topsecret")
            await self.post("nest/authorize", 400, ticket=step["ticket"])
        self.assertEqual(self.path.read_text(), self.before)
        await self.post("nest/choose", ticket=choose["ticket"], index=0)
        self.assertTrue(config.is_enabled("nest"))
        self.assertNotIn("topsecret", self.path.read_text())

    async def test_tesla_requires_https_and_only_lists_vehicles(self):
        await self.post("tesla/connect", 400, client_id="demo", client_secret="sample")
        api_client = Mock(get_refresh_token=AsyncMock(), refresh_token="private", _access_token="access",
                          expires=123, products=AsyncMock(return_value={"response": [
                              {"energy_site_id": 123}, {"display_name": "Car", "vin": "chosen"}]}))
        with patch.object(oauth, "_tesla", return_value=api_client):
            choices = await oauth.finish("tesla", (dict(client_id="demo", client_secret="private",
                                                       redirect_uri="https://example.test"), "example.test"), "code")
        self.assertEqual(len(choices), 1)
        self.assertEqual(choices[0][1]["TESLA_VIN"], "chosen")
        api_client.vehicles.assert_not_called()

    async def test_privileged_integrations_require_explicit_consent(self):
        for name in ("doordash", "imessage", "opencode"):
            await self.post(name + "/connect", 400)
        await self.post("imessage/connect", 400, confirm=True, allow="*")
        self.assertEqual(self.path.read_text(), self.before)
        with patch("opencode_setup.configure") as configure:
            await self.post("opencode/connect", confirm=True)
            configure.assert_called_once_with()
        with patch("doordash_tools._binary", return_value=sys.executable), \
                patch("doordash_tools._invoke", return_value=({"addresses": [
                    {"is_default": True, "lat": 1, "lng": 1}]}, None)) as invoke:
            await self.post("doordash/connect", confirm=True)
            self.assertEqual(invoke.call_args.args[0], ["address", "list"])
            invoke.assert_called_once()
        self.enterContext(patch.object(setup, "start_messages", AsyncMock()))
        with patch.object(setup, "messages", return_value={
                "IMESSAGE_ALLOW": "+14155550123", "IMESSAGE_TO": "+14155550123", "IMESSAGE_START_ROW": "135"}):
            await self.post("imessage/connect", confirm=True)
        await self.post("imessage/disconnect")
        self.assertEqual(env_store.get("IMESSAGE_TO"), "")
        self.assertIn("run_agent", config.enabled_tool_names())

    async def test_host_only_docker_proxy(self):
        headers = {**self.headers, "X-Forwarded-For": "172.17.0.1", "X-Kronik-Local": "1"}
        url = "/live/integrations"
        self.assertEqual((await self.client.get(url, headers=headers)).status, 403)
        os.environ["KRONIK_SETUP_PROXY"] = "1"
        self.assertEqual((await self.client.get(url, headers=headers)).status, 200)
        headers["X-Kronik-Local"] = "0"
        self.assertEqual((await self.client.get(url, headers=headers)).status, 403)

    async def test_mac_link_starts_after_existing_messages(self):
        import sqlite3
        home = self.path.parent
        db = home / "Library/Messages/chat.db"
        db.parent.mkdir(parents=True)
        conn = sqlite3.connect(db)
        self.addCleanup(conn.close)
        conn.execute("CREATE TABLE message (id INTEGER PRIMARY KEY)")
        conn.execute("INSERT INTO message VALUES (42)")
        conn.commit()
        with patch.object(setup.sys, "platform", "darwin"), patch.object(Path, "home", return_value=home):
            settings = setup.messages({"allow": "+14155550123, demo@example.test"})
        self.assertEqual(settings["IMESSAGE_START_ROW"], "42")
        self.assertEqual(settings["IMESSAGE_TO"], "+14155550123")

    async def test_opencode_preserves_existing_config(self):
        import opencode_setup
        home = self.path.parent
        config_file = home / ".config/opencode/opencode.json"
        config_file.parent.mkdir(parents=True)
        config_file.write_text('{"model":"existing"}')
        with patch.dict(os.environ, {"HOME": str(home)}), patch.object(opencode_setup, "binary", return_value="/demo"):
            await self.post("opencode/connect", confirm=True)
            await self.post("opencode/connect", confirm=True)
        self.assertEqual(config_file.read_text(), '{"model":"existing"}')
        self.assertTrue((config_file.parent / "agent/local.md").exists())

    async def test_saved_oauth_secret_stays_on_server(self):
        os.environ.update(NEST_PROJECT_ID="demo", NEST_CLIENT_ID="demo", NEST_CLIENT_SECRET="stored-secret")
        overview = await (await self.client.get("/live/integrations", headers=self.headers)).json()
        self.assertEqual(overview["reusable"], ["nest"])
        step = await self.post("nest/connect", reuse=True)
        self.assertNotIn("stored-secret", str(overview) + str(step))
        await self.post("nest/cancel", ticket=step["ticket"])
