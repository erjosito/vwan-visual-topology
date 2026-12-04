import type { HubRoutingConfiguration, Topology } from '../../src/model'
import type { AzNetTopology } from '../../src/azure-net/model'

export const matrixConfig = (ids: string[], labels: string[], associatedTableId: string | null = 'red'): HubRoutingConfiguration => ({
  status: 'configured', associatedTableId, propagatedTableIds: ids, labels,
})

export function matrixFixture(): Topology {
  return {
    version: 1, name: 'Routing configuration inspection',
    wans: [{ id: 'wan', name: 'Selected WAN' }, { id: 'other', name: 'Other WAN' }],
    hubs: ['a', 'b', 'secure', 'outside'].map(id => ({
      id, wanId: id === 'outside' ? 'other' : 'wan', name: id === 'secure' ? 'Secured' : 'Repeated hub',
      preference: 'ExpressRoute', region: 'westeurope',
      routingIntent: { private: id === 'secure', internet: false, privatePrefixes: [] },
      routeTables: id === 'secure' ? [] : [
        { id: 'red', name: 'Repeated table', labels: ['red'] },
        { id: 'blue', name: 'Repeated table', labels: ['blue'] },
        ...(id === 'b' ? [{ id: 'shared', name: 'Remote shared', labels: ['remote'] }] : []),
      ],
    })),
    spokes: [
      { id: 'local', hubRouting: matrixConfig(['red'], []) },
      { id: 'label', hubRouting: matrixConfig([], ['red']) },
      { id: 'both', hubRouting: matrixConfig(['red'], ['red']) },
      { id: 'seeded', hubRouting: matrixConfig(['red'], ['remote']) },
      { id: 'unseeded', hubRouting: matrixConfig([], ['remote']) },
      { id: 'isolated', hubRouting: matrixConfig(['noneRouteTable'], []) },
      { id: 'unknown', hubRouting: { ...matrixConfig([], []), status: 'unknown' as const } },
      { id: 'wrong-association', hubRouting: matrixConfig(['red'], ['red'], 'blue') },
      { id: 'legacy' },
      { id: 'intent', hubId: 'secure', hubRouting: matrixConfig(['noneRouteTable'], [], 'defaultRouteTable') },
      { id: 'outside-row', hubId: 'outside', hubRouting: matrixConfig([], ['red']) },
    ].map((entry, index) => ({ name: 'Repeated connection', hubId: 'a', prefixes: [`10.${index + 1}.0.0/16`], ...entry })),
    sites: [{ id: 'site', name: 'Branch', asn: 65001, prefixes: ['172.16.0.0/16'] }],
    connections: [{ id: 'vpn-disabled', name: 'Disabled VPN', siteId: 'site', hubId: 'a', transport: 'VPN',
      enabled: false, learnSiteRoutes: true, inbound: [], outbound: [], hubRouting: matrixConfig(['red', 'blue'], ['default'], 'defaultRouteTable') }],
    erLocations: [{ id: 'er-location', name: 'ER' }],
    erLinks: [{ id: 'er', name: 'ExpressRoute', locationId: 'er-location', hubId: 'a', enabled: true, learnSiteRoutes: false,
      hubRouting: matrixConfig(['red', 'blue'], ['default'], 'defaultRouteTable') }],
    siteLinks: [],
  }
}

export function mixedMatrixFixture(): AzNetTopology {
  const native = matrixFixture()
  return {
    version: 2, kind: 'azure-network-topology', name: native.name, wans: native.wans, vwanHubs: native.hubs,
    vnets: native.spokes.map(spoke => ({
      id: spoke.id, name: spoke.name, region: 'westeurope', role: 'spoke', prefixes: spoke.prefixes,
      subnets: [], gateways: [], appliances: [], vwanHubAttachment: {
        hubId: spoke.hubId!, enabled: true, hubRouting: spoke.hubRouting,
      },
    })),
    sites: native.sites, erLocations: native.erLocations!,
    erLinks: native.erLinks!.map(link => ({ ...link, targetKind: 'vwan-hub', targetId: link.hubId! })),
    vpnConnections: native.connections.map(connection => ({
      ...connection, targetKind: 'vwan-hub', targetId: connection.hubId, bgpEnabled: true,
      transport: 'VPN',
    })),
    vnetPeerings: [], udrTables: [], siteLinks: [],
  }
}
