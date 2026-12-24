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
  {
    id: 'nva-dual-nic-private-transit', title: 'One NVA VM, two forwarding interfaces',
    summary: 'Separate LAN/WAN NICs on one original VM, explicit guest routes and independent private return routing.',
    category: 'validation', track: 'security-inspection', difficulty: 'intermediate', disposition: 'kept', role: 'reference',
    purpose: 'Distinguish guest egress-interface selection from the Azure routes and filtering on that interface.',
    prerequisites: 'Subnet UDRs, NIC ownership and guest IP forwarding.',
    concepts: ['Original VM identity', 'Guest routes', 'Ingress and egress interfaces'],
    capabilities: ['Subnet effective routes', 'Path and symmetry tracing', 'Interface-specific subnet/NIC NSGs'],
    limitations: ['Private routing with authored guest forwarding and no-NAT assumptions only. No public ingress/egress, BGP/overlay composition, dual-LB HA, Gateway LB, guest firewall or live-session qualification.'],
    suggestedExperiment: 'Trace Client 10.80.1.4 to Server 10.80.4.4 and back. In VNet detail, inspect LAN/WAN NIC ownership and guest routes. Disable guest-servers: only the forward leg loses its guest route. Restore it, then simulate failure of the original NVA VM to stop both legs.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-24', sources: [routingSource, {
        title: 'OPNazure: original two-NIC VM wiring',
        url: 'https://github.com/dmauser/opnazure/blob/c24b25b2d2b955e6e3f097b76b199fba962795a9/bicep/modules/VM/opnsense.bicep#L47-L136',
      }],
      adaptation: 'Independently authored private-transit mechanism, not the full OPNazure deployment. Guest forwarding and no NAT are explicit assumptions; NIC references retain one backing VM. Azure/Vendor runtime behavior has not been live-validated.',
      witnesses: [
        'Client selects clients-to-nva via 10.80.2.4; guest-servers selects WAN 10.80.3.4. Independent return selects servers-to-nva via 10.80.3.4; guest-clients selects LAN 10.80.2.4. Both legs traverse the same original nva identity.',
        'Disabling guest-servers drops only the forward lookup; disabling Azure IP forwarding or failing nva stops transit through both NICs. Egress-subnet UDRs and the actual ingress/egress NIC NSGs are checked separately.',
      ],
    },
  },
  {
    id: 'opnazure-active-active', title: 'Active-Active: original dual-NIC, dual-LB firewalls',
    summary: 'Two original VMs: nonfloating internal HA ports on LAN and public management, floating service and outbound rules on WAN.',
    category: 'validation', track: 'security-inspection', difficulty: 'advanced', disposition: 'kept', role: 'reference',
    purpose: 'Distinguish independent LB selection from declared guest NAT and independently evaluated return routing.',
    prerequisites: 'TwoNics guest routing, original NIC ownership and explicit NAT declarations.',
    concepts: ['Original VM identity', 'Guest routes', 'Interface-bound NAT', 'Independent load balancers'],
    capabilities: ['Subnet effective routes', 'Interface-specific subnet/NIC NSGs', 'Declared guest SNAT and DNAT'],
    limitations: ['Authored addresses, health and guest behavior only. No common LB hashing, guaranteed cross-LB symmetry, synchronized guest sessions, live Azure proof, BGP/overlay, NAT Gateway or Gateway LB/VXLAN composition.'],
    suggestedExperiment: 'Trace Windows-VM to 8.8.8.8:443: internal LAN selection, guest WAN SNAT, then public LB outbound SNAT. Trace external 198.51.100.20 to OPNsense-PublicIP:3389: independent public selection and guest DNAT plus LAN source translation. Compare management ports 50443/50444. Enable return-blackhole or fail an original VM; unknown health never supplies a passing selection.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-24', sources: [routingSource, {
        title: 'OPNazure Active-Active original LB and VM wiring',
        url: 'https://github.com/dmauser/opnazure/blob/c24b25b2d2b955e6e3f097b76b199fba962795a9/bicep/main.bicep',
      }, {
        title: 'Microsoft HA ports supported configurations and flow symmetry',
        url: 'https://learn.microsoft.com/azure/load-balancer/load-balancer-ha-ports-overview',
      }],
      adaptation: 'Native declarations preserve the original resource names and nonfloating ILB/floating public service choices. Dynamic private allocations and public IP are authored examples, not capture. Guest DNAT corresponds to opting into InboundDNATTargetIP; explicit LAN source translation establishes return to the selected firewall. No deployment or runtime guest readiness is certified.',
      witnesses: [
        'Windows-VM 10.0.2.4 uses ILB 10.0.1.10 to an original LAN NIC; guest SNAT changes the forwarded source to that VM WAN, then its public LB outbound rule maps to 203.0.113.80. NVA-originated egress has no guest workload SNAT stage.',
        'Floating public service preserves the public destination at WAN NSG evaluation. Guest DNAT targets Windows-VM with selected LAN source translation. Public probe health and selection are independent of LAN probes; management NAT targets its original WAN NIC without service DNAT.',
        'Enable return-blackhole on the selected VM: independent reply fails without changing forward egress. Unknown guest behavior or probe eligibility remains unassessed; whole-VM failure affects both original NICs. Preserve-client DNAT does not guarantee return through the public-selected VM.',
      ],
    },
  },
  {
    id: 'opnazure-twonics', title: 'TwoNics: workload egress and independent guest return',
    summary: 'One original WAN-primary/LAN NVA, forwarded Windows egress, declared guest NAT and a management-source bypass.',
    category: 'validation', track: 'security-inspection', difficulty: 'intermediate', disposition: 'kept', role: 'reference',
    purpose: 'Separate workload forwarding, guest WAN SNAT, platform public-IP mapping and independently evaluated return routing.',
    prerequisites: 'Subnet UDRs, original NIC ownership, explicit guest routing and packet tuples.',
    concepts: ['Original VM identity', 'Guest routes', 'Interface-bound NAT', 'Management return exception'],
    capabilities: ['Subnet effective routes', 'Path and symmetry tracing', 'Interface-specific subnet/NIC NSGs', 'Declared guest SNAT and DNAT'],
    limitations: ['Authored guest assumptions only; no inferred guest policy, readiness, live sessions, BGP/overlay, dual-LB HA, NAT Gateway or Gateway LB composition.'],
    suggestedExperiment: 'Trace Windows workload to external 8.8.8.8:443. Inspect LAN ingress, WAN guest SNAT and pip-opn mapping. Enable guest-return-blackhole: forward remains reachable but reply fails. Disable it again. Compare management source 203.0.113.10 with another public client.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-24', sources: [routingSource, {
        title: 'OPNazure TwoNics architecture and optional management routing',
        url: 'https://github.com/dmauser/opnazure/blob/c24b25b2d2b955e6e3f097b76b199fba962795a9/README.md#architecture',
      }],
      adaptation: 'Independently authored native model of the WAN-primary/LAN single-VM shape, with WindowsVMRouteThroughFirewall explicitly enabled. Guest forwarding/NAT are declarations, not Azure capture. manual-rdp is an optional manually authored guest port forward; InboundDNATTargetIP automation in the source is Active-Active-only. No equivalent Bicep or live Azure validation is claimed.',
      witnesses: [
        'Forwarded workload: vm-windows 10.0.2.4 selects default-to-lan 10.0.1.4; guest-default selects WAN 10.0.0.4. Guest SNAT maps the workload to WAN, then pip-opn maps to 20.80.0.10. Conditional inverse mappings precede independent guest-windows return via LAN.',
        'Return failure: enable the authored guest-return-blackhole /32 diagnostic route. Forward egress is unchanged; only the independent reply drops. Merely disabling guest-windows can select WAN plus Azure VnetLocal and is not assumed to fail. Unknown: guestTranslation unknown or unknown captured WAN egress keeps translation unassessed. Failure: simulated opnsense VM failure stops both NICs.',
        'Management: public pip-windows RDP from 203.0.113.10 returns directly through management /32 Internet, bypassing the firewall. Disable management and the reply crosses the wrong translation owner. Detach rt-windows and keep the route table: new outbound uses the workload public IP, not the firewall.',
        'Manual DNAT: external 198.51.100.20:49152 to pip-opn TCP 3389 maps platform public IP to WAN, then guest DNAT to vm-windows. WAN inbound and LAN outbound NSGs see different destination tuples. Its independent default return uses opnsense; a client matching management /32 bypasses it and fails symmetry.',
      ],
    },
  },
]
