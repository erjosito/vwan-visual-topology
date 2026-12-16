import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

import azure_control_plane as azure
import bootstrap_helper as bootstrap


class AzureCleanupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.lab = azure.Lab.__new__(azure.Lab)
        self.lab.path = Path(self.temporary.name) / "azure-control-plane-ledger.json"
        self.lab.config = {"subscriptionId": "explicit"}
        self.lab.arm = Mock()
        self.lab.state = {
            "groupId": "/owned/group", "groupCreateAttempted": True,
            "tags": {"run_id": "owned"}, "resources": [],
            "providerProductsCreated": [],
            "cleanupBy": (bootstrap.now() + dt.timedelta(hours=1)).isoformat()}
        self.lab.save = Mock()

    def test_independent_provider_ledger_blocks_even_if_base_marker_was_lost(self):
        self.lab.path.with_name("relay-control-plane-ledger.json").write_text(json.dumps({
            "config": self.lab.config, "providerOperations": [{"mode": "buy"}],
            "providerPlan": {"ownedProducts": [{"uid": "created"}]}}))
        with self.assertRaises(bootstrap.SafeFailure):
            self.lab.cleanup()
        self.lab.arm.operation.assert_not_called()

    def test_unledgered_group_member_is_preserved(self):
        self.lab.arm.get.return_value = {"tags": self.lab.state["tags"]}
        self.lab.arm.request.return_value = ({"value": [
            {"id": "/unrelated/resource", "tags": self.lab.state["tags"]}]}, {})
        with self.assertRaises(bootstrap.SafeFailure):
            self.lab.cleanup()
        self.lab.arm.operation.assert_not_called()

    def test_ledgered_resource_with_changed_tags_is_preserved(self):
        self.lab.state["resources"] = [{"id": "/owned/resource"}]
        self.lab.arm.get.return_value = {"tags": self.lab.state["tags"]}
        self.lab.arm.request.return_value = ({"value": [
            {"id": "/owned/resource", "tags": {"run_id": "someone-else"}}]}, {})
        with self.assertRaises(bootstrap.SafeFailure):
            self.lab.cleanup()
        self.lab.arm.operation.assert_not_called()

    def test_group_delete_requires_independent_absence_readback(self):
        self.lab.arm.get.side_effect = [
            {"tags": self.lab.state["tags"]}, {"tags": self.lab.state["tags"]}]
        self.lab.arm.request.return_value = ({"value": []}, {})
        with self.assertRaises(bootstrap.SafeFailure):
            self.lab.cleanup()
        self.lab.arm.operation.assert_called_once()
        self.assertNotIn("cleanup", self.lab.state)


if __name__ == "__main__":
    unittest.main()
