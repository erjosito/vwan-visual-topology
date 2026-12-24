# Azure Network Simulator (AzNetSim): User Guide & Worked Examples

**Language / 言語:** **English** | [日本語](./README.ja.md)  
**Live Application:** [https://aznet-simulator.com](https://aznet-simulator.com)

**Interactive Web Documentation:** [https://aznet-simulator.com/docs/](https://aznet-simulator.com/docs/) ([日本語版](https://aznet-simulator.com/docs/?lang=ja))

**Azure Network Simulator (AzNetSim)** is a local-first topology designer and explainable planning simulator for classic Azure VNets, hub-and-spoke, Virtual WAN, and hybrid/on-premises networks. Browser and Windows desktop clients share the simulation platform; no Azure credentials are needed for simulation. Explore effective routes, BGP/UDRs, Route Server, Firewall/NVA paths, and supported packet-flow declarations. It is not a live Azure control plane or a guarantee of packet delivery.

The examples cover **Virtual WAN, classic VNets and mixed networks** in the sole **Full Hybrid** provider. Start with the [controlled experiments](#worked-experiments), then explore the [sample catalog](./sample-catalog.md) and [current routing reference](./routing-reference.md). `vwan-simulator.com` remains supported; browser saves remain separate per website origin.

**Provider retirement:** use native v2 designs and `?mode=full`. Standalone VWAN and separate hub-and-spoke entry points are no longer supported. Legacy v1 VWAN JSON is rejected without conversion or modification of saved originals. The historical v1 examples below document routing mechanisms, not importable designs; use the native Sample topologies gallery for runnable examples. WAN captures and the reviewed selected-WAN Bicep starter remain available through Azure & Bicep.

The [capability/documentation map](./capability-documentation-map.md) links current
provider support, UI/headless assessment, capture/export limits and focused evidence.

---

## Table of Contents

1. [Step-by-Step Instructions](#1-step-by-step-instructions)
2. [Downloadable Sample JSON Topologies](#2-downloadable-sample-json-topologies)
3. [Example 1: Hub Routing Preferences (`ExpressRoute` vs `VPN` vs `ASPath`)](#3-example-1-hub-routing-preferences-expressroute-vs-vpn-vs-aspath)
4. [Example 2: Secured Virtual Hub & Azure Firewall Routing Intent](#4-example-2-secured-virtual-hub--azure-firewall-routing-intent)
5. [Example 3: Spoke BGP NVA Transit to Downstream VNet & Partner Site](#5-example-3-spoke-bgp-nva-transit-to-downstream-vnet--partner-site)
6. [Example 4: 3-Hub All-Features Enterprise Showcase (with Asymmetric Routing)](#6-example-4-3-hub-all-features-enterprise-showcase-with-asymmetric-routing)
7. [Inspecting Effective Routes, Flow Explorer & Automated Diagnostics](#7-inspecting-effective-routes-flow-explorer--automated-diagnostics)
8. [Azure Bicep Export & Observed Snapshot Comparison](#8-azure-bicep-export--observed-snapshot-comparison)
9. [Current Workspace and Modeling Workflows](#9-current-workspace-and-modeling-workflows)
10. [Local MCP Setup](#10-local-mcp-setup)
11. [Classic and Mixed-network Worked Experiments](#worked-experiments)

---

## 1. Step-by-Step Instructions

The **One NVA VM, two forwarding interfaces** gallery example demonstrates
private dual-NIC transit. Open its VNet detail to see one original NVA VM,
LAN/WAN NIC attachment references and a compact **NVA guest routes** disclosure.
In **Configuration and workload inventory**, toggle `guest-servers` to remove
only the forward guest route. Azure subnet routes and interface NSGs remain
separate. Guest forwarding and no NAT are explicit authored assumptions; this
is not dual-LB HA, public NAT or Gateway LB support. See the
[interface routing contract](routing-reference.md#interface-aware-nva-private-transit).

The **TwoNics: workload egress and independent guest return** gallery adds the
original WAN-primary/LAN single-NVA shape. Trace **Windows workload → external
8.8.8.8 TCP 443**: guest SNAT changes the forwarded workload source to WAN,
then its direct public IP maps it outward. Enable the diagnostic
`guest-return-blackhole`: forward remains reachable but the independently
evaluated reply fails. Disable it again.
Compare Windows public-IP RDP from management source `203.0.113.10` (direct
Internet return) with optional guest `manual-rdp` DNAT from `198.51.100.20`
through the NVA. The manual rule is an explicit assumption, not the source
template's Active-Active-only DNAT automation. Inspect actual ingress/egress
NIC NSGs and pre/post-translation tuples. NAT is read-only here and authored
in native JSON. Unknown guest state/capture egress remains unassessed;
NAT Gateway/public-LB chains, dual-LB HA, Gateway LB, guest readiness and live
sessions are excluded in that sample. [TwoNics contract](routing-reference.md#twonics-direct-wan-public-translation).

The **Active-Active: original dual-NIC, dual-LB firewalls** gallery adds the
explicitly qualified Phase 3 composition: two original dual-NIC VMs,
**nonfloating internal HA ports on LAN**, and public WAN management NAT,
floating service and outbound SNAT. Trace Windows-VM to Internet to see guest
WAN SNAT **then** public LB SNAT; trace external TCP 3389 to see independent
public selection and guest DNAT with LAN source translation. Ports 50443/50444
remain management NAT. VNet detail shows original NIC/LB memberships and rule
modes, not duplicate VMs. Enable `return-blackhole` or simulate whole-VM failure.
Unknown health/guest state is not success; independent LBs do not guarantee
common hashing, symmetry or synchronized sessions. Guest rules and addresses are
authored, not live Azure evidence. Gateway LB/VXLAN remains later work.
[Active-Active contract](routing-reference.md#original-active-active-dual-interface-dual-lb-composition).

Selecting a connected group outlines every declared member VNet with a dashed
membership halo, including members whose direct connectivity is ineligible.
This does not select the VNets or prove packet delivery. Membership links remain
distinct from eligible direct links; selecting a VNet emphasizes its membership
links across all of its groups.

The compact interface is the only presentation, with one primary row: **File**, **Edit**,
**View**, **Tools**, **Checks**, **Learn** and **Help**. **File** contains New,
Workspace, Load, Save, Save As and Azure files (plus sharing where available).
**Edit** contains Undo, Redo, selected-resource configuration/deletion and Clear.
**Tools** contains resource creation, search, specialized actions and ER locations.
**Learn** groups sample topologies and learning/practice. Account
and belt controls have separate targets. **View** holds theme, language,
canvas styles. Old presentation preferences are ignored without changing saved designs.
**Help** opens **Docs** and **Feedback**;
desktop Docs opens the bundled offline guide and feedback stays disabled.
**Checks** groups **Limits**, **Check routing** and **Advanced checks**. Zoom, view and
layout controls stay beside the canvas; tabs and save status remain distinct.

Closing a resource-free topology tab does not ask to save, even after its last
resource is deleted. Resources outside the canvas and unapplied configuration
changes still require the usual save/discard decision. Closing the final empty
tab opens a fresh empty topology.

Flow animation and export controls load on demand and show a loading message
while pending. Canvas movement is saved immediately without waiting for these
optional features. Forward and return flow sections both have solid top borders;
their titles identify direction, not a difference in connectivity status.

Use **+ VM** beside **+ Private Endpoint** in a subnet's actions or inspector to
open workload authoring with that subnet and an unused usable IPv4 address
preselected. Nothing is added until **Add workload and NIC** is submitted;
the existing validation and Undo apply.

**Checks > Limits** lists selected topology-measurable Azure limits with the object,
dimension, current count, documented maximum and utilization percentage, sorted
highest first. Search by object name, ID or dimension. Each dimension links to
its Microsoft reference (checked December 15, 2026). Object cells omit repeated names
and IDs while retaining distinct parent/location context and identifiers.

Coverage includes user-defined routes per UDR table (not system/BGP effective
routes), explicit VNet peerings, subnets and gateway resources, Route Server
peers and per-peer IPv4 advertisements, both directions of ExpressRoute IPv4
advertisement, and selected Virtual WAN connection/address-space limits.
Azure-to-ExpressRoute advertisements have a **1,000 IPv4-prefix limit per
connection**, including Premium circuits; this is separate from the higher
on-premises-to-ExpressRoute prefix limit.
Configured counts include disabled entries; route counts use the baseline engine
result, not temporary failure scenarios. ExpressRoute counts reflect outbound
filtering and summarization and use the modeled circuit tier; Route Server
per-peer counts are before its inbound policy. Duplicate route paths count once.
Missing or incomplete route evidence is **Not assessed**, sorted last. Counts
above the maximum retain percentages above 100%.

This view is **not comprehensive**, does not query live quotas and covers only
objects represented in the current design; captured inventories can be partial.
It does not assess bandwidth, throughput, SNAT port usage, concurrent flows or
other traffic-load/data-plane capacity limits. Being below the listed maxima
does not establish deployment eligibility or packet delivery. Subscription-wide
quotas, unmodeled SKUs/features and per-location ExpressRoute connection limits
are outside this view.

On compact windows, **Workspace actions** shows or hides the tools row.
Secondary commands adapt to the available width. Empty-canvas **Add a resource**,
**Open a design** and **Load an example** shortcuts can be dismissed and disappear
when resources are added. Selected-resource configuration, route inspection,
trace and connection shortcuts can be minimized without losing selection.
Drag the selection panel's title to move it, or focus the title and use arrow keys
to reposition it (Home resets its position). The panel avoids the selected object and canvas controls; when
there is no clear floating space, it docks outside the SVG without panning the
design. A remembered position is reused whenever it is unobstructed.
It stays inside the canvas. Use its **x** button to hide it;
**View > Show selection actions** restores it. Visibility is remembered locally
across reloads, without changing the saved design.
**All actions** opens the searchable Tools drawer; right-click remains available.

VNet configuration opens directly to name, region and address-space editing.
**Edit first subnet** opens that original subnet; subnet-free VNets offer
**Add subnet** through the existing authoring action. BGP communities, layout
role and deletion remain in **Advanced VNet settings**, with configured values
visible in its summary.

In the mixed-network inspector, on-premises advertised prefixes, site ASNs and
VNet address-space lists **save on blur** (click outside the field or press Tab).
Comma-separated prefix lists retain commas and spaces while you type; clearing a
site's list withdraws its advertised prefixes. Names still update immediately.
Legacy Virtual WAN configuration dialogs use **Save changes** instead.

On the web, **Help > Windows app** opens the [Microsoft Store listing](https://apps.microsoft.com/detail/9P76BP1MXWZ2), and
**Help > MCP server** opens local MCP setup. These links are in Help, not on the
empty canvas, and leave the current design unchanged.

1. **Open a workspace**: New sessions start with an empty mixed-network design; **Workspace** opens saved designs or creates a new one. There is no architecture-mode selector. Classic VNets and Virtual WAN hubs can coexist. Legacy Virtual WAN files and samples open in their compatible native editor without lossy conversion.
2. **Add Topology Objects**: Use the contextual workspace controls or right-click blank canvas to add Virtual WAN hubs, spoke/hub VNets, on-premises branch/datacenter sites, and ExpressRoute peering locations. The location selector and ER catalog include the 39 [ExpressRoute Metro locations](https://learn.microsoft.com/en-us/azure/expressroute/metro) listed by Microsoft as of December 1, 2026. Choose the `City Metro` entry rather than an individual city site.
3. **Add Optional Custom Node Labels**: Every node (Hub, Spoke/VNet, ExpressRoute Location, and On-Premises Site) supports an optional `label` text annotation (up to 120 characters) rendered as an amber pill badge directly on the diagram:
   - Open the selected object's configuration dialog or inspector to edit its label. Legacy Virtual WAN objects expose **Edit configuration** → **Optional diagram label**.
4. **Configure Connections & Routing Policies**: Right-click any node or link on the canvas to open its context menu:
   - **Virtual Hubs**: Configure the hub routing preference (`ExpressRoute`, `VPN`, or `ASPath`), enable **Secured Virtual Hub** Azure Firewall Routing Intent (Private traffic and/or Internet traffic), inspect the **BGP table** / **Learned routes** / **Advertised routes** / **Firewall routes**, or click **Highlight preferred routes**.
   - **Spoke VNets**: Attach a **BGP NVA**, connect downstream standalone Azure VNets or downstream on-premises sites behind that NVA, or configure spoke connection route maps.
   - **On-Premises Sites**: Connect to hubs via **ExpressRoute**, **VPN** (BGP or Static), or **SD-WAN**; add site-to-site WAN links; or configure site route maps and static routing tables.
5. **Save, Share, or Load JSON Topologies**: Use **Load**, **Save** and **Save As** for explicit artifact operations; recovery storage is not a JSON backup. See the [document lifecycle](./document-lifecycle.md) for destination and close behavior. Web users can explicitly save a cloud copy and enable a revocable read-only link through [Cloud account](./cloud-accounts.md#read-only-sharing). Old `#s=...` links remain read-only embedded snapshots; new full-topology links are no longer generated. Desktop users can share local JSON files.

Virtual WAN connection association and explicit propagation targets use
`<hub name>/<table name>`, including `hub1/default` and `hub1/none`.
Original table IDs remain in association options and propagation tooltips and
accessible descriptions. Propagation labels remain separate, case-sensitive
subscriptions. This naming change does not add remote-table target support;
invalid or unresolved saved references retain the existing admission errors.

---

## 2. Downloadable Sample JSON Topologies

Screenshots are reproducible captures of the compact UI in English and Japanese,
not evidence of Azure behavior. See [capture provenance and maintenance](documentation-maintenance.md).
Download a `.json` file and open
it through **Load**, or choose **Open in Simulator** at `aznet-simulator.com`.
Save current work before replacing it:

| Example | Scenario | Sample JSON File | One-Click Launch |
| :--- | :--- | :--- | :--- |
| **Example 1** | Hub Routing Preferences (`ExpressRoute` vs `ASPath`) | [`hub-routing-preferences.json`](../samples/hub-routing-preferences.json) | [Open in Simulator](https://aznet-simulator.com/?sample=hub-routing-preferences) |
| **Example 2** | Secured Virtual Hub & Firewall Routing Intent | [`secured-hub-routing-intent.json`](../samples/secured-hub-routing-intent.json) | [Open in Simulator](https://aznet-simulator.com/?sample=secured-hub-routing-intent) |
| **Example 3** | Spoke BGP NVA Transit (Downstream VNet + Partner Site) | [`spoke-bgp-nva-transit.json`](../samples/spoke-bgp-nva-transit.json) | [Open in Simulator](https://aznet-simulator.com/?sample=spoke-bgp-nva-transit) |
| **Example 4** | 3-Hub All-Features Showcase (with Asymmetric Routing) | [`three-hub-all-features-asymmetric.json`](../samples/three-hub-all-features-asymmetric.json) | [Open in Simulator](https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric) |

---

## 3. Example 1: Hub Routing Preferences (`ExpressRoute` vs `VPN` vs `ASPath`)

- **Sample JSON:** [`samples/hub-routing-preferences.json`](../samples/hub-routing-preferences.json)
- **Live Link:** [https://aznet-simulator.com/?sample=hub-routing-preferences](https://aznet-simulator.com/?sample=hub-routing-preferences)

In this scenario, **Dublin Campus** (`10.50.0.0/16`, ASN `65050`) advertises the same prefix to two Virtual WAN hubs over both **ExpressRoute** and **BGP S2S VPN**. At the receiving hub, the modeled ER AS path is `12076 65050 65050 65050` (four ASNs, including the provider); the local VPN path is `65050`:

- **West Europe Hub (ER Preference)** selects **ExpressRoute** despite its longer AS path. Change only its preference to `ASPath` to select the local VPN; restore `ExpressRoute` afterward.
- **North Europe Hub (ASPath Preference)** selects the 1-hop **BGP S2S VPN** path because its hub routing preference is `ASPath`.

![Example 1: Hub Routing Preferences](./images/01-hub-routing-preferences.png)

---

## 4. Example 2: Secured Virtual Hub & Azure Firewall Routing Intent

- **Sample JSON:** [`samples/secured-hub-routing-intent.json`](../samples/secured-hub-routing-intent.json)
- **Live Link:** [https://aznet-simulator.com/?sample=secured-hub-routing-intent](https://aznet-simulator.com/?sample=secured-hub-routing-intent)

This scenario models **East US Secured Hub** with Azure Firewall Routing Intent enabled for both **Private traffic** (`10.0.0.0/8`, `172.16.0.0/12`) and **Internet traffic** (`0.0.0.0/0`):

- Spoke-to-spoke, spoke-to-branch, and internet-bound traffic is steered through **Azure Firewall**.
- **Boston Retail Branch** connects via **Static S2S VPN** with `Propagate Default Route` enabled so it learns `0.0.0.0/0` from the Secured Hub.

![Example 2: Secured Virtual Hub & Routing Intent](./images/02-secured-hub-routing-intent.png)

---

## 5. Example 3: Spoke BGP NVA Transit to Downstream VNet & Partner Site

- **Sample JSON:** [`samples/spoke-bgp-nva-transit.json`](../samples/spoke-bgp-nva-transit.json)
- **Live Link:** [https://aznet-simulator.com/?sample=spoke-bgp-nva-transit](https://aznet-simulator.com/?sample=spoke-bgp-nva-transit)

**Central US Hub** peers over BGP with a Network Virtual Appliance (`10.10.0.4`, ASN `65100`) inside **Transit NVA Spoke** (`10.10.0.0/16`). The NVA provides transit to both:
- **AI Shared Services VNet (Downstream)** (`10.99.0.0/16`) — a standalone Azure VNet peered to the NVA spoke rather than directly to Virtual WAN.
- **Chicago Partner Enclave** (`172.30.0.0/16`, ASN `65050`) — a downstream on-premises partner site terminating on the NVA.

![Example 3: Spoke BGP NVA Transit](./images/03-spoke-bgp-nva-transit.png)

---

## 6. Example 4: 3-Hub All-Features Enterprise Showcase (with Asymmetric Routing)

- **Sample JSON:** [`samples/three-hub-all-features-asymmetric.json`](../samples/three-hub-all-features-asymmetric.json)
- **Live Link:** [https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric](https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric)

This 3-hub enterprise topology combines **West Europe Hub** (Secured, `ExpressRoute` preference), **East US Hub** (`VPN` preference), and **Japan East Hub** (Secured, `ASPath` preference) with ExpressRoute, BGP VPN, Static VPN, SD-WAN, a Spoke BGP NVA, on-premises site-to-site WAN links, and inbound/outbound Route Maps.

It also includes intentional **transport asymmetry** between **EMEA ERP Spoke**
(`10.10.1.4`) and **Amsterdam Core DC** (`10.110.1.4`, in `10.110.0.0/16`):
- **Forward path (`EMEA ERP Spoke` → `Amsterdam Core DC`)**: Uses **ExpressRoute** (`Equinix AM5 Amsterdam`) because `West Europe Hub` prefers `ExpressRoute`.
- **Return path (`Amsterdam Core DC` → `EMEA ERP Spoke`)**: Uses **BGP VPN** with the configured `64496 64496` prepends in `WEU-ER-Out-Prepend-64496`. Both directions still traverse the same WEU Firewall. Clearing only those prepends adds an equal-cost ER return option alongside VPN; it does not guarantee single-path symmetry. Restore the list after comparing.

This is a specialist diagnostic fixture, not an all-capabilities or clean
production template. The bounded F1 experiment and Tokyo control are documented
in the [gallery evidence](../src/gallery-vwan-evidence.ts).

![Example 4: 3-Hub All-Features Showcase](./images/04-three-hub-all-features.png)

---

## 7. Inspecting Effective Routes, Flow Explorer & Automated Diagnostics

### Effective Routes & BGP Table Inspector
Right-click any hub, site, or ExpressRoute location and select **BGP table**, **Learned routes**, or **Advertised routes** to inspect all candidate routes, AS paths, and selection tie-breakers:

![Effective Routes Modal](./images/05-effective-routes-modal.png)

### Automated Routing Check (Asymmetric Path Detection)
Use **Checks > Check routing**, then **Review routing issues** to inspect modeled
asymmetry between Azure spokes and **Amsterdam Core DC**. Review scope and
completion: interrupted and unassessed runs do not establish a clean result.
The screenshot shows grouped findings filtered by `Amsterdam`, not one selected
EMEA-to-Amsterdam witness.

![Routing Diagnostics Asymmetric Finding](./images/06-routing-diagnostics-asymmetric.png)

### Acknowledging reviewed warnings
Use **Acknowledge warning** on an eligible warning to remove its attention decoration
without changing severity, routing, grading or diagnostic evidence. The readable
**Acknowledged warnings** group follows all active findings; trace and inspection
actions remain available. **Restore attention** reverses an individual decision;
**Restore all warning attention** also clears saved decisions for warnings no longer
in the current results. Errors, connectivity failures, informational findings and
unassessed/model-limit results cannot be acknowledged.

Acknowledgements are optional `warningAcknowledgements` metadata in the design:
they follow local autosave, JSON export/import, cloud saves and undo/redo, not the
global analysis profile or account. New designs do not inherit them. Unchanged
analysis preserves them; changed structural evidence or relevant resource/route
configuration requires attention again. Fingerprints exclude display names,
translation and layout, and normalize unordered finding groups. Changes elsewhere
on an involved resource can conservatively require review again. Up to 4096
decisions are retained; restore existing decisions to free space. Existing files
without the field remain supported. Informational peering-bypass messages keep
their existing severity and are not promoted to warnings by this feature.

### Interactive Flow Explorer
Right-click a node and select **Open path explorer** (an existing route-context action) to open the shared, document-scoped Flow workspace. Choose the source and destination once; **Run** evaluates routing without ports. Enable **Add traffic details** and complete the protocol and both ports before explicitly running a supported packet check. One numbered **Path** presents the result and its main-canvas projection; expand hop or all-evidence details for forwarding explanations, provenance, ranges and unknown boundaries. Input or topology edits invalidate evidence until the next **Run**:

---

## 8. Azure Bicep Export & Observed Snapshot Comparison

Full Hybrid **Load file** accepts original WAN captures and explicit two-WAN
capture envelopes as native-v2 documents, retaining VNet prefixes, hub contexts
and optional P2S pools without fabricating subnets or clients. **Azure & Bicep**
also offers Virtual WAN collection scope, bounded native hub-next-hop comparison
and a selected single-WAN Bicep starter for reviewed hubs, secured-hub Routing
Intent and existing-VNet attachments. Preview and cost acknowledgment are
required. See [supported resources and evidence limits](azure-files.md#full-hybrid-wan-files).

Open **Azure**, then the applicable **Azure files** or **Azure & Bicep** panel to:
- **Download a scoped Azure Bicep starter (`.bicep`)**. Review prerequisites, supported resources and omissions before deployment; it is not a complete production design. The VWAN attachment starter does not modify existing VNets.
- **Download the read-only PowerShell Azure CLI collector script ([`scripts/collect-azure-vwan.ps1`](https://github.com/erjosito/vwan-visual-topology-feedback/blob/main/scripts/collect-azure-vwan.ps1))** to collect a live Virtual WAN topology and effective route tables from Azure:
  ```powershell
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/erjosito/vwan-visual-topology-feedback/main/scripts/collect-azure-vwan.ps1' -OutFile ./collect-azure-vwan.ps1
  ./collect-azure-vwan.ps1 -VirtualWanId '/subscriptions/SUB/resourceGroups/RG/providers/Microsoft.Network/virtualWans/WAN' -IncludeEffectiveRoutes -OutputFile ./vwan-observation.json
  ```
- **Import and compare recorded Azure routes/fields** against modeled evidence. Missing, denied, stale and unsupported observations remain explicit, not continuous live monitoring.

Windows can deliberately use its local read-only Azure CLI broker when required
tools are already installed. No subscription credentials go to the canvas
renderer. **Report a discrepancy** exports a reviewed local issue ZIP with
topology/evidence and reproduction context, not an automatic upload. Addresses,
resource IDs, notes and original collector metadata are not anonymized.
See [Azure files and discrepancy replay](./azure-files.md).

![Azure Files Drawer](./images/08-azure-files-export-import.png)

<a id="worked-experiments"></a>
## Classic and Mixed-network Worked Experiments

These are open-ended gallery experiments, not graded practice or newly deployed
Azure labs. Save your design first. Use **Learn > Sample topologies** or the
launch links below; JSON downloads also work with **File > Load** on desktop.
Resource names and native IDs stay in English in the Japanese UI.

Select an original subnet and use **Inspect routes** (or its context menu).
Use **Trace path** / **Open path explorer** for the listed owned endpoints.
Record forward and return results independently. For a route edit, open the
original VNet's configuration and its subnet/UDR table controls, change only
the named route's enabled state, then restore it or use **Edit > Undo**.

<a id="example-peering-override"></a>
### Example 5: A /32 overrides classic VNet peering

[Open minimal peering override](https://aznet-simulator.com/?mode=full&sample=minimal-peering-route-override)
or [download JSON](../public/docs/samples/azure-net/minimal-peering-route-override.json).
Prerequisites: IPv4 CIDRs, whole-VNet peering and UDRs.

1. Trace `sub-a` (`10.40.1.4`) to `sub-b` (`10.41.1.4`). In `sub-a`, the
   `10.41.1.4/32` User route with next hop `None` wins over the peering `/16`.
   Forward is `dropped-blackhole`; reverse is independently `delivered`.
2. Disable only that `/32` route in the source subnet's UDR table. The winner
   becomes `10.41.0.0/16`, System / `VNetPeering`; both directions deliver
   without an appliance.
3. Control: `10.40.1.4` to neighboring `10.41.1.5` delivers both ways before and
   after. Re-enable the `/32` and confirm only the original target fails again.

This demonstrates longest-prefix match, not an NSG rule or peering outage.
Evidence: [native before/edit/restore test](../src/gallery-foundations.test.ts).

![Classic peering override workspace](images/09-peering-override.png)

<a id="example-gateway-return"></a>
### Example 6: Repair only GatewaySubnet return inspection

[Open classic hub-and-spoke](https://aznet-simulator.com/?mode=full&sample=hub-spoke-firewall-udr)
or [download JSON](../public/docs/samples/azure-net/hub-spoke-firewall-udr.json).
Prerequisites: gateway transit, UDRs and inspection versus reachability.

1. Trace Data subnet `sub-data-db` (`10.2.1.4`) to Zurich branch
   `site-zurich-br` (`172.16.50.4`). Forward uses `172.16.0.0/12`,
   User / `VirtualAppliance` / `10.0.1.4` and traverses `app-hub-azfw`.
   Return delivers but bypasses that Firewall: `sub-hub-gw` selects
   `10.2.0.0/16`, System / `VNetPeering`.
2. In `RT-GatewaySubnet-Return` (`rt-gw-subnet`), enable only
   `spoke-data-via-azfw` (`udr-gw-to-data`). The return winner becomes
   `10.2.0.0/16`, User / `VirtualAppliance` / `10.0.1.4`.
   Both directions now traverse `app-hub-azfw`.
3. Control: Application `10.1.1.4` to the same branch remains inspected both
   ways. Disable the route again to restore the initial experiment.

Both initial directions already deliver in the routing model. The edit repairs
return inspection, not demonstrated application failure or ER/VPN symmetry.
Evidence: [gallery route/path witnesses](../src/gallery-aznet-evidence.test.ts).

![Classic Firewall and gateway workspace](images/10-gateway-return.png)

<a id="example-indirect-return"></a>
### Example 7: Mixed VWAN and an indirect Firewall spoke

[Open indirect-spoke reference](https://aznet-simulator.com/?mode=full&sample=azure-vnet-indirect-firewall)
or [download JSON](../public/docs/samples/azure-net/azure-vnet-indirect-firewall.json).
Prerequisites: Full Hybrid native v2, connection static routes and peering.
This is a spoke Firewall, not a secured virtual hub.

1. Keep **Propagate static routes** enabled on the security VNet attachment.
   Trace `direct-work` (`10.1.1.4`) to `indirect-work` (`10.2.1.4`).
   Both directions deliver through `fw` (`10.0.0.4`).
   The direct subnet selects `10.2.0.0/16`, `VirtualNetworkGateway`;
   the Firewall subnet then selects the peering route to the indirect VNet.
2. Disable only **Return through Firewall** (`return`) in
   **Indirect return through Firewall** (`return-routes`). Forward stays
   delivered through `fw`; reverse selects `10.0.0.0/8`, System / `None`
   and becomes `dropped-blackhole`.
3. Control: direct-spoke local `10.1.1.4` to `10.1.1.5` stays delivered
   without appliances. Restore the return UDR and repeat the original pair.

Disabling static-route propagation is a separate **not-assessed** configuration,
not a qualified withdrawal outcome. Routing intent, hosting-VNet overlap,
Internet egress and Firewall policy/session behavior are outside this experiment.
Evidence: [native gallery experiment](../src/gallery-aznet-evidence.test.ts) and
[scope contract](indirect-spoke-firewall.md).

![Mixed virtual hub and indirect Firewall spoke](images/11-indirect-return.png)

## 9. Current Workspace and Modeling Workflows

Standalone ExpressRoute traces distinguish the gateway's route-learning role
from packet forwarding: ordinary Azure egress goes directly to the MSEE, while
an original Private Endpoint return address retains gateway traversal. Missing
source-address evidence leaves gateway participation unassessed. Inbound
gateway forwarding and Virtual WAN's logical hub view are unchanged; FastPath
is a separate feature. See the [directional routing contract](routing-reference.md#expressroute-direction-and-gateway-participation).

**VNet detail** connects visible original NVA and ARS icons with long dashed,
**BGP**-labeled control-plane links. A configured link remains red when its
modeled peer is unavailable, including whole-VM failure; it disappears when
either endpoint is hidden. These are not packet paths or live adjacencies.
Use **BGP neighbors** for the exact peer evidence and peers in other VNets.

To configure active/standby advertisements, right-click the NVA and choose
**Configure Appliance**, then expand **Advertised route attributes**. Set the
**AS-path suffix** for each advertised prefix: with ASN `65080`, leave the
primary suffix empty and enter `65080 65080` on the standby, then **Save peer
route attributes**. The engine adds the NVA ASN first, yielding `[65080]`
versus `[65080, 65080, 65080]`. With other ranking inputs equal, the shorter
path wins. These source attributes apply to the original NVA's advertisements,
not to one specific ARS peer; inspect ARS routes to confirm the result.

Equal-ranked Route Server NVA advertisements remain unresolved candidates, not
qualified ECMP. Effective subnet routes and traces retain that uncertainty.
Forward and reply traces are independent deterministic representatives: even
when both traverse the same NVA, they do not certify real return-path symmetry.
Connectivity and resilience assessments keep such paths unassessed. An explicit
preferred AS path or selected UDR can resolve the modeled route choice; Azure
flow hashing, convergence and live session continuity remain outside this evidence.

The [bilingual documentation site](https://aznet-simulator.com/docs/) also ships
with Electron. These stable sections contain the same user-facing workflows:

| Subject | Guide |
| --- | --- |
| Save, Save As, tab ownership and unavailable profile recovery | [Save and recovery](https://aznet-simulator.com/docs/#save-recovery) |
| Private library, GUID-preserving batch backups and revocable web links | [Cloud backup and sharing](https://aznet-simulator.com/docs/#cloud-backup-sharing) |
| Draft-preserving optional VWAN sections and mixed inspector commits | [Configuration](https://aznet-simulator.com/docs/#optional-editors) |
| Gateway transit, dual ExpressRoute, isolated overlap and VPN NAT | [Hybrid routing](https://aznet-simulator.com/docs/#routing-configuration) |
| WAN ownership, backbone scope and directional inter-WAN assumptions | [VWAN fabrics](#vwan-fabrics) |
| Explicit remote-access clients, installed routes and independent replies | [P2S remote access](#p2s-remote-access) |
| Regional/global direct mesh membership without transitive connectivity | [Connected VNet groups](#connected-vnet-groups) |
| Receiving gateway settings, defaults and unknown capture evidence | [ExpressRoute route learning](#er-route-learning) |
| Tuple-preserving NVA steering through an internal LB frontend | [Bounded HA ports](#ha-ports-steering) |
| Routes, BGP neighbors, scoped checks, warning attention and flow exports | [Inspection and checks](https://aznet-simulator.com/docs/#diagnostics-and-trace) |
| NSGs, NAT, Standard LB, approved Private Link and private proxies | [Packet/application scope](https://aznet-simulator.com/docs/#packet-application-scope) |
| Resource-selected private DNS, Blob identities and VM autoregistration | [Private DNS](#resource-selected-dns) |
| Isolated practice, current curriculum, evidence and curriculum credit | [Learning](https://aznet-simulator.com/docs/#learning) |

**Save is not recovery:** first Save asks for a destination; repeated Save uses
the last confirmed one, and Save As changes it only after success. Open save
status to distinguish local profile recovery, a confirmed file and matching
cloud content. Unconfirmed downloads and edits made during an earlier upload
are not confirmed saves. If recovery is unavailable or owned by another window,
use **Save a file** or configured **Save to cloud** and save each changed tab
before closing. Apply configuration drafts first; close supports Save/Discard/Cancel.

**Cloud is explicit:** personal-account cloud saves need configured support.
Topology edits do not automatically upload. Library backups retain original
cloud-save GUIDs and native resource IDs. Import previews skip identical content,
keep conflicts by default and require individual reviewed overwrite choices.
Batch import is not transactional. Backups exclude sharing permissions, learning
history and local file capabilities, but do not redact secrets embedded in JSON.
Web shared links expose the latest saved version for 30 days, not unsaved edits
or a pinned snapshot; owner revocation cannot recall downloaded copies. Electron
shares local JSON, not cloud links. See [cloud account details](./cloud-accounts.md).

### Resource-selected DNS

Open **Tools > DNS**. In **DNS
configuration**, add a private zone, exact A/CNAME records and explicit VNet
links. Declare the client VNet's DNS setting; legacy settings are not silently
assumed to be Azure-provided. Select a modeled target and choose **Resolve
selected resource**; no FQDN is typed for lookup.

Canvas DNS links use a dedicated rose color for DNS visibility relationships,
not packet paths. Completed links are dashed; unknown links are dotted and
explicitly labeled. State does not rely on color alone.

Bind a Blob storage account name to an original private endpoint to derive its
service FQDN; optionally select its private DNS zone group. Bind a VM host label
to an original workload and enable **VM autoregistration** on its VNet link.
On-prem server/site/zone declarations also create selectable targets, but
forwarding and DNS-server transport remain unassessed. Apply retains one normal
save/Undo edit; unfinished drafts require explicit discard. Answers are not
packet or application availability checks. See [supported states and bounds](private-dns.md).

**Configuration is preserved when hidden:** optional VWAN sections retain mounted
inputs and drafts, summarize configured values and do not hide surrounding
warnings. Isolated overlapping VNets do not imply connectivity; direct overlapping
peerings are rejected and shared-transit ambiguity can remain unassessed. A local
gateway conflicts with remote gateway transit even when disabled. Azure-local
ExpressRoute weight does not select the reverse site path.

**Classic cross-hub transit requires routes:** peering two hub VNets does not
give their firewalls routes to each other's spokes. With gateway transit and
shared-circuit ExpressRoute routes propagated to the firewall subnets, remote
spoke traffic follows the ER gateways through the MSEE unless a winning UDR
selects the remote firewall. A broad regional UDR still loses to a more-specific
BGP route. Configure both directions independently, including GatewaySubnet
inspection routes where needed. This is separate from Virtual WAN inter-hub
routing. See [Azure's multi-region firewall guidance](https://learn.microsoft.com/azure/firewall/firewall-multi-hub-spoke#multi-region-hub-and-spoke-architecture).

**UDR next-hop errors:** diagnostics flag enabled, associated appliance UDRs
whose next-hop IP matches no modeled appliance or load-balancer frontend.
Selecting such a route drops traffic; an active route is not proof of next-hop
reachability. A more-specific BGP route can bypass a bad default UDR and the
firewall entirely. Inspect the source subnet's winning route for each direction,
not only the firewall subnet's table. Animation shows independently evaluated
forward and return paths, including the traversed portion of a blocked path.

**Packet/application models are bounded:** original NIC/subnet policies and return
paths are separate from effective routes. Native v2 composed private SNAT supports
up to four declared NVA interfaces, with later rules matching translated tuples
and inverse mappings only after independently reaching each translator. Approved
Private Link Service connections bind a consumer endpoint to one provider NAT
configuration and a Standard internal NIC-backed LB, not general VNet transit.
Private Application Gateway TCP and Standard/Premium Firewall explicit or
intercepted application proxies model separate client/upstream connections using
original declarations. HTTP Host and non-inspected HTTPS SNI have different
destination semantics. These contracts do not promise UI editors for every field.
Packet and Application Paths show before/after addresses at every modeled
stage, including unchanged stages; translated ranges do not overwrite original
input fields. In **Flow > Add traffic details**, **Assess connection-owned VPN
NAT** uses the same Run with an explicit original connection, crossing direction
and initiator-visible tuple. Original site/subnet/workload identity remains
separate from aliases; dynamic ranges are not observed allocations and native
VPN route hops are not packet tuples. See [VPN overlap NAT](VPN-OVERLAP-NAT.md)
for supported crossings and negative controls.
Basic v2 HTTP(S) additionally supports an explicitly selected public/private AppGW
frontend, one original private backend and independently routed responses.
Optional ordered URL-path rules select additional original private pools, each
with its own protocol/port/declared health. In the HTTP configuration, keep the
existing backend as default and order specific paths before terminal `*` patterns.
First listed case-insensitive match wins, not longest-prefix or outer rule priority;
no match selects default and unknown/unhealthy health never falls through.
Use absolute ASCII path components only (no query/fragment); admitted encoded,
non-ASCII or normalization-dependent paths stay unassessed. No rewrites/redirects.
See the [bounded ordered-path contract](l7-dns-design.md#ordered-url-path-increment-157).
Provisioned traditional/enhanced deployment capability and unknown WAF policy are
separate gates. At most one original Firewall stage on one chosen leg is qualified:
network-rule forwarding with declared private SNAT ranges, application-rule
interception with a third connection, or public Firewall DNAT to the selected
private frontend. X-Forwarded-For remains metadata, never an NSG source identity.
See [the exact HTTP/Firewall contract](l7-dns-design.md#basic-https-and-firewall-composition-157-610).
Generic HTTP delivery, Front Door, live DNS, TLS inspection, arbitrary extra-router
composition, capacity and application availability remain unavailable/unassessed.
Use the [current application contract](../src/application-capabilities.ts) and
installed MCP discovery rather than inferring guarantees from service names.

<a id="vwan-fabrics"></a>

### Author VWAN fabrics

**Prerequisite:** use native VWAN or Full Hybrid virtual hubs. The unified
workspace preserves these distinct providers; native v1 samples open their
compatible editor. The simulator supports at most two WAN scopes, not an Azure quota.

1. Use **Add VWAN** on the canvas to create a Standard WAN. Creating the first
   hub also creates its WAN; additional hubs join the only WAN or ask for an owner.
2. Select a WAN to rename it or add hubs. Native VWAN uses **Allow branch-to-branch
   traffic**; Full Hybrid uses **WAN branch-to-branch route propagation** and
   **Add hub to this WAN**. To move a hub, edit **Virtual WAN scope** in native
   VWAN, review previous/new peers and confirm the membership change before saving.
   In Full Hybrid, use **Virtual WAN membership**, review peers and choose **Move hub**.
3. Inspect routes and trace both directions after a move. Automatic backbone
   transit stays within each WAN. Capsules and dashed membership links show
   ownership, not packet hops. Move all member hubs before deleting a WAN.
4. For an existing explicit native-VWAN inter-WAN VPN declaration (for example
   from reviewed two-capture composition), edit either endpoint hub's
   **S2S tunnel enabled**, **VPN model provenance** and **A to B / B to A IPv4
   export prefixes**. These allowlists export selected Default-table routes;
   empty means no export. Declare both directions, including remote return prefixes.

This is a simulator edit, not an Azure resource move or negotiated gateway
session. Unknown provenance stays unassessed; Full Hybrid does not author or infer
this inter-WAN VPN automatically. Full Hybrid supports explicit authoring from a
hub's **Create inter-WAN VPN** context action. Native JSON and Undo/Redo retain fabric edits. Native VWAN
multi-WAN and Full Hybrid inter-WAN Bicep export are blocked rather than
flattening ownership. See [the full contract](./azure-files.md#authoring-vwan-fabrics).

<a id="vnet-address-space-endpoints"></a>

### Trace a VNet without subnet inventory

In Full Hybrid, a VNet with declared IPv4 prefixes and an empty `subnets` array
offers one routing endpoint per address-space prefix. Right-click the original
VNet, choose **Open path explorer**, then select the source and destination
prefixes in **Routing**. Review forward and return separately. Known subnet
inventory keeps its existing subnet endpoints; no aggregate endpoint replaces it.

The result reaches declared address space, not a fabricated subnet, NIC or
workload. The bounded slice supports local address space, attached virtual hubs
(including explicit inter-WAN and P2S routing) and ordinary whole-VNet peering.
Subnet-scoped peering, connected-group, classic-gateway, appliance and Internet
handoffs from an address-space cursor remain explicitly not assessed. Hub
Routing Intent can still traverse its original Firewall. No packet/application
endpoint or new address-space route-table query is inferred. Unknown evidence
cannot certify delivery or isolation.

Native-v2 headless flows use `{kind:"vnet",vnetId:"original ID"}` with explicit
source/destination addresses. Require `capabilities.vnetAddressSpaceEndpoints`;
older builds cannot assess this endpoint. Native JSON keeps its original VNet
and empty subnet inventory. This is not a legacy converter or saved-design
migration.

<a id="p2s-remote-access"></a>

### Configure bounded P2S remote access

**Prerequisite:** an explicit virtual hub. Full Hybrid native v2 and legacy
native VWAN both support declared P2S remote access. No classic VNet P2S gateway
or automatic provider conversion is implied.

1. In Full Hybrid, choose **Configure virtual hub**, expand **P2S remote access**
   and choose **Add P2S gateway**. In legacy VWAN, use **Configure P2S gateway**.
   Review gateway provenance, connection configurations and non-overlapping IPv4
   **Client address pools**. Choose **Save P2S gateway** in Full Hybrid, or save the
   legacy hub.
2. In Full Hybrid, complete **Add representative P2S client** below the saved
   gateway, then **Save P2S client**. Legacy VWAN uses **Add P2S client** in the hub
   menu. Select one configuration, one exact pool address and
   **Declared connected client**. Addresses are explicit, not automatically assigned.
3. Set **Client route evidence**: **predicted** derives non-default routes from
   the hub's Default domain as an assumption; **configured** declares installed
   routes; **observed** also requires a capture timestamp; **unknown** cannot
   certify forwarding. The client editor shows the resulting prefixes.
4. Trace client-to-destination and destination-to-client independently. Across
   an explicit inter-WAN VPN, destination exports and reply exports for the P2S
   pool are both required. A delivered forward trace alone is insufficient.

Native JSON retains clients and evidence modes. The legacy VWAN opt-in collector
`-IncludeP2s` reads allowlisted gateway/configuration/pool facts, not authentication,
sessions, representative clients or installed client routes. Full Hybrid WAN
capture import retains P2S configurations and pools without inventing clients. Bicep export is
blocked. Full Hybrid landscape diagnostics include representative clients;
legacy landscape diagnostics still enumerate spokes/sites. Native-v2 headless
endpoints use `{kind:"p2sClient",clientId:"original ID"}`; v1 uses `id`.
Older native-v2 readers may retain these fields without modeling them, so require
advertised P2S capability. Split-tunnel IPv4
only: no profile download, authentication, automatic geographic hub selection,
client-to-client, forced tunneling, OS metrics, live sessions or packet-delivery
certification. See [P2S boundaries](./azure-files.md#bounded-p2s-remote-access).

<a id="connected-vnet-groups"></a>

### Author applied connected VNet groups

**Prerequisite:** Classic/Full Hybrid native v2 VNets. This models already-applied
whole-VNet IPv4 connectivity, not AVNM discovery rules or deployment.

1. Right-click blank canvas and choose **Add connected group here**. Set
   **Connected group name**, **Connectivity scope** and **Member VNets**. A VNet's
   **Connected group memberships** section also edits membership.
2. Use **Regional** only with known matching member regions; select **Global**
   for cross-region direct connectivity. A VNet may join at most two groups.
3. Select the group to highlight all declared members, including ineligible
   ones. Inspect original subnet effective routes and actual direct links, then
   trace both directions; the group/membership graphics are not forwarding hops.
4. Remove one membership and rerun the same flow. Shared membership gives direct
   connectivity, not transit between different groups. Deleting a group preserves
   VNets, explicit peerings and hub attachments.

Native saves and Undo/Redo retain membership; no AVNM capture/deployment is
provided, and unsupported Bicep/native-VWAN conversion is rejected. Identical
overlapping address spaces withdraw affected mesh routes even with disjoint
subnets. Missing region, partial overlap, same-pair peering priority, Private
Endpoint and appliance/gateway transit cases remain unassessed. Load the
[connected-group example](../public/docs/samples/azure-net/connected-vnet-groups.json)
for the application/services versus services/analytics non-transitivity boundary.
See [the exact contract](./azure-files.md#applied-connected-vnet-groups).

<a id="er-route-learning"></a>

### Configure ExpressRoute receiving controls

**Prerequisite:** eligible Azure-origin routes on an existing private-peering
circuit. These settings belong to each receiving gateway, not the circuit/link,
and are route-learning controls, not packet ACLs.

1. Select the standalone VNet's configuration and locate its ExpressRoute
   gateway's **ExpressRoute route learning** section. Set **Allow traffic from
   remote virtual networks** (`allowRemoteVnetTraffic`) and **Allow traffic from
   remote Virtual WAN network** (`allowVirtualWanTraffic`) independently.
2. In a Full Hybrid virtual hub's configuration, set **Allow traffic from non
   Virtual WAN networks** (`allowNonVirtualWanTraffic`). Native VWAN retains
   this setting but has no standalone VNet gateway source class; it does not
   filter hub-to-hub or customer routes there.
3. Disabling the receiver's remote-VWAN control shows a known route-map upgrade
   filtering caveat. For qualified reproductions only, expand the source hub's
   **Advanced simulation evidence** and set **Source hub route-map upgrade status**.
   This is not an Azure setting or an editable BGP community: `legacy` is an explicit
   not-upgraded assumption, `upgraded` carries a filtering-bypass caveat, and
   `unknown` cannot certify filtering.
4. Disable one receiver, inspect the imported Azure prefixes and trace both
   directions; restore it and repeat. Customer routes and reverse receiver
   settings are separate. Same-circuit directly attached VWAN/standalone VNet
   exchange in Full Hybrid does not require Global Reach.

New gateways/hubs disable relevant controls; omitted legacy JSON keeps enabled
behavior. Captures retain booleans or visibly unknown evidence, not guessed
defaults. Native saves preserve the controls; standalone gateway Bicep emits
both properties but rejects unknown capture settings. VWAN starters reject
declared controls they cannot deploy. Enabling a receiver does not authorize
transitive routing or change HRP. See [the field and evidence contract](./azure-files.md#expressroute-azure-origin-route-learning).

<a id="ha-ports-steering"></a>

### Configure bounded internal HA-ports steering

**Prerequisite:** native v2, one internal Standard LB/frontend/pool and original
single-NIC/single-IP `nva-vm` backends. Multiple NVAs alone do not configure HA.

One separate public outbound-only Standard LB may share exactly those original
NIC/IP tuples: one known public frontend/pool, a Standard static public IP and
explicit TCP/UDP outbound rules, without probes or inbound rules. This supplies
each NVA's own directly routed Internet SNAT independently of private probe
health, not workload-transit Internet HA or session resilience.

The VNet detail diagram places each LB once beside its backend NICs. Solid lines
connect internal frontends to their declared subnet and public frontends to the
right-hand **Public Internet** boundary; dashed lines connect declared NIC backends.
The public LB is aligned with its backend group, not assigned to a subnet. The
Internet bar is not a subnet, a global routing link or evidence of Internet access.
Missing addresses stay unknown. Right-click (or Shift+F10) the LB for **Standard
Load Balancers** or **Load Balancer relationships** in a focused configuration dialog.

NICs use network-interface icons. A declared single-NIC NVA is connected beneath
its NIC rather than shown as a second sibling VM. Devices backed by multiple NICs
have one shared original, including when those NICs occupy the same subnet;
NIC references reveal that original without copying it. NIC NSG and NVA actions
remain separate. These are inventory relationships, not forwarding paths.

1. Open the owning **VNet detail > Configuration and workload inventory > Standard Load Balancers**, choose **Select
   original LB**, then expand **Ordinary LB rules** and name the rule. Enable **Internal HA ports
   with Floating IP** and **Declare tuple-preserving NVA forwarding (unverified)**,
   bind the original frontend/pool/probe and choose **Save LB rule**.
2. Review **Independent LB health probes** and original backend identities.
   Declare health explicitly; unknown eligibility is not healthy. Probe NSGs
   and client-data NSGs are evaluated separately.
3. Associate a source-subnet UDR with next-hop type `VirtualAppliance` and the
   internal frontend's private IP. Configure the selected NVA's onward route and
   forwarding and an independent return path through the same required backend.
4. Open **Checks > Flow explorer**; old packet/path shortcuts open the same
   workspace. Choose the original source and destination once. **Run** first
   evaluates routing without requiring ports; the displayed query addresses are
   lookup context, not an observed packet tuple. To check a supported packet
   flow, enable **Add traffic details**, complete the protocol and both ports,
   then choose **Run**. **Exact curriculum probe** supplies the HA exercise
   tuple but still requires an explicit run. A preset is not proof for every
   port or client. The result uses one numbered **Path**, projected on the main
   canvas; expand hop or all-evidence details to inspect directional tuples,
   provenance, ranges, unknown boundaries, selected backend, probe evidence
   and symmetry. Existing proxy client/backend connections stay separate, with
   forward and conditional-response lanes; they are not one inferred end-to-end
   packet session. **Highlight original backend** locates the actual workload.
   Editing inputs or topology invalidates evidence and its canvas projection
   until the next explicit **Run**. Existing export is **Route-only export**,
   not a packet export.
5. To declare an NVA backend healthy or unhealthy, right-click its representation
   in **VNet detail** and choose **Declare LB backend health**. If it belongs to
   multiple load balancers with probes, select the intended LB. This opens its
   existing **Independent LB health probes** controls; declarations are per probe,
   not a global NVA failure or a live health observation.
   The NVA shows a crossed, red warning and dimmed icon when all its declared LB
   probes are unhealthy. Mixed probe declarations use an amber warning instead.
   Restoring health removes the warning; unknown health is not treated as failure.
   For a whole-instance outage, choose **Simulate VM failure of …** instead.
   This retains the NVA VM and all configuration, but makes every attached NIC
   unavailable, excludes its load-balancer backends independently of declared
   probe health, and withdraws its ARS/Virtual WAN BGP advertisements.
   **Restore VM …** removes only that VM's fault; manual probe failures and other
   failed VMs remain unchanged. This works without a load balancer or probe.
   The saved topology carries `simulatedVmFailure: true` on the original NVA
   appliance. Failure and restoration recalculate steady-state routing; they do
   not model detection timers, convergence or existing-session continuity.

VNet detail is diagram-first: subnet configuration, workload/NIC edits and
application contracts open in separate dialogs through resource context menus.
**Configuration and workload inventory** in its header retains the complete
authoring entry point. Context actions open the same document-scoped **Flow
explorer**. Escape closes the focused popup first and returns focus to its
invoker without closing the diagram.
Subnet **Trace from here** / **Trace to here** opens Flow with routing query
context and no packet ports or workload inventory. Workload/NIC actions retain
original identities; multiple IP configurations require a choice, and
inventory configuration offers exact from/to actions beside each IP
configuration. Group routing retains direction, shown/total coverage and
individual-pair drill-down. Optional **Add traffic details** refines the shared
endpoint draft to a supported packet check; it does not switch workspaces or
fill an assumed tuple. On-premises sites accept an explicit IPv4 address within
the selected original site's prefixes for site-to-site or site-to-VM/subnet
TCP/UDP probes. No Load Balancer or Application Gateway is required. Native
routing and declared Azure filtering are evaluated; on-premises filtering,
listeners and application delivery remain unassessed. VPN NAT still requires
the explicit connection-owned refinement described above.
An ordinary VNet subnet can instead use an explicitly
labeled **Hypothetical subnet host**, without creating VM/NIC inventory. Its
editable IPv4 suggestion starts at the subnet network address plus four and
skips declared allocations; this is not a live availability check. Reserved,
out-of-subnet, occupied, infrastructure and delegated addresses/subnets are
rejected. Select **Run** to evaluate the complete request. Unknown NIC policy,
translation, guest state, service membership and application delivery remain
unassessed; Internet/service mappings and VWAN-only subnets are not supported
for assumed hosts. A hypothetical host never satisfies an exact real-inventory
curriculum probe. Hypothetical hosts are offered only for subnets without
declared workload/NIC membership. Workloads with unknown addresses still make a
subnet populated and require an explicit original workload IP configuration;
no VM is selected automatically. The selectors include every eligible endpoint
independently, without a shared search or a 100-choice cutoff. Routing query
addresses are not presented as observed packet tuples. One numbered **Path**
shows the result and its canvas projection; expandable hop and all-evidence
sections retain provenance and make unknown values explicit. Input or topology
edits invalidate evidence until **Run** is selected again. Use the outer close,
**Back to topology**, or Escape to dismiss the investigation.
Desktop investigations
can resize or expand beside the canvas; narrow screens provide **Back to topology**.
   The route next hop stays the VIP and the packet tuple is preserved, not DNATed.
   The diagram separates forward/reply hop chains, tuple changes, NSG outcomes
   and conditional/unknown boundaries. Detailed evidence remains available.
   Closing/reopening retains selections; topology or tuple edits invalidate the
   prior result. This is modeled assessment, not live capture or delivery proof.

Native JSON retains the rule and guest assumption; importing/capturing an HA rule
alone does not establish that assumption or deployment support. No proprietary
hashing, live probes, failover timing, state replication or session continuity
is simulated. Direct VIP destinations, nonfloating/public HA ports, multi-NIC,
chained steering and extra backend NAT remain unsupported/unassessed.
See [the bounded contract](../PLATFORM.md#bounded-internal-ha-ports-nva-forwarding-245).

## 10. Local MCP Setup

Follow the [bilingual MCP setup section](https://aznet-simulator.com/docs/#mcp-server)
(also bundled offline) for Node 22+, portable `mcp-v<version>` releases, source
builds, stdio client configuration and updates. Read `get_capabilities` and
`get_schema` for installed operations/native examples, validate admission first,
then evaluate explicit supported assertions and read bounded evidence.
The server does not deploy Azure or edit the app canvas. Your AI client can send
inputs/results to its provider; local MCP does not make hosted Copilot offline.
The [platform MCP contract](../PLATFORM.md#local-mcp--copilot-skill) is a secondary
technical reference, not a replacement for user setup instructions.
