import type { SampleGalleryEntry } from './sample-catalog'

const preferenceSource = {
  title: 'Virtual hub routing preference: Route selection algorithm',
  url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/about-virtual-hub-routing-preference#route-selection-algorithm-for-virtual-hub',
}
const intentSource = {
  title: 'Virtual WAN routing intent: Background and key routing scenarios',
  url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/how-to-routing-policies#background',
}
const mapSource = {
  title: 'Virtual WAN route maps: Apply route-maps to connections',
  url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/route-maps-about#apply-route-maps-to-connections',
}
const limits = 'Native simulate/traceFlow evidence only; no MCP, live Azure or book-figure validation. Delivery means modeled routing reachability, not firewall policy, NAT, sessions, application availability, HA or elapsed convergence.'

export const vwanGalleryUpdates: Record<string, Pick<SampleGalleryEntry, 'qualification' | 'suggestedExperiment'>> = {
  'hub-routing-preferences': {
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [preferenceSource],
      adaptation: 'Mechanism-only mapping: independently authored two-hub equal-prefix transport comparison, not the documentation topology. Hub preference controls Azure egress; the branch selects its return advertisements independently. ' + limits,
      witnesses: [
        'Owned pair: WEU Application Spoke 10.10.1.4 and Dublin Campus 10.50.1.4. In hub-weu/defaultRouteTable and the hub BGP table, 10.50.0.0/16 selects bgp/ExpressRoute/er-hub-weu with modeled AS path 12076 65050 65050 65050; ASPath preference selects bgp/VPN/conn-vpn-dublin-weu with AS path 65050.',
        'Both independent directions deliver without any firewall before and after. Dublin return advertisements for 10.10.0.0/16 retain three equal-cost choices: conn-vpn-dublin-weu, er-site-dublin via er-hub-weu, and er-site-dublin via er-hub-neu. Do not infer transport symmetry from the hub preference.',
        'Control: NEU Analytics 10.20.1.4 to Dublin and back stays delivered without inspection; hub-neu/defaultRouteTable retains bgp/VPN/conn-vpn-dublin-neu for 10.50.0.0/16. Negative: unowned 192.0.2.4 has no route from WEU before or after.',
      ],
    },
    suggestedExperiment: 'Trace WEU 10.10.1.4 to Dublin 10.50.1.4 and independently back. Change only West Europe Hub preference from ExpressRoute to ASPath: the forward winner changes from er-hub-weu to conn-vpn-dublin-weu, not the three return choices. North Europe remains on VPN. Restore ExpressRoute.',
  },
  'secured-hub-routing-intent': {
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [intentSource],
      adaptation: 'Mechanism-only mapping to private versus Internet routing policies. Independently authored single East US hub, not a multi-hub architecture reproduction. Toggle private intent only; Internet intent and default propagation remain enabled. ' + limits,
      witnesses: [
        'Owned pair: Customer Portal Spoke 10.10.1.4 and Ashburn Core Data Center 172.16.10.4. Initially hub-eus-sec/defaultRouteTable selects policy/Firewall/firewall:hub-eus-sec at 172.16.0.0/12 forward and 10.0.0.0/8 return. Firewall onward winners are 172.16.10.0/24 bgp/VPN/conn-vpn-ashburn and 10.10.0.0/16 system/VNet/spoke-eus-web.',
        'Disabling only private intent preserves delivery in both directions but forbids the firewall waypoint in both. The defaultRouteTable now selects the specific onward routes directly: 172.16.10.0/24 via conn-vpn-ashburn and 10.10.0.0/16 via spoke-eus-web.',
        'Control: the explicit external destination 8.8.8.8 (not an owned private endpoint) still selects 0.0.0.0/0 policy/Firewall in defaultRouteTable and policy/Internet in the firewall table, with exactly hub-eus-sec inspection. Internet return traffic is unassessed. A local 10.10.1.4 to 10.10.2.4 trace never enters the hub or firewall.',
      ],
    },
    suggestedExperiment: 'Trace Customer Portal 10.10.1.4 to Ashburn 172.16.10.4 and independently back. Disable only East US Secured Hub Private routing intent: both private directions still deliver but bypass the firewall. Keep Internet intent enabled and verify 8.8.8.8 still traverses it. Restore Private intent.',
  },
  'spoke-bgp-nva-transit': {
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02',
      sources: [{
        title: 'BGP peering with a virtual hub: Transit VNet connectivity',
        url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/scenario-bgp-peering-hub#transit-vnet-connectivity',
      }],
      adaptation: 'Mechanism-only mapping: the downstream VNet is explicitly attached to a modeled NVA, not transitively peered. The model abstracts the downstream return UDR and NVA forwarding; dual BGP sessions, vendor configuration and Azure provisioning are unassessed. Disabling the BGP connection withdraws its routes and its modeled return attachment, not merely one BGP advertisement. ' + limits,
      witnesses: [
        'Owned pair: Production Workloads 10.1.1.4 and downstream AI Shared Services 10.99.1.4. hub-cus/defaultRouteTable selects 10.99.0.0/16 bgp/SpokeNVA/conn-nva-cus, nvaSpokeId spoke-cus-nva. Forward and independent return both deliver through that NVA, without a hub firewall. Return uses the NVA advertisement for 10.1.0.0/16 and the hub system/VNet/spoke-cus-workloads winner.',
        'Disable only Transit NVA BGP Peering (conn-nva-cus): 10.99.0.0/16 disappears from the hub table and both downstream directions become unreachable. No enabled NVA attachment remains for the return. Restore the connection to recover both directions.',
        'Control: the hosting Transit NVA Spoke 10.10.1.4 remains directly reachable from Production and back via system/VNet routes, with neither an NVA transit hop nor a hub firewall. Negative: unowned 192.0.2.4 remains unreachable. The hosting 10.10.0.0/16 is not evidence that downstream 10.99.0.0/16 is reachable.',
      ],
    },
    suggestedExperiment: 'Trace Production 10.1.1.4 to downstream AI 10.99.1.4 and independently back. Disable only Transit NVA BGP Peering (conn-nva-cus), not Learn site routes: the downstream route and both paths disappear, while hosting VNet 10.10.1.4 stays reachable both ways. Re-enable the peering.',
  },
  'default-example': {
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02',
      sources: [mapSource, {
        title: 'Virtual WAN: Drop inbound routes from branch sites',
        url: 'https://learn.microsoft.com/en-us/azure/virtual-wan/route-maps-drop-inbound-branch-sites#workflow',
      }],
      adaptation: 'Mechanism-only mapping to an inbound branch prefix filter and inter-hub propagation, not a reproduction of the published two-hub design. Preparation creates an unassigned New York prefix filter; the isolated experiment changes only its inbound assignment. Other transports and route-map features are outside this contract. ' + limits,
      witnesses: [
        'Owned pair: Europe applications 10.1.1.4 and New York office 10.30.1.4. Initially eu/defaultRouteTable selects 10.30.0.0/16 bgp/VPN/vpn-us with remote=true and originHubId=us; us/defaultRouteTable selects the same local connection. Forward traverses eu then us, while the independent return traverses us then eu using 10.1.0.0/16 system/VNet/eu-apps. Neither direction traverses a firewall.',
        'Prepare an unassigned Americas hub (us) route map named New York prefix filter: one Route-prefix Equals 10.30.0.0/16, Drop, Terminate rule. Attach it only inbound on New York VPN (vpn-us). The prefix disappears from both hub BGP and default route tables; Europe-to-New York becomes unreachable but New York-to-Europe still delivers without inspection. Removing only the assignment restores the baseline.',
        'Control: Europe 10.1.1.4 to London datacenter 10.20.1.4 and back remains delivered without inspection, with 10.20.0.0/16 bgp/ExpressRoute/er-eu in eu/defaultRouteTable. Negative: unowned 192.0.2.4 remains unreachable. Dropping inbound branch reachability does not withdraw advertisements sent to that branch.',
      ],
    },
    suggestedExperiment: 'Prepare an unassigned New York prefix filter on Americas hub: Equals 10.30.0.0/16, Drop, Terminate. Trace Europe 10.1.1.4 to New York 10.30.1.4 and independently back. Assign that map only inbound on New York VPN (vpn-us): only the forward path fails. London 10.20.1.4 remains reachable both ways. Unassign the map to restore.',
  },
  'three-hub-all-features-asymmetric': {
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [preferenceSource, mapSource, intentSource],
      adaptation: 'Specialist regression fixture only, not a clean architecture qualification. Bounded fault manifest: F1 is transport asymmetry for EMEA ERP and Amsterdam; both directions still traverse the same WEU firewall. The name does not prove asymmetric inspection. Sources support individual mechanisms only. No exhaustive diagnostic, all-feature or deployment qualification. ' + limits,
      witnesses: [
        'F1 owned pair: EMEA ERP 10.10.1.4 and Amsterdam Core DC 10.110.1.4. WEU defaultRouteTable selects 10.0.0.0/8 policy/Firewall; its firewall onward table selects 10.110.0.0/16 bgp/ExpressRoute/er-hub-weu. Forward delivers by ExpressRoute while the independent return delivers only through conn-vpn-ams-weu. Both require exactly hub-weu inspection, forbidding other hub firewalls.',
        'Clear only the prepend list [64496, 64496] in WEU-ER-Out-Prepend-64496 (rm-weu-er-out-prepend). Forward remains ExpressRoute; the return becomes equal-cost VPN plus er-site-ams via er-hub-weu. This restores an ER return option, not guaranteed single-path symmetry. Restoring the list reproduces F1.',
        'Control: APAC Manufacturing 10.30.1.4 and Tokyo SD-WAN 10.140.1.4 deliver independently both ways with exactly hub-jpe inspection before and after; firewall onward route 10.140.0.0/16 is bgp/SDWAN/conn-sdwan-tokyo-jpe. Negative: 192.0.2.4 from APAC remains unreachable.',
        'Unqualified remainder: the EUS-VPN-In-Summarize-NYC map is a permit-only no-op, not a summarization witness. Existing 64496 prepends are synthetic documentation-AS inputs, not production ASN guidance. NVA vendor forwarding, every other pair and diagnostic completeness are not assessed by this bounded manifest.',
      ],
    },
    suggestedExperiment: 'For F1, trace EMEA ERP 10.10.1.4 to Amsterdam 10.110.1.4 and independently back. Clear only [64496, 64496] from WEU-ER-Out-Prepend-64496: forward remains ER and the return gains an equal-cost ER option alongside VPN, not guaranteed symmetry. Both directions still inspect at WEU. Keep Tokyo as the unaffected control; restore the list.',
  },
}
