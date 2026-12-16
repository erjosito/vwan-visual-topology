"""Owned, VM-free Google control-plane lab; private pairing keys never reach stdout."""

import argparse
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess


REGION = "europe-north1"
NETWORK = "jomore-vwan-network"
ROUTER = "jomore-vwan-router"
ATTACHMENT = "jomore-vwan-partner"
PREFIXES = ("172.30.100.0/24", "172.30.101.0/24")
LABELS = {"lab": "true", "created_by": "copilot-lab"}


class SafeFailure(Exception):
    pass


def now():
    return dt.datetime.now(dt.timezone.utc)


def cloud(*arguments):
    executable = shutil.which("gcloud.cmd") or shutil.which("gcloud")
    if not executable:
        raise SafeFailure("Google CLI missing")
    result = subprocess.run(
        [executable, *arguments, "--quiet", "--format=json"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=600,
        env={**os.environ, "CLOUDSDK_CORE_DISABLE_PROMPTS": "1",
             "CLOUDSDK_CORE_DISABLE_USAGE_REPORTING": "true"},
    )
    if result.returncode:
        raise SafeFailure("Google CLI operation failed; credential-bearing output suppressed")
    return json.loads(result.stdout) if result.stdout.strip() else None


class Lab:
    def __init__(self, path):
        self.path = Path(path).resolve()
        if self.path.is_relative_to(Path(__file__).resolve().parents[2]):
            raise SafeFailure("Google private ledger must be outside the repository")
        self.state = None

    def save(self):
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    def load(self):
        self.state = json.loads(self.path.read_text(encoding="utf-8"))
        if self.state.get("schema") != 1:
            raise SafeFailure("Unknown Google creation ledger")

    def budget(self):
        if now() >= dt.datetime.fromisoformat(self.state["workStopsAt"]):
            raise SafeFailure("Google work deadline reached; cleanup required")

    def owned(self):
        project = cloud("projects", "describe", self.state["projectId"])
        if (str(project.get("projectNumber")) != str(self.state["projectNumber"])
                or project.get("projectId") != self.state["projectId"]
                or not all(project.get("labels", {}).get(k) == v
                           for k, v in self.state["labels"].items())):
            raise SafeFailure("Google project ownership changed; refusing mutation")
        return project

    def prepare(self):
        if self.path.exists() or not self.path.parent.is_dir():
            raise SafeFailure("An unused ledger in an existing private directory is required")
        accounts = cloud("auth", "list", "--filter=status:ACTIVE")
        billing = cloud("billing", "accounts", "list", "--filter=open=true")
        if len(accounts) != 1 or len(billing) != 1:
            raise SafeFailure("Exactly one active Google identity and open billing account required")
        project_id = "jomore-vwan-" + now().strftime("%y%m%d%H%M%S")
        if cloud("projects", "list", "--filter=projectId=" + project_id):
            raise SafeFailure("Proposed Google project exists; refusing adoption")
        labels = {**LABELS, "run_id": project_id}
        self.state = {
            "schema": 1, "projectId": project_id, "projectNumber": None,
            "labels": labels, "projectCreateAttempted": True,
            "startedAt": now().isoformat(),
            "workStopsAt": (now() + dt.timedelta(hours=3)).isoformat(),
            "cleanupBy": (now() + dt.timedelta(hours=4)).isoformat(),
            "resources": [], "googleComputeInstancesCreated": [],
        }
        self.save()
        project = cloud("projects", "create", project_id, "--name=Jomore VWAN control plane",
                        "--labels=" + ",".join(k + "=" + v for k, v in labels.items()))
        if project.get("projectId") != project_id:
            raise SafeFailure("Created Google project identity mismatch")
        self.state["projectNumber"] = str(project["projectNumber"])
        self.save()
        self.owned()
        cloud("billing", "projects", "link", project_id,
              "--billing-account=" + billing[0]["name"].split("/")[-1])
        self.state["billingLinked"] = True
        self.save()
        cloud("services", "enable", "compute.googleapis.com", "--project=" + project_id)
        self.budget()
        for name, kind, arguments in (
            (NETWORK, "network", ("compute", "networks", "create", NETWORK,
                                 "--subnet-mode=custom", "--bgp-routing-mode=global")),
            (ROUTER, "router", ("compute", "routers", "create", ROUTER,
                               "--network=" + NETWORK, "--region=" + REGION, "--asn=16550",
                               "--advertisement-mode=custom",
                               "--set-advertisement-ranges=" + ",".join(PREFIXES))),
            (ATTACHMENT, "attachment",
             ("compute", "interconnects", "attachments", "partner", "create", ATTACHMENT,
              "--router=" + ROUTER, "--region=" + REGION,
              "--edge-availability-domain=any")),
        ):
            self.budget()
            self.state["resources"].append({"kind": kind, "name": name, "status": "attempted"})
            self.save()
            value = cloud(*arguments, "--description=" + project_id, "--project=" + project_id)
            self.state["resources"][-1]["status"] = "created"
            self.save()
            if kind == "attachment":
                self.state["privateAttachment"] = value
                self.save()
        self.capture()

    def capture(self):
        self.owned()
        project = "--project=" + self.state["projectId"]
        region = "--region=" + REGION
        attachment = cloud("compute", "interconnects", "attachments", "describe",
                           ATTACHMENT, region, project)
        router = cloud("compute", "routers", "describe", ROUTER, region, project)
        status = cloud("compute", "routers", "get-status", ROUTER, region, project)
        if (attachment.get("description") != self.state["projectId"]
                or router.get("description") != self.state["projectId"]):
            raise SafeFailure("Google router/attachment ownership marker changed")
        expected = "/regions/" + REGION + "/routers/" + ROUTER
        if not attachment.get("router", "").endswith(expected):
            raise SafeFailure("Google attachment points at an unexpected router")
        if int(router.get("bgp", {}).get("asn", 0)) != 16550:
            raise SafeFailure("Partner Cloud Router ASN differs from 16550")
        self.state["privateAttachment"] = attachment
        self.state["router"] = router
        self.state["routerStatus"] = status
        self.state["capturedAt"] = now().isoformat()
        self.save()
        return status

    def advertise(self, withdraw):
        self.budget()
        self.capture()
        peers = self.state["router"].get("bgpPeers", [])
        if any(peer.get("advertiseMode", "DEFAULT") != "DEFAULT" for peer in peers):
            raise SafeFailure("Per-peer custom advertisements override router; do not assume withdrawal")
        prefixes = PREFIXES[:1] if withdraw else PREFIXES
        cloud("compute", "routers", "update", ROUTER, "--region=" + REGION,
              "--project=" + self.state["projectId"], "--advertisement-mode=custom",
              "--set-advertisement-ranges=" + ",".join(prefixes))
        self.capture()
        self.state.setdefault("advertisementTransitions", []).append({
            "at": self.state["capturedAt"], "requestedPrefixes": list(prefixes),
            "runtime": self.state["routerStatus"],
        })
        self.save()

    def record(self, label):
        if not label.isascii() or not label.replace("-", "").isalnum():
            raise SafeFailure("Nonsecret observation label required")
        self.capture()
        self.state.setdefault("observations", {})[label] = {
            "capturedAt": self.state["capturedAt"],
            "router": self.state["router"], "runtime": self.state["routerStatus"],
            "attachmentState": self.state["privateAttachment"].get("state"),
        }
        self.save()

    def activate(self):
        self.budget()
        self.capture()
        attachment = self.state["privateAttachment"]
        if attachment.get("state") not in ("PENDING_CUSTOMER", "ACTIVE"):
            raise SafeFailure("Partner attachment is not provisioned for customer activation")
        if attachment.get("bandwidth") != "BPS_50M":
            raise SafeFailure("Only the minimum 50-Mbps partner attachment may be activated")
        cloud("compute", "interconnects", "attachments", "partner", "update", ATTACHMENT,
              "--enable-admin", "--region=" + REGION, "--project=" + self.state["projectId"])
        self.capture()

    def cleanup(self):
        if not self.state or not self.state.get("projectCreateAttempted"):
            raise SafeFailure("No task project creation attempt is recorded")
        if self.state["projectNumber"] is None:
            raise SafeFailure("Project create result missing; reconcile exact operation before deletion")
        project = self.owned()
        if project.get("lifecycleState") != "DELETE_REQUESTED":
            attachment_absent = False
            if any(r["kind"] == "attachment" for r in self.state.get("resources", [])):
                project_flag = "--project=" + self.state["projectId"]
                region = "--filter=region:" + REGION
                attachments = cloud("compute", "interconnects", "attachments", "list",
                                    region, project_flag)
                matches = [a for a in attachments if a.get("name") == ATTACHMENT]
                if matches:
                    if (len(matches) != 1
                            or matches[0].get("description") != self.state["projectId"]):
                        raise SafeFailure("Google attachment ownership changed; refusing deletion")
                    cloud("compute", "interconnects", "attachments", "delete", ATTACHMENT,
                          "--region=" + REGION, project_flag)
                after = cloud("compute", "interconnects", "attachments", "list",
                              region, project_flag)
                if any(a.get("name") == ATTACHMENT for a in after):
                    raise SafeFailure("Google attachment deletion is not yet verified")
                attachment_absent = True
            self.state["attachmentAbsentBeforeProjectDelete"] = attachment_absent
            self.save()
            # Deleting the project, rather than only the VPC, also removes any
            # automatically generated default network and service resources.
            cloud("projects", "delete", self.state["projectId"])
        project = self.owned()
        if project.get("lifecycleState") != "DELETE_REQUESTED":
            raise SafeFailure("Google project deletion request not independently observed")
        self.state["cleanup"] = {
            "at": now().isoformat(), "projectDeletionRequested": True,
            "attachmentAbsent": self.state.get("attachmentAbsentBeforeProjectDelete", False),
            "withinFourHours": now() <= dt.datetime.fromisoformat(self.state["cleanupBy"]),
            "boundary": "recoverable-project-deletion-not-final-purge-or-billing-proof",
        }
        self.save()

    def summary(self):
        peers = self.state.get("routerStatus", {}).get("result", {}).get("bgpPeerStatus", [])
        return {
            "status": "cleanup-requested" if self.state.get("cleanup") else "prepared-not-graded",
            "region": REGION, "googleComputeInstancesCreated": 0,
            "attachmentState": self.state.get("privateAttachment", {}).get("state"),
            "runtimePeerCount": len(peers),
            "upPeerCount": sum(p.get("status") == "UP" for p in peers),
            "privatePairingKey": "retained-only-in-private-ledger",
            "cleanup": self.state.get("cleanup"),
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "capture", "activate", "withdraw", "restore", "cleanup"))
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--approved-lab", action="store_true")
    parser.add_argument("--label", default="baseline")
    args = parser.parse_args()
    lab = Lab(args.ledger)
    if args.action == "prepare":
        if not args.approved_lab:
            raise SafeFailure("Concrete lab authorization required before creation")
        try:
            lab.prepare()
        except Exception:
            if lab.state is not None and lab.state.get("projectNumber"):
                lab.cleanup()
            raise
    else:
        lab.load()
        if args.action == "capture":
            lab.record(args.label)
        elif args.action == "activate":
            lab.activate()
        elif args.action in ("withdraw", "restore"):
            lab.advertise(args.action == "withdraw")
        else:
            lab.cleanup()
    print(json.dumps(lab.summary()))


if __name__ == "__main__":
    try:
        main()
    except SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        raise SystemExit(2)
    except Exception:
        print('{"status":"blocked","reason":"Google operation failed; inspect private creation ledger"}')
        raise SystemExit(2)
