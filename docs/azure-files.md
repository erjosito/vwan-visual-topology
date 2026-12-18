# Large captures and explicit two-WAN composition

## Full Hybrid WAN files

AzNetSim's unified Full Hybrid provider accepts `azure-vwan-capture` v1/v2 and the bounded two-WAN
`azure-vwan-federation` envelope through **Load file** or **Azure & Bicep**.
Import creates a native-v2 document with original WAN/hub/VNet identities,
all known IPv4 VNet prefixes, captured hub-table contexts and optional P2S
gateway configurations. No subnets, external BGP advertisements, NVA peers
or client sessions are fabricated. Missing or unread IPv4 VNet inventory is
rejected without replacing the open design. Unknown routing contexts and
incomplete capture scope remain explicitly unassessed.

Select **Azure capture scope: Virtual WAN** for the existing read-only Windows
collector, or download the WAN collector for offline file collection. Comparing
does not replace the design: native hub tables are compared only with fresh,
complete exact-prefix observations and mapped original selected next-hop IDs.
Unmapped, stale, partial, denied, empty and unsupported observations remain
unknown. Without the independently sourced branch supplement below, this does
not compare external AS paths. Neither flow certifies firewall policy, route
absence or live delivery. Retain a discrepancy ZIP to preserve separate observation evidence
for replay; native JSON retains structural metadata, not observed route rows.
Original capture JSON, observations and comparison time are archived separately
in IndexedDB for the owning workspace tab in the current browser/desktop profile.
Wait for the local-saving notice to disappear before closing. Archives are
bounded to 25 MB per document, 64 MB and 64 documents per profile, without silent
eviction. Storage failures are explicit; export a ZIP before closing if saving
fails. Clearing site/profile storage also clears archives. Moving native JSON to
another profile does not move evidence: reattach the collector JSON or deliberately
choose topology-only export when prompted. Keep collector JSON and issue ZIPs
independently for portable evidence.

WAN collector JSON and native JSON inputs have an 8,000,000-byte UTF-8 limit.
WAN observations retain the collector's 10,000 rows per table and 20,000 total
rows, with bounded expanded prefix/next-hop tuples. These are not limits on
arbitrary extension arrays. Issue ZIPs remain bounded to 25 MB and use compact
JSON; all observations are included even when the comparison UI pages its rows.
Historical ZIP replay uses the recorded comparison time and the current engine.
An explicit new comparison uses today's clock and still rejects stale evidence.
An omitted legacy `allowVnetToVnetTraffic` field or disabled hub branch transit
does not disable Standard WAN VNet transit; an explicit false VNet-transit
setting remains unsupported.

Select **Bicep export scope: Virtual WAN Bicep starter** to deploy one new
Standard WAN, selected hubs, optional `AZFW_Hub` firewalls using a supplied
existing Firewall Policy ID, Routing Intent, and reviewed existing-VNet
attachments. Explicit deployment names, locations, non-overlapping hub
infrastructure CIDRs and target ARM IDs are required. Source capture IDs do
not authorize deployment. Review the generated resources and exclusions and
acknowledge costs before downloading; settings or topology edits invalidate
the preview. P2S, federated/inter-WAN designs, unsupported table controls and
spoke NVA/static attachment routing are blocked rather than silently flattened.
Classic networking, devices and application/security resources are excluded.
The separate classic network exporter remains available.

This provides capture import and a bounded deployment starter, not arbitrary
`.bicep` import or legacy VWAN JSON conversion. Full Hybrid is now the only
provider: old native VWAN JSON and retired mode links are rejected, not
automatically converted. A v1 Azure collector capture is not legacy native
VWAN JSON. No Azure deployment is performed by either file workflow.

See [functionality testing](functionality-testing.md) for evidence boundaries,
import/export qualification and blog-reproduction gotchas.

These are application modeling bounds, not Azure quotas. No Azure resource or
live tunnel is created by importing a file.

### Bounded hybrid ER/VPN capture and independent advertisements

For a single Standard WAN, collect connection structure as well as observations:

```powershell
pwsh .\collect-azure-vwan.ps1 -VirtualWanId <original-wan-arm-id> -IncludeBranches -IncludeEffectiveRoutes -IncludeP2s -OutputFile .\vwan-capture.json
```

`-IncludeBranches` opts into GETs of each referenced ER/VPN gateway and its
connection collection. Original IDs, BGP enablement, routing contexts and
unsupported-control notices are exported. For bounded static connections it also
reads the referenced VPN site and projects public gateway/site endpoint IPs,
site address prefixes and link ownership for the static evidence path below.
No shared keys, private tunnel addresses,
credentials or external learned/selected routes are exported. Existing request,
runtime and byte limits apply, with at most 128 branch connections in total.
Failed or unsupported reads retain unknown scope; capture-only import never
invents external advertisers. The Windows desktop WAN collector includes this
structural read; the web workflow remains local files, not browser Azure login.

Windows can mark a web-downloaded `.ps1` as Internet-origin and reject it under
`RemoteSigned`. Review the downloaded script and verify its provenance before
approving that exact file with `Unblock-File -LiteralPath .\collect-azure-vwan.ps1`
when your local policy permits. Do not disable or bypass an organization's
execution policy; AzNetSim never changes it.

The collector adds this allowlisted shape per hub (ER example):

```json
{
  "branchConnections": {
    "status": "captured",
    "connections": [{
      "id": "<original-er-gateway-arm-id>/expressRouteConnections/<name>",
      "protocol": "ExpressRoute",
      "gatewayId": "<original-er-gateway-arm-id>",
      "circuitId": "<original-circuit-arm-id>",
      "enableBgp": true,
      "routingConfiguration": {
        "status": "captured",
        "associatedTableId": "<original-hub-arm-id>/hubRouteTables/defaultRouteTable",
        "propagatedTableIds": ["<original-hub-arm-id>/hubRouteTables/defaultRouteTable"],
        "labels": ["default"]
      },
      "unsupportedControls": []
    }]
  }
}
```

VPN entries use `protocol: "VPN"`, an original `vpnGateways/.../vpnConnections/...`
connection ID and `siteId` instead of `circuitId`. Unknown section/context status
is `"unknown"`, never inferred default routing.

Keep the original capture untouched. Add a reviewed `externalAdvertisements`
property to a **copy** of that JSON:

```json
{
  "externalAdvertisements": {
    "version": 1,
    "complete": true,
    "provenance": {
      "kind": "external-device-runtime",
      "source": "reviewed-google-runtime-and-bird-export.json",
      "capturedAt": "2026-12-15T20:00:00Z",
      "independentOfAzureSelectedRoutes": true
    },
    "connections": [
      {
        "connectionId": "<original-er-connection-arm-id>",
        "asn": 16550,
        "prefixes": ["172.30.100.0/24", "172.30.101.0/24"],
        "prepend": [133937]
      },
      {
        "connectionId": "<original-vpn-connection-arm-id>",
        "asn": 65020,
        "prefixes": ["172.30.100.0/24", "172.30.102.0/24"],
        "prepend": []
      }
    ]
  }
}
```

`kind` is `external-device-config` or `external-device-runtime`. `source` is a
non-secret evidence reference, not a fetched URL or authenticated proof.
Provenance is user-declared and retained in native JSON and issue ZIPs; the app
does not authenticate its contents. Use external router configuration or actual
outbound advertisement inventory, **not Azure hub/circuit selected routes**.
Never derive prefixes, ASN or prepend from the routes being compared.

`complete: true` asserts exhaustive advertised-prefix inventory for every
captured branch connection. Missing connections, `complete: false`, source
timestamps more than 24 hours from the capture, unknown branch controls and
partial captures keep modeled selection unknown. Prefixes must be canonical
IPv4 CIDRs, with at most 1,000 supplied prefixes in total. Unknown supplement
fields are rejected rather than silently dropping unsupported attributes.
The ASN is the originating site ASN; `prepend` is the independently
known, ordered extra ingress path before it, excluding Azure's modeled `12076`.
One uniform ASN/path applies to all listed prefixes on a connection. An empty
prefix array explicitly represents a fully withdrawn advertiser. Duplicate or
foreign connection IDs and malformed supplements are rejected, without replacing
the current design.

Import the augmented file with **Import Azure as a new design** (or **Load file**).
Use **Compare Capture Against Current Topology** with the untouched original
capture to compare independently predicted winners. A fresh complete observed
table and complete model scope are required. ER/VPN comparison checks exact
prefix, original connection identity (or a gateway with exactly one captured
connection), selected protocol and a nonempty parseable AS path. A changed path
or protocol is a difference, not a match. Missing/ambiguous next-hop identities,
missing paths, unresolved model ties, stale or partial tables remain unknown.
VNet comparisons retain their existing next-hop-only semantics. Observed rows
never seed simulated routes; comparison does not infer route absence.

Supported structural scope is private-peering ER plus single-link BGP S2S VPN
with captured hub table association/propagation. VPN BGP enablement is read from
the sole `vpnLinkConnections[].properties.enableBgp`; the deprecated parent
connection property is not authoritative. Connection route maps, static
overrides, nonzero routing weights, VPN NAT, multiple VPN links, incomplete
provisioning and unsupported controls remain unknown. Shared-circuit
multi-connection imports and BGP-supplemented federation remain unsupported.
No provider-internal routers, peer redundancy, per-prefix path variation,
client sessions, BGP convergence or packet forwarding are certified. Reset and
convergence evidence must be collected independently in the lab. No route-engine
behavior is changed by this import workflow.

The [live Windows/web capture report](../verification/2026-12-vwan-extended/live-azure-sync.md)
records five matching captured hybrid routes in each UI and a real issue-ZIP
replay. Those captures overlapped BGP resets: they qualify the workflows and
captured-table agreement, not post-recovery steady-state winner selection.
Interactive Windows native confirmation also remains unverified.

### Independent static two-WAN configuration evidence

Static managed-gateway interconnects are not BGP advertisers: their empty AS path
must not be replaced with a fabricated ASN. A federation with explicit directional
`interWanVpns` can instead supply `staticInterWanEvidence` version 1, kind
`azure-resource-config`, with `complete`, `source`, `capturedAt`,
`independentOfAzureSelectedRoutes: true` and two `gateways`. The
[retained-evidence replay](../verification/2026-12-p2s-offline/README.md) includes
the complete derived shape and every original configuration reference.

Each gateway has its original `id`, `hubId`, `publicIps` and one `connections`
entry. That entry records original `id`/`siteId`, `sitePrefixes`, `supported`,
`siteLinks: [{id, ipAddress}]`, `links: [{siteLinkId, enableBgp, status, supported}]`
and `routingConfiguration: {status, associatedTableId, propagatedTableIds, labels}`.
The collector emits the same bounded shape as per-capture
`staticVpnConfiguration`; paired federation captures can use those projections
without a root supplement. One-sided configuration does not establish ownership.

Support is limited to one static connection per gateway, one or two distinct
remote site endpoints, BGP explicitly disabled on every link, successful
provisioning and default-table association/propagation with label `default`.
Site endpoint IP sets must identify the opposite original gateway uniquely;
site prefixes must equal the explicit directional inter-WAN exports. Both
directions, complete inventory, timestamps within 24 hours of their captures
and no other unsupported hub/branch controls are required before scope is
complete. Missing or unsupported evidence stays unknown; conflicting ownership,
exports and unknown supplement fields are rejected. This is declared
configuration provenance, not authenticated Azure evidence or observed failover.

Comparison maps only exact-prefix static identities to the evidenced logical
inter-WAN connection and peer hub. It does not certify individual tunnels,
physical instances or packets. Rows include precise blockers. Observed prefixes
that exactly partition a configured local P2S pool can be labeled
`address-coverage-only`, while retaining `status: unknown`: address coverage
does not identify their gateway origin. Known P2S scale is retained through
`p2sGateway.scaleUnit`; missing scale is not invented, and explicit multi-pair
scale retains the native model's incomplete-allocation boundary. Old captures
and historical comparison results are never rewritten by this workflow.

## ExpressRoute Azure-origin route learning

Standalone ER gateways in H&S/Full Hybrid expose **Allow traffic from remote
virtual networks** (`allowRemoteVnetTraffic`) and **Allow traffic from remote
Virtual WAN network** (`allowVirtualWanTraffic`). VWAN hubs in Full Hybrid and
standalone VWAN expose **Allow traffic from non Virtual WAN networks**
(`allowNonVirtualWanTraffic`). All three native booleans use the positive ARM
property polarity. They belong to the receiving gateway, across all its circuit
connections, not to an ER connection or circuit. They filter eligible
Azure-origin route learning through the MSEE, not packets or customer routes.
Reverse routing uses the other receiving gateway's settings independently.

In Full Hybrid, directly attached VWAN VNets and standalone ER VNets on the
same private-peering circuit can learn each other's routes without Global Reach
(`globalReachEnabled: false` or omitted), when their respective receiving
controls allow it. Global Reach remains separate for customer site/circuit
transit; enabling a receiver does not enable transit.
The [December 2 live qualification](https://github.com/erjosito/vwan-visual-topology/issues/527#issuecomment-7347087083)
confirmed both directions and independent receiver disable/restore on one shared
circuit. Disabling either receiver removed only its imported routes, but broke
round-trip pings initiated from either end; an initial one-way trace can still
be delivered. This evidence does not qualify inter-hub transit, cross-WAN
federation, genuine on-premises workload preservation or provider redundancy.

Newly authored gateways/hubs set their relevant controls to `false`. Existing
JSON with omitted fields retains historical enabled behavior; it is not silently
migrated to Azure's new-resource defaults. Azure capture imports preserve actual
boolean values and mark missing evidence with `erRouteLearningStatus: "unknown"`.
Unknown settings are visibly labeled and cannot certify Azure-origin isolation.
No Azure configuration is changed by editing a simulator design.

For qualified VWAN-to-standalone filtering reproductions, the source hub's
collapsed **Advanced simulation evidence** section exposes **Source hub route-map
upgrade status**. This is evidence, not an Azure configuration control or an
editable BGP community. Native JSON retains `erVnetRouteTagging` values `legacy`,
`upgraded` and `unknown` (also the omitted default). Current Learn documents that hubs upgraded
for route maps can bypass `allowVirtualWanTraffic: false`. `upgraded` therefore
retains those directly attached VNet routes with a caveat; `legacy` applies the
filter. `unknown` with filtering disabled produces not-assessed evidence, not a
claim that route absence establishes isolation. Capture does not infer a software
upgrade from an existing route-map assignment.
The shared-circuit qualification observed filtering with the standalone control
disabled, but did not reproduce or disprove the documented upgraded-source bypass.

The controls do not override Azure's separate transitive-origin restrictions.
The older blog and current Learn differ in their description of some transit
cases, so transit candidates affected by these settings remain explicitly
not assessed. They are never reclassified as directly attached VNet prefixes.
Existing same-WAN backbone selection, HRP and qualified cross-WAN ER behavior
remain independent. Native VWAN has no standalone VNet gateway source class;
its checkbox is retained for configuration fidelity, not fabricated connectivity.

The [UC9 shared-circuit example](../samples/azure-net/uc9-expressroute-hairpin-two-vnets.json)
explicitly enables remote-VNet learning on both standalone gateways. Disable it
on one receiving gateway to withdraw the remote Azure prefixes there while
retaining customer routes and the opposite direction. No alternative peering is
created automatically.

The standalone Bicep exporter writes both properties on
`Microsoft.Network/virtualNetworkGateways@2024-05-01`, including explicit `true`
for legacy enabled semantics. It rejects uncaptured settings rather than
substituting Azure defaults. Both VWAN Bicep starters reject declared ER controls
because they do not deploy the corresponding managed ER gateway. The existing
Full Hybrid's classic network exporter still rejects explicit WAN ownership;
use the selected single-WAN starter above for its supported deployment slice.

References: [standalone configuration and known issue](https://learn.microsoft.com/en-us/azure/expressroute/expressroute-howto-add-gateway-portal-resource-manager#enable-vnet-to-vnet-or-vnet-to-virtual-wan-traffic),
[VWAN configuration](https://learn.microsoft.com/en-us/azure/virtual-wan/virtual-wan-expressroute-portal#enable-or-disable-vnet-to-virtual-wan-traffic-over-expressroute),
[historical defaults and transit guidance](https://techcommunity.microsoft.com/blog/azurenetworkingblog/customisation-controls-for-connectivity-between-virtual-networks-over-expressrou/4147722),
[standalone ARM schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.network/2024-05-01/virtualnetworkgateways),
[VWAN ER ARM schema](https://learn.microsoft.com/en-us/azure/templates/microsoft.network/2025-01-01/expressroutegateways).

## Applied connected VNet groups

H&S and Full Hybrid native version 2 documents support an optional collection:

```json
{
  "connectedGroups": [
    {
      "id": "mesh",
      "name": "Application mesh",
      "scope": "regional",
      "memberVnetIds": ["original-vnet-a", "original-vnet-b"]
    }
  ]
}
```

This declares already-applied whole-VNet IPv4 connectivity, not an AVNM inventory
group, deployment, discovery rule or subnet mesh. Membership does not replace
independent hub attachments or peerings. Regional scope is the default and needs
explicit matching member regions; only `global` permits cross-region direct
connectivity. Missing regional evidence cannot establish isolation.

The [complete native example](../public/docs/samples/azure-net/connected-vnet-groups.json)
has a regional application/services mesh and a global services/analytics mesh.
Import it into H&S or Full Hybrid. Applications can reach services, and services
can reach analytics; applications do not gain transit to analytics through the
common services VNet. MCP `get_schema` includes the same complete example under
`optionalConnectedGroups.example`.

Effective routes retain the original remote VNet and connected-group IDs.
Forwarding uses a direct member-to-member edge, not the group node or membership
links. Duplicate shared groups produce one edge and route with combined
provenance. UDR steering and return routing are independent. Membership alone
never exports another member's gateway routes or bridges different groups.
Identical overlapping address spaces are admitted but withdrawn from that mesh, including
when their hosted subnets are disjoint. Non-overlapping additional spaces remain
eligible. This is not a first-match overlapping-address destination resolver.

The bounded model prefers direct mesh connectivity over duplicate hub-propagated
VNet routes. Partial address-space overlap, overlapping destinations across
separate groups, more-specific BGP competition, same-pair explicit peering priority,
Private Endpoint paths and appliance/gateway transit remain **not assessed**.
Unqualified route visibility stays explicitly incomplete without making
unrelated workload flows unknown. Flow exports contain actual forwarding only,
not group or membership graphics.

The simulator allows at most 32 groups, 64 members per group, two memberships
per VNet and 16,384 derived route candidates. These are modeling bounds, not
Azure quotas. Native JSON preserves groups; standalone VWAN import and Bicep
export explicitly reject unsupported conversion instead of inventing peerings
or silently dropping membership. This feature has not been live-qualified
against an AVNM deployment.

References: [Microsoft connectivity configuration](https://learn.microsoft.com/en-us/azure/virtual-network-manager/concept-connectivity-configuration),
[AVNM FAQ](https://learn.microsoft.com/en-us/azure/virtual-network-manager/faq),
and [published overlap routing example](https://blog.cloudtrooper.net/2022/11/14/overlapping-ip-addresses-in-a-hub-and-spoke-network-feat-avnm-ars/).

## AI-assisted discovery and native JSON

Azure inventory, observed routing and a native simulation design are different
artifacts. A native `version: 1` VWAN document is not a raw Azure capture, even
when generated by an agent using Azure MCP tools. Validate it before import and
compare it with the original inventory rather than assuming discovery fidelity.

Keep individual VNet identities, hub attachments, every known IPv4 prefix and
original connection transports. Addressed native spokes require **1-30 prefixes each**.
Packing several VNets into one synthetic spoke both loses their identities and
can exceed that per-spoke bound. A larger inventory should remain separate
spokes within the [application budgets](#more-than-500-vnets), not be truncated
or replaced with broader invented networks.

An unread or unknown VNet address space is not an ordinary `prefixes: []` spoke.
When loading such a native file, the web and desktop editors name the unresolved
VNets and ask for confirmation before retaining them as placeholders with
`prefixes: []` and `addressSpaceStatus: "unknown"`. Cancel leaves the active design
unchanged. Other validation errors are still rejected with a visible message.
The recovered design opens as a separate document without adopting the original
file or cloud-save binding. No VNet is removed and no address is guessed.

Unknown-address VNets remain visible and survive native JSON save/reload.
Routing coverage is incomplete, route/flow assertions cannot establish complete
reachability, and Bicep export is blocked. Use the warning's VNet buttons to
supply their verified prefixes; the unknown marker is removed on validation
once addresses are supplied. Headless callers must supply that marker explicitly:
ordinary empty-prefix input is still rejected. Do not confuse placeholders with
captured address evidence. Files saved with this marker require an updated simulator.

For large designs, enable **View > Group equivalent spokes and sites** (the legacy
presentation exposes the same setting beside Theme and Language). Eligible
spokes with the same hub and configuration are drawn as one normal VNet card
with two partially obscured rectangles behind it, without
combining their address arrays or changing network semantics or saved positions.
This supports both classic hub-VNet peerings and VWAN attachments. Hover for
membership, click or press Enter or Space to expand, then use **Regroup spokes and sites**
to regroup. Drag a collapsed card to move all its members together, preserving
their relative expanded positions. The new positions are saved with the design;
Escape or a cancelled pointer gesture discards the drag. Alternatively, right-click an expanded VNet or site (keyboard:
Shift+F10) and choose **Group with similar spokes/sites**. Regrouping clears
selection and connection focus so they cannot strand expanded members.
Turning grouping off resets manual expansion for the next time it is enabled.
Different routing/peering settings, unknown addresses, transit devices,
inventory/application-bearing designs and additional connectivity remain separate.
Selected, failed and risk-marked members remain individual; tracing and diagnostic
badges temporarily restore individual nodes. The setting is off by default and
remembered per browser profile, not written to the topology.

Sites use the same stacked-card convention with the normal site icon.
Their complete ExpressRoute location and VPN target multisets must match,
including multiple connections, enabled state and link settings, regardless
of connection order. Site names, ASNs and originated prefixes remain distinct.
Site-to-site links, explicit peer routing, tunnel inventory, VPN-over-ER
underlays and route-map-bound sites remain individual. Unknown or differently
configured connectivity is never hidden in an equivalent group. This is
presentation only: it neither merges sites nor changes route selection.

Native site prefixes describe originated networks. Connections with
`learnSiteRoutes: false` do not import those BGP advertisements into their hubs;
enabling learning for an empty site does not manufacture routes. Static VPN
routes require explicit `vpnStaticRoutes` entries. Preserve supplied settings
in a structural correction. If enabling learning is a modeling assumption,
deliver it as a clearly labeled simulation candidate, not an observed Azure
configuration. Missing site ASNs receive a model default during native admission;
that default is not discovered evidence.

Routing Intent and the hub `ASPath` preference do not identify NVA appliances or
capture BGP routes. Structural Azure import deliberately does not reconstruct
external advertisements, NVA BGP peers, interface IPs or downstream routing.
Configure supported peers explicitly from verified evidence. No defect in an
Azure collection tool can be established from a lossy generated topology alone;
retain the original tool responses and generation instructions for diagnosis.

Use the local simulator MCP to validate the exact delivered JSON, then evaluate
explicit route assertions against the intended hub table. Report missing
inventory, assumptions and unassessed goals separately. A file that imports is
not necessarily an accurate production routing replica.

## Reporting a simulator / Azure discrepancy

On web or Windows, open **Azure** in the compact toolbar, then **Azure files**
(VWAN) or **Azure & Bicep** (mixed networks), and expand **Report a discrepancy**.
Load your Azure capture and compare it first when possible. Windows local reads
and the downloadable PowerShell collectors supply the same evidence; no new
Azure collection or credentials are required to create a bundle.

Enter a summary and the expected and actual results. Review the content list
and acknowledge the privacy notice, then choose **Download issue bundle**.
The local `aznetsim-discrepancy.zip` contains:

| File | Contents |
| --- | --- |
| `manifest.json` | Format version, workspace mode, description, export/comparison times, app version, source/engine revision, and web/Windows host |
| `topology.json` | The current simulator design, including retained imported evidence |
| `evidence.json` | Complete available normalized observations, VWAN comparison mappings/scope, or NIC/BGP observations and capture notices; original collector JSON when available |
| `report.json` | The current comparison result, or `null` if absent or stale |
| `issue.md` | Expected/actual behavior and offline reproduction instructions |

No Azure credentials, browser logs or unrelated local files are collected.
**Resource IDs, names, network addresses, notes and other topology content are
not anonymized.** Inspect the ZIP before sharing; do not attach confidential
information to a public issue. Original collector JSON can include additional
resource metadata; review `evidence.json` as well as `topology.json`.
Automatic anonymization is not implemented:
inconsistent address or identity replacements can change routing behavior.
Nothing is uploaded automatically. The GitHub link opens a generic issue form
with manual attachment instructions; it contains no user description, topology,
Azure evidence or local file paths. Attach the reviewed ZIP yourself.

For offline investigation, open the matching workspace mode, expand the same
reporting section, and choose **Load issue bundle**. Review the description,
provenance and original report, save any current work, and explicitly confirm
**Replace workspace and replay bundle**. Invalid or cancelled imports leave the
workspace unchanged. Only the original stored (uncompressed) ZIP format exported
by the app is accepted; imports have a **25 MB total limit**, fixed filenames,
bounded JSON nesting and observation-work limits. Do not recompress the ZIP.
The size bound stays within GitHub's
[25 MB limit for non-media issue attachments](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files).

The current engine recomputes findings from the recorded evidence rather than
trusting serialized results. VWAN replay uses the original comparison timestamp,
so replaying days later does not turn previously comparable rows into stale ones.
**Compare captured fields** then runs a fresh assessment with today's staleness
checks; it does not fetch new Azure data. Original results remain in
`report.json` in the downloaded ZIP, allowing comparison across engine revisions.
Imported comparison evidence remains separate from the saved topology; keep the
ZIP for later replay.

Bundles with no capture still include the design and explicitly contain no
separate observation. Partial/denied/unsupported evidence stays visible and does
not establish missing routes or network health. The bundle reproduces modeled
calculations and recorded observations, not live convergence, transient Azure
state or behavior absent from the capture.

## More than 500 VNets

The collector and importer accept up to **1000 aggregate VNet references** across
at most **20 hubs**. Unread references count too. Above 60 imported spokes there
is still a **1000-total-IPv4-prefix** budget; two prefixes on each of 600 VNets
will exceed it. The ≤60-spoke / 30-prefix-per-spoke envelope is unchanged.

The default collector reads each referenced VNet individually. To avoid exhausting
the unchanged **500 CLI invocation** limit, explicitly opt into resource-group
VNet listing:

```powershell
.\collect-azure-vwan.ps1 -VirtualWanId $wanId -BulkVnetReads `
  -AllowCrossSubscriptionVnets -OutputFile .\wan-a.json
```

`-AllowCrossSubscriptionVnets` is only necessary for cross-subscription references.
`-BulkVnetReads` requires read/list access on the referenced VNets' resource groups
and temporarily reads other VNets' address-space/community metadata there. Only
referenced VNets are exported. Each resource group is listed once, with bounded
pagination (2000 entries / 20 pages), and all pages/retries count against the same
500-invocation budget. A permission failure stays incomplete; there is no silent
fallback, unlimited retry or omission masquerading as a complete capture.

The 20-minute overall limit and 2 MB structural / 8 MB observed capture limits
are unchanged. Many separate resource groups can still exceed the request budget.
Do not delete references or merge hub arrays to bypass admission. Keep separate,
explicitly scoped investigations if an inventory exceeds these bounds.

Native layouts retain up to 1400 positions per view within the same coordinate
bounds. Large constellation views add capacity with each ring.
Headless admission **still has a 512-total-node limit** (including hubs and other
owners), a 4 MB input limit and an 8 MB output limit: 501 VNets with four hubs
can validate, while 1000 VNets cannot be submitted as one headless job.
A large full-table result can return `OUTPUT_LIMIT` / not assessed. These limits
are not raised merely because browser structural import admits 1000 references.

## Two WANs: deliberate composition, not concatenation

For a synthetic, manually authored starting point, import
[`samples/two-wan-s2s.json`](../samples/two-wan-s2s.json). Its four-hub paths cross
both VPN endpoint hubs; its remote VNet is deliberately **not** a P2S client.

Collect each Standard WAN separately using its original `-VirtualWanId`. Then
create a local envelope; `aHubId` and `bHubId` are the **original Azure hub ARM
IDs** at the tunnel ends:

```powershell
$federation = @{
  kind = 'azure-vwan-federation'; version = 1; name = 'Two WAN investigation'
  captures = @(
    (Get-Content .\wan-a.json -Raw | ConvertFrom-Json -AsHashtable),
    (Get-Content .\wan-b.json -Raw | ConvertFrom-Json -AsHashtable)
  )
  interWanVpns = @(@{
    id = 'wan-vpn'; name = 'Explicit S2S tunnel'
    aHubId = $wanAEndpointHubArmId; bHubId = $wanBEndpointHubArmId
    enabled = $true; status = 'configured'
    aToB = @('10.10.0.0/16'); bToA = @('10.20.0.0/16')
  })
}
$federation | ConvertTo-Json -Depth 100 |
  Set-Content .\federation.json -Encoding utf8
```

Import `federation.json` using **Import JSON** or **Import Azure capture**, review
the combined omissions, and acknowledge replacement. The 2 MB browser import
limit applies to the **whole envelope**. Exactly two different WANs, at most
20 aggregate hubs / 1000 aggregate references / 1000 prefixes above 60 spokes,
and zero or one explicit S2S link are supported. Original hub and VNet IDs stay
stable; duplicate/ambiguous ownership is rejected.

The native JSON stores `wans`, each hub's `wanId`, and `interWanVpns`. Old native
files without WAN scopes retain their previous single-WAN behavior. Imported
provenance retains both source IDs in `azureImport.wanIds`; `wanId` is the first
source for backward-compatible metadata only, **not** the federation's owner.
Per-WAN capture timestamps/collector versions are retained on `wans`. Captures
are non-atomic; effective-route snapshots remain read-only observations.

Only hubs in the **same WAN** receive implicit backbone links. Cross-WAN routes
must traverse the explicit VPN endpoints, including intermediate intra-WAN hubs;
forward and return directions are evaluated independently. Each direction exports
selected source-endpoint **Default-table** IPv4 routes contained in its declared
prefixes. Empty exports mean no routes; default-route export is unsupported.
These are explicit static VPN route exports with an empty modeled local AS path,
not inferred BGP advertisements or a prediction of negotiated AS-path preference.
Imported VPN routes are not reflected back across the tunnel.
WAN branch-to-branch controls are retained independently. A WAN with branch
transit disabled does not export its branch-origin routes to the inter-WAN VPN
or other branches; VNet-to-VPN traffic remains enabled.

## Authoring VWAN fabrics

Use the canvas **Add VWAN** action to create an empty Standard VWAN. The simulator
supports at most two scopes, not an Azure quota. Creating the first hub creates a
VWAN automatically. Further hubs join the only existing WAN; with two WANs,
choose an owner in the hub editor or use **Add hub** on a selected WAN.

Select a WAN to rename it, edit branch-to-branch transit, add hubs or move an
existing hub into it. The hub editor previews previous and new backbone peers
and requires confirmation for a move. This edits the simulator design; it does
not perform an Azure in-place resource move. Moves that invalidate an explicit
inter-WAN VPN are rejected. Move every member hub before deleting a WAN.
All edits participate in Undo/Redo and native JSON persistence.

WAN fabric capsules and dashed membership links are not forwarding hops.
Select a WAN or hub to reveal its direct backbone links. Traces and exported
flow scenes use direct hub-to-hub traversal, never membership links.
Legacy files display an implicit WAN without rewriting their JSON just to render.
These controls are also available for Full Hybrid virtual hubs. Full Hybrid
supports one explicit static inter-WAN VPN between original hubs in two
different explicit WANs. From a hub context menu, choose **Create inter-WAN VPN**
and a hub in the other WAN. Configure its independent **A to B / B to A export
prefixes**, evidence and enabled state in the link or endpoint hub editor.
Empty export lists advertise nothing. Only selected Default-table IPv4 routes
contained by an export prefix cross the link; imported routes are not reflected.
Default-route exports and negotiated managed-gateway BGP are unsupported.
Branch-origin exports respect the exporting WAN's branch-transit setting.
Unknown provenance or incomplete endpoint routing cannot certify reachability
or isolation. Deleting an endpoint removes its VPN; both edits are undoable.

Native JSON preserves the link and future extension fields. Use a build whose
capabilities advertise Full Hybrid inter-WAN support: older native-v2 readers
can retain the optional field without simulating it. Bicep export rejects this
model rather than silently dropping the link. This does not add Full Hybrid
P2S clients, gateway configuration capture or Azure deployment.
Applied connected VNet groups are available in H&S and Full Hybrid; see the
[supported contract and boundaries](#applied-connected-vnet-groups).

Edit either endpoint hub to change **S2S tunnel enabled**, **VPN model provenance**
and **A to B / B to A IPv4 export prefixes**. WAN ownership is shown on hubs and
editable in the hub dialog. Export/reload native JSON to retain these assumptions.
Deleting an endpoint removes its VPN. Native VWAN multi-WAN Bicep export is blocked
rather than creating one fictitious WAN; native single-WAN export retains its
branch-transit setting. Full Hybrid's selected single-WAN starter also retains
that setting, but blocks federated and inter-WAN VPN designs. Preserve native
JSON for those designs. Legacy/classic Bicep behavior is unchanged.
Full Hybrid does not automatically add federation.

## What this does not establish

`status: 'configured'` is an explicit **manually authored route-export assumption**,
not evidence that Azure's managed gateways negotiate that session. Real VPN
gateway tunnel/session state, shared-ASN handling, gateway route maps/propagation,
IPsec, NAT, authentication and service constraints are not reconstructed.
Use `status: 'unknown'` when those assumptions cannot be declared; forwarding and
isolation then remain unknown. Unknown/incomplete imported routing is never
cleared by this declaration.

## Bounded P2S remote access

Full Hybrid native v2 and legacy native VWAN support explicit P2S gateways,
connection configurations, IPv4 pools and representative connected clients.
In Full Hybrid, open **Configure virtual hub**, expand **P2S remote access**,
save the gateway and add an explicitly addressed representative client below it.
Legacy VWAN retains **Configure P2S gateway** and **Add P2S client** in the hub menu.
Pools must not overlap other pools, VNet/site prefixes or captured hub
infrastructure prefixes. Native v2 also rejects overlap with known hub prefixes
and VPN NAT mappings; P2S NAT is not implemented. Each client belongs to one configuration and has one
exact pool address. Budgets are 20 gateways (one per hub), 8 configurations per
gateway, 16 pools per configuration, 64 pools total and 64 representative clients.

**Client routes** shows one of four explicitly declared evidence modes:
**predicted** derives non-default destination prefixes from the connected hub's
Default routing domain before routing-intent redirection; **configured** supplies
manually declared installed routes; **observed** supplies installed routes with a
capture timestamp; **unknown** does not certify forwarding. Prediction is an
assumption, not a downloaded profile or proof of routes installed on a device.
Supplied routes have a 1000-entry application budget, not a protocol quota.

Flow tracing and headless `p2sClient` endpoints evaluate hub/VNet/S2S forwarding
and the reply independently. Existing directional inter-WAN static exports must
carry the destination routes one way and the P2S pool back the other way. Missing
reply exports break remote access even when the forward path succeeds. Unknown
gateway/connection contexts remain unknown. Disabled gateways withdraw pools;
disconnected or undeclared pool addresses cannot certify delivery. Private routing
intent manages the connection context and uses separate Firewall onward routes.
Full Hybrid landscape diagnostics include representative clients; legacy
landscape diagnostics still enumerate spokes/sites. Native-v2 flow endpoints use
`{kind:"p2sClient",clientId:"original ID"}`; legacy v1 endpoints use `id`.
Bicep export blocks P2S rather than silently omitting it. Native JSON/share/restore,
Undo/Redo and regional failure projection retain original identities and dependent
gateway/configuration/client ownership. Deleting a hub, gateway or configuration
removes its dependent clients in the same edit.

These are optional native-v2 fields, not a document conversion. Older readers can
retain `p2sGateways` and `p2sClients` without implementing their semantics. Discover
`capabilities.p2s` and require native-v2 support before evaluating such a document;
pin the engine revision when reproducing results. No reader-retirement or automatic
native-v1 migration is included.

Configuration collection uses the shared WAN collector. Full Hybrid imports
captured P2S gateways and pools but does not fabricate client evidence. Opt in with:

```powershell
.\collect-azure-vwan.ps1 -VirtualWanId $wanId -IncludeP2s `
  -OutputFile .\wan-p2s.json
```

Only gateways referenced by selected hubs are read. Identity, pool prefixes and
hub association/propagation are allowlisted; authentication/server configuration,
certificates, tokens and client sessions are not requested or exported. The
existing request/time/byte limits still apply. Denied, malformed or unsupported
configuration remains unknown; uncaptured VPN/ER advertisements remain incomplete.
Default collection still records only gateway presence. Federation retains captured
P2S configurations but does not manufacture clients or installed client routes.

The initial scope is explicitly connected-hub, split-tunnel IPv4 routing.
Authentication, profile download, automatic geographic hub selection,
gateway-instance distribution, client-to-client, IPv6, forced tunneling,
IKEv2/OpenVPN route-limit enforcement and OS metrics are not assessed. Neither
configuration capture nor modeled success certifies Azure packet delivery.
Issue #282 remains open for separate live-client route and packet qualification.

References: [P2S concepts](https://learn.microsoft.com/azure/virtual-wan/point-to-site-concepts),
[client address pools](https://learn.microsoft.com/azure/virtual-wan/about-client-address-pools),
[P2S gateway ARM schema](https://learn.microsoft.com/azure/templates/microsoft.network/2024-10-01/p2svpngateways),
and [WAN-to-WAN connectivity](https://learn.microsoft.com/azure/virtual-wan/virtual-wan-connectivity).
