import type { AzNetTopology } from '../../src/azure-net/model'
import { p2sTopology } from './p2s'

export function azP2sTopology(): AzNetTopology {
  const legacy = p2sTopology()
  return {
    version: 2, kind: 'azure-network-topology', name: legacy.name,
    wans: legacy.wans, vwanHubs: legacy.hubs,
    vnets: legacy.spokes.map(spoke => ({
      id: spoke.id, name: spoke.name, prefixes: spoke.prefixes, region: 'westeurope', role: 'spoke',
      subnets: [{ id: `${spoke.id}-subnet`, name: 'workload', prefix: spoke.prefixes[0] }],
      gateways: [], appliances: [], vwanHubAttachment: { hubId: spoke.hubId!, enabled: true },
    })),
    interWanVpns: legacy.interWanVpns, p2sGateways: legacy.p2sGateways, p2sClients: legacy.p2sClients,
    sites: [], siteLinks: [], erLocations: [], erLinks: [], vpnConnections: [], vnetPeerings: [], udrTables: [],
  }
}
