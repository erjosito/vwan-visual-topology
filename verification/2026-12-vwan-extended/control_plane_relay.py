"""Creation-proven Azure VPN/BGP speaker and private provider relay lifecycle."""

import argparse
import json
from pathlib import Path

import bootstrap_helper as bootstrap


def load_lab(config_path, ledger_path, create=False):
    config = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
    lab = bootstrap.Bootstrap(config, ledger_path)
    if create:
        if lab.ledger_path.exists():
            raise bootstrap.SafeFailure("A fresh relay ledger is required")
        suffix = bootstrap.now().strftime("%y%m%d%H%M%S")
        lab.group = ("/subscriptions/" + config["subscriptionId"]
                     + "/resourceGroups/lab-vwan-relay-" + suffix)
        lab.tags = {**lab.tags, "run_id": "vwan-relay-" + suffix}
    else:
        lab.state = json.loads(lab.ledger_path.read_text(encoding="utf-8"))
        if lab.state.get("config") != config:
            raise bootstrap.SafeFailure("Relay config differs from its creation ledger")
        lab.group = lab.state["groupId"]
        if not lab.group.startswith("/subscriptions/" + config["subscriptionId"]
                                    + "/resourceGroups/lab-vwan-relay-"):
            raise bootstrap.SafeFailure("Relay group outside its explicitly owned namespace")
        group = lab.arm.get(lab.group, bootstrap.RESOURCE, missing_ok=True)
        if group is not None:
            # The original run ID is recorded before the creation request.
            lab.tags = lab.state["relayTags"]
            if not lab.owned(group):
                raise bootstrap.SafeFailure("Relay group ownership changed")
        else:
            lab.tags = lab.state["relayTags"]
    original_cleanup = lab.cleanup

    def cleanup():
        if (lab.state and any(item.get("mode") == "buy"
                              for item in lab.state.get("providerOperations", []))
                and not lab.state.get("providerPlan", {}).get("cleanupVerifiedAt")):
            raise bootstrap.SafeFailure("Keep the protected relay until all provider cleanup is verified")
        original_cleanup()

    lab.cleanup = cleanup
    return lab


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "cleanup"))
    parser.add_argument("--config", required=True)
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--approved-lab", action="store_true")
    args = parser.parse_args()
    if args.action == "prepare" and not args.approved_lab:
        raise bootstrap.SafeFailure("Direct lab approval required before creating a relay")
    lab = load_lab(args.config, args.ledger, create=args.action == "prepare")
    if args.action == "prepare":
        baseline, public_key = lab.preflight()
        original_save = lab.save

        def save():
            lab.state["relayTags"] = lab.tags
            original_save()

        lab.save = save
        try:
            lab.provision(baseline, public_key)
        except Exception:
            if lab.state is not None:
                lab.cleanup()
            raise
        print(json.dumps({"status": "relay-provisioned-not-route-graded",
                          "privateAccess": "endpoint-approved-no-secret-values-requested",
                          "capacity": lab.state["capacityGate"]}))
    else:
        lab.cleanup()
        print(json.dumps({"status": "relay-cleaned", "cleanup": lab.state["cleanup"]}))


if __name__ == "__main__":
    try:
        main()
    except bootstrap.SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        raise SystemExit(2)
    except Exception:
        print('{"status":"blocked","reason":"Relay execution failed; inspect private creation ledger"}')
        raise SystemExit(2)
