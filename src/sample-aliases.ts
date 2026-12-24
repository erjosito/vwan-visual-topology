import type { SampleGalleryEntry } from './sample-catalog'

export const SAMPLE_COLLECTIONS = [
  { id: 'flagship', label: 'Reference topologies' },
  { id: 'validation', label: 'Validation scenarios' },
  { id: 'application-gateway', label: 'Application Gateway' },
] as const

export const AZURE_NET_SAMPLE_OPTIONS: readonly Pick<SampleGalleryEntry, 'id' | 'title' | 'category'>[] = [
  { id: 'minimal-vnet-peering', title: 'Can two peered VNets communicate directly?', category: 'flagship' },
  { id: 'minimal-peering-route-override', title: 'Why does one address fail across healthy peering?', category: 'validation' },
  { id: 'minimal-bgp-lpm', title: 'Why does BGP bypass a broader inspection route?', category: 'flagship' },
  { id: 'minimal-udr-next-hops', title: 'What does each configured UDR next hop do?', category: 'flagship' },
  { id: 'nva-dual-nic-private-transit', title: 'One NVA VM, two forwarding interfaces', category: 'validation' },
  { id: 'opnazure-active-active', title: 'Active-Active: original dual-NIC, dual-LB firewalls', category: 'validation' },
  { id: 'opnazure-twonics', title: 'TwoNics: workload egress and independent guest return', category: 'validation' },
  { id: 'appgw-only', title: 'Basic Application Gateway', category: 'application-gateway' },
  { id: 'appgw-firewall-parallel', title: 'Application Gateway in parallel with Azure Firewall', category: 'application-gateway' },
  { id: 'appgw-behind-firewall', title: 'Application Gateway behind Azure Firewall', category: 'application-gateway' },
  { id: 'appgw-before-firewall', title: 'Application Gateway in front of Azure Firewall', category: 'application-gateway' },
  { id: 'firewall-return-asymmetry-risk', title: 'Can a hub-wide UDR make Firewall replies asymmetric?', category: 'validation' },
  { id: 'gateway-subnet-hub-udr-risk', title: 'Does a hub-wide GatewaySubnet UDR break coexistence rules?', category: 'validation' },
  { id: 'multi-hub-vwan-baseline', title: 'Multi-region Virtual WAN spoke connectivity', category: 'flagship' },
  { id: 'azure-vnet-indirect-firewall', title: 'Virtual WAN indirect spoke through Azure Firewall', category: 'flagship' },
  { id: 'subnet-peering', title: 'Selected subnet peering', category: 'validation' },
  { id: 'connected-vnet-groups', title: 'Regional and global connected VNet groups', category: 'flagship' },
  { id: 'hub-spoke-firewall-udr', title: 'Hub-and-Spoke + AzFW + GatewaySubnet UDR', category: 'flagship' },
  { id: 'ars-sdwan-nva-coexistence', title: 'Azure Route Server + SD-WAN BGP NVA + ER/VPN B2B', category: 'flagship' },
  { id: 'dual-hub-vnra-global-peering', title: 'Dual-Region Managed VNRA + Chained Global Peering UDRs', category: 'flagship' },
  { id: 'hybrid-vwan-and-hub-spoke', title: 'Hybrid Virtual WAN Secured Hub + Classic Hub-and-Spoke', category: 'flagship' },
  { id: 'enterprise-vnet-all-features-showcase', title: 'Multi-region VNet diagnostic stress case', category: 'validation' },
  { id: 'uc1-hub-spoke-nva-ars-baseline', title: 'UC1 · Hub & Spoke + NVA + Route Server Baseline', category: 'validation' },
  { id: 'uc2-gateway-subnet-missing-udr-asymmetry', title: 'UC2 · GatewaySubnet Missing Return UDR Asymmetry', category: 'validation' },
  { id: 'uc3-bgp-propagation-and-peering-gates', title: 'UC3 · BGP Route Propagation & Peering Gates', category: 'validation' },
  { id: 'uc4-private-endpoint-udr-override', title: 'UC4 · Private Endpoint /32 System Route vs RouteTableEnabled', category: 'validation' },
  { id: 'uc5-ars-branch-to-branch-and-bgp-selection', title: 'UC5 · ARS Branch-to-Branch Route Exchange', category: 'validation' },
  { id: 'uc6-ars-default-route-self-blackhole', title: 'UC6 · ARS 0.0.0.0/0 NVA Self-Loop Blackhole Trap', category: 'validation' },
  { id: 'uc7-bgp-lpm-bypasses-summary-udr', title: 'UC7 · BGP /16 LPM Bypassing /8 Summary UDR', category: 'validation' },
  { id: 'uc8-udr-next-hop-types-and-vng-transit-trap', title: 'UC8 · UDR Next Hops & Invalid Gateway Transit', category: 'validation' },
  { id: 'uc9-expressroute-hairpin-two-vnets', title: 'UC9 · Cross-VNet Transit via Shared ExpressRoute Location', category: 'validation' },
]

const aliases: Record<string, readonly string[]> = {
  'azure-vnet-indirect-firewall': [],
  'subnet-peering': [],
  'connected-vnet-groups': [],
  'hub-spoke-firewall-udr': ['hub-spoke-firewall', 'azfw-hub-spoke'],
  'ars-sdwan-nva-coexistence': ['ars-sdwan', 'route-server-sdwan'],
  'dual-hub-vnra-global-peering': ['dual-hub-vnra', 'global-peering-udr'],
  'hybrid-vwan-and-hub-spoke': ['hybrid-coexistence', 'vwan-hub-spoke-coexistence'],
  'enterprise-vnet-all-features-showcase': ['enterprise-showcase', 'all-features-vnet'],
  'uc1-hub-spoke-nva-ars-baseline': ['uc1', 'uc1-baseline'],
  'uc2-gateway-subnet-missing-udr-asymmetry': ['uc2', 'uc2-missing-udr'],
  'uc3-bgp-propagation-and-peering-gates': ['uc3', 'uc3-peering-gates'],
  'uc4-private-endpoint-udr-override': ['uc4', 'uc4-private-endpoint'],
  'uc5-ars-branch-to-branch-and-bgp-selection': ['uc5', 'uc5-ars-selection'],
  'uc6-ars-default-route-self-blackhole': ['uc6', 'uc6-self-loop'],
  'uc7-bgp-lpm-bypasses-summary-udr': ['uc7', 'uc7-lpm-bypass'],
  'uc8-udr-next-hop-types-and-vng-transit-trap': ['uc8', 'uc8-next-hop-types'],
  'uc9-expressroute-hairpin-two-vnets': ['uc9', 'uc9-er-hairpin'],
}
const index = new Map(Object.entries(aliases).flatMap(([id, names]) => [id, ...names].map(name => [name, id] as const)))

export function resolveSampleIdAlias(requestedId: string): string {
  return index.get(requestedId.trim().toLowerCase()) ?? requestedId.trim()
}
