import { describe, expect, it } from 'vitest'
import { mixedSpokeGroupingTopology, nativeSpokeGroupingTopology } from '../tests/fixtures/spoke-grouping'
import { groupAzNetSpokes, groupVwanSpokes, spokeGroupProjection } from './spoke-groups'
import { validateTopology } from './validation'
import { simulate } from './routing'

describe('view-only equivalent spoke groups', () => {
  it('groups native spokes by effective configuration and hub without combining their prefixes', () => {
    const topology = validateTopology(nativeSpokeGroupingTopology())
    const original = structuredClone(topology)
    const routing = simulate(topology)
    const groups = groupVwanSpokes(topology)
    expect(groups.map(group => group.members.map(member => member.id))).toEqual([['spoke-0', 'spoke-1', 'spoke-2']])
    expect(groups[0].members.flatMap(member => member.prefixes)).toHaveLength(36)
    expect(spokeGroupProjection(topology.spokes, groups).visible.map(node => node.id)).toEqual(['spoke-0', 'spoke-3', 'spoke-4'])
    expect(topology).toEqual(original)
    expect(simulate(topology)).toEqual(routing)
    expect(validateTopology(JSON.parse(JSON.stringify(topology)))).toEqual(original)
    topology.spokes[1].hubRouting = {
      status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['defaultRouteTable'], labels: ['default'],
    }
    expect(groupVwanSpokes(topology)[0].members).toHaveLength(3)
    topology.spokes[1].prefixes = []
    topology.spokes[1].addressSpaceStatus = 'unknown'
    expect(groupVwanSpokes(topology)[0].members.map(member => member.id)).toEqual(['spoke-0', 'spoke-2'])
    expect(groupVwanSpokes(topology, new Set(['spoke-0']))).toEqual([])
  })

  it('keeps native NVA hosts, downstream attachments, inventory and policy bindings separate', () => {
    for (const change of [
      (topology: ReturnType<typeof nativeSpokeGroupingTopology>) => { topology.spokes[0].nvaSpokeIds = ['spoke-1'] },
      (topology: ReturnType<typeof nativeSpokeGroupingTopology>) => {
        topology.hubs[0].routeMapAssignments = [{ connectionId: 'spoke-0', inboundMapId: 'policy' }]
        topology.spokes[1].subnets = [{ id: 'subnet', name: 'Workloads', prefix: '10.2.0.0/25' }]
      },
    ]) {
      const topology = nativeSpokeGroupingTopology()
      change(topology)
      expect(groupVwanSpokes(topology)).toEqual([])
    }
  })

  it.each(['classic', 'vwan'] as const)('groups %s spokes but splits differing peering, subnet and attachment policies', attachment => {
    const topology = mixedSpokeGroupingTopology(attachment)
    const original = structuredClone(topology)
    expect(groupAzNetSpokes(topology).map(group => group.members.map(member => member.id))).toEqual([['spoke-0', 'spoke-1', 'spoke-2']])
    expect(topology).toEqual(original)
    topology.vnets[1].subnets[0].routeTableId = 'different-table'
    expect(groupAzNetSpokes(topology)[0].members.map(member => member.id)).toEqual(['spoke-0', 'spoke-2'])
    expect(groupAzNetSpokes(topology, new Set(['spoke-0']))).toEqual([])
    if (attachment === 'classic') {
      const link = topology.vnetPeerings[2]
      ;[link.vnetAId, link.vnetBId] = [link.vnetBId, link.vnetAId]
      ;[link.aToB, link.bToA] = [link.bToA, link.aToB]
      expect(groupAzNetSpokes(topology)[0].members.map(member => member.id)).toEqual(['spoke-0', 'spoke-2'])
    }
  })

  it('does not conceal additional connectivity or special inventory', () => {
    const topology = mixedSpokeGroupingTopology('classic')
    topology.connectedGroups = [{ id: 'connected', name: 'Connected', memberVnetIds: ['spoke-0', 'spoke-1'] }]
    expect(groupAzNetSpokes(topology)).toEqual([])
    delete topology.connectedGroups
    topology.vnets[0].routeServer = {
      id: 'ars', name: 'Route Server', enabled: true, branchToBranchTraffic: false, hubRoutingPreference: 'ASPath', peerApplianceIds: [],
    }
    topology.vnetPeerings.push({ ...topology.vnetPeerings[0], id: 'extra', vnetBId: 'hub-b' })
    topology.vnets[1].vwanHubAttachment = { hubId: 'vhub', enabled: true }
    expect(groupAzNetSpokes(topology)).toEqual([])
  })
})
