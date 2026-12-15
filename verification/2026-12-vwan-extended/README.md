# Extended VWAN qualification: local evidence and bounded quote bootstrap

## Subsequent live control-plane qualification

A later, explicitly authorized run on **2026-12-15** deployed independent
Azure VPN and Google-to-Megaport ExpressRoute advertisers. The
[live control-plane report](live-control-plane.md) separates freshly observed
routes from imported-model unknowns and explicitly declared model assertions.
It covers route preference and ER-only withdrawal/restoration, not packet
delivery or Firewall enforcement. Google used **no compute instances**.

The original checkpoint below and its frozen evidence remain historical;
the live report does not retrospectively upgrade their scope or results.

## Original local/quote-only checkpoint

Date: 2026-12-15. Application: **0.20.3**, native platform engine
**2026.12.13.3**, contract **2**, `full` / native topology v2.
The [summary](evidence/summary.json) pins the tested source revision and hashes
the actual locally built service bundle and build-input inventory.

**At this original checkpoint, no new live ER, VPN, routing-intent, firewall
or competing-route HRP qualification was performed.** The initial qualification stopped at an
unapproved bootstrap gate without creating resources. After direct approval,
a subsequent quote-only bootstrap verified VM allocation, private credential
access, account-effective Megaport quotes and owned cleanup. Its
[separate receipt](evidence/approved-bootstrap.json) does not turn the initial
historical captures or local routing assertions into a passing hybrid cloud test.

## What actually ran

| Evidence class | Result | Boundary |
|---|---|---|
| Current native platform, five authored scenarios | **31/31** explicit route/inspection assertions satisfied | Synthetic declared topology, not an imported or deployed hybrid network |
| Additional HRP competition witnesses | ExpressRoute retains both transports; **VPN and ASPath remain unassessed** | Correct-looking winner is insufficient when the opposing candidate disappeared |
| Historical default-table capture | **10/10** observed and modeled exact-prefix requirements satisfied: 8 present, 2 absent | Replayed at original capture time, not freshly collected |
| Historical color-table capture | **16/16** observed and modeled requirements satisfied: 8 present, 8 absent | Empty unused defaults excluded, not counted as isolation |
| Synthetic ER/VPN gateway marker added to historical capture in memory | No branch connectivity reconstructed; asserted branch absence **not assessed** | Expected structural-import boundary, not a new live collector result |
| Exact authored topology after the routing-intent editor | WAN export explicitly blocked for association/propagation context | Context was not deleted to obtain a false export pass |
| Independent supported secured-hub starter | Six resource instances; actual Bicep compiles | No ARM validation, what-if, deployment, full hybrid round trip or firewall-policy export |

The [validation receipt](evidence/validation.json) records the current build,
standalone harness type check, targeted regression results and separate
observed/model CLI runs (**60 targeted regression tests passed**).
The [SHA-256 inventory](evidence/SHA256SUMS.json) covers the published evidence
after LF normalization. The diagnostic harness exits **2** because two
competition checks remain unassessed; that is intentional visibility, not an
ignored validation failure.

### The authored HRP limitation

The native fixture has two original sites advertising `172.30.100.0/24`,
ER-only `172.30.101.0/24`, VPN-only `172.30.102.0/24`, and two spokes
`10.91.0.0/16` / `10.92.0.0/16`. `172.30.199.0/24` is never advertised.
With ExpressRoute preference, the hub retains ER `[12076,65010]` and VPN
`[65020]` candidates and selects ER. With VPN/ASPath preference, the converged
MSEE RIB instead prefers the hub-exported VPN transit route `[12076]` over
the ER site's `[12076,65010]`; the hub then retains only the VPN candidate.

The selected protocol matches the intended setting, but those last two states
do not independently prove selection between competing hub routes. The exact
[VPN request](evidence/hrp-VPN-request.json),
[full result](evidence/hrp-VPN-result.json) and corresponding ASPath files
retain original identities, selected/non-selected MSEE rows, all hub tables and
coverage. This is an observed **model** behavior, not a diagnosed live Azure
defect. No production behavior was changed to conceal it.

The routing-intent scenario separately requires both directions of the declared
spoke-to-spoke flow to traverse the owned hub firewall. This proves a modeled
inspection waypoint only, not Firewall Policy allow/deny or measured delivery.

## Read-only prerequisites and cost

The mandatory narrow AzureNetworking vault preflight covered the vault
instructions/index, relevant Virtual WAN sections, Megaport purchasing/private
access notes and the earlier ExpressRoute lab. Current public Microsoft Learn,
Megaport documentation and live read-only Azure evidence were checked. Private
vault content and raw account inventory are not published.

The coordinator verified the target subscription against the original lab's
retained creation ledger, rather than inferring it from an active CLI account.
The initial [read-only receipt](evidence/read-only-preflight.json) establishes:

- The proposed new task group was absent before and after the probes.
- The shared vault has public access disabled, no private endpoint connections,
  and matching before/after network-configuration hashes.
- A **metadata-only** secret-version request returns `ForbiddenByConnection`.
  This is a network-path gate, not evidence of failed authentication. No secret
  values were requested. Public access or shared policy was not weakened.
- Sweden Central `Standard_B2ts_v2` passes the catalog/restriction gate.
  Live capacity validation was **not run**: it needs an approved task group.
  No manifest or deployment was generated from a catalog-only assumption.

The [public price receipt](evidence/public-bootstrap-prices.json) contains exact
Retail Prices API filters, meter identities, units and retrieval time:
VM **$0.0108/hour**, Standard IPv4 PIP **$0.005/hour**, Standard private endpoint
**$0.01/hour**, and E4 LRS Standard SSD **$2.40/month**. Two hours' fixed-resource
estimate is **$0.058175**, assuming 730-hour disk proration, before traffic,
operations, Key Vault requests, tax and deletion timing. This is not an
account-effective quote.

The **initially unapproved** bootstrap proposal was a two-hour / **US$5** agent-enforced
spend boundary: one tagged task group, VNet with VM/PE subnets, Ubuntu 22.04
B2ts_v2 branch VM with a 30-GB non-shared Standard SSD OS disk, NIC, Standard
PIP, NSG without public SSH ingress, and one vault PE/generated NIC plus its
exact connection approval. This size anticipates BIRD/StrongSwan branch reuse;
no SKU upgrade is authorized by catalog availability alone. Managed Run Command
and TLS-validated `curl --resolve` avoid public SSH and private DNS-zone changes.
Use existing authorized vault identity with protected short-lived parameters;
no new vault RBAC grant was proposed.

This boundary is **not a provider-enforced billing cap**. Cleanup must begin
early enough to meet it. If access, effective pricing or later approval cannot
be obtained, delete only creation-proven bootstrap resources and the exact
created vault attachment. Do not retain paid bootstrap infrastructure while
waiting indefinitely for another approval.

## Frozen live execution requirements, pending approval

This is a test contract and candidate scope, **not approved deployment IaC**.
The subsequent bootstrap completed the VM capacity, private-access and
account-effective quote prerequisites. The full priced plan and independently
observable ER advertiser remain separate gates.

Candidate full scope: one Standard WAN/Sweden Central hub, two spoke VNets and
connections, minimum-scale vWAN ER and S2S VPN gateways, one 50-Mbps Standard
metered ER circuit, one BGP VPN site/link/connection, Azure Firewall Standard
and owned policy/rule collection, the branch VM and one minimal owned spoke
endpoint VM, and a PAYG Log Analytics workspace/diagnostic setting for correlated
Firewall network-rule evidence. The second VM needs its own cheapest viable
SKU/capacity preflight; it is not automatically B2ts_v2.

Megaport candidate scope is one 1-Gbps MCR and two 50-Mbps ER VXCs in an
account-enabled, quoted location. Every purchased name must contain `jomore`;
the final endpoint-specific payload must explicitly select documented PAYG /
No Minimum Term (`1`) and `autoRenewTerm: false`. Verify effective charges and
returned product settings. Do not use the historical helper payload as proof
that current `term` / legacy `contractTerm` schemas are interchangeable.
The frozen candidate excludes Google or another cloud. Adding one to solve the
advertiser requirement would need its own concrete pricing and approval.

**Unresolved before purchase:** prove a supported, independently observable
MCR-side route-origination method for the common and ER-only prefixes, and show
both source advertisements remain present under all HRP settings. The existing
two-VXC ER attachment alone does not prove that the branch VM originates into
MCR. Do not replace missing ER BGP with static Azure hub routes, silently add
another circuit/cloud, or buy an ER design without a usable advertiser.

Expected deployment is approximately 45-90 minutes, subject to quota/capacity:
hub 10-30 minutes, managed gateways 20-45 minutes, MCR 5-10 minutes, VXCs
5-15 minutes, plus Firewall and bounded convergence. These are planning ranges,
not observed times for this run. Full Azure and Megaport cost ceilings, maximum
runtime, exact approved IDs and cleanup deadline remain to be priced and
approved separately.

| Phase | Exact observations required | Negative/control requirements |
|---|---|---|
| Hybrid baseline | Nonempty `defaultRouteTable`: both spoke /16s, common /24, ER-only /24 and VPN-only /24. Collect ER gateway, both MSEE paths, MCR routes/sessions, VPN gateway and BIRD learned/advertised views. Both branches independently learn both spoke /16s. | Exact `172.30.199.0/24` absent in every graded nonempty complete snapshot; absent rows are not proof of packet isolation. Missing provider route API stays unavailable, even if sessions are up. |
| HRP competition | Freeze both advertisers' actual AS paths before hub observation. ExpressRoute selects ER; VPN selects VPN; ASPath selects the independently verified shorter path. Record exact selected gateway/connection identity for the common /24 and both source advertisements at each transition. | ER-only and VPN-only prefixes remain present. If both competing source candidates are not established, do not grade HRP. Local-only topology cannot qualify inter-hub or remote-hub priorities. |
| Withdrawal/restoration | Withdraw only ER-only `172.30.101.0/24`; preserve common/VPN-only/spoke positive controls. Record disappearance at source/MSEE/hub and reappearance after restoration, with bounded polling and retained attempts. | Required exact absence applies only to a complete nonempty owned table, never stale/denied/partial data or an empty table. Do not infer outage timing or packet failover from steady-state snapshots. |
| Private routing intent | Hub default RFC1918 policy prefixes point at exact owned Firewall; spoke-A connection route `172.30.102.0/24` resolves to Firewall; Firewall context resolves that prefix to VPN. Reverse path to `10.91.0.0/16` is independently witnessed. | Internet policy remains off. Before/after policies and every context are retained separately; RIB RFC1918 summaries alone are not forwarding proof. |
| Private Firewall enforcement | Use owned branch endpoint `172.30.102.4` and spoke endpoint `10.91.1.4`, fixed TCP listeners on 8080/8081 and NSGs permitting both. First prove both listeners work under permissive Firewall policy; then allow 8080 and explicitly deny 8081, in each initiated direction. Retain endpoint counters/captures and tuple-correlated Firewall allow/deny logs. | No enforcement pass without controlled endpoint/process health and Firewall deny evidence. This tests private VPN/spoke enforcement, not ER data-plane delivery, public probe reachability or arbitrary applications. |

For each phase, run the **shipped** WAN collector with effective-route
observations only after current hub/gateway readiness and bounded convergence
checks. Preserve the original capture separately from native JSON. Import must
retain original WAN/hub/VNet identities, prefixes, HRP and captured ER controls,
and must continue warning that ER/VPN branch advertisements/connectivity are not
reconstructed. A separate authored model may use supplied BGP evidence only as
an explicit input, never as invented imported inventory.

Run the exact required/forbidden matrix independently against observations and
the current native platform using `verification\wan-route-matrix.ts`. Presence
requirements do not verify selected next-hop identity: inspect that evidence
separately. Missing/ambiguous/unmapped/stale observations stay unassessed.

Compare supported export independently: WAN, hub, hub Firewall, routing intent
and two reviewed existing-VNet attachments. VNets, policy rules, circuits,
gateways, VPN sites, provider orders and arbitrary captured table contexts are
not supplied by this starter. Compile the exact generated Bicep; only after
approval perform ARM validation and what-if against reviewed task IDs.

## Reproduce without cloud mutations

With the checkout's locked dependencies restored (`npm ci --no-audit --no-fund`
if absent), run from the repository root in PowerShell:

```powershell
.\verification\2026-12-vwan-extended\validate.ps1 -OutputDirectory "$env:TEMP\vwan-extended-results"
.\verification\2026-12-vwan-extended\prices.ps1 -OutputDirectory "$env:TEMP\vwan-extended-results"
```

`validate.ps1` builds the current platform, type-checks/bundles/runs `qualify.ts`,
compiles the actual starter, runs the independent historical exact-prefix CLI
and targeted regressions. Temporary helpers are deleted in `finally`.
It does not repair or use a stale connected MCP. The initial connected child
MCP probe failed `MODULE_NOT_FOUND` before this worktree's platform was built;
that startup failure is not an engine routing result.

The optional `preflight.ps1` performs live **read-only** account-scoped calls:
pass an explicitly approved subscription, vault name and secret **name** for a
metadata-only probe, plus an output directory. It never requests secret values,
deploys, purchases, grants access or deletes resources. Its dated default
proposed-group name is not authority to adopt an existing group.

Historical captures under `verification\2026-12-vwan\evidence` were read only.
All new files use synthetic authored IDs or already-sanitized historical IDs;
public receipts omit account identities, vault/secret names, raw errors,
provider credentials, private commercial quotes and service keys.

## Ownership and cleanup

At the initial qualification snapshot the creation ledger was empty. Its
read-only receipt verifies proposed-group absence and unchanged selected
shared-vault network configuration; no deletion was then necessary. The
subsequent approved bootstrap has a separate creation ledger and actual
cleanup receipt, described below. Neither receipt claims deployed gateways.

If resumed after approval, ledger every create result and exact ID, correlation
tag, grant and shared connection before depending on it. Preview task-owned
deletion; standing authorization covers those resources only. Delete ER
attachments, Azure private peering, Megaport VXCs, MCR, and finally remaining
owned Azure resources in dependency order. Remove only created vault PE
connections/permissions, verify absence, and preserve the original shared-vault
configuration and all pre-existing resources. Do not promote a release.

## Public sources checked

- [Microsoft: hub routing preference](https://learn.microsoft.com/en-us/azure/virtual-wan/about-virtual-hub-routing-preference)
- [Microsoft: routing intent and policies](https://learn.microsoft.com/en-us/azure/virtual-wan/how-to-routing-policies)
- [Azure Retail Prices API](https://prices.azure.com/api/retail/prices)
- [Azure Private Link pricing and partial-hour billing](https://azure.microsoft.com/en-us/pricing/details/private-link/)
- [Megaport MCR pricing and contract terms](https://docs.megaport.com/finance/mcr-pricing/)
- [Megaport route-advertisement scope](https://docs.megaport.com/mcr/route-advertisement)
- [Megaport API reference](https://dev.megaport.com/)

## Subsequent approved quote-only bootstrap

The [bootstrap helpers](bootstrap-helpers.md) were executed after direct approval
for the bounded private-access scope. The
[sanitized receipt](evidence/approved-bootstrap.json) pins the executed source
and records **2026-12-15 15:27:10Z through 15:36:19Z**, approximately **9 minutes
8 seconds**, including deletion.

Provider-level template validation and actual B2ts_v2 allocation passed in
Sweden Central. The existing CLI identity successfully accessed the private-only
vault through the task PE, with TLS hostname validation and no new grants,
identity, DNS zone, public SSH rule or shared network-policy weakening.
Megaport authentication, active-market catalog selection and two prospective
pricebook requests succeeded. The non-purchasing MCR validation request returned
the expected product type; this alone does not establish order readiness.
Account-effective **EUR** amounts are retained only in the private external
ledger; no credentials or commercial amounts are published.

The requested MCR order selected `term: 1` (No Minimum Term) and
`autoRenewTerm: false`, but the response **did not confirm either setting**.
The 50-Mbps Azure VXC price is location-based with prospective multiplicity two,
not service-key-specific two-path order validation. No MCR, VXC, circuit or
Google resource was purchased or created. Contract enforcement, a supported
independently witnessed ER advertiser, the full effective cost and separate
full-plan approval remain required before any broader deployment.

The managed command was replaced with `true` and empty protected parameters
before deletion; this is an API replacement receipt, not proof of secure
erasure. The task group and exact created vault attachment were verified absent,
all baseline connections were preserved and the selected shared-vault
configuration hash was unchanged. An independent post-run read rechecked those
conditions. Cleanup finished within the approved two-hour deadline. Actual
billing is not yet verified; the public two-hour estimate above is not an invoice.

The original historical captures and their hash inventory remain unchanged.
Offline helper safety checks pass **14 tests**, including partial VM-disk
ownership reconciliation and refusal to delete an unproven disk.
