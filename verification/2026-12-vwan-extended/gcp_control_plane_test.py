import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import gcp_control_plane as gcp


class GoogleLabTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.lab = gcp.Lab(Path(self.directory.name) / "ledger.json")
        self.lab.state = {
            "schema": 1, "projectId": "jomore-vwan-test", "projectNumber": "123",
            "projectCreateAttempted": True, "labels": {**gcp.LABELS, "run_id": "test"},
            "cleanupBy": (gcp.now() + dt.timedelta(hours=4)).isoformat(),
            "workStopsAt": (gcp.now() + dt.timedelta(hours=3)).isoformat(),
        }

    def project(self):
        return {"projectId": "jomore-vwan-test", "projectNumber": "123",
                "labels": self.lab.state["labels"], "lifecycleState": "ACTIVE"}

    def test_changed_project_identity_blocks_deletion(self):
        project = self.project()
        project["projectNumber"] = "456"
        with patch.object(gcp, "cloud", return_value=project) as cloud:
            with self.assertRaises(gcp.SafeFailure):
                self.lab.cleanup()
            self.assertEqual(cloud.call_count, 1)

    def test_owned_project_deletion_is_rechecked_not_claimed_purged(self):
        project = self.project()
        deleted = {**project, "lifecycleState": "DELETE_REQUESTED"}
        with patch.object(gcp, "cloud", side_effect=[project, None, deleted]) as cloud:
            self.lab.cleanup()
        self.assertEqual(cloud.call_args_list[1].args,
                         ("projects", "delete", "jomore-vwan-test"))
        self.assertTrue(self.lab.state["cleanup"]["projectDeletionRequested"])
        self.assertIn("not-final-purge", self.lab.state["cleanup"]["boundary"])

    def test_withdraw_preserves_common_prefix_and_records_runtime(self):
        self.lab.state["router"] = {"bgpPeers": [{"advertiseMode": "DEFAULT"}]}
        self.lab.state["routerStatus"] = {"result": {"bgpPeerStatus": []}}
        self.lab.state["capturedAt"] = gcp.now().isoformat()
        with patch.object(self.lab, "capture"), patch.object(gcp, "cloud") as cloud:
            self.lab.advertise(True)
        args = cloud.call_args.args
        self.assertIn("--set-advertisement-ranges=172.30.100.0/24", args)
        self.assertNotIn("172.30.101.0/24", " ".join(args))
        self.assertEqual(self.lab.state["advertisementTransitions"][0]["requestedPrefixes"],
                         ["172.30.100.0/24"])
        self.assertEqual(self.lab.summary()["upPeerCount"], 0)

    def test_attachment_removed_before_project_deletion(self):
        project = self.project()
        deleted = {**project, "lifecycleState": "DELETE_REQUESTED"}
        self.lab.state["resources"] = [{"kind": "attachment", "name": gcp.ATTACHMENT}]
        attachment = {"name": gcp.ATTACHMENT, "description": "jomore-vwan-test"}
        with patch.object(gcp, "cloud",
                          side_effect=[project, [attachment], None, [], None, deleted]) as cloud:
            self.lab.cleanup()
        self.assertEqual(cloud.call_args_list[2].args[:4],
                         ("compute", "interconnects", "attachments", "delete"))
        self.assertIn("--filter=region:europe-north1", cloud.call_args_list[1].args)
        self.assertEqual(cloud.call_args_list[4].args[:2], ("projects", "delete"))
        self.assertTrue(self.lab.state["cleanup"]["attachmentAbsent"])

    def test_per_peer_override_blocks_false_withdrawal(self):
        self.lab.state["router"] = {"bgpPeers": [{"advertiseMode": "CUSTOM"}]}
        with patch.object(self.lab, "capture"), patch.object(gcp, "cloud") as cloud:
            with self.assertRaises(gcp.SafeFailure):
                self.lab.advertise(True)
        cloud.assert_not_called()

    def test_nonminimum_bandwidth_blocks_activation(self):
        self.lab.state["privateAttachment"] = {
            "state": "PENDING_CUSTOMER", "bandwidth": "BPS_1G"}
        with patch.object(self.lab, "capture"), patch.object(gcp, "cloud") as cloud:
            with self.assertRaises(gcp.SafeFailure):
                self.lab.activate()
        cloud.assert_not_called()

    def test_pairing_key_never_in_public_summary(self):
        self.lab.state["privateAttachment"] = {
            "pairingKey": "SECRET-PAIRING-KEY", "state": "PENDING_PARTNER"}
        self.assertNotIn("SECRET-PAIRING-KEY", json.dumps(self.lab.summary()))

    def test_expired_budget_blocks_advertisement_before_cloud_access(self):
        self.lab.state["workStopsAt"] = (gcp.now() - dt.timedelta(seconds=1)).isoformat()
        with patch.object(gcp, "cloud") as cloud:
            with self.assertRaises(gcp.SafeFailure):
                self.lab.advertise(False)
        cloud.assert_not_called()


if __name__ == "__main__":
    unittest.main()
