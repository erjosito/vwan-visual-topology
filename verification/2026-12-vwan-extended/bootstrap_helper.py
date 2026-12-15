"""Parent-executed, approval-gated bootstrap. No mutation occurs on import/preflight."""

import argparse
import base64
import datetime as dt
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from urllib.parse import urlsplit


NETWORK = "2024-05-01"
COMPUTE = "2024-07-01"
DISK = "2023-10-02"
VAULT = "2023-07-01"
RESOURCE = "2022-09-01"
REGION = "swedencentral"
SKU = "Standard_B2ts_v2"
GROUP = "lab-vwan-extended-20261215-3c6c5467"
RUN = "vwan-extended-20261215-3c6c5467"


class SafeFailure(Exception):
    pass


def now():
    return dt.datetime.now(dt.timezone.utc)


def az(*arguments):
    executable = shutil.which("az")
    if not executable:
        raise SafeFailure("Azure CLI missing")
    result = subprocess.run(
        [executable, *arguments, "--only-show-errors", "-o", "json"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=180,
        env={**os.environ, "AZURE_CORE_COLLECT_TELEMETRY": "false"},
    )
    if result.returncode:
        raise SafeFailure("Azure CLI read failed; raw output suppressed")
    return json.loads(result.stdout)


class Arm:
    def __init__(self, subscription):
        self.subscription = subscription

    def request(self, method, path, body=None, missing_ok=False):
        if path.startswith("https://"):
            parsed = urlsplit(path)
            if parsed.netloc != "management.azure.com" or parsed.scheme != "https":
                raise SafeFailure("ARM continuation host rejected")
            path = parsed.path + ("?" + parsed.query if parsed.query else "")
        if not path.startswith("/subscriptions/" + self.subscription + "/"):
            raise SafeFailure("ARM request outside explicitly selected subscription")
        token = az("account", "get-access-token", "--subscription", self.subscription,
                   "--resource", "https://management.azure.com/")["accessToken"]
        connection = http.client.HTTPSConnection("management.azure.com", timeout=60)
        try:
            connection.request(method, path, body=None if body is None else json.dumps(body),
                               headers={"Authorization": "Bearer " + token,
                                        "Content-Type": "application/json"})
            response = connection.getresponse()
            raw = response.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024:
                raise SafeFailure("ARM response exceeds limit")
            if response.status == 404 and missing_ok:
                return None, {}
            if not 200 <= response.status < 300:
                code = "unknown"
                try:
                    candidate = json.loads(raw).get("error", {}).get("code", "")
                    if re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", candidate):
                        code = candidate
                except (ValueError, AttributeError):
                    pass
                raise SafeFailure("ARM HTTP " + str(response.status) + " code " + code)
            return (json.loads(raw) if raw else {}), dict(response.getheaders())
        finally:
            token = None
            connection.close()

    def get(self, resource_id, version, missing_ok=False):
        return self.request("GET", resource_id + "?api-version=" + version,
                            missing_ok=missing_ok)[0]

    def operation(self, method, resource_id, version, body=None, seconds=600):
        result, headers = self.request(method, resource_id + "?api-version=" + version,
                                       body, missing_ok=method == "DELETE")
        if result is None:
            return None
        operation = next((value for key, value in headers.items()
                          if key.lower() == "azure-asyncoperation"), None)
        end = time.monotonic() + seconds
        if result.get("error"):
            raise SafeFailure("ARM validation returned an error; raw details suppressed")
        if operation:
            while time.monotonic() < end:
                poll, _ = self.request("GET", operation)
                status = poll.get("status")
                if status == "Succeeded":
                    break
                if status in ("Failed", "Canceled", "Cancelled"):
                    raise SafeFailure("ARM asynchronous operation failed; raw details suppressed")
                time.sleep(10)
            else:
                raise SafeFailure("ARM asynchronous operation timed out; inspect ownership ledger")
        if method == "DELETE":
            while time.monotonic() < end:
                if self.get(resource_id, version, missing_ok=True) is None:
                    return None
                time.sleep(10)
            raise SafeFailure("Deletion not yet verified; inspect ownership ledger")
        if method in ("PUT", "PATCH"):
            while time.monotonic() < end:
                value = self.get(resource_id, version)
                state = value.get("properties", {}).get("provisioningState")
                if state in (None, "Succeeded"):
                    return value
                if state in ("Failed", "Canceled", "Cancelled"):
                    raise SafeFailure("Resource provisioning failed; inspect ownership ledger")
                time.sleep(10)
            raise SafeFailure("Resource provisioning timed out; inspect ownership ledger")
        return result


def vault_snapshot(vault):
    properties = vault["properties"]
    selected = {key: properties.get(key) for key in
                ("publicNetworkAccess", "networkAcls", "enableRbacAuthorization",
                 "accessPolicies", "tenantId")}
    return {
        "configurationSha256": hashlib.sha256(json.dumps(selected, sort_keys=True).encode()).hexdigest(),
        "connections": sorted(item["id"].lower() for item in
                              (properties.get("privateEndpointConnections") or [])),
    }


class Bootstrap:
    def __init__(self, config, ledger_path):
        self.config = config
        self.ledger_path = Path(ledger_path).resolve()
        root = Path(__file__).resolve().parents[2]
        if self.ledger_path.is_relative_to(root):
            raise SafeFailure("Private ledger must be outside the repository")
        subscription = config["subscriptionId"]
        vault_id = config["vaultResourceId"]
        if not re.fullmatch(r"[0-9a-fA-F-]{36}", subscription):
            raise SafeFailure("Invalid lab subscription")
        match = re.fullmatch(
            r"/subscriptions/([0-9a-fA-F-]{36})/resourceGroups/[^/]+/"
            r"providers/Microsoft.KeyVault/vaults/([a-zA-Z0-9-]+)", vault_id)
        if not match:
            raise SafeFailure("Invalid explicit vault resource ID")
        self.arm = Arm(subscription)
        self.vault_arm = Arm(match[1])
        self.vault_id = vault_id
        self.vault_host = match[2] + ".vault.azure.net"
        self.group = "/subscriptions/" + subscription + "/resourceGroups/" + GROUP
        self.tags = {"lab": "true", "created_by": "copilot-lab", "run_id": RUN}
        self.state = None

    def save(self):
        self.ledger_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.ledger_path.with_suffix(".tmp")
        temporary.write_text(json.dumps(self.state, indent=2) + "\n", encoding="utf-8")
        temporary.replace(self.ledger_path)

    def budget(self):
        if now() >= dt.datetime.fromisoformat(self.state["cleanupStartsBy"]):
            raise SafeFailure("Cleanup reserve reached; no further work permitted")

    def rid(self, provider_type, name):
        return self.group + "/providers/" + provider_type + "/" + name

    def preflight(self):
        account = az("account", "show", "--subscription", self.arm.subscription)
        if account["id"].lower() != self.arm.subscription.lower() or account["state"] != "Enabled":
            raise SafeFailure("Explicit lab subscription is not enabled")
        if self.arm.get(self.group, RESOURCE, missing_ok=True) is not None:
            raise SafeFailure("Proposed group already exists; do not adopt or delete it")
        skus = az("vm", "list-skus", "--subscription", self.arm.subscription,
                  "--location", REGION, "--resource-type", "virtualMachines",
                  "--size", SKU, "--all")
        exact = [item for item in skus if item["name"] == SKU]
        if len(exact) != 1 or exact[0].get("restrictions"):
            raise SafeFailure("Approved SKU catalog restriction; no substitution permitted")
        vault = self.vault_arm.get(self.vault_id, VAULT)
        if vault["properties"].get("publicNetworkAccess") != "Disabled":
            raise SafeFailure("Shared-vault state differs from reviewed private-only plan")
        public_key = Path(self.config["sshPublicKeyPath"]).expanduser().read_text().strip()
        if not public_key.startswith(("ssh-rsa ", "ssh-ed25519 ")):
            raise SafeFailure("Existing SSH public key required")
        return vault_snapshot(vault), public_key

    def owned(self, resource):
        return all(resource.get("tags", {}).get(key) == value for key, value in self.tags.items())

    def create(self, resource_id, version, properties, kind):
        self.budget()
        if self.arm.get(resource_id, version, missing_ok=True) is not None:
            raise SafeFailure("Resource unexpectedly exists; refusing overwrite")
        self.state["resources"].append({"id": resource_id, "version": version,
                                        "kind": kind, "status": "attempted"})
        self.save()
        result = self.arm.operation("PUT", resource_id, version,
                                    {"location": REGION, "tags": self.tags, **properties})
        if not self.owned(result):
            raise SafeFailure("Created resource ownership tags missing")
        self.state["resources"][-1]["status"] = "created"
        self.save()
        return result

    def vm_properties(self, nic_id, public_key):
        return {
            "hardwareProfile": {"vmSize": SKU},
            "storageProfile": {
                "imageReference": {"publisher": "Canonical", "offer": "0001-com-ubuntu-server-jammy",
                                   "sku": "22_04-lts-gen2", "version": "latest"},
                "osDisk": {"name": "bootstrap-osdisk", "createOption": "FromImage",
                           "diskSizeGB": 30, "deleteOption": "Delete",
                           "managedDisk": {"storageAccountType": "StandardSSD_LRS"}},
            },
            "osProfile": {
                "computerName": "vwan-bootstrap", "adminUsername": "azurelabuser",
                "linuxConfiguration": {
                    "disablePasswordAuthentication": True,
                    "ssh": {"publicKeys": [{"path": "/home/azurelabuser/.ssh/authorized_keys",
                                           "keyData": public_key}]},
                },
            },
            "networkProfile": {"networkInterfaces": [{"id": nic_id,
                                                      "properties": {"deleteOption": "Delete"}}]},
        }

    def capacity(self, public_key):
        vnet = self.rid("Microsoft.Network/virtualNetworks", "bootstrap-vnet")
        nic = self.rid("Microsoft.Network/networkInterfaces", "bootstrap-nic")
        template = {
            "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
            "contentVersion": "1.0.0.0", "resources": [
                {"type": "Microsoft.Network/virtualNetworks", "apiVersion": NETWORK,
                 "name": "bootstrap-vnet", "location": REGION,
                 "properties": {"addressSpace": {"addressPrefixes": ["10.246.0.0/16"]},
                                "subnets": [{"name": "vm", "properties":
                                             {"addressPrefix": "10.246.1.0/24"}}]}},
                {"type": "Microsoft.Network/networkInterfaces", "apiVersion": NETWORK,
                 "name": "bootstrap-nic", "location": REGION, "dependsOn": [vnet],
                 "properties": {"ipConfigurations": [{"name": "primary", "properties": {
                     "subnet": {"id": vnet + "/subnets/vm"},
                     "privateIPAllocationMethod": "Dynamic"}}]}},
                {"type": "Microsoft.Compute/virtualMachines", "apiVersion": COMPUTE,
                 "name": "bootstrap-vm", "location": REGION, "dependsOn": [nic],
                 "properties": self.vm_properties(nic, public_key)},
            ],
        }
        self.budget()
        self.arm.operation(
            "POST", self.group + "/providers/Microsoft.Resources/deployments/bootstrap-capacity/validate",
            "2025-04-01", {"properties": {"mode": "Incremental", "template": template,
                                         "validationLevel": "Provider"}}, seconds=300)
        self.state["capacityGate"] = "provider-template-validation-passed-not-allocation-guarantee"
        self.save()

    def provision(self, baseline, public_key):
        self.state = {
            "schema": 1, "config": self.config, "groupId": self.group, "runId": RUN,
            "startedAt": now().isoformat(),
            "cleanupStartsBy": (now() + dt.timedelta(minutes=60)).isoformat(),
            "deadline": (now() + dt.timedelta(hours=2)).isoformat(),
            "usdBoundary": 5, "baselineVault": baseline,
            "groupCreateAttempted": True, "resources": [], "vaultConnectionIds": [],
            "roleAssignmentsCreated": [], "providerProductsCreated": [],
        }
        self.save()
        group = self.arm.operation("PUT", self.group, RESOURCE,
                                   {"location": REGION, "tags": self.tags})
        if not self.owned(group):
            raise SafeFailure("Group creation ownership not established")
        self.state["groupCreated"] = True
        self.save()
        self.capacity(public_key)
        nsg = self.rid("Microsoft.Network/networkSecurityGroups", "bootstrap-nsg")
        self.create(nsg, NETWORK, {"properties": {"securityRules": []}}, "nsg")
        vnet = self.rid("Microsoft.Network/virtualNetworks", "bootstrap-vnet")
        self.create(vnet, NETWORK, {"properties": {
            "addressSpace": {"addressPrefixes": ["10.246.0.0/16"]}, "subnets": [
                {"name": "vm", "properties": {"addressPrefix": "10.246.1.0/24",
                                             "networkSecurityGroup": {"id": nsg}}},
                {"name": "pe", "properties": {"addressPrefix": "10.246.2.0/24",
                                             "privateEndpointNetworkPolicies": "Disabled"}},
            ]}}, "vnet")
        pip = self.rid("Microsoft.Network/publicIPAddresses", "bootstrap-pip")
        self.create(pip, NETWORK, {"sku": {"name": "Standard"}, "properties": {
            "publicIPAllocationMethod": "Static", "publicIPAddressVersion": "IPv4"}}, "pip")
        nic = self.rid("Microsoft.Network/networkInterfaces", "bootstrap-nic")
        self.create(nic, NETWORK, {"properties": {"ipConfigurations": [{
            "name": "primary", "properties": {"privateIPAllocationMethod": "Dynamic",
                                             "subnet": {"id": vnet + "/subnets/vm"},
                                             "publicIPAddress": {"id": pip}}}]}}, "nic")
        disk = self.rid("Microsoft.Compute/disks", "bootstrap-osdisk")
        if self.arm.get(disk, DISK, missing_ok=True) is not None:
            raise SafeFailure("Unexpected OS disk exists")
        self.state["resources"].append({"id": disk, "version": DISK,
                                        "kind": "disk", "status": "anticipated-vm-child"})
        self.save()
        vm = self.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm")
        observed_vm = self.create(vm, COMPUTE, {"properties": self.vm_properties(nic, public_key)}, "vm")
        observed_disk = observed_vm["properties"]["storageProfile"]["osDisk"]["managedDisk"]["id"]
        if observed_disk.lower() != disk.lower():
            raise SafeFailure("VM returned an unexpected managed OS disk")
        for item in self.state["resources"]:
            if item["id"] == disk:
                item["status"] = "vm-child-creation-verified"
        self.save()
        self.arm.operation("PATCH", disk, DISK, {"tags": self.tags})
        pe_id = self.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe")
        pe = self.create(pe_id, NETWORK, {"properties": {
            "subnet": {"id": vnet + "/subnets/pe"},
            "manualPrivateLinkServiceConnections": [{
                "name": RUN, "properties": {"privateLinkServiceId": self.vault_id,
                                           "groupIds": ["vault"], "requestMessage": RUN}}]}}, "pe")
        for interface in pe["properties"].get("networkInterfaces", []):
            self.state["resources"].append({"id": interface["id"], "version": NETWORK,
                                            "kind": "generated-pe-nic", "status": "created"})
        self.save()
        self.reconcile_connection()
        if len(self.state["vaultConnectionIds"]) != 1:
            raise SafeFailure("Exact shared-vault attachment not independently identified")
        connection_id = self.state["vaultConnectionIds"][0]
        self.vault_arm.operation("PUT", connection_id, VAULT, {"properties": {
            "privateLinkServiceConnectionState": {"status": "Approved",
                                                 "description": RUN + " approved bootstrap",
                                                 "actionsRequired": "None"}}})
        for _ in range(12):
            self.budget()
            pe = self.arm.get(pe_id, NETWORK)
            links = pe["properties"].get("manualPrivateLinkServiceConnections") or []
            if len(links) == 1 and links[0]["properties"]["privateLinkServiceConnectionState"]["status"] == "Approved":
                break
            time.sleep(10)
        else:
            raise SafeFailure("Private endpoint approval not yet observed")
        addresses = []
        for interface in pe["properties"]["networkInterfaces"]:
            value = self.arm.get(interface["id"], NETWORK)
            addresses += [item["properties"]["privateIPAddress"]
                          for item in value["properties"]["ipConfigurations"]]
        if len(addresses) != 1:
            raise SafeFailure("Private endpoint address is ambiguous")
        self.state["privateIp"] = addresses[0]
        self.save()

    def reconcile_connection(self):
        vault = self.vault_arm.get(self.vault_id, VAULT)
        pe = self.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe").lower()
        for item in vault["properties"].get("privateEndpointConnections") or []:
            if item["properties"].get("privateEndpoint", {}).get("id", "").lower() == pe:
                identity = item["id"]
                if identity.lower() in self.state["baselineVault"]["connections"]:
                    raise SafeFailure("Refusing ownership of pre-existing vault connection")
                if identity not in self.state["vaultConnectionIds"]:
                    self.state["vaultConnectionIds"].append(identity)
        self.save()

    def quote(self):
        self.budget()
        try:
            from cryptography.hazmat.primitives import hashes, serialization
            from cryptography.hazmat.primitives.asymmetric import padding, rsa
        except ImportError:
            raise SafeFailure("Local cryptography library required; no token sent") from None
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=4096)
        public_key = private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        vm = self.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm")
        command = vm + "/runCommands/bootstrap-quote"
        if self.arm.get(command, COMPUTE, missing_ok=True) is not None:
            raise SafeFailure("Unexpected managed command exists")
        token = az("account", "get-access-token", "--subscription", self.vault_arm.subscription,
                   "--resource", "https://vault.azure.net")["accessToken"]
        guest = Path(__file__).with_name("bootstrap_guest.py").read_text(encoding="utf-8")
        body = {
            "location": REGION, "tags": self.tags, "properties": {
                "source": {"script": "python3 - <<'PY'\n" + guest + "\nPY\n"},
                "timeoutInSeconds": 300,
                "parameters": [{"name": "VAULT_HOST", "value": self.vault_host},
                               {"name": "PRIVATE_IP", "value": self.state["privateIp"]},
                               {"name": "QUOTE_PUBLIC_KEY", "value": public_key}],
                "protectedParameters": [{"name": "VAULT_TOKEN", "value": token}],
            },
        }
        self.state["resources"].append({"id": command, "version": COMPUTE,
                                        "kind": "managed-command", "status": "attempted"})
        self.save()
        try:
            self.arm.operation("PUT", command, COMPUTE, body, seconds=420)
            result, _ = self.arm.request("GET", command + "?api-version=" + COMPUTE + "&$expand=instanceView")
        finally:
            token = None
            body["properties"]["protectedParameters"].clear()
            clear = {"location": REGION, "tags": self.tags, "properties": {
                "source": {"script": "true"}, "protectedParameters": [],
                "parameters": [], "timeoutInSeconds": 30}}
            self.arm.operation("PUT", command, COMPUTE, clear, seconds=180)
            observed = self.arm.get(command, COMPUTE)
            if (observed["properties"].get("protectedParameters")
                    or observed["properties"].get("source", {}).get("script") != "true"):
                raise SafeFailure("Protected command parameter clear not verified")
            self.state["protectedParametersClearPutSucceeded"] = True
            self.save()
        view = result["properties"].get("instanceView", {})
        try:
            quote = json.loads(view.get("output", ""))
        except ValueError:
            raise SafeFailure("Guest quote output missing or truncated") from None
        if view.get("exitCode") != 0 or view.get("executionState") != "Succeeded":
            if quote.get("status") == "blocked" and quote.get("reason") in {
                "HTTP status 400", "HTTP status 401", "HTTP status 403", "HTTP status 404",
                "HTTP status 429", "HTTP status 500", "HTTP status 503",
                "No quoted European 1-Gbps MCR candidate in an active market",
                "No independently identified Azure Stockholm partner endpoint",
                "Protected token environment variable missing",
                "Guest cryptography unavailable; no secrets requested",
                "Provider response shape changed",
                "Guest execution failed; raw details suppressed",
            }:
                self.state["guestBlocker"] = quote["reason"]
                self.save()
            raise SafeFailure("Protected guest quote failed; raw output suppressed")
        if quote.get("status") != "quoted-not-purchased":
            raise SafeFailure("Guest did not confirm a quote")
        if quote.get("priceEncryption") != "RSA-4096-OAEP-SHA256":
            raise SafeFailure("Encrypted quote contract missing")
        prices = quote.pop("encryptedPrices", None)
        if not isinstance(prices, list) or len(prices) != 2:
            raise SafeFailure("Two encrypted prospective price receipts required")
        try:
            quote["prices"] = [
                json.loads(private_key.decrypt(
                    base64.b64decode(value, validate=True),
                    padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                                 algorithm=hashes.SHA256(), label=None)))
                for value in prices
            ]
        except (ValueError, TypeError):
            raise SafeFailure("Commercial envelope validation failed") from None
        finally:
            private_key = None
        self.state["privateCommercialQuote"] = quote
        self.state["quoteCompletedAt"] = now().isoformat()
        self.save()

    def cleanup(self):
        self.reconcile_connection()
        group = self.arm.get(self.group, RESOURCE, missing_ok=True)
        if group is not None:
            if not self.state.get("groupCreateAttempted") or not self.owned(group):
                raise SafeFailure("Group ownership uncertain; automatic deletion blocked")
            for item in self.state["resources"]:
                if item["kind"] != "disk" or item["status"] != "anticipated-vm-child":
                    continue
                vm_id = self.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm")
                if not any(resource["id"].lower() == vm_id.lower()
                           and resource["kind"] == "vm" for resource in self.state["resources"]):
                    continue
                vm = self.arm.get(vm_id, COMPUTE, missing_ok=True)
                if vm is None or not self.owned(vm):
                    continue
                disk_id = vm.get("properties", {}).get("storageProfile", {}).get(
                    "osDisk", {}).get("managedDisk", {}).get("id", "")
                if disk_id.lower() != item["id"].lower():
                    continue
                disk = self.arm.get(item["id"], DISK, missing_ok=True)
                if disk is not None and disk.get("managedBy", "").lower() == vm_id.lower():
                    item["status"] = "vm-child-creation-verified"
                    self.save()
            resources, _ = self.arm.request("GET", self.group + "/resources?api-version=" + RESOURCE)
            if resources.get("nextLink"):
                raise SafeFailure("Unexpected resource pagination; automatic deletion blocked")
            known = {item["id"].lower() for item in self.state["resources"]}
            pe_id = self.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe")
            pe = self.arm.get(pe_id, NETWORK, missing_ok=True)
            if pe is not None:
                if not self.owned(pe):
                    raise SafeFailure("Private endpoint ownership tags changed")
                for interface in pe["properties"].get("networkInterfaces", []):
                    known.add(interface["id"].lower())
                    if not any(item["id"].lower() == interface["id"].lower()
                               for item in self.state["resources"]):
                        self.state["resources"].append({"id": interface["id"], "version": NETWORK,
                                                        "kind": "generated-pe-nic", "status": "reconciled"})
                self.save()
            if any(item["id"].lower() not in known for item in resources["value"]):
                raise SafeFailure("Unledgered group resource found; do not delete shared resources")
            generated = {
                item["id"].lower() for item in self.state["resources"]
                if item["kind"] == "generated-pe-nic"
                or (item["kind"] == "disk" and item["status"] == "vm-child-creation-verified")
            }
            if any(not self.owned(item) for item in resources["value"]
                   if item["id"].lower() not in generated):
                raise SafeFailure("Owned resource tags changed; automatic group deletion blocked")
            if pe is not None:
                self.arm.operation("DELETE", pe_id, NETWORK, seconds=600)
        for identity in self.state["vaultConnectionIds"]:
            connection = self.vault_arm.get(identity, VAULT, missing_ok=True)
            if connection is not None:
                target = connection["properties"].get("privateEndpoint", {}).get("id", "")
                expected = self.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe")
                if target.lower() != expected.lower():
                    raise SafeFailure("Vault attachment target changed; refusing deletion")
                self.vault_arm.operation("DELETE", identity, VAULT)
        if group is not None:
            self.arm.operation("DELETE", self.group, RESOURCE, seconds=1200)
        # A manual connection can become visible after the initial PE create response.
        self.reconcile_connection()
        for identity in self.state["vaultConnectionIds"]:
            connection = self.vault_arm.get(identity, VAULT, missing_ok=True)
            if connection is not None:
                target = connection["properties"].get("privateEndpoint", {}).get("id", "")
                expected = self.rid("Microsoft.Network/privateEndpoints", "bootstrap-vault-pe")
                if target.lower() != expected.lower():
                    raise SafeFailure("Vault attachment target changed; refusing deletion")
                self.vault_arm.operation("DELETE", identity, VAULT)
        after = vault_snapshot(self.vault_arm.get(self.vault_id, VAULT))
        baseline = self.state["baselineVault"]
        if self.arm.get(self.group, RESOURCE, missing_ok=True) is not None:
            raise SafeFailure("Owned group absence not verified")
        if baseline["configurationSha256"] != after["configurationSha256"]:
            raise SafeFailure("Shared-vault configuration drift; do not revert others' changes")
        if not set(baseline["connections"]).issubset(after["connections"]):
            raise SafeFailure("Pre-existing vault connection missing; inspect independently")
        if any(identity.lower() in after["connections"] for identity in self.state["vaultConnectionIds"]):
            raise SafeFailure("Owned vault attachment absence not verified")
        self.state["cleanup"] = {
            "completedAt": now().isoformat(), "groupAbsent": True,
            "ownedVaultConnectionsAbsent": True, "sharedVaultConfigurationUnchanged": True,
            "preexistingConnectionsPreserved": True,
            "withinTwoHours": now() <= dt.datetime.fromisoformat(self.state["deadline"]),
        }
        self.save()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("preflight", "run", "cleanup"))
    parser.add_argument("--config", required=True, help="Private JSON; identifiers/public key path only")
    parser.add_argument("--ledger", required=True, help="New private path outside repository")
    parser.add_argument("--approved-bootstrap", action="store_true")
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text(encoding="utf-8-sig"))
    if set(config) != {"subscriptionId", "vaultResourceId", "sshPublicKeyPath"}:
        raise SafeFailure("Config must contain only the three documented nonsecret fields")
    lab = Bootstrap(config, args.ledger)
    if args.action == "cleanup":
        lab.state = json.loads(lab.ledger_path.read_text(encoding="utf-8"))
        if lab.state.get("config") != config or lab.state.get("groupId") != lab.group:
            raise SafeFailure("Cleanup config does not match retained creation ledger")
        lab.cleanup()
        print(json.dumps({"status": "cleanup-verified", **lab.state["cleanup"]}))
        return
    baseline, public_key = lab.preflight()
    if args.action == "preflight":
        print('{"status":"read-only-preflight-passed","liveCapacity":"requires-approved-task-group"}')
        return
    if not args.approved_bootstrap:
        raise SafeFailure("Parent session must hold concrete user approval before --approved-bootstrap")
    if lab.ledger_path.exists():
        raise SafeFailure("New execution requires an unused ledger path")
    try:
        lab.provision(baseline, public_key)
        lab.quote()
    except SafeFailure as error:
        if lab.state is not None:
            lab.state["executionBlocker"] = str(error)
            lab.save()
        raise
    finally:
        if lab.state is not None:
            lab.cleanup()
    print(json.dumps({"status": "quoted-and-cleaned", "commercialAmounts": "private-ledger-only",
                      "cleanup": lab.state["cleanup"]}))


if __name__ == "__main__":
    try:
        main()
    except SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        sys.exit(2)
    except Exception:
        print('{"status":"blocked","reason":"Execution failed; inspect sanitized ledger and exact owned IDs"}')
        sys.exit(2)
