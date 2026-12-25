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

    @patch.object(wiz, "_read_hints", return_value={"010203040506": "192.168.1.8"})
    @patch.object(wiz.sys, "platform", "linux")
    @patch.object(wiz, "_send")
    def test_restart_uses_only_verified_hints(self, send, hints):
        send.return_value = {"result": {"mac": "222222222222"}}
        self.assertEqual(wiz._check_neighbors({self.mac}), {})
        send.return_value = {"result": {"mac": self.mac}}
        self.assertEqual(wiz._check_neighbors({self.mac}), {self.mac: "192.168.1.8"})
        self.assertTrue(all(c.args[1] == "getPilot" for c in send.call_args_list))

    @patch.object(wiz, "_discover")
    @patch.object(wiz, "_send")
    def test_dhcp_change_never_writes_to_previous_owner(self, send, discover):
        wiz._ip_by_mac[self.mac] = "192.0.2.1"
        discover.return_value = {self.mac: "192.0.2.2"}
        send.side_effect = [{"result": {"mac": "000000000000"}}, {"result": {"success": True}}]
        self.assertEqual(wiz.control("off", which="desk", retries=0), "Turned desk off.")
        self.assertEqual([call.args[:2] for call in send.call_args_list],
                         [("192.0.2.1", "getPilot"), ("192.0.2.2", "setPilot")])

    @patch.object(wiz, "_discover")
    @patch.object(wiz, "_send")
    def test_lost_acknowledgement_reconciled_by_readback(self, send, discover):
        discover.return_value = {self.mac: "192.0.2.1"}
        send.side_effect = [TimeoutError(), {"result": {"mac": self.mac, "state": False}}]
        self.assertEqual(wiz.control("off", which="desk", retries=3, retry_delay=0), "Turned desk off.")
        self.assertEqual([call.args[1] for call in send.call_args_list], ["setPilot", "getPilot"])

    @patch.object(wiz, "_remember")
    @patch.object(wiz, "_check_neighbors", return_value={})
    @patch.object(wiz.socket, "socket")
    def test_second_discovery_method_recovers_a_missed_bulb(self, sock, neighbors, remember):
        udp = sock.return_value.__enter__.return_value
        udp.recvfrom.side_effect = [TimeoutError(), (
            b'{"method":"getSystemConfig","result":{"mac":"010203040506"}}',
            ("192.0.2.1", wiz._PORT)), TimeoutError()]
        self.assertEqual(wiz._discover(), {self.mac: "192.0.2.1"})
        self.assertIn(b"getSystemConfig", udp.sendto.call_args.args[0])
