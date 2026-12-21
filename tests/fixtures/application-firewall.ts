import { applicationTcpTopology } from './application-tcp'
import type { ApplicationRequest } from '../../src/application'
import { migrateFirewallPolicy } from '../../src/firewall-policy-edit'
import { resolveFirewallPolicy } from '../../src/firewall-policy'

export function applicationFirewallTopology() {
  const topology = applicationTcpTopology()
  topology.name = 'Original Firewall explicit proxy with isolated overlapping clients'
  const network = topology.vnets.find((entry) => entry.id === 'proxy')!
  network.subnets[0].name = 'AzureFirewallSubnet'
  network.subnets[0].prefix = '10.92.1.0/26'
  network.appliances = [{ id: 'firewall', name: 'Original Firewall', kind: 'azure-firewall', subnetId: 'proxy-subnet',
    privateIp: '10.92.1.4', enableIpForwarding: true, staticRoutes: [] }]
  const allow = topology.inventory!.networkSecurityGroups![0].rules[0]
  allow.sources = ['10.92.1.0/26']; allow.destinationPorts = ['443']
  topology.application = { version: 1, dnsProfiles: [], services: [{
    id: 'firewall-service', name: 'Original Firewall proxy', kind: 'azure-firewall', owner: { kind: 'vnet', id: 'proxy' },
    references: [{ kind: 'appliance', owner: { kind: 'vnet', id: 'proxy' }, id: 'firewall' }], unsupportedFeatures: [],
    firewallProxy: { applianceId: 'firewall', policyId: 'original-policy', sku: 'Standard', configuration: 'complete',
      parentPolicy: 'none', dnat: 'none', threatIntelligence: 'off', idps: 'off', tlsInspection: 'off', provisioningState: 'succeeded',
      explicitProxy: { enabled: true, httpPort: 3128 },
      collections: [{ id: 'original-collection', groupId: 'original-group', groupPriority: 100, priority: 100, action: 'allow',
        type: 'application', rules: [{ id: 'original-https-rule', sourcePrefixes: ['100.64.1.0/24'], targetFqdns: ['app.example.test'], protocol: 'https', port: 443 }] }],
      dnsBindings: [{ id: 'original-dns-binding', host: 'app.example.test',
        backend: { workloadId: 'backend-vm', nicId: 'backend-nic', ipConfigurationId: 'backend-ip' } }] },
  }] }
  return topology
}
export const applicationFirewallRequest = (): Extract<ApplicationRequest, { kind: 'firewall-proxy'; mode: 'explicit' }> => ({
  version: 1, kind: 'firewall-proxy', serviceId: 'firewall-service', mode: 'explicit', proxyPort: 3128, scheme: 'https', host: 'app.example.test',
  sourcePort: 49152, port: 443, client: { kind: 'workload', workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
})

export function applicationFirewallTransparentTopology() {
  const topology = applicationFirewallTopology()
  topology.application!.services[0].firewallProxy!.explicitProxy.enabled = false
  topology.udrTables.push({ id: 'client-steering', name: 'Client application interception', disableBgpRoutePropagation: false,
    routes: [{ id: 'original-firewall-route', name: 'Original Firewall', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.1.4', enabled: true }] })
  topology.vnets.find((entry) => entry.id === 'client')!.subnets[0].routeTableId = 'client-steering'
  return topology
}
export const applicationFirewallTransparentRequest = (): Extract<ApplicationRequest, { kind: 'firewall-proxy'; mode: 'transparent' }> => ({
  version: 1, kind: 'firewall-proxy', serviceId: 'firewall-service', mode: 'transparent', scheme: 'https', host: 'app.example.test',
  sourcePort: 49152, port: 443, destinationAddress: '10.93.1.4',
  client: { kind: 'workload', workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
})

export function applicationFirewallRemoteTopology(kind: 'external' | 'vpn' | 'er', transparent = false) {
  const topology = migrateFirewallPolicy(transparent ? applicationFirewallTransparentTopology() : applicationFirewallTopology(), 'firewall')
  const policy = resolveFirewallPolicy(topology, 'firewall')!
  policy.dnsProxy = { enabled: false, servers: [], configuration: 'complete' }
  policy.snat.configuration = 'complete'
  if (kind === 'external') {
    topology.inventory!.publicIps.push({ id: 'firewall-data-public', name: 'Firewall data-path public IP',
      sku: 'Standard', allocation: 'Static', address: '198.51.100.20' })
    policy.snat.publicIpIds = ['firewall-data-public']
    policy.dnsBindings[0].backend = { kind: 'external', address: '203.0.113.80' }
  } else {
    policy.dnsBindings[0].backend = { kind: 'site', siteId: 'branch-original', address: '10.250.0.10' }
    topology.sites = [{ id: 'branch-original', name: 'Original branch', asn: 65001, prefixes: ['10.250.0.0/24'] }]
    const network = topology.vnets.find(vnet => vnet.id === 'proxy')!
    network.subnets.push({ id: 'proxy-gateway-subnet', name: 'GatewaySubnet', prefix: '10.92.255.0/27' })
    network.gateways.push({ id: 'proxy-gateway', name: 'Original gateway', kind: kind === 'vpn' ? 'Vpn' : 'ExpressRoute',
      asn: 65515, bgpEnabled: true, enabled: true })
    if (kind === 'vpn') topology.vpnConnections.push({ id: 'branch-vpn', name: 'Original branch VPN', siteId: 'branch-original',
      targetKind: 'vnet-gateway', targetId: 'proxy-gateway', bgpEnabled: true, enabled: true })
    else {
      topology.erLocations = [{ id: 'branch-msee', name: 'London', peeringLocation: 'London', sku: 'Standard' }]
      topology.erLinks = [
        { id: 'branch-er-azure', name: 'Original Azure ER', locationId: 'branch-msee', targetKind: 'vnet-gateway', targetId: 'proxy-gateway', enabled: true },
        { id: 'branch-er-site', name: 'Original site ER', locationId: 'branch-msee', targetKind: 'site', targetId: 'branch-original', enabled: true },
      ]
    }
  }
  return topology
}
