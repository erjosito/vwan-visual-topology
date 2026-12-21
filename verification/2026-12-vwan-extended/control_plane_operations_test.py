import unittest
import datetime as dt
import subprocess
from unittest.mock import Mock, patch

import bootstrap_helper as bootstrap
from control_plane_operations import Operations, er_session_state


class ObservationTests(unittest.TestCase):
    def test_only_secret_bearing_commands_require_a_replacement_execution(self):
        for protected, count in ((None, 1), ({"VPN_OPERATION": "private-config"}, 2)):
            with self.subTest(protected=bool(protected)):
                ops = Operations.__new__(Operations)
                ops.host = Mock()
                ops.host.state = {"resources": []}
                ops.host.tags = {"run_id": "owned"}
                ops.host.rid.return_value = "/owned/vm"
                ops.host.owned.return_value = True
                ops.host.arm.get.side_effect = [
                    {"tags": ops.host.tags}, {"value": []}, None,
                    {"properties": {"source": {"script": "true"}, "protectedParameters": []}}]
                ops.host.arm.request.return_value = ({"properties": {"instanceView": {
                    "exitCode": 0, "executionState": "Succeeded", "output": "observed"}}}, {})
                self.assertEqual(ops.guest("unique", "nonsecret-code", protected), "observed")
                self.assertEqual(ops.host.arm.operation.call_count, count)
                if protected:
                    replacement = ops.host.arm.operation.call_args.args[3]["properties"]
                    self.assertEqual(replacement["protectedParameters"], [])
                    self.assertEqual(replacement["source"]["script"], "true")

    def operations(self):
        ops = Operations.__new__(Operations)
        ops.base = Mock()
        ops.base.state = {}
        ops.base.arm.subscription = "explicit-subscription"
        ops.host = Mock()
        ops.host.state = {"deadline": (bootstrap.now() + dt.timedelta(hours=2)).isoformat()}
        ops.rid = Mock(return_value="/owned/hub")
        return ops

    def test_snapshot_uses_cli_final_async_result_in_exact_table_context(self):
        ops = self.operations()
        routes = {"value": [{"addressPrefixes": ["172.30.100.0/24"]}]}
        with patch("control_plane_operations.bootstrap.az", return_value=routes) as az:
            result = ops.snapshot("baseline")
        self.assertEqual(result["defaultTable"], routes)
        az.assert_called_once_with(
            "network", "vhub", "get-effective-routes", "--ids", "/owned/hub",
            "--subscription", "explicit-subscription", "--resource-type", "RouteTable",
            "--resource-id", "/owned/hub/hubRouteTables/defaultRouteTable")
        ops.base.arm.operation.assert_not_called()

    def test_preference_requires_matching_independent_readback(self):
        ops = self.operations()
        ops.base.arm.get.return_value = {"properties": {"hubRoutingPreference": "ExpressRoute"}}
        with patch("control_plane_operations.shutil.which", return_value="az"), \
                patch("control_plane_operations.subprocess.run", return_value=Mock(returncode=0)), \
                patch("control_plane_operations.time.sleep"):
            with self.assertRaises(bootstrap.SafeFailure):
                ops.preference("VpnGateway")
        self.assertEqual(ops.base.state["preferenceChanges"][0]["state"],
                         "submitted-awaiting-independent-readback")

    def test_preference_submits_once_and_waits_for_completed_independent_state(self):
        ops = self.operations()
        ops.base.arm.get.side_effect = [
            {"properties": {"hubRoutingPreference": "VpnGateway", "provisioningState": "Updating"}},
            {"properties": {"hubRoutingPreference": "VpnGateway", "provisioningState": "Succeeded",
                            "routingState": "Provisioned"}}]
        with patch("control_plane_operations.shutil.which", return_value="az"), \
                patch("control_plane_operations.subprocess.run",
                      return_value=Mock(returncode=0)) as run, \
                patch("control_plane_operations.time.sleep") as sleep:
            ops.preference("VpnGateway")
        run.assert_called_once()
        args = run.call_args.args[0]
        self.assertEqual(args[args.index("--no-wait") + 1], "true")
        self.assertEqual(args[args.index("--output") + 1], "none")
        sleep.assert_called_once_with(10)
        self.assertEqual(ops.base.state["preferenceChanges"][0]["state"], "independently-confirmed")

    def test_preference_submission_timeout_never_replays_mutation(self):
        ops = self.operations()
        with patch("control_plane_operations.shutil.which", return_value="az"), \
                patch("control_plane_operations.subprocess.run",
                      side_effect=subprocess.TimeoutExpired("az", 60)) as run:
            with self.assertRaisesRegex(bootstrap.SafeFailure, "without replaying"):
                ops.preference("VpnGateway")
        run.assert_called_once()
        ops.base.arm.get.assert_not_called()

    def test_disconnect_waits_existing_er_delete_without_waiting_for_vpn(self):
        ops = self.operations()
        ops.base.state = {"groupId": "/owned/group", "resources": [
            {"id": "/owned/expressRouteConnections/er"}]}
        ops.rid.side_effect = lambda kind, suffix: (
            "/owned" if kind == "expressRouteGateways" else "/owned/" + kind)
        ops.base.owned.return_value = True
        ops.base.arm.get.side_effect = [
            {}, None, {"properties": {"provisioningState": "Deleting"}},
            {"properties": {"provisioningState": "Deleting"}}, None, None, None]
        with patch("control_plane_operations.time.sleep") as sleep:
            ops.disconnect()
        ops.base.arm.operation.assert_not_called()
        sleep.assert_called_once_with(10)
        self.assertTrue(ops.base.state["externalProviderDependenciesReleased"][
            "connectionsAndPrivatePeeringAbsent"])
        self.assertFalse(any("vpnConnection" in str(call) for call in ops.base.arm.get.call_args_list))

    def test_disconnect_does_not_release_provider_while_er_deletion_remains_pending(self):
        ops = self.operations()
        ops.base.state = {"groupId": "/owned/group", "resources": [
            {"id": "/owned/expressRouteConnections/er"}]}
        ops.rid.side_effect = lambda kind, suffix: (
            "/owned" if kind == "expressRouteGateways" else "/owned/" + kind)
        ops.base.owned.return_value = True
        ops.base.arm.get.side_effect = lambda identity, *args, **kwargs: (
            None if "routingIntent" in identity else {"properties": {"provisioningState": "Deleting"}})
        with patch("control_plane_operations.time.sleep"):
            with self.assertRaisesRegex(bootstrap.SafeFailure, "has not completed"):
                ops.disconnect()
        self.assertNotIn("externalProviderDependenciesReleased", ops.base.state)
        ops.base.arm.operation.assert_not_called()

    def test_failed_speaker_observation_is_saved_but_never_passed(self):
        ops = self.operations()
        ops.host = Mock()
        ops.host.state = {"deadline": (bootstrap.now() + dt.timedelta(hours=2)).isoformat()}
        ops.guest = Mock(return_value='{"bgp":{"exitCode":1,"output":""}}')
        with self.assertRaises(bootstrap.SafeFailure):
            ops.speaker_snapshot("baseline")
        self.assertIn("baseline", ops.host.state["speakerObservations"])
        ops.host.save.assert_called_once()

    def test_routing_changes_stop_with_provider_cleanup_time_remaining(self):
        ops = self.operations()
        ops.host.state["deadline"] = (bootstrap.now() + dt.timedelta(minutes=59)).isoformat()
        with patch("control_plane_operations.subprocess.run") as run:
            with self.assertRaises(bootstrap.SafeFailure):
                ops.preference("VpnGateway")
        run.assert_not_called()

    def test_speaker_reset_is_scoped_and_requires_a_recovery_witness(self):
        ops = self.operations()
        ops.guest = Mock(return_value='{"status":"speaker-bgp-reenabled-recovery-required",'
                                      '"downObservation":"azure BGP down"}')
        result = ops.restart_speaker_bgp("aspath")
        script = ops.guest.call_args.args[1]
        compile(script.split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0], "<speaker-reset>", "exec")
        self.assertIn("bird('disable','azure')", script)
        self.assertIn("finally:", script)
        self.assertIn("bird('enable','azure')", script)
        self.assertNotIn("systemctl", script)
        self.assertIn("recovery-required", result["status"])
        self.assertIn("aspath", ops.host.state["bgpRestarts"])

    def test_er_summary_distinguishes_down_empty_and_phase_specific_prefix_counts(self):
        def state(value, minimum=1):
            return er_session_state([
                {"as": 65515, "neighbor": "192.0.2.9", "statePfxRcd": "4"},
                {"as": 65515, "neighbor": "192.0.2.10", "statePfxRcd": "4"},
                {"as": 133937, "neighbor": "192.0.2.1", "statePfxRcd": value},
            ], peer_asn=133937, peer_prefix="192.0.2.0/30", minimum_prefixes=minimum)
        self.assertTrue(state("2")["establishedWithPrefixes"])
        self.assertTrue(state("1")["establishedWithPrefixes"])
        self.assertFalse(state("1", 2)["establishedWithPrefixes"])
        self.assertTrue(state("2", 2)["establishedWithPrefixes"])
        self.assertTrue(state("Connect")["explicitlyDown"])
        self.assertTrue(state("Idle")["explicitlyDown"])
        self.assertEqual(state("Idle")["peerCount"], 1)
        for value in ("0", "", "Unknown", "Established"):
            result = state(value)
            self.assertFalse(result["establishedWithPrefixes"])
            self.assertFalse(result["explicitlyDown"])
        with self.assertRaises(bootstrap.SafeFailure):
            er_session_state({"value": []}, peer_asn=133937, peer_prefix="192.0.2.0/30")
        for minimum in (0, -1, True):
            with self.subTest(minimum=minimum), self.assertRaises(bootstrap.SafeFailure):
                state("2", minimum)

    def test_er_summary_rejects_missing_or_ambiguous_customer_peers(self):
        customer = {"as": 133937, "neighbor": "192.0.2.1", "statePfxRcd": "2"}
        for rows in (
            [{"as": 65515, "neighbor": "192.0.2.1", "statePfxRcd": "4"}],
            [{**customer, "neighbor": "198.51.100.1"}],
            [customer, {**customer, "neighbor": "192.0.2.2"}],
            [{**customer, "neighbor": "invalid"}],
        ):
            with self.subTest(rows=rows), self.assertRaises(bootstrap.SafeFailure):
                er_session_state({"value": rows}, peer_asn=133937, peer_prefix="192.0.2.0/30")

    def test_er_snapshot_uses_explicit_cli_scope_and_each_customer_peering_subnet(self):
        ops = self.operations()
        ops.base.state = {"groupId": "/subscriptions/explicit/resourceGroups/owned-group", "prefix": "owned"}
        ops.base.owned.return_value = True
        ops.base.arm.get.side_effect = [
            {}, {"properties": {"peerASN": 133937, "primaryPeerAddressPrefix": "192.0.2.0/30",
                                "secondaryPeerAddressPrefix": "198.51.100.0/30"}}]
        payloads = [[{"as": 133937, "neighbor": address, "statePfxRcd": "2"}]
                    for address in ("192.0.2.1", "198.51.100.1")]
        with patch("control_plane_operations.bootstrap.az", side_effect=payloads) as az:
            result = ops.er_peer_snapshot("recovery")
        self.assertTrue(all(value["state"]["establishedWithPrefixes"] for value in result.values()))
        for call, path in zip(az.call_args_list, ("primary", "secondary"), strict=True):
            self.assertNotIn("--ids", call.args)
            self.assertEqual(call.args[call.args.index("--resource-group") + 1], "owned-group")
            self.assertEqual(call.args[call.args.index("--name") + 1], "owned-er")
            self.assertEqual(call.args[call.args.index("--path") + 1], path)

    def er_reset(self, failure=None):
        ops = self.operations()
        ops.config_path, ops.directory = "private-config", "private-directory"
        provider = Mock()
        provider.host = ops.host
        provider.state = {"names": {"primary": "owned-primary", "secondary": "owned-secondary"},
                          "ownedProducts": [{"uid": "first", "name": "owned-primary"},
                                            {"uid": "second", "name": "owned-secondary"}]}
        if failure:
            provider.call.side_effect = [failure, {"status": "restore-submitted"}]
        ops.er_peer_snapshot = Mock(return_value={
            path: {"state": {"explicitlyDown": True}} for path in ("primary", "secondary")})
        return ops, provider

    def test_er_reset_restores_both_owned_paths_when_submission_is_uncertain(self):
        ops, provider = self.er_reset(bootstrap.SafeFailure("uncertain"))
        with patch("provider_control_plane.ProviderLab", return_value=provider):
            with self.assertRaisesRegex(bootstrap.SafeFailure, "uncertain"):
                ops.restart_er_bgp("baseline")
        self.assertEqual([call.args[0]["shutdown"] for call in provider.call.call_args_list], [True, False])
        ops.er_peer_snapshot.assert_not_called()
        self.assertNotIn("downWitness", ops.host.state["erBgpRestarts"]["baseline"])

    def test_er_reset_requires_both_path_down_witnesses_before_returning(self):
        ops, provider = self.er_reset()
        with patch("provider_control_plane.ProviderLab", return_value=provider):
            result = ops.restart_er_bgp("baseline")
        self.assertIn("recovery-required", result["status"])
        self.assertEqual(len(ops.host.state["erBgpRestarts"]["baseline"]["downWitness"]), 2)
        self.assertIs(ops.host, provider.host)


if __name__ == "__main__":
    unittest.main()
