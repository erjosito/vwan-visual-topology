import type { SampleGalleryEntry } from './sample-catalog'

const routing = {
  title: 'Azure traffic routing: route selection and user-defined routes',
  url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing',
}
const exchange = {
  title: 'Route Server: how gateway route exchange works',
  url: 'https://learn.microsoft.com/en-us/azure/route-server/expressroute-vpn-support#how-route-exchange-works',
}
const independentlyAuthored = 'Independently authored mechanism experiment, not a reproduction of a documented architecture or book figure. Qualification covers only the named edit and witnesses in the native routing engine. No live Azure, firewall policy, NAT/session enforcement, application availability, HA, throughput or elapsed convergence validation.'
const qualify = (sources: { title: string; url: string }[], witnesses: string[], adaptation = independentlyAuthored): SampleGalleryEntry['qualification'] =>
  ({ status: 'model-qualified', reviewedOn: '2026-12-02', sources, adaptation, witnesses })

export const aznetGalleryUpdates: Record<string, Pick<SampleGalleryEntry, 'qualification' | 'suggestedExperiment'>> = {
  'azure-vnet-indirect-firewall': {
    qualification: qualify([{
      title: 'Virtual WAN indirect spokes: connection static routes and return UDRs',
      url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/indirect-spoke-architecture#configuration',
    }, routing], [
      'Owned pair: direct-work 10.1.1.4 and indirect-work 10.2.1.4. Initially both directions deliver through fw (10.0.0.4). direct-work selects 10.2.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway; fw-subnet selects 10.2.0.0/16 / System / VNetPeering. indirect-work returns through 10.0.0.0/8 / User / VirtualAppliance / 10.0.0.4.',
      'Disabling only return in return-routes leaves forward delivered through fw but changes return to 10.0.0.0/8 / System / None and dropped-blackhole. Direct-spoke local 10.1.1.4 ↔ 10.1.1.5 remains delivered without appliances. Separate scope guard: disabling security connection static-route propagation makes both path directions not-assessed in this engine. That unsupported configuration is not a qualified withdrawal experiment or a successful reachability check.',
    ], 'Independent one-hub adaptation of the documented indirect-spoke option-1 pattern, with a spoke Azure Firewall rather than a secured virtual hub. Only non-default, non-overlapping connection static routes and aggregate indirect return UDRs are qualified. Routing intent, hosting-VNet overlap, Internet egress, live Azure and firewall policy/session behavior are not assessed.'),
    suggestedExperiment: 'Trace direct-work 10.1.1.4 ↔ indirect-work 10.2.1.4. Disable only Return through Firewall (return) in Indirect return through Firewall (return-routes): only reverse drops. Compare the direct-spoke local control, then restore the route. Keep Propagate static routes enabled: disabling it is separately not-assessed, not evidence of a forwarding outcome.',
  },
  'connected-vnet-groups': {
    qualification: qualify([{
      title: 'Virtual Network Manager: mesh topology and connected groups',
      url: 'https://learn.microsoft.com/en-us/azure/virtual-network-manager/concept-connectivity-configuration#mesh-topology',
    }], [
      'Owned pair: apps-workload 10.80.1.4 ↔ services-workload 10.81.1.4. Both directions deliver without appliances. The respective winners are 10.81.0.0/16 and 10.80.0.0/16, both System / ConnectedGroup, with next-hop resources services and apps.',
      'Remove apps only from regional-mesh: both directions select 10.0.0.0/8 / System / None and drop. Control: services 10.81.1.4 ↔ analytics 10.82.1.4 stays delivered without appliances through global-mesh; services selects 10.82.0.0/16 / System / ConnectedGroup / analytics. Negative: apps ↔ analytics remains dropped-blackhole in both directions; overlapping group membership is not transit.',
    ], 'Independent applied-connectivity adaptation of regional/global mesh and ConnectedGroup effective routes. Only direct member connectivity and one membership withdrawal are qualified, not AVNM deployment, scaling, private endpoint limits or live Azure. Shared membership does not create transitive routing.'),
    suggestedExperiment: 'Trace Applications 10.80.1.4 ↔ Shared services 10.81.1.4, then remove Applications (apps) only from Regional application mesh (regional-mesh): both directions drop. Shared services ↔ Analytics 10.82.1.4 stays connected; Applications ↔ Analytics stays blocked. Restore membership.',
  },
  'hub-spoke-firewall-udr': {
    qualification: qualify([routing, {
      title: 'Virtual appliance scenario: GatewaySubnet return routing',
      url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-scenario-udr-gw-nva#considerations',
    }], [
      'Owned pair: sub-data-db 10.2.1.4 ↔ site-zurich-br 172.16.50.4. Forward delivers through app-hub-azfw (10.0.1.4), selected by 172.16.0.0/12 / User / VirtualAppliance in sub-data-db. Return initially delivers without this firewall: sub-hub-gw selects 10.2.0.0/16 / System / VNetPeering.',
      'Enable only udr-gw-to-data in rt-gw-subnet: sub-hub-gw now selects 10.2.0.0/16 / User / VirtualAppliance / 10.0.1.4; both directions deliver through app-hub-azfw. Control: sub-app-web 10.1.1.4 ↔ the same branch delivers through that firewall both ways before and after. ER/VPN transport symmetry, private endpoints and other flows are outside this question.',
    ]),
    suggestedExperiment: 'Trace Data 10.2.1.4 ↔ Zurich Branch 172.16.50.4. Enable spoke-data-via-azfw (udr-gw-to-data) in RT-GatewaySubnet-Return (rt-gw-subnet): only return inspection changes, from bypass to app-hub-azfw. Compare Application 10.1.1.4 as the unaffected control, then disable the route to restore.',
  },
  'ars-sdwan-nva-coexistence': {
    qualification: qualify([exchange], [
      'Owned pair: site-dublin-dc 172.20.1.4 → site-sdwan-branch 192.168.100.4. With branch-to-branch enabled, gateway RIB vng-ars-er contains preferred 192.168.100.0/24 via app-sdwan-nva; sub-sap-app independently selects 192.168.100.0/24 / RouteServer / VirtualAppliance / 10.100.2.10. Forward delivers through app-sdwan-nva, not app-sec-nva. Reverse is independently dropped-no-route, with no appliance; this is not a healthy bidirectional transit reference.',
      'Disable only branchToBranchTraffic on ars-hub-neu: the /24 disappears from vng-ars-er and forward becomes dropped-no-route without an appliance. Reverse remains dropped-no-route. Control: ars-hub-neu retains its preferred /24 from app-sdwan-nva, sub-sap-app retains that NVA route, and SAP local 10.101.1.4 ↔ 10.101.2.4 remains delivered without appliances. No transport-preference or complete coexistence claim.',
    ]),
    suggestedExperiment: 'Inspect 192.168.100.0/24 in ars-hub-neu and vng-ars-er. Trace Dublin 172.20.1.4 ↔ SD-WAN 192.168.100.4 independently: reverse is already dropped-no-route. Disable only branch-to-branch on ARS-Transit-NEU: gateway route and forward reachability disappear, while the ARS route remains. Re-enable it; do not interpret this as a reverse-path repair.',
  },
  'dual-hub-vnra-global-peering': {
    qualification: qualify([routing, {
      title: 'Virtual Network routing appliances: routing patterns and limitations',
      url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-routing-appliance-overview#common-routing-patterns-hub-and-spoke',
    }], [
      'Owned pair: sub-r1a-work 10.11.1.4 ↔ sub-r2b-work 10.21.1.4. Forward delivers through app-vnra-r1 then app-vnra-r2; reverse delivers in the opposite order. Forward winners: sub-r1a-work 10.20.0.0/14 / User / VirtualAppliance / 10.10.2.4; sub-r1-vnra same prefix via 10.20.2.4; sub-r2-vnra 10.21.0.0/16 / System / VNetPeering.',
      'Reverse winners: sub-r2b-work 10.8.0.0/14 / User / VirtualAppliance / 10.20.2.4; sub-r2-vnra same prefix via 10.10.2.4; sub-r1-vnra 10.11.0.0/16 / System / VNetPeering. Disable only udr-vnra-r1-to-r2: sub-r1-vnra selects 10.0.0.0/8 / System / None and forward drops-no-route after app-vnra-r1; reverse remains delivered through both. Negative control: sub-r2c-work 10.22.1.4 → 10.11.1.4 remains dropped-peering-access.',
    ], 'Qualification is the independently authored chained-UDR missing-onward-route experiment, not an approved cross-region managed VNRA deployment. The VNRA source documents UDR steering and forbids same-region appliance chaining, but does not establish equivalence to this cross-region fixture; its dedicated-subnet deployment requirements are not reproduced here. Managed service internals, 100-Gbps claims, HA and live Azure remain unassessed; broader architecture mapping remains #531.'),
    suggestedExperiment: 'Trace WEU 10.11.1.4 ↔ NEU 10.21.1.4. Disable remote-spokes-via-neu-vnra (udr-vnra-r1-to-r2) only in RT-WEU-VNRA-To-NEU (rt-r1-vnra). Forward now stops at app-vnra-r1, but reverse still traverses app-vnra-r2 then app-vnra-r1. NEU-C 10.22.1.4 remains peering-access blocked. Restore the route.',
  },
  'uc3-bgp-propagation-and-peering-gates': {
    qualification: qualify([routing, {
      title: 'VNet peering: forwarded-traffic controls',
      url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-manage-peering#create-a-peering',
    }], [
      'Owned propagation pair: sub-spoke2-work 10.102.1.4 ↔ site-branch1 10.250.0.100. With propagation disabled in rt-spoke2, forward selects 10.0.0.0/8 / System / None and drops-blackhole; reverse delivers through app-hub-nva. Enable propagation only: forward selects 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway / vng-hub-vpn and delivers without the NVA; reverse is unchanged. This restores reachability, not symmetric inspection.',
      'Independent forwarding stage, starting from the original topology: sub-spoke2-work → sub-spoke1-work 10.101.1.4 has a present 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 route but drops-peering-forwarded-traffic after app-hub-nva; reverse delivers through that NVA. Enable only peer-hub-spoke1 bToA.allowForwardedTraffic (the receiving Spoke1 setting): both deliver through app-hub-nva, but Spoke2 → branch remains dropped-blackhole. Propagation alone does not fix this forwarding gate. Local Spoke1 10.101.1.4 ↔ 10.101.1.5 stays delivered without appliances.',
      'Return table contexts: branch → Spoke2 selects 10.102.0.0/16 / User / VirtualAppliance / 10.100.2.4 in sub-hub-gw. Spoke1 → Spoke2 selects that same prefix/source/next hop in sub-spoke1-work. Neither return winner changes in either isolated stage.',
    ]),
    suggestedExperiment: 'Stage A: clear Disable BGP propagation only in rt-aznet-spoke2 (rt-spoke2); trace 10.102.1.4 ↔ branch 10.250.0.100 and verify forward recovery without inspection. Restore. Stage B: enable only peer-hub-spoke1 bToA Allow forwarded traffic (receiving Spoke1); 10.102.1.4 ↔ 10.101.1.4 now delivers through app-hub-nva, while the branch forward still drops. Restore the flag.',
  },
  'uc4-private-endpoint-udr-override': {
    qualification: qualify([{
      title: 'Private endpoint network policies: route-table overrides',
      url: 'https://learn.microsoft.com/en-us/azure/private-link/disable-private-endpoint-network-policy#enable-network-policy',
    }], [
      'Owned pair: sub-spoke1-work 10.101.1.4 → pe-spoke1-blob 10.101.2.4 in sub-spoke1-pe. With RouteTableEnabled on the hosting subnet, sub-spoke1-work selects 10.101.2.4/32 / User / VirtualAppliance / 10.100.2.4 and forward delivers through app-hub-nva. The independently traced subnet return selects 10.101.0.0/16 / System / VnetLocal and delivers without an appliance.',
      'Disable only hosting-subnet policies: forward selects 10.101.2.4/32 / System / InterfaceEndpoint / pe-spoke1-blob and delivers directly; return stays local without an appliance. Control: Spoke1 10.101.1.4 ↔ Spoke2 10.102.1.4 remains delivered through app-hub-nva both ways. The /32 is this fixture choice, not a claim that only /32 UDRs can override endpoints. DNS, service authorization and actual private-endpoint reply/session behavior are not assessed.',
    ]),
    suggestedExperiment: 'Trace same-VNet 10.101.1.4 → private endpoint 10.101.2.4, and inspect sub-spoke1-work. Change only snet-spoke1-pe policies from RouteTableEnabled to Disabled: the /32 winner changes from User / VirtualAppliance to System / InterfaceEndpoint and forward bypasses app-hub-nva. Inspect the independent local subnet return and unaffected Spoke1 ↔ Spoke2 control. Restore RouteTableEnabled.',
  },
  'uc5-ars-branch-to-branch-and-bgp-selection': {
    qualification: qualify([exchange], [
      'Control-plane question only: ars-hub retains preferred 192.168.100.0/24 with nextHopId app-hub-nva (10.100.2.4). Enable only branchToBranchTraffic: that prefix appears as preferred via app-hub-nva in the exact receiving gateway RIB vng-hub-vpn; disabling removes it. sub-spoke1-work retains 192.168.100.0/24 / RouteServer / VirtualAppliance / 10.100.2.4 throughout. The advertised /24 has no owned destination in this fixture: downstream delivery is explicitly unassessed, not a successful transit witness.',
      'Owned controls: Spoke1 10.101.1.4 ↔ branch 10.250.0.100 remains delivered forward without an appliance and reverse through app-hub-nva. Its forward winner is 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway. Spoke1 ↔ Spoke2 10.102.1.4 remains delivered through app-hub-nva both ways. Route exchange alone does not fix asymmetric inspection or create endpoint ownership; this is not a transport-preference comparison.',
      'Exact return context: sub-hub-gw selects 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 toward Spoke1, independently of the experiment.',
    ]),
    suggestedExperiment: 'Find 192.168.100.0/24 via app-hub-nva in ars-hub, then enable only branch-to-branch on ars-aznet-hub (ars-hub): the /24 appears in vng-hub-vpn. Disable it to restore. Use owned 10.101.1.4 ↔ branch 10.250.0.100 as an unchanged asymmetric control; do not claim delivery to the unowned advertised /24.',
  },
  'uc6-ars-default-route-self-blackhole': {
    qualification: qualify([routing, exchange], [
      'Owned source: sub-spoke1-work 10.101.1.4; external lookup 8.8.8.8 is not an owned Internet host. Initially sub-hub-nva selects 0.0.0.0/0 / RouteServer / VirtualAppliance / 10.100.2.4 (its own NVA), and the forward trace loops after app-hub-nva. This is a deliberately synthesized route-injection fault, not a claim that every Azure Route Server deployment self-injects a default.',
      'Disable BGP propagation only in rt-hub-nva: sub-hub-nva selects 0.0.0.0/0 / System / Internet and forward reaches the modeled Internet boundary through app-hub-nva. No independent Internet reverse, public NAT, DNS or application success is assessed. Owned control: Spoke1 10.101.1.4 ↔ Spoke2 10.102.1.4 remains delivered through app-hub-nva both directions.',
    ]),
    suggestedExperiment: 'Trace Spoke1 10.101.1.4 toward external 8.8.8.8 and inspect the self-pointing default in snet-nva. Set Disable BGP propagation only on rt-aznet-hub-nva (rt-hub-nva): the default changes to System / Internet and the forward loop ends at the modeled Internet boundary. Check the two-way Spoke1 ↔ Spoke2 control, then restore propagation. Internet return is not assessed.',
  },
  'uc7-bgp-lpm-bypasses-summary-udr': {
    qualification: qualify([routing], [
      'Owned pair: sub-spoke1-work 10.101.1.4 ↔ site-branch1 10.250.0.100. Initially sub-spoke1-work selects 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway over the 10.0.0.0/8 User inspection summary. Forward delivers without an appliance; reverse delivers through app-hub-nva (10.100.2.4).',
      'Add only inspect-branch 10.250.0.0/16 / VirtualAppliance / 10.100.2.4 in rt-spoke1: the equal-prefix User route wins and forward reaches app-hub-nva, then drops-no-route because rt-hub-nva already suppresses BGP and its winner is 10.0.0.0/8 / System / None. Reverse stays delivered through app-hub-nva. This isolates selection, not a complete repair. Control: Spoke2 10.102.1.4 ↔ the branch remains delivered with forward bypass and reverse inspection; lookup 10.200.1.4 still selects the /8 User summary, without implying an owned destination.',
      'Exact return context: sub-hub-gw selects 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 toward Spoke1, independently of the experiment.',
    ]),
    suggestedExperiment: 'Trace 10.101.1.4 ↔ owned branch 10.250.0.100. Add one enabled inspect-branch UDR to rt-aznet-spoke1 (rt-spoke1): 10.250.0.0/16 → VirtualAppliance 10.100.2.4. The /16 User route wins, but forward now stops at app-hub-nva because its subnet lacks an onward branch route; reverse still delivers through the NVA. Compare unchanged Spoke2 10.102.1.4, then remove the added route. Do not call this a complete repair.',
  },
  'subnet-peering': {
    qualification: { status: 'pending', note: 'Specialist-only, #531. Reviewed 2026-12-02 against https://learn.microsoft.com/en-us/azure/virtual-network/how-to-configure-subnet-peering#subnet-peering-checks-and-limitations: subscription allowlisting, unique participating address spaces, one link per VNet pair, 200 subnets per side and preview route visibility are documented. Manifest: a1 10.80.1.4 ↔ b1 10.81.1.4 delivers without appliances; excluded a2 10.80.2.4 sees 10.81.1.0/24 / System / VNetPeering but forward is subnet-scope blocked. Delegated-subnet over-advertisement, IPv6, deployment restrictions and full feature equivalence remain unqualified; this is not whole-VNet peering.' },
    suggestedExperiment: 'Compare Participating A a1 10.80.1.4 and Unselected A a2 10.80.2.4 toward Participating B b1 10.81.1.4. Inspect the visible /24 peering route in a2 without counting it as forwarding permission. Trace reverse independently; keep this selected-subnet fixture specialist-only.',
  },
  'hybrid-vwan-and-hub-spoke': {
    qualification: { status: 'pending', note: 'Specialist-only, #531. Reviewed 2026-12-02 against https://learn.microsoft.com/en-us/azure/expressroute/virtual-network-connectivity-guidance#enable-virtual-network-to-virtual-network-or-virtual-network-to-virtual-wan-connectivity-through-expressroute. Manifest: classic sub-leg-core 10.61.1.4 ↔ sub-vwan-ai 10.50.1.4 delivers via erloc-fra and app-leg-fw then vhub-fw:vhub-weu-sec, with reverse inspection in the opposite order. sub-leg-core selects 0.0.0.0/0 / User / VirtualAppliance / 10.60.1.4; sub-vwan-ai selects 10.0.0.0/8 / VirtualNetworkGateway / VirtualNetworkGateway / vhub-weu-sec. Disabling only erlink-leghub-fra makes both directions dropped-no-route, each after its local firewall. A shared location does not establish circuit/private-peering connectivity, gateway enablement or Global Reach. Those deployment mappings and circuit isolation remain unresolved; native path witnesses are not Azure architecture qualification.' },
    suggestedExperiment: 'Trace owned CoreBanking 10.61.1.4 ↔ AI 10.50.1.4. Inspect each direction separately for erloc-fra, app-leg-fw and vhub-fw:vhub-weu-sec. Treat the location hop as an abstraction, not evidence that separate circuits automatically provide transit or that Global Reach is enabled.',
  },
  'enterprise-vnet-all-features-showcase': {
    qualification: { status: 'pending', note: 'Specialist diagnostic fixture only, #531/#509; no single source establishes this combined architecture. Bounded manifest: in sub-ana-spark, 10.250.0.0/16 / RouteServer / VirtualAppliance / 10.10.2.10 beats the /8 firewall summary; owned 10.12.1.4 ↔ site-zurich-sdwan 10.250.0.100 delivers through app-weu-sdwan without app-weu-azfw in either direction. 10.99.0.0/16 / User / None deliberately blackholes; pe-ana-blob 10.12.2.25 selects /32 / System / InterfaceEndpoint and local two-way routing bypasses appliances. Other diagnostics, inter-region firewall chains, ExpressRoute circuit equivalence and exhaustive fault coverage remain unqualified. Mechanism anchors are Azure traffic routing and private endpoint network policies, not proof of whole-fixture fidelity.' },
    suggestedExperiment: 'Inspect sub-ana-spark lookups for 10.250.0.100, 10.99.1.4 and owned endpoint 10.12.2.25. Verify the NVA LPM winner, explicit None blackhole and direct endpoint route separately. Trace owned 10.12.1.4 ↔ 10.12.2.25 without appliances; do not count unowned range lookups or a generic diagnostic count as delivered flows.',
  },
  'uc8-udr-next-hop-types-and-vng-transit-trap': {
    qualification: { status: 'pending', note: 'Specialist fault manifest, #531/#509. https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes documents next-hop meanings, not a deployment match for this mixed Route Server/gateway fixture. In sub-spoke1-work, 10.101.128.10 selects 10.101.128.0/24 / User / None and blackholes; 8.8.8.8 selects 0.0.0.0/0 / User / Internet; owned Spoke2 10.102.1.4 selects 10.102.0.0/16 / User / VirtualNetworkGateway but forward drops-no-route. Reverse to owned Spoke1 10.101.1.4 delivers through app-hub-nva. The fourth UDR type is VirtualAppliance in rt-spoke2; there is no VnetLocal UDR. Invalid gateway transit is intentionally separate from simple next-hop lookup; exact Route Server/VNG deployment equivalence remains unqualified.' },
    suggestedExperiment: 'Inspect sub-spoke1-work for 10.101.128.10 (None), 8.8.8.8 (Internet) and owned 10.102.1.4 (VirtualNetworkGateway). Independently trace 10.101.1.4 ↔ 10.102.1.4: forward gateway transit fails, reverse uses app-hub-nva. Keep the unowned carveout lookup and invalid-transit fault separate from a minimal next-hop lesson.',
  },
  'uc9-expressroute-hairpin-two-vnets': {
    qualification: { status: 'pending', note: 'Specialist-only, #531. Reviewed 2026-12-02 against https://learn.microsoft.com/en-us/azure/expressroute/virtual-network-connectivity-guidance: connectivity depends on circuit connections and gateway configuration; a shared location alone is insufficient. Manifest: owned sub-spoke-a-work 10.101.1.4 ↔ sub-spoke-b-work 10.201.1.4 delivers via er-loc-stockholm both directions without appliances; source A selects 10.201.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway / ergw-hub-a, and B selects 10.101.0.0/16 via ergw-hub-b. Disable only erlink-hub-b: both directions select 10.0.0.0/8 / System / None and drop-blackhole. Circuit/private-peering ownership, current gateway enablement, isolation and actual MSEE paths are not represented by this location abstraction. Do not infer a deployable shared-circuit design from the fixture subtitle.' },
    suggestedExperiment: 'Trace owned 10.101.1.4 ↔ 10.201.1.4 and inspect er-loc-stockholm in both paths and 10.201.0.0/16 in sub-spoke-a-work. Neither path should traverse an appliance. This verifies modeled location hairpin only, not circuit connectivity or a live MSEE path.',
  },
}
