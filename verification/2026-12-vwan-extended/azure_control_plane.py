"""Explicitly authorized control-plane lab deployment; all identities stay private."""

import argparse
import datetime as dt
import json
from pathlib import Path

import bootstrap_helper as bootstrap


NETWORK = bootstrap.NETWORK
RESOURCE = bootstrap.RESOURCE
DEPLOYMENT = "2025-04-01"
REGION = "swedencentral"


class Lab:
    def __init__(self, config, ledger):
        self.config = config
        self.path = Path(ledger).resolve()
        if self.path.is_relative_to(Path(__file__).resolve().parents[2]):
            raise bootstrap.SafeFailure("Private Azure ledger must be outside the repository")
        self.arm = bootstrap.Arm(config["subscriptionId"])
        self.state = None

    def save(self):
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    def load(self):
        self.state = json.loads(self.path.read_text(encoding="utf-8"))
        if (self.state.get("subscriptionId") != self.config["subscriptionId"]
                or self.state.get("schema") != 1):
            raise bootstrap.SafeFailure("Azure ledger/config mismatch")

    def owned(self, value):
        return all(value.get("tags", {}).get(k) == v for k, v in self.state["tags"].items())

    def budget(self):
        if bootstrap.now() >= dt.datetime.fromisoformat(self.state["workStopsAt"]):
            raise bootstrap.SafeFailure("Azure work cutoff reached; clean up owned resources")

    def prepare(self):
        if self.path.exists() or not self.path.parent.is_dir():
            raise bootstrap.SafeFailure("Fresh Azure ledger in an existing private directory required")
        prefix = "jomore-vwan-" + bootstrap.now().strftime("%H%M%S")
        run = prefix + "-20261215"
        group = ("/subscriptions/" + self.arm.subscription
                 + "/resourceGroups/lab-" + run)
        if self.arm.get(group, RESOURCE, missing_ok=True) is not None:
            raise bootstrap.SafeFailure("Proposed Azure group exists; refusing adoption")
        account = bootstrap.az("account", "show", "--subscription", self.arm.subscription)
        if account["id"].lower() != self.arm.subscription.lower() or account["state"] != "Enabled":
            raise bootstrap.SafeFailure("Selected Azure lab subscription unavailable")
        usage = bootstrap.az("network", "list-usages", "--location", REGION,
                             "--subscription", self.arm.subscription)
        for name, needed in (("VirtualNetworks", 3), ("PublicIPAddresses", 1),
                             ("IPv4StandardSkuPublicIpAddresses", 1)):
            rows = [r for r in usage if r["name"]["value"] == name]
            if len(rows) != 1 or int(rows[0]["currentValue"]) + needed > int(rows[0]["limit"]):
                raise bootstrap.SafeFailure("Insufficient explicit network quota for " + name)
        template = bootstrap.az("bicep", "build", "--file",
                                str(Path(__file__).with_name("control-plane.bicep")), "--stdout")
        tags = {"lab": "true", "created_by": "copilot-lab", "run_id": run}
        self.state = {
            "schema": 1, "subscriptionId": self.arm.subscription, "groupId": group,
            "prefix": prefix, "runId": run, "tags": tags, "groupCreateAttempted": True,
            "startedAt": bootstrap.now().isoformat(),
            "workStopsAt": (bootstrap.now() + dt.timedelta(hours=3)).isoformat(),
            "cleanupBy": (bootstrap.now() + dt.timedelta(hours=4)).isoformat(),
            "resources": [], "providerProductsCreated": [],
            "deploymentAttempted": False, "googleComputeInstancesCreated": [],
        }
        for resource_type, names in (
            ("virtualWans", [prefix + "-wan"]),
            ("virtualHubs", [prefix + "-hub"]),
            ("virtualNetworks", [prefix + "-spoke-0", prefix + "-spoke-1"]),
            ("expressRouteGateways", [prefix + "-ergw"]),
            ("vpnGateways", [prefix + "-vpngw"]),
            ("expressRouteCircuits", [prefix + "-er"]),
        ):
            for name in names:
                self.state["resources"].append({
                    "id": group + "/providers/Microsoft.Network/" + resource_type + "/" + name,
                    "type": resource_type, "status": "anticipated",
                })
        self.save()
        created = self.arm.operation("PUT", group, RESOURCE,
                                     {"location": REGION, "tags": tags})
        if not self.owned(created):
            raise bootstrap.SafeFailure("New Azure group tags not independently confirmed")
        self.state["groupCreated"] = True
        self.save()
        body = {"properties": {"mode": "Incremental", "template": template, "parameters": {
            "prefix": {"value": prefix}, "runId": {"value": run},
            "location": {"value": REGION},
        }}}
        deployment = group + "/providers/Microsoft.Resources/deployments/control-plane-base"
        self.arm.operation("POST", deployment + "/validate", DEPLOYMENT,
                           {"properties": {**body["properties"], "validationLevel": "Provider"}},
                           seconds=300)
        self.state["baseValidation"] = "passed"
        self.state["deploymentAttempted"] = True
        self.save()
        # Return after ARM accepts the request: the parent coordinates other
        # providers while managed gateways provision, rather than blocking here.
        self.arm.request("PUT", deployment + "?api-version=" + DEPLOYMENT, body)
        self.state["deploymentSubmittedAt"] = bootstrap.now().isoformat()
        self.save()

    def capture(self):
        group = self.arm.get(self.state["groupId"], RESOURCE)
        if not self.owned(group):
            raise bootstrap.SafeFailure("Azure task group ownership changed")
        deployment = self.state["groupId"] + "/providers/Microsoft.Resources/deployments/control-plane-base"
        value = self.arm.get(deployment, DEPLOYMENT)
        self.state["baseProvisioningState"] = value["properties"].get("provisioningState")
        # Deployment error text can carry resource/account IDs, so it remains
        # private; do not dump it as a CLI error or public report.
        self.state["privateDeploymentResult"] = value
        inventory, _ = self.arm.request("GET", self.state["groupId"] + "/resources?api-version=" + RESOURCE)
        if inventory.get("nextLink"):
            raise bootstrap.SafeFailure("Unexpected Azure inventory pagination")
        self.state["privateInventory"] = inventory["value"]
        self.state["capturedAt"] = bootstrap.now().isoformat()
        self.save()

    def cleanup(self):
        relay_path = self.path.with_name("relay-control-plane-ledger.json")
        if relay_path.exists():
            relay = json.loads(relay_path.read_text())
            if relay.get("config") != self.config:
                raise bootstrap.SafeFailure("Adjacent relay ledger belongs to a different configuration")
            if (any(item.get("mode") == "buy" for item in relay.get("providerOperations", []))
                    and not relay.get("providerPlan", {}).get("cleanupVerifiedAt")):
                raise bootstrap.SafeFailure("Independent relay ledger still requires provider cleanup")
        group = self.arm.get(self.state["groupId"], RESOURCE, missing_ok=True)
        if group is not None:
            if not self.state["groupCreateAttempted"] or not self.owned(group):
                raise bootstrap.SafeFailure("Azure group ownership uncertain; refusing deletion")
            inventory, _ = self.arm.request(
                "GET", self.state["groupId"] + "/resources?api-version=" + RESOURCE)
            if inventory.get("nextLink"):
                raise bootstrap.SafeFailure("Unexpected Azure inventory pagination")
            known = {r["id"].lower() for r in self.state["resources"]}
            if any(r["id"].lower() not in known or not self.owned(r)
                   for r in inventory["value"]):
                raise bootstrap.SafeFailure("Unledgered Azure resource/tags; refusing group deletion")
            if self.state["providerProductsCreated"]:
                raise bootstrap.SafeFailure("Provider products must be disconnected/deleted first")
            # Provider-facing ER dependencies are released before cancellation;
            # the independent VPN connection can be removed with this owned group.
            self.arm.operation("DELETE", self.state["groupId"], RESOURCE, seconds=3600)
        if self.arm.get(self.state["groupId"], RESOURCE, missing_ok=True) is not None:
            raise bootstrap.SafeFailure("Azure group absence not verified")
        self.state["cleanup"] = {
            "completedAt": bootstrap.now().isoformat(), "groupAbsent": True,
            "withinFourHours": bootstrap.now() <= dt.datetime.fromisoformat(self.state["cleanupBy"]),
        }
        self.save()

    def summary(self):
        return {
            "status": "cleaned" if self.state.get("cleanup") else "control-plane-deploying-not-graded",
            "baseValidation": self.state.get("baseValidation"),
            "baseProvisioningState": self.state.get("baseProvisioningState"),
            "region": REGION, "trafficEndpointVms": 0, "cleanup": self.state.get("cleanup"),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "capture", "cleanup"))
    parser.add_argument("--config", required=True)
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--approved-lab", action="store_true")
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text(encoding="utf-8-sig"))
    lab = Lab(config, args.ledger)
    if args.action == "prepare":
        if not args.approved_lab:
            raise bootstrap.SafeFailure("Concrete lab authorization required before creation")
        try:
            lab.prepare()
        except Exception:
            if lab.state is not None:
                lab.cleanup()
            raise
    else:
        lab.load()
        if args.action == "capture":
            lab.capture()
        else:
            lab.cleanup()
    print(json.dumps(lab.summary()))


if __name__ == "__main__":
    try:
        main()
    except bootstrap.SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        raise SystemExit(2)
    except Exception:
        print('{"status":"blocked","reason":"Azure control-plane operation failed; inspect private ledger"}')
        raise SystemExit(2)
