import { haPortsTopology, haPacket } from './ha-ports'

export const arsNvaHaPacket = haPacket

export function arsNvaHaTopology(mode: 'active-active' | 'active-standby' = 'active-active') {
  const topology = haPortsTopology()
  topology.name = `ARS NVA HA draft: ${mode}`
  topology.sites = []
  topology.vpnConnections = []
  topology.udrTables = []
  topology.inventory!.loadBalancers = []
  for (const vnet of topology.vnets) for (const subnet of vnet.subnets) delete subnet.routeTableId
  const hub = topology.vnets[0]
  hub.subnets = hub.subnets.filter(subnet => subnet.id !== 'frontend-subnet')
  for (const [index, nva] of hub.appliances.entries()) {
    nva.name = `NVA ${index + 1}`
    nva.asn = 65080
    nva.advertisedPrefixes = ['10.81.0.0/16', '10.82.0.0/16']
    nva.advertisedRouteAttributes = mode === 'active-standby' && index === 1
      ? nva.advertisedPrefixes.map(prefix => ({ prefix, asPath: [65080, 65080] })) : []
  }
  return topology
}
