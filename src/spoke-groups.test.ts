import { describe, expect, it } from 'vitest'
import { mixedSpokeGroupingTopology, nativeSpokeGroupingTopology, siteGroupingTopology } from '../tests/fixtures/spoke-grouping'
import { groupAzNetSites, groupAzNetSpokes, groupVwanSpokes, spokeGroupProjection } from './spoke-groups'
import { validateTopology } from './validation'
import { simulate } from './routing'
import { simulateAzNet } from './azure-net/engine'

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

  it.each(['er', 'vpn', 'both'] as const)('groups %s site connectivity independent of order without changing identities or forwarding', transport => {
    const topology = siteGroupingTopology()
    if (transport === 'er') topology.vpnConnections = []
    if (transport === 'vpn') topology.erLinks = []
    topology.erLinks.reverse()
    topology.vpnConnections.reverse()
    const original = structuredClone(topology)
    const routing = simulateAzNet(topology)
    const groups = groupAzNetSites(topology)
    expect(groups.map(group => group.members.map(member => member.id))).toEqual([['site-0', 'site-1', 'site-2']])
    expect(spokeGroupProjection(topology.sites, groups).visible).toEqual([topology.sites[0]])
    expect(groupAzNetSites(topology, new Set(['site-0']))[0].members.map(member => member.id)).toEqual(['site-1', 'site-2'])
    expect(topology).toEqual(original)
    expect(simulateAzNet(topology)).toEqual(routing)
  })

  it('compares complete connection multisets, targets and policies, not just the first connection', () => {
    const changes = [
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.erLinks[1].locationId = 'er-a' },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections[1].targetId = 'hub-a' },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections[1].enabled = false },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.erLinks[1].prepend = [65001] },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections[1].bgpEnabled = false },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections[1].staticPrefixes = ['192.168.0.0/16'] },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections.push({ ...topology.vpnConnections[0], id: 'extra' }) },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections.pop(); topology.vpnConnections.pop() },
    ]
    for (const change of changes) {
      const topology = siteGroupingTopology()
      change(topology)
      const groups = groupAzNetSites(topology)
      expect(groups).toHaveLength(1)
      expect(groups[0].members).toHaveLength(2)
    }
  })

  it('does not group unknown, policy-bound or special site connectivity', () => {
    for (const change of [
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.sites[0].routeMapAssignments = [{ connectionId: topology.erLinks[0].id, inboundMapId: 'policy' }] },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vwanHubs[0].routeMapAssignments = [{ connectionId: topology.vpnConnections[0].id, inboundMapId: 'policy' }] },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.siteLinks = [{ id: 'site-link', name: 'Link', siteAId: 'site-0', siteBId: 'site-1', enabled: true }] },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.vpnConnections[0].hubRouting = { status: 'unknown', associatedTableId: 'defaultRouteTable', propagatedTableIds: [], labels: [] } },
      (topology: ReturnType<typeof siteGroupingTopology>) => { topology.sites[0].vpnRouting = { contextId: 'peer', localAddresses: [], peerRoutes: [] } },
    ]) {
      const topology = siteGroupingTopology()
      change(topology)
      expect(groupAzNetSites(topology).flatMap(group => group.members.map(member => member.id))).not.toContain('site-0')
    }
  })
})
