"""Parent orchestration for creation-proven, privately priced provider actions."""

import argparse
import json
from pathlib import Path

import bootstrap_helper as bootstrap
from control_plane_relay import load_lab
from provider_transport import run_protected


class ProviderLab:
    def __init__(self, config, directory):
        self.directory = Path(directory)
        self.host = load_lab(config, self.directory / "relay-control-plane-ledger.json")
        self.base_path = self.directory / "azure-control-plane-ledger.json"
        self.base = json.loads(self.base_path.read_text())
        self.google = json.loads((self.directory / "gcp-control-plane-ledger.json").read_text())
        historical = json.loads((self.directory / "ledger.json").read_text())
        self.quote = historical["privateCommercialQuote"]
        self.state = self.host.state.setdefault("providerPlan", {
            "names": {
                "mcr": "jomore-" + self.host.tags["run_id"] + "-mcr",
                "primary": "jomore-" + self.host.tags["run_id"] + "-er-primary",
                "secondary": "jomore-" + self.host.tags["run_id"] + "-er-secondary",
                "google": "jomore-" + self.host.tags["run_id"] + "-google",
            },
            "ownedProducts": [], "steps": {},
        })

    def call(self, operation):
        result = run_protected(
            arm=self.host.arm,
            vm_id=self.host.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm"),
            vault_id=self.host.vault_id, private_ip=self.host.state["privateIp"],
            operation={**operation, "ownedProducts": self.state["ownedProducts"]},
            ledger=self.host.state, tags=self.host.tags, save=self.host.save,
        )
        if result["status"] in ("blocked-no-provider-mutation", "uncertain-reconcile-before-retry"):
            self.state["lastBlocker"] = result
            self.host.save()
            raise bootstrap.SafeFailure(
                "Provider step blocked; encrypted reason retained in private ledger; no blind buy retry")
        self.state.pop("lastBlocker", None)
        self.host.save()
        return result

    def circuit(self):
        identity = self.base["groupId"] + "/providers/Microsoft.Network/expressRouteCircuits/" \
                   + self.base["prefix"] + "-er"
        return self.host.arm.get(identity, bootstrap.NETWORK)

    def discover(self):
        if any("jomore" not in name for name in self.state["names"].values()):
            if self.state["ownedProducts"] or any(
                    op.get("mode") == "buy" for op in self.host.state.get("providerOperations", [])):
                raise bootstrap.SafeFailure("Cannot rename an attempted provider purchase")
            self.state["names"] = {key: "jomore-" + name
                                   for key, name in self.state["names"].items()}
            self.host.save()
        names = list(self.state["names"].values())
        if not self.state.get("baseline"):
            baseline = []
            for selected in (names[:3], names[3:]):
                receipt = self.call({"action": "baseline", "names": selected})
                if receipt["products"]:
                    raise bootstrap.SafeFailure("A prospective provider name exists; do not adopt it")
                baseline.append(receipt)
            self.state["baseline"] = baseline
            self.host.save()
        if not self.state.get("azureLookup"):
            key = self.circuit()["properties"]["serviceKey"]
            self.state["azureLookup"] = self.call({"action": "lookup-azure", "serviceKey": key})
            key = None
            self.host.save()
        self.state["googleLookup"] = self.call({
            "action": "lookup-google", "pairingKey": self.google["privateAttachment"]["pairingKey"],
            "preferredLocationId": self.quote["quoteRequests"][0]["locationId"]})
        self.host.save()

    def buy(self, kind):
        if not self.state.get("baseline"):
            raise bootstrap.SafeFailure("Provider exact-name baseline is required before orders")
        if kind in self.state["steps"]:
            raise bootstrap.SafeFailure("Provider stage already recorded; inspect, never duplicate purchase")
        base = json.loads(self.base_path.read_text())
        base["providerProductsCreated"] = list(self.state["names"].values())
        temporary = self.base_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(base, indent=2) + "\n")
        temporary.replace(self.base_path)
        currency = self.quote["prices"][0]["currency"]
        if kind == "mcr":
            reference = next(p["monthlyRate"] for p in self.quote["prices"] if p["productType"] == "MCR2")
            operation = {
                "action": "mcr", "locationId": self.quote["quoteRequests"][0]["locationId"],
                "name": self.state["names"]["mcr"],
                "maximumMonthlyRate": reference * 1.10,
            }
        else:
            mcr = self.state["steps"].get("mcr", {}).get("products", [])
            if len(mcr) != 1:
                raise bootstrap.SafeFailure("One creation-returned MCR is required")
            inspection = self.call({"action": "inspect", "uid": mcr[0]["uid"], "name": mcr[0]["name"]})
            if inspection["status"] != "observed-no-minimum-term":
                raise bootstrap.SafeFailure("MCR No Minimum Term contract not independently confirmed")
            operation = {"action": "azure-vxcs" if kind == "azure" else "google-vxc",
                         "mcrUid": mcr[0]["uid"], "mcrName": mcr[0]["name"]}
            lookup = self.state["azureLookup" if kind == "azure" else "googleLookup"]
            if kind == "azure" and lookup.get("truncated"):
                raise bootstrap.SafeFailure("Compatible endpoint lookup truncated; do not guess")
            if kind == "azure":
                endpoints = []
                for role in ("primary", "secondary"):
                    matches = [p for p in lookup["endpoints"] if p.get("type") == role]
                    if len(matches) != 1:
                        raise bootstrap.SafeFailure("Azure primary/secondary endpoint ambiguous")
                    endpoints.append({"productUid": matches[0]["productUid"],
                                      "name": self.state["names"][role]})
                operation["serviceKey"] = self.circuit()["properties"]["serviceKey"]
                reference = next(p["monthlyRate"] for p in self.quote["prices"] if p["productType"] == "VXC")
                operation["maximumMonthlyRate"] = reference * 2 * 1.10
            else:
                endpoints = lookup["endpoints"]
                if not endpoints:
                    raise bootstrap.SafeFailure("No Google pairing-compatible provider endpoint")
                # All returned choices are pairing-compatible. Select
                # deterministically; the guest independently rechecks catalog.
                preferred = self.quote["quoteRequests"][0]["locationId"]
                selected = sorted(endpoints, key=lambda p: (
                    p.get("locationId") != preferred, p["productUid"]))[0]
                endpoints = [{"productUid": selected["productUid"], "name": self.state["names"]["google"]}]
                operation["pairingKey"] = self.google["privateAttachment"]["pairingKey"]
                # The earlier monthly ceiling blocked validation without a buy.
                # Use the documented 28-day allocation cycle for an indicative
                # EUR 1/hour equivalent, not a guaranteed invoice or billing cap.
                if currency != "EUR":
                    raise bootstrap.SafeFailure("Google ephemeral price ceiling requires the observed EUR account")
                operation["maximumMonthlyRate"] = 672
                self.state["googleBudget"] = {
                    "currency": currency, "maximumMonthlyRate": 672,
                    "indicativeTwoHourEquivalent": 2, "allocationHours": 672,
                    "boundary": "agent-ceiling-not-provider-billing-cap-or-final-invoice"}
                self.host.save()
            operation["endpoints"] = endpoints
        operation.update({"mode": "validate", "currency": currency})
        validated = self.call(operation)
        if validated["status"] != "validated-not-purchased":
            raise bootstrap.SafeFailure("Exact provider order validation did not pass")
        self.state.setdefault("validated", {})[kind] = validated
        self.host.save()
        operation.update({"mode": "buy", "validatedPayloadSha256": validated["payloadSha256"]})
        result = self.call(operation)
        operation.clear()
        if result["status"] != "buy-returned-requires-product-readback":
            raise bootstrap.SafeFailure("Provider buy outcome requires exact-name reconciliation")
        expected = set(result["productNames"])
        if {p["name"] for p in result["products"]} != expected:
            raise bootstrap.SafeFailure("Creation-returned product identities do not match exact order")
        self.state["steps"][kind] = result
        for product in result["products"]:
            item = {"uid": product["uid"], "name": product["name"]}
            if item not in self.state["ownedProducts"]:
                self.state["ownedProducts"].append(item)
        self.host.save()

    def inspect(self):
        self.state["inspections"] = self.call({"action": "inspect-owned"})["products"]
        self.host.save()

    def routes(self):
        products = self.state["steps"].get("mcr", {}).get("products", [])
        if len(products) != 1:
            raise bootstrap.SafeFailure("Exactly one creation-returned MCR is required")
        self.state["mcrRouteDiagnostics"] = self.call({"action": "mcr-routes", **{
            key: products[0][key] for key in ("uid", "name")}})
        self.host.save()

    def cancel(self):
        base = json.loads(self.base_path.read_text())
        google = json.loads((self.directory / "gcp-control-plane-ledger.json").read_text())
        if (not base.get("externalProviderDependenciesReleased", {}).get(
                "connectionsAndPrivatePeeringAbsent")
                or not google.get("cleanup", {}).get("attachmentAbsent")):
            raise bootstrap.SafeFailure("External connection/peering and Google attachment release required")
        terminal = {"owned-product-verified-not-found", "owned-product-verified-terminal"}
        # A nonterminal VXC blocks parent MCR cancellation in the guest as well.
        mcr_names = {item["name"] for item in self.state["steps"].get("mcr", {}).get("products", [])}
        ordered = sorted(self.state["ownedProducts"], key=lambda item: item["name"] in mcr_names)
        attempts = self.state.setdefault("cancellationAttempts", {})
        observations = self.state.setdefault("cancellationObservations", {})
        self.inspect()
        for product, receipt in zip(self.state["ownedProducts"], self.state["inspections"], strict=True):
            observations[product["uid"]] = receipt
        self.host.save()
        children = [item for item in ordered if item["name"] not in mcr_names
                    and observations[item["uid"]]["status"] not in terminal]
        unattempted = [item for item in children if item["uid"] not in attempts]
        if unattempted:
            for item in unattempted:
                attempts[item["uid"]] = {"state": "attempted-no-blind-retry"}
            self.host.save()
            self.state["vxcCancellationBatch"] = self.call({
                "action": "cancel-owned-vxcs", "products": unattempted,
                "externalAttachmentsReleased": True})
            self.host.save()
            return
        if children:
            return
        for product in ordered:
            if observations[product["uid"]]["status"] in terminal:
                continue
            if product["uid"] not in attempts:
                attempts[product["uid"]] = {"state": "attempted-no-blind-retry"}
                self.host.save()
                attempts[product["uid"]] = self.call({
                    "action": "cancel", **product, "externalAttachmentsReleased": True})
                self.host.save()
            return
        if any(op.get("mode") == "buy" and op["state"] not in (
                "buy-returned-requires-product-readback", "blocked-no-provider-mutation")
                for op in self.host.state.get("providerOperations", [])):
            raise bootstrap.SafeFailure("Uncertain order requires reconciliation before cleanup is complete")
        owned = {(item["uid"], item["name"]) for item in self.state["ownedProducts"]}
        for operation in self.host.state.get("providerOperations", []):
            if (operation.get("mode") != "buy"
                    or operation["state"] != "buy-returned-requires-product-readback"):
                continue
            receipt = operation.get("privateReceipt", {})
            created = receipt.get("products", [])
            if (not created
                    or {item["name"] for item in created} != set(receipt.get("productNames", []))
                    or any((item["uid"], item["name"]) not in owned for item in created)):
                raise bootstrap.SafeFailure(
                    "Creation-returned order is not fully reconciled into owned products")
        base["providerProductsCreated"] = []
        base["providerCleanupVerifiedAt"] = bootstrap.now().isoformat()
        temporary = self.base_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(base, indent=2) + "\n")
        temporary.replace(self.base_path)
        self.state["cleanupVerifiedAt"] = bootstrap.now().isoformat()
        self.host.save()

    def summary(self):
        return {"status": "provider-stage-recorded-not-route-graded",
                "ownedProductCount": len(self.state["ownedProducts"]),
                "recordedStages": list(self.state["steps"]),
                "commercialAmounts": "private-ledger-only",
                "blocker": self.state.get("lastBlocker", {}).get("status"),
                "providerCleanupVerified": bool(self.state.get("cleanupVerifiedAt"))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("discover", "mcr", "azure", "google", "inspect", "cancel",
                                          "routes"))
    parser.add_argument("--config", required=True)
    parser.add_argument("--private-directory", required=True)
    args = parser.parse_args()
    lab = ProviderLab(args.config, args.private_directory)
    if args.action == "discover":
        lab.discover()
    elif args.action == "inspect":
        lab.inspect()
    elif args.action == "cancel":
        lab.cancel()
    elif args.action == "routes":
        lab.routes()
    else:
        lab.buy(args.action)
    print(json.dumps(lab.summary()))


if __name__ == "__main__":
    try:
        main()
    except bootstrap.SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        raise SystemExit(2)
    except Exception:
        print('{"status":"blocked","reason":"Provider orchestration failed; inspect private ledger without retrying a buy"}')
        raise SystemExit(2)
