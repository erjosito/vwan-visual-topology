# Control-plane-only execution

This supersedes only the **future execution scope** in the original qualification
report. Frozen historical captures and their original limitations remain
unchanged. No data-plane validation is requested: no spoke/test VM, application
listener, packet probe/capture, Firewall allow/deny rules or logging workspace.
One owned Linux IPsec/BGP speaker is still necessary for independent VPN route
advertisement. Google uses Cloud Router, not a compute instance.

The parent session owns all actual cloud mutations and purchases. The child
prepared these files read-only against Azure/provider resources. Source-verified
APIs and compiled templates are preparation, not successful live qualification.

## First runnable Azure stage

`control-plane.bicep` creates one Standard WAN, Sweden Central hub (minimum two
routing infrastructure units), two empty VNets and default-table attachments,
vWAN ER gateway (minimum scale one), vWAN S2S VPN gateway (scale one) and a
50-Mbps Standard/MeteredData Megaport Stockholm ER circuit.

Before deploying, the parent must establish an absent fresh task group, journal
its exact ID/correlation/deadline and creation response, verify resource-provider
registration/quotas and cost boundaries. Never adopt the deleted bootstrap group
or blindly overwrite another lab. All top-level resources receive lab tags;
child attachments inherit ownership from their exact creation-proven parent.

Create a parameter file containing only `prefix`, `runId`, `location` (no
secrets); record the expected resource IDs before submission. Run with an explicit
subscription and owned group:

```powershell
az deployment group validate --subscription <lab-sub> --resource-group <owned-new-rg> --template-file .\verification\2026-12-vwan-extended\control-plane.bicep --parameters '@<private-base-parameters.json>'
az deployment group create --subscription <lab-sub> --resource-group <owned-new-rg> --name control-plane-base --template-file .\verification\2026-12-vwan-extended\control-plane.bicep --parameters '@<private-base-parameters.json>' --no-wait
```

Monitor ARM provisioning and journal exact created resource IDs. Gateway
provisioning can take 20-45 minutes; start this stage before the provider circuit
handoff. Do not equate ARM `Succeeded` with BGP convergence.
Circuit output deliberately omits the service key. Retrieve that field only in
process memory for a protected provider request, never CLI output/logs/files.

`control-plane-links.bicep` is an incremental second-stage template:

- `connectEr=true` only after Megaport provisioned the circuit and
  `AzurePrivatePeering` exists. Megaport owns autoconfiguration; do not manually
  invent peering subnets, VLANs or ASNs.
- `connectVpn=true` requires the observed owned speaker public IP and BGP IP
  (ASN65020), healthy IPsec/BGP packages and fresh protected `vpnSharedKey`.
  Pass the actual configured speaker loopback/BGP address explicitly and use
  observed gateway default BGP addresses. An APIPA speaker address would require
  corresponding custom gateway APIPA configuration; none is silently assumed.
  The template declares this parameter secure, but the parent must still send
  it via an in-memory ARM request, not a CLI argument or parameters file.
- `secureHub=true` is the final routing-intent phase, after baseline/HRP and
  withdrawal evidence. It adds Standard `AZFW_Hub`, an empty owned Standard
  policy and PrivateTraffic routing intent only. No Internet policy or policy
  enforcement checks. An otherwise empty Firewall policy is deliberate.
- `provisionFirewall=true` can create the same empty policy/Firewall while
  gateways provision, without enabling routing intent or changing baseline
  route policy. The later `secureHub=true` transition reuses these owned IDs.

Only the VPN link explicitly enables BGP; the parent `enableBgp` property is
deprecated and rejected by the current service. The custom Azure IKEv2
policy matches the speaker: AES256/SHA256, DHGroup14, and no PFS. Narrow /32
IPsec selectors carry the BGP session only; they are not a data-plane test.
The plain relay image does not install routing packages. Before configuring
its VPN, verify `birdc`, `swanctl` and the `strongswan` systemd service. On the
owned Ubuntu 22.04 relay, install missing `bird2`, `charon-systemd` and
`strongswan-swanctl` packages through a journaled guest command; retain the
successful receipt. Do not assume the credential-relay bootstrap prepared BGP.

Keep the same prefix/runId and owned resource group for both stages. `false`
flags do not delete resources in incremental mode; remove resources explicitly
by their creation ledger during cleanup.

## Independent ER advertiser handoff

The parent prepares a fresh Google project, custom-mode VPC, Cloud Router
ASN16550 in `europe-north1`, and one 50-Mbps PARTNER attachment. Do not reuse the
historical configured project. Both custom advertised prefixes are synthetic:
common `172.30.100.0/24`, ER-only `172.30.101.0/24`.
VPN independently advertises common plus VPN-only `172.30.102.0/24`.
Never-advertised negative control is `172.30.199.0/24`.

Google-to-provider protected handoff: pairing key; independently observed
compatible GOOGLE partner port UID/location ID; attachment region/bandwidth.
The Google router/attachment/project identities, autogenerated BGP peer/interface
IPs and peer status must be retained in the private ledger. Pairing keys are
never public evidence or ordinary Run Command parameters.

Google `routers.getRouterStatus` is the independent runtime source witness:
exact expected peer must be UP and `advertisedRoutes[].destRange` must include
the expected prefixes. Configuration alone is not a runtime witness. For
withdrawal, PATCH only the owned router/peer custom advertised ranges, retaining
common while removing ER-only, then restore both. Router-level CUSTOM is ignored
when the peer has its own CUSTOM advertisement list: inspect the actual peer.
Array PATCH replaces the array; preserve unrelated peers and configuration.
No static routes pointing synthetic prefixes back at MSEE are an advertiser.

## Exact evidence and cleanup sequence

Collect baseline, ExpressRoute/VPN/ASPath preference states, ER-only withdrawal/
restoration and private routing-intent snapshots separately. Capture both source
advertisers immediately before/after each hub snapshot. Require independent
Google runtime advertisements and BIRD Adj-RIB-Out/common+VPN-only, MCR learned/
advertised views if supported, both MSEE paths, selected hub gateway identity
and exact complete nonempty owned table observations. Do not grade HRP if either
source competitor is missing. Derive candidate AS paths from independent
advertiser/router configuration and runtime, never Azure-selected winners or
guessed ASN lengths. No convergence-time, delivery or Firewall enforcement
claim follows from these route checks.

The installed CLI supports `az network vhub get-effective-routes` with exact
`--resource-type RouteTable`, `ExpressRouteConnection`,
`HubVirtualNetworkConnection` and `VpnConnection` contexts. Use original IDs,
never silently substitute Default for an unavailable connection context.
After RI, require exact owned Firewall next hop for private policy/connection
routes and downstream branch routes; retain unresolved contexts as not assessed.
Run the shipped collector plus existing `wan-route-matrix.ts` for observed exact
presence/absence separately from authored native-model assertions.

Cleanup order: remove routing intent; ER connection; Azure private peering;
Google attachment/provider connections in verified dependency order; owned VXCs
(two Azure, one Google); then owned MCR; remaining owned Azure group and fresh
Google project. Poll actual deletion/terminal state. Preserve shared vault,
baseline permissions and unrelated provider products. Remove only newly created
PE/connection attachments. Record exact IDs before creates and buys, reconcile
uncertain provider outcomes without blindly retrying purchases, and reserve
gateway deletion time in the parent's runtime/spend boundary.

## Parent lifecycle entry points

The following Python helpers require installed Azure/Google CLIs and an existing
private directory **outside the repository**. They never print keys, tokens,
PSKs or account-effective commercial amounts. The config has exactly
`subscriptionId`, `vaultResourceId`, `sshPublicKeyPath`; no private SSH key.
Preparation requires `--approved-lab`, representing approval already obtained
by the caller, not permission granted by the helper.

| Helper | Actions | Private state |
|---|---|---|
| `gcp_control_plane.py` | `prepare`, `capture --label NAME`, `activate`, `withdraw`, `restore`, `cleanup` | Explicit fresh project, attachment key, original router and runtime observations |
| `azure_control_plane.py` | `prepare`, `capture`, `cleanup` | Absent-group baseline, ARM validation, expected resource IDs, provisioning and owned cleanup |
| `control_plane_relay.py` | `prepare`, `cleanup` | Fresh capacity-validated relay/speaker and exact private-vault attachment |
| `provider_control_plane.py` | `discover`, `mcr`, `azure`, `google`, `inspect`, `routes`, `cancel` | Exact attempted names, validated payload digests, creation-returned products, encrypted receipts and terminal readbacks |
| `control_plane_operations.py` | `er`, `vpn`, `firewall`, `preference --preference TYPE`, `snapshot --label NAME`, `speaker --label NAME`, `secure`, `disconnect` | Exact connection ownership, protected speaker configuration and separately labeled observations |

Use `--ledger PATH` for the first three helpers, and `--private-directory PATH`
for the last two. Azure/relay/provider/operations also require `--config PATH`.
The shared directory contains `azure-control-plane-ledger.json`,
`gcp-control-plane-ledger.json`, `relay-control-plane-ledger.json` and the
earlier private quote `ledger.json`. Serialize operations that write the same
ledger; independent cloud provisioning may proceed in parallel.

Google pairing keys can end in `/1`, `/2` or the observed `/any`. Preserve the
actual key. Endpoint discovery prioritizes a pairing-compatible port co-located
with the quoted MCR; the guest independently rechecks compatibility and the
current GOOGLE catalog before validating an order. Truncated discovery is not
proof that unreturned endpoints do not exist.

The Google link uses minimum 50-Mbps bandwidth and a private agent-selected
monthly ceiling. The [provider's documented 28-day allocation cycle](https://docs.megaport.com/finance/billing-details/)
supports an indicative hourly equivalent, **not** a guaranteed invoice or a
provider-enforced billing cap. Retain the actual validated rate privately.
The [MCR billing reference](https://docs.megaport.com/finance/mcr-billing/)
separately describes hourly service consumption. Do not silently use a
730-hour billing month or publish account prices.

Hub snapshots use the installed CLI's **final asynchronous route result** in
the exact table context. An initial effective-routes POST acceptance response
is not route evidence. Speaker commands retain explicit exit codes and fail
the phase if an observation command fails. Empty or oversized MCR diagnostics
remain explicit limitations, never successful route witnesses.

`disconnect` removes only ledgered routing intent/connections and generated
private peering on the exact owned circuit. An already-deleting ER connection
is observed to absence without replaying its DELETE. The unrelated VPN
connection is removed with the owned base group, not serialized ahead of
provider cancellation. Delete and verify the Google
attachment before provider cancellation. `cancel` requests child cancellation
first; rerun it to inspect terminal/404 states before allowing parent MCR
cancellation. Submission alone is not cleanup. Uncertain buys block a cleanup
success claim until reconciled. The Azure base and relay both independently
refuse deletion while the provider ledger lacks verified cleanup.
Successful buy receipts must also be fully represented in the owned-product
inventory; a crash between recording the returned IDs and registering them
must not let a partial terminal inventory masquerade as complete cleanup.

Preference updates submit once with the CLI extension's boolean-valued
`--no-wait true`, then independently require the requested preference,
`provisioningState=Succeeded` and `routingState=Provisioned`. A submission
timeout is uncertain, not permission to replay the mutation. Route changes
stop with at least 60 minutes of relay lifetime reserved for teardown. Original
resource deadlines are never extended to obtain more test results.
Secret-bearing guest commands are replaced and read back with empty protected
parameters; observation-only commands contain no secrets and remain ledgered
for deletion with the owned VM.

The follow-up Azure-sync qualification resets the exact owned BIRD `azure`
protocol and, when needed, the owned Azure VXCs using the documented
`PUT /v3/product/vxc/{productUid}` with only boolean `shutdown`. Each reset
requires an independently witnessed down state before restoration; restore in
`finally`, then observe recovered source sessions and advertisements. A
submitted admin change does not establish a BGP down/recovery result. Google
also documents peer-scoped `update-bgp-peer --no-enabled` / `--enabled`:
disabling removes the active session and its routing information, not the
attachment or billed service.

For the installed CLI, address `list-route-tables-summary` with explicit
`--resource-group`, `--name`, `--subscription`, `--peering-name` and `--path`.
Passing the circuit through `--ids` fails path derivation even with `--path`
provided. Summaries contain Azure-internal ASN65515 neighbors as well as the
customer peer. Classify only the unique customer row within the independently
read original private-peering ASN and corresponding primary/secondary /30.
Missing or ambiguous scope fails closed; internal neighbors need not go down.
Keep the original full summaries, including failed interpretations, privately.
Runtime source callers pass `minimum_prefixes` from the phase's independent
advertisement inventory: two ER prefixes normally, one after ER-only withdrawal.
A positive one-prefix session is not disconnected merely because a control
prefix was deliberately withdrawn. Source inventory and hub-table controls
remain separate requirements.

`route_stability.py` grades convergence independently of the desired winner.
At least three unchanged complete hub-table snapshots must span 60 seconds,
with completed hub state, both fresh runtime source witnesses, all positive
controls, never-advertised absence and the phase's withdrawal expectation.
Any source/control or route change resets the window. The caller must bracket
each route observation with fresh source evidence; passing a configured
advertisement list as a runtime witness is not permitted.
Use `Stability.observe_bracketed` for fresh qualification: it requires the exact
hub/default-table scope and timestamps covering the entire route observation,
runtime peer identities/ASNs and inventories on both sides, source reads no
longer than three minutes and a whole bracket no longer than ten minutes.
Both witnesses also require `erExportAttributesSha256` and
`vpnExportAttributesSha256`: lowercase SHA256 digests derived from independently
observed source/export configuration and normalized runtime path attributes,
including effective AS-path/prepend policy. Retain the underlying observations
privately. Do not hash Azure-selected winners or assume an unobserved policy is
empty; missing export-attribute evidence leaves the phase unassessed.
Changes in independent source identity, ASN or export attributes restart even
an unchanged route window. A source change within a bracket invalidates that
sample; paginated route output cannot establish a complete table. A
`SafeFailure` discards the accumulated window and must abort the live phase;
any deliberate retry starts a new gate and retains the failed attempt.
`observe` alone is the lower-level route/control check, not source-bracketing
qualification.

Azure limits a VM to [25 Managed Run Commands](https://learn.microsoft.com/en-us/azure/virtual-machines/run-command-overview).
At that ceiling, even a protected replacement PUT was rejected during this run.
Before adding another command, the helpers reserve a spare slot by reclaiming
only ledgered provider commands whose completed receipts are retained privately
and whose source/parameters independently read back as cleared. Unknown,
changed or uncleared commands are preserved. Reclamation never discards the
purchase/cancellation journal or grants permission to repeat either operation.

Offline checks:

```powershell
python -m unittest discover -s .\verification\2026-12-vwan-extended -p '*_test.py' -q
```

## Contracts checked 2026-12-15

- [Cloud Router arbitrary custom advertisements](https://docs.cloud.google.com/network-connectivity/docs/router/how-to/advertising-custom-ip)
- [Cloud Router runtime advertised routes](https://docs.cloud.google.com/compute/docs/reference/rest/v1/routers/getRouterStatus)
- [Google Partner attachment, ASN16550/single test attachment](https://docs.cloud.google.com/network-connectivity/docs/interconnect/how-to/partner/creating-vlan-attachments)
- [Megaport Google handoff/autoconfiguration](https://docs.megaport.com/cloud/mcr/google)
- [MCR order](https://docs.megaport.com/api/api-mcr)
- [MCR Azure private-peering payload](https://docs.megaport.com/api/api-mcr-vxc-azure)
- [MCR Google VXC payload](https://docs.megaport.com/api/api-mcr-vxc-csp)
- [VXC shutdown/no-shutdown](https://docs.megaport.com/api/api-vxc-shut-down)
- [VXC v3 update reference](https://dev.megaport.com/#4293df4a-545d-45a2-bfa1-90f41df13160)
- [Cloud Router peer enable/disable](https://docs.cloud.google.com/sdk/gcloud/reference/compute/routers/update-bgp-peer)

Live read-only Azure service catalog confirms Megaport Stockholm and50Mbps.
The parent bootstrap already qualified actual B2ts_v2 allocation, private
credential reachability and task cleanup; that is not capacity reservation for
a new speaker. Current main's corrected bootstrap ownership recovery is
incorporated before these helpers. Full current quota, provider endpoint-specific
validation/effective quote and route witnesses remain execution-time gates.
