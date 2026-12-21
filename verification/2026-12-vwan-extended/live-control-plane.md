# Live hybrid VWAN control-plane qualification

Date: **2026-12-15**. Tested application **0.20.3**, native platform engine
**2026.12.13.3**, contract **2**, native topology v2.
This follows the [original local/quote-only checkpoint](README.md).

**The live baseline met all six observed exact-prefix requirements.**
VPN preference selected VPN with independently observed ER and VPN advertisers.
ASPath selected VPN, and ER-only withdrawal/restoration removed/restored the
intended exact prefix while retaining the other positive and negative controls.
These are control-plane observations, not packet-delivery measurements.

## Deployed topology

```mermaid
flowchart LR
  G["Google Cloud Router ASN16550<br/>common + ER-only"] --- P["50-Mbps Partner attachment<br/>no Google compute"]
  P --- M["Megaport MCR 1 Gbps<br/>No Minimum Term"]
  M --- E["Two 50-Mbps Azure VXCs<br/>Stockholm ExpressRoute circuit"]
  E --- H["Sweden Central Standard WAN hub<br/>ER + VPN gateways"]
  V["One Azure B2ts_v2 relay/speaker<br/>BIRD ASN65020 + StrongSwan<br/>common + VPN-only"] --- H
  H --- A["Empty spoke A<br/>10.91.0.0/16"]
  H --- B["Empty spoke B<br/>10.92.0.0/16"]
```

Google used a fresh project, custom VPC, Cloud Router and minimum 50-Mbps
Partner Interconnect attachment in `europe-north1`. Its compatible provider
port and the MCR were in Frankfurt. There were **zero Google compute
instances** and no Azure spoke/test VMs. The sole Azure relay also supplied
the independent VPN advertiser. Narrow IPsec selectors carried BGP only.

The Azure hub had minimum routing infrastructure capacity two; ER and VPN
gateway scale one. An empty hub Firewall and policy provisioned successfully
in parallel, but **routing intent was never enabled**. That optional phase
was not assessed once teardown reserve was reached. No Firewall rules,
logging workspace, application endpoint or packet probes were created.

## Fresh observations

| Phase | Observed result | Evidence boundary |
|---|---|---|
| Shipped collector baseline, 17:58:33Z | Complete capture; one hub, two spoke connections; **6/6 observed requirements satisfied** | Five required exact prefixes and one forbidden exact prefix in the owned default table |
| ExpressRoute preference | Common route selected ER with hub path `12076-133937-16550`; VPN-only route retained | Actual source observations have their own timestamps, not a simultaneous capture |
| VPN preference, 18:08:38Z | Common route selected `VPN_S2S_Gateway`; all route controls retained | BIRD/IPsec witness at 18:07:57Z and Google runtime peer/advertisements at 18:08:10Z |
| ASPath, 18:14:14Z | Common route selected `VPN_S2S_Gateway`; all route controls retained | Google witness 18:10:10Z; VPN witness predates this transition; no continuous-session or simultaneous-competition claim |
| ER-only withdrawal, 18:15:52Z | ER-only absent; common, VPN-only and both spoke prefixes present; negative control absent | Google runtime peer remained UP and advertised only common at 18:15:37Z |
| ER-only restoration, 18:16:49Z | ER-only returned; all other positive/negative controls retained | Google runtime peer UP with both prefixes at 18:16:23Z |

The controls were common `172.30.100.0/24`, ER-only `172.30.101.0/24`,
VPN-only `172.30.102.0/24`, both spoke /16s, and never-advertised
`172.30.199.0/24`. Withdrawal changed only Google's ER-only advertisement.
Every graded table was nonempty; absence in an empty/missing table was not
counted as isolation.

BIRD reported BGP Established and exported common plus VPN-only; StrongSwan
reported an established IPsec SA. Google `getRouterStatus` reported an UP
peer and the actual advertised prefixes. Source configuration alone was
not substituted for these runtime witnesses.

Both MSEE path reads under ASPath returned common and ER-only with customer
ingress path `133937 16550`. The MCR diagnostics request returned **JSON
null**, not route rows. Its original receipt reported transport completion,
but supplies **no MCR learned/advertised route witness**. The helper now
classifies future null responses explicitly as unavailable.

## Observation versus simulation

The current structural import of the actual collector capture produced
**0 satisfied, 0 violated, 6 not assessed** model requirements. The collector
does not reconstruct the branch advertisement/connectivity inventory needed
for those modeled assertions. The independent observed side was
**6 satisfied, 0 violated, 0 not assessed**. Its diagnostic exit code 2
preserves this distinction rather than treating unknowns as success.

A separate **explicitly declared**, not imported, model used the actual
source ASNs and observed MSEE prepend. Its six exact-prefix assertions
passed for each of ExpressRoute, VPN and ASPath: **18/18**. Its selected
transport matched the observed selections.

The exact declared-model requests and native results are preserved for
[ExpressRoute](evidence/native-live-ExpressRoute-request.json)
([result](evidence/native-live-ExpressRoute-result.json)),
[VPN](evidence/native-live-VPN-request.json)
([result](evidence/native-live-VPN-result.json)) and
[ASPath](evidence/native-live-ASPath-request.json)
([result](evidence/native-live-ASPath-result.json)).
Their workload subnets are authored scaffolding, not deployed resources.
These requests were validated and replayed against the live-used native
service bundle; all serialized assessments and hub tables matched the
saved results. The six assertions check route presence/absence, not
continuous source competition or packet delivery.

That declared model still loses the opposing ER **hub candidate** under
VPN/ASPath: its MSEE RIB prefers normalized Azure-export `[12076]` over
original ER `[12076,133937,16550]`. Azure circuit `list-route-tables` is a
customer-ingress view, not proof of the complete internal selected MSEE
RIB. Consequently this is an **unresolved model/internal-coverage
limitation**, not a diagnosed live Azure defect. No production routing
change was made from that comparison.

Routing intent, post-intent connection tables, Firewall enforcement,
packet delivery, failure convergence duration and continuous source-session
coverage remain **not assessed**. The user requested control-plane testing
only. This run does not resolve the separate export issues
[#641](https://github.com/erjosito/vwan-visual-topology/issues/641) and
[#642](https://github.com/erjosito/vwan-visual-topology/issues/642).

## Operational corrections and reproducibility

The [execution guide](control-plane-execution.md) documents the exact helper
entry points and prerequisites. Creation ledgers precede mutations; private
provider inputs/results use encrypted protected guest transport. The helper
tests cover ownership, explicit subscriptions, external dependency release,
No Minimum Term orders, uncertain buys and independently verified cleanup.
All **66 focused offline tests passed**, and both Bicep stages compiled
without deployment during the final checks.

Actual service responses required three corrections: enable BGP on the VPN
link rather than the deprecated parent property; consume the final
asynchronous effective-route result rather than the initial POST response;
submit preference changes once using boolean-valued `--no-wait true`, then
independently reconcile the completed hub state. A client timeout is not
evidence that the server mutation failed and must not trigger a blind replay.

Google attachment inventory uses a regional filter, not unsupported
`--regions`. Provider teardown batches the owned VXC cancellations, waits
for independent terminal/404 states and only then cancels the MCR. An
already-deleting ER connection is observed rather than deleted again.
Unrelated VPN deletion is not serialized ahead of provider release.

## Commercial and cleanup boundaries

Exactly four provider products were bought: one MCR, two Azure VXCs and one
Google VXC. Actual product readbacks confirmed `contractTermMonths=1`
(**No Minimum Term**, not a one-month commitment). Orders explicitly
requested `autoRenewTerm=false`; omitted response fields are not an echo
of that setting, and no response reported renewal enabled.

Account-effective rates and price receipts remain private. An initial
Google-link validation was rejected by the agent's low ceiling without a
purchase. A later exact-payload validation and purchase used a higher private
ceiling under the user's existing authorization. The original 730-hour
indicative allocation assumption was subsequently corrected to the
[documented 28-day cycle](https://docs.megaport.com/finance/billing-details/);
the purchased rate also met the corrected ceiling. Historical receipts were
not rewritten. Neither ceiling nor proration is an invoice guarantee.

The [sanitized receipt](evidence/live-control-plane.json) records actual
source/route observations and independently verified cleanup outcomes.
Its [SHA-256 inventory](evidence/live-control-plane.SHA256SUMS.json) covers the
receipt, declared-model requests/results and this report separately from
the frozen older evidence.
Only creation-proven task resources are eligible for removal. Azure ER
connection/private peering and Google attachment release precede owned
VXC/MCR termination; provider termination precedes deletion of the protected
relay and remaining Azure group. Shared-vault configuration and pre-existing
connections must remain unchanged.

Google attachment absence and project `DELETE_REQUESTED` are distinct:
the latter is recoverable project deletion, not proof of final purge or
final billing settlement. Cleanup deadlines are reported from original
timestamps and are never extended to obtain a passing receipt.

Both owned Azure groups are independently absent; base-group deletion
completed at **19:17:40Z**, within its original four-hour deadline. All four
provider products independently returned terminal/404 states. The Google
attachment is absent and project deletion was requested. The shared vault's
configuration and pre-existing connections were preserved.

**The relay exceeded its original two-hour deletion deadline by 20 minutes.**
Deletion was verified at **19:04:30Z**, versus the original **18:44:29Z**
deadline. The cleanup
reserve proved insufficient for ER dependency release, provider terminal
readbacks and a managed-command capacity failure. Only required teardown
continued; the original deadline was not changed. The actual completion time
and failed timing flag are retained in the receipt.

At the [documented 25 Managed Run Command limit](https://learn.microsoft.com/en-us/azure/virtual-machines/run-command-overview),
a completed read-only provider inspection's replacement PUT returned
`BadRequest`. Reclaiming eight creation-ledgered, already-cleared commands
allowed the protected replacement to succeed. Its unavailable read-only
receipt was re-observed; **no purchase or VXC cancellation was replayed**.
The helpers now reserve command capacity and preserve unknown/uncleared
commands and every private purchase/cancellation receipt. Future scheduling
must reserve observed teardown time plus margin; the mutation-time guard is
not a guarantee that asynchronous deletion will finish within the deadline.

The unknown-resource cleanup guard also stopped on an NSG added by
subscription automation. An independently retrieved HTTP Created activity
event after lab creation, matching ownership tags, and its exclusive
attachment to the owned private-endpoint subnet established that it was
new lab infrastructure, not a pre-existing shared resource. Only then was
it added to the private creation ledger. The guard was not bypassed or relaxed.

The receipt intentionally omits cloud/account identifiers, endpoint IPs,
pairing/service keys, PSKs, tokens and account-specific prices. Raw captures,
source outputs, order receipts and creation ledgers remain in the private
task evidence directory. Frozen older captures and their hashes are unchanged.
