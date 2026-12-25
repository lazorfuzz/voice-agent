"""Exercise camera checks and in-call alerts without using a household camera."""
from io import BytesIO
import base64
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import ring_events
import ring_tools as ring


class CameraTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        key = Path(self.enterContext(tempfile.TemporaryDirectory())) / "key"
        key.write_text("vision-key\n")
        self.enterContext(patch.dict(os.environ, {
            "RING_OPENAI_KEY_FILE": str(key),
            "OPENAI_BASE_URL": "http://localhost:8080/v1",
            "OPENAI_API_KEY": "local-key",
        }, clear=True))
        self.send = self.enterContext(patch("urllib.request.urlopen"))
        self.enterContext(patch.object(ring_events, "_sessions", set()))
        self.enterContext(patch.object(ring_events, "_last_snap", {}))

    @staticmethod
    def response():
        return BytesIO(json.dumps({"status": "completed", "output": [
            {"type": "reasoning"},
            {"type": "message", "content": [{"type": "output_text", "text": "A cat."}]},
        ]}).encode())

    async def test_checks_and_debounced_alerts_send_only_their_own_still(self):
        self.send.side_effect = [self.response(), self.response()]
        session = Mock(say=AsyncMock())
        ring_events._sessions.add(session)
        with patch.object(ring, "snapshot", side_effect=[(b"first", "Hall"), (b"second", "Hall")]):
            self.assertIn("A cat.", await ring.check_camera("Hall"))
            await ring_events._dispatch("Hall", "motion")
            await ring_events._dispatch("Hall", "motion")
        session.say.assert_awaited_once()
        self.assertIn("A cat.", session.say.await_args.args[0])
        images = []
        for call in self.send.call_args_list:
            req = call.args[0]
            self.assertEqual(req.full_url, "https://api.openai.com/v1/responses")
            self.assertEqual(req.get_header("Authorization"), "Bearer vision-key")
            body = json.loads(req.data)
            self.assertFalse(body["store"])
            self.assertEqual(body["model"], "gpt-6.3-astra")
            self.assertEqual(body["reasoning"]["effort"], "low")
            images.extend(base64.b64decode(part["image_url"].split(",")[1])
                          for part in body["input"][0]["content"] if part["type"] == "input_image")
        self.assertEqual(images, [b"first", b"second"])

    async def test_disconnecting_during_capture_prevents_upload(self):
        async def finish_after_disconnect(name):
            ring_events._sessions.clear()
            return b"private", name

        ring_events._sessions.add(Mock())
        with patch.object(ring, "snapshot", side_effect=finish_after_disconnect):
            await ring_events._dispatch("Hall", "motion")
        self.send.assert_not_called()

    async def test_stale_or_empty_timestamps_never_trigger_download(self):
        device = SimpleNamespace(id=1)
        api = AsyncMock()
        api.async_query.side_effect = [None, Mock(json=lambda: {"timestamps": []}),
                                       Mock(json=lambda: {"timestamps": [{"timestamp": 1}]})]
        with patch.object(ring, "_session", return_value=api):
            self.assertIsNone(await ring._fetch_snapshot(device, tries=2, delay=0))
        self.assertEqual(api.async_query.await_count, 3)

    async def test_expired_ring_token_and_disabled_analysis_do_not_upload(self):
        with patch.object(ring, "resolve", side_effect=ring.AuthenticationError("expired")):
            self.assertIn("linked again", await ring.check_camera())
            self.assertIn("linked again", await ring.camera_recent_activity())
            del os.environ["RING_OPENAI_KEY_FILE"]
            self.assertIn("disabled", await ring.check_camera())
        self.send.assert_not_called()

    async def test_partial_description_is_not_read_as_a_fact(self):
        self.send.return_value = BytesIO(b'{"status":"incomplete","output":[]}')
        with patch.object(ring, "snapshot", return_value=(b"frame", "Hall")):
            self.assertIn("couldn't analyze", await ring.check_camera())
