# Current routing reference

This is the current source-backed routing entry point, not an Azure protocol
specification or a deployed-version guarantee. Start with the
[bilingual worked examples](README.md#worked-experiments) or the
[bundled web/offline guide](../public/docs/index.html#routing-reference).
The [capability map](capability-documentation-map.md) separates UI, headless,
capture and export support.

## Interface-aware NVA private transit

An original native v2 `nva-vm` may opt into `interfaceRouting`. Each interface
has a local `id`, optional `role` (`lan`, `wan`, `other`), and original
`workloadId` / `nicId` / `ipConfigurationId` references. All references must
belong to one workload backed by that appliance, in its original VNet, with
known, unambiguous addresses. The legacy `subnetId` / `privateIp` must identify
one declared interface; they are not the universal forwarding interface.
Omitting the declaration preserves established single-interface behavior.

Declare `guestForwarding` as `enabled`, `disabled` or `unknown`, independently
of Azure `enableIpForwarding` (which applies to all declared forwarding
interfaces). Capture/import must not infer guest state, routes or translation
from an image or Azure NIC settings. Declare `guestTranslation` as `none`
only with explicit no-NAT knowledge, `declared` for explicit interface-bound
inventory NAT policies, or `unknown` when the guest behavior is unknown.

Guest `routes` have original `id`, `prefix`, `enabled`, and `nextHopKind`
(`azure` or `drop`). An `azure` route requires `egressInterfaceId`; it hands
the packet to Azure routing on that interface's subnet, not an
arbitrary first NIC or the ingress subnet. No matching enabled guest route
drops; equally specific alternatives are not assessed. These routes are
guest-routing declarations, not subnet UDRs or BGP advertisements.

UDRs may target either declared interface. Native and packet hop
`nvaInterfaces` evidence identifies ingress, selected guest route and egress.
Subnet/NIC NSGs evaluate ingress inbound and egress outbound separately, using
the original or explicitly known translated tuple. Unknown guest translation
does not establish outbound tuple certainty. Reverse routing is independent;
one original VM failure blocks both interfaces. Owned private subnet transit
and the direct-WAN and explicit Active-Active slices below are qualified;
BGP/VPN and Gateway LB/VXLAN composition remain unassessed.

The **One NVA VM, two forwarding interfaces** gallery sample is an independently
authored private-transit example, not a complete OPNazure deployment. VNet
detail preserves one original NVA VM with NIC/subnet attachment references,
shows declared LAN/WAN roles, and separates the compact **NVA guest routes**
disclosure from Azure subnet route tables. Network configuration allows
enabling/disabling its guest routes and guest forwarding; original interface
references and route definitions are authored in native JSON.

### TwoNics direct-WAN public translation

The optional **TwoNics: workload egress and independent guest return** gallery
loads `opnazure-twonics.json`, not a simplified NVA-originated egress example.
It preserves the pinned OPNazure single VM's WAN-primary/LAN identities.
`WindowsVMRouteThroughFirewall` is explicitly opted in. The Windows subnet's
default UDR targets LAN, while a management-source `/32 → Internet` is more
specific. Removing its subnet association retains the unused route table.

Use the existing inventory NAT contracts with `guestTranslation: declared`:

- `routerSnatPolicies[].kind: nva-snat` binds `egressInterfaceId`. Source,
  destination and protocol selectors plus that actual guest egress must match.
  Guest SNAT maps the **forwarded workload** to the selected interface private
  address; the original NIC/IP configuration's directly associated Standard
  static public IP provides the platform mapping. Conditional inverse mappings
  are followed by an independent guest LPM and actual egress-subnet lookup to
  the workload. Deleting its return route can break only the reply.
- `routerDnatPolicies[].kind: nva-dnat` binds `ingressInterfaceId` and requires
  the selected frontend on that exact original NIC/IP configuration.
  `sourceTranslation: preserve` retains the Internet client. For explicit
  source translation, `sourceTranslation: interface` additionally names
  `sourceTranslationInterfaceId`, which must be the selected guest egress.
  Platform public-to-private mapping occurs before guest DNAT; inbound
  filtering sees the original WAN private destination and outbound filtering
  sees the declared guest-translated tuple on the actual egress.
- Response routing must reach that same original translation owner and select
  its public ingress interface. A management exception that bypasses it is a
  failed response, not an inferred symmetric session. Responses are conditional
  on this exact new flow; NSG state does not establish guest NAT/session health.

The source's `InboundDNATTargetIP` automation is **Active-Active-only**.
The gallery `manual-rdp` is a separately authored optional guest port forward,
not an assertion that TwoNics automatically deploys it. The original source
also permits setup-only/no public IP; without a known direct WAN public
binding this Phase 2 mapping remains unassessed. No guest behavior is captured
from Azure inventory. More-specific egress UDRs still win and may block or loop.
Unknown guest translation or capture associations cannot establish success.
Arbitrary interface-aware NAT Gateway/public-LB chains, dual-LB hashing, guest policy,
vendor readiness and session continuity remain excluded. Bicep export is a
network starter, **not an equivalent VM/NIC/guest deployment**.

VNet detail shows compact read-only interface-bound NAT beside guest routes.
Guest route/forwarding toggles remain supported; NAT declarations and original
interface bindings are authored in native JSON, not the legacy NAT forms.

### Original Active-Active dual-interface, dual-LB composition

The **Active-Active: original dual-NIC, dual-LB firewalls** gallery loads
`opnazure-active-active.json`. It preserves two original OPNazure VMs, each
with one WAN and one LAN NIC, one IPv4 configuration per NIC. The internal
Standard LB retains its **nonfloating** HA-ports rule and original LAN pool.
The public Standard LB retains the same VMs' **WAN** pool, management inbound
NAT (`50443/50444 → 443`), floating service (`3389`) and outbound SNAT.
Original references establish ownership; display roles never choose a NIC.

Nonfloating routed transit requires explicit `haPortsForwarding: preserve-tuple`
and original `interfaceRouting` bindings. This is UDR transit, not direct
frontend-destination DNAT. Legacy undeclared nonfloating/multi-NIC/multi-LB
shapes remain unassessed. Extra/unknown companion membership, ambiguous owners,
additional internal LBs/frontends/pools and appliance chains do not qualify.

- Forwarded `Windows-VM → Internet`: the UDR selects the original LAN backend;
  explicit guest WAN SNAT maps the workload to that VM's WAN address, **then**
  the exact WAN public LB outbound rule performs public SNAT. An NVA-originated
  WAN flow uses the outbound LB without the workload guest-SNAT stage.
- Public service: an **independent** public LB selection preserves the floating
  public destination at WAN NSG evaluation. That selected VM's explicitly
  declared guest DNAT targets Windows; optional LAN source translation makes
  the backend respond to that same VM. With preserved client source, independent
  return routing can select a different firewall and cannot establish the inverse
  mapping. No common hash, cross-LB symmetry or synchronized guest state is assumed.
- Private and public probe snapshots/NSG permission remain separate. Unknown
  guest behavior/health is unassessed; all-ineligible backends block a new flow.
  Whole-VM failure affects both NICs. `return-blackhole` changes independent
  guest return routing without repairing or changing the forward path.

Addresses, guest behavior, NAT and healthy snapshots are authored assumptions,
not captured allocations or live Azure proof. The source template's optional
`InboundDNATTargetIP` must be explicitly opted in. Conditional responses do not
certify a listener, guest policy, CARP/pfsync/XMLRPC, sessions or failover timing.
VNet detail preserves one VM with its NIC hierarchy and compact original LB
memberships/rule modes. Advanced interface/NAT contracts are native-JSON authored.
Gateway LB/VXLAN, arbitrary NAT Gateway chains and BGP/overlay composition remain
later work. See the [pinned source](https://github.com/dmauser/opnazure/blob/c24b25b2d2b955e6e3f097b76b199fba962795a9/bicep/main.bicep)
and [Microsoft's HA-ports configurations and symmetry limits](https://learn.microsoft.com/azure/load-balancer/load-balancer-ha-ports-overview).

## Full Hybrid routing contexts

| Document | Routing owner | Inspect |
| --- | --- | --- |
| Native v2 Virtual WAN | Hub, attachment and explicit hub route-table context | Hub BGP candidates, effective routes, Firewall onward routes and independent site/VNet paths |
| Native v2 classic VNet | Original subnet, peering, gateway, Route Server and appliance | Subnet effective routes and suppression reasons, original gateway/ARS/NVA RIBs and both forwarding directions |
| Native v2 combined design | Original VNet resources plus explicit virtual hubs and WAN ownership | Both subnet and hub evidence, including the actual ER/VPN/connection-static boundary |

Full Hybrid is the only provider. Retired modes and legacy v1 JSON are rejected
without conversion. Saving or retaining a field does not
implement its semantics. Discover the installed MCP shapes with
`get_capabilities` and `get_schema` with `mode: full`.

### Unknown-address inventory

An explicitly reviewed native-v2 VNet may retain `addressSpaceStatus: "unknown"`
and `prefixes: []` for inventory editing. Its original identity, hub attachment
and provenance survive save/reload; no prefixes, subnets or endpoint addresses
are invented. Such VNets remain individual visual nodes with the existing red
address-error border and missing-CIDR editor highlighting. Unmarked empty
address spaces remain ordinary invalid input.

Strict validation still requires a CIDR prefix. Simulation and evaluation admit
only explicitly marked unknown-address inventory through this missing-prefix
check; all other validation remains active. They report incomplete route/flow
coverage and cannot certify reachability or isolation. Connectivity analysis
also reports the missing address coverage even after checking every known pair.
Both Full Hybrid and selected-WAN Bicep starters are blocked until the missing
addresses are supplied. Saving valid address spaces clears the marker through
the existing undoable VNet editor.

## Virtual WAN selection and forwarding

For one **exact prefix**, the shared hub selector applies these filters only when
the preferred subset exists:

1. Hub static routes, then directly connected local spoke system routes.
2. With a secure remote origin, exclude unsecured remote ExpressRoute alternatives.
3. For `ASPath`, shortest received AS path, including modeled inter-hub prepends.
4. Local attachments before remote-hub candidates.
5. Compare ExpressRoute with S2S VPN: VPN wins for `VPN` preference or all-remote
   survivors; otherwise ER wins. An integrated SD-WAN/NVA is not a VPN gateway.
6. For non-`ASPath` preferences, higher ER attachment weight, then shortest AS path.
7. Retain remaining equal-cost ties without predicting a traffic hash.

Destination forwarding still uses **longest-prefix match**: a shorter AS path
does not make a `/16` beat a matching `/24`. BGP candidates, effective forwarding
routes and Firewall onward routes are distinct views. Routing intent changes
forwarding waypoints; it does not prove a Firewall policy permits traffic.

Check the source of the route, association, propagation labels and exact table
before comparing preferences. [Custom table contexts](hub-route-table-contexts.md),
[Firewall static routes](hub-firewall-static-routing.md) and
[explicit WAN fabrics](azure-files.md#authoring-vwan-fabrics) have separate bounds.
Neither peering nor shared group membership establishes arbitrary transit.

### Declared P2S clients

Full Hybrid native v2 and legacy VWAN share the bounded P2S contracts and
client-route evidence rules. Gateway configuration IDs identify pool-route
attachments; the gateway and representative client remain distinct original
forwarding nodes. P2S uses the Default ingress domain, configured propagation and
WAN branch controls. Cross-WAN forwarding requires explicit destination exports
and independent return exports for the client pool.

Configured pools remain unchanged in native saves. Local P2S routes derive two
equal CIDR halves per pool (for example, `172.27.40.0/24` becomes
`172.27.40.0/25` and `172.27.40.128/25`), modeling independent address allocation
and return routing within one active-active HA pair. The optional gateway
`scaleUnit` accepts Azure's 1-20 and 40, 60, ..., 200 choices. Omitted scale
assumes the bounded one-pair model; explicit scale above 20 has unassessed
multi-pair allocation and incomplete routing coverage, not two invented physical
instances. A `/32` pool likewise has unassessed routing because it cannot split.
No split identifies a named live instance, session or physical tunnel. A declared
client in either half retains its original gateway/configuration ownership.
Explicit inter-WAN exports remain independently declared summaries or specifics;
an exported original-pool `/24` is retained when both exact sibling halves from
the same gateway/configuration survive source policy and source coverage is
complete. Missing halves or incomplete evidence cannot restore that summary,
and specific-only exports are never widened.
See the [Virtual WAN FAQ](https://learn.microsoft.com/en-us/azure/virtual-wan/virtual-wan-faq)
and [pool troubleshooting](https://learn.microsoft.com/en-us/azure/virtual-wan/user-groups-create#troubleshooting)
for the split, and [client address pools](https://learn.microsoft.com/en-us/azure/virtual-wan/about-client-address-pools)
for higher-scale pool assignment. These derived routes do not establish captured
route identity or remove unrelated observation-comparison uncertainty.

Predicted client routes are assumptions derived before intent redirection;
configured/observed installed-route declarations gate client egress. Observed
routes require a timestamp, and unknown evidence cannot certify reachability or
isolation. Disabled gateways withdraw pools. An undeclared address in a known
pool is not a delivered client. Authentication, forced tunneling, client-to-client,
OS routing and live packet delivery remain outside the model.
See [authoring, compatibility and capture boundaries](azure-files.md#bounded-p2s-remote-access).

### Equal-ranked BGP candidates are not installed ECMP proof

The BGP table retains all model-equal `=` candidates in neutral rows, with a
visible status outside the evidence disclosure. **ECMP eligible (model)** is
limited to standalone ER gateway egress with equal modeled preference across
distinct circuit connections. Azure documents per-flow ECMP in that context:
one flow uses one path, not every path. This does not confirm installed next
hops, the traffic hash, balanced utilization or a particular real flow path.

Other ties, including MSEE/circuit, site, ARS and VWAN views, remain **Best path
unresolved** (or **Model tie** in the native VWAN view). Equal AS-path lengths
do not establish a unique router winner or multipath eligibility. The model
does not invent route ages, router IDs or deeper BGP tie-breakers. In particular,
VWAN's separate ECMP software prerequisites are not inferred from equal rows.
Changing weight or AS path can still produce one modeled preferred candidate.

Full Hybrid traces retain a deterministic representative when a BGP lookup
ties, and disclose that the real path and return-path symmetry are not assessed.
The symmetry banner does not certify such paths. `symmetricInspection` still
compares the two representative paths' modeled appliance sets; the pair's
`representativePaths` flag discloses this limitation to headless consumers.
Subnet effective routes are a forwarding projection, not a complete gateway
candidate RIB (see [#596](https://github.com/erjosito/vwan-visual-topology/issues/596)).

Sources: [ExpressRoute FAQ, technical details](https://learn.microsoft.com/en-us/azure/expressroute/expressroute-faqs#technical-details)
and [VWAN ECMP prerequisites](https://learn.microsoft.com/en-us/azure/virtual-wan/virtual-wan-faq#does-expressroute-support-equal-cost-multi-path-ecmp-routing-in-virtual-wan).
The FAQ currently describes four ECMP circuits while the
[DR guide](https://learn.microsoft.com/en-us/azure/expressroute/designing-for-disaster-recovery-with-expressroute-privatepeering#small-to-medium-on-premises-network-considerations)
describes sixteen. No universal numeric ECMP capacity limit is inferred here.

Source and focused evidence:
[`hub-route-selection.ts`](../src/hub-route-selection.ts),
[`routing.ts`](../src/routing.ts),
[`routing.test.ts`](../src/routing.test.ts),
[`hub-routing.test.ts`](../src/hub-routing.test.ts).

## Classic and mixed subnet forwarding

### ExpressRoute direction and gateway participation

For an original Azure source address in a uniquely identified subnet, ordinary
standalone ExpressRoute egress goes directly to the selected MSEE, bypassing the
gateway data plane. The trace retains the gateway as route-learning evidence in
`expressRouteGateway.gatewayId`, with `dataPath: 'bypassed'`, and keeps the selected
circuit, policies and BGP tie evidence. The effective-route next hop can still be
`VirtualNetworkGateway`: that control-plane representation does not prove a
gateway packet hop. Disabling the gateway or removing required remote-gateway
peering still removes the modeled control-plane path.

An exact declared Private Endpoint source address retains gateway infrastructure
on its return path (`dataPath: 'traversed'`). Ordinary addresses in that same
subnet do not inherit this exception. Missing or ambiguous source-address evidence
sets `dataPath: 'not-assessed'`; a delivered route lookup does not then establish
gateway traversal or bypass, and exported forwarding lanes remain unknown.
This models the route-query boundary, not a live Private Endpoint session.

On-premises-to-Azure gateway ingress is unchanged. This correction does not
implement FastPath or its provider-versus-Direct eligibility. Virtual WAN keeps
its existing logical hub forwarding representation; no standalone gateway
bypass or private-endpoint session behavior is inferred for that separate scope.

Sources: [Microsoft's directional ExpressRoute data-flow explanation](https://techcommunity.microsoft.com/blog/azurenetworkingblog/expressroute-fastpath-for-udrs-and-vnet-peering/4171115)
and [Private Endpoint connectivity and gateway backend instances](https://learn.microsoft.com/en-us/azure/expressroute/expressroute-about-virtual-network-gateways#private-endpoint-connectivity-and-planned-maintenance-events).

Inspect the source subnet's destination lookup, not just a list of present
routes. Longest-prefix match comes before equal-prefix source preference;
ordinary equal-prefix UDRs take precedence over BGP/system routes. Private
endpoint policy overrides are a separate rule, not a universal source ranking.
Inactive and suppressed candidates explain why a route did not win.

### Effective routes versus model-only BGP evidence

The subnet inspector is a **modeled subnet approximation**, not a captured Azure
NIC table. Its compact primary columns show state, source, prefix and next hop.
**Why?** in the existing Next Hop cell opens per-prefix **Model evidence**:
AS paths, transport/gateway
provenance, selection reasons and navigation to the relevant gateway BGP tables.
These details start collapsed. The primary table has only State, Source, Prefix
and Next Hop; there is no dedicated evidence column or repeated warning paragraph.
Ordinary single-candidate active routes have no **Why?** control. It appears only
when distinct same-prefix candidates provide selection evidence or an explicit
invalidation/suppression reason needs explanation.
When the next hop is a named resource without an IP, its model identity remains
in the primary Next Hop cell; hiding a disclosure does not hide that identity.

An unselected gateway/control-plane alternative is evidence, not automatically
an additional `Invalid` NIC route. For example, the ER and VPN candidates for an
equal prefix remain available under **Why?**, while only the selected gateway
appears in the primary forwarding view. Equal candidates with the same modeled
next-hop resource and IP share one primary row; their distinct circuit evidence
and LPM/forward/return trace matches are preserved. Distinct next hops are not
collapsed. This projection does not change route selection or forwarding.

This is not a blanket removal of `Invalid` rows. Propagated routes overridden
by UDRs or protected system routes, and other effective-route invalidations,
remain visible. The engine retains its original candidates and adds optional
`controlPlaneAlternative` presentation metadata; headless forwarding consumers
must continue using `active` and the normal lookup functions.

Azure's [effective-route API](https://learn.microsoft.com/rest/api/virtualnetwork/network-interfaces/get-effective-route-table)
contains `Active`/`Invalid`, source and next-hop fields, but no AS path. Its
[routing overview](https://learn.microsoft.com/azure/virtual-network/virtual-networks-udr-overview)
explicitly retains invalid system routes overridden by UDRs. Do not equate these
cross-source invalidations with less-preferred BGP paths at a gateway.
The [dual-ER qualification](../verification/dual-er-private-peering.md) observed
nonpreferred gateway candidates and multiple equal-cost NIC next hops. This
does not establish every ER/VPN coexistence or ARS visibility case. The compact
projection preserves selected ties and explanatory candidates without claiming
to reproduce a literal NIC capture, physical MSEE next-hop multiplicity or
unmeasured alternatives. AS paths, resource names and selection reasons in
**Model evidence** remain model fields. No new Azure lab was run for this
presentation-only follow-up; forwarding and learning evidence are unchanged.

Follow the selected next hop through its own original subnet/router table.
A correct spoke UDR cannot repair a missing appliance onward route or a missing
GatewaySubnet return UDR. Peering access and forwarded-traffic controls can block
forwarding while an effective route remains visible. Gateway transit requires
compatible local/remote flags and original gateway ownership.

Trace the return direction independently. Route-level `delivered` is a modeled
routing outcome, not proof of NSG permission, NAT ownership, application service
availability or a stateful response. Use packet/application checks only for
their explicit supported declarations.

See [UDR tables](udr-route-tables.md), [subnet peering](subnet-peering.md),
[gateway coexistence](gateway-coexistence.md),
[indirect Firewall spokes](indirect-spoke-firewall.md) and
[ExpressRoute receiving controls](azure-files.md#expressroute-azure-origin-route-learning).
Source and evidence:
[`engine.ts`](../src/azure-net/engine.ts),
[`engine.test.ts`](../src/azure-net/engine.test.ts),
[`gallery-foundations.test.ts`](../src/gallery-foundations.test.ts),
[`gallery-aznet-evidence.test.ts`](../src/gallery-aznet-evidence.test.ts).

## Evidence and uncertainty

Compare an owned source/destination pair, its exact winning route, original
appliance IDs and both directions before and after **one** edit. Keep a nearby
unaffected control. Restore the edit or use Undo before the next experiment.
Missing, interrupted, unsupported and `not-assessed` evidence is not a pass,
isolation proof or a clean diagnostic report.

The simulator immediately reevaluates steady-state routes. It does not model
elapsed Azure convergence or require live route bouncing. Full Hybrid
shared-circuit AS-path calibration is a scoped hypothesis, not a claim about
Azure's internal wire-path rewriting; see the preserved
[November 24 calibration](../ROUTING-LOGIC.md).

## Historical reviews

[ROUTING-LOGIC.md](../ROUTING-LOGIC.md) preserves dated critiques, calibration
notes and existing anchors. Its older unsupported-feature lists and defect
findings describe their reviewed revisions, not today's feature inventory.
The [2026-11-21 architecture review](software-architecture-analysis-2026-11-21.md)
is likewise historical. Update this reference and the capability map for
current behavior rather than rewriting those records.
