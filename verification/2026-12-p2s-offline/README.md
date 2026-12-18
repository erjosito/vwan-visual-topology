# Offline clarification of the seven issue 282 RIB rows

This is a **new, derived assessment**, not a rerun of Azure or a change to the
[original live qualification](../2026-12-p2s-interwan/README.md).
That report remains app **0.20.7**, source
`053c2789b2defdb75f64f40fc8feffaf29cf6a31`, with **0 matched / 0 different /
7 unknown** captured-RIB comparisons. Its forwarding witnesses, sequential
workload boundary, cleanup receipts and exclusions are unchanged.

The current native model and conservative configuration-backed comparator
clarify **5 exact-prefix next-hop identities, 0 differences, and 2 unknown
next-hop identities with address coverage only**. None of these are new live
forwarding measurements. Exact here means the comparison's logical selected
next-hop identity, not physical instance identity or equality of every RIB
attribute.

## What changed in the derived inputs

[fixture.ts](fixture.ts) reads the immutable original archive. It creates a new
federation in memory, using only configuration artifacts under
`interwan-stable-10`:

- `s2s-a.json`, `s2s-b.json`, `site-remote-a.json`, `site-remote-b.json` establish
  original gateway/site/link ownership, both endpoint sets, static controls,
  provisioning, default-table routing and directional site prefixes.
- `p2s-gateway.json` explicitly records `properties.vpnGatewayScaleUnit: 1`,
  which is projected onto that same captured logical gateway. No scale or
  physical instance name is inferred from route rows.
- `scope.json` supplies the configuration-snapshot completion timestamp.

The [assessment](assessment.json) retains the full static supplement, source
references, exact normalized archive hash, replay source revision/tree,
P2S scale projection, selected model routes and every comparison row/blocker.
The untouched observed rows are **never** simulator input. Both independently
configured static directions must agree with the explicit `interWanVpns`
exports before imported hub scope can be assessed.

The old collector's blanket single-BGP-link limitation was not seven separate
routing defects. Static configuration now has its own bounded import path:
the two remote `vpnSiteLinks`/`vpnLinkConnections` identify the other logical
gateway through its two public endpoints. This does not claim two physical
gateways or a specific count of active per-link tunnels.

## Row-by-row result

All rows are in the original hub's `defaultRouteTable`. `s2s-a` and `s2s-b`
below are the actual observed local gateway labels.

| Hub | Observed prefix | Observed next hop/type | Derived assessment |
|---|---|---|---|
| A | `172.27.40.0/25` | `s2s-a`, `VPN_S2S_Gateway` | Unknown identity; address-coverage-only |
| A | `172.27.40.128/25` | `s2s-a`, `VPN_S2S_Gateway` | Unknown identity; address-coverage-only |
| A | `10.243.1.0/24` | `s2s-a`, `VPN_S2S_Gateway` | Exact static inter-WAN identity to B |
| A | `10.242.1.0/24` | Local Virtual Network Connection | Exact original VNet identity |
| B | `10.243.1.0/24` | Remote-sequential Virtual Network Connection | Exact original VNet identity |
| B | `10.242.1.0/24` | `s2s-b`, `VPN_S2S_Gateway` | Exact static inter-WAN identity to A |
| B | `172.27.40.0/24` | `s2s-b`, `VPN_S2S_Gateway` | Exact static directional pool-summary identity to A |

Native P2S modeling now derives the two local `/25` halves while retaining the
original logical gateway/configuration/pool provenance. Its remote `/24`
summary requires both halves, common original ownership, complete source-table
coverage and explicit directional export coverage. This is separate from the
collector/comparator change.

The replay requires merged native dependency
[`afe22f42f8acb2a61a2ebeacfda6a50ff1476738`](https://github.com/erjosito/vwan-visual-topology/commit/afe22f42f8acb2a61a2ebeacfda6a50ff1476738)
([PR 666](https://github.com/erjosito/vwan-visual-topology/pull/666)) in its
source ancestry; this is not a replay of the old unsplit engine.

For A's two pool rows, the prefixes exactly partition the independently
configured `/24`, and the model also selects its two halves. But Azure's
retained selected-route response labels these rows with the **S2S** gateway,
not the captured P2S gateway/configuration. No original route-row attribute
identifies an HA instance. Prefix equality does not prove that identity.
Consequently these two rows are not counted as matches or differences, and
the tool reports their remaining mapping/provenance blockers individually.

## What remains unassessed

No further offline configuration can prove why that historical API response
used the S2S label for local P2S pool halves. An authoritative explanation of
that API field's P2S semantics, or a separately retained original P2S-specific
route-origin/instance witness, is needed before defining a safe normalization.
A future narrow read-only live collection could test that explanation; it
cannot manufacture missing historical instance attribution. A blanket
S2S-to-P2S relabeling would erase this uncertainty and is deliberately absent.

Collector changes are qualified with offline ARM fixtures, including explicit
high/invalid P2S scale and original strict BGP cases; they have not received a
new live collector qualification. Static support is deliberately limited to
two logical gateways, one connection each, one or two static links, successful
provisioning and captured default association/propagation. Arbitrary static
branches, custom tables, route maps, NAT, BGP multi-link and multi-pair P2S
allocation are not generalized by this evidence.

## Reproduce without Azure

Use the source revision recorded in `assessment.json`, or a later
documentation-only revision with the same `src` tree and replay/fixture hashes.
Run from the repository root with installed project dependencies:

```powershell
$bundle = Join-Path $env:TEMP ("p2s282-offline-" + [guid]::NewGuid().ToString("N") + ".cjs")
.\node_modules\.bin\esbuild.cmd .\verification\2026-12-p2s-offline\qualify.ts `
  --bundle --platform=node --format=cjs --outfile="$bundle"
node "$bundle" check
Remove-Item -LiteralPath $bundle
```

`check` verifies historical hashes and the exact derived result. `write`
explicitly generates a new assessment at a clean committed source revision;
it never writes into the historical directory. The recorded comparison time
is used deliberately: comparing these old tables against today's clock would
correctly mark them stale.
