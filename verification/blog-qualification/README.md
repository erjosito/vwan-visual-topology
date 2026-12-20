# Blog-driven import/export qualification

Qualified 2026-12-15 against base commit
`08cc394a49c894604d188f9db35fb7a839c79451`, app **0.20.3**, engine
**2026.12.13.3**, platform contract **1**, native topology **v2**.
This is a bounded first sweep, not an exhaustive blog review or live Azure test.

The subsequent [193-post corpus inventory](corpus.md) now records all dated
public sitemap posts, output-backed test candidates, exclusions and prioritized
enhancement investigations. It expands source discovery, not the executed
reproduction results recorded below.

A subsequent [subnet-peering/ExpressRoute test](subnet-er.md) first exposed an
unassessed composition in 0.20.3, correcting two optimistic inventory entries.
The user-requested bounded implementation in 0.20.4 now matches both printed
NIC route sets and logical Megaport export-prefix sets. This adds a fifth
executed source-backed routing case, not physical-session or live-traffic
reproduction; the original four results below retain their original identities.

## Subsequent WAN export diagnostic corrections

The regressions for [#641](https://github.com/erjosito/vwan-visual-topology/issues/641)
and [#642](https://github.com/erjosito/vwan-visual-topology/issues/642) now require
the corrected diagnostics. WAN Bicep export validates the original native
document before using its structural WAN projection; the projection is not an
ownership-validation source. A valid ER/VPN/VNet-bound hub route map reaches
`Assigned hub route maps are not exportable; exclude this hub.` Invalid original
connection or map ownership still rejects export, including on excluded hubs.
Rejection leaves both native topology and deployment settings unchanged.

The omission summary counts original native sites, VPN/SD-WAN connections,
site links, ER locations, ER links and route-map definitions, including disabled
objects. ER links include both site and Azure attachments, so are not relabeled
as only hub attachments. The HRP fixture reports **2 sites, 1 VPN/SD-WAN
connection, 1 ER location and 2 ER links**. The VNet count means VNets not selected
for an existing-VNet attachment, not deployed VNet definitions; this starter
still deploys no VNet definitions, hybrid gateways, circuits, sites or route maps.
Explicitly excluding a policy-bearing hub remains supported and disclosed.

The original `results.json`, matrix and findings below remain historical
0.20.3 evidence, including the two failures that motivated these fixes.
The current executable tests assert the corrected boundary, not those old errors.
No routing-engine behavior, deployment capability or live-Azure claim changes.

## Selection and evidence ledger

Six candidates were inspected, chosen for Virtual WAN, hybrid route selection,
custom propagation and export dependencies. Four have representative executable
slices below. One additional output-backed candidate is deferred; one is excluded
because its illustrated route tables are diagrams, not recorded outputs.
Only short factual observations and links are retained, not article copies.
Publication/update dates below are the dates displayed by the fetched posts.

| Source | Dates | Exact observable evidence | Qualification scope |
|---|---|---|---|
| [Azure Virtual WAN Hub Routing Preference](https://blog.cloudtrooper.net/2022/07/14/azure-virtual-wan-hub-routing-preference/) | Published 2022-07-14; updated 2023-03-21 | **VPN vs ExpressRoute**: `az network vhub get-effective-routes --resource-type RouteTable` shows `10.225.0.0/24` via ER with AS path `12076-65001-16550`, then VPN with `65501` after changing preference. | Executed this one-hub slice. The earlier two-circuit/inter-hub and indirect-BGP sections are eligible but deferred, not silently counted as matches. |
| [You want to use AS-path as your virtual hub routing preference](https://blog.cloudtrooper.net/2023/05/02/you-want-to-use-as-path-as-your-virtual-hub-routing-preference/) | Published 2023-05-02; no separate update shown | **Give me some AS-Path preference**: effective-table output for `172.16.0.0/24` via VPN with `65501-65501-65501` during ER withdrawal, then ER with `12076-133937-16550` after restoration. | Executed independent steady-state snapshots only. Historical ExpressRoute-preference failback stickiness is not modeled or graded. |
| [Virtual WAN static routes redistribution](https://blog.cloudtrooper.net/2025/11/07/virtual-wan-static-routes-propagation/) | Published 2025-11-07; updated 2025-11-11 | **The design** and **Redistributing static routes into BGP**: CLI default-table outputs initially contain only `10.1.1.0/24`, `10.2.1.0/24`; later both tables contain `10.1.8.0/21` and `10.2.8.0/21`. **Static routes in Virtual WAN** gives connection next hop `10.1.1.4`; corresponding remote next hop is `10.2.1.4`. | Executed initial and propagated route-table slices; connection statics with propagation disabled explicitly return unknown coverage. Traditional per-hub table-static configuration is not reproduced. |
| [VRFs and Virtual WAN](https://blog.cloudtrooper.net/2022/12/19/vrfs-and-virtual-wan/) | Published 2022-12-19; updated 2024-05-26 | **Isolating hubs from each other**, [effective-route screenshot image-5.png](https://blog.cloudtrooper.net/wp-content/uploads/2022/12/image-5.png): visually inspected; hub1 Default has VPN `10.4.1.0/24`, AS path `65501`, and VNet routes `10.1.1.0/24`, `10.1.2.0/24`. The adjacent text supplies hub2's VNet/branch prefixes. | Executed local-only propagation and a deliberate default-label leak control. No three-hub shared-services/ER/SDWAN reproduction. Screenshot alone is not a complete captured-table absence oracle. |
| [Azure Hub And Spoke 2.0](https://blog.cloudtrooper.net/2022/11/29/azure-hub-and-spoke-2-0/) | Published 2022-11-29; no separate update shown | **Traditional behavior**: `az network nic show-effective-route-table` shows local `10.1.16.0/24`, peering `10.1.0.0/20`, invalid Internet default and active UDR default to `10.1.1.4`. | Eligible, deferred. Only opening/topology/traditional-behavior sections inspected; the remaining article and ARS summary design are unexamined in this sweep. |
| [Do not let ExpressRoute, VPN and SDWAN traffic bypass your firewall](https://blog.cloudtrooper.net/2024/03/25/do-not-let-expressroute-vpn-and-sdwan-traffic-bypass-your-firewall/) | Published 2024-03-25; updated 2024-03-26 | **Azure gateways and Azure Firewall**, [image-4.png](https://blog.cloudtrooper.net/wp-content/uploads/2024/03/image-4.png): visually inspected; schematic system-route callout, not CLI/API/portal output. Other illustrations describe proposed UDR changes, with no recorded command result. | Excluded from output-backed grading. Useful explanatory reference, not an independent measured firewall-bypass oracle. |

The personal AzureNetworking index and narrow effective-routing note were
consulted for source discovery only. No private vault material is included.
The rest of the corpus, including later posts, ER triangles/squares, Global Reach,
VPN tunnel configuration/NAT, static-route/intent combinations and route-map
articles, remains unexamined. Following an article's links is not qualification
of those linked articles.

## Reproduce locally

The connected MCP was deliberately not used: its installed build was not the
system under test. These tests invoke this checkout's `executePlatform`, first
`validate`, then `evaluate`, and use the real exporter. No substitute routing
algorithm, Azure login, deployment, browser, Electron or MCP transport is involved.

From the repository root with locked dependencies restored (`npm ci` if needed):

```powershell
$env:BLOG_QUALIFICATION_REPORT = 'verification\blog-qualification\results.json'
npx vitest run src/azure-net/blog-qualification.test.ts
Remove-Item Env:\BLOG_QUALIFICATION_REPORT
npx tsc -p tsconfig.app.json --noEmit
npx oxlint src/azure-net/blog-qualification.test.ts
```

Require a zero Vitest exit code: a failed run may still write partial evidence.
`results.json` contains exact requirements, per-assertion outcomes, next-hop/path
witnesses, scope coverage, limitations and normalized-LF SHA-256 fixture hashes.
Its `baseRevision` identifies HEAD when executed; after integration/re-execution
that value can change. The three `*.native.json` files are deliberate-import
designs, not Azure collector captures. Test mutations are explicit in
`src/azure-net/blog-qualification.test.ts`; no hidden fixture generator is needed.

## Assumptions and fidelity

- **HRP** preserves the tested prefix, spoke prefix, hub prefix, transport
  distinctions and printed AS paths. `VPN` is the native spelling of Azure's
  `VpnGateway` preference. Two site-origin objects represent the independently
  observed ER/VPN advertisements of the same network, not two proven physical
  sites. Frankfurt/Premium is synthetic circuit metadata, not reconstructed
  commercial inventory. `learnSiteRoutes: true` is an explicit simulation
  assumption, not captured Azure configuration. Unrelated VPN routes and the
  second ER circuit from the article are deliberately out of scope.
- **2023 snapshots** explicitly change the branch prefix, ER provider prepend,
  VPN prepend and region. Output ASN `65501` wins over the post's inconsistent
  prose reference to `65001`. Withdraw/restore uses the same topology with the ER
  hub link disabled/enabled; there is no timer, remembered best-path state,
  MSEE feedback loop or Azure convergence assertion.
- **Connection statics** preserves the two directly attached VNet prefixes,
  summarized indirect prefixes and next-hop IPs. Regions, NVA object identities,
  `/26` NVA subnets and forwarding-enabled declarations are authored assumptions
  needed to resolve the known IPs in the engine. Downstream VNets, peering and
  return paths are not invented: this is a route-table-only slice, not an
  end-to-end topology reconstruction or traffic test.
- **VRF** preserves four VNet prefixes, two branch prefixes, branch transport,
  local table association/propagation and removal of the `default` label.
  Region names, hub preference and hub2 branch ASN are authored assumptions;
  hub1 branch ASN is read from the inspected screenshot. No firewall or default
  route is added. Only hub1's three positive rows have a directly inspected
  screenshot witness; hub2 positives and all forbidden-route assertions are
  model checks against the described configuration, not measured Azure absence.
- Synthetic unadvertised prefixes and the label-leak negative control are
  explicit safety assertions, not claims of extra rows/observations in the blog.
  Native save/reparse equality preserves declared configurations only, not the
  full public article, original capture, observations or discrepancy archive.

## Coverage matrix

**Pass** means the declared supported route slice matches its stated oracle.
**Unknown** is not a pass. No whole article is claimed reproduced.

| Case / state | Positive / forbidden route assertions | Result | Boundary |
|---|---|---|---|
| 2022 HRP ExpressRoute | `10.225.0.0/24` present via `er-hub`, exact ER AS path; `10.226.0.0/24` absent | Pass: 2 satisfied | Route selection only |
| 2022 HRP VPN | Same prefix via `vpn`, path `[65501]`; same forbidden prefix | Pass: 2 satisfied | Native `VPN` preference |
| 2022 HRP ASPath | Same prefix via shorter VPN path; same forbidden prefix | Pass: 2 satisfied | Additional model control, not a separately printed ASPath VPN table |
| 2023 ASPath ER up / down / restored | `172.16.0.0/24` via ER / VPN / ER with exact printed paths; `172.17.0.0/24` absent in each | Pass: 6 satisfied | Independent steady states, not timed failback |
| 2025 initial | Per hub: local direct prefix present; both indirect summaries absent | Pass: 6 satisfied | No connection statics configured |
| 2025 redistributed | Per hub: both indirect summaries present with exact local NVA / remote hub next hop; `10.3.8.0/21` absent | Pass: 6 satisfied | Connection statics enabled and propagated |
| 2025 non-propagated connection statics | Remote summary requested absent | **Unknown: 1 not assessed** | Current engine marks unsupported non-propagated static scope incomplete; cannot grade absence |
| 2022 VRF local-only | Each hub: three local prefixes present, three remote prefixes forbidden | Pass: 12 satisfied | Hub1 screenshot positives; remaining checks explicitly configuration-derived |
| VRF deliberately leaking `default` labels | Hub1 remote `10.2.1.0/24` requested absent | **Violated as intended** | Negative control proves forbidden assertion detects a leak; not a product failure |
| Three native JSON round trips | Exact admitted topology equality | Pass | Not collector/ZIP/browser/desktop qualification |
| WAN Bicep HRP slice | HRP and selected VNet attachment emitted; gateways/circuits/sites absent with broad exclusions | Pass for advertised starter scope; **missing feature for reconstruction** | Three resources, not the whole design |
| WAN Bicep statics / custom tables | Explicit rejection, no silently flattened replacement | Pass boundary; **missing export features** | Correct intentional exclusions |
| Valid native ER-assigned route map | Native validation/round trip passes; WAN export fails with unattached-connection error | **Fail: diagnostic defect** | Intentional export exclusion is correct, error attribution is not |
| WAN omission inventory | Native has 1 ER location, 2 ER links, 1 VPN connection; warning reports zero ER locations/attachments and hub/site connections | **Fail: reporting defect** | Generic exclusion is present, but counts are misleading |
| Traffic, NSGs, firewall rules, NAT, VPN/IPsec sessions, latency/convergence, historical failback, browser/Electron paths | Not asserted | **Unknown / not run** | Route presence or absence cannot establish these outcomes |

Recorded platform assessments: **36 satisfied, 1 not assessed**, plus **1
intentional violation**. The eight Vitest tests also verify serialization and
export boundaries. The two diagnostic defects are characterized as current
behavior, not accepted as permanent desired behavior. No engine/exporter
implementation was changed.

## Exact import/export findings and priorities

1. **P1: faithful custom routing and connection-static deployment slice.**
   Source-backed VRF and redistribution cases depend on association, propagation,
   labels, table statics versus connection statics, and resolved next-hop
   identity. Today native JSON retains them, while the WAN starter blocks
   connection statics and non-default custom hub-table controls.
   `src\azure-net\bicep-export.ts:47-52` rejects connection statics;
   `src\bicep-export.ts:71-87` checks hub custom tables/maps;
   `src\bicep-export.ts:98-111` checks attachment routing. Expand only with explicit
   dependency review, API properties and generated-template tests. Do not remove
   the blockers as a shortcut. This is intentional missing export scope.
2. **P1: hybrid omission inventory must reflect the actual native document**
   ([tracked defect #641](https://github.com/erjosito/vwan-visual-topology/issues/641)).
   Reproduce with `hrp.native.json` and the test's synthetic reviewed target ID.
   Expected warning inventory: **1 ER location, 2 ER attachments, 1 VPN
   connection, 2 sites** (or a clearly worded equivalent, not a legacy zero).
   Actual: `Omitted simulator objects: 0 spokes, 2 sites, 0 hub/site connections,
   0 site links, 0 ER locations, 0 ER attachments, 0 route maps.`
   `src\azure-net\wan-files.ts:9-24` projects sites but empties `connections` and
   omits ER collections; `src\bicep-export.ts:212` counts that projection.
   The test also records the real native inventory beside the exact warnings.
   No gateway/site/circuit reconstruction is promised by fixing these counts.
3. **P2: report unsupported ER-bound route maps, not invalid source ownership**
   ([tracked defect #642](https://github.com/erjosito/vwan-visual-topology/issues/642)).
   The test attaches native map `filter` to `er-hub` on `hub1`, verifies native
   platform validation succeeds, and round-trips the map. Expected: clear
   unsupported-WAN-route-map export diagnostic preserving the valid source.
   Actual: `Route-map assignment references a connection not attached to this
   router.` Projection drops that valid ER connection (and map definitions)
   before `generateBicep` calls `validateTopology` at
   `src\bicep-export.ts:121`; `src\validation.ts:534-540` then diagnoses the
   projection, before the intended assigned-map blocker at
   `src\bicep-export.ts:87`. This is a diagnostic defect distinct from the
   intentional lack of route-map deployment. This probe is synthetic; it is not
   a claim that a blog route-map policy was reproduced.
4. **P2: hybrid reconstruction needs a separate inventory/advertisement contract.**
   Gateways, sites and circuits are deliberately absent from WAN starter output;
   external advertisements/prepends are authored inputs here, not discoverable
   from one observed hub table. WAN capture conversion in
   `src\azure-net\wan-files.ts:27-83` structurally creates VNets/hubs and empty
   site/ER/VPN collections. Do not generalize this to the separate classic
   Azure-network importer, which can reconstruct some classic gateways/VPN
   inventory. No branch-bearing Azure capture round trip was tested in this
   sweep; that remains **unknown**, not measured importer data loss.
5. **P2: preserve unsupported route coverage and historical uncertainty.**
   Keep the non-propagated-static unknown visible. The 2025 post's Routing Intent
   limitation and the 2022 post's preview/security comments are dated source
   claims, not statements about today's service. The current engine has its own
   supported intent/static combinations (`src\azure-net\indirect-firewall.test.ts`),
   so model support must not be interpreted as disproving the old article.
   [Current official Routing Intent documentation](https://learn.microsoft.com/en-us/azure/virtual-wan/how-to-routing-policies#knownlimitations)
   was consulted (page metadata updated 2026-11-26); no complete current
   limitation comparison or new Azure observation was performed here.

The generated Bicep was inspected by executable string/resource-boundary checks,
**not compiled, ARM-validated, what-if tested or deployed**. Reviewed target IDs
are synthetic and never taken from an Azure capture. Full native/collector/ZIP
evidence preservation, UI paths and cloud behavior remain independent gates in
[the functionality-testing protocol](../../docs/functionality-testing.md) and
[the prior December live qualification](../2026-12-vwan/README.md).
