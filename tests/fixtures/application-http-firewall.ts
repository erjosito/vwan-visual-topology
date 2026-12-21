import { applicationHttpRequest, applicationHttpTopology } from './application-http'
import type { ApplicationRequest, FirewallProxyConfiguration } from '../../src/application'
import { migrateFirewallPolicy } from '../../src/firewall-policy-edit'

export function applicationHttpFirewallTopology(mode: 'parallel' | 'network' | 'application' | 'dnat' = 'network') {
  const topology = applicationHttpTopology(), proxy = topology.vnets.find((entry) => entry.id === 'proxy')!
  proxy.subnets.push({ id: 'firewall-subnet', name: 'AzureFirewallSubnet', prefix: '10.92.2.0/26', defaultOutboundAccess: false })
  proxy.appliances.push({ id: 'firewall', name: 'Original Firewall', kind: 'azure-firewall', subnetId: 'firewall-subnet',
    privateIp: '10.92.2.4', enableIpForwarding: true, staticRoutes: [] })
  const config: FirewallProxyConfiguration = { applianceId: 'firewall', policyId: 'original-policy', sku: 'Standard', configuration: 'complete',
    parentPolicy: 'none', dnat: mode === 'dnat' ? 'declared' : 'none', threatIntelligence: 'off', idps: 'off', tlsInspection: 'off',
    provisioningState: 'succeeded', explicitProxy: { enabled: false, httpPort: 3128 },
    collections: [{ id: 'network-collection', groupId: 'original-group', groupPriority: 100, priority: 100, action: 'allow', type: 'network',
      rules: [{ id: 'network-rule', sourcePrefixes: ['10.92.1.0/24'], destinationPrefixes: ['10.93.1.0/24'], destinationPorts: [15433], protocol: 'tcp' }] }],
    dnsBindings: [{ id: 'original-dns', host: 'app.example.test', backend: { workloadId: 'backend-vm', nicId: 'backend-nic', ipConfigurationId: 'backend-ip' } }] }
  if (mode === 'application') config.collections = [{ id: 'application-collection', groupId: 'original-group', groupPriority: 100, priority: 100,
    action: 'allow', type: 'application', rules: [{ id: 'application-rule', protocol: 'http', port: 15433,
      sourcePrefixes: ['10.92.1.0/24'], targetFqdns: ['app.example.test'] }] }]
  topology.application!.services.push({ id: 'firewall-service', name: 'Original Firewall policy', kind: 'azure-firewall', owner: { kind: 'vnet', id: 'proxy' },
    references: [{ kind: 'appliance', owner: { kind: 'vnet', id: 'proxy' }, id: 'firewall' }], unsupportedFeatures: [], firewallProxy: config })
  for (const peering of topology.vnetPeerings) { peering.aToB.allowForwardedTraffic = true; peering.bToA.allowForwardedTraffic = true }
  topology.udrTables.push({ id: 'backend-return', name: 'Backend return and egress', disableBgpRoutePropagation: false, routes: [
    { id: 'default-firewall', name: 'Default egress to Firewall', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.2.4', enabled: true },
    ...(mode === 'network' ? [{ id: 'appgw-return', name: 'AppGW return via Firewall', prefix: '10.92.1.0/24',
      nextHopType: 'VirtualAppliance' as const, nextHopIp: '10.92.2.4', enabled: true }] : []),
  ] })
  topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId = 'backend-return'
  if (mode === 'network' || mode === 'application') {
    topology.udrTables.push({ id: 'gateway-forward', name: 'AppGW to backend via Firewall', disableBgpRoutePropagation: false, routes: [
      { id: 'backend-firewall', name: 'Backend via Firewall', prefix: '10.93.1.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.2.4', enabled: true },
    ] })
    proxy.subnets[0].routeTableId = 'gateway-forward'
  }
  topology.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules', publicIpIds: [], privateRanges: ['IANAPrivateRanges'] }]
  if (mode === 'application') topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.2.0/26']
  if (mode === 'dnat') {
    topology.inventory!.publicIps.push({ id: 'firewall-public', name: 'Firewall ingress', address: '203.0.113.20', sku: 'Standard', allocation: 'Static' })
    topology.inventory!.routerDnatPolicies = [{ kind: 'firewall-dnat', owner: { kind: 'appliance', id: 'firewall' }, publicIpIds: ['firewall-public'],
      rules: [{ id: 'original-dnat', name: 'To original AppGW frontend', priority: 100, protocol: 'tcp', sourcePrefixes: ['0.0.0.0/0'],
        publicIpId: 'firewall-public', frontendPort: 8443, target: { kind: 'application-frontend', serviceId: 'appgw', frontendId: 'private' }, translatedPort: 443 }] }]
  }
  return topology
}

export const applicationHttpFirewallRequest = (): Extract<ApplicationRequest, { kind: 'http' }> => ({
  ...applicationHttpRequest(), client: { kind: 'external', address: '198.51.100.10' }, ingressPublicIpId: 'firewall-public', port: 8443,
})

export function applicationInspectedFrontendTopology() {
  const topology = applicationHttpFirewallTopology('parallel')
  const gateway = topology.application!.services.find(service => service.id === 'appgw')!.httpProxy!
  gateway.listener.host = 'app.example.test'
  gateway.backendScheme = 'https'; gateway.backendPort = 443
  const config = topology.application!.services.find(service => service.firewallProxy)!.firewallProxy!
  config.sku = 'Premium'; config.tlsInspection = 'enabled'
  config.collections = [{ id: 'inspected-collection', groupId: 'original-group', groupPriority: 100, priority: 100, action: 'allow', type: 'application',
    rules: [{ id: 'inspected-rule', protocol: 'https', port: 443, sourcePrefixes: ['100.64.1.0/24'], targetFqdns: ['app.example.test'], terminateTls: true }] }]
  config.dnsBindings = [{ id: 'frontend-dns', host: 'app.example.test', backend: { kind: 'application-frontend', serviceId: 'appgw', frontendId: 'private' } }]
  topology.udrTables.push({ id: 'client-interception', name: 'Client to original frontend via Firewall', disableBgpRoutePropagation: false,
    routes: [{ id: 'frontend-firewall', name: 'Intercept original frontend', prefix: '10.92.1.0/24', nextHopType: 'VirtualAppliance',
      nextHopIp: '10.92.2.4', enabled: true }] })
  topology.vnets.find(vnet => vnet.id === 'client')!.subnets[0].routeTableId = 'client-interception'
  topology.inventory!.networkSecurityGroups![0].rules[0].destinationPorts = ['443']
  const canonical = migrateFirewallPolicy(topology, 'firewall')
  canonical.inventory!.firewallPolicies![0].dnsProxy = { enabled: false, servers: [], configuration: 'complete' }
  return canonical
}
