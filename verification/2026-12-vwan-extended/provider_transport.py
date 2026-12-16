"""Protected parent-callable library. No CLI/automatic purchases on import."""

import base64
import datetime as dt
import importlib.util
import json
from pathlib import Path
import re

from bootstrap_helper import COMPUTE, SafeFailure, az


def ensure_command_capacity(*, arm, vm_id, ledger, tags, save):
    observed = arm.get(vm_id + "/runCommands", COMPUTE)
    if observed.get("nextLink") or not isinstance(observed.get("value"), list):
        raise SafeFailure("Managed command inventory incomplete; preserve existing commands")
    current = {item["id"].lower() for item in observed["value"]}
    known = {item["id"].lower() for item in ledger["resources"]
             if item.get("kind") == "managed-command"}
    # Leave a spare slot: protected replacement PUT failed at the 25-command ceiling.
    for previous in ledger.get("providerOperations", []):
        if len(current) < 24:
            return
        identity = previous["commandId"]
        if (identity.lower() not in current or identity.lower() not in known
                or previous.get("protectedReplacementPut") != "succeeded"
                or "privateReceipt" not in previous):
            continue
        command = arm.get(identity, COMPUTE, missing_ok=True)
        if command is not None:
            properties = command["properties"]
            if (not all(command.get("tags", {}).get(key) == value for key, value in tags.items())
                    or properties.get("source", {}).get("script") != "true"
                    or properties.get("protectedParameters") or properties.get("parameters")):
                raise SafeFailure("Previously cleared command changed; refusing reclamation")
            previous["commandResourceDeletion"] = "attempted-after-protected-clear"
            save()
            arm.operation("DELETE", identity, COMPUTE, seconds=180)
        if arm.get(identity, COMPUTE, missing_ok=True) is not None:
            raise SafeFailure("Cleared command absence not verified")
        previous["commandResourceDeletion"] = "verified-absent"
        previous["commandResourceDeletedAt"] = dt.datetime.now(dt.timezone.utc).isoformat()
        for item in ledger["resources"]:
            if item["id"].lower() == identity.lower():
                item["status"] = "deleted-after-protected-clear"
        save()
        current.remove(identity.lower())
    if len(current) >= 24:
        raise SafeFailure("Managed command capacity exhausted; preserve unknown or uncleared commands")


def fresh_host(config, ledger_path, group_name, run_id):
    """Return isolated reviewed Bootstrap instance; parent explicitly provisions it."""
    for value in (group_name, run_id):
        if not re.fullmatch(r"[a-z0-9-]{12,70}", value):
            raise SafeFailure("Fresh nonsecret group/run identities required")
    spec = importlib.util.spec_from_file_location(
        "owned_control_host", Path(__file__).with_name("bootstrap_helper.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if group_name == module.GROUP or run_id == module.RUN:
        raise SafeFailure("Use fresh control-host identities, not the historical bootstrap")
    module.GROUP = group_name
    module.RUN = run_id
    return module.Bootstrap(config, ledger_path)


def run_protected(*, arm, vm_id, vault_id, private_ip, operation, ledger, tags, save):
    """Parent must pass its existing creation ledger and durable save callback.

    This performs exactly one protected provider action, without retry. It never
    prints returned fields. The caller must not serialize secrets in operation.
    """
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    if vm_id.lower() not in {item["id"].lower() for item in ledger["resources"]
                             if item.get("kind") == "vm" and item.get("status") in
                             ("created", "vm-creation-verified")}:
        raise SafeFailure("Provider transport VM must be creation-proven in caller ledger")
    vm = arm.get(vm_id, COMPUTE)
    if (set(tags) != {"lab", "created_by", "run_id"} or tags["lab"] != "true"
            or tags["created_by"] != "copilot-lab" or not tags["run_id"]
            or not all(vm.get("tags", {}).get(key) == value for key, value in tags.items())):
        raise SafeFailure("Provider transport VM ownership tags mismatch")
    if operation.get("mode") in ("validate", "buy"):
        cleanup = dt.datetime.fromisoformat(ledger["cleanupStartsBy"])
        if dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=12) >= cleanup:
            raise SafeFailure("Provider work budget reached; reserve time for owned cleanup")
    match = re.fullmatch(
        r"/subscriptions/([0-9a-fA-F-]{36})/resourceGroups/[^/]+/"
        r"providers/Microsoft.KeyVault/vaults/([a-zA-Z0-9-]+)", vault_id)
    if not match:
        raise SafeFailure("Explicit shared vault identity required")
    expected_names = [operation["name"]] if "name" in operation else [
        item["name"] for item in operation.get("endpoints", [])]
    operations = ledger.setdefault("providerOperations", [])
    if operation.get("mode") == "buy" and any(
        previous.get("mode") == "buy" and set(previous["expectedNames"]) & set(expected_names)
        for previous in operations
    ):
        raise SafeFailure("A buy for these names was already attempted; reconcile without retry")
    sequence = len(operations)
    command = vm_id + "/runCommands/provider-action-" + str(sequence)
    if arm.get(command, COMPUTE, missing_ok=True) is not None:
        raise SafeFailure("Provider managed command unexpectedly exists")
    ensure_command_capacity(arm=arm, vm_id=vm_id, ledger=ledger, tags=tags, save=save)
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=4096)
    public_key = private_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
    directory = Path(__file__).parent
    # Build modules from non-secret checked-in code, not interpolated credentials.
    script = (
        "import sys, types\n"
        "vault_module=types.ModuleType('bootstrap_guest')\n"
        "sys.modules['bootstrap_guest']=vault_module\n"
        "exec(" + repr((directory / "bootstrap_guest.py").read_text()) + ",vault_module.__dict__)\n"
        "provider_module=types.ModuleType('provider_actions')\n"
        "exec(" + repr((directory / "provider_actions.py").read_text()) + ",provider_module.__dict__)\n"
        "provider_module.main()\n"
    )
    attempt = {"commandId": command, "action": operation["action"],
               "mode": operation.get("mode"), "state": "attempted-no-retry"}
    ledger["providerOperations"].append(attempt)
    ledger["resources"].append({"id": command, "version": COMPUTE,
                                "kind": "managed-command", "status": "attempted"})
    # Expected names/UIDs are nonsecret recovery handles; pairing/service keys are not.
    attempt["expectedNames"] = expected_names
    attempt["ownedUids"] = [item["uid"] for item in operation.get("ownedProducts", [])]
    save()
    token = az("account", "get-access-token", "--subscription", match[1],
               "--resource", "https://vault.azure.net")["accessToken"]
    body = {"location": vm["location"], "tags": tags, "properties": {
        "source": {"script": "python3 - <<'PY'\n" + script + "\nPY\n"}, "timeoutInSeconds": 420,
        "parameters": [{"name": "VAULT_HOST", "value": match[2] + ".vault.azure.net"},
                       {"name": "PRIVATE_IP", "value": private_ip},
                       {"name": "QUOTE_PUBLIC_KEY", "value": public_key}],
        "protectedParameters": [{"name": "VAULT_TOKEN", "value": token},
                                {"name": "PROVIDER_OPERATION", "value": json.dumps(operation)}],
    }}
    try:
        arm.operation("PUT", command, COMPUTE, body, seconds=540)
        response, _ = arm.request("GET", command + "?api-version=" + COMPUTE + "&$expand=instanceView")
    finally:
        token = None
        body["properties"]["protectedParameters"].clear()
        arm.operation("PUT", command, COMPUTE, {
            "location": vm["location"], "tags": tags, "properties": {
                "source": {"script": "true"}, "protectedParameters": [], "parameters": [],
                "timeoutInSeconds": 30}}, seconds=180)
        observed = arm.get(command, COMPUTE)
        if (observed["properties"].get("protectedParameters")
                or observed["properties"].get("source", {}).get("script") != "true"):
            raise SafeFailure("Protected provider command replacement not verified")
        attempt["protectedReplacementPut"] = "succeeded"
        save()
    view = response["properties"].get("instanceView", {})
    if view.get("exitCode") != 0 or view.get("executionState") != "Succeeded":
        raise SafeFailure("Protected provider action failed; reconcile expected names before any retry")
    try:
        envelope = json.loads(view["output"])
        if envelope["algorithm"] != "RSA4096-OAEP-SHA256+A256GCM":
            raise ValueError()
        key = private_key.decrypt(
            base64.b64decode(envelope["key"], validate=True),
            padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
        plaintext = AESGCM(key).decrypt(
            base64.b64decode(envelope["nonce"], validate=True),
            base64.b64decode(envelope["ciphertext"], validate=True), b"vwan-provider-v1")
        result = json.loads(plaintext)
    except Exception:
        raise SafeFailure("Encrypted provider receipt invalid; reconcile names without retrying buy") from None
    finally:
        private_key = None
    attempt["state"] = result["status"]
    # Result contains only allowlisted metadata/commercial fields, never request secrets.
    attempt["privateReceipt"] = result
    save()
    return result
