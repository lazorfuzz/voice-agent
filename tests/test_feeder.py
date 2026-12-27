"""A local PetLibro stand-in exercises scheduled feeds on separate event loops."""
import asyncio
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import automations
import env_store
import petlibro_tools as feeder


class FeederTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "PETLIBRO_ENABLED": "true", "PETLIBRO_EMAIL": "test@example.invalid",
            "PETLIBRO_PWD_MD5": "test", "PETLIBRO_TOKEN": "fake",
        }, clear=True))
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / ".env.local"
        self.enterContext(patch.object(env_store, "PATH", path))
        self.first = {"deviceSn": "test", "online": True, "name": "Feeder"}
        self.calls = []
        calls, device = self.calls, self.first

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path, body))
                payload = [device] if self.path.endswith("/list") else {}
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"code": 0, "data": payload}).encode())

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.enterContext(patch.object(feeder, "BASE", f"http://127.0.0.1:{server.server_port}"))
        thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)

    def test_repeated_scheduler_calls_use_separate_sessions(self):
        feed = automations._allowed_tools()["feed_cat"]
        for _ in range(3):
            self.assertIn("2 portions", feed({"portions": 2}))
        requests = [body for path, body in self.calls if path.endswith("/manualFeeding")]
        self.assertEqual(len(requests), 3)
        self.assertEqual(len({body["requestId"] for body in requests}), 3)
        self.assertEqual([body["grainNum"] for body in requests], [2, 2, 2])

    def test_no_write_when_offline(self):
        self.first["online"] = False
        self.assertIn("offline", asyncio.run(feeder.feed(2)))
        self.assertEqual([path for path, _ in self.calls], ["/device/device/list"])

    def test_relink_during_lookup_cannot_redirect_a_feed(self):
        async def lookup():
            env_store.save({"PETLIBRO_LINK_ID": "new", "PETLIBRO_DEVICE_SN": "other"})
            return [self.first, {**self.first, "deviceSn": "other"}]

        with patch.object(feeder, "devices", lookup):
            self.assertIn("No feeding request", asyncio.run(feeder.feed(2)))
        self.assertFalse(self.calls)

    def test_lost_confirmation_does_not_retry(self):
        with patch.object(feeder, "_post", side_effect=[
            {"code": 0, "data": [self.first]}, TimeoutError(),
        ]) as post:
            self.assertIn("Couldn't confirm", asyncio.run(feeder.feed(2)))
        self.assertEqual(post.await_count, 2)
