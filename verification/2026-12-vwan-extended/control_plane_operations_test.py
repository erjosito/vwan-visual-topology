import unittest
import datetime as dt
import subprocess
from unittest.mock import Mock, patch

import bootstrap_helper as bootstrap
from control_plane_operations import Operations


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
        ops.host.state = {"deadline": (bootstrap.now() + dt.timedelta(hours=1)).isoformat()}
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
        ops.host.state = {"deadline": (bootstrap.now() + dt.timedelta(hours=1)).isoformat()}
        ops.guest = Mock(return_value='{"bgp":{"exitCode":1,"output":""}}')
        with self.assertRaises(bootstrap.SafeFailure):
            ops.speaker_snapshot("baseline")
        self.assertIn("baseline", ops.host.state["speakerObservations"])
        ops.host.save.assert_called_once()

    def test_routing_changes_stop_with_provider_cleanup_time_remaining(self):
        ops = self.operations()
        ops.host.state["deadline"] = (bootstrap.now() + dt.timedelta(minutes=34)).isoformat()
        with patch("control_plane_operations.subprocess.run") as run:
            with self.assertRaises(bootstrap.SafeFailure):
                ops.preference("VpnGateway")
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
