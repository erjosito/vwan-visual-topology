# Curated topology collection

The gallery is an open-ended routing reference, not an assessed course or a
production deployment recommendation. Use **Learn & practice** for protected,
assessed exercises. Related objective labels identify conceptual overlap; the
button opens the course at the learner's current position, preserving course
prerequisites and awards. Opening a sample never completes an exercise.

## Choosing a starting point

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
Virtual WAN comparison, start with **Hub Routing Preferences**. For a small UDR
lookup comparison with an intentional gateway-transit trap, select
**Validation scenarios**, then **UC8**. The absence of a
minimal, healthy direct-peering reference in the current inventory remains a
content gap; UC8 is not relabeled as that design.

Each card provides purpose, prerequisites, key concepts, supported inspection
tools, limits and a suggested experiment. Study guides are expandable to avoid
making architecture selection depend on reading every implementation detail.
English and Japanese are supported.

## Inventory and disposition

The current catalog contains 22 samples: 5 Virtual WAN and 17 Azure-network
entries. All existing sample IDs are retained. The source of gallery ordering
and metadata is `src/sample-catalog.ts`. UC1 and UC2 now inspect their actual
branch prefix, `10.250.0.0/16`; these gallery corrections are distinct from the
unchanged historical Azure captures.

Roles and dispositions were reviewed on **2026-12-02**, including the connected
VNet groups entry added after #509's 21-entry baseline audit. **Pending** means
not yet qualified, even where individual engine tests already exist.

| Stable ID | Workspace | Collection / track | Level | Role / experiment qualification | Disposition and overlap decision |
| --- | --- | --- | --- | --- | --- |
| `hub-routing-preferences` | VWAN | Reference / hybrid BGP | Foundational | Reference candidate / pending | Keep the focused transport-preference comparison first |
| `secured-hub-routing-intent` | VWAN | Reference / inspection | Intermediate | Reference candidate / pending | Inspect private and Internet routing intent in the single secured East US hub |
| `spoke-bgp-nva-transit` | VWAN | Reference / hybrid BGP | Advanced | Reference candidate / pending | Keep indirect appliance-provided transit distinct from native peering |
| `default-example` | VWAN | Reference / multi-region | Intermediate | Reference candidate / pending | Select one inter-hub question and named route-map edit before promotion |
| `three-hub-all-features-asymmetric` | VWAN | Validation / diagnostics | Advanced | Specialist / pending | Retain diagnostic stress case; bounded fault manifest still needed |
| `azure-vnet-indirect-firewall` | Full only | Reference / inspection | Intermediate | Reference candidate / pending | Qualify indirect-spoke source mapping and isolated edits separately |
| `subnet-peering` | Hub-and-Spoke / Full | Validation / foundations | Intermediate | Specialist / pending | Review feature restrictions; not a whole-VNet peering baseline |
| `connected-vnet-groups` | Hub-and-Spoke / Full | Reference / multi-region | Intermediate | Reference candidate / pending | Qualify a membership edit without implying transitive group membership |
| `hub-spoke-firewall-udr` | Hub-and-Spoke / Full | Reference / inspection | Intermediate | Reference candidate / pending | Scope one spoke/branch guided path; not interchangeable with UC2 |
| `ars-sdwan-nva-coexistence` | Hub-and-Spoke / Full | Reference / hybrid BGP | Intermediate | Reference candidate / pending | Stage one route-exchange question with exact receiving RIBs |
| `dual-hub-vnra-global-peering` | Hub-and-Spoke / Full | Reference / multi-region | Advanced | Reference candidate / pending | Chained transit still needs VNRA-specific mapping and a missing-route experiment |
| `hybrid-vwan-and-hub-spoke` | Full only | Reference / multi-region | Advanced | Specialist / pending | Preserve discovery, but do not promote location abstractions as a qualified circuit architecture |
| `enterprise-vnet-all-features-showcase` | Hub-and-Spoke / Full | Validation / diagnostics | Advanced | Specialist / pending | Retain diagnostic stress case; bounded fault manifest still needed |
| `uc1-hub-spoke-nva-ars-baseline` | Hub-and-Spoke / Full | Validation / inspection | Intermediate | Healthy control / model-qualified | Qualify only the branch inspection experiment below |
| `uc2-gateway-subnet-missing-udr-asymmetry` | Hub-and-Spoke / Full | Validation / inspection | Foundational | Intentional fault lab / model-qualified | Qualify only the single missing-return-route experiment below |
| `uc3-bgp-propagation-and-peering-gates` | Hub-and-Spoke / Full | Validation / hybrid BGP | Foundational | Intentional fault lab / pending | Stage propagation and forwarding gates separately |
| `uc4-private-endpoint-udr-override` | Hub-and-Spoke / Full | Validation / foundations | Intermediate | Reference candidate / pending | Qualify the exact endpoint-policy toggle, distinct from DNS/service authorization |
| `uc5-ars-branch-to-branch-and-bgp-selection` | Hub-and-Spoke / Full | Validation / hybrid BGP | Intermediate | Intentional fault lab / pending | Route exchange tested; owned downstream witness and source mapping still needed |
| `uc6-ars-default-route-self-blackhole` | Hub-and-Spoke / Full | Validation / diagnostics | Intermediate | Intentional fault lab / pending | Qualify the advertised propagation-disable repair, not a different remediation |
| `uc7-bgp-lpm-bypasses-summary-udr` | Hub-and-Spoke / Full | Validation / foundations | Foundational | Intentional fault lab / pending | Keep as basis for a minimal companion with independent return checks |
| `uc8-udr-next-hop-types-and-vng-transit-trap` | Hub-and-Spoke / Full | Validation / foundations | Foundational | Specialist / pending | Split introductory lookups from the invalid gateway-transit trap |
| `uc9-expressroute-hairpin-two-vnets` | Hub-and-Spoke / Full | Validation / multi-region | Advanced | Specialist / pending | Exact ExpressRoute circuit/topology mapping remains unresolved |

No topology is deleted or consolidated: overlapping fixtures test different
control-plane or forwarding conditions, while the larger references provide
context those fixtures intentionally omit. Consolidation is at the discovery
layer: one shared catalog replaces duplicated workspace gallery metadata, and
stress cases no longer compete with clean reference starting points.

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
instead of the gateway route. The other 20 entries still need the source and/or
behavioral work recorded in their guides under #531. Stage 3's minimal peering,
LPM and next-hop references remain tracked separately in #533.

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
| Next content slice | Minimal healthy direct-peering reference with a route-override companion | Existing routing support; coordinate with #210 and assess separately |
| Later | DNS-linked private endpoint reference | Relevant #212 provider slice and #213 service access evidence |
| Later | DNS/HTTP multi-stage investigation | #157–#159 service providers and #214 learning evidence |
| Deferred | Hybrid DNS, advanced proxy composition, multicloud | Respective #212, #215 and #216 scope; never advertise as currently runnable |

The reviewed diagnostics/learning roadmap informs these gates. Public metadata
and this organization are independently authored. Private reference material is
not part of the catalog, repository assets, tests or PR artifacts.
