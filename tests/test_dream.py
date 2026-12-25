"""Keep nightly planning independent from the local chat proxy and live devices."""
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import dream


class OvernightPlanning(unittest.TestCase):
    def setUp(self):
        self.key = Path(self.enterContext(tempfile.TemporaryDirectory())) / "test key"
        self.key.write_text("test-cloud-token\n")
        self.enterContext(patch.dict(os.environ, {
            "DREAM_OPENAI_MODEL": "gpt-6.3-astra",
            "DREAM_OPENAI_KEY_FILE": str(self.key),
            "DREAM_REASONING_EFFORT": "medium",
            "LLM_MODEL": "local-qwen4",
            "OPENAI_BASE_URL": "http://localhost:8080/v1",
            "OPENAI_API_KEY": "test-local-token",
        }, clear=True))
        self.send = self.enterContext(patch.object(dream.urllib.request, "urlopen"))

    def test_astra_uses_private_key_and_only_reads_message_text(self):
        text = '{"proposals":[]}'
        self.send.return_value = BytesIO(json.dumps({
            "status": "completed",
            "output": [
                {"type": "reasoning"},
                {"type": "message", "content": [{"type": "output_text", "text": text}]},
            ],
        }).encode())
        self.assertEqual(dream._llm("test"), text)
        req = self.send.call_args.args[0]
        self.assertEqual(req.full_url, "https://api.openai.com/v1/responses")
        self.assertEqual(req.get_header("Authorization"), "Bearer test-cloud-token")
        self.assertEqual(json.loads(req.data), {
            "model": "gpt-6.3-astra", "input": "test", "store": False,
            "reasoning": {"effort": "medium"}, "text": {"format": {"type": "json_object"}},
        })
        self.assertEqual(os.environ["OPENAI_API_KEY"], "test-local-token")

    def test_incomplete_response_cannot_schedule_actions(self):
        self.send.return_value = BytesIO(b'{"status":"incomplete","output":[]}')
        with self.assertRaises(RuntimeError):
            dream._llm("test")
        self.send.assert_called_once()

    def test_missing_key_never_uses_local_token(self):
        self.key.unlink()
        with self.assertRaises(FileNotFoundError):
            dream._llm("test")
        self.send.assert_not_called()

    def test_local_default_does_not_require_cloud_key(self):
        os.environ.pop("DREAM_OPENAI_MODEL")
        self.key.unlink()
        self.send.return_value = BytesIO(b'{"choices":[{"message":{"content":"ok"}}]}')
        self.assertEqual(dream._llm("test"), "ok")
        req = self.send.call_args.args[0]
        self.assertEqual(req.full_url, "http://localhost:8080/v1/chat/completions")
        self.assertEqual(req.get_header("Authorization"), "Bearer test-local-token")
        self.assertEqual(json.loads(req.data)["model"], "local-qwen4")
