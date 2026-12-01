import { createEmptyAzNetTopology } from '../../src/azure-net/model'

export function connectedGroupTopology() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = ['a', 'b', 'c'].map((id, index) => ({
    id, name: id, role: 'standalone', region: 'West Europe', prefixes: [`10.${index + 1}.0.0/16`],
    subnets: [{ id: `${id}-subnet`, name: 'Workload', prefix: `10.${index + 1}.1.0/24` }],
    gateways: [], appliances: [],
  }))
  topology.connectedGroups = [{ id: 'group', name: 'Mesh', memberVnetIds: ['a', 'b'] }]
  return topology
}
