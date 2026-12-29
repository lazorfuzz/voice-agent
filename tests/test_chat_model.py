"""Offline text-chat routing and execution safety regressions."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from io import BytesIO

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import chat_backend as chat
import chat_validation


def call(tool_name, **args):
    return {"id": "test", "type": "function", "function": {"name": tool_name, "arguments": json.dumps(args)}}


class ChatRouting(unittest.TestCase):
    def setUp(self):
        self.enabled = {"run_agent", "control_lights", "lights_status", "feed_cat", "cat_feeder_status",
                        "tesla_lock", "tesla_charging", "control_roomba", "thermostat_status"}
        self.enterContext(patch.object(chat.config, "enabled_tool_names", return_value=self.enabled))
        self.enterContext(patch.object(chat.wiz_tools, "_LIGHTS", [
            ("bedroom bedside 1", "a"), ("bedroom bedside 2", "b"), ("living room 1", "c")]))
        self.tool = self.enterContext(patch.object(chat, "run_tool", return_value="OK"))
        self.enterContext(patch.object(chat.commands_freq, "record"))
        self.enterContext(patch.object(chat, "_reply_is_unbacked", return_value=False))
        self.enterContext(patch.object(chat.time, "sleep"))

    def validate(self, text, *calls):
        return chat_validation.validate_batch(list(calls), text, chat._ALL_TOOLS)

    def test_invalid_batch_cannot_partially_execute(self):
        good = call("control_lights", action="on")
        bad = call("control_lights", action="on", color="cozy")
        with patch.object(chat, "_llm", return_value={"tool_calls": [good, bad]}) as llm:
            events = list(chat.run_chat([{"role": "user", "content": "Turn on the lights"}]))
        self.assertEqual(llm.call_count, 2)
        self.assertEqual(events[-1]["type"], "done")
        self.tool.assert_not_called()

    def test_literal_room_narrows_missing_scope(self):
        batch = self.validate("Set the bedside lights to romance mode",
                              call("control_lights", action="color", color="romance"))
        self.assertEqual(batch[0][1]["which"], "bedside")

    def test_corrected_call_runs_once(self):
        with patch.object(chat, "_llm", side_effect=[
            {"tool_calls": [call("control_lights", action="color", color="cozy", which="bedside")]},
            {"tool_calls": [call("control_lights", action="color", color="cozy", which="living room")]},
            {"content": "Done."},
        ]):
            list(chat.run_chat([{"role": "user", "content": "Make the living room cozy"}]))
        self.tool.assert_called_once()
        self.assertEqual(self.tool.call_args.args[1]["which"], "living room")

    def test_wrong_device_or_invalid_arguments(self):
        for prompt, proposed in [
            ("feed the cat", call("control_lights", action="off")),
            ("feed the cat", call("control_roomba", action="clean")),
            ("is my car locked?", call("tesla_lock", locked=True)),
            ("how full is the hopper?", call("feed_cat")),
            ("set lights to 20", call("control_lights", action="brightness")),
            ("make the living room cozy", call("control_lights", action="on", color="cozy")),
            ("all lamps off", call("control_lights", action="off", which="bedside")),
            ("lock my car", call("tesla_lock", locked="false")),
            ("feed the cat", call("feed_cat", portions=False)),
            ("feed the cat", call("feed_cat", portion=1)),
            ("feed the cat", {"function": {"name": "feed_cat", "arguments": "bad json"}}),
            ("pause the tv", call("control_tv", action="pause")),
        ]:
            with self.subTest(prompt=prompt, call=proposed), self.assertRaises(ValueError):
                self.validate(prompt, proposed)

    def test_valid_calls(self):
        self.validate("Set the bedside lamps to 40", call("control_lights", action="brightness",
                                                           which="bedside", brightness=40))
        self.validate("Is the hopper empty?", call("cat_feeder_status"))
        self.validate("Feed the cat", call("feed_cat"))
        self.validate("Unlock my car", call("tesla_lock", locked=False))

    def test_request_has_no_fictitious_conversation(self):
        messages = [{"role": "system", "content": "system"}, {"role": "user", "content": "hi"}]
        response = BytesIO(b'{"choices":[{"message":{"content":"hey"}}]}')
        with patch.object(chat, "LLM_MODEL", "qwen4"), \
             patch.object(chat.urllib.request, "urlopen", return_value=response) as send:
            self.assertEqual(chat._llm(messages)["content"], "hey")
        body = json.loads(send.call_args.args[0].data)
        self.assertEqual(body["temperature"], 0)
        self.assertEqual(body["messages"][1:], messages[1:])
        self.assertEqual(messages[0]["content"], "system")
        self.assertEqual(body["model"], "qwen4")
        # Qwen delegates device actions if the general-purpose tool comes first.
        names = [t["function"]["name"] for t in body["tools"]]
        self.assertEqual(set(names), self.enabled)
        self.assertEqual(names[-1], "run_agent")

    def test_async_job_is_not_polled_or_reissued(self):
        self.tool.return_value = "On it — I'm looking into that now."
        job = call("run_agent", name="jazz", task="Research early jazz")
        with patch.object(chat, "_llm", return_value={"tool_calls": [job]}) as llm:
            events = list(chat.run_chat([
                {"role": "user", "content": "Research blues"},
                {"role": "assistant", "content": self.tool.return_value},
                {"role": "user", "content": "Research early jazz"},
            ]))
        llm.assert_called_once()
        self.tool.assert_called_once()
        self.assertEqual(events[-1]["type"], "done")

    def test_feed_retry_cannot_dispense_again_or_hide_the_receipt(self):
        for portions in (1, 2):
            with self.subTest(portions=portions), patch.object(chat, "_llm", side_effect=[
                {"tool_calls": [call("feed_cat")]},
                {"tool_calls": [call("feed_cat", portions=portions)]},
                TimeoutError(),
            ]):
                self.tool.reset_mock()
                self.tool.return_value = "Fed the cat — dispensed 2 portions."
                events = list(chat.run_chat([{"role": "user", "content": "Feed the cat"}]))
                self.tool.assert_called_once()
                self.assertEqual("".join(e.get("text", "") for e in events), self.tool.return_value)
                self.assertEqual(events[-1]["type"], "done")

    def test_conflicting_feed_amounts_reject_the_whole_batch(self):
        with patch.object(chat, "_llm", return_value={"tool_calls": [
            call("feed_cat"), call("feed_cat", portions=3),
        ]}):
            list(chat.run_chat([{"role": "user", "content": "Feed the cat"}]))
        self.tool.assert_not_called()

    def test_unconfirmed_feed_cannot_be_reported_as_success(self):
        self.tool.return_value = "Couldn't confirm the feeding. Check the feeder history before feeding again."
        with patch.object(chat, "_llm", side_effect=[
            {"tool_calls": [call("feed_cat")]}, {"content": "Done."},
        ]):
            events = list(chat.run_chat([{"role": "user", "content": "Feed the cat"}]))
        self.assertEqual("".join(e.get("text", "") for e in events), self.tool.return_value)

    def test_missing_current_request_cannot_replay_history(self):
        with patch.object(chat, "_llm") as model:
            events = list(chat.run_chat([
                {"role": "user", "content": "Feed the cat"}, {"role": "user", "content": " "},
            ]))
        model.assert_not_called()
        self.assertEqual(events[-1]["type"], "error")
