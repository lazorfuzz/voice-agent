"""Offline regression checks for light discovery and partial success reports."""
import unittest
from unittest.mock import patch

from agent import wiz_tools as wiz


class LightTests(unittest.TestCase):
    def setUp(self):
        lights = [("desk", "010203040506"), ("floor", "111213141516"),
                  ("hall", "212223242526")]
        self.mac = lights[0][1]
        self.enterContext(patch.object(wiz, "_LIGHTS", lights))
        self.enterContext(patch.object(wiz, "_ip_by_mac", {}))

    @patch.object(wiz, "_send", return_value={"result": {"success": True}})
    @patch.object(wiz, "_discover")
    def test_partial_response_is_not_reported_as_full_success(self, discover, send):
        discover.return_value = {self.mac: "192.0.2.1"}
        result = wiz.control("off", retry_delay=0)
        self.assertIn("Turned desk off.", result)
        self.assertIn("floor, hall didn't respond", result)
        self.assertNotIn("all the lights", result)
        self.assertEqual(discover.call_count, 2)
        send.assert_called_once_with("192.0.2.1", "setPilot", {"state": False})

    @patch.object(wiz, "_send", return_value={"result": {"state": False}})
    @patch.object(wiz, "_discover")
    def test_status_uses_one_discovery_for_group(self, discover, send):
        discover.return_value = {self.mac: "192.0.2.1"}
        self.assertEqual(wiz.status(), "desk is off; floor isn't responding; hall isn't responding.")
        discover.assert_called_once()
        send.assert_called_once()

    @patch.object(wiz.sys, "platform", "darwin")
    @patch.object(wiz.subprocess, "check_output", return_value="? (192.0.2.1) at 1:2:3:4:5:6 on en0")
    @patch.object(wiz, "_send")
    def test_cached_address_requires_matching_device(self, send, arp):
        send.return_value = {"result": {"mac": "111213141516"}}
        self.assertEqual(wiz._check_neighbors({self.mac}), {})
        send.return_value = {"result": {"mac": self.mac}}
        self.assertEqual(wiz._check_neighbors({self.mac}), {self.mac: "192.0.2.1"})
