import base64
import contextlib
import copy
import datetime as dt
import io
import json
import os
import unittest
from unittest.mock import patch

import provider_actions as actions
import provider_transport


MCR = "11111111-1111-4111-8111-111111111111"
FIRST = "22222222-2222-4222-8222-222222222222"
SECOND = "33333333-3333-4333-8333-333333333333"
KEY = "44444444-4444-4444-8444-444444444444"
NAME = "jomore-copilot-unit-mcr"
OWNED = [{"uid": MCR, "name": NAME}]


class FakeProvider(actions.Provider):
    def __init__(self, responses):
        super().__init__("not-a-real-token")
        self.responses = iter(responses)
        self.calls = []

    def call(self, method, path, body=None, missing_ok=False):
        self.calls.append((method, path, body))
        value = next(self.responses)
        if isinstance(value, Exception):
            raise value
        return value


def product(**extra):
    return {"productUid": MCR, "productName": NAME, "productType": "MCR2",
            "contractTermMonths": 1, "associatedVxcs": [], **extra}


def prices(*names):
    return [{"serviceName": name, "price": {"currency": "EUR", "monthlyRate": 10}} for name in names]


def mcr_spec(**extra):
    return {"action": "mcr", "locationId": 10, "name": NAME, "mode": "validate",
            "currency": "EUR", "maximumMonthlyRate": 10, **extra}


def google_spec(**extra):
    return {"action": "google-vxc", "mcrUid": MCR, "mcrName": NAME, "ownedProducts": OWNED,
            "pairingKey": KEY + "/europe-north1/1", "endpoints": [
                {"productUid": FIRST, "name": "jomore-copilot-unit-google"}],
            "mode": "validate", "currency": "EUR", "maximumMonthlyRate": 10, **extra}


class ProviderTests(unittest.TestCase):
    def test_vxc_admin_change_prevalidates_every_owned_child(self):
        first = {"uid": FIRST, "name": NAME + "-first"}
        second = {"uid": SECOND, "name": NAME + "-second"}
        child = product(productUid=FIRST, productName=first["name"], productType="VXC")
        provider = FakeProvider([child, product(productUid=SECOND, productName=second["name"])])
        with self.assertRaises(actions.Failure):
            provider.execute({"action": "set-owned-vxcs-shutdown", "products": [first, second],
                              "ownedProducts": [first, second], "shutdown": True})
        self.assertTrue(all(call[0] == "GET" for call in provider.calls))

    def test_vxc_admin_change_is_not_cancellation_or_a_new_order(self):
        child = {"uid": FIRST, "name": NAME + "-vxc"}
        observed = product(productUid=FIRST, productName=child["name"], productType="VXC")
        for shutdown in (True, False):
            provider = FakeProvider([observed, None])
            receipt = provider.execute({"action": "set-owned-vxcs-shutdown", "products": [child],
                                        "ownedProducts": [child], "shutdown": shutdown})
            self.assertEqual(provider.calls[-1],
                             ("PUT", "/v3/product/vxc/" + FIRST, {"shutdown": shutdown}))
            self.assertEqual(receipt["shutdown"], shutdown)
            self.assertIn("runtime-readback-required", receipt["status"])
        provider = FakeProvider([])
        with self.assertRaises(actions.Failure):
            provider.execute({"action": "set-owned-vxcs-shutdown", "products": [child],
                              "ownedProducts": [child], "shutdown": "false"})
        self.assertEqual(provider.calls, [])

    def test_batch_cancellation_rejects_parent_before_any_mutation(self):
        provider = FakeProvider([product()])
        with self.assertRaises(actions.Failure):
            provider.execute({"action": "cancel-owned-vxcs", "products": OWNED,
                              "ownedProducts": OWNED, "externalAttachmentsReleased": True})
        self.assertTrue(all(call[0] == "GET" for call in provider.calls))

    def test_batch_cancellation_uses_only_exact_creation_proven_children(self):
        child = {"uid": FIRST, "name": NAME + "-vxc"}
        observed = product(productUid=FIRST, productName=child["name"], productType="VXC")
        provider = FakeProvider([observed, observed, None])
        receipt = provider.execute({"action": "cancel-owned-vxcs", "products": [child],
                                    "ownedProducts": OWNED + [child],
                                    "externalAttachmentsReleased": True})
        self.assertEqual(receipt["products"][0]["uid"], FIRST)
        self.assertEqual(provider.calls[-1][1], "/v3/product/" + FIRST + "/action/CANCEL_NOW")

    def test_batch_readback_verifies_every_owned_product_and_reports_bad_contract(self):
        provider = FakeProvider([product(), product(contractTermMonths=12)])
        receipt = provider.execute({"action": "inspect-owned", "ownedProducts": OWNED * 2})
        self.assertEqual([item["status"] for item in receipt["products"]],
                         ["observed-no-minimum-term", "contract-unconfirmed-stop-orders"])
        self.assertTrue(all(call[0] == "GET" for call in provider.calls))

    def test_mcr_diagnostics_preserve_empty_and_flag_oversized_evidence(self):
        for routes, complete in (([], True), (None, False), (["x" * 2000], False)):
            provider = FakeProvider([product(), routes])
            receipt = provider.execute({"action": "mcr-routes", "uid": MCR,
                                        "name": NAME, "ownedProducts": OWNED})
            self.assertEqual(receipt["complete"], complete)
            if complete:
                self.assertEqual(receipt["routes"], [])
            else:
                self.assertNotIn("routes", receipt)

    def test_preferred_endpoint_is_returned_even_when_catalog_exceeds_receipt_limit(self):
        ports = [{"locationId": i, "productUid": FIRST} for i in range(10)]
        provider = FakeProvider([{"megaports": ports}])
        receipt = provider.execute({"action": "lookup-google",
                                    "pairingKey": KEY + "/europe-north1/any",
                                    "preferredLocationId": 9})
        self.assertEqual(receipt["endpoints"][0]["locationId"], 9)
        self.assertTrue(receipt["truncated"])

    def test_google_any_domain_key_is_preserved_in_order_and_lookup(self):
        key = KEY + "/europe-north1/any"
        spec = google_spec(pairingKey=key)
        payload = actions.build_order(spec)[0]["associatedVxcs"][0]
        self.assertEqual(payload["bEnd"]["partnerConfig"]["pairingKey"], key)
        provider = FakeProvider([{"megaports": []}])
        self.assertEqual(provider.execute({"action": "lookup-google", "pairingKey": key})["status"],
                         "lookup-only")
        self.assertIn("%2Fany", provider.calls[0][1])

    def test_orders_force_no_minimum_term_and_no_renewal(self):
        for spec in (mcr_spec(), google_spec()):
            order = actions.build_order(spec)[0]
            row = order.get("associatedVxcs", [order])[0]
            self.assertEqual(row["term"], 1)
            self.assertIs(row["autoRenewTerm"], False)
            self.assertNotIn("contractTerm", row)
            if "aEnd" in row:
                self.assertNotIn("partnerConfig", row["aEnd"])
                self.assertNotIn("vlan", row["bEnd"])

    def test_names_and_distinct_azure_paths_are_enforced(self):
        with self.assertRaises(actions.Failure):
            actions.build_order(mcr_spec(name="other-vendor-lab"))
        with self.assertRaises(actions.Failure):
            actions.build_order({"action": "azure-vxcs", "mcrUid": MCR, "serviceKey": KEY,
                                 "endpoints": [{"productUid": FIRST, "name": NAME}] * 2})

    def test_exact_price_rows_currency_and_finite_ceiling(self):
        for response, maximum in ((prices(NAME), 9), (prices("another"), 20),
                                  (prices(NAME) * 2, 20), (prices(NAME), float("inf"))):
            with self.assertRaises(actions.Failure):
                actions.validation_prices(response, [NAME], "EUR", maximum)
        bad = prices(NAME)
        bad[0]["price"]["currency"] = "USD"
        with self.assertRaises(actions.Failure):
            actions.validation_prices(bad, [NAME], "EUR", 10)
        self.assertEqual(len(actions.validation_prices(prices(NAME), [NAME], "EUR", 10)), 1)

    def test_commitment_and_setup_or_hourly_charge_blocks(self):
        for field in ("hourlySetup", "monthlySetup", "dailyRate", "hourlyRate"):
            bad = prices(NAME)
            bad[0]["price"][field] = 1
            with self.assertRaises(actions.Failure):
                actions.validation_prices(bad, [NAME], "EUR", 10)
        for field, value in (("term", 12), ("autoRenewTerm", True)):
            bad = prices(NAME)
            bad[0][field] = value
            with self.assertRaises(actions.Failure):
                actions.validation_prices(bad, [NAME], "EUR", 10)

    def test_validate_only_never_buys_missing_echo_is_recorded(self):
        provider = FakeProvider([[], prices(NAME)])
        receipt = provider.execute(mcr_spec())
        self.assertEqual(receipt["status"], "validated-not-purchased")
        self.assertIsNone(receipt["prices"][0]["termEcho"])
        self.assertFalse(any(path.endswith("/buy") for _, path, _ in provider.calls))

    def test_buy_revalidates_exact_payload_digest(self):
        spec = mcr_spec(mode="buy")
        payload = actions.build_order(spec)
        spec["validatedPayloadSha256"] = actions.fingerprint(payload)
        provider = FakeProvider([[], prices(NAME), [product()]])
        receipt = provider.execute(spec)
        self.assertEqual(receipt["products"][0]["uid"], MCR)
        self.assertEqual(provider.calls[-2][2], provider.calls[-1][2])
        self.assertIn("requires-product-readback", receipt["status"])

    def test_changed_payload_or_existing_name_never_buys(self):
        for responses in ([[], prices(NAME)], [[product()]]):
            provider = FakeProvider(responses)
            with self.assertRaises(actions.Failure):
                provider.execute(mcr_spec(mode="buy", validatedPayloadSha256="bad"))
            self.assertFalse(any(path.endswith("/buy") for _, path, _ in provider.calls))

    def test_google_pairing_compatibility_and_catalog_are_both_required(self):
        spec = google_spec()
        name = spec["endpoints"][0]["name"]
        lookup = {"bandwidths": [50], "megaports": [{"productUid": FIRST}]}
        catalog = [{"productUid": FIRST, "connectType": "GOOGLE"}]
        provider = FakeProvider([product(), [], lookup, catalog, prices(name)])
        self.assertEqual(provider.execute(spec)["status"], "validated-not-purchased")
        wrong = copy.deepcopy(lookup)
        wrong["megaports"][0]["productUid"] = SECOND
        provider = FakeProvider([product(), [], wrong])
        with self.assertRaises(actions.Failure):
            provider.execute(spec)
        provider = FakeProvider([product(), [], lookup, [{"productUid": FIRST, "connectType": "AZURE"}]])
        with self.assertRaises(actions.Failure):
            provider.execute(spec)

    def test_cleanup_rejects_unowned_and_live_or_unknown_children(self):
        for children in (None, [{"productUid": FIRST, "provisioningStatus": "LIVE"}],
                         [{"productUid": FIRST}]):
            provider = FakeProvider([product(associatedVxcs=children)])
            with self.assertRaises(actions.Failure):
                provider.execute({"action": "cancel", "uid": MCR, "name": NAME,
                                  "ownedProducts": OWNED, "externalAttachmentsReleased": True})
            self.assertEqual(len(provider.calls), 1)
        provider = FakeProvider([])
        with self.assertRaises(actions.Failure):
            provider.execute({"action": "cancel", "uid": MCR, "name": NAME, "ownedProducts": []})
        self.assertEqual(provider.calls, [])

    def test_cleanup_requires_release_receipt_and_reports_only_submitted(self):
        for released in (False, True):
            provider = FakeProvider([product(), {}])
            spec = {"action": "cancel", "uid": MCR, "name": NAME, "ownedProducts": OWNED,
                    "externalAttachmentsReleased": released}
            if not released:
                with self.assertRaises(actions.Failure):
                    provider.execute(spec)
            else:
                self.assertEqual(provider.execute(spec)["status"], "cancellation-submitted-not-yet-verified")
                self.assertTrue(provider.calls[-1][1].endswith("/action/CANCEL_NOW"))

    def test_product_readback_does_not_invent_contract_or_renewal(self):
        for term, status in ((1, "observed-no-minimum-term"), (None, "contract-unconfirmed-stop-orders"),
                             (12, "contract-unconfirmed-stop-orders")):
            provider = FakeProvider([product(contractTermMonths=term)])
            self.assertEqual(provider.execute({"action": "inspect", "uid": MCR, "name": NAME,
                                               "ownedProducts": OWNED})["status"], status)
        for observed, status in (({"_notFound": True}, "owned-product-verified-not-found"),
                                 (product(provisioningStatus="DECOMMISSIONED"),
                                  "owned-product-verified-terminal")):
            provider = FakeProvider([observed])
            self.assertEqual(provider.execute({"action": "inspect", "uid": MCR, "name": NAME,
                                               "ownedProducts": OWNED})["status"], status)

    def test_guest_output_is_authenticated_envelope_not_commercial_plaintext(self):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        private = rsa.generate_private_key(public_exponent=65537, key_size=4096)
        public = private.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        provider = FakeProvider([[], prices(NAME)])
        env = {"QUOTE_PUBLIC_KEY": public, "PROVIDER_OPERATION": json.dumps(mcr_spec()),
               "VAULT_TOKEN": "synthetic-vault-token", "VAULT_HOST": "test.vault.azure.net",
               "PRIVATE_IP": "10.0.0.4"}
        output = io.StringIO()
        with patch.dict(os.environ, env), patch.object(actions, "authenticate", return_value=provider):
            with contextlib.redirect_stdout(output):
                actions.main()
        text = output.getvalue()
        self.assertLess(len(text), 3800)
        for forbidden in ("monthlyRate", "EUR", "synthetic-vault-token", NAME):
            self.assertNotIn(forbidden, text)
        envelope = json.loads(text)
        key = private.decrypt(base64.b64decode(envelope["key"]),
                              padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                                           algorithm=hashes.SHA256(), label=None))
        receipt = json.loads(AESGCM(key).decrypt(base64.b64decode(envelope["nonce"]),
                                                base64.b64decode(envelope["ciphertext"]), b"vwan-provider-v1"))
        self.assertEqual(receipt["status"], "validated-not-purchased")

    def test_http_allowlist_blocks_arbitrary_provider_actions_before_network(self):
        provider = actions.Provider("synthetic")
        for method, path, body in (("DELETE", "/v2/products", None),
                                   ("PUT", "/v2/product/mcr2/" + MCR, {"term": 12}),
                                   ("GET", "/v2/anything", None)):
            with self.assertRaises(actions.Failure):
                provider.call(method, path, body)

    def test_transport_refuses_unowned_vm_before_azure_calls(self):
        with self.assertRaises(provider_transport.SafeFailure):
            provider_transport.run_protected(
                arm=None, vm_id="unowned", vault_id="unread", private_ip="10.0.0.4",
                operation=mcr_spec(), ledger={"resources": []}, tags={}, save=lambda: None)

    def test_transport_protected_roundtrip_replaces_command_and_rejects_repeated_buy(self):
        tags = {"lab": "true", "created_by": "copilot-lab", "run_id": "unit-test"}
        vm_id = "/subscriptions/" + MCR + "/resourceGroups/unit/providers/Microsoft.Compute/virtualMachines/unit"
        ledger = {"resources": [{"id": vm_id, "kind": "vm", "status": "created"}],
                  "cleanupStartsBy": (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1)).isoformat()}

        class FakeArm:
            current = None
            response = None
            submitted = None

            def get(self, identity, version, missing_ok=False):
                if identity == vm_id:
                    return {"location": "swedencentral", "tags": tags}
                if identity == vm_id + "/runCommands":
                    return {"value": []}
                return self.current

            def operation(self, method, identity, version, body, seconds=None):
                self.current = body
                if body["properties"]["source"]["script"] == "true":
                    return body
                self.submitted = copy.deepcopy(body)
                environment = {item["name"]: item["value"] for item in
                               body["properties"]["parameters"] + body["properties"]["protectedParameters"]}
                source = body["properties"]["source"]["script"]
                source = source.removeprefix("python3 - <<'PY'\n").removesuffix("\nPY\n")
                source = source.replace(
                    "provider_module.main()",
                    "provider_module.authenticate=lambda *args: "
                    "__import__('types').SimpleNamespace(execute=lambda op: "
                    "{'status':'unit-roundtrip','prices':[{'monthlyRate':12.34}]})\n"
                    "provider_module.main()")
                output = io.StringIO()
                with patch.dict(os.environ, environment), contextlib.redirect_stdout(output):
                    exec(compile(source, "<guest-test>", "exec"), {})
                self.response = {"properties": {"instanceView": {
                    "output": output.getvalue(), "executionState": "Succeeded", "exitCode": 0}}}
                return body

            def request(self, method, path):
                return self.response, {}

        arm = FakeArm()
        saves = []
        operation = mcr_spec(mode="buy", validatedPayloadSha256="synthetic-digest")
        # A separate module dictionary emulates the guest without replacing local imports.
        original_vault = __import__("sys").modules["bootstrap_guest"]
        try:
            with patch.object(provider_transport, "az", return_value={"accessToken": "synthetic-token"}):
                result = provider_transport.run_protected(
                    arm=arm, vm_id=vm_id,
                    vault_id="/subscriptions/" + MCR + "/resourceGroups/shared/providers/Microsoft.KeyVault/vaults/unit",
                    private_ip="10.0.0.4", operation=operation, ledger=ledger, tags=tags,
                    save=lambda: saves.append(copy.deepcopy(ledger)))
        finally:
            __import__("sys").modules["bootstrap_guest"] = original_vault
        self.assertEqual(result["status"], "unit-roundtrip")
        self.assertEqual(arm.current["properties"]["source"]["script"], "true")
        self.assertEqual(arm.current["properties"]["protectedParameters"], [])
        self.assertNotIn("synthetic-token", json.dumps(saves))
        self.assertNotIn("synthetic-digest", arm.submitted["properties"]["source"]["script"])
        self.assertNotIn("monthlyRate", arm.response["properties"]["instanceView"]["output"])
        with self.assertRaises(provider_transport.SafeFailure):
            provider_transport.run_protected(
                arm=arm, vm_id=vm_id, vault_id="unreached", private_ip="10.0.0.4",
                operation=operation, ledger=ledger, tags=tags, save=lambda: None)


if __name__ == "__main__":
    unittest.main()
