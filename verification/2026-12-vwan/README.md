# Unified-provider VWAN qualification

Date: December 15, 2026. Product baseline: AzNetSim **0.20.2**,
`6255ca4e99f311485d633e66a96c6b489655041e`. This change adds qualification
tools, evidence and documentation, not production behavior changes.

**Verdict:** structural import, native/file plumbing and bare-WAN deployment work,
but live capture-to-simulation fidelity is **not fully qualified**. Untouched
captures from this simple live lab make the routing matrix unassessed and block
re-export. Evidence is also lost from newly exported issue ZIPs after a full
reload. Local tests alone had not exposed these real-file workflow gaps.

## Correction follow-up

The findings and hashed `evidence/` below are the immutable **0.20.2 baseline**,
not expected behavior for the corrected runtime. The fixes for #635-#638 align
WAN/native inputs to 8 MB, retain bounded observations outside native topology
JSON, replay at recorded comparison time, correct Standard WAN VNet-transit
scope, and archive evidence per local workspace across reload/restart.
Current regressions use the untouched captures in
`src/azure-net/wan-files.test.ts`, `e2e/discrepancy-bundle.spec.ts` and
`e2e/full-hybrid-wan-files.spec.ts`; see [current contracts](../../docs/azure-files.md).
The original `qualify.ts` defect probes and `browser-probes.spec.ts` intentionally
assert the old failures and are historical diagnostics, not current acceptance
tests. The updated desktop probe asserts exact evidence preservation after a
full process restart; do not use the historical `verify-desktop` defect verdict.
No new Azure deployment is needed to exercise these fixes.

## Scope and evidence standard

Evaluate the remaining `full` / `azure-net` provider after retirement of the
standalone VWAN provider, especially Azure capture import, native save/reload,
WAN Bicep export and discrepancy replay. Keep current local regressions,
synthetic experiments, live Azure configuration and observed Azure routes
distinct. A modeled delivered trace is not a measured ping.

The connected simulator MCP advertised engine `2026.11.24.1` and retired
providers. It was not used to qualify the current engine. Qualification instead
used the current checkout's engine, built platform contract, browser and
Windows Electron host. A stale connected tool is an important test-harness
gotcha, not evidence that the retired provider still ships in the current app.

## Findings

| Finding | Evidence and consequence |
|---|---|
| Current provider still admits WAN capture formats | Native format is v2 `azure-network-topology`; Azure `azure-vwan-capture` v1/v2 and bounded federation are different supported inputs. Retired native VWAN v1 is intentionally rejected, not migrated. |
| Import is structural, not an Azure clone | Original WAN/hub/VNet identities, IPv4 spaces and supported table contexts survive. No subnets, gateways, branch advertisements, NVA sessions or firewall policy are invented. Missing IPv4 inventory rejects the import without replacing the open design. |
| WAN export is a reviewed deployment starter | New Standard WAN, selected hubs, reviewed existing-VNet attachments and the supported secured-hub slice. Target VNets, arbitrary custom tables, ER/VPN gateways, circuits, sites, P2S and route maps are not a lossless export. |
| Positive-row comparison is deliberately incomplete | Exact prefix plus supported selected next-hop identity only. Missing, stale, denied, empty, unsupported and unmapped evidence stays unknown. Route absence needs a separate assertion matrix. |
| Real Azure flag shape blocks the simple imported design | [#637](https://github.com/erjosito/vwan-visual-topology/issues/637): WAN GET omits `allowVnetToVnetTraffic`; bare hubs return branch transit false. Existing completeness gates make all baseline pairs unassessed, all eight comparison rows unknown, and default-table re-export blocked. |
| Historical replay changes as time passes | [#636](https://github.com/erjosito/vwan-visual-topology/issues/636): identical ZIP gives two matches immediately, zero matches and three unknowns at +48 hours. The original report remains preserved; recomputation uses today's clock rather than the recorded comparison time. |
| Collector and consumers have incompatible bounds | [#635](https://github.com/erjosito/vwan-visual-topology/issues/635): 8 MB/20,000 aggregate collector allowance versus 4 MB file/bundle and 4,096 nested-array admission bounds. A 1.76 MB, 4,097-row capture already fails. |
| Reload loses the separate evidence channel | [#638](https://github.com/erjosito/vwan-visual-topology/issues/638): native topology/structural route metadata survive, but the next issue ZIP lacks the original capture, observations and comparison. Verified in both browser and actual Windows native-file workflows. |

These are not reasons to flatten unsupported inputs or make stale live evidence
look fresh. Follow-up fixes need explicit bounded contracts and separate
historical/fresh comparison semantics.

## Live lab

The exact app-generated WAN Bicep is deployed into a new, creation-tracked lab
resource group after Bicep compilation, ARM validation and what-if. Four target
VNets are prerequisites, not resources silently added to the export.

```mermaid
flowchart LR
  NR["north-red<br/>10.81.0.0/16"] --- N["Sweden Central hub<br/>10.245.0.0/23<br/>HRP ExpressRoute"]
  NB["north-blue<br/>10.82.0.0/16"] --- N
  N ---|"one Standard WAN"| W["North Europe hub<br/>10.246.0.0/23<br/>HRP ASPath"]
  W --- WR["west-red<br/>10.83.0.0/16"]
  W --- WB["west-blue<br/>10.84.0.0/16"]
```

No Azure compute, NICs, public IPs, managed gateways or firewalls are needed for
this control-plane slice. No Megaport products or Google resources are needed.
VM SKU/capacity preflight is therefore inapplicable. Hub HRP settings can be
checked for configuration fidelity, but no competing ER/VPN routes exist here
to live-qualify HRP preference selection.

Live assertions:

1. Generated seven-resource starter deploys the reviewed WAN, two hubs and four
   attachments to the exact prerequisite VNet IDs.
2. Both default hub tables contain all four exact VNet prefixes after
   convergence. Shipped PowerShell v1 configuration and v2 observation
   collection both import into native v2.
3. Red/blue custom tables exist in both hubs. Connections associate with their
   color and propagate to that color and default, using labels across hubs.
   Each color table contains the two same-color prefixes and neither
   other-color prefix.
4. Imported native JSON, browser reload, Windows native file handling and ZIP
   replay preserve the actual captured evidence. Independently evaluate all
   twelve ordered VNet pairs, including each return path.

The seven-resource deployment succeeded in **29 minutes 17 seconds**. Both
default tables contained all four required prefixes. Both shipped captures were
complete, with two hubs and four VNets, and passed structural/native round-trip
checks. However, the expected routing-only matrix failed: all twelve ordered
pairs, including their return paths, were `not-assessed`. The v2 comparison was
**0 match / 0 different / 8 unknown**. The baseline v1 and v2 imports both blocked
Bicep re-export as unsupported/incompletely captured.

The v2 ZIP preserved topology, original capture and observations; immediate
offline replay reproduced the same unknown counts. Browser structural
import/reload passed with the untouched live file. The actual Windows Electron
native open, Save As/native JSON, reload, ZIP container download and reviewed
UI replay completed without HTTP(S) requests or renderer errors. However,
independent payload checks found the **post-reload Windows ZIP had no original
capture, observations or comparison**. A before/after Chromium ZIP probe
confirmed the same defect: evidence present before reload, absent afterward,
despite unchanged native topology. This is #638, not a successful evidence
retention qualification. A toast, reopened diagram or ZIP signature is not
sufficient evidence.

ARM deployment success was followed by a hub `Updating` state during
post-deployment tagging. The first effective-route query failed with
`VirtualHubProvisioningStateNotSucceeded`; the test was rerun only after both
hubs returned `Succeeded`, retaining the failed attempt. Always distinguish
deployment completion, current resource readiness and route convergence.

After custom-table association, the active red/blue tables contained exactly
their two same-color prefixes and neither other-color prefix in both hubs.
An initial extra assertion expected the now-unused default tables also to show
all four routes. Instead, their effective snapshots were empty despite
configuration retaining propagation to default by both ID and label. That
extra assumption was not an established oracle or part of the color-isolation
requirement: it was removed from the graded isolation matrix, and its failed
attempts were retained separately. The empty defaults remain an ungraded live
observation, not a diagnosed Azure defect, successful isolation, or permission
to discard data.

| Scenario | Direct Azure routing evidence | Untouched imported model |
|---|---|---|
| Default routing | Both active default tables: four required prefixes each | 12/12 ordered pairs unassessed; 0 match / 0 different / 8 unknown |
| Color isolation | Four active color tables: two required and two forbidden prefixes checked in each | 12/12 ordered pairs unassessed; 0 match / 0 different / 10 unknown, including two empty-default-table placeholders |

Both capture versions retained the exact hub regions, infrastructure prefixes,
HRP settings, VNet-to-prefix ownership and original hub attachments. The
isolated capture also retained each color association, explicit propagated
table IDs and case-preserved labels. These structural assertions passed before
the expected matrix-failure exit; they must not be conflated with routing-scope
qualification.

Azure inter-hub rows used `Remote Hub` and the remote hub ARM ID; local rows used
`Virtual Network Connection` and the connection ARM ID. The importer already
understands these identity shapes. The observed all-unknown baseline is a
completeness-gating problem, not an excuse to fabricate an IP-to-node mapping.

## Local regression evidence

| Execution | Observed result | Boundary |
|---|---|---|
| Unified engine/import/comparison/session/bundle matrix | 30 files, **630 tests passed** | Includes shared and unified WAN behavior; not a new live gateway/security qualification |
| Current platform MCP contract suite | **14 tests passed**, platform build passed | Current local build, not the stale connected server |
| WAN files/fabric/inter-WAN/discrepancy browser batch | **22 passed** | Capture import/reload, reviewed Bicep UI, ownership, federation and issue reporting |
| Retired providers/routing-matrix browser batch | **7 passed** | Retired modes/native files fail closed and unified routing remains available |
| Shipped WAN collector contract/integration script | All checks passed | P2S/ER ownership, partial/denied/malformed evidence, bounds, metadata privacy, missing extension, throttling and subprocess timeouts |
| Production build and existing Electron smoke | Passed | Real Windows Electron host, native file import, offline assets, platform parity, narrow IPC and blocked external integrations |
| New synthetic boundary browser probes | **2 passed** | Actual file-picker rejection, unchanged native design and unchanged tabs at both size and row limits |
| Untouched live-capture browser and Electron probes | Browser structural case passed; Electron UI/container case passed | Real captured file, native open/save/reload and reviewed offline ZIP; these alone did not establish payload retention |
| Actual downloaded ZIP payload checks | Browser reproduced the loss; independent Windows check failed retention | Before reload: original capture/observations present. After reload: absent, with null comparison. This is an evaluated defect, not a feature pass |

Earlier 98-test and 320-test runs overlap the 630-test run and are not added to
it. The requested CLI test filename did not match a suite; no separate CLI-suite
pass is claimed. Intentional optional-chunk fault-injection cases emitted
expected console errors while their browser assertions passed.

The local matrix covers WAN ownership, table contexts/labels, inter-hub routing,
HRP, routing intent, route maps, static attachments, ER/VPN, P2S and federation.
Only the expressly recorded live slices are newly Azure-qualified.

## Synthetic defect reproductions

`qualify.ts probe-replay` uses the real fixture, importer, engine, comparison and
ZIP functions. Only the replay clock advances by 48 hours; identical bytes and
the original serialized report are retained.

`qualify.ts probe-size` generates real-shaped, unique IPv4 /32 observation rows
without committing large fixtures:

| Shape | Compact bytes | PowerShell collector-style bytes | Outcome |
|---|---:|---:|---|
| Two tables, 6,000 rows each | 5,142,087 | 7,051,492 | Under 8 MB and 20,000 aggregate rows, but picker rejects 4 MB; importer rejects 4,096 items; original-capture bundle validation rejects |
| One business table, 4,097 rows | 1,757,305 | 2,410,019 | Under 4 MB; nested metadata array admission rejects 4,096 items |

The large bundle probe intentionally supplies admitted baseline topology and
observations with the larger original capture to isolate its independent
original-capture bound. It does not claim the larger capture successfully
imported. These are synthetic contract probes, not observed Azure route scale.

## Reproduction tools

Run from the repository root with existing development dependencies:

```powershell
$env:VWAN_EVIDENCE_DIR = 'C:\path\to\private-evidence'
npx esbuild verification\2026-12-vwan\qualify.ts --bundle --platform=node --format=esm --outfile="$env:TEMP\vwan-qualify.mjs"
node "$env:TEMP\vwan-qualify.mjs" probe-replay
node "$env:TEMP\vwan-qualify.mjs" probe-size
npx playwright test --config verification\2026-12-vwan\playwright.config.ts --grep collector-boundary
```

The optional `generate` operation requires `VWAN_SUBSCRIPTION` and emits the
exact starter, manifest and explicit reviewed target IDs. It does **not** create
resources. Do not deploy its dated names into an existing group or treat its
example subscription/name choices as authority.

`live.ps1` requires the original creation ledger, matching group correlation
tags and a successful `app-export` deployment. Its three deliberately separate
phases are `Baseline`, `ConfigureIsolation` and `Isolation`. Route polling keeps
each attempt and tests both required and forbidden prefixes. It collects using
the shipped script; it does not replace the collector with a test-only API.
Running these phases reads or changes Azure and requires lab authorization.

For collected files:

```powershell
node "$env:TEMP\vwan-qualify.mjs" capture baseline-v1.json baseline
node "$env:TEMP\vwan-qualify.mjs" capture baseline-v2.json baseline
node "$env:TEMP\vwan-qualify.mjs" capture isolated-v2.json isolation
$env:VWAN_BROWSER_CAPTURE = 'baseline-v2.json'
npx playwright test --config verification\2026-12-vwan\playwright.config.ts --grep 'live capture'
node verification\2026-12-vwan\desktop-probe.mjs
node "$env:TEMP\vwan-qualify.mjs" verify-desktop
```

The `capture` command intentionally exits nonzero when the expected modeled
matrix fails; its native JSON, comparison, flow matrix, ZIP and summary are saved
first. For this baseline, that is the recorded #637 finding, not a harness pass
or an instruction to erase capture limitations. `verify-desktop` likewise saves
its content-retention result before exiting nonzero for the #638 defect.

The live browser case is explicitly skipped without `VWAN_BROWSER_CAPTURE`; a
skip is not a qualification pass. The Electron probe uses the existing built
app and its own evidence-directory profile, never the user's app profile.

## Published reproduction evidence

| Evidence | Files |
|---|---|
| Actual starter and deployment outcome | [Generated Bicep](evidence/main.bicep), [export review](evidence/export-review.json), [deployment receipt](evidence/deployment-result.json) |
| Untouched collector structure, with identifiers sanitized | [Baseline v1](evidence/baseline-v1.json), [baseline v2](evidence/baseline-v2.json), [isolated v2](evidence/isolated-v2.json) |
| Independent Azure route assertions | [Default-table baseline](evidence/Baseline-route-checks.json), [active color isolation](evidence/Isolation-route-checks.json), [retained initial extra assumption](evidence/isolation-initial-assumptions.json) |
| Current-engine results | [Baseline summary](evidence/baseline-v2-summary.json), [isolated summary](evidence/isolated-v2-summary.json); adjacent `*-flows.json`, `*-native.json` and `*-comparison.json` contain full witnesses |
| Complete offline reproduction ZIPs | [Baseline](evidence/baseline-v2.zip), [isolation](evidence/isolated-v2.zip), generated directly from sanitized captures before ephemeral UI evidence loss |
| Real-ARM flag evidence | [Returned/requested flags and private-original hashes](evidence/transit-flag-evidence.json) |
| Host retention and synthetic defects | [Browser before/after ZIP](evidence/browser-evidence-retention.json), [Windows UI/container receipt](evidence/desktop-result.json), [Windows missing-payload check](evidence/desktop-bundle-validation.json), [clock probe](evidence/historical-replay-probe.json), [size probe](evidence/size-probe.json) |
| Sanitization and integrity | [Method and original/sanitized SHA-256 values](evidence/sanitization.json) |
| Verified task-only cleanup | [Generated deletion and resource-group absence receipt](evidence/cleanup.json) |

Real subscription and tenant UUIDs were consistently replaced before
regenerating native IDs, comparisons and complete ZIPs. The original-to-synthetic
map is not published. Private source captures, raw ARM responses and actual
desktop downloads remain private; the public ZIPs are explicitly regenerated
offline witnesses, not falsely labeled byte-identical Windows downloads.
The deployment receipt describes the real execution; public target IDs are
non-deployable examples until replaced with newly reviewed resources.

## Cleanup

The creation ledger, group correlation tags and exact resource allowlist were
verified before deleting the task group and its seven listed top-level
resources. Deletion was requested at **2026-12-15 09:09:23 UTC**; the bounded
wait completed and an independent `az group exists` check returned false at
**2026-12-15 09:29:57 UTC**. The generated [receipt](evidence/cleanup.json)
records verified absence. No pre-existing resources were changed, and no Azure
compute, Megaport products or Google resources were created.

## Later blog exercise and unqualified areas

Use the [functionality-testing protocol](../../docs/functionality-testing.md).
Only select cloudtrooper.net posts with actual documented command output or
readable result screenshots; a topology diagram alone is insufficient.
Record exact source sections, observable assertions, source date, supported
slice, missing model/import/export/observation capabilities, and independent
forward/return witnesses. The blog review has **not** begun in this task.

This lab does not qualify packets, application delivery, firewall/NSG policy,
NAT, managed ER/VPN/P2S sessions, route-map upgrade behavior, provider redundancy,
gateway convergence or Megaport/Google connectivity. Local support tests and
previous qualifications are not substituted for new live evidence.

Public evidence must replace account identifiers consistently **before**
regenerating native IDs and ZIPs. Retain private originals and hashes; never
publish credentials, service keys, private vault material or account inventory.
Cleanup must match the creation ledger and verify resource-group absence.
