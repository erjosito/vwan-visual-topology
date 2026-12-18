import { createEmptyAzNetTopology } from '../../src/azure-net/model'

export function azInterWanFixture() {
  const topology = createEmptyAzNetTopology()
  topology.name = 'Explicit inter-WAN static VPN'
  topology.wans = ['a', 'b'].map((id) => ({ id: `wan-${id}`, name: `WAN ${id}`, allowBranchToBranchTraffic: true }))
  topology.vwanHubs = ['a-outer', 'a-edge', 'b-edge', 'b-outer'].map((id) => ({
    id, name: id, region: 'westeurope', wanId: `wan-${id[0]}`, preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false },
  }))
  topology.vnets = ['a', 'b'].map((id, index) => ({
    id: `vnet-${id}`, name: `VNet ${id}`, region: 'westeurope', role: 'spoke',
    prefixes: [`10.${index + 1}.0.0/16`], subnets: [{ id: `subnet-${id}`, name: 'Work', prefix: `10.${index + 1}.1.0/24` }],
    gateways: [], appliances: [], vwanHubAttachment: { hubId: `${id}-outer`, enabled: true },
  }))
  topology.interWanVpns = [{ id: 'original-tunnel', name: 'Static inter-WAN VPN', aHubId: 'a-edge', bHubId: 'b-edge',
    enabled: true, status: 'configured', aToB: ['10.1.0.0/16'], bToA: ['10.2.0.0/16'] }]
  return topology
}
