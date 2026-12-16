"""Observed Azure control-plane links, protected VPN setup and route snapshots."""

import argparse
import datetime as dt
import ipaddress
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import time

import azure_control_plane as azure
import bootstrap_helper as bootstrap
from control_plane_relay import load_lab
from provider_transport import ensure_command_capacity


def er_session_state(payload, *, peer_asn, peer_prefix, minimum_prefixes=1):
    rows = payload.get("value") if isinstance(payload, dict) else payload
    if not isinstance(rows, list) or not rows or any(not isinstance(row, dict) for row in rows):
        raise bootstrap.SafeFailure("Final ExpressRoute peer summary is unavailable")
    try:
        network = ipaddress.IPv4Network(peer_prefix)
        if (type(peer_asn) is not int or not 1 <= peer_asn <= 4294967294 or network.prefixlen != 30
                or type(minimum_prefixes) is not int or minimum_prefixes < 1):
            raise ValueError()
        customer = [row for row in rows if str(row.get("as")) == str(peer_asn)
                    and ipaddress.IPv4Address(row["neighbor"]) in network]
    except (ValueError, KeyError, TypeError):
        raise bootstrap.SafeFailure("ExpressRoute customer peer scope is invalid") from None
    if len(customer) != 1:
        raise bootstrap.SafeFailure("Exact ExpressRoute customer peer is missing or ambiguous")
    values = [str(row.get("statePfxRcd", "")) for row in customer]
    return {
        "establishedWithPrefixes": all(value.isascii() and value.isdecimal()
                                       and int(value) >= minimum_prefixes
                                       for value in values),
        "explicitlyDown": all(value.lower() in (
            "idle", "active", "connect", "opensent", "openconfirm") for value in values),
        "peerCount": len(customer),
    }


class Operations:
    def __init__(self, config, directory):
        self.config_path = config
        self.directory = Path(directory)
        self.host = load_lab(config, self.directory / "relay-control-plane-ledger.json")
        self.base = azure.Lab(self.host.config, self.directory / "azure-control-plane-ledger.json")
        self.base.load()

    def rid(self, resource_type, suffix):
        return (self.base.state["groupId"] + "/providers/Microsoft.Network/"
                + resource_type + "/" + self.base.state["prefix"] + suffix)

    def routing_budget(self):
        self.base.budget()
        deadline = dt.datetime.fromisoformat(self.host.state["deadline"])
        if bootstrap.now() + dt.timedelta(minutes=60) >= deadline:
            raise bootstrap.SafeFailure("Reserve the remaining relay time for provider cancellation and cleanup")

    def guest(self, name, script, protected=None):
        vm = self.host.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm")
        observed = self.host.arm.get(vm, bootstrap.COMPUTE)
        if not self.host.owned(observed):
            raise bootstrap.SafeFailure("Speaker ownership changed")
        ensure_command_capacity(
            arm=self.host.arm, vm_id=vm, ledger=self.host.state,
            tags=self.host.tags, save=self.host.save)
        identity = vm + "/runCommands/" + name
        if self.host.arm.get(identity, bootstrap.COMPUTE, missing_ok=True) is not None:
            raise bootstrap.SafeFailure("Managed speaker command already exists")
        self.host.state["resources"].append({
            "id": identity, "version": bootstrap.COMPUTE, "kind": "managed-command", "status": "attempted"})
        self.host.save()
        body = {"location": bootstrap.REGION, "tags": self.host.tags, "properties": {
            "source": {"script": script}, "timeoutInSeconds": 180,
            "protectedParameters": [{"name": k, "value": v} for k, v in (protected or {}).items()],
        }}
        try:
            self.host.arm.operation("PUT", identity, bootstrap.COMPUTE, body, seconds=300)
            result, _ = self.host.arm.request(
                "GET", identity + "?api-version=" + bootstrap.COMPUTE + "&$expand=instanceView")
        finally:
            body["properties"]["protectedParameters"].clear()
            if protected:
                self.host.arm.operation("PUT", identity, bootstrap.COMPUTE, {
                    "location": bootstrap.REGION, "tags": self.host.tags, "properties": {
                        "source": {"script": "true"}, "protectedParameters": [],
                        "parameters": [], "timeoutInSeconds": 30}}, seconds=180)
                cleared = self.host.arm.get(identity, bootstrap.COMPUTE)
                if (cleared["properties"].get("protectedParameters")
                        or cleared["properties"].get("source", {}).get("script") != "true"):
                    raise bootstrap.SafeFailure("Protected speaker command replacement not verified")
        view = result["properties"].get("instanceView", {})
        if view.get("exitCode") != 0 or view.get("executionState") != "Succeeded":
            raise bootstrap.SafeFailure("Speaker command failed; secret-bearing errors suppressed")
        return view.get("output", "")

    def links(self, *, er=False, vpn=False, secure=False, firewall=False, public_ip="", psk=""):
        self.routing_budget()
        template = bootstrap.az("bicep", "build", "--file",
                                str(Path(__file__).with_name("control-plane-links.bicep")), "--stdout")
        state = self.base.state
        added = []
        if er:
            added.append((self.rid("expressRouteGateways", "-ergw") + "/expressRouteConnections/er", "er-connection"))
        if vpn:
            added += [(self.rid("vpnSites", "-vpnsite"), "vpn-site"),
                      (self.rid("vpnGateways", "-vpngw") + "/vpnConnections/vpn", "vpn-connection")]
        if secure or firewall:
            added += [(self.rid("firewallPolicies", "-policy"), "firewall-policy"),
                      (self.rid("azureFirewalls", "-fw"), "firewall")]
        if secure:
            added.append((self.rid("virtualHubs", "-hub") + "/routingIntent/private", "routing-intent"))
        for identity, kind in added:
            if not any(r["id"] == identity for r in state["resources"]):
                if self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True) is not None:
                    raise bootstrap.SafeFailure("New link resource unexpectedly exists")
                state["resources"].append({"id": identity, "type": kind, "status": "attempted"})
        self.base.save()
        body = {"properties": {"mode": "Incremental", "template": template, "parameters": {
            "prefix": {"value": state["prefix"]}, "runId": {"value": state["runId"]},
            "location": {"value": bootstrap.REGION}, "connectEr": {"value": er},
            "connectVpn": {"value": vpn}, "secureHub": {"value": secure},
            "provisionFirewall": {"value": firewall},
            "vpnSpeakerPublicIp": {"value": public_ip},
            "vpnSpeakerBgpIp": {"value": "172.30.255.2"}, "vpnSharedKey": {"value": psk},
        }}}
        identity = state["groupId"] + "/providers/Microsoft.Resources/deployments/control-links-" \
                   + ("secure" if secure else "firewall" if firewall else "vpn" if vpn else "er")
        self.base.arm.operation("PUT", identity, azure.DEPLOYMENT, body, seconds=1200)
        body["properties"]["parameters"]["vpnSharedKey"]["value"] = None

    def connect_vpn(self):
        self.base.capture()
        gateway = self.base.arm.get(self.rid("vpnGateways", "-vpngw"), bootstrap.NETWORK)
        if gateway["properties"].get("provisioningState") != "Succeeded":
            raise bootstrap.SafeFailure("VPN gateway not provisioned yet")
        properties = gateway["properties"]
        gateway_ips = properties.get("ipConfigurations", [])
        bgp = properties.get("bgpSettings", {})
        peerings = bgp.get("bgpPeeringAddresses", [])
        options = []
        for configuration in gateway_ips:
            for peering in peerings:
                # Azure returns instance IDs on both views.
                if configuration.get("id", "").split("/")[-1] != peering.get("ipconfigurationId", "").split("/")[-1]:
                    continue
                public = configuration.get("publicIpAddress")
                defaults = peering.get("defaultBgpIpAddresses", [])
                if public and defaults:
                    options.append((public, defaults[0]))
        if not options:
            self.base.state["privateVpnGateway"] = gateway
            self.base.save()
            raise bootstrap.SafeFailure("VPN gateway public/BGP instance mapping unresolved")
        remote_public, remote_bgp = options[0]
        pip = self.host.arm.get(self.host.rid("Microsoft.Network/publicIPAddresses", "bootstrap-pip"),
                                bootstrap.NETWORK)
        local_public = pip["properties"]["ipAddress"]
        psk = secrets.token_urlsafe(36)
        self.links(vpn=True, public_ip=local_public, psk=psk)
        nsg = self.host.rid("Microsoft.Network/networkSecurityGroups", "bootstrap-nsg")
        rule = nsg + "/securityRules/AllowOwnedAzureVpn"
        self.host.state.setdefault("vpnConfigurationAttempts", []).append({
            "ruleId": rule, "gateway": self.rid("vpnGateways", "-vpngw"),
            "peerCount": 1, "localBgpIp": "172.30.255.2"})
        self.host.save()
        self.host.arm.operation("PUT", rule, bootstrap.NETWORK, {"properties": {
            "priority": 200, "direction": "Inbound", "access": "Allow", "protocol": "Udp",
            "sourceAddressPrefix": remote_public + "/32", "sourcePortRange": "*",
            "destinationAddressPrefix": "*", "destinationPortRanges": ["500", "4500"]}})
        operation = {"localPublicIp": local_public, "remotePublicIp": remote_public,
                     "remoteBgpIp": remote_bgp, "remoteAsn": bgp["asn"], "psk": psk}
        script = Path(__file__).with_name("vpn_speaker_guest.py").read_text()
        output = self.guest("configure-vpn-" + str(len(self.host.state["vpnConfigurationAttempts"])),
                            "python3 - <<'PY'\n" + script + "\nPY\n",
                            {"VPN_OPERATION": json.dumps(operation)})
        operation.clear()
        psk = None
        if json.loads(output).get("status") != "speaker-configured-not-converged":
            raise bootstrap.SafeFailure("Speaker did not confirm configuration")
        self.host.state["vpnSpeakerConfiguredAt"] = bootstrap.now().isoformat()
        self.host.save()

    def snapshot(self, label):
        if not label.isascii() or not label.replace("-", "").isalnum():
            raise bootstrap.SafeFailure("Nonsecret snapshot label required")
        self.base.capture()
        hub = self.rid("virtualHubs", "-hub")
        started = bootstrap.now().isoformat()
        # A table observation requires this exact context, not a similarly
        # named connection or a guessed fallback.
        routes = bootstrap.az(
            "network", "vhub", "get-effective-routes", "--ids", hub,
            "--subscription", self.base.arm.subscription, "--resource-type", "RouteTable",
            "--resource-id", hub + "/hubRouteTables/defaultRouteTable")
        observed_hub = self.base.arm.get(hub, bootstrap.NETWORK)
        data = {"startedAt": started, "capturedAt": bootstrap.now().isoformat(),
                "hubId": hub, "tableId": hub + "/hubRouteTables/defaultRouteTable",
                "defaultTable": routes, "hub": observed_hub}
        self.base.state.setdefault("snapshots", {})[label] = data
        self.base.save()
        return data

    def preference(self, value):
        if value not in ("ExpressRoute", "VpnGateway", "ASPath"):
            raise bootstrap.SafeFailure("Unsupported hub routing preference")
        self.routing_budget()
        hub = self.rid("virtualHubs", "-hub")
        executable = shutil.which("az")
        if executable is None:
            raise bootstrap.SafeFailure("Azure CLI missing")
        attempt = {"attemptedAt": bootstrap.now().isoformat(), "value": value,
                   "state": "attempted-reconcile-before-retry"}
        self.base.state.setdefault("preferenceChanges", []).append(attempt)
        self.base.save()
        try:
            submitted = subprocess.run(
                [executable, "network", "vhub", "update", "--ids", hub,
                 "--subscription", self.base.arm.subscription,
                 "--hub-routing-preference", value, "--no-wait", "true",
                 "--only-show-errors", "--output", "none"],
                capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired:
            raise bootstrap.SafeFailure(
                "Hub preference submission timed out; reconcile readback without replaying") from None
        if submitted.returncode:
            raise bootstrap.SafeFailure(
                "Hub preference submission failed; reconcile readback without replaying")
        attempt["state"] = "submitted-awaiting-independent-readback"
        self.base.save()
        for _ in range(60):
            self.routing_budget()
            properties = self.base.arm.get(hub, bootstrap.NETWORK)["properties"]
            attempt["readback"] = {key: properties.get(key) for key in (
                "hubRoutingPreference", "provisioningState", "routingState")}
            attempt["observedAt"] = bootstrap.now().isoformat()
            self.base.save()
            if properties.get("provisioningState") == "Failed":
                raise bootstrap.SafeFailure("Hub preference update failed; private readback retained")
            if (properties.get("hubRoutingPreference") == value
                    and properties.get("provisioningState") == "Succeeded"
                    and properties.get("routingState") == "Provisioned"):
                attempt["state"] = "independently-confirmed"
                self.base.save()
                return
            time.sleep(10)
        raise bootstrap.SafeFailure(
            "Hub preference transition pending; inspect readback without replaying")

    def speaker_snapshot(self, label):
        self.routing_budget()
        if not label.isascii() or not label.replace("-", "").isalnum():
            raise bootstrap.SafeFailure("Nonsecret speaker snapshot label required")
        script = """python3 - <<'PY'
import json,subprocess
observations={}
for label,argv in (
    ('bgp', ['birdc','show','protocols','all','azure']),
    ('advertised', ['birdc','show','route','export','azure','all']),
    ('ipsec', ['swanctl','--list-sas','--raw'])):
    result=subprocess.run(argv,capture_output=True,text=True,timeout=30)
    observations[label]={'exitCode':result.returncode,'output':result.stdout}
print(json.dumps(observations))
PY
"""
        data = json.loads(self.guest("observe-vpn-" + label, script))
        self.host.state.setdefault("speakerObservations", {})[label] = {
            "capturedAt": bootstrap.now().isoformat(), "observations": data}
        self.host.save()
        if any(value["exitCode"] != 0 for value in data.values()):
            raise bootstrap.SafeFailure("Speaker observation failed; explicit receipts retained")
        return data

    def restart_speaker_bgp(self, label):
        self.routing_budget()
        if not label.isascii() or not label.replace("-", "").isalnum():
            raise bootstrap.SafeFailure("Nonsecret restart label required")
        script = """python3 - <<'PY'
import json,subprocess
def bird(*args):
    result=subprocess.run(['birdc',*args],capture_output=True,text=True,timeout=30)
    if result.returncode:
        raise RuntimeError('BIRD protocol operation failed')
    return result.stdout

try:
    bird('disable','azure')
    down=bird('show','protocols','all','azure')
    if 'Established' in down:
        raise RuntimeError('BGP session did not go down')
finally:
    bird('enable','azure')
print(json.dumps({'status':'speaker-bgp-reenabled-recovery-required','downObservation':down}))
PY
"""
        output = json.loads(self.guest("restart-bgp-" + label, script))
        if output.get("status") != "speaker-bgp-reenabled-recovery-required":
            raise bootstrap.SafeFailure("Speaker restart receipt invalid")
        self.host.state.setdefault("bgpRestarts", {})[label] = {
            "at": bootstrap.now().isoformat(), **output}
        self.host.save()
        return output

    def er_peer_snapshot(self, label, *, minimum_prefixes=1):
        self.routing_budget()
        circuit = self.rid("expressRouteCircuits", "-er")
        observed = self.base.arm.get(circuit, bootstrap.NETWORK)
        if not self.base.owned(observed):
            raise bootstrap.SafeFailure("ExpressRoute circuit ownership changed")
        peering = self.base.arm.get(
            circuit + "/peerings/AzurePrivatePeering", bootstrap.NETWORK)["properties"]
        snapshots = {}
        for path in ("primary", "secondary"):
            result = bootstrap.az(
                "network", "express-route", "list-route-tables-summary",
                "--resource-group", self.base.state["groupId"].rsplit("/", 1)[-1],
                "--name", self.base.state["prefix"] + "-er",
                "--subscription", self.base.arm.subscription,
                "--peering-name", "AzurePrivatePeering", "--path", path)
            snapshots[path] = {"capturedAt": bootstrap.now().isoformat(),
                               "state": er_session_state(
                                   result, peer_asn=peering["peerASN"],
                                   peer_prefix=peering[path + "PeerAddressPrefix"],
                                   minimum_prefixes=minimum_prefixes),
                               "raw": result}
        self.base.state.setdefault("erPeerObservations", {})[label] = snapshots
        self.base.save()
        return snapshots

    def restart_er_bgp(self, label):
        from provider_control_plane import ProviderLab
        self.routing_budget()
        provider = ProviderLab(self.config_path, self.directory)
        self.host = provider.host
        names = {provider.state["names"][key] for key in ("primary", "secondary")}
        products = [item for item in provider.state["ownedProducts"] if item["name"] in names]
        if len(products) != 2 or {item["name"] for item in products} != names:
            raise bootstrap.SafeFailure("Two exact creation-proven Azure VXCs required")
        journal = {"at": bootstrap.now().isoformat(), "state": "admin-down-attempted",
                   "products": products}
        self.host.state.setdefault("erBgpRestarts", {})[label] = journal
        self.host.save()
        try:
            provider.call({"action": "set-owned-vxcs-shutdown", "products": products, "shutdown": True})
            for attempt in range(24):
                snapshots = self.er_peer_snapshot(label + "-down-" + str(attempt))
                if all(value["state"]["explicitlyDown"] for value in snapshots.values()):
                    journal["downWitness"] = snapshots
                    journal["state"] = "both-azure-peer-paths-observed-down"
                    self.host.save()
                    break
                time.sleep(10)
            else:
                raise bootstrap.SafeFailure("Both Azure BGP paths did not reach witnessed down state")
        finally:
            journal["restoreAttemptedAt"] = bootstrap.now().isoformat()
            self.host.save()
            provider.call({"action": "set-owned-vxcs-shutdown", "products": products, "shutdown": False})
            journal["restoreSubmittedAt"] = bootstrap.now().isoformat()
            self.host.save()
        return {"status": "both-er-paths-reenabled-recovery-required"}

    def disconnect(self):
        group = self.base.arm.get(self.base.state["groupId"], bootstrap.RESOURCE)
        if not self.base.owned(group):
            raise bootstrap.SafeFailure("Base ownership changed; refusing dependency deletion")
        requested = [
            (self.rid("virtualHubs", "-hub") + "/routingIntent/private", "routing-intent"),
            (self.rid("expressRouteGateways", "-ergw") + "/expressRouteConnections/er", "er-connection"),
        ]
        known = {item["id"].lower() for item in self.base.state["resources"]}
        for identity, kind in requested:
            found = self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True)
            if found is None:
                continue
            if identity.lower() not in known:
                raise bootstrap.SafeFailure("Unledgered connection; refusing deletion")
            if found.get("properties", {}).get("provisioningState") == "Deleting":
                for _ in range(90):
                    if self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True) is None:
                        break
                    time.sleep(10)
                else:
                    raise bootstrap.SafeFailure("Existing dependency deletion has not completed")
            else:
                self.base.arm.operation("DELETE", identity, bootstrap.NETWORK, seconds=900)
            if self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True) is not None:
                raise bootstrap.SafeFailure("Connection absence not verified")
        circuit = self.rid("expressRouteCircuits", "-er")
        observed = self.base.arm.get(circuit, bootstrap.NETWORK, missing_ok=True)
        if observed is not None:
            if not self.base.owned(observed) or circuit.lower() not in known:
                raise bootstrap.SafeFailure("Circuit ownership changed; refusing peering deletion")
            # The provider creates this child on the fresh, creation-proven circuit.
            identity = circuit + "/peerings/AzurePrivatePeering"
            if self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True) is not None:
                self.base.state.setdefault("cleanupChildren", []).append({
                    "id": identity, "ownership": "generated-child-of-owned-circuit"})
                self.base.save()
                self.base.arm.operation("DELETE", identity, bootstrap.NETWORK, seconds=900)
            if self.base.arm.get(identity, bootstrap.NETWORK, missing_ok=True) is not None:
                raise bootstrap.SafeFailure("Private peering absence not verified")
        self.base.state["externalProviderDependenciesReleased"] = {
            "at": bootstrap.now().isoformat(), "connectionsAndPrivatePeeringAbsent": True}
        self.base.save()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("vpn", "er", "secure", "firewall", "snapshot",
                                          "preference", "speaker", "er-peers", "reset-er",
                                          "reset-speaker", "disconnect"))
    parser.add_argument("--config", required=True)
    parser.add_argument("--private-directory", required=True)
    parser.add_argument("--label", default="baseline")
    parser.add_argument("--preference", choices=("ExpressRoute", "VpnGateway", "ASPath"))
    args = parser.parse_args()
    ops = Operations(args.config, args.private_directory)
    if args.action == "vpn":
        ops.connect_vpn()
    elif args.action == "er":
        ops.links(er=True)
    elif args.action == "secure":
        ops.links(secure=True)
    elif args.action == "firewall":
        ops.links(firewall=True)
    elif args.action == "preference":
        ops.preference(args.preference)
    elif args.action == "speaker":
        ops.speaker_snapshot(args.label)
    elif args.action == "er-peers":
        ops.er_peer_snapshot(args.label)
    elif args.action == "reset-er":
        ops.restart_er_bgp(args.label)
    elif args.action == "reset-speaker":
        ops.restart_speaker_bgp(args.label)
    elif args.action == "disconnect":
        ops.disconnect()
    else:
        ops.snapshot(args.label)
    print(json.dumps({"status": "control-plane-operation-recorded-not-yet-graded",
                      "action": args.action}))


if __name__ == "__main__":
    try:
        main()
    except bootstrap.SafeFailure as error:
        print(json.dumps({"status": "blocked", "reason": str(error)}))
        raise SystemExit(2)
    except Exception:
        print('{"status":"blocked","reason":"Control-plane operation failed; inspect private evidence"}')
        raise SystemExit(2)
