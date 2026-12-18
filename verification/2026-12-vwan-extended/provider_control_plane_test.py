import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

import bootstrap_helper as bootstrap
from provider_control_plane import ProviderLab


class CancellationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.lab = ProviderLab.__new__(ProviderLab)
        self.lab.directory = Path(self.temporary.name)
        self.lab.base_path = self.lab.directory / "azure-control-plane-ledger.json"
        self.lab.base_path.write_text(json.dumps({
            "providerProductsCreated": ["mcr", "vxc"],
            "externalProviderDependenciesReleased": {"connectionsAndPrivatePeeringAbsent": True}}))
        (self.lab.directory / "gcp-control-plane-ledger.json").write_text(json.dumps({
            "cleanup": {"attachmentAbsent": True}}))
        self.mcr = {"uid": "mcr", "name": "jomore-mcr"}
        self.vxc = {"uid": "vxc", "name": "jomore-vxc"}
        self.lab.state = {
            "ownedProducts": [self.mcr, self.vxc],
            "steps": {"mcr": {"products": [self.mcr]}}}
        self.lab.host = Mock()
        self.lab.host.state = {"providerOperations": []}

    def test_pending_child_blocks_mcr_cancellation_and_group_cleanup(self):
        self.lab.call = Mock(side_effect=[
            {"products": [{"status": "observed-no-minimum-term"}] * 2},
            {"status": "vxc-cancellations-submitted-not-yet-verified"}])
        self.lab.cancel()
        self.assertEqual([call.args[0]["action"] for call in self.lab.call.call_args_list],
                         ["inspect-owned", "cancel-owned-vxcs"])
        self.assertEqual(self.lab.call.call_args_list[-1].args[0]["products"], [self.vxc])
        self.assertNotIn("cleanupVerifiedAt", self.lab.state)
        self.assertTrue(json.loads(self.lab.base_path.read_text())["providerProductsCreated"])

    def test_all_independently_terminal_products_release_group_cleanup(self):
        self.lab.call = Mock(return_value={"products": [
            {"status": "owned-product-verified-terminal"}] * 2})
        self.lab.cancel()
        self.assertIn("cleanupVerifiedAt", self.lab.state)
        self.assertEqual(json.loads(self.lab.base_path.read_text())["providerProductsCreated"], [])
        self.assertEqual(self.lab.call.call_args.args[0]["action"], "inspect-owned")

    def test_uncertain_order_does_not_disappear_behind_known_terminal_products(self):
        self.lab.host.state["providerOperations"] = [{"mode": "buy", "state": "attempted-no-retry"}]
        self.lab.call = Mock(return_value={"products": [
            {"status": "owned-product-verified-not-found"}] * 2})
        with self.assertRaises(bootstrap.SafeFailure):
            self.lab.cancel()
        self.assertNotIn("cleanupVerifiedAt", self.lab.state)
        self.assertTrue(json.loads(self.lab.base_path.read_text())["providerProductsCreated"])

    def test_returned_purchase_missing_from_owned_inventory_blocks_cleanup_success(self):
        self.lab.host.state["providerOperations"] = [{
            "mode": "buy", "state": "buy-returned-requires-product-readback",
            "privateReceipt": {"products": [{"uid": "unregistered", "name": "jomore-unregistered"}],
                               "productNames": ["jomore-unregistered"]}}]
        self.lab.call = Mock(return_value={"products": [
            {"status": "owned-product-verified-not-found"}] * 2})
        with self.assertRaisesRegex(bootstrap.SafeFailure, "not fully reconciled"):
            self.lab.cancel()
        self.assertNotIn("cleanupVerifiedAt", self.lab.state)
        self.assertTrue(json.loads(self.lab.base_path.read_text())["providerProductsCreated"])


if __name__ == "__main__":
    unittest.main()
