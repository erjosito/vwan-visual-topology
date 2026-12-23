import { createEmptyAzNetTopology, type AzNetTopology } from '../azure-net/model'
import type { Requirement } from '../platform/contract'

export const hybridCapstoneScenarioId = 'v2-handover-ars-firewall'

export function hybridCapstoneTopology(exchange = false, forward = false, reverse = false): AzNetTopology {
  const topology = createEmptyAzNetTopology()
  topology.name = 'SD-WAN to ExpressRoute through Azure Firewall'
  topology.vnets = [{
    id: 'transit', name: 'Hybrid transit hub', region: 'swedencentral', role: 'hub',
    prefixes: ['10.80.0.0/16'],
    subnets: [
      { id: 'gateway', name: 'GatewaySubnet', prefix: '10.80.0.0/27', routeTableId: 'gateway-inspection' },
      { id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.80.1.0/27' },
      { id: 'sdwan-subnet', name: 'SD-WAN edge', prefix: '10.80.2.0/24', routeTableId: 'sdwan-inspection' },
      { id: 'firewall-subnet', name: 'AzureFirewallSubnet', prefix: '10.80.3.0/26' },
    ],
    gateways: [{ id: 'er-gateway', name: 'Datacenter ER gateway', kind: 'ExpressRoute',
      asn: 65515, bgpEnabled: true, enabled: true, sku: 'Standard' }],
    routeServer: { id: 'ars', name: 'Hybrid Route Server', subnetId: 'ars-subnet',
      enabled: true, branchToBranchTraffic: exchange, hubRoutingPreference: 'ExpressRoute',
      peerApplianceIds: ['sdwan-edge'] },
    appliances: [
      { id: 'sdwan-edge', name: 'SD-WAN edge', kind: 'nva-vm', subnetId: 'sdwan-subnet',
        privateIp: '10.80.2.4', asn: 65080, bgpEnabled: true, enableIpForwarding: true,
        advertisedPrefixes: ['172.22.1.0/24'],
        staticRoutes: [] },
      { id: 'azure-firewall', name: 'Azure Firewall', kind: 'azure-firewall', subnetId: 'firewall-subnet',
        privateIp: '10.80.3.4', enableIpForwarding: true, inspectsTraffic: true, staticRoutes: [] },
    ],
  }]
  topology.udrTables = [{ id: 'sdwan-inspection', name: 'SD-WAN datacenter inspection', region: 'swedencentral',
    disableBgpRoutePropagation: false, routes: [{ id: 'datacenter-inspection', name: 'ER datacenter inspection',
      prefix: '172.21.1.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.80.3.4', enabled: forward }] },
  { id: 'gateway-inspection', name: 'Gateway branch inspection', region: 'swedencentral',
    disableBgpRoutePropagation: false, routes: [{ id: 'branch-inspection', name: 'SD-WAN branch inspection',
      prefix: '172.22.1.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.80.3.4', enabled: reverse }] }]
  topology.sites = [
    { id: 'datacenter', name: 'ER datacenter', asn: 65021, prefixes: ['172.21.1.0/24'] },
    { id: 'branch', name: 'SD-WAN branch', asn: 65022, prefixes: ['172.22.1.0/24'] },
  ]
  topology.vpnConnections = [{ id: 'sdwan-overlay', name: 'Branch SD-WAN overlay', siteId: 'branch',
    targetKind: 'appliance', targetId: 'sdwan-edge', bgpEnabled: true, enabled: true }]
  topology.erLocations = [{ id: 'er-location', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Standard' }]
  topology.erLinks = [
    { id: 'azure-er', name: 'Azure ER attachment', locationId: 'er-location', targetKind: 'vnet-gateway', targetId: 'er-gateway', enabled: true },
    { id: 'datacenter-er', name: 'Datacenter private peering', locationId: 'er-location', targetKind: 'site', targetId: 'datacenter', enabled: true },
  ]
  return topology
}

export function hybridCapstoneRequirements(inspection: 'none' | 'forward' | 'both' = 'both'): Requirement[] {
  const outbound = inspection === 'none' ? ['sdwan-edge'] : ['sdwan-edge', 'azure-firewall']
  const inbound = inspection === 'both' ? ['azure-firewall', 'sdwan-edge'] : ['sdwan-edge']
  return [
    { id: 'branch-to-datacenter', kind: 'flow', source: { kind: 'site', siteId: 'branch' },
      target: { kind: 'site', siteId: 'datacenter' }, sourceAddress: '172.22.1.10', destinationAddress: '172.21.1.10',
      expectation: 'allow', applianceChain: { forward: outbound, reverse: inbound } },
    { id: 'datacenter-to-branch', kind: 'flow', source: { kind: 'site', siteId: 'datacenter' },
      target: { kind: 'site', siteId: 'branch' }, sourceAddress: '172.21.1.10', destinationAddress: '172.22.1.10',
      expectation: 'allow', applianceChain: { forward: inbound, reverse: outbound } },
  ]
}

export function hybridCapstoneExpected(exchange: boolean): Record<string, unknown> {
  const topology = hybridCapstoneTopology(exchange)
  return {
    vnets: topology.vnets.map(vnet => ({ id: vnet.id, prefixes: vnet.prefixes, gateways: vnet.gateways,
      routeServer: vnet.routeServer, subnets: vnet.subnets,
      appliances: vnet.appliances.map(appliance => ({ ...appliance })) })),
    sites: topology.sites, erLocations: topology.erLocations, erLinks: topology.erLinks,
    vpnConnections: topology.vpnConnections, vnetPeerings: [], vwanHubs: [], siteLinks: [],
  }
}
