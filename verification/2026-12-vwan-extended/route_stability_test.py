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


def bracket(second, **changes):
    def timestamp(offset):
        return f"2026-12-15T20:{offset // 60:02d}:{offset % 60:02d}+00:00"
    observed = snapshot(second + 10)
    observed.update(startedAt=timestamp(second + 5), hubId="/owned/hub",
                    tableId="/owned/hub/hubRouteTables/defaultRouteTable")
    observed["hub"]["id"] = "/owned/hub"
    source = {
        "kind": "external-device-runtime",
        "erPeerIdentity": "/owned/google-router/peer",
        "vpnPeerIdentity": "/owned/bird/azure",
        "googleOriginAsn": 16550, "mcrIngressAsn": 133937, "vpnOriginAsn": 65020,
        "erExportAttributesSha256": "a" * 64, "vpnExportAttributesSha256": "b" * 64,
        "erEstablished": True, "vpnEstablished": True,
        "erAdvertisements": ["172.30.100.0/24", "172.30.101.0/24"],
        "vpnAdvertisements": ["172.30.100.0/24", "172.30.102.0/24"],
        **changes,
    }
    return observed, {
        "before": {**source, "startedAt": timestamp(second), "completedAt": timestamp(second + 4)},
        "after": {**source, "startedAt": timestamp(second + 11), "completedAt": timestamp(second + 15)},
    }


class StabilityTests(unittest.TestCase):
    def test_bracketed_rehearsal_covers_every_preference_and_withdrawal_restoration(self):
        for phase in ("ExpressRoute", "VpnGateway", "ASPath", "withdrawn", "restored"):
            with self.subTest(phase=phase):
                gate = Stability(withdrawn=phase == "withdrawn")
                for second in (0, 30, 60):
                    observed, sources = bracket(second)
                    observed["hub"]["properties"]["hubRoutingPreference"] = (
                        phase if phase in ("ExpressRoute", "VpnGateway", "ASPath") else "ASPath")
                    if phase == "withdrawn":
                        observed["defaultTable"]["value"] = [
                            row for row in observed["defaultTable"]["value"]
                            if row["addressPrefixes"] != ["172.30.101.0/24"]]
                        for source in sources.values():
                            source["erAdvertisements"] = ["172.30.100.0/24"]
                    result = gate.observe_bracketed(observed, **sources)
                    self.assertEqual(result["stable"], second == 60)

    def test_changed_source_identity_restarts_unchanged_route_window(self):
        for key, changed in (("vpnOriginAsn", 65021), ("erPeerIdentity", "/different/peer"),
                             ("erExportAttributesSha256", "c" * 64),
                             ("vpnExportAttributesSha256", "d" * 64)):
            with self.subTest(key=key):
                gate = Stability()
                for second in (0, 30):
                    observed, sources = bracket(second)
                    gate.observe_bracketed(observed, **sources)
                for second in (60, 90, 120):
                    observed, sources = bracket(second, **{key: changed})
                    result = gate.observe_bracketed(observed, **sources)
                    self.assertEqual(result["stable"], second == 120)

    def test_source_change_within_bracket_invalidates_even_unchanged_winner(self):
        for key, changed in (("vpnOriginAsn", 65021), ("erExportAttributesSha256", "c" * 64)):
            with self.subTest(key=key):
                gate = Stability()
                for second in (0, 30):
                    observed, sources = bracket(second)
                    gate.observe_bracketed(observed, **sources)
                observed, sources = bracket(60)
                sources["after"][key] = changed
                self.assertFalse(gate.observe_bracketed(observed, **sources)["sourceAndControlWitnessesValid"])

    def test_failed_bracket_discards_accumulated_samples_even_if_caller_retries(self):
        for kind in ("missing-attributes", "malformed-attributes", "wrong-table", "malformed-hub", "partial"):
            with self.subTest(kind=kind):
                gate = Stability()
                for second in (0, 30):
                    observed, sources = bracket(second)
                    gate.observe_bracketed(observed, **sources)
                observed, sources = bracket(60)
                if kind == "missing-attributes":
                    del sources["before"]["erExportAttributesSha256"]
                elif kind == "malformed-attributes":
                    sources["after"]["vpnExportAttributesSha256"] = ""
                elif kind == "wrong-table":
                    observed["tableId"] = "/different/table"
                elif kind == "malformed-hub":
                    del observed["hub"]["properties"]
                else:
                    observed["defaultTable"]["nextLink"] = "more-results"
                with self.assertRaises(SafeFailure):
                    gate.observe_bracketed(observed, **sources)
                for second in (90, 120, 150):
                    observed, sources = bracket(second)
                    self.assertEqual(gate.observe_bracketed(observed, **sources)["stable"], second == 150)

    def test_bracket_rejects_stale_unbracketed_or_wrong_scope_observations(self):
        for kind in ("configured", "stale", "unbracketed", "wrong-table", "wrong-hub", "partial"):
            with self.subTest(kind=kind):
                observed, sources = bracket(0)
                if kind == "configured":
                    sources["before"]["kind"] = "external-device-config"
                elif kind == "stale":
                    sources["before"]["startedAt"] = "2026-12-15T19:00:00+00:00"
                elif kind == "unbracketed":
                    sources["after"]["startedAt"] = sources["before"]["startedAt"]
                elif kind == "wrong-table":
                    observed["tableId"] = "/different/table"
                elif kind == "wrong-hub":
                    observed["hub"]["id"] = "/different/hub"
                else:
                    observed["defaultTable"]["nextLink"] = "more-results"
                with self.assertRaises(SafeFailure):
                    Stability().observe_bracketed(observed, **sources)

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
