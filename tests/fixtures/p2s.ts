import type { Topology } from '../../src/model'

export function p2sTopology(): Topology {
  return {
    version: 1, name: 'Synthetic P2S remote access',
    wans: [{ id: 'wan-a', name: 'Access WAN' }, { id: 'wan-b', name: 'Workload WAN' }],
    hubs: [
      { id: 'access', name: 'Access hub', wanId: 'wan-a' },
      { id: 'regional', name: 'Regional hub', wanId: 'wan-a' },
      { id: 'remote', name: 'Remote hub', wanId: 'wan-b' },
    ].map(hub => ({ ...hub, region: 'westeurope', preference: 'ExpressRoute', routingIntent: { private: false, internet: false, privatePrefixes: [] } })),
    spokes: [
      { id: 'local', name: 'Local workload', hubId: 'access', prefixes: ['10.1.0.0/24'] },
      { id: 'regional-work', name: 'Regional workload', hubId: 'regional', prefixes: ['10.2.0.0/24'] },
      { id: 'remote-work', name: 'Remote workload', hubId: 'remote', prefixes: ['10.3.0.0/24'] },
    ],
    sites: [], connections: [], siteLinks: [],
    interWanVpns: [{ id: 'tunnel', name: 'Static S2S', aHubId: 'regional', bHubId: 'remote', enabled: true,
      status: 'configured', aToB: ['10.0.0.0/8', '172.30.240.0/24'], bToA: ['10.3.0.0/24'] }],
    p2sGateways: [{ id: 'user-vpn', name: 'User VPN', hubId: 'access', enabled: true, status: 'configured',
      configurations: [{ id: 'users', name: 'Remote users', pools: ['172.30.240.0/24'],
        hubRouting: { status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['defaultRouteTable'], labels: ['default'] } }] }],
    p2sClients: [{ id: 'client', name: 'Representative client', gatewayId: 'user-vpn', configurationId: 'users',
      address: '172.30.240.4', connected: true, routes: { status: 'predicted', prefixes: [] } }],
  }
}
