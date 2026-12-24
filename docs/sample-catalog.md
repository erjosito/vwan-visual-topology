# Curated topology collection

The gallery is an open-ended routing reference, not an assessed course or a
production deployment recommendation. Use **Learn & practice** for protected,
assessed exercises. Related objective labels identify conceptual overlap; the
button opens the course at the learner's current position, preserving course
prerequisites and awards. Opening a sample never completes an exercise.

## Choosing a starting point

For step-by-step classic peering, GatewaySubnet return inspection and mixed
VWAN indirect-spoke experiments, see the [English](README.md#worked-experiments)
or [Japanese](README.ja.md#worked-experiments) guide. The same instructions,
sample downloads and localized screenshots ship in the
[web/offline guide](../public/docs/index.html#worked-experiments).

The gallery opens with **All collections**, so every concept track, including
**Routing traps and diagnostics**, is discoverable without first knowing which
collection contains it. Select **Reference topologies** for focused reference
architectures, or **Validation scenarios** for small control/fault cases and dense
diagnostic stress cases. The concept-track selector offers only tracks present
in the selected collection. Card roles and qualification labels remain unchanged:
visibility in the default view does not turn a fault lab into a reference design.
Validation does not mean that every configuration in a fixture is healthy.
Difficulty describes the knowledge needed to investigate the sample, not a
qualification earned by loading it.

The **Application Gateway** collection compares four designs: basic HTTPS
proxying, parallel Firewall egress, AppGW behind a Premium TLS-inspecting
application-rule Firewall, and AppGW in front of Firewall with symmetric backend UDRs.
See the [sample downloads](../samples/README.md#application-gateway).

Right-click Application Gateway and choose **Test HTTP(S) flow**. Use
**HTTP(S) request**, service `appgw`, external client `198.51.100.10`,
frontend IP address `public`,
HTTPS host `app.example.test`, port `443`, path `/` and source port `49152`.
Click **Test application flow**. The client-to-listener and gateway-to-backend
connections are evaluated separately. Azure Firewall DNAT controls appear only
when the topology declares Firewall DNAT public IPs, not for AppGW proxying.
Each example has an owned web VM at `192.168.1.4`, AppGW instance
`192.168.200.7` and private frontend `192.168.200.4`. Firewall examples attach
a canonical Firewall Policy to `192.168.100.4`. Gallery guides identify a
single NSG or return-UDR edit and its expected failure.

For **AppGW behind Firewall**, instead select workload
`client-vm` / `client-nic` / `client-ip` (`192.168.10.4`), service `appgw`,
frontend `private`, HTTPS `app.example.test:443`, path `/`, source port `49152`.
This bounded adaptation uses the original private frontend, not public DNAT.
The public frontend remains declared for traditional AppGW management.
Client-to-Firewall, Firewall-to-AppGW and AppGW-to-workload are three separate
connections. The canonical Premium policy enables TLS inspection and the exact
HTTPS application rule sets `terminateTls: true`; neither certificate imports
nor trust metadata are required. TLS is declared, not executed.

The Firewall-to-AppGW connection has 59 independent reply witnesses for usable
Firewall subnet addresses `192.168.100.4` through `192.168.100.62`. Dropping only
`192.168.100.32/27` on the AppGW subnet leaves the representative peer reachable
but makes the aggregate reply not assessed. AppGW appends the representative
Firewall peer to X-Forwarded-For with source-subnet uncertainty, not the original
client or a recovered header chain. The backend source is `192.168.200.7`.
Changing `application-collection` from allow to deny blocks the configured
application flow; restoring allow restores its modeled configuration.

These are declared data-plane examples, not TLS or security-inspection tests.
WAF is disabled; actual health, handshakes, trust, IDPS and application
availability remain unassessed. Real deployments must establish trust for the
certificate chain presented by an inspecting Firewall, including on AppGW
when it is the TLS client. Neither CA import nor AppGW trusted-root import is
required by the simulator. The outbound default route is a route-selection
witness, not proof of permitted outbound traffic or delivery.

Collection membership is not qualification. Every card separately identifies a
**reference candidate**, **healthy control**, **intentional fault lab** or
**specialist fixture**, and shows whether its advertised experiment is
model-qualified. Unqualified guides explain the remaining evidence gap rather
than treating a related documentation link as architectural validation.

Within each collection, concept tracks put the investigation before the
historical filename:

| Track | Intended task |
| --- | --- |
| Route selection foundations | Compare prefix length, route source, endpoint overrides and UDR next hops |
| Inspection and return paths | Verify inspection in both directions and repair gateway return routing |
| Hybrid BGP and branch transit | Compare preferences, propagation gates and NVA-provided transit |
| Multi-region and coexistence | Follow explicitly configured regional and cross-architecture transit |
| Routing traps and diagnostics | Investigate deliberate, sometimes interacting faults |

Use the track and complexity filters together with search. Search accepts stable
IDs, short aliases, localized titles, purpose and concept text. For an introductory
Virtual WAN comparison, use **Virtual WAN indirect spoke through Azure Firewall**. For direct
VNet connectivity, begin with **Can two peered VNets communicate directly?**
and its **Why does one address fail across healthy peering?** validation
companion. **Why does BGP bypass a broader inspection route?** and
**What does each configured UDR next hop do?** isolate route-selection
foundations. The original UC7 and UC8 remain separately addressable; neither
dense fixture is silently redirected to a different design.

Four bounded experiments are also cross-listed under **Routing traps and
diagnostics**, using their existing IDs and guides: `minimal-bgp-lpm` for
summary-route inspection bypass, `uc2-gateway-subnet-missing-udr-asymmetry`
for the missing return UDR (with UC1 as a healthy comparison),
`uc4-private-endpoint-udr-override` for hosting-subnet route policies, and
`minimal-peering-route-override` for a single-address blackhole with a healthy
neighbor. UC4's guide isolates one endpoint-policy edit and a cross-spoke control;
it does not require another copy of the broader topology. Original collections,
primary tracks, roles and qualifications remain intact. All-track browsing shows
each design once in its primary track; selecting diagnostics includes its
cross-listed designs without counting them twice.

### Per-item visibility flags

Set `enabled: false` on an individual `SampleGalleryEntry` in
`src/sample-catalog.ts` or its imported gallery module to hide it. Omitted
`enabled` means true; the four diagnostics above explicitly start enabled.
These are author-controlled build-time metadata flags, independent for every
item, not a user settings dashboard or simulation switches.

Disabled items are excluded from gallery cards, search, collection and track
choices, displayed totals and the compact sample selector. Empty collections
and tracks disappear. A disabled current sample keeps a hidden selector option
so its identity is retained without offering it as a new browsing choice.
Stable IDs, aliases, direct `?sample=` links, JSON imports, saved workspaces and
native simulation remain supported and unchanged. Do not remove topology files
or aliases when disabling a card. Optional gallery metadata remains lazy.

Each card provides purpose, prerequisites, key concepts, supported inspection
tools, limits and a suggested experiment. Study guides are expandable to avoid
making architecture selection depend on reading every implementation detail.
English and Japanese are supported.

## Inventory and disposition

The current catalog contains native v2 Full Hybrid samples only. The five
standalone VWAN samples are historical fixtures, not selectable or importable
designs. The source of gallery ordering
and metadata is `src/sample-catalog.ts`. UC1 and UC2 now inspect their actual
branch prefix, `10.250.0.0/16`; these gallery corrections are distinct from the
unchanged historical Azure captures.

Each native card declares its current qualification and bounded experiment.
Historical VWAN fixture qualification does not make a retired provider runnable.

Embedded native topologies live in `src/azure-net/samples.ts`, separate from
model and validation primitives. Normal empty or restored-workspace startup
does not load that local bundle. An explicit `?sample=` URL loads it before the
editor mounts; later sample selection loads it on demand. Embedded samples keep
precedence over their downloadable JSON mirrors, including existing aliases.
No remote service is required for these bundled samples in the desktop app.

Roles and dispositions were reviewed on **2026-12-02**, including the connected
VNet groups entry added after #509's 21-entry baseline audit. **Pending** means
not yet qualified, even where individual engine tests already exist.

| Stable ID | Workspace | Collection / track | Level | Role / experiment qualification | Disposition and overlap decision |
| --- | --- | --- | --- | --- | --- |
| `multi-hub-vwan-baseline` | Full Hybrid | Reference / multi-region | Intermediate | Specialist / pending | Two hubs and three spokes; compare inter-hub and same-hub paths after disabling one attachment. Simulator interface evaluation is pending. |
| `minimal-vnet-peering` | Full Hybrid | Reference / foundations | Foundational | Reference / model-qualified | Two VNets and one whole-VNet peering; healthy direct-routing baseline |
| `minimal-peering-route-override` | Full Hybrid | Validation / foundations | Foundational | Intentional fault lab / model-qualified | Same two-VNet principle with only one destination-specific blackhole UDR |
| `minimal-bgp-lpm` | Full Hybrid | Reference / foundations | Foundational | Reference / model-qualified | One VNet isolates prefix length from route-source priority; smaller companion to UC7 |
| `minimal-udr-next-hops` | Full Hybrid | Reference / foundations | Foundational | Reference / model-qualified | One VNet demonstrates four configured next-hop types without UC8's gateway-transit trap |
| `appgw-only` | Full Hybrid | Application Gateway / inspection | Intermediate | Reference / model-qualified | Separate public client and HTTPS backend connections; no Firewall |
| `appgw-firewall-parallel` | Full Hybrid | Application Gateway / inspection | Intermediate | Reference / model-qualified | Inbound HTTPS bypasses Firewall; workload default UDR selects Firewall |
| `appgw-behind-firewall` | Full Hybrid | Application Gateway / inspection | Intermediate | Reference / model-qualified | Premium HTTPS application rule and original private frontend with three independent connections; actual inspection remains unassessed |
| `appgw-before-firewall` | Full Hybrid | Application Gateway / inspection | Intermediate | Reference / model-qualified | Explicit network policy and symmetric backend UDRs preserve the AppGW source |
| `firewall-return-asymmetry-risk` | Full Hybrid | Validation / diagnostics | Intermediate | Intentional fault lab / model-qualified | A selected broad spoke UDR exposes possible Firewall return asymmetry; narrow only to common services |
| `gateway-subnet-hub-udr-risk` | Full Hybrid | Validation / diagnostics | Intermediate | Intentional fault lab / model-qualified | Diagnose a hub-wide GatewaySubnet UDR in ER/VPN coexistence without predicting an internal BGP failure |
| `azure-vnet-indirect-firewall` | Full Hybrid | Reference / inspection | Intermediate | Reference / model-qualified | Qualify only the documented indirect-spoke experiment and its separate controls |
| `subnet-peering` | Full Hybrid | Validation / foundations | Intermediate | Specialist / pending | Review feature restrictions; not a whole-VNet peering baseline |
| `connected-vnet-groups` | Full Hybrid | Reference / multi-region | Intermediate | Reference / model-qualified | Withdraw one membership; preserve the overlapping-group non-transitivity boundary |
| `hub-spoke-firewall-udr` | Full Hybrid | Reference / inspection | Intermediate | Reference / model-qualified | One spoke/branch guided path; not interchangeable with UC2 |
| `ars-sdwan-nva-coexistence` | Full Hybrid | Reference / hybrid BGP | Intermediate | Reference / model-qualified | One route-exchange question with exact receiving RIBs |
| `dual-hub-vnra-global-peering` | Full Hybrid | Reference / multi-region | Advanced | Reference / model-qualified | Bounded chained-transit experiment, not a complete vendor architecture |
| `hybrid-vwan-and-hub-spoke` | Full Hybrid | Reference / multi-region | Advanced | Specialist / pending | Preserve discovery, but do not promote location abstractions as a qualified circuit architecture |
| `enterprise-vnet-all-features-showcase` | Full Hybrid | Validation / diagnostics | Advanced | Specialist / pending | Bounded bypass/blackhole/endpoint manifest; no complete architecture or fault audit |
| `uc1-hub-spoke-nva-ars-baseline` | Full Hybrid | Validation / inspection | Intermediate | Healthy control / model-qualified | Qualify only the branch inspection experiment below |
| `uc2-gateway-subnet-missing-udr-asymmetry` | Full Hybrid | Validation / inspection | Foundational | Intentional fault lab / model-qualified | Qualify only the single missing-return-route experiment below |
| `uc3-bgp-propagation-and-peering-gates` | Full Hybrid | Validation / hybrid BGP | Foundational | Intentional fault lab / model-qualified | Stage propagation and forwarding gates separately |
| `uc4-private-endpoint-udr-override` | Full Hybrid | Validation / foundations | Intermediate | Reference / model-qualified | Endpoint-policy toggle, distinct from DNS/service authorization |
| `uc5-ars-branch-to-branch-and-bgp-selection` | Full Hybrid | Validation / hybrid BGP | Intermediate | Intentional fault lab / model-qualified | Exact-table exchange only, with owned controls; advertised downstream prefix is unowned |
| `uc6-ars-default-route-self-blackhole` | Full Hybrid | Validation / diagnostics | Intermediate | Intentional fault lab / model-qualified | Advertised propagation-disable repair, not an alternative Internet UDR |
| `uc7-bgp-lpm-bypasses-summary-udr` | Full Hybrid | Validation / foundations | Foundational | Intentional fault lab / model-qualified | Retain dense regression fixture separately from minimal LPM reference |
| `uc8-udr-next-hop-types-and-vng-transit-trap` | Full Hybrid | Validation / foundations | Foundational | Specialist / pending | Split introductory lookups from the invalid gateway-transit trap |
| `uc9-expressroute-hairpin-two-vnets` | Full Hybrid | Validation / multi-region | Advanced | Specialist / pending | Exact ExpressRoute circuit/topology mapping remains unresolved |

No topology is deleted or consolidated: overlapping fixtures test different
control-plane or forwarding conditions, while the larger references provide
context those fixtures intentionally omit. Consolidation is at the discovery
layer: one shared catalog replaces duplicated workspace gallery metadata, and
stress cases no longer compete with clean reference starting points.

## Small routing-risk investigations

These two independently authored cases are inspired by
[Don't let your Azure Routes bite you](https://blog.cloudtrooper.net/2020/11/28/dont-let-your-azure-routes-bite-you/).
Both appear under **Routing traps and diagnostics**, with English and Japanese
study guides, source links, exact edits and explicit model boundaries.

In `firewall-return-asymmetry-risk`, inspect the warning naming **Application
inspection routes / Inspect hub**, its source subnet and the Firewall subnet.
The diagnostic checks native winning routes across the possible return-address
domain, not one guessed instance IP or CIDR overlap alone. More-specific direct
exceptions remove only the covered risk; partial exceptions do not establish
safety. Change `risk-inspect-hub` from `10.90.0.0/16` to `10.90.2.0/24`.
The warning disappears while owned `10.91.1.4` and common-services `10.90.2.4`
still traverse `risk-fw` independently in both directions. The declared public
DNAT rule provides context, not proof of a failing connection. This is possible
managed-instance asymmetry, not selection of a particular instance or a
prediction that every connection fails.

In `gateway-subnet-hub-udr-risk`, the hub has supported ER and route-based VPN
gateway prerequisites, a separate `GatewaySubnet`, Firewall, common services,
one spoke and one VPN branch. The deliberately broad `coexist-inspect-hub` UDR
includes `GatewaySubnet` and triggers the existing coexistence error. Narrow it
from `10.92.0.0/16` to `10.92.2.0/24`, retaining the separate
`10.93.0.0/16` workload-return UDR. The overlap error clears; the informational
coexistence limitations remain. In the repaired state, branch `172.20.1.4`
communicates with workload `10.93.1.4` and services `10.92.2.4` through
`coexist-fw` in both directions.

The faulty coexistence configuration is retained for diagnosis, not assigned a
fabricated BGP-down state, withdrawal sequence or deterministic workload outage.
Managed Firewall sessions and internal gateway BGP sessions remain outside the
model. Undoing either repair restores its original configuration finding.
No live Azure lab is needed to qualify these bounded diagnostic experiments.

## Minimal route-selection references

These independently authored examples use public Azure routing mechanisms,
not copied book figures or a complete Azure architecture diagram. Their guides
link the exact [peering connectivity section](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-peering-overview#connectivity),
[UDR section](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes)
and [route-selection section](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing),
as relevant, with the source review date and adaptations.

| Stable ID | Components and their roles | Exact experiment and controls |
| --- | --- | --- |
| `minimal-vnet-peering` | Two VNets, one workload subnet each, one whole-VNet peering. No gateway, NVA or route table. | Owned `10.40.1.4` and `10.41.1.4` select System / VNetPeering `/16` routes in `sub-a` / `sub-b` and deliver in both directions without appliances. Disable `peer-a-b`: both peering routes disappear and both directions hit the reserved-address blackhole. Owned local `10.40.1.5` remains reachable. Re-enable to restore. |
| `minimal-peering-route-override` | The same two workloads and peering plus one `/32` UDR, the sole fault. | `sub-a` selects `10.41.1.4/32` / User / None; only forward drops. Disable `block-b` in `rt-a` to select `10.41.0.0/16` / System / VNetPeering. Independent return and neighbor `10.41.1.5` deliver in both states without appliances. |
| `minimal-bgp-lpm` | One VNet with workload, separate NVA forwarding subnet and GatewaySubnet; one VPN gateway/site supplies the competing BGP route. No Route Server, peering or private endpoint. | Healthy baseline selects matching `10.250.0.0/16` / User / VirtualAppliance `10.50.2.4` from `sub-work`. Disable only `matching-inspection` in `rt-work`: `/16` gateway BGP beats the remaining `/8` UDR, so outbound `10.50.1.4` to owned branch `10.250.0.100` bypasses `nva-lpm`. Independent return still traverses it via GatewaySubnet's `/24` UDR. Re-enable to restore bidirectional inspection. NVA onward gateway/local routes and local control `10.50.1.5` remain intact. |
| `minimal-udr-next-hops` | One VNet with two workloads and a separate NVA subnet; two UDR tables provide a healthy bidirectionally inspected pair. No gateway or BGP. | `sub-a` selects User routes: `10.60.3.0/24` / VirtualAppliance `10.60.2.4`, `10.60.1.0/24` / VnetLocal, `198.18.0.0/15` / None and `8.8.8.8/32` / Internet. Change only `to-b` in `rt-a` to None: forward from `10.60.1.4` to owned `10.60.3.4` drops without appliance traversal; independent return still delivers through `nva-hops`. Local owned `10.60.1.5` and the external lookups are unaffected. Restore VirtualAppliance `10.60.2.4`. |

The LPM and next-hop references start with healthy bidirectional inspection;
their intermediate fault states are deliberate and clearly described. Independent
return evidence is never inferred from forward success. Internet and benchmark
prefix lookups in the next-hop reference are **not** owned application endpoints,
proof of NAT, or a claim that packets can exit to the internet. No
VirtualNetworkGateway UDR is advertised there. The native tests in
`src/gallery-foundations.test.ts` check the actual configured types, route
winners, endpoint ownership, directional traces, controls and reversals.

## Virtual WAN qualification contracts

The five experiments in `src/gallery-vwan-evidence.test.ts` use the actual
Virtual WAN engine. Their guides record specific official mechanism sections,
adaptations and the review date; they do not claim architecture-wide equivalence.

| Stable ID | Owned pair and exact observation | Isolated edit and controls |
| --- | --- | --- |

The specialist F1 demonstrates **transport**, not inspection, asymmetry.
Removing the prepend restores an ECMP option, not guaranteed symmetry. Other
stress pairs, diagnostic completeness and vendor forwarding remain unassessed.
The permit-only "Summarize-NYC" rule is not summarization evidence, and synthetic
ASN prepends are not production guidance.

## Existing Azure-network qualification contracts

The ten additional experiments in `src/gallery-aznet-evidence.test.ts` preserve
the actual loaded fixture, including embedded-sample precedence. The guides give
official mechanism sections, exact adaptations, route witnesses and isolated
edits. Qualification of a route exchange or a deliberately failing path must
not be read as a healthy bidirectional architecture.

| Stable ID | Exact observation and isolated change | Independent direction and control boundary |
| --- | --- | --- |
| `azure-vnet-indirect-firewall` | Direct `10.1.1.4` to indirect `10.2.1.4` traverses `fw`; the direct subnet selects `10.2.0.0/16` via VNG and the firewall subnet retains its peering onward route. Disable `return` in `return-routes`: indirect return changes from `/8` User / VirtualAppliance `10.0.0.4` to System / None. | Forward still delivers through `fw`; return blackholes. Local `10.1.1.4` / `.5` stays direct. Separately disabling static propagation yields **not-assessed in both directions**, not a qualified withdrawal result. |
| `connected-vnet-groups` | Applications `10.80.1.4` and Services `10.81.1.4` select reciprocal `/16` System / ConnectedGroup routes. Remove only `apps` from `regional-mesh`: both select `/8` System / None. | Both directions blackhole; Services / Analytics `10.82.1.4` stays connected and Applications / Analytics stays blocked. Applied connectivity is not AVNM deployment evidence. |
| `hub-spoke-firewall-udr` | Data `10.2.1.4` to Zurich `172.16.50.4` selects `/12` User / VirtualAppliance `10.0.1.4`. Enable only `udr-gw-to-data` in `rt-gw-subnet`: gateway return `/16` changes from System / VNetPeering to User / VirtualAppliance. | Both directions now traverse `app-hub-azfw`; Application `10.1.1.4` / Zurich stays inspected throughout. This does not qualify transport symmetry or private endpoints. |
| `ars-sdwan-nva-coexistence` | Dublin `172.20.1.4` to SD-WAN `192.168.100.4`; disable only `ars-hub-neu.branchToBranchTraffic`: preferred `/24` through `app-sdwan-nva` disappears from `vng-ars-er` RIB and forward changes from delivered to no-route. | Reverse is **no-route in both states**, not healthy coexistence. ARS RIB and SAP's `/24` NVA route persist; owned local SAP pair stays delivered without appliances. `app-sec-nva` is not traversed. |
| `dual-hub-vnra-global-peering` | WEU `10.11.1.4` to NEU `10.21.1.4` follows `/14` UDRs via `10.10.2.4`, then `10.20.2.4`, then destination `/16` peering. Disable only `udr-vnra-r1-to-r2` in `rt-r1-vnra`: the intermediate winner becomes `/8` System / None. | Forward stops after `app-vnra-r1`; reverse still delivers through `app-vnra-r2`, then `app-vnra-r1`. NEU-C `10.22.1.4` remains access-blocked. This qualifies chained UDRs, **not managed cross-region VNRA equivalence**. |
| `uc3-bgp-propagation-and-peering-gates` | Stage A enables only propagation in `rt-spoke2`: Spoke2 `10.102.1.4` to branch `10.250.0.100` changes from `/8` System / None to `/16` VNG. Restore before Stage B, which enables only receiving-Spoke1 `allowForwardedTraffic` on `peer-hub-spoke1`. | A restores outbound without inspection; return stays inspected and the cross-spoke forwarding gate remains blocked. B restores NVA transit to Spoke1 `10.101.1.4`, but does not fix the branch blackhole. Local Spoke1 control stays direct. |
| `uc4-private-endpoint-udr-override` | Workload `10.101.1.4` to owned endpoint `10.101.2.4`; set only hosting `sub-spoke1-pe` policy to Disabled: `/32` User / VirtualAppliance `10.100.2.4` becomes System / InterfaceEndpoint `pe-spoke1-blob`. | Forward bypasses the NVA; independently modeled subnet return stays VnetLocal. Cross-spoke control stays inspected. Subnet return is not actual service reply, DNS, authorization or session evidence; `/32` is not a universal UDR requirement. |
| `uc5-ars-branch-to-branch-and-bgp-selection` | **Exact-table experiment:** enable only `ars-hub.branchToBranchTraffic` and `vng-hub-vpn` RIB learns preferred `192.168.100.0/24` through `app-hub-nva`; disable to withdraw it. ARS and Spoke1 subnet retain the NVA route. | That `/24` has **no owned downstream endpoint**; no downstream delivery is claimed. Owned `10.101.1.4` / `10.250.0.100` remains forward-direct, return-inspected; cross-spoke control stays inspected. This is not transport-preference qualification. |
| `uc6-ars-default-route-self-blackhole` | `sub-hub-nva` selects its own `10.100.2.4` for `0.0.0.0/0` via RouteServer. Disable only propagation in `rt-hub-nva`: System / Internet replaces the self-route and the source's external lookup stops looping. | Internet-boundary delivery is a routing-model result, **not owned destination or reverse-path evidence**. Owned Spoke1 / Spoke2 remains inspected both ways. The injected default is deliberately synthesized, not universal ARS behavior. |
| `uc7-bgp-lpm-bypasses-summary-udr` | Spoke1 `10.101.1.4` to branch `10.250.0.100` initially selects `/16` VNG over `/8` UDR. Add only matching `/16` `inspect-branch` via `10.100.2.4` in `rt-spoke1`: User wins but forwarding reaches the NVA's `/8` System / None. | Forward now fails for missing onward routing; return still delivers through the NVA. Spoke2 / branch remains unchanged. This is **not a complete inspection repair**; use the minimal LPM reference for a healthy baseline and restoration. |

### Specialist exclusions and bounded manifests

Five existing Azure-network fixtures remain visibly **not yet qualified**.
Their native witnesses are useful regression evidence, not permission to promote
the full architecture. Source/abstraction gaps remain recorded here and in their
guides; historical tracking is #509/#531, with larger service-chain and
coexistence additions gated by #223.

| Stable ID | Bounded native manifest | Unqualified scope |
| --- | --- | --- |
| `subnet-peering` | Participating `10.80.1.4` / `10.81.1.4` delivers without appliances. Excluded `10.80.2.4` still sees a `/24` peering route but forward is access-blocked and reverse blackholes. | The specific [subnet-peering checks and limitations](https://learn.microsoft.com/en-us/azure/virtual-network/how-to-configure-subnet-peering#subnet-peering-checks-and-limitations) are a source anchor, not complete feature equivalence. IPv6, delegated-subnet advertisements and deployment restrictions remain unqualified. |
| `hybrid-vwan-and-hub-spoke` | Owned `10.61.1.4` / `10.50.1.4` traverses `erloc-fra` and both firewalls in opposite orders. Disable `erlink-leghub-fra`: each direction drops after its local firewall. | [ExpressRoute connectivity guidance](https://learn.microsoft.com/en-us/azure/expressroute/virtual-network-connectivity-guidance) does not make a shared modeled location proof of circuits, private peering, gateway enablement, isolation or Global Reach. |
| `enterprise-vnet-all-features-showcase` | `10.12.1.4` / `10.250.0.100` selects RouteServer `/16` over firewall `/8`, traversing `app-weu-sdwan` and bypassing `app-weu-azfw` both ways. `10.99.0.0/16` is User / None; PE `10.12.2.25` uses InterfaceEndpoint; local traffic bypasses appliances. | UDR selection and endpoint-policy mechanism anchors do not establish a single-source architecture match, cross-region chains, circuit equivalence, other diagnostics or exhaustive fault coverage. |
| `uc8-udr-next-hop-types-and-vng-transit-trap` | Lookups show `/24` User / None for `10.101.128.10`, `/0` User / Internet for `8.8.8.8`, and `/16` User / VNG for owned `10.102.1.4`; the latter forward fails while independent return through the NVA delivers. VA is the fourth configured type in `rt-spoke2`; no VnetLocal UDR exists. | The [UDR definitions](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes) do not validate this mixed ARS/VNG deployment. Keep invalid gateway transit separate from introductory lookups. |
| `uc9-expressroute-hairpin-two-vnets` | Owned `10.101.1.4` / `10.201.1.4` selects reciprocal `/16` VNG routes via `ergw-hub-a` / `ergw-hub-b`, traversing `er-loc-stockholm` without appliances. Disable `erlink-hub-b`: both become `/8` System / None and blackhole. | The modeled location does not establish circuit/private-peering ownership, gateway enablement, isolation or actual MSEE paths. ExpressRoute connectivity guidance is context, not a validated topology mapping. |

## Corrected inspection baseline and fault companion

In UC1, trace Spoke1 `10.101.1.4` to Branch-Site-1 `10.250.0.100` and
independently trace the return. Both directions must traverse `nva-hub-router`
(`10.100.2.4`). Spoke2 `10.102.1.4` is an additional healthy witness.

UC2 differs only by disabling `to-spoke1-via-nva` in `rt-aznet-gw-subnet`
(apart from its descriptive name/subtitle). Outbound Spoke1 traffic is still
inspected, but the return bypasses the NVA. Enable that existing route to
restore inspection in both directions. Spoke2 remains inspected throughout.
Symmetry alone is not evidence of inspection: two bypassing paths can also
be symmetric.

### Source mapping and bounded qualification

The UC1/UC2 branch experiment was reviewed on **2026-12-02** against these
specific public sections:

| Source | Relationship to this experiment |
| --- | --- |
| [Azure traffic routing: User-defined routes](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes) | Subnet route-table association, explicit appliance next-hop IP, separate appliance subnet and IP-forwarding obligations |
| [Azure traffic routing: How Azure selects routes](https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing) | Longest-prefix selection and equal-prefix user-route precedence over system and BGP routes |

These are **mechanism references**, not a claim that the fixture reproduces a
documented deployment architecture. The two-spoke VPN/NVA layout, addresses,
control/fault pairing and explanations are independently authored. The existing
Route Server, private endpoint and gateway proxy subnet are unrelated context,
explicitly outside this experiment, rather than claimed additional coverage.
No book figure was compared.

The contract uses site-owned `10.250.0.100`, workload-owned `10.101.1.4`
and unaffected workload `10.102.1.4`. All lookups below use those addresses,
not the NVA-advertised `192.168.100.0/24`.

| Exact route context / destination | Healthy return UDR enabled | Fault: only that return UDR disabled |
| --- | --- | --- |
| `sub-spoke1-work` / branch | `10.250.0.0/16`, User, VirtualAppliance `10.100.2.4` | Unchanged |
| `sub-hub-gw` (GatewaySubnet) / Spoke1 | `10.101.0.0/16`, User, VirtualAppliance `10.100.2.4` | `10.101.0.0/16`, System, VNetPeering |
| `sub-spoke2-work` / branch | `10.250.0.0/16`, User, VirtualAppliance `10.100.2.4` | Unchanged |
| `sub-hub-gw` / Spoke2 | `10.102.0.0/16`, User, VirtualAppliance `10.100.2.4` | Unchanged |
| `sub-hub-nva` / branch | `10.250.0.0/16`, VirtualNetworkGateway, VirtualNetworkGateway resource `vng-hub-vpn` (no next-hop IP is emitted) | Unchanged |
| `sub-hub-nva` / either spoke | Respective `10.101.0.0/16` or `10.102.0.0/16`, System, VNetPeering | Unchanged |

UC1 advertises disabling **only** `to-spoke1-via-nva`, then re-enabling it to
restore the baseline. UC2 advertises enabling the same route. Both edits use
`rt-aznet-gw-subnet` (`rt-gw-subnet`), route ID `udr-gw-to-spoke1`. Both
directions must deliver independently in every phase. With the return UDR
enabled, each direction must traverse exactly `app-hub-nva`. With it disabled,
outbound still traverses that appliance, while return must traverse **no**
appliance: the negative witness is an inspection bypass, not a reachability
failure. Spoke2 retains inspection in both directions in every phase. Tests
execute both advertised changes and reversals against the downloadable fixtures,
assert route winners and ownership, and preserve the stronger engine regressions.

The corrected gallery fixtures are covered by this revision's native-engine
route and path tests, not a new live Azure deployment or an MCP evaluation
handle. Qualification covers this experiment only: routing reachability and
appliance traversal do not establish firewall rules, NAT, sessions,
application availability, HA or elapsed convergence.

The archived November captures remain
immutable and continue to match their imported configurations. Comparisons
against the corrected UC1/UC2 gallery explicitly assert only the expected
change: their spoke workload tables now select the branch inspection UDR
instead of the gateway route. The remaining learner-facing references and fault
labs now have their own bounded native-engine experiments and source records.
Specialist exclusions remain explicit; they are not silently promoted to clean
reference architectures. The four minimal additions satisfy the same evidence
standard rather than a weaker admission-only check.

## Compatibility and safety

Use `/?mode=full&sample=<native-stable-id>`, for example
`/?mode=full&sample=hub-spoke-firewall-udr`. The standalone VWAN catalog and
separate hub-and-spoke entry point are retired. No coexistence filter remains.
Old mode values and legacy v1 JSON are rejected, not converted.

Additional native convenience aliases resolve to the same canonical IDs:
`hub-spoke-firewall`, `ars-sdwan`, `dual-hub-vnra`, `hybrid-coexistence`,
`enterprise-showcase`, and `uc1` through `uc9`. These are additions, not
replacements for the stable IDs.

Workspace replacement still requires confirmation and offers JSON export.
Cancellation, failed loads and closing an in-flight load preserve the existing
workspace. The shared modal retains keyboard focus handling, narrow layouts and
light/dark themes. Optional gallery code remains lazy in Full Hybrid.

## Capability and curriculum boundaries

Related objective mappings coordinate this collection with #210:

| Objective | Related reference / validation material |
| --- | --- |
| Route overrides peering | UC6, UC8 |
| Only one workload is down | UC4, UC7 |
| The branch cannot reply | Firewall hub-and-spoke, UC1, UC2 |
| The secured WAN path | Secured virtual hub, dual-hub Virtual WAN |
| Two faults, one hybrid network | Full Hybrid coexistence and the two stress cases |

These are conceptual links, not claims that a sample satisfies a lesson's
assessment predicates. No course checks, progress, awards or scenarios change.
Track-aware learning UI in #217 / #218 is independent of the gallery filters.

Prioritize missing designs only against implemented, testable capabilities:

| Priority | Candidate | Gate |
| --- | --- | --- |
| Available | Minimal direct-peering, route-override, BGP LPM and next-hop references | Exact native-engine experiments and source notes; open-ended, not assessed practice |
| Later candidate | Custom Virtual WAN table association, propagation and isolation reference | #225 supplies related assessed scenarios; a separate open-ended reference remains optional and requires its own exact route/forwarding contract |
| Gated | Larger NVA/service-chain and coexistence references | Coordinate #223; qualified mechanisms in existing guides do not qualify a larger architecture |
| Later | DNS-linked private endpoint reference | Relevant #212 provider slice and #213 service access evidence |
| Later | DNS/HTTP multi-stage investigation | #157–#159 service providers and #214 learning evidence |
| Deferred | Hybrid DNS, advanced proxy composition, multicloud | Respective #212, #215 and #216 scope; never advertise as currently runnable |

The reviewed diagnostics/learning roadmap informs these gates. Public metadata
and this organization are independently authored. Private reference material is
not part of the catalog, repository assets, tests or PR artifacts.
