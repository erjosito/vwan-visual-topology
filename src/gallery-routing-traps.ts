import type { SampleGalleryEntry } from './sample-catalog'

const sources = [
  { title: "Don't let your Azure Routes bite you", url: 'https://blog.cloudtrooper.net/2020/11/28/dont-let-your-azure-routes-bite-you/' },
  { title: 'Azure traffic routing: User-defined routes', url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes' },
]
const adaptation = 'Independently authored small diagnostic examples inspired by the documented mechanisms, not reproductions of the article diagrams. Qualification covers configuration findings and repaired steady-state routes, not managed internals.'
const capabilities = ['Subnet effective routes', 'Path and symmetry tracing', 'Configuration risk diagnostics']

export const ROUTING_TRAP_SAMPLE_GALLERY: readonly SampleGalleryEntry[] = [
  {
    id: 'firewall-return-asymmetry-risk', title: 'Can a hub-wide UDR make Firewall replies asymmetric?',
    summary: 'A broad spoke UDR includes AzureFirewallSubnet as well as common services. Flag possible return-path asymmetry without inventing Firewall instances.',
    category: 'validation', track: 'routing-traps-diagnostics', difficulty: 'intermediate', disposition: 'kept', role: 'fault-lab',
    purpose: 'Distinguish a possible Firewall return-path risk from a proven asymmetric session or deterministic outage.',
    prerequisites: 'VNet peering, UDRs and public Firewall DNAT.',
    concepts: ['Firewall return-path risk', 'More-specific route exceptions'], capabilities,
    limitations: ['Managed Firewall instances, instance-local sessions and connection failure are not simulated. The frontend is not an invented instance address.'],
    suggestedExperiment: 'Open Diagnostics and find Possible asymmetric Firewall return path. In Application inspection routes, change Inspect hub from 10.90.0.0/16 to 10.90.2.0/24. The warning clears. Trace 10.91.1.4 to common services 10.90.2.4 and back: both still traverse Inspection Firewall. Undo to restore the risk.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-21', sources, adaptation,
      witnesses: [
        'The application subnet selects User / VirtualAppliance / 10.90.1.4 for possible return addresses in 10.90.1.0/26. The diagnostic names the original route, table, source subnet and Firewall. More-specific exceptions are evaluated using native route selection; a partial exception does not clear remaining risk.',
        'After narrowing risk-inspect-hub to 10.90.2.0/24, the Firewall subnet uses direct peering and the risk clears. Owned application/common-services endpoints remain delivered through risk-fw in both directions before and after the edit.',
      ],
    },
  },
  {
    id: 'gateway-subnet-hub-udr-risk', title: 'Does a hub-wide GatewaySubnet UDR break coexistence rules?',
    summary: 'An ER/VPN coexistence hub deliberately routes its whole hub prefix through a Firewall from GatewaySubnet. Diagnose the unsupported configuration, then narrow it.',
    category: 'validation', track: 'routing-traps-diagnostics', difficulty: 'intermediate', disposition: 'kept', role: 'fault-lab',
    purpose: 'Keep gateway infrastructure out of workload inspection routes without forecasting an internal BGP failure sequence.',
    prerequisites: 'ExpressRoute/VPN coexistence, GatewaySubnet and UDRs.',
    concepts: ['GatewaySubnet UDR', 'Unsupported coexistence configuration'], capabilities,
    limitations: ['The faulty configuration is retained for diagnosis. Internal BGP sessions, route withdrawal, failure timing and a deterministic workload outage are not modeled.'],
    suggestedExperiment: 'Open Diagnostics and inspect the GatewaySubnet coexistence error. In Gateway inspection routes, change Inspect hub services from 10.92.0.0/16 to 10.92.2.0/24; keep Inspect workload return unchanged. The coexistence finding clears. Trace branch 172.20.1.4 to workload 10.93.1.4 and common services 10.92.2.4 in both directions to verify preserved inspection. Undo restores the error.',
    qualification: {
      status: 'model-qualified', reviewedOn: '2026-12-21',
      sources: [...sources, { title: 'ExpressRoute and site-to-site VPN coexistence', url: 'https://learn.microsoft.com/en-us/azure/expressroute/expressroute-howto-coexist-resource-manager' }],
      adaptation,
      witnesses: [
        'The original Gateway inspection routes/Inspect hub services UDR covers GatewaySubnet 10.92.0.0/26, producing a gateway-coexistence error. This configuration finding is not evidence that a specific BGP session went down.',
        'Narrowing only coexist-inspect-hub to 10.92.2.0/24 removes the coexistence finding while preserving the explicit workload return route. In the repaired state, branch/workload and branch/common-services owned pairs deliver through coexist-fw independently in both directions.',
      ],
    },
  },
]
