"""Exercise Activity without contacting the household or starting real jobs."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import activity
import agent_tools
import automations
import dream
import session_db


class ActivityTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(activity, "_PATH", root / "history.json"))
        self.enterContext(patch.object(automations, "_PATH", str(root / "schedule.json")))
        self.enterContext(patch.object(session_db, "DB", str(root / "jobs.db")))
        self.enterContext(patch.object(agent_tools, "WS", str(root / "work")))
        self.launch = self.enterContext(patch.object(agent_tools, "_launch"))

    def test_invalid_light_args_cannot_replace_or_partially_edit_a_routine(self):
        with patch.object(automations, "_allowed_tools", return_value={"control_lights": None}):
            def create(args):
                return automations.create_from_tool(
                    "Lights", "device", "0 19 * * *", tool="control_lights", args_json=args)

            create('{"action":"on"}')
            saved = automations.list_all()
            self.assertEqual(saved[0]["spec"]["args"], {"action": "on"})
            self.assertIn("action", create('{"which":"bedside"}'))
            self.assertIn("JSON object", create('[]'))
            self.assertIn("action", automations.modify_from_tool(
                "Lights", enabled=False, args_json='{"brightness":20}'))
            self.assertEqual(automations.list_all(), saved)

    def test_history_preserves_undelivered_entries_on_repeated_reads(self):
        activity._PATH.write_text(json.dumps([{"source":"brief", "ts":2, "text":"[Morning] Sunny"}]))
        with patch.object(activity, "_LIMIT", 2):
            activity.add("New run")
            first = activity.recent()
            self.assertEqual(activity.recent(), first)
            self.assertEqual((first[1]["title"], first[1]["text"]), ("Morning", "Sunny"))
            activity.add("Newest run")
            self.assertEqual([r["text"] for r in activity.recent()], ["Newest run", "New run"])

    def test_brief_and_interactive_completions_have_separate_destinations(self):
        with patch.object(agent_tools, "_route", side_effect=AssertionError):
            automations._execute({"kind": "brief", "name": "News", "spec": {"task": "local news"}})
        self.launch.assert_called_once()
        self.assertEqual(activity.recent(), [])
        session_db.finish("auto News", "id", "done", "Start" + "." * 3000 + "End")
        self.assertTrue(session_db.is_brief(session_db.get("auto News")))
        session_db.create("Other", "ask", "work")
        session_db.finish("Other", "id2", "done", "Private answer")
        self.assertFalse(session_db.is_brief(session_db.get("Other")))
        self.assertEqual(len(activity.recent()), 1)
        event = activity.recent()[0]
        self.assertEqual((event["source"], event["title"], len(event["text"])), ("brief", "News", 3008))
        session_db.finish("auto News", "id", "error", "sensitive logs")
        self.assertEqual(activity.recent()[0]["status"], "error")
        self.assertNotIn("sensitive logs", str(activity.recent()))

    def test_routines_and_reminders(self):
        row = {"name":"Lights", "kind":"device", "spec":{"tool":"control_lights"}}
        with patch.object(automations, "_allowed_tools", return_value={"control_lights":lambda _: "Off"}):
            automations._execute(row)
        with patch.object(automations, "_allowed_tools", return_value={"control_lights":lambda _: "One didn't respond"}):
            automations._execute(row)
        with patch.object(automations, "_allowed_tools", return_value={}):
            automations._execute(row)
        with patch("notify.imessage", return_value=True) as send:
            automations._execute({"name":"Reminder", "kind":"reminder", "spec":{"text":"Test message"}})
            send.assert_called_once_with("Test message")
        self.assertEqual([r["status"] for r in activity.recent()], ["sent", "error", "error", ""])

    def test_reviews_include_quiet_nights_and_paused_orders(self):
        with patch.object(dream.convo_log, "read_day", return_value=[]) as records, \
             patch.object(automations, "_allowed_tools", return_value={"doordash_order":None}), \
             patch.object(dream, "_llm", return_value='{"proposals":[]}') as plan:
            dream.main()
            plan.assert_not_called()
            records.return_value = [{"role":"user", "text":"Private"}] * 4
            dream.main()
            plan.return_value = json.dumps({"proposals":[{"kind":"device","name":"Tea",
                "cron":"0 9 * * *","spec":{"tool":"doordash_order"},"why":"Daily tea requested."}]})
            dream.main()
            self.assertFalse(automations.list_all()[0]["enabled"])
            plan.side_effect = TimeoutError
            with self.assertRaises(TimeoutError):
                dream.main()
        self.assertEqual([r["status"] for r in activity.recent()], ["error","paused","unchanged","skipped"])
        self.assertNotIn("Private", str(activity.recent()))
