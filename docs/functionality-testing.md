# Evidence-based functionality testing

Use this protocol for AzNetSim qualification and later reproductions of
cloudtrooper.net posts. A passing engine test is not a live Azure qualification,
and an imported screenshot is not an executable topology.

## Pin the actual system under test

- Record the Git commit, application version, collector version, host (web or
  Electron), and MCP contract/engine version. Check MCP capabilities rather than
  assuming the connected server was rebuilt with the checkout.
- The only current provider is `full` / `azure-net`, native topology version 2.
  Legacy VWAN native JSON and retired mode links are rejected, not converted.
  `azure-vwan-capture` version 1/2 is a different format and remains importable.
- Test browser and desktop file paths independently. A passing browser test does
  not exercise Electron file association, IPC, external navigation, or its CSP.
- Use exact, bounded selectors and controlled worker counts. On Windows,
  Playwright file selectors are regular expressions; a backslash can escape a
  character rather than select a path. Basenames avoid this ambiguity.

## Keep four artifacts separate

| Artifact | Meaning | Does not establish |
|---|---|---|
| Native topology JSON | Declared simulator design and retained structural provenance | Original complete Azure inventory or live routing |
| Azure collector JSON | Allowlisted configuration plus requested observations, with section status | An Azure clone, atomic snapshot, or complete branch/security inventory |
| Reviewed Bicep starter | Explicit supported deployment slice | Lossless export or configuration of excluded resources |
| Discrepancy ZIP | Native design, original capture, observations, original report and replay context | Fresh Azure state or packet/application delivery |

Save the collector JSON and ZIP, not just native JSON. Observations and original
capture are separate from the topology document. Verify preservation after
download, import, save/reload, and ZIP replay; do not infer preservation from a
topology thumbnail or a success notification.

The [December 2026 qualification](../verification/2026-12-vwan/README.md)
exposed separate evidence loss on reload (#638). The corrected workflow stores
bounded evidence archives per workspace in the local browser/desktop profile.
Wait for saving to finish, verify full restart as well as reload, and test
missing/corrupt archives and quota denial. Failures must be visible, not presented
as evidence-bearing exports; topology-only export requires explicit consent.
Native Save As is still not a portable capture archive. Keep the collector JSON
and issue ZIP independently, and inspect downloaded payloads, not just signatures.
Record private-original and sanitized hashes separately. Normalize published
text line endings before hashing and verify the committed blobs, since Git's
CRLF/LF conversion can otherwise invalidate an apparently correct checksum.

## Azure evidence and convergence

1. Assign stable names and non-overlapping address spaces. Record all ARM IDs and
   original relationship ownership before sanitizing public evidence.
2. Save deployment validation, what-if, deployment state, and final configuration
   separately. Resource `Succeeded` is not proof that routes have converged.
   Recheck each hub after post-deployment updates, including tagging: ARM
   deployment success can precede a later `Updating` state, during which Azure
   rejects effective-route queries with `VirtualHubProvisioningStateNotSucceeded`.
3. Declare the expected table, exact prefix, selected next-hop identity, and
   independent reverse path before collecting. Poll to a bounded route condition;
   retain transient failures rather than overwriting them with the final pass.
4. Collect configuration and effective routes close together. Captures are
   non-atomic; record collection start/end and every unavailable/denied/partial
   section. An effective-route action may need permissions beyond Reader.
5. Custom tables must exist in every participating hub. Cross-hub propagation
   uses labels; an ARM table ID is local to its owning hub. Preserve label case.
6. Azure's next hop can be a connection, hub, gateway, or managed router address.
   Never invent a mapping to a modeled node just to turn unknown into match.
7. An empty table, missing observation, stale capture, or unmapped next hop is not
   successful isolation. Current WAN comparison grades comparable observed
   positive rows, not a complete expected/absent-route matrix. Evaluate explicit
   required and forbidden prefixes independently with the route matrix below.
   In the December lab, unused default tables returned empty effective snapshots
   despite explicit propagation, while active color tables had the expected
   routes. Keep this observation separate from active-table isolation; do not
   invent a default-table oracle or generalize an undocumented cause.
8. A route or modeled delivered trace is not measured packet delivery. Tests of
   routing intent, firewall enforcement, NSGs, translation, VPN and applications
   need the appropriate independent data-plane evidence.

### Explicit required and forbidden route matrix

`assessWanObservedRoutes` in `src/azure-net/wan-route-assertions.ts` grades exact
IPv4 prefix presence/absence in an explicitly owned Azure table. It is separate
from positive-row next-hop comparison and from the current model's native
`RouteRequirement` assessment. A leaked forbidden route fails even if the
remaining positive rows match or its next hop is unmapped.

Use the reusable CLI to evaluate **both** evidence channels from an admitted WAN
capture. Supply a JSON array with unique IDs, full original hub/table ARM IDs,
canonical prefixes and explicit expectations:

```json
[
  {
    "id": "red-must-not-learn-blue",
    "hubResourceId": "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/lab/providers/Microsoft.Network/virtualHubs/north",
    "tableResourceId": "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/lab/providers/Microsoft.Network/virtualHubs/north/hubRouteTables/red",
    "prefix": "10.82.0.0/16",
    "expectation": "absent"
  }
]
```

```powershell
npx esbuild verification\wan-route-matrix.ts --bundle --platform=node --format=esm --outfile="$env:TEMP\wan-route-matrix.mjs"
node "$env:TEMP\wan-route-matrix.mjs" capture.json requirements.json 2026-12-15T10:00:00Z > matrix-result.json
```

The evaluation clock is mandatory. For historical evidence, use the reviewed
original comparison time, never silently today's clock. The report hashes both
input files, records engine version and evaluation time, retains every assertion
and its independent observed/modeled outcome, and points to matching original
route row indices. Exit codes: `0` all assertions satisfied, `1` at least one
violation, `2` no violation but some assertions unassessed. Invalid input fails
explicitly. Keep reports private until original resource IDs are sanitized.

Observation grading requires one unambiguous original table snapshot, captured
hub/table ownership, a complete inventory, a complete nonempty table without
table warnings, supported prefixes and age between zero and 24 hours inclusive.
Missing, empty, denied, failed, truncated, unsupported, ambiguous and stale
evidence never passes by absence. Model completeness is independently enforced
by the existing platform evaluator. Exact-prefix absence does **not** exclude
forwarding through covering/more-specific routes and does not prove security
isolation. Add independent directional flow and data-plane checks as required.

The untouched December color capture has 16 explicit route assertions across
four active tables: eight required same-color prefixes and eight forbidden
other-color prefixes. Both captured tables and the current model satisfy them.
The empty unused default snapshots remain unassessed, not isolation passes.

## Export and replay gotchas

- Review export scope explicitly: **Classic network resources** and **Virtual WAN
  Bicep starter** are different slices. Selecting the wrong one must not silently
  omit the WAN.
- The WAN starter creates a new WAN, selected hubs and supported reviewed
  attachments/firewalls. It does not create target VNets, ER/VPN gateways,
  circuits, sites, route maps, P2S, or arbitrary custom-table configuration.
  Blocked export is not an importer failure.
- Source capture ARM IDs are evidence, not deployment authority. Supply reviewed
  target VNet/Firewall Policy IDs and separately verify existence, region, RBAC
  and address compatibility.
- Compile the exact generated Bicep and run ARM validation/what-if before
  deployment. A nonempty downloaded file is not proof of deployability.
- Test time as a dimension. Import the same ZIP immediately and after the
  observation freshness window. Preserve `report.json` independently of a
  recomputed report. Historical replay and deliberately comparing evidence
  against today's freshness policy must be distinguishable: replay uses the
  recorded comparison time; a new comparison uses the current clock.
- Test format/size bounds independently at collector, picker, importer and ZIP
  boundaries. A collector's maximum size does not establish that every consumer
  accepts the same size.
  Include 4,097-row tables, captures above 4 MB, the 10,000/table and 20,000-total
  boundaries, UTF-8 byte size and bounded expanded tuples. Check that observation
  rows are not duplicated into localStorage topology snapshots, and that the
  paged UI does not truncate exported evidence.

## Selecting blog reproductions

Only select posts with documented command output or readable screenshots of
observable results. A diagram or conceptual discussion alone is not an oracle.
The first qualification run does not itself constitute a review of the blog.

The [bounded blog import/export sweep](../verification/blog-qualification/README.md)
records six screened candidates, four representative routing slices, native v2
fixtures and checkout-backed assertions. It separates intentional Bicep exclusions,
misleading export diagnostics and unsupported/historical outcomes; it is not a
full corpus review or a new Azure traffic qualification.

The subsequent [full corpus inventory](../verification/blog-qualification/corpus.md)
screens all 193 dated public sitemap posts and links a complete per-post ledger.
It distinguishes capability-compatible routing slices, bounded enhancement
investigations, larger unsupported experiments and articles without qualifying
results. These are discovery dispositions, not additional reproduction passes.

The [subnet-peering/ER qualification](../verification/blog-qualification/subnet-er.md)
first exposed an unsupported composition despite both features existing
independently. App 0.20.4 implements its bounded classical ER case: both NIC
route sets and logical ER exports now match before/after selected-subnet scope.
Separate model-only forwarding controls preserve unselected-subnet denial;
VPN and unselected-GatewaySubnet compositions still return not assessed.
Neither passing uncertainty controls nor route matches establish live traffic
or physical BGP-session fidelity.

For each candidate, record:

| Field | Required information |
|---|---|
| Source | Canonical post URL, publication/update dates, exact output section or image |
| Input | Address spaces, regions, original resources, association/propagation, policies, gateway settings |
| Assertion | Exact prefix/table/next hop or endpoint tuple, direction and expected outcome |
| Oracle strength | CLI/API output, readable screenshot, or inference; keep inference ungraded |
| Supported slice | Current native features used, with engine limitations |
| Missing features | Configuration, import, export, model, UI, observation or data-plane gap |
| Evidence time | Blog-era behavior versus a new live observation; do not conflate them |
| Result | Match, contradiction, unsupported, or insufficient evidence, with witnesses |
| Reproduction package | Native JSON, original/sanitized capture, comparison report, commands and hashes |

Do not silently substitute static routes for BGP, direct peering for an imported
hub attachment, invented addresses for unread inventory, or route presence for a
successful ping. Partial reproduction is useful when labeled precisely.

## Cost and ownership

Use the smallest lab that distinguishes the hypotheses. Control-plane-only
checks may need no VMs. Avoid Google compute instances unless the specific
observable requires them. Megaport is only needed for a provider-side hybrid
scenario, not ordinary VNet-to-vHub routing.

Read the relevant personal knowledge notes and current official documentation
before provisioning. Keep a creation ledger, explicit subscription/project
selection, correlation tags and nonexistence checks. Never adopt a pre-existing
resource as task-owned. For authorized ephemeral cleanup, delete only
creation-proven resources, respect cross-provider dependency order, and verify
absence. Keep account identifiers, credentials, service keys, private commercial
data and unsanitized logs out of public reports.
