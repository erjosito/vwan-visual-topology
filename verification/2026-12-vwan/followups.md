# VWAN qualification follow-ups

Date: 2026-12-15. Baseline: merged `08cc394a49c894604d188f9db35fb7a839c79451`,
application 0.20.3, current unified engine `2026.12.13.3`.
The [original report](README.md) and its hashed captures remain historical and
unchanged. This document distinguishes completed local qualification from
pending live work; it does not extend the earlier Azure lab's scope.

## Connected MCP identity

The actual parent session's app-managed `azure-network-simulator` connection
now returns:

| Property | Observed value |
|---|---|
| Engine | `2026.12.13.3` |
| Modes | `["full"]` |
| Native topology | `full: 2` |
| Current contract | `2` |
| Accepted contracts | `[1, 2]` |

`get_schema` succeeded against the same connection. A synthetic native v2
topology with one bare hub and two attached, subnet-free VNets was validated
using an explicit engine pin and contract 2. A separate `evaluate` request
returned `satisfied` for all three explicit goals:

- Hub Default table contains `10.81.0.0/16`.
- The same table does not contain unadvertised `10.99.0.0/16`.
- Owned `10.81.0.4` and `10.82.0.4` VNet endpoints have modeled forward/reply
  connectivity.

Both jobs returned `complete`, no errors or limitations, and revision
`v1-ae16b55b`. Their retained job slots were released. These are synthetic
current-engine checks, not Azure packet evidence or a claim that the connected
tool previously used the current engine.

A separate freshly created child worktree initially failed MCP initialization
with `MODULE_NOT_FOUND` because its platform bundle did not exist. Restoring
its locked dependencies and building `platform-dist/mcp.cjs` allowed a fresh
stdio SDK connection to verify the current engine, all 13 tools, schemas and
retired-mode rejection. That child's already-failed app connection did not
refresh automatically. This fresh-worktree limitation is distinct from the
now-functioning parent connection; see the existing setup/restart instructions
in [PLATFORM.md](../../PLATFORM.md). No server was enabled, permission granted,
global registration changed or unrelated process terminated.

## Independent required and forbidden route evidence

The new [matrix CLI](../wan-route-matrix.ts) takes an admitted capture, explicit
original hub/table/prefix requirements and a mandatory evaluation timestamp.
It hashes both inputs and independently grades captured Azure tables and the
current native model. It does not derive expected routes from the observed
routes or present an unassessed requirement as a pass.

The untouched `evidence/isolated-v2.json` capture is exercised by
`src/azure-net/wan-route-assertions.test.ts`:

| Scope | Required prefixes | Forbidden prefixes | Observed satisfied | Model satisfied |
|---|---:|---:|---:|---:|
| Two hubs, Red and Blue tables in each | 8 | 8 | 16 | 16 |

Every active color table must contain the two same-color prefixes and must
exclude the two other-color prefixes. Adding a forbidden Blue prefix to a
Red snapshot produces a violation even with an unmapped next hop. The empty
unused Default snapshots are not graded as successful isolation.

The actual bundled CLI was also executed against the retained capture. The
complete explicit matrix returned exit 0. Reversing one expectation returned
exit 1; evaluating after the freshness window returned exit 2 with unassessed
observations, not a pass. Regression cases cover incomplete inventory,
missing/ambiguous ownership and snapshots, denied/failed/truncated/unsupported
tables, warnings, invalid/unsupported prefixes, future timestamps and the
inclusive 24-hour boundary.

These are **exact-prefix** requirements. Absence of one route does not exclude
forwarding through covering or more-specific routes, nor establish firewall
policy enforcement. The [testing protocol](../../docs/functionality-testing.md)
documents the independent directional-flow and data-plane evidence needed for
stronger claims.

## Output-backed blog sweep

The [blog qualification ledger](../blog-qualification/README.md) records six
screened candidates and four reproduced slices: ER/VPN HRP, independent ASPath
withdrawal/restoration snapshots, connection-static redistribution, and local
VRF propagation. It distinguishes direct printed/screenshot witnesses,
configuration-derived checks and synthetic negative controls.

The current model satisfies 36 declared route assertions. One
non-propagated-static requirement remains unassessed; one deliberate label-leak
control is violated as intended. No entire article, full corpus, timed failback
or measured traffic/security behavior is claimed reproduced. Two exporter
diagnostic defects are tracked separately in the ledger; broad hybrid/custom
routing reconstruction remains intentional missing scope rather than a
successful lossless round trip.

## Extended local qualification and blocked live scope

The [extended qualification report](../2026-12-vwan-extended/README.md)
retains five authored scenarios, full candidate tables, historical replay
matrices, compiled starter evidence and a priced but unapproved bootstrap plan.
All 31 authored route/inspection assertions are satisfied. Competing ER/VPN
candidates are witnessed under ExpressRoute preference; competition under VPN
and ASPath remains explicitly unassessed because the opposing hub candidate
disappears during model convergence. The harness therefore exits 2.

Exact routing-intent-edited export remains blocked for attachment context; a
separate supported six-resource starter compiles without claiming a lossless
hybrid export. Historical default and color observations each pass their
independent required/forbidden matrices at the recorded capture time.

No new live hybrid qualification ran. The concrete private-access bootstrap
approval was unanswered, so no resources, permissions or provider products
were created and no cleanup deletion was needed. Full ER purchase also
requires a supported MCR-side advertiser and independently retained competing
source advertisements, not merely an expected hub winner.
