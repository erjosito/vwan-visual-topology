import type { AzNetTopology } from '../../src/azure-net/model'
import { p2sTopology } from './p2s'

export function addressSpaceParity() {
  const legacy = p2sTopology()
  legacy.name = 'Subnet-free address-space qualification'
  legacy.spokes[0].prefixes.push('10.11.0.0/24')
  const native: AzNetTopology = {
    version: 2, kind: 'azure-network-topology', name: legacy.name,
    wans: structuredClone(legacy.wans), vwanHubs: structuredClone(legacy.hubs),
    vnets: legacy.spokes.map(spoke => ({
      id: spoke.id, name: spoke.name, prefixes: [...spoke.prefixes], region: 'westeurope', role: 'spoke',
      subnets: [], gateways: [], appliances: [],
      vwanHubAttachment: { hubId: spoke.hubId!, enabled: true },
    })),
    interWanVpns: structuredClone(legacy.interWanVpns),
    p2sGateways: structuredClone(legacy.p2sGateways), p2sClients: structuredClone(legacy.p2sClients),
    sites: [], siteLinks: [], erLocations: [], erLinks: [], vpnConnections: [], vnetPeerings: [], udrTables: [],
  }
  return { legacy, native }
}
