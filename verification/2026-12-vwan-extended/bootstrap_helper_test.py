"""Offline tests: no Azure/Megaport requests or token acquisition."""

import contextlib
import base64
import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


helper = load("bootstrap_helper")
guest = load("bootstrap_guest")
SUB = "00000000-0000-0000-0000-000000000001"
VAULT = f"/subscriptions/{SUB}/resourceGroups/shared/providers/Microsoft.KeyVault/vaults/test-vault"


class HelperTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        config = {"subscriptionId": SUB, "vaultResourceId": VAULT, "sshPublicKeyPath": "unused.pub"}
        self.lab = helper.Bootstrap(config, Path(self.temp.name) / "ledger.json")
        self.lab.state = {
            "config": config, "groupId": self.lab.group,
            "groupCreateAttempted": True, "resources": [], "vaultConnectionIds": [],
            "baselineVault": {"configurationSha256": "unchanged", "connections": []},
            "cleanupStartsBy": (helper.now() + dt.timedelta(minutes=90)).isoformat(),
            "deadline": (helper.now() + dt.timedelta(hours=2)).isoformat(),
        }

    def test_expired_budget_blocks_create_before_request(self):
        self.lab.state["cleanupStartsBy"] = (helper.now() - dt.timedelta(seconds=1)).isoformat()
        with patch.object(self.lab.arm, "get") as get:
            with self.assertRaises(helper.SafeFailure):
                self.lab.create(self.lab.rid("Microsoft.Network/publicIPAddresses", "test"),
                                helper.NETWORK, {}, "pip")
            get.assert_not_called()

    def test_rejects_arm_host_and_subscription_before_token(self):
        for path in ("https://evil.example/collect", f"/subscriptions/{'2'*36}/resourceGroups/test"):
            with patch.object(helper, "az") as az:
                with self.assertRaises(helper.SafeFailure):
                    self.lab.arm.request("GET", path)
                az.assert_not_called()

    def test_shared_group_and_unledgered_resource_never_deleted(self):
        for owned, resources in ((False, []), (True, [{"id": self.lab.group + "/unexpected"}])):
            with self.subTest(owned=owned), \
                    patch.object(self.lab, "reconcile_connection"), \
                    patch.object(self.lab.arm, "get", side_effect=[
                        {"tags": self.lab.tags if owned else {}}, None]), \
                    patch.object(self.lab.arm, "request", return_value=({"value": resources}, {})), \
                    patch.object(self.lab.arm, "operation") as operation:
                with self.assertRaises(helper.SafeFailure):
                    self.lab.cleanup()
                operation.assert_not_called()

    def test_preexisting_vault_attachment_not_adopted(self):
        identity = VAULT + "/privateEndpointConnections/preexisting"
        self.lab.state["baselineVault"]["connections"] = [identity.lower()]
        vault = {"properties": {"privateEndpointConnections": [{
            "id": identity, "properties": {"privateEndpoint": {
                "id": self.lab.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe")}}}]}}
        with patch.object(self.lab.vault_arm, "get", return_value=vault):
            with self.assertRaises(helper.SafeFailure):
                self.lab.reconcile_connection()
        self.assertEqual(self.lab.state["vaultConnectionIds"], [])

    def test_partial_vm_disk_requires_both_owned_vm_reference_and_managed_by(self):
        vm_id = self.lab.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm")
        disk_id = self.lab.rid("Microsoft.Compute/disks", "bootstrap-osdisk")
        for managed_by in (vm_id, vm_id + "-other"):
            with self.subTest(managed_by=managed_by):
                self.lab.state["resources"] = [
                    {"id": disk_id, "version": helper.DISK, "kind": "disk",
                     "status": "anticipated-vm-child"},
                    {"id": vm_id, "version": helper.COMPUTE, "kind": "vm",
                     "status": "attempted"},
                ]
                deleted = []
                vm = {"id": vm_id, "tags": self.lab.tags, "properties": {
                    "storageProfile": {"osDisk": {"managedDisk": {"id": disk_id}}}}}

                def get(identity, version, missing_ok=False):
                    if identity == self.lab.group:
                        return None if deleted else {"tags": self.lab.tags}
                    if identity == vm_id:
                        return vm
                    if identity == disk_id:
                        return {"id": disk_id, "managedBy": managed_by}
                    return None

                def delete(method, identity, version, **kwargs):
                    self.assertEqual((method, identity), ("DELETE", self.lab.group))
                    deleted.append(identity)

                with patch.object(self.lab, "reconcile_connection"), \
                        patch.object(self.lab.arm, "get", side_effect=get), \
                        patch.object(self.lab.arm, "request", return_value=(
                            {"value": [vm, {"id": disk_id}]}, {})), \
                        patch.object(self.lab.arm, "operation", side_effect=delete), \
                        patch.object(self.lab.vault_arm, "get", return_value={}), \
                        patch.object(helper, "vault_snapshot",
                                     return_value=self.lab.state["baselineVault"]):
                    if managed_by == vm_id:
                        self.lab.cleanup()
                        self.assertEqual(deleted, [self.lab.group])
                    else:
                        with self.assertRaises(helper.SafeFailure):
                            self.lab.cleanup()
                        self.assertEqual(deleted, [])

    def test_command_token_is_protected_and_cleared_even_on_failure(self):
        self.lab.state["privateIp"] = "10.246.2.4"
        calls = []

        def operation(method, identity, version, body, **kwargs):
            calls.append(json.loads(json.dumps(body)))
            if len(calls) == 1:
                raise helper.SafeFailure("simulated guest failure")
            return {}

        with patch.object(helper, "az", return_value={"accessToken": "fake-secret-token"}), \
                patch.object(self.lab.arm, "get", side_effect=[
                    None, {"properties": {"protectedParameters": [], "source": {"script": "true"}}}]), \
                patch.object(self.lab.arm, "operation", side_effect=operation):
            with self.assertRaises(helper.SafeFailure):
                self.lab.quote()
        self.assertEqual(calls[0]["properties"]["protectedParameters"],
                         [{"name": "VAULT_TOKEN", "value": "fake-secret-token"}])
        self.assertNotIn("fake-secret-token", calls[0]["properties"]["source"]["script"])
        self.assertNotIn("fake-secret-token", json.dumps(calls[0]["properties"]["parameters"]))
        self.assertEqual(calls[1]["properties"]["protectedParameters"], [])
        self.assertTrue(self.lab.state["protectedParametersClearPutSucceeded"])
        self.assertNotIn("fake-secret-token", self.lab.ledger_path.read_text())

    def test_fixed_template_has_no_identity_or_ingress_exception(self):
        properties = self.lab.vm_properties("nic-id", "ssh-rsa public")
        self.assertNotIn("identity", properties)
        self.assertEqual(properties["hardwareProfile"]["vmSize"], "Standard_B2ts_v2")
        self.assertEqual(properties["storageProfile"]["osDisk"]["diskSizeGB"], 30)
        self.assertTrue(properties["osProfile"]["linuxConfiguration"]["disablePasswordAuthentication"])

    def test_capacity_failure_prevents_vm_creation(self):
        baseline = self.lab.state["baselineVault"]
        with patch.object(self.lab.arm, "operation", return_value={"tags": self.lab.tags}), \
                patch.object(self.lab, "capacity", side_effect=helper.SafeFailure("capacity blocked")), \
                patch.object(self.lab, "create") as create:
            with self.assertRaises(helper.SafeFailure):
                self.lab.provision(baseline, "ssh-rsa public")
            create.assert_not_called()
        self.assertTrue(self.lab.state["groupCreated"])
        self.assertEqual(self.lab.state["resources"], [])

    def test_verified_owned_empty_group_cleanup_receipt(self):
        def get(identity, version, missing_ok=False):
            if identity == self.lab.group:
                if not getattr(get, "deleted", False):
                    return {"tags": self.lab.tags}
                return None
            return None

        def delete(method, identity, version, **kwargs):
            self.assertEqual(method, "DELETE")
            self.assertEqual(identity, self.lab.group)
            get.deleted = True

        with patch.object(self.lab, "reconcile_connection"), \
                patch.object(self.lab.arm, "get", side_effect=get), \
                patch.object(self.lab.arm, "request", return_value=({"value": []}, {})), \
                patch.object(self.lab.arm, "operation", side_effect=delete), \
                patch.object(self.lab.vault_arm, "get", return_value={}), \
                patch.object(helper, "vault_snapshot", return_value=self.lab.state["baselineVault"]):
            self.lab.cleanup()
        self.assertTrue(self.lab.state["cleanup"]["groupAbsent"])
        self.assertTrue(self.lab.state["cleanup"]["withinTwoHours"])

class GuestTests(unittest.TestCase):
    def test_provider_mutations_and_redirect_hosts_blocked_before_http(self):
        for host, method, path in (
            ("api.megaport.com", "POST", "/v3/networkdesign/buy"),
            ("api.megaport.com", "DELETE", "/v2/product/test"),
            ("api.megaport.com.evil.example", "POST", "/v4/pricebook/product"),
            ("test-vault.vault.azure.net", "GET", "/secrets/other?api-version=7.4"),
        ):
            with self.subTest(path=path), patch.object(guest.http.client, "HTTPSConnection") as connection:
                with self.assertRaises(guest.SafeFailure):
                    guest.request(host, method, path)
                connection.assert_not_called()

    def test_missing_ambiguous_prices_rejected(self):
        for price in ({}, {"productType": "MCR2", "currency": "USD", "monthlyRate": True},
                      {"productType": "MCR2", "currency": "USD", "monthlyRate": -1},
                      {"productType": "MCR2", "currency": "USD", "monthlyRate": float("nan")},
                      {"productType": "VXC", "currency": "USD", "monthlyRate": 100}):
            with self.subTest(price=price), self.assertRaises(guest.SafeFailure):
                guest.price_summary({"data": price}, "MCR2", "USD")

    def test_guest_quote_uses_only_quote_contract_and_omits_credentials(self):
        calls = []

        def request(host, method, path, headers=None, body=None, address=None):
            calls.append((host, method, path, body))
            if host.endswith(".vault.azure.net"):
                return {"value": "fake-credential"}
            if host == "auth-m2m.megaport.com":
                return {"access_token": "fake-provider-token"}
            if path == "/v2/market":
                return {"data": [{"active": True, "country": "DE", "currencyEnum": "EUR",
                                  "billingContactEmail": "must-not-retain@example.test"}]}
            if path == "/v2/locations":
                return {"data": [
                    {"id": 60, "status": "Active", "market": "DE", "metro": "Frankfurt",
                     "products": {"mcr": True, "mcr2": [1000]}},
                    {"id": 100, "metro": "Stockholm"}]}
            if path.startswith("/v2/dropdowns/"):
                return {"data": [{"locationId": 100, "connectType": "AZURE", "productUid": "public-port"}]}
            if path == "/v4/pricebook/product":
                return {"data": {"productType": json.loads(body)["productType"],
                                 "currency": "EUR", "monthlyRate": 100}}
            if path == "/v3/networkdesign/validate":
                return {"data": [{"productType": "MCR2", "price": {"monthlyRate": 100}}]}
            self.fail("unexpected request")

        with patch.object(guest, "request", side_effect=request):
            result = guest.quote("test-vault.vault.azure.net", "10.246.2.4", "fake-vault-token")
        serialized = json.dumps(result)
        for forbidden in ("fake-credential", "fake-provider-token", "fake-vault-token",
                          "must-not-retain@example.test"):
            self.assertNotIn(forbidden, serialized)
        self.assertLess(len(json.dumps(result, separators=(",", ":"))), 3800)
        self.assertEqual(result["mcrOrderValidation"]["request"][0]["term"], 1)
        self.assertIs(result["mcrOrderValidation"]["request"][0]["autoRenewTerm"], False)
        self.assertIsNone(result["mcrOrderValidation"]["autoRenewTermEcho"])
        self.assertEqual(result["vxcMultiplicity"], 2)
        self.assertFalse(any("/buy" in call[2] for call in calls))
        from cryptography.hazmat.primitives.asymmetric import rsa
        key = rsa.generate_private_key(public_exponent=65537, key_size=4096).public_key()
        encrypted = guest.encrypt_prices(result, key)
        self.assertLess(len(json.dumps(encrypted, separators=(",", ":"))), 3800)

    def test_protected_environment_token_removed_before_quote(self):
        with patch.dict(guest.os.environ, {"VAULT_TOKEN": "fake-vault-token",
                                          "VAULT_HOST": "test-vault.vault.azure.net",
                                          "PRIVATE_IP": "10.246.2.4",
                                          "QUOTE_PUBLIC_KEY": "public-placeholder"}), \
                patch.object(guest, "load_public_key"), \
                patch.object(guest, "encrypt_prices", side_effect=lambda result, key: result), \
                patch.object(guest, "quote", return_value={"status": "quoted-not-purchased"}) as quote, \
                contextlib.redirect_stdout(io.StringIO()):
            guest.main()
            quote.assert_called_once()
            self.assertNotIn("VAULT_TOKEN", guest.os.environ)

    def test_commercial_prices_encrypted_before_guest_output(self):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa

        private_key = rsa.generate_private_key(public_exponent=65537, key_size=4096)
        pem = private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        prices = [{"productType": "MCR2", "currency": "EUR", "monthlyRate": 9876.54321}]
        result = guest.encrypt_prices({"prices": prices}, guest.load_public_key(pem))
        self.assertNotIn("9876.54321", json.dumps(result))
        self.assertNotIn("prices", result)
        decoded = json.loads(private_key.decrypt(
            base64.b64decode(result["encryptedPrices"][0]),
            padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)))
        self.assertEqual(decoded, prices[0])


if __name__ == "__main__":
    unittest.main()
