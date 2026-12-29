"""Exercise the scheduler using a temporary store, a local clock and no devices."""
from datetime import datetime
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import automations


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(automations, "_PATH", str(Path(directory) / "schedule.json")))
        self.execute = self.enterContext(patch.object(automations, "_execute"))
        self.nine = datetime(2026, 12, 29, 9).timestamp()
        self.clock = self.enterContext(patch.object(automations.time, "time", return_value=self.nine - 60))

    def add(self, name, cron="0 9 * * *", **options):
        return automations.add(name, "reminder", cron, {"text": name}, **options)

    def test_grace_applies_only_to_occurrences_while_enabled(self):
        self.add("Existing")
        self.add("Paused", enabled=False)
        self.add("Earlier", "0 10 * * *")
        self.clock.return_value = self.nine + 300
        self.add("New")
        automations.update("Paused", enabled=True)
        automations.update("Earlier", cron="0 9 * * *")
        automations.run_due()
        automations.run_due()
        self.assertEqual([call.args[0]["name"] for call in self.execute.call_args_list], ["Existing"])
        automations.run_due(self.nine + 86400)
        self.assertEqual(self.execute.call_count, 5)

    def test_pause_during_a_slow_action_stops_the_next_due_action(self):
        self.add("First")
        self.add("Second")
        self.execute.side_effect = lambda _: automations.update("Second", enabled=False)
        automations.run_due(self.nine)
        self.execute.assert_called_once()

    def test_replacing_or_rescheduling_does_not_repeat_the_same_minute(self):
        self.add("Breakfast")
        self.clock.return_value = self.nine + 15
        automations.run_due()
        self.add("Breakfast")
        automations.run_due()
        automations.update("Breakfast", cron="0 9,20 * * *")
        automations.run_due()
        self.execute.assert_called_once()
        automations.run_due(self.nine + 11 * 3600)
        self.assertEqual(self.execute.call_count, 2)

    def test_one_shot_cannot_remove_a_replacement_created_during_dispatch(self):
        self.assertIn("once", self.add("Milk", once=True))
        self.execute.side_effect = lambda _: self.add("Milk", "0 10 * * *")
        automations.run_due(self.nine)
        self.assertEqual([row["cron"] for row in automations.list_all()], ["0 10 * * *"])

    def test_invalid_schedules_leave_existing_routines_intact(self):
        self.add("Dawn", "*/15 8-10 * * 1-5")
        before = automations.list_all()
        for invalid in ("0, 9 * * *", "0 24 * * *", "0 9 31 2 *", "*/0 * * * *"):
            self.assertIn("(internal:", self.add("Dawn", invalid))
            self.assertIn("(internal:", automations.update("Dawn", cron=invalid, enabled=False))
        self.assertEqual(automations.list_all(), before)
        automations.run_due(self.nine)
        self.execute.assert_called_once()

    def test_renaming_or_overnight_learning_cannot_replace_a_paused_routine(self):
        self.add("早上")
        self.add("晚上")
        self.add("Desk lights", enabled=False)
        before = automations.list_all()
        self.assertEqual(len(before), 3)
        automations.update("早上", new_name="Desk-lights")
        self.add("desk_lights", created_by="dream")
        self.assertEqual(automations.list_all(), before)
