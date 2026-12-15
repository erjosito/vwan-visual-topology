# Blog corpus: qualification candidates

Screened **2026-12-15**. The live
[public sitemap](https://blog.cloudtrooper.net/sitemap.xml) contains **193 dated
posts** and three other URLs (home, About and Contact). All 193 article bodies
were retrieved successfully. The [full linked ledger](corpus-ledger.md) gives
every post a disposition; [corpus.json](corpus.json) retains source dates,
retrieved-page hashes, evidence locators and machine-readable decisions.

This expands discovery beyond the [original six-post sweep](README.md), **not
the number of executed reproductions**. Four posts had representative fixtures
when screened; the inventory itself qualified no additional topology.

**Subsequent implementation and execution:** [P014's reproduction](subnet-er.md)
first exposed an unassessed subnet/gateway composition in 0.20.3. The
user-requested bounded classical ER implementation in app **0.20.4**, engine
**2026.12.15.1**, now matches its NIC route and logical export matrix. P014
returns to `candidate` with executed evidence, bringing representative fixtures
to five; this is not physical-session or live-traffic qualification. P003 stays
`blocked` pending its own preflight. Original screening revision and source
retrieval hashes remain unchanged.

## What was reviewed

All dated sitemap URLs, titles, article bodies, headings, code-block counts and
uploaded-image references were collected. Networking candidates received
targeted reading of their relevant prose and output blocks; the previously
qualified VRF screenshot and excluded firewall-bypass schematic retain their
earlier visual review. This was not a pixel-by-pixel inspection of every image,
an embedded-video review or an audit of every linked repository.

Coverage is **the current dated sitemap**, not all posts ever published,
deleted/unlisted material, comments, video transcripts or external lab content.
The older personal discovery index was not used as the corpus boundary: it had
184 entries and missed nine newer articles. No private notes or article copies
are included here. Raw HTML hashes identify the retrieved public pages, not an
immutable publisher version; WordPress can change layout without changing prose.
URL dates and sitemap modification dates are separate fields.

Capability review is pinned to source
`658434d4e7505d68a65543380d0024935e3c915b`, app **0.20.3**, engine
**2026.12.13.3**, Full Hybrid native **v2**. A read-only check of main at
`dd8999d` found no changes to the routing engine/model, packet request,
private-DNS or application-capability files used for these decisions.
The connected MCP was not substituted for this checkout.

| Disposition | Posts | Meaning |
| --- | ---: | --- |
| `candidate` | 20 | A named output-backed routing slice fits documented app capabilities. Five have representative fixtures after P014's implementation; the other 15 need native authoring/validation before any match claim. Not 20 complete topology reproductions. |
| `enhancement` | 5 | Output-backed cases worth a bounded gap investigation; proposed scope below, not implementation approval or a delivery estimate. |
| `blocked` | 21 | Useful recorded results, but the complete relevant experiment has substantial or unqualified model/composition requirements. Includes P003, which has not been separately requalified after the P014 enhancement. |
| `no-result` | 17 | No independent recorded result selected from the article: configurations, diagrams, narrative claims and script links do not qualify. |
| `outside` | 129 | Topic/provider outside the app's current experiment scope. This is not a claim that the post lacks output. |
| `self-reference` | 1 | Simulator screenshots cannot independently qualify that simulator. |
| **Total** | **193** | Mutually exclusive discovery dispositions, not pass/fail results. |

`candidate` is a **test backlog**, not a pass. A source may document a much
larger design than the listed experiment. Keep the chosen subsection explicit:
for example P066 qualifies the printed **test VM** route-table experiment, not
AKS; P095 qualifies **declared instance snapshots**, not VMSS automation.
If the intended test requires the whole original service/guest topology, those
limited entries do not satisfy that stronger requirement.

## Capability anchors

The [current capability map](../../docs/capability-documentation-map.md) and
[routing reference](../../docs/routing-reference.md) are the entry points.
These specific implementation boundaries determine the shortlist:

| Key | Current app support and evidence | Important exclusion |
| --- | --- | --- |
| C1 | [Subnet peering](../../docs/subnet-peering.md), [`subnet-peering.test.ts`](../../src/azure-net/subnet-peering.test.ts), [ER qualification](subnet-er.md) | Direct IPv4 routing and classical ER with the original GatewaySubnet selected. Other gateway/ARS/WAN/appliance composition remains unassessed. Seeing a selected remote subnet or BGP route does not authorize an unselected source subnet to forward. |
| C2 | [UDRs](../../docs/udr-route-tables.md), [`engine.test.ts`](../../src/azure-net/engine.test.ts): `disablePeeringRoutePropagation`, PE policies and VNRA archive cases | Covering active UDR is required for peering-route suppression; PE route-policy behavior is not a Storage/SQL backend model. |
| C3 | [Gateway summaries](../../docs/ars-gateway-prefix-qualification.md), `engine.test.ts`: advertised-prefix replacement/retention and aggregate-hole controls | Gateway export is not forwarding ownership, and ARS-to-NVA receipt of gateway summaries remains unassessed. |
| C4 | [ARS/gateway coexistence](../../docs/gateway-coexistence.md), [`nva-bgp.test.ts`](../../src/azure-net/nva-bgp.test.ts), [`engine.ts`](../../src/azure-net/engine.ts) | Declared NVA origination/ARS exchange is not arbitrary guest-router re-export. Source-route provenance is not received wire next-hop evidence. |
| C5 | [Hub tables](../../docs/hub-route-table-contexts.md), [Firewall statics](../../docs/hub-firewall-static-routing.md), [`blog-qualification.test.ts`](../../src/azure-net/blog-qualification.test.ts) | Non-propagated connection statics can leave coverage incomplete; no inferred isolation. |
| C6 | [`engine.test.ts`](../../src/azure-net/engine.test.ts): Global Reach links, site local preference and ER boundaries | Logical ER location/site tables are not separate physical primary/secondary MSEE sessions, counters or numeric Azure-internal LocPrf promises. |
| C7 | [`packet-flow.ts`](../../src/packet-flow.ts), [`packet-security.test.ts`](../../src/packet-security.test.ts) | Packet requests are TCP/UDP only. Route checks or TCP substitutes do not reproduce an observed ICMP result. |
| C8 | [Private DNS](../../docs/private-dns.md), [`application-capabilities.ts`](../../src/application-capabilities.ts) | No generic public recursion, Private Resolver forwarding, Front Door, GWLB or arbitrary Firewall/PE application composition. |

## Candidate experiments using existing capabilities

Priority **1** means highest-value next fixture authoring, **2** broadens route
coverage, **3** requires especially careful abstraction of the recorded table.
IDs identify posts in the full ledger, not issues or execution results.
All rows require original addresses/ownership and independent reverse routing
where a flow is assessed; omitted inputs are not licensed to become defaults.

| Priority / post | Recorded output and proposed comparison | App construction / boundary |
| --- | --- | --- |
| 1 / [P002: Hub and spoke limits are (almost) gone][P002] | **Finally: DisablePeeringRoute** and **Prefix summarization at the ExpressRoute Gateway**: compare NIC peering rows before/after suppression and the `/8` UDR next hop; compare individual spoke advertisements with `10.0.0.0/8` summary. Require a covering active UDR, retain local routes and test an uncovered control. | C1-C3: hub/spokes, NVA, UDR table, `disablePeeringRoutePropagation`, ER and `summarizedGatewayPrefixes`. Use a declared bounded test bed, not a claim of 1,000-spoke scalability, Azure quotas or mtr performance. |
| 1 / [P031: Your routes might be lying][P031] | NIC outputs before/after PE route policies and `/32`, `/24`, `/8` UDRs: assert active/invalid InterfaceEndpoint versus UDR selection and the explicit next hop. The overly broad `/8` must not earn the same override result as the eligible narrower route. | C2: actual endpoint-owning VNet prefixes, PE subnet policies, original route table/NVA. Do not equate route interception with logged Firewall Allow or successful SQL/Blob requests. |
| 1 / [P040: Azure Subnet Peering][P040] | Compare printed whole-VNet and selected-subnet NIC route sets. Explicitly forbid direct forwarding from an unselected source even when the remote selected-prefix route remains visible. | C1: preserve original subnets and reciprocal scope. The command's GatewaySubnet rejection is a separate API/error-fidelity check, not an app traffic result. |
| 1 / [P035: Interregional traffic in hub-and-spoke][P035] | **Spoke-to-spoke / Spoke-to-branch** contain NIC, Linux and gateway route outputs. Compare separately named static/ARS/advertised-prefix alternatives, including which interregional next hop wins. | C1-C4: original regional hubs/spokes, gateways and eligible ARS/NVA exchange. Author non-overlay alternatives first; do not silently substitute UDRs for the IPsec alternative or grade Linux state/timers from Azure tables. |
| 2 / [P012: Virtual Network Routing Appliance][P012] | Recorded NIC table has invalid peering and active UDRs through `10.1.0.4`. Assert spoke-to-spoke UDR selection and independent route back. | C2: native `vnra`, peerings and explicit routes. The separate 22.8-Gbit/s iperf, 125-us qperf and mtr hop-count observations are not app pass criteria. |
| 2 / [P067: Azure Hub And Spoke 2.0][P067] | **Traditional behavior / Disabling Gateway Transit / Avoiding the need for UDRs**: NIC baseline has `10.1.16.0/24`, peering `10.1.0.0/20`, invalid Internet default and UDR default to `10.1.1.4`. Compare later supported summary advertisements separately. | C1-C4: explicit UDR, ARS summaries and gateway-transit changes. External GCP/Megaport output is evidence of advertised prefixes, not a provider/API implementation. NVA received-summary projection stays unknown. |
| 2 / [P091: Multi-region ARS without an overlay][P091] | Opening NVA and spoke NIC tables show `10.2.0.0/16` via local `10.1.1.4` and global peering for `10.2.0.0/20`. Compare the described **non-overlay UDR alternative**, including return routes and the local-NVA loop control. | C1/C2/C4: two original hubs, spokes, NVAs, advertised prefixes and UDRs. Explicit guest routes are inputs, not inferred BIRD behavior. The opening diagram's VXLAN alternative is outside this candidate. |
| 2 / [P094: VNet peering settings][P094] | **AllowVirtualNetworkAccess** prints TCP/80 timeout then success after flag change. Compare directional forwarding and retained route visibility, and the branch-prefix exports after **UseRemoteGateways** changes. | C1/C4/C7: original NSGs, forwarding and gateway flags. TCP packet checks can compare modeled permit/deny only; ping captures, NSG log emission and public egress IP require separate evidence/contracts. |
| 2 / [P095: ARS and NVAs on Scale Sets][P095] | NIC output has eight default-route candidates with `10.1.2.x` next hops. Compare the explicitly enumerated instance snapshots, eligible candidates and withdrawn next hop after a declared removal. | C4: each observed instance remains an original NVA; do not replace the set with one aggregate appliance. This does not simulate auto-discovery scripts, VMSS scaling/repair, timing, load distribution or the measured curl source IP. |
| 2 / [P103: ARS to firewall onprem traffic][P103] | **Initial Situation / Routing Loop in the NVA NIC**: compare ARS/VM/VNG tables for `10.2.0.0/16` via `10.1.2.4`, including route selection that sends an NVA toward itself. | C4: direct VPN/ARS/NVA subsection only, retaining the nondefault VNG ASN from the source. The later **Overlay over Azure VNGs** solution is not claimed reproduced. |
| 2 / [P106: Internet breakout with ARS][P106] | **Advertising a default / Default routing for Azure VMs**: compare default propagation through ARS/VNG and VM/NVA NIC tables; local-more-specific routes must remain preferred where printed. | C4: site, classic VPN gateway, ARS and NVA advertisements. The public curl address and guest iptables MASQUERADE are not assertions supported merely by this route package. |
| 3 / [P080: Tunnels Between Clouds][P080] | Azure NIC tables after the AWS and GCP additions provide exact external prefix observations. Assert those prefixes via the original VPN gateway and retention of local routes. | C4: model each external network at its explicit site/advertisement boundary. AWS/GCP internal route resources, IKE, BGP uptime, encrypted bytes and ping latency are excluded, not synthesized. |
| 3 / [P089: Global Reach under the covers][P089] | **Local Preference 10 is used for remote networks**: ER tables show `1.2.3.4/32` via remote Global Reach, then also a local copy. Compare remote prefix exchange and local-versus-remote selected provenance. | C6: original locations/sites, explicit Global Reach links and advertisements. Preserve the observed numeric value as source metadata; do not invent physical MSEE sessions or claim the app emits their exact LocPrf/Weight fields. |
| 3 / [P093: CLI analysis of ER private peering][P093] | **Looking at the ER Gateways**: learned `169.254.85.40/30` and `.44/30` have `12076-65001`. Compare logical gateway prefix/path evidence at the same observation layer. | C4/C6: site-circuit-gateway structure and supplied peering networks. Physical primary/secondary router IDs, duplicate sessions, uptime/counters and gateway weight are not a logical location-table equality oracle. |
| 3 / [P066: Filtering AKS egress with VWAN][P066] | The actual **testvm** NIC snapshots show learned default via `192.168.0.132`, then invalid learned default under an active User default to that address. Compare that exact subnet route choice. | C2/C5: WAN hub/Firewall, test VM subnet and UDR. Not the AKS cluster, node networking, Kubernetes egress, or ARM's AKS-specific route-table validation errors. |
| Existing / [P022: VWAN static redistribution][P022] | Per-hub default tables gain `10.1.8.0/21` and `10.2.8.0/21`; reuse the existing positive/forbidden assertions and explicitly unknown non-propagated state. | C5; [connection-statics.native.json](connection-statics.native.json). Downstream complete forwarding topology is not established by the table-only fixture. |
| Executed / [P014: subnet peering + ER][P014] | Both printed NIC route sets retain BGP/local/default rows; selected scope replaces remote hub `/24` with `/27`. Megaport exports retain hub `/24` and replace spoke `/24` with selected `/28`. | C1; [native fixture and complete matrix](subnet-er.md). Selected GatewaySubnet + classical ER, independent model-only forwarding and mitigation controls. Not physical-session/IP/uptime fidelity or live traffic. |
| Existing / [P047: VRFs and Virtual WAN][P047] | **Isolating hubs**: visually checked [image-5.png](https://blog.cloudtrooper.net/wp-content/uploads/2022/12/image-5.png) has local VPN/VNet positives. Reuse local-only propagation and deliberate label-leak negative control. | C5; [vrf-local.native.json](vrf-local.native.json). Screenshot positives and prose-derived forbidden checks have different oracle strength. Three-hub services/SDWAN are separate work. |
| Existing / [P061: Use AS-path as HRP][P061] | `172.16.0.0/24` via VPN during ER withdrawal, then restored ER, with printed paths. | C5; [existing test mutations](../../src/azure-net/blog-qualification.test.ts). Separate steady states, not historical sticky failback, measured loss or convergence. |
| Existing / [P062: VWAN HRP][P062] | **VPN vs ExpressRoute** prints `10.225.0.0/24` via ER `12076-65001-16550`, then VPN `65501`. | C5; [hrp.native.json](hrp.native.json). Only the already named one-hub slice is executed; earlier two-circuit/inter-hub sections remain future tests. |

Before calling a new case reproducible, author and validate its exact native v2
topology. Recover missing subnet/ASN/policy/advertisement inputs from the cited
article or a separately pinned public lab source. Record unsupported/unknown
fields rather than silently filling addresses, replacing BGP with statics,
merging NVAs or changing transports. A selected positive row is not a complete
absence oracle; use forbidden assertions only against a complete comparable
table or label them as model-only controls.

## Five bounded enhancement investigations

These are **scope proposals**, not five committed enhancements. Estimated
smallness concerns a deliberately narrow semantic slice, not the entire post.
Require a failing native reproduction before implementing a change.

| Priority / source | Exact gap and source result | Bounded proposal / acceptance boundary |
| --- | --- | --- |
| 1 / [P037: NSG any protocol, specific port][P037] | SSH to `10.13.76.5:22` fails, ICMP succeeds under an any-protocol destination-port-22 deny. `PacketRequest`/`FiveTuple` currently accept TCP/UDP only. | **Small-to-medium candidate:** a typed no-ports ICMP request and correct NSG port-match semantics, including reverse direction and explicit unsupported NAT/LB combinations. Require deny TCP/22, allow the documented ICMP echo, and a deny-all-portless control. Never simulate ping by calling it TCP/0. |
| 2 / [P033: NxDomainRedirect][P033] | Recorded dig changes NXDOMAIN to NOERROR after changing linked-zone `resolutionPolicy`; current private DNS does not implement that fallback. | **Medium candidate:** retain policy and expose an explicit declared fallback/unknown boundary. A fixture-supplied public answer can be a declared assumption, not live/public-recursion proof. An unknown fallback result must not be reported as a successful reproduction of `20.60.183.139`. Avoid building an Internet resolver. |
| 2 / [P023: Beyond 8 ARS peers][P023] | Two reflector peers preserve the originating NVA's next hop for `100.0.0.10x/32`; the post prints ARS/NIC routes and BIRD state. Current appliance `advertisedRouteAttributes` has AS-path/communities, not a third-party next hop or reflector fabric. | **Medium, feasibility first:** explicit advertised next-hop identity/IP, ownership/reachability guards, and source-versus-received evidence. Test advertiser != forwarding NVA, unreachable/disabled next hop, independent return route and malformed/foreign ownership. This alone does not implement dynamic reflection, remove Azure peer limits or qualify every reflector topology. |
| 2 / [P079: Firewall BGP sidekick][P079] | ARS/NIC outputs use Firewall `10.1.1.4`, not the BGP-only VMSS speaker's `10.1.3.x`. Merely placing the prefix on the Firewall invents BGP support there. | Reuse the **P023 next-hop** investigation, without requiring the whole reflector feature. Preserve distinct control-plane speaker and data-plane Firewall, prove the modeled path excludes the sidekick, and retain route withdrawal snapshots. VMSS health checks/automatic repair remain outside scope. |
| 3 / [P042: Azure is not onprem][P042] | Printed User `10.13.77.0/24` has next-hop type `None` and PE IP `10.13.76.68`; a separate `/32 InterfaceEndpoint` does not recursively resolve the appliance hop. | **Potential small diagnostic/table-fidelity case**, not yet a confirmed missing routing feature. First author the invalid next-hop configuration and compare current validation, effective rows and forwarding. Do not replace it with an intentionally configured drop route and claim causal parity. Add diagnostic/representation support only if the reproduction exposes a real gap. |

The first two are independent of complex BGP fabrics. P023/P079 share a gap:
implementing two unrelated ad-hoc next-hop workarounds would be the wrong scope.
Current [NVA received-route tests](../../src/azure-net/nva-bgp.test.ts) explicitly
distinguish source provenance from unassessed received wire next-hop attributes.
Do not erase that uncertainty to make these posts pass.

## Output-backed experiments not yet small enhancements

These 21 are retained for planning, not placed in the ready queue. The full
ledger/JSON has a separate source/evidence locator for each post.

| Posts | Actual recorded results | Why not mark reproducible / enhancement size |
| --- | --- | --- |
| [P003: subnet peering + AGP][P003] | ER-facing `10.40.0.0/16` plus `10.60.0.0/16` after AGP. | Not separately requalified after P014's bounded enhancement. Check original GatewaySubnet selection, appliances/ARS and full forwarding ownership before proposing a fixture or further implementation. Gateway-summary support and P014's success alone do not certify this article. |
| [P006: square H&S][P006], [P007: ARS route maps][P007], [P008: many regions][P008] | NIC/VNG tables, BIRD outputs and mtr before/after changes or failure; P007 prints `10.11.0.0/24` via remote `10.10.1.4`. | NVA-to-NVA re-export, ASN 65515 deletion, third-party next-hop handling and loop prevention need explicit contracts. P023's proposed field alone is insufficient. Study the common fabric rather than manually injecting final routes or promising timing. |
| [P010: private anycast][P010] | ER route/prepend tables; timestamped DNS answers switch `1.1.1.1` to `2.2.2.2`. | Duplicate-address anycast VNets, cross-hub routing, service selection and session failover are not established by existing isolated-overlap/one-regional-LB support. |
| [P024: Firewall + service endpoints][P024], [P029: endpoints vs Private Link][P029] | curl/AuthorizationFailure and Storage/Firewall caller-IP logs. | Storage access rules, authentication and service-endpoint identity are service behavior, not a generic route check. Larger service-aware provider, not a route-selector fix. |
| [P030: endpoint illusion][P030] | mtr regional endpoint latency measurements. | Topology plumbing may fit, but the observable motivating the post is not modeled. No latency simulator or fictitious timing enhancement proposed. |
| [P032: Firewall app rules][P032], [P034: source IP][P034] | curl failures/success, Firewall/Storage KQL rows, SQL client-address results. | Existing explicit proxy and NAT primitives do not qualify arbitrary Firewall/DNS/Private Endpoint/SQL/Blob compositions. First define service endpoint/translation boundaries; never infer logs or service-observed client IP from route presence. |
| [P039: P2S forced Internet][P039], [P064: gateway routing][P064] | Client screenshots, split `/1` BGP routes, curl public source IP; ER/VPN NIC tables and P2S/PE service results. | Classic-gateway P2S and forced-tunnel client routing are absent from hub-connected split-tunnel P2S. P064 has reusable route subsections, but its complete P2S/PE experiment is not enabled by one toggle. |
| [P043: BGP lab maker][P043], [P044: StrongSwan][P044] | CSR BGP neighbor/routes; StrongSwan CHILD_SA, BIRD peers and Linux `ipsec0/ipsec1` ECMP. | Arbitrary vendor routers, IKE/crypto and guest kernels are not native app providers. Recording a declared VPN up state would not reproduce these outputs. |
| [P069: overlapping addresses][P069] | Three `100.65.0.4` workloads; AVNM effective config, ConnectedGroup routes, BGP summaries, ping/curl. | Isolated overlap and applied groups already exist, but shared-transit ambiguity, whole-VNet group routing and service-tag/flow behavior need dedicated qualification. Preserve all duplicate owners; never replace the case with ordinary non-overlapping peering. |
| [P070: Private Resolver][P070] | nslookup/dig plus ruleset/link results; private name changes NXDOMAIN to `5.6.7.8`. | Private Resolver inbound/outbound endpoints, ruleset forwarding and Firewall DNS proxy exceed linked private-zone lookup. A direct-zone-only test would omit the topology's central service. |
| [P073: Bastion][P073] | Actual Bastion tunnel/SSH banner and VM effective-route output. | Missing managed Bastion relay, service-subnet control plane and service path. Route-only snapshots can inform later tests but substituting an ordinary VM would not reproduce Bastion. |
| [P076: AVS][P076] | NIC, VNG and circuit route tables; NSX routing/AS-path handling. | AVS NSX Tier-0, repeated-AS acceptance/allow-as-in and the BGP triangle are not a generic external-site claim. Requires a provider/policy design. |
| [P090: GWLB][P090] | Gateway LB tunnel-interface CLI and tcpdump on VXLAN interfaces. | Paired VXLAN service chaining is not the existing Standard LB or bounded internal HA-ports provider. |
| [P104: ARS multi-region][P104], [P105: NVA-to-ER][P105] | ARS/NIC/VNG tables and BIRD routes via `vxlan0`; AS65515 deletion/filter outputs. | Initial route slices could be isolated later, but full solutions depend on guest overlays and re-export policy not established by declaring originated prefixes. |

## Important exclusions and priorities

The ledger explicitly excludes attractive but unqualified sources: **Optimal
ER routing revisited** (P009), **ER triangles or squares** (P038), **SDWAN and
Firewall placement** (P041), **Do not bypass your firewall** (P049), **ARS: to
encap or not** (P084), and **Don't let your routes bite you** (P110) contain
design/route-walk illustrations rather than selected observed results.
**Connect two VWANs over VPN** (P116) is structurally interesting and the app
has bounded inter-WAN support, but its code blocks are creation commands, not
route or ping output. Do not spend an enhancement on it merely to satisfy
criterion (1) while criterion (2) is still missing.

Recommended order:

1. Author the remaining priority-1 peering/PE fixtures before expanding model
   scope. Keep P002's scale claims out of route qualification. P003 needs its
   own preflight against the bounded ER support; do not infer a pass from P014
   or the independent gateway-summary capability.
2. Reuse the five executed cases as regression anchors; add per-original
   table positive/forbidden matrices and label any lack of observed completeness.
3. Investigate P037 first for a bounded capability addition, then P033's DNS
   boundary and the shared P023/P079 third-party-next-hop contract. Keep P042
   as a diagnosis-first probe, not a presumed bug.
4. Defer guest overlays, managed services and performance/session claims until
   their contracts justify a materially larger scope.

For import/export, pair relevant ready fixtures with native save/reparse,
capture comparison and deliberately scoped Bicep checks. The
[existing export matrix](README.md#coverage-matrix) already records the
connection-static/custom-table exclusions, dropped ER omission counts and
misleading assigned-route-map error. Those are reproducible product findings,
not proof that any blog supplies a lossless ARM/Bicep round-trip oracle.
Full topology Bicep reconstruction and Azure import completeness remain
separate capability questions.

Historical claims stay historical. This review does not certify that a
2020-2026 Azure limitation still exists, promote a workaround to supported Azure
guidance or authorize provisioning. Apply the
[functionality protocol](../../docs/functionality-testing.md) to actual fixture
execution and any separately authorized live comparison.

[P002]: https://blog.cloudtrooper.net/2026/10/27/hub-and-spoke-limits-are-almost-gone/
[P003]: https://blog.cloudtrooper.net/2026/10/02/an-unexpected-friendship-subnet-peering-and-advertised-gateway-prefixes/
[P006]: https://blog.cloudtrooper.net/2026/08/12/the-square-design-with-hub-and-spoke/
[P007]: https://blog.cloudtrooper.net/2026/08/10/azure-route-server-route-maps-more-than-a-feature/
[P008]: https://blog.cloudtrooper.net/2026/08/04/many-regions-networking-with-azure-route-server/
[P010]: https://blog.cloudtrooper.net/2026/04/20/private-global-load-balancing-in-azure-with-anycast-no-bgp/
[P012]: https://blog.cloudtrooper.net/2026/03/07/what-is-the-azure-virtual-network-routing-appliance/
[P014]: https://blog.cloudtrooper.net/2025/12/05/subnet-peering-and-expressroute/
[P022]: https://blog.cloudtrooper.net/2025/11/07/virtual-wan-static-routes-propagation/
[P023]: https://blog.cloudtrooper.net/2025/09/22/going-beyond-8-peers-in-azure-route-server/
[P024]: https://blog.cloudtrooper.net/2025/04/14/azure-firewall-and-service-endpoints/
[P029]: https://blog.cloudtrooper.net/2025/02/17/private-link-reality-bites-service-endpoints-vs-private-link/
[P030]: https://blog.cloudtrooper.net/2025/01/20/private-link-reality-bites-private-endpoints-are-an-illusion/
[P031]: https://blog.cloudtrooper.net/2025/01/22/private-link-reality-bites-your-routes-could-be-lying/
[P032]: https://blog.cloudtrooper.net/2025/02/10/private-link-reality-bites-azure-firewall-app-rules/
[P033]: https://blog.cloudtrooper.net/2025/02/11/private-link-reality-bites-nxdomainredirect/
[P034]: https://blog.cloudtrooper.net/2025/01/27/private-link-reality-bytes-whats-my-source-ip/
[P035]: https://blog.cloudtrooper.net/2024/12/09/interregional-traffic-in-hub-and-spoke/
[P037]: https://blog.cloudtrooper.net/2024/12/03/nsg-any-protocol-specific-port/
[P039]: https://blog.cloudtrooper.net/2021/06/04/sending-internet-traffic-from-p2s-clients-through-an-nva/
[P040]: https://blog.cloudtrooper.net/2024/10/01/azure-subnet-peering/
[P042]: https://blog.cloudtrooper.net/2023/01/21/azure-networking-is-not-like-your-on-onprem-network/
[P043]: https://blog.cloudtrooper.net/2020/08/10/bgp-azure-lab-maker/
[P044]: https://blog.cloudtrooper.net/2024/07/05/simulating-vpn-sites-in-azure-with-ubuntu-24-04-and-strongswan/
[P047]: https://blog.cloudtrooper.net/2022/12/19/vrfs-and-virtual-wan/
[P061]: https://blog.cloudtrooper.net/2023/05/02/you-want-to-use-as-path-as-your-virtual-hub-routing-preference/
[P062]: https://blog.cloudtrooper.net/2022/07/14/azure-virtual-wan-hub-routing-preference/
[P064]: https://blog.cloudtrooper.net/2023/02/06/virtual-network-gateways-routing-in-azure/
[P066]: https://blog.cloudtrooper.net/2023/01/10/filtering-aks-egress-traffic-with-virtual-wan/
[P067]: https://blog.cloudtrooper.net/2022/11/29/azure-hub-and-spoke-2-0/
[P069]: https://blog.cloudtrooper.net/2022/11/14/overlapping-ip-addresses-in-a-hub-and-spoke-network-feat-avnm-ars/
[P070]: https://blog.cloudtrooper.net/2022/11/13/azure-dns-private-resolver-without-vnet-peerings/
[P073]: https://blog.cloudtrooper.net/2022/09/17/azure-bastion-routing-in-virtual-wan/
[P076]: https://blog.cloudtrooper.net/2022/05/16/azure-vmware-solution-networking-voodoo/
[P079]: https://blog.cloudtrooper.net/2022/05/02/azure-firewalls-sidekick-to-join-the-bgp-superheroes/
[P080]: https://blog.cloudtrooper.net/2022/04/11/tunnels-between-clouds/
[P089]: https://blog.cloudtrooper.net/2021/12/21/expressroute-global-reach-under-the-covers/
[P090]: https://blog.cloudtrooper.net/2021/11/11/what-language-does-the-azure-gateway-load-balancer-speak/
[P091]: https://blog.cloudtrooper.net/2021/08/19/multi-region-design-with-azure-route-server-without-an-overlay/
[P093]: https://blog.cloudtrooper.net/2021/07/12/cli-based-analysis-of-an-expressroute-private-peering/
[P094]: https://blog.cloudtrooper.net/2021/06/18/vnet-peering-settings-those-familiar-strangers/
[P095]: https://blog.cloudtrooper.net/2021/05/31/azure-route-server-and-nvas-running-on-scale-sets/
[P103]: https://blog.cloudtrooper.net/2021/03/29/using-route-server-to-firewall-onprem-traffic-with-an-nva/
[P104]: https://blog.cloudtrooper.net/2021/03/06/route-server-multi-region-design/
[P105]: https://blog.cloudtrooper.net/2021/03/08/connecting-your-nvas-to-expressroute-with-azure-route-server/
[P106]: https://blog.cloudtrooper.net/2021/03/16/azure-as-internet-breakout-from-on-premises-with-route-server/
