# Subnet peering and ExpressRoute qualification

**Result: the source-backed routing matrix now matches.** App **0.20.4**,
engine **2026.12.15.1**, adds classical ExpressRoute gateway transit with the
original GatewaySubnet selected. Both NIC tables and the logical Megaport
export-prefix sets match before/after selected-subnet scope. The independently
checked forwarding and propagation-mitigation controls also pass, but those
are model-only checks, not observed traffic.

The [initial 0.20.3 attempt](https://github.com/erjosito/vwan-visual-topology/blob/45df13d44c2d68b34c6aa510b3b64b1ffbd9e9e9/verification/blog-qualification/subnet-er.md)
correctly reported this composition as unsupported. The user's subsequent
implementation request is addressed here, not by erasing the old guard.
P014 returns to `candidate` with executed evidence in the [corpus](corpus.md),
[ledger](corpus-ledger.md) and [JSON](corpus.json); P003 still needs its own
preflight. This does not claim literal reproduction of every physical BGP field,
Megaport operation or Azure deployment step in the article.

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

Current checkout `executePlatform`, app **0.20.4**, engine **2026.12.15.1**,
contract **1**, native **v2**. [Saved evidence](subnet-er.results.json) records
the source revision, normalized-LF fixture hash, platform outcomes, witnesses,
limitations and site RIBs. `sourceRevision` identifies parent HEAD when the
test ran, before this implementation/report commit; the accompanying
checked-in engine and test define the implementation and experiment mutations.
No Azure resource or live traffic was used.

| Experiment / recorded expectation | Actual result | Qualification |
| --- | --- | --- |
| Whole-VNet: both NICs have local `10.1.2.0/24`, BGP `1.1.1.1/32` and `2.2.2.0/24`, peered hub `10.1.0.0/24`, Internet default. | All ten exact-prefix positives satisfied; gateway and peering next-hop types/owned resources match. Two additional unadvertised-prefix absence controls satisfied. Routing coverage complete, no limitations. | **Match at modeled route/resource level**, not physical gateway-IP equality. The absence controls are model-only, not independent observations. |
| Whole-VNet Megaport screenshot: hub `/24` and spoke `/24` exported. | Complete external site RIB contains exactly those two selected nonlocal prefixes. | **Match at logical ER boundary**, not physical BGP session reconstruction. |
| Selected-subnet: both NICs retain the two BGP prefixes, local prefix and default; hub route becomes `10.1.0.0/27`, whole hub `/24` disappears. | All 14 route requirements satisfied, including two unadvertised-prefix controls. Both tables retain original ER gateway ownership; selected remote hub routes use peering. Routing coverage complete, no limitations. | **Match at modeled route/resource level**. In particular, subnetB still learns BGP routes despite not participating in peering. |
| Selected-subnet Megaport screenshot: retain hub `/24`, replace spoke `/24` by selected `10.1.2.0/28`. | Complete external site RIB contains exactly hub `/24` and participating spoke `/28`, not whole spoke `/24` or unselected `/28`. | **Match at logical ER boundary**, without inventing separate physical primary/secondary sessions. |
| Suggested mitigation: disable gateway route propagation on nonparticipating subnetB. | Both forbidden BGP-prefix requirements for subnetB and the participating-subnet retention control satisfied; suppressed routes remain available as evidence. | **Model-only pass**. This is a prose-derived hypothesis; the post does not print the mitigation's resulting table. |
| Second gateway hub: Azure rejects separate remote gateways for each selected spoke subnet with `AnotherPeeringAlreadyUsesRemoteGateways`. | App validation rejects the second remote-gateway peering: `Only one peering per VNet may use remote gateways`. | **Semantic restriction matches**; native error text/code is not Azure REST error-code fidelity. The second hub address is an explicit negative-test input, not a reported Azure deployment. |

### Additional model-only acceptance matrix

| Control | Expected and actual result |
| --- | --- |
| Selected subnetA -> declared site; independent site -> subnetA | Both route traces `delivered`, traversing original peering, gateway connection and ER circuit attachment. These are modeled route outcomes, not measured packets. |
| Unselected subnetB -> site, despite visible BGP route | `dropped-peering-access`; no inference of transit permission from route visibility. |
| Site -> unselected subnetB | `dropped-no-route` without a summary; an explicit covering gateway summary still does not produce delivery. |
| Membership moves from subnetA to subnetB | Export changes to `10.1.2.16/28`; gateway table withdraws subnetA and learns subnetB. New member forwards, former member is denied. Original fixture remains unchanged. |
| Either `allowGatewayTransit` or `useRemoteGateways` disabled | Remote BGP learning and unsummarized spoke export withdraw. Even traffic attracted by a covering summary is denied at the peering. |
| Gateway disabled | Remote BGP routes and external Azure exports withdraw; reverse ingress has no route. |
| Peering endpoint order reversed | BGP visibility, exact exported prefixes and independent forward/reverse routing remain correct. |
| VPN gateway substituted; or original GatewaySubnet not selected | Both deliberate absence controls return `not assessed`, incomplete routing coverage; forwarding also remains unassessed. These are retained support boundaries, not source reproductions or successful isolation checks. |

The **13 focused tests** contain **43 satisfied platform route assertions**
and **two deliberately not-assessed unsupported-scope assertions**, plus exact
export/next-hop/forwarding witnesses and the expected invalid second remote
gateway. The saved JSON records every evaluated experiment. The summary-export,
membership, disabled-flag/gateway, reversed-order and unsupported mutations are
regressions, not additional recorded Azure experiments.

## Implementation and retained boundaries

The shared
[`supportsSubnetPeeringExpressRoute`](../../src/azure-net/subnet-peering.ts)
predicate qualifies only classical ER with a uniquely owned original
GatewaySubnet selected at each gateway-owning endpoint. It is reused by BGP
export, NIC propagation and forwarding. Export enumerates original selected
spoke prefixes rather than widening to the VNet address space. Ingress carries
the identity of the actual original gateway into its GatewaySubnet; arbitrary
forwarded traffic cannot borrow this exemption.

VPN gateways, ARS, appliances, WAN attachment, private endpoints and delegated
subnets still trigger the composition guard. Missing/unselected GatewaySubnet
ownership is uncertainty, not an invented Azure API rejection. The existing
single-remote-gateway restriction remains unchanged. The platform's
[route assessment](../../src/platform/service.ts) still requires complete owned
scope before certifying presence or absence; partial tables cannot establish
isolation. No native schema or UI controls changed.

P003 is not requalified by association: its AGP experiment needs a separate
original-topology preflight against these prerequisites and remaining guards.
P040 remains a candidate for its named direct IPv4 slice, not its complete
gateway/SD-WAN story. Historical failback timing, throughput, latency, NSG/NAT
enforcement, vendor internals and live Azure readiness are not established here.

## Reproduce

The configured MCP failed startup before initialization with Node
`MODULE_NOT_FOUND`; this is not authentication. No service was installed or
reconfigured. These tests run the checkout platform engine directly, first
`validate`, then `evaluate`. The selected ER fixture no longer has the old
unsupported-composition warning. The native JSON can be deliberately imported
through the existing app UI.

The compiled-service/real-worker test independently compares original-source,
compiled CommonJS and worker results for selected allow, unselected deny and
visible-route requirements, then substitutes VPN and requires unassessed
outcomes. The browser test imports the original native fixture into local
storage and checks subnetB's BGP/selected-hub routes, denied unselected path
and allowed selected path through the existing UI.

```powershell
$env:BLOG_SUBNET_ER_REPORT = 'verification\blog-qualification\subnet-er.results.json'
npx vitest run src/azure-net/blog-subnet-er.test.ts src/azure-net/subnet-peering.test.ts
$code = $LASTEXITCODE
Remove-Item Env:\BLOG_SUBNET_ER_REPORT
if ($code -ne 0) { throw 'Qualification failed; saved results may be partial.' }

npm run build
npm run build:platform
npx vitest run src/azure-net src/packet-security.test.ts src/packet-egress.test.ts src/packet-ingress.test.ts platform/service.test.ts platform/mcp.test.ts
npx playwright test e2e/subnet-peering.spec.ts --workers=1
```

The opt-in report writer can run after a failed test; require a zero test
exit code before treating the saved evidence as the verified result. Web and
platform builds, the 696-test native/packet/platform selection, targeted lint
and all three browser cases passed. The browser run used an isolated temporary
local server, stopped afterward. MCP transport and Electron were not exercised.
No cloud resources were created and no release was published.
