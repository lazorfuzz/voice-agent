"""Exercise job configuration without starting OpenCode or calling a provider."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import run_session as worker


class JobSettings(unittest.TestCase):
    def setUp(self):
        self.workdir = self.enterContext(tempfile.TemporaryDirectory())
        self.key = Path(self.workdir) / "provider key"
        self.key.write_text("fake-provider-token")
        self.enterContext(patch.dict(os.environ, {
            "OPENAI_API_KEY": "local-token",
            "OPENAI_BASE_URL": "http://localhost:8080/v1",
            "OPENCODE_MODEL": "mlx-local/old",
            "OPENCODE_CONFIG_CONTENT": '{"share":"disabled"}',
        }, clear=True))
        self.enterContext(patch.object(worker, "_settings", {
            "OPENCODE_MODEL": "openai/gpt-6.3-astra",
            "OPENCODE_VARIANT": "medium",
            "OPENCODE_OPENAI_KEY_FILE": str(self.key),
        }))
        self.run = self.enterContext(patch.object(worker.subprocess, "run",
            return_value=subprocess.CompletedProcess([], 0, "OK", "ses_test")))
        self.finish = self.enterContext(patch.object(worker.db, "finish"))

    def launch(self, sid="NEW"):
        with patch.object(sys, "argv", ["worker", "job", self.workdir, sid, "test"]):
            worker.main()

    def test_openai_new_and_resumed(self):
        for sid in ("NEW", "ses_test"):
            with self.subTest(sid=sid):
                self.launch(sid)
                cmd = self.run.call_args.args[0]
                env = self.run.call_args.kwargs["env"]
                self.assertEqual(cmd[cmd.index("-m") + 1], "openai/gpt-6.3-astra")
                self.assertEqual(cmd[cmd.index("--variant") + 1], "medium")
                self.assertEqual("-s" in cmd, sid != "NEW")
                self.assertNotIn("OPENAI_API_KEY", env)
                self.assertNotIn("OPENAI_BASE_URL", env)
                self.assertNotIn("fake-provider-token", repr((cmd, env)))
                config = json.loads(env["OPENCODE_CONFIG_CONTENT"])
                self.assertEqual(config["share"], "disabled")
                self.assertEqual(config["provider"]["openai"]["options"], {
                    "apiKey": "{file:" + str(self.key) + "}",
                    "baseURL": "https://api.openai.com/v1",
                })
                self.assertEqual(os.environ["OPENAI_API_KEY"], "local-token")
                self.finish.assert_called_with("job", "ses_test", "done", "OK")

    def test_missing_file_never_falls_back_to_chat_credentials(self):
        self.key.unlink()
        self.launch()
        self.run.assert_not_called()
        self.assertEqual(self.finish.call_args.args[2], "error")

    def test_local_jobs_preserve_the_existing_environment(self):
        worker._settings.update(OPENCODE_MODEL="mlx-local//models/qwen4", OPENCODE_VARIANT="")
        self.key.unlink()
        self.launch()
        cmd = self.run.call_args.args[0]
        self.assertIn("mlx-local//models/qwen4", cmd)
        self.assertNotIn("--variant", cmd)
        self.assertEqual(self.run.call_args.kwargs["env"], dict(os.environ, PWD=self.workdir))
