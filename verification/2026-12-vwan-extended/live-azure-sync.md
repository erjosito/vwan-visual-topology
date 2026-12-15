# Live Azure capture and hybrid comparison

## Result and boundary

The actual Windows and web workflows each compared all five captured hub routes:
**5 matched, 0 different, 0 unassessed**. Windows also exported and explicitly
replayed its issue ZIP, preserving the imported topology. These are actual
live-collection and captured-table agreement results, **not post-reset
steady-state qualification**. The captures overlapped the BGP reset campaign,
including possible stale routes, and no completed post-recovery stability window
brackets them. Remaining qualification is tracked in
[#650](https://github.com/erjosito/vwan-visual-topology/issues/650).

The tested local build is app **0.20.5** / engine **2026.12.15.1** at
`49268045296782d0f4305eb68b33d260d0369ed4`, incorporating the selected-subnet
ER support from main. This was not a signed installer, Store submission or
production release. Exact artifact and private-receipt hashes are in
[`evidence/azure-sync-workflow.json`](evidence/azure-sync-workflow.json).
Historical `live-control-plane.md` and its evidence remain unchanged.

## What actually ran

Windows used the real Electron renderer, preload, local Azure CLI broker and
shipped WAN collector against the explicitly selected subscription and WAN.
The scope checkbox was checked, collection completed, the model was unchanged,
and consent reset. The downloaded issue ZIP contained `manifest.json`,
`topology.json`, `evidence.json`, `report.json` and `issue.md`. Replay required
explicit replacement acknowledgment and restored the same topology.

Unattended Windows UI Automation could not interact with the native confirmation
dialog. A private test adapter answered **only the exact authorized read-only
collection dialog**. Broker, CLI, collector and Azure responses were not mocked.
**Interactive native-dialog interaction remains unverified**; no production
approval or security behavior was changed.

The real web UI kept direct Azure collection disabled. It downloaded
**Download WAN collector**, verified its hash against the reviewed source,
executed that exact PowerShell script locally, and compared the resulting file
without replacing the model. The generic collector download is the classical
network collector, not the WAN collector. The Windows `RemoteSigned` policy was
preserved: only the exact hash-reviewed downloaded script was unblocked.
Both renderer runs recorded zero page errors.

## Independent model and observed routes

The deliberately imported model came from the actual structural WAN capture
plus independently sourced **external-device configuration**: the owned Google
router's custom advertisements/ASN/peer ASN, and the successfully applied owned
BIRD configuration and its source hash. It did not derive advertisements,
origins or prepends from selected Azure routes. Provenance was retained as
configuration, not relabeled runtime evidence. Original collector output was
kept separately and unchanged.

| Synthetic prefix | Captured next-hop type | Captured AS path |
|---|---|---|
| 172.30.100.0/24 | ExpressRouteGateway | 12076-133937-16550 |
| 172.30.101.0/24 | ExpressRouteGateway | 12076-133937-16550 |
| 172.30.102.0/24 | VPN_S2S_Gateway | 65020 |
| 10.91.0.0/16 | Virtual Network Connection | Empty |
| 10.92.0.0/16 | Virtual Network Connection | Empty |

The complete observed Default table did not contain the never-advertised
`172.30.199.0/24` control. The app's comparison does not infer general route
absence from this observation. The fresh run did not qualify VPN/ASPath
preference transitions, withdrawal/restoration, routing intent, vendor internals,
data-plane delivery, throughput or elapsed convergence.

## Reset findings and fixes

Two live-discovered harness incompatibilities consumed the bounded active
window. The installed CLI could not derive `--path` when the circuit was passed
through `--ids`. Explicit resource-group/name/subscription/peering/path arguments
returned the real final peer summaries.

Each summary included two Azure-internal ASN65515 neighbors and the external
customer neighbor. Requiring every row to go down masked the actual external
reset. Retained primary/secondary summaries show the exact customer in
`Connect` at four observations from 21:46:35Z through 21:50:13Z. Offline correction
used the independently retained original peering ASN and corresponding /30;
it did not rewrite the original failed interpretation or create new live
evidence. The helper now rejects missing/ambiguous customer scope and ignores
unrelated internal neighbors for this decision. Focused regressions cover both
incompatibilities.

The BIRD `azure` adjacency was disabled/re-enabled at 21:39:26Z. ER restoration
was submitted in `finally` at 21:53:12Z after the original work budget stopped
polling. Submission is not a recovered-session witness. No three unchanged
post-recovery hub snapshots spanning 60 seconds with both advertisers' fresh
runtime evidence completed; neither source configuration nor the five UI
matches substitutes for that requirement.

## Ownership and cleanup

Only creation-proven task resources were in scope: one Azure WAN/hub/two empty
spokes/ER and VPN gateways/circuit, one minimum Linux relay/BGP speaker, one MCR,
two Azure VXCs, one Google VXC, and a fresh Google project/router/attachment.
There were no Google VMs, spoke/test VMs or Firewall resources.

The teardown marker was written at 21:49:25Z, leaving over 60 minutes before the
unchanged 22:50:10Z relay deadline. Further live qualification was explicitly
closed. Mandatory in-flight ER restoration continued as part of teardown.
The unchanged base cleanup deadline was 00:19:06Z. No paid rerun or release was
authorized. Final independently observed cleanup states and times are recorded
in the accompanying evidence; submission alone is never reported as absence.
The paid VM was absent by 22:30:10Z; relay group and owned vault attachment
absence were verified at 22:35:02Z, within the original two-hour deadline.
The shared vault's original security configuration and pre-existing connections
were preserved, and no new role assignments were created. An initially
unledgered generated NSG was reconciled only after independent evidence proved
its new creation, earlier absence and exclusive attachment/backlink to the exact
owned PE subnet; matching tags alone did not authorize deletion.
All four provider products were independently terminal by 22:25:44Z.
Google attachment absence and the fresh project's deletion request were
verified at 21:51:27Z; recoverable project deletion is not final purge or invoice
proof. Azure base-group absence was independently verified at 23:01:08Z, within
its original four-hour deadline. Both owned Azure groups are absent, all four
provider products are terminal, and no active task-owned resource residual
remains; Google's recoverable project deletion remains explicitly distinguished
from final purge.

Raw identities, account prices, pairing keys, original captures, screenshots and
ZIP contents remain in the private evidence directory.
