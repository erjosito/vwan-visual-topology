# Attempted whole-post qualification: subnet peering and ExpressRoute

**Result: not a fully supported reproduction.** The whole-VNet baseline
matches, but selected-subnet peering composed with a gateway is explicitly
unassessed by the current engine. The prior candidate classification was
wrong: the independent peering and gateway capabilities do not imply their
composition is supported. P014 and related P003 have been moved to `blocked`
in the [corpus](corpus.md), [ledger](corpus-ledger.md) and [JSON](corpus.json).
This attempt does **not** establish the requested fully supported whole-post
example.

## Source and input fidelity

Source: [Subnet peering and ExpressRoute](https://blog.cloudtrooper.net/2025/12/05/subnet-peering-and-expressroute/),
published 2025-12-05, updated 2026-01-02. Read the complete article and visually
inspected its [topology](https://blog.cloudtrooper.net/wp-content/uploads/2025/12/image-3.png),
[whole-VNet Megaport table](https://blog.cloudtrooper.net/wp-content/uploads/2025/12/image-4.png)
and [selected-subnet Megaport table](https://blog.cloudtrooper.net/wp-content/uploads/2025/12/image-5.png).
The two printed NIC route tables supply the other comparison oracle. Diagrams
are topology inputs, not measured-route evidence.

The [native v2 fixture](subnet-er.native.json) preserves hub `10.1.0.0/24`,
GatewaySubnet `10.1.0.0/27`, spoke `10.1.2.0/24`, participating subnetA
`10.1.2.0/28` and nonparticipating subnetB `10.1.2.16/28`.
The original peering directions retain gateway transit and remote gateways.
Only peering scope changes in the baseline mutation.

The post explicitly uses static fake on-premises prefixes in Megaport:
`1.1.1.1/32` and `2.2.2.0/24`. The fixture's external site is a **declared
advertisement boundary**, not an invented on-premises VM or reproduction of
Megaport's internal static routes. The diagram's `2.2.2.2/32` conflicts with
the recorded CLI/router `2.2.2.0/24`; recorded output wins. ASN 65001 and gateway
ASN 65515 are explicit modeling placeholders, not observed values. Region
labels/circuit name are layout/scope inputs, not recovered commercial inventory.
No check claims the printed physical gateway IPs `10.2.146.34/.35`, duplicate
primary/secondary sessions, BGP uptime, physical circuit instance count or
Megaport configuration fidelity.

The screenshot's selected **spoke** export is `/28`, not the `/27` selected
hub GatewaySubnet appearing in the NIC tables. These are different observation
layers and are not interchangeable.

## Executed comparison

Current checkout `executePlatform`, app **0.20.3**, engine **2026.12.13.3**,
contract **1**, native **v2**. [Saved evidence](subnet-er.results.json) records
the source revision, normalized-LF fixture hash, platform outcomes, witnesses,
limitations and partial site RIBs. `sourceRevision` identifies HEAD when the
test ran, before the fixture/report commit; the checked-in test defines the
experiment mutations. No Azure resource or live traffic was used.

| Experiment / recorded expectation | Actual result | Qualification |
| --- | --- | --- |
| Whole-VNet: both NICs have local `10.1.2.0/24`, BGP `1.1.1.1/32` and `2.2.2.0/24`, peered hub `10.1.0.0/24`, Internet default. | All ten exact-prefix positives satisfied; gateway and peering next-hop types/owned resources match. Two additional unadvertised-prefix absence controls satisfied. Routing coverage complete, no limitations. | **Match at modeled route/resource level**, not physical gateway-IP equality. The absence controls are model-only, not independent observations. |
| Whole-VNet Megaport screenshot: hub `/24` and spoke `/24` exported. | Complete external site RIB contains exactly those two selected nonlocal prefixes. | **Match at logical ER boundary**, not physical BGP session reconstruction. |
| Selected-subnet: both NICs retain the two BGP prefixes, local prefix and default; hub route becomes `10.1.0.0/27`, whole hub `/24` disappears. | All 14 route requirements, including two unadvertised-prefix controls, return `not assessed`; `controlPlaneComplete: false`. | **Missing-feature boundary**, not a pass and not evidence that real Azure drops/withdraws these routes. |
| Selected-subnet Megaport screenshot: retain hub `/24`, replace spoke `/24` by selected `10.1.2.0/28`. | Raw partial site RIB contains hub `/24` but neither spoke `/24` nor selected `/28`; global routing coverage is incomplete. | **Unassessed export**, not a valid forbidden-route success or a demonstrated Azure discrepancy. |
| Suggested mitigation: disable gateway route propagation on nonparticipating subnetB. | Two forbidden BGP-prefix requirements for subnetB plus participating-subnet retention control all return `not assessed`. | **Unassessed**. This is a prose-derived test hypothesis; the post does not print the mitigation's resulting table. |
| Second gateway hub: Azure rejects separate remote gateways for each selected spoke subnet with `AnotherPeeringAlreadyUsesRemoteGateways`. | App validation rejects the second remote-gateway peering: `Only one peering per VNet may use remote gateways`. | **Semantic restriction matches**; native error text/code is not Azure REST error-code fidelity. The second hub address is an explicit negative-test input, not a reported Azure deployment. |

There are **12 satisfied platform route assertions and 17 not-assessed ones**,
plus export/witness checks and the expected invalid configuration. The four
Vitest tests pass because they verify these outcomes, including the uncertainty
boundary; **that does not turn the whole article into a passing reproduction**.
No packet-flow, security, NAT, throughput or latency conclusion follows.

## Root boundary and enhancement scope

[`subnetPeeringLimitations`](../../src/azure-net/subnet-peering.ts#L85-L93)
marks an enabled selected-subnet peering unassessed if either VNet contains
a gateway, ARS, appliance, WAN attachment, private endpoint or delegated subnet,
or either direction enables gateway-transit/remote-gateway flags. The
[existing regression](../../src/azure-net/subnet-peering.test.ts) deliberately
protects fail-closed composition. The platform's
[route assessment](../../src/platform/service.ts#L249-L261) checks complete
owned scope before grading exact-prefix presence or absence.

This is an **intentional support exclusion**, not an error-handling defect.
Removing the guard would expose partial routes as false certainty. A bounded
future proposal should cover classical ER gateway + selected-subnet peering
only, preserve both NICs' BGP route visibility, produce the selected `/28`
export, independently check forwarding ownership, and keep the single-remote-
gateway restriction. Include subnet-local propagation suppression and an
unselected-source forwarding control. Keep ARS, appliances, WAN and PE
composition unassessed until separately qualified. Whether that proposal is
small is **not established**; no routing-engine change was made here.

P003 has the same composition boundary even though its intended AGP alternative
does not enable gateway-transit flags. P040 remains a candidate only for its
already named **direct IPv4 peering slice**, not its whole gateway/SD-WAN story.
Other inspected alternatives also need explicit boundaries: P061's historical
sticky failback is temporal behavior, and P012's main performance results are
not modeled. None is promoted to a full-post pass by this attempt.

## Reproduce

The configured MCP failed startup before initialization with Node
`MODULE_NOT_FOUND`; this is not authentication. No service was installed or
reconfigured. These tests run the checkout platform engine directly, first
`validate`, then `evaluate`; MCP, browser import and Electron are not exercised.
The native JSON can be deliberately imported through the existing app UI, but
its selected-subnet state must retain the unsupported-composition warning.

```powershell
$env:BLOG_SUBNET_ER_REPORT = 'verification\blog-qualification\subnet-er.results.json'
npx vitest run src/azure-net/blog-subnet-er.test.ts src/azure-net/subnet-peering.test.ts
$code = $LASTEXITCODE
Remove-Item Env:\BLOG_SUBNET_ER_REPORT
if ($code -ne 0) { throw 'Qualification failed; saved results may be partial.' }
```

The opt-in report writer can run after a failed test; require a zero test
exit code before treating the saved evidence as the verified result.
