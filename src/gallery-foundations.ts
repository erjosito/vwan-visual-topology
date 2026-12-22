import type { SampleGalleryEntry } from './sample-catalog'

const routingSource = { title: 'Azure traffic routing: User-defined routes', url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes' }
const selectionSource = { title: 'Azure traffic routing: How Azure selects routes', url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing' }
const peeringSource = { title: 'VNet peering: Connectivity', url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-network-peering-overview#connectivity' }
const limits = 'Native steady-state routing only; no live Azure, firewall policy, NAT/session, application availability, HA or elapsed convergence qualification.'
const adaptation = 'Independently authored minimal mechanism example, not a copied architecture or book figure. Only the listed route and path experiment is qualified.'
const capabilities = ['Subnet effective routes', 'Path and symmetry tracing']

export const FOUNDATION_SAMPLE_GALLERY: readonly SampleGalleryEntry[] = [
  {
    id: 'minimal-vnet-peering', title: 'Can two peered VNets communicate directly?',
    summary: 'Two VNets, one workload subnet each and one whole-VNet peering. No gateway, appliance or UDR is required.',
    category: 'flagship', track: 'foundations-selection', difficulty: 'foundational', disposition: 'kept', role: 'reference',
    purpose: 'Start with healthy direct peering before studying overrides or selected-subnet scope.',
    prerequisites: 'IPv4 prefixes and VNet peering.',
    concepts: ['Whole-VNet peering', 'Direct routing'], capabilities, limitations: [limits],
    suggestedExperiment: 'Trace 10.40.1.4 to 10.41.1.4 and back. Disable Direct A-B peering: both cross-VNet directions drop, while 10.40.1.4 to 10.40.1.5 stays local. Re-enable the peering.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [peeringSource], adaptation,
      witnesses: [
        'In sub-a, 10.41.1.4 selects 10.41.0.0/16 / System / VNetPeering; sub-b selects 10.40.0.0/16 / System / VNetPeering for 10.40.1.4. Both owned endpoints deliver independently with no appliance traversal.',
        'Disabling peer-a-b removes the peering winners in both tables and both directions drop at the reserved-address blackhole. The owned same-subnet control 10.40.1.5 remains delivered in both directions. Re-enabling restores direct delivery.',
      ],
    },
  },
  {
    id: 'minimal-peering-route-override', title: 'Why does one address fail across healthy peering?',
    enabled: true, secondaryTracks: ['routing-traps-diagnostics'],
    summary: 'The direct-peering companion adds only one /32 blackhole UDR. A neighboring destination still works.',
    category: 'validation', track: 'foundations-selection', difficulty: 'foundational', disposition: 'kept', role: 'fault-lab',
    purpose: 'Separate a destination-specific route override from a failed peering connection.',
    prerequisites: 'IPv4 prefixes and VNet peering.',
    concepts: ['Whole-VNet peering', 'Longest-prefix match', 'UDR next-hop types'], capabilities, limitations: [limits],
    suggestedExperiment: 'Trace 10.40.1.4 to 10.41.1.4 and back, then compare 10.41.1.5. Disable Block only B .4 in Workload A routes; only the blocked forward path changes to direct peering.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [peeringSource, routingSource, selectionSource], adaptation,
      witnesses: [
        'In sub-a, 10.41.1.4 selects 10.41.1.4/32 / User / None and drops; the independent return selects direct peering and delivers. Neighbor 10.41.1.5 delivers in both directions without appliances.',
        'Disabling block-b in rt-a changes only the affected forward winner to 10.41.0.0/16 / System / VNetPeering and restores delivery. The return and neighboring-address controls remain delivered. The peering stays enabled throughout.',
      ],
    },
  },
  {
    id: 'minimal-bgp-lpm', title: 'Why does BGP bypass a broader inspection route?',
    enabled: true, secondaryTracks: ['routing-traps-diagnostics'],
    summary: 'One VNet isolates prefix length from route-source priority using a workload, an NVA and a branch VPN gateway.',
    category: 'flagship', track: 'foundations-selection', difficulty: 'foundational', disposition: 'kept', role: 'reference',
    purpose: 'Compare /16 BGP against /8 UDR, then restore a matching /16 inspection UDR without a Route Server or inherited showcase.',
    prerequisites: 'IPv4 prefixes, UDRs and gateway-learned routes.',
    concepts: ['Longest-prefix match', 'BGP propagation', 'Asymmetric inspection'], capabilities, limitations: [limits],
    suggestedExperiment: 'Trace 10.50.1.4 to branch 10.250.0.100 and back. Disable Matching inspection /16 in Workload routes: /16 BGP beats the remaining /8 UDR and only outbound bypasses the NVA. Re-enable it to restore both inspection directions.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [routingSource, selectionSource], adaptation,
      witnesses: [
        'Owned endpoints are 10.50.1.4 in sub-work and 10.250.0.100 in branch-lpm. Baseline sub-work selects 10.250.0.0/16 / User / VirtualAppliance / 10.50.2.4; both directions deliver through nva-lpm.',
        'Disable only matching-inspection in rt-work: sub-work selects 10.250.0.0/16 / VirtualNetworkGateway / gw-vpn despite its active 10.0.0.0/8 UDR. Outbound delivers with no appliance; independent return still delivers through nva-lpm using sub-gw 10.50.1.0/24 / User / VirtualAppliance / 10.50.2.4. This intermediate state is deliberately asymmetric.',
        'The NVA forwarding subnet keeps gateway routing to the branch and VnetLocal routing to the workload, avoiding self-loops. Local control 10.50.1.4 to 10.50.1.5 remains delivered without appliances. Re-enabling the matching UDR restores required inspection in both directions.',
      ],
    },
  },
  {
    id: 'minimal-udr-next-hops', title: 'What does each configured UDR next hop do?',
    summary: 'One VNet demonstrates VirtualAppliance, VnetLocal, None and Internet with concrete lookups, separate from gateway-transit traps.',
    category: 'flagship', track: 'foundations-selection', difficulty: 'foundational', disposition: 'kept', role: 'reference',
    purpose: 'Learn four configured next-hop types with one controlled blackhole experiment.',
    prerequisites: 'IPv4 prefixes and basic UDRs.',
    concepts: ['UDR next-hop types', 'Appliance forwarding'], capabilities,
    limitations: [limits, 'No VirtualNetworkGateway UDR is configured. Internet and 198.18.0.4 are lookup-only witnesses, not owned application endpoints or proof of internet egress.'],
    suggestedExperiment: 'Inspect Workload A routes for 10.60.3.4, 10.60.1.5, 198.18.0.4 and 8.8.8.8. Trace 10.60.1.4 to 10.60.3.4 and back, then change Workload B via NVA to next-hop None. Only forward drops; restore VirtualAppliance 10.60.2.4.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-02', sources: [routingSource, selectionSource], adaptation,
      witnesses: [
        'In sub-a, all four winning routes are User: 10.60.3.0/24 / VirtualAppliance / 10.60.2.4, 10.60.1.0/24 / VnetLocal, 198.18.0.0/15 / None and 8.8.8.8/32 / Internet. No gateway or BGP component is present.',
        'Owned workload pair 10.60.1.4 (sub-a) and 10.60.3.4 (sub-b) initially delivers through nva-hops independently in both directions. Its separate forwarding subnet uses local onward routes. Changing only to-b in rt-a to None drops forward without appliance traversal; reverse remains delivered through nva-hops. Restore the original next hop.',
        'Owned local control 10.60.1.4 to 10.60.1.5 remains delivered without appliances. The explicit blackhole and Internet lookups are unchanged; selecting Internet is not proof of NAT or application reachability.',
      ],
    },
  },
]
