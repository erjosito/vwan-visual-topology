# Live P2S routing across separate Virtual WANs

Date: **2026-12-18**. Related issue: [#282](https://github.com/erjosito/vwan-visual-topology/issues/282).

**Four live routing phases agreed with the frozen native predictions.
Task-only Azure and local credential cleanup was verified.**

Qualified application source: **0.20.7**,
`053c2789b2defdb75f64f40fc8feffaf29cf6a31`, using the **unified Full Hybrid**
engine, not the retired VWAN-only provider. This is bounded IPv4 routing
qualification, not certification of every client, authentication mechanism or
Azure routing feature. No application/engine changes or production deployment
are part of this report.

## What actually ran

Two **separate Standard Virtual WANs** in Sweden Central used managed S2S
gateways, each with ASN **65515**, connected with **static IKEv2 S2S links**.
Per-link BGP was disabled. A managed OpenVPN P2S gateway on WAN-A authenticated
an actual certificate-based Linux client.

```text
Unattached/unpeered client VNet 192.168.241.0/24
  Ubuntu client 192.168.241.4
    -> public OpenVPN connection -> P2S pool 172.27.40.0/24
    -> WAN-A / hub-A 10.246.0.0/23
    -> static managed S2S interconnect
    -> WAN-B / hub-B 10.246.2.0/23
    -> workload VNet 10.243.1.0/24 / workload 10.243.1.4
```

The workload was first attached **only to hub-A**, then moved **only to hub-B**.
Catalog and dry-run checks passed, but actual third-VM allocations failed for
three Swedish B-series sizes. The approved adaptation reused the healthy
workload sequentially instead of allocating more compute. Both healthy guests
used `Standard_B2ts_v2`; the client was Ubuntu 22.04 / OpenVPN 2.5.11.
The failed `10.242.1.4` VM was **never a graded live endpoint**.

The outside client's NIC retained a private blackhole rather than a private
forwarding path to the workload. Its VNet had no peering or WAN attachment.
The disconnected control failed before a tunnel existed; connected route
lookups selected `tun0`. No workstation VPN/routes or shared resources changed.
No ExpressRoute, Megaport, Google, IAM grants or provider enablement were used.

| Case | Client address | Client-initiated TCP | Workload-initiated TCP | Captured packets, client/workload |
| --- | --- | --- | --- | --- |
| Disconnected outside-client control | No tunnel | 0/3 | Not graded | Route/tunnel absence control |
| Same-WAN workload attachment | `172.27.40.2` | 3/3 | 3/3 | 72 / 72 |
| Separate WANs, static interconnect | `172.27.40.130` | 3/3 | 3/3 | 70 / 70 |
| Missing directional pool export | `172.27.40.2` | 0/3, expected | 0/3, expected | 15 / 56 |
| Restored directional pool export | `172.27.40.130` | 3/3 | 3/3 | 74 / 74 |

Each graded phase required three equal selected-route/configuration witnesses
spanning at least 60 seconds, actual hub/default-table and P2S-connection scopes,
NIC effective routes, sole workload attachment and connected static links.
Before inter-WAN grading, hub-A's selected workload next hop changed from its
deleted direct VNet connection to `s2s-a`; hub-B selected its own workload
connection. Merely seeing an attachment object was not accepted as withdrawal.

The negative phase's established stable state was refreshed with an additional
complete scoped observation after the Run Command quota recovery. Its last two
earlier observations and the fresh observation had identical selected
signatures. The original stability record was retained separately. No stale
scope older than 15 minutes was accepted when starting a packet phase.

Every graded packet phase reconnected OpenVPN, discovered the actual assigned
address, and used three new HTTP/TCP connections independently from **each**
guest. Requests used unique nonces and `Connection: close`; packet witnesses
were captured on client `tun0` and workload `eth0`. Positive cases require both
independently initiated SYN/SYN-ACK exchanges at both capture points, not just
an existing session. Captures were bounded to 240 seconds / 100 packets.

## The directional negative

Only `172.27.40.0/24` was removed from WAN-B's static `remote-a` VPN-site prefix
inventory. `10.242.1.0/24` remained; WAN-A's workload export and the connected
interconnect were unchanged.

The client still had its workload route. Hub-B lost the pool route and the
workload NIC selected **`172.16.0.0/12 -> None`** for both pool halves, rather
than a gateway or Internet route. Both HTTP endpoints independently reported
healthy local services.

The client emitted **15 SYNs**. The workload observed **13 client SYNs** and
emitted **28 SYN-ACKs**; the client observed **zero** return SYN-ACKs.
Separately, the workload emitted **15 SYNs**, none of which reached the client.
All three fresh TCP attempts failed in each initiation direction. This
distinguishes preserved forward packet ingress from broken return routing;
an HTTP timeout alone would not have established that conclusion.

The frozen native prediction was **forward `delivered`, reverse
`dropped-blackhole`**. One-way modeled delivery is not a claim that a TCP
roundtrip succeeds. Restoring that one prefix restored the remote pool route
and both independently initiated TCP roundtrips after another three stable
scoped observations and a fresh client connection.

## What matches, and what remains unassessed

Predictions were frozen before live grading. The harness verifies their
SHA-256 and exact source identity, validates actual pool/static-export/attachment
configuration, then attaches independently observed client ownership and
installed routes to the explicit native topology. Observed hub RIBs are
**not** injected into the simulator to manufacture agreement.

Both predicted workload prefixes, `10.242.1.0/24` and `10.243.1.0/24`, were
actually installed on the client. Only the healthy `10.243.1.4` endpoint was
packet-graded. Azure additionally installed the hub `10.246.0.0/23` and the
two pool `/25`s. These are retained as **additional installed prefixes**, not
silently treated as exact client-RIB equality.

Azure exposed the access-side pool as two `/25`s and used the effective-route
label `VPN_S2S_Gateway`; the remote static export was a `/24`. The native model
uses an abstract P2S pool. This run checks selected path ownership, pool
presence/absence, relevant longest-prefix decisions and packet outcomes, not
byte-for-byte prefix/next-hop-label equivalence.

The actual [collector](../../public/scripts/collect-azure-vwan.ps1) ran separately for both
WANs with `IncludeEffectiveRoutes`, `IncludeP2s` and `IncludeBranches`.
Both captures reported API completion. Federation import retained **2 WANs,
2 hubs, 2 attached VNets, 1 P2S gateway and its pool**, and the native JSON roundtrip
passed. It correctly inferred **zero connected clients**. Static inter-WAN
exports were declared explicitly from observed VPN-site configuration.

**The automatic captured-RIB comparator returned 0 matched, 0 mismatched,
7 unknown routes.** Incomplete branch/next-hop evidence remains unassessed;
API-complete capture is not semantically complete routing reconstruction.
These seven rows are not seven matches or seven demonstrated model defects.
Original warnings and observations are retained. The forwarding study does
not close that capture/import parity gap or automatically close issue #282.

## Provisioning and recovery boundaries

All deployment and guest-command intents preceded submission. Failed attempts
and their outcomes were retained; uncertain mutations were reconciled rather
than blindly replayed.

The first P2S deployment encountered a hub that was not yet routing-ready.
A distinct recovery followed explicit readiness. During the workload move,
one S2S connection failed on overlapping address space; a later nominally
successful A-side record was absent on direct GET while the parent retained
it. A fresh name was rejected as a duplicate. Only that creation-proven stale
connection was deleted, its absence verified, then a distinct connection was
created. No replacement gateways or extra compute were allocated.

Linux profile-relative logging and the `tcpdump` binary path also required
explicit corrections. Failed observations were not relabeled as passes.
The negative's first flow submission was rejected by Compute's **25 managed
Run Commands per VM** limit before execution. Fifteen completed task command
resources were archived with terminal outcomes and hashes, deleted and checked
absent. No pending/running command was deleted. A distinct packet attempt
performed the actual negative.

Before that negative, both probe services were isolated to an unprivileged
`www-data` document root, separate from VPN credentials. Local identity health
and inability of the HTTP user to read the client's key were checked.

## Cleanup and cost

The deletion inventory contained **68 task-owned ARM resource objects**.
The resource group was verified absent, the subscription-wide run-tag query
returned **zero residuals**, and direct GETs returned **404 for all 16 recorded
VM/disk/WAN/hub/gateway/public-IP parents** at **12:18:57 UTC**, before the
13:59:02 UTC cleanup deadline. A transient Azure CLI token-read failure
interrupted DELETE polling; recovery verified state with reads only and
**did not resubmit the accepted DELETE**.

At **12:19:51 UTC**, ten exact credential-bearing local artifacts were removed
after separate redacted audit copies and original/redacted hashes were saved.
The completed hash plan verified every original absent and zero remaining
known credential scalar copies. Guest private keys disappeared with the
deleted VM disks; pre-existing SSH keys were untouched. The cleanup helper
first rejected the secure-parameter wrapper rather than deleting an
unrecognized shape; its explicit wrapper handling and interrupted-cleanup
regression passed before actual credential removal.

Exact task executors, compiled helpers, transient replay controls and task-created
Python caches were retired with pre-deletion hashes and absence checks.
Nonsecret audit/results and the published historical replay harness were retained.

The approved planning allowance was **US$2.25/hour**, with a **US$15 six-hour
reserve**, a four-hour work cutoff and two hours reserved for cleanup.
Swedish compute/RIU retail evidence was available; unavailable Swedish VPN/WAN
meters used explicitly labeled West Europe retail proxies. This is **not an
invoice, account-effective quote or provider-enforced spending cap**.

## Evidence and offline replay

The final [evidence archive](evidence.json) contains allowlisted guest outputs,
packet-header/count witnesses, scoped configuration/route observations, frozen
predictions, explicit native phase topologies, structural import/comparison and
cleanup receipts. Failed private execution history remains separate. Protected
parameters, command source, profiles, certificates, PSKs and real subscription/
tenant IDs are excluded; account IDs use consistent synthetic UUIDs.
Original private byte hashes are provenance records, not hashes of redacted
public projections. [SHA256SUMS.json](SHA256SUMS.json) covers published files
after LF normalization.

The public projection replayed all four graded native/live outcomes and the
separate structural import. Deliberately altered negative-return packet counts,
a removed required client route, an empty probe list and a traversal-bearing output name were each
rejected by their intended assertion. The archive retains the validation
receipt, bundle/input hashes and the exact frozen prediction digest.
Generated opaque import IDs can change when replaying redacted ARM IDs;
structural counts and coverage outcomes, not those hashes, are graded.

Replay in an isolated checkout of **the qualified source revision above**,
with this verification directory copied from the reporting revision and locked
dependencies installed. The harness rejects dirty engine/package sources and
other source revisions. It does not deploy Azure resources.

```powershell
$proof = Join-Path $env:TEMP ("p2s282-replay-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $proof | Out-Null
Copy-Item .\verification\2026-12-p2s-interwan\evidence.json "$proof\evidence.json"
$env:P2S_EVIDENCE_DIR = $proof
.\node_modules\.bin\esbuild.cmd .\verification\2026-12-p2s-interwan\qualify.ts `
  --bundle --platform=node --format=cjs --outfile="$proof\qualify.cjs"
node "$proof\qualify.cjs" compare-guests
node "$proof\qualify.cjs" import
```

Do not regenerate the frozen predictions when replaying. Derived outputs go
to the new temporary directory. Capture import remains explicitly unassessed
for those seven RIB rows even when the independent forwarding checks pass.

## Exclusions

Sequential attachment testing does **not** qualify simultaneous local and remote
workloads. This is one Ubuntu/OpenVPN/certificate case, not Windows, macOS,
mobile, Entra ID or RADIUS certification. IPv6, forced tunneling, client-to-client
traffic, custom hub tables, route limits, gateway instance selection, geographic
failure behavior, ExpressRoute and firewall enforcement were not qualified.

Official references consulted before execution:

- [Managed inter-WAN connectivity](https://learn.microsoft.com/en-us/azure/virtual-wan/virtual-wan-connectivity)
- [Linux certificate/OpenVPN client](https://learn.microsoft.com/en-us/azure/virtual-wan/point-to-site-vpn-client-certificate-openvpn-linux)
- [P2S gateway ARM schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.network/2024-05-01/p2svpngateways)
- [VPN server configuration ARM schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.network/2024-05-01/vpnserverconfigurations)
- [Managed S2S connection ARM schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.network/2024-05-01/vpngateways/vpnconnections)
- [Managed Linux Run Command lifecycle](https://learn.microsoft.com/en-us/azure/virtual-machines/linux/run-command-managed)
