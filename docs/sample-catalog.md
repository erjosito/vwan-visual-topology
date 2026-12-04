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

The default **Reference topologies** collection contains focused reference
architectures. **Validation scenarios** is a separate, explicitly selected
collection containing small control/fault cases and two dense diagnostic stress
cases. Validation does not mean that every configuration in a fixture is healthy.
Difficulty describes the knowledge needed to investigate the sample, not a
qualification earned by loading it.

Collection membership is not qualification. Every card separately identifies a
**reference candidate**, **healthy control**, **intentional fault lab** or
**specialist fixture**, and shows whether its advertised experiment is
model-qualified. Unqualified guides explain the remaining evidence gap rather
than treating a related documentation link as architectural validation.

Within either collection, concept tracks put the investigation before the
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
Virtual WAN comparison, start with **Hub Routing Preferences**. For direct
VNet connectivity, begin with **Can two peered VNets communicate directly?**
and its **Why does one address fail across healthy peering?** validation
companion. **Why does BGP bypass a broader inspection route?** and
**What does each configured UDR next hop do?** isolate route-selection
foundations. The original UC7 and UC8 remain separately addressable; neither
dense fixture is silently redirected to a different design.

Each card provides purpose, prerequisites, key concepts, supported inspection
tools, limits and a suggested experiment. Study guides are expandable to avoid
making architecture selection depend on reading every implementation detail.
English and Japanese are supported.

## Inventory and disposition

The current catalog contains 26 samples: 5 Virtual WAN and 21 Azure-network
entries. All existing sample IDs are retained. The source of gallery ordering
and metadata is `src/sample-catalog.ts`. UC1 and UC2 now inspect their actual
branch prefix, `10.250.0.0/16`; these gallery corrections are distinct from the
unchanged historical Azure captures.

There are **21 bounded model-qualified experiments** and **5 explicitly
unqualified specialist fixtures**. The qualified specialist VWAN stress
experiment covers only its F1 transport question, not the whole stress design.

Roles and dispositions were reviewed on **2026-12-02**, including the connected
VNet groups entry added after #509's 21-entry baseline audit. **Pending** means
not yet qualified, even where individual engine tests already exist.

| Stable ID | Workspace | Collection / track | Level | Role / experiment qualification | Disposition and overlap decision |
| --- | --- | --- | --- | --- | --- |
| `minimal-vnet-peering` | Hub-and-Spoke / Full | Reference / foundations | Foundational | Reference / model-qualified | Two VNets and one whole-VNet peering; healthy direct-routing baseline |
| `minimal-peering-route-override` | Hub-and-Spoke / Full | Validation / foundations | Foundational | Intentional fault lab / model-qualified | Same two-VNet principle with only one destination-specific blackhole UDR |
| `minimal-bgp-lpm` | Hub-and-Spoke / Full | Reference / foundations | Foundational | Reference / model-qualified | One VNet isolates prefix length from route-source priority; smaller companion to UC7 |
| `minimal-udr-next-hops` | Hub-and-Spoke / Full | Reference / foundations | Foundational | Reference / model-qualified | One VNet demonstrates four configured next-hop types without UC8's gateway-transit trap |
| `hub-routing-preferences` | VWAN | Reference / hybrid BGP | Foundational | Reference / model-qualified | Focused ExpressRoute-to-VPN preference change |
| `secured-hub-routing-intent` | VWAN | Reference / inspection | Intermediate | Reference / model-qualified | Disable only private intent; retain Internet inspection as control |
| `spoke-bgp-nva-transit` | VWAN | Reference / hybrid BGP | Advanced | Reference / model-qualified | Withdraw the downstream NVA connection, not native hosting-VNet reachability |
| `default-example` | VWAN | Reference / multi-region | Intermediate | Reference / model-qualified | Apply the named New York inbound prefix filter |
| `three-hub-all-features-asymmetric` | VWAN | Validation / diagnostics | Advanced | Specialist / bounded model-qualified | F1 transport asymmetry only; not a clean template or complete fault audit |
| `azure-vnet-indirect-firewall` | Full only | Reference / inspection | Intermediate | Reference / model-qualified | Qualify only the documented indirect-spoke experiment and its separate controls |
| `subnet-peering` | Hub-and-Spoke / Full | Validation / foundations | Intermediate | Specialist / pending | Review feature restrictions; not a whole-VNet peering baseline |
| `connected-vnet-groups` | Hub-and-Spoke / Full | Reference / multi-region | Intermediate | Reference / model-qualified | Withdraw one membership; preserve the overlapping-group non-transitivity boundary |
| `hub-spoke-firewall-udr` | Hub-and-Spoke / Full | Reference / inspection | Intermediate | Reference / model-qualified | One spoke/branch guided path; not interchangeable with UC2 |
| `ars-sdwan-nva-coexistence` | Hub-and-Spoke / Full | Reference / hybrid BGP | Intermediate | Reference / model-qualified | One route-exchange question with exact receiving RIBs |
| `dual-hub-vnra-global-peering` | Hub-and-Spoke / Full | Reference / multi-region | Advanced | Reference / model-qualified | Bounded chained-transit experiment, not a complete vendor architecture |
| `hybrid-vwan-and-hub-spoke` | Full only | Reference / multi-region | Advanced | Specialist / pending | Preserve discovery, but do not promote location abstractions as a qualified circuit architecture |
| `enterprise-vnet-all-features-showcase` | Hub-and-Spoke / Full | Validation / diagnostics | Advanced | Specialist / pending | Bounded bypass/blackhole/endpoint manifest; no complete architecture or fault audit |
| `uc1-hub-spoke-nva-ars-baseline` | Hub-and-Spoke / Full | Validation / inspection | Intermediate | Healthy control / model-qualified | Qualify only the branch inspection experiment below |
| `uc2-gateway-subnet-missing-udr-asymmetry` | Hub-and-Spoke / Full | Validation / inspection | Foundational | Intentional fault lab / model-qualified | Qualify only the single missing-return-route experiment below |
| `uc3-bgp-propagation-and-peering-gates` | Hub-and-Spoke / Full | Validation / hybrid BGP | Foundational | Intentional fault lab / model-qualified | Stage propagation and forwarding gates separately |
| `uc4-private-endpoint-udr-override` | Hub-and-Spoke / Full | Validation / foundations | Intermediate | Reference / model-qualified | Endpoint-policy toggle, distinct from DNS/service authorization |
| `uc5-ars-branch-to-branch-and-bgp-selection` | Hub-and-Spoke / Full | Validation / hybrid BGP | Intermediate | Intentional fault lab / model-qualified | Exact-table exchange only, with owned controls; advertised downstream prefix is unowned |
| `uc6-ars-default-route-self-blackhole` | Hub-and-Spoke / Full | Validation / diagnostics | Intermediate | Intentional fault lab / model-qualified | Advertised propagation-disable repair, not an alternative Internet UDR |
| `uc7-bgp-lpm-bypasses-summary-udr` | Hub-and-Spoke / Full | Validation / foundations | Foundational | Intentional fault lab / model-qualified | Retain dense regression fixture separately from minimal LPM reference |
| `uc8-udr-next-hop-types-and-vng-transit-trap` | Hub-and-Spoke / Full | Validation / foundations | Foundational | Specialist / pending | Split introductory lookups from the invalid gateway-transit trap |
| `uc9-expressroute-hairpin-two-vnets` | Hub-and-Spoke / Full | Validation / multi-region | Advanced | Specialist / pending | Exact ExpressRoute circuit/topology mapping remains unresolved |

No topology is deleted or consolidated: overlapping fixtures test different
control-plane or forwarding conditions, while the larger references provide
context those fixtures intentionally omit. Consolidation is at the discovery
layer: one shared catalog replaces duplicated workspace gallery metadata, and
stress cases no longer compete with clean reference starting points.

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
| `hub-routing-preferences` | WEU `10.10.1.4` and Dublin `10.50.1.4`; `hub-weu/defaultRouteTable` and BGP select `10.50.0.0/16` via ExpressRoute `er-hub-weu`. | Change WEU preference to ASPath: VPN `conn-vpn-dublin-weu` wins. Both directions deliver without inspection; independent return retains three ECMP choices. NEU stays VPN; `192.0.2.4` remains unreachable. |
| `secured-hub-routing-intent` | Customer Portal `10.10.1.4` and Ashburn `172.16.10.4`; `hub-eus-sec/defaultRouteTable` selects policy/Firewall summaries in both directions. | Disable only private intent: direct VPN `/24` and VNet `/16` replace the firewall summaries and both directions bypass inspection. Internet `8.8.8.8` retains firewall inspection; same-spoke traffic stays direct. |
| `spoke-bgp-nva-transit` | Production `10.1.1.4` and downstream AI `10.99.1.4`; `hub-cus/defaultRouteTable` selects `10.99.0.0/16` via SpokeNVA `conn-nva-cus`. | Disable that connection: the route disappears and both downstream directions fail. Hosting VNet `10.10.1.4` remains directly reachable both ways; the unowned negative remains unreachable. |
| `default-example` | Europe `10.1.1.4` and New York `10.30.1.4`; both hubs learn `10.30.0.0/16` via VPN `vpn-us`. | Assign the prepared New York prefix filter inbound on `vpn-us`: Equals `10.30.0.0/16`, Drop, Terminate. The route disappears from both BGP/default tables; forward fails while independent return survives. London stays reachable both ways. |
| `three-hub-all-features-asymmetric` | F1: EMEA ERP `10.10.1.4` and Amsterdam `10.110.1.4`; WEU firewall onward route remains ExpressRoute `er-hub-weu`. | Clear the synthetic `[64496,64496]` prepend in `rm-weu-er-out-prepend`: return changes from VPN-only to VPN plus equal-cost ER. Both directions retain WEU inspection, Tokyo is unchanged and the APAC negative remains unreachable. |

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

The legacy `mode=hub-spoke` URL currently opens the Full Hybrid editor; the
internal Hub-and-Spoke-only view continues to exclude the coexistence design.
Canonical `?sample=<stable-id>` URLs remain supported in the corresponding
workspace. For unambiguous links, include `mode=vwan`, `mode=hub-spoke` or
`mode=full`, for example `/?mode=vwan&sample=hub-routing-preferences`.
The built-in `default-example` remains available without creating a JSON file.
Downloaded JSON filenames and JSON schemas do not change.

Additional convenience aliases resolve to the same canonical IDs: `hrp`,
`routing-intent`, `bgp-nva-spoke`, `default`, `three-hub-showcase`,
`hub-spoke-firewall`, `ars-sdwan`, `dual-hub-vnra`, `hybrid-coexistence`,
`enterprise-showcase`, and `uc1` through `uc9`. These are additions, not
replacements for the stable IDs.

Workspace replacement still requires confirmation and offers JSON export.
Cancellation, failed loads and closing an in-flight load preserve the existing
workspace. The shared modal retains keyboard focus handling, narrow layouts and
light/dark themes. Optional gallery code remains lazy in the VWAN workspace.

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
