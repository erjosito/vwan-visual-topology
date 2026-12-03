import { vpnGatewayModeTopology } from './vpn-gateway-mode'
import { createEmptyAzNetTopology } from '../../src/azure-net/model'

export function coexistenceTopology() {
  const topology = vpnGatewayModeTopology()
  topology.name = 'Synthetic ER/VPN coexistence'
  Object.assign(topology.vnets[0].gateways[0], { activeActive: true, vpnType: 'RouteBased', sku: 'VpnGw2AZ' })
  topology.vnets[0].gateways.push({
    id: 'er-gw', name: 'Standalone ER', kind: 'ExpressRoute', asn: 65515,
    enabled: true, bgpEnabled: true, sku: 'ErGw1AZ',
  })
  topology.sites.push({ id: 'er-site', name: 'ER-only site', asn: 65010, prefixes: ['198.51.100.0/24'] })
  topology.erLocations = [{ id: 'msee', name: 'London', peeringLocation: 'London', sku: 'Standard' }]
  topology.erLinks = [
    { id: 'er-azure', name: 'ER Azure link', locationId: 'msee', targetKind: 'vnet-gateway', targetId: 'er-gw', enabled: true },
    { id: 'er-site-link', name: 'ER site link', locationId: 'msee', targetKind: 'site', targetId: 'er-site', enabled: true },
  ]
  return topology
}

export function erRouteLearningTopology() {
  const topology = createEmptyAzNetTopology()
  topology.name = 'ExpressRoute receiving gateway controls'
  topology.vnets = ['a', 'b', 'wan'].map((id, index) => ({
    id, name: `VNet ${id}`, role: 'standalone', region: 'West Europe', prefixes: [`10.${index + 1}.0.0/16`],
    subnets: [
      { id: `${id}-subnet`, name: 'Workloads', prefix: `10.${index + 1}.1.0/24` },
      ...(id === 'wan' ? [] : [{ id: `${id}-gwsubnet`, name: 'GatewaySubnet', prefix: `10.${index + 1}.255.0/27` }]),
    ],
    appliances: [],
    gateways: id === 'wan' ? [] : [{
      id: `${id}-gw`, name: `ER ${id}`, kind: 'ExpressRoute', enabled: true, bgpEnabled: true, asn: 65515,
    }],
    ...(id === 'wan' ? { vwanHubAttachment: { hubId: 'hub', enabled: true } } : {}),
  }))
  topology.vwanHubs = [{ id: 'hub', name: 'VWAN hub', region: 'West Europe', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, erVnetRouteTagging: 'legacy' }]
  topology.erLocations = [{ id: 'msee', name: 'London', peeringLocation: 'London', sku: 'Standard', globalReachEnabled: false }]
  topology.sites = [{ id: 'site', name: 'Customer branch', asn: 65001, prefixes: ['10.90.0.0/16'] }]
  topology.erLinks = [
    ...['a', 'b'].map((id) => ({ id: `${id}-er`, name: `Circuit to ${id}`, locationId: 'msee', targetKind: 'vnet-gateway' as const, targetId: `${id}-gw`, enabled: true })),
    { id: 'hub-er', name: 'Circuit to VWAN', locationId: 'msee', targetKind: 'vwan-hub', targetId: 'hub', enabled: true },
    { id: 'site-er', name: 'Circuit to customer', locationId: 'msee', targetKind: 'site', targetId: 'site', enabled: true },
  ]
  return topology
}
