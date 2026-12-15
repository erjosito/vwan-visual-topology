import copy
import unittest

from bootstrap_helper import SafeFailure
from route_stability import CONTROLS, Stability


def snapshot(second, winner="VPN_S2S_Gateway"):
    return {
        "capturedAt": f"2026-12-15T20:{second // 60:02d}:{second % 60:02d}+00:00",
        "hub": {"properties": {"hubRoutingPreference": "ASPath",
                               "provisioningState": "Succeeded", "routingState": "Provisioned"}},
        "defaultTable": {"value": [
            {"addressPrefixes": [prefix], "nextHopType": winner,
             "nextHops": ["owned-next-hop"], "asPath": "65020"}
            for prefix in sorted(CONTROLS)]},
    }


def observe(gate, second, **overrides):
    arguments = {"er_established": True, "vpn_established": True,
                 "er_advertisements": ["172.30.100.0/24", "172.30.101.0/24"],
                 "vpn_advertisements": ["172.30.100.0/24", "172.30.102.0/24"],
                 **overrides}
    return gate.observe(snapshot(second), **arguments)


def source_arguments():
    return dict(er_established=True, vpn_established=True,
                er_advertisements=["172.30.100.0/24", "172.30.101.0/24"],
                vpn_advertisements=["172.30.100.0/24", "172.30.102.0/24"])


class StabilityTests(unittest.TestCase):
    def test_requires_elapsed_window_not_only_sample_count(self):
        gate = Stability()
        self.assertFalse(observe(gate, 0)["stable"])
        self.assertFalse(observe(gate, 1)["stable"])
        self.assertFalse(observe(gate, 2)["stable"])
        self.assertTrue(observe(gate, 60)["stable"])

    def test_missing_source_or_controls_restarts_entire_window(self):
        gate = Stability()
        observe(gate, 0)
        observe(gate, 30)
        self.assertFalse(observe(gate, 60, vpn_established=False)["stable"])
        self.assertFalse(observe(gate, 90)["stable"])
        self.assertFalse(observe(gate, 120)["stable"])
        self.assertTrue(observe(gate, 150)["stable"])

    def test_route_change_restarts_window_without_choosing_desired_winner(self):
        gate = Stability()
        observe(gate, 0)
        observe(gate, 30)
        changed = snapshot(60, "ExpressRouteGateway")
        arguments = dict(er_established=True, vpn_established=True,
                         er_advertisements=["172.30.100.0/24", "172.30.101.0/24"],
                         vpn_advertisements=["172.30.100.0/24", "172.30.102.0/24"])
        self.assertEqual(gate.observe(changed, **arguments)["consecutiveSamples"], 1)

    def test_stale_timestamps_and_unavailable_payload_fail_explicitly(self):
        gate = Stability()
        observe(gate, 0)
        with self.assertRaises(SafeFailure):
            observe(gate, 0)
        invalid = copy.deepcopy(snapshot(30))
        invalid["defaultTable"] = {}
        with self.assertRaises(SafeFailure):
            gate.observe(invalid, er_established=True, vpn_established=True,
                         er_advertisements=[], vpn_advertisements=[])

    def test_incomplete_forwarding_rows_fail_instead_of_becoming_stable(self):
        for key, value in (("nextHopType", ""), ("nextHops", []),
                           ("addressPrefixes", [None])):
            with self.subTest(key=key):
                invalid = snapshot(0)
                invalid["defaultTable"]["value"][0][key] = value
                with self.assertRaises(SafeFailure):
                    Stability().observe(invalid, **source_arguments())

    def test_missing_runtime_advertisement_and_unknown_source_never_pass(self):
        for overrides in ({"er_advertisements": []}, {"vpn_established": "Established"}):
            gate = Stability()
            for second in (0, 30, 60, 90):
                self.assertFalse(observe(gate, second, **overrides)["stable"])

    def test_transient_hub_or_forbidden_prefix_resets_the_window(self):
        for kind in ("hub", "forbidden"):
            gate = Stability()
            observe(gate, 0)
            observe(gate, 30)
            transient = snapshot(60)
            if kind == "hub":
                transient["hub"]["properties"]["routingState"] = "Provisioning"
            else:
                transient["defaultTable"]["value"].append(
                    {"addressPrefixes": ["172.30.199.0/24"], "nextHopType": "VPN_S2S_Gateway",
                     "nextHops": ["owned-next-hop"]})
            self.assertFalse(gate.observe(transient, **source_arguments())["stable"])
            self.assertEqual(observe(gate, 90)["consecutiveSamples"], 1)

    def test_withdrawal_requires_absence_in_both_source_and_table(self):
        gate = Stability(withdrawn=True)
        values = source_arguments()
        values["er_advertisements"] = ["172.30.100.0/24"]
        for second in (0, 30, 60):
            observation = snapshot(second)
            observation["defaultTable"]["value"] = [
                row for row in observation["defaultTable"]["value"]
                if row["addressPrefixes"] != ["172.30.101.0/24"]]
            result = gate.observe(observation, **values)
        self.assertTrue(result["stable"])
        self.assertFalse(gate.observe(snapshot(90), **values)["stable"])


if __name__ == "__main__":
    unittest.main()
