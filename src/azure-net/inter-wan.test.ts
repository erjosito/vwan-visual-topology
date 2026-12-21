import { describe, expect, it } from 'vitest'
import { azInterWanFixture } from '../../tests/fixtures/az-inter-wan'
import { parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetFlow } from './engine'
import { assignAzHubWan } from './wan-fabric'
import { projectAzFailures } from '../failures'
import { generateAzNetBicep } from './bicep-export'
import { executePlatform } from '../platform/service'
import { createFlowExportScene } from '../flow-export'
import { simulate, traceFlow } from '../routing'
import type { Topology } from '../model'
import { interWanExportRoutes } from '../inter-wan-vpn'

const source = { kind: 'subnet' as const, vnetId: 'vnet-a', subnetId: 'subnet-a' }
const target = { kind: 'subnet' as const, vnetId: 'vnet-b', subnetId: 'subnet-b' }
const forward = (topology = azInterWanFixture()) => traceAzNetFlow(topology, simulateAzNet(topology), source, '10.2.1.4')

describe('Full Hybrid explicit inter-WAN VPN', () => {
  it('does not restore a P2S summary from a missing half or a different configuration', () => {
    const first = { prefix: '172.27.40.0/25', p2sPool: '172.27.40.0/24', p2sGatewayId: 'gateway', p2sConfigurationId: 'users' }
    const second = { ...first, prefix: '172.27.40.128/25' }
    expect(interWanExportRoutes(['172.27.40.0/24'], [first], true)).toEqual([first])
    expect(interWanExportRoutes(['172.27.40.0/24'], [first, { ...second, p2sConfigurationId: 'other' }], true))
      .toEqual([first, { ...second, p2sConfigurationId: 'other' }])
    expect(interWanExportRoutes(['172.27.40.0/24'], [first, first], true)).toEqual([first, first])
    expect(interWanExportRoutes(['172.27.40.0/24'], [first, { ...second, p2sGatewayId: 'other' }], true))
      .toEqual([first, { ...second, p2sGatewayId: 'other' }])
    expect(interWanExportRoutes(['172.27.40.0/24'], [first, second], false)).toEqual([first, second])
  })

  it('settles stable original-ID routes with every real hub in forward and return paths', () => {
    const topology = parseAzNetTopology(azInterWanFixture())
    const simulation = simulateAzNet(topology)
    expect(simulation.controlPlaneComplete).toBe(true)
    const trace = traceAzNetFlow(topology, simulation, source, '10.2.1.4')
    expect(trace.status, JSON.stringify(trace)).toBe('delivered')
    expect(trace.hops.filter((hop) => hop.nodeKind === 'vwan-hub').map((hop) => hop.nodeId))
      .toEqual(['a-outer', 'a-edge', 'b-edge', 'b-outer'])
    expect(trace.traversedEdgeIds).toContain('original-tunnel')
    const reverse = traceAzNetFlow(topology, simulation, target, '10.1.1.4')
    expect(reverse.status, JSON.stringify(reverse)).toBe('delivered')
    expect(reverse.hops.filter((hop) => hop.nodeKind === 'vwan-hub').map((hop) => hop.nodeId))
      .toEqual(['b-outer', 'b-edge', 'a-edge', 'a-outer'])
    expect(simulation.vwanHubTables['a-edge'].defaultRouteTable.filter((route) => route.prefix === '10.1.0.0/16'))
      .not.toContainEqual(expect.objectContaining({ interWanVpnId: 'original-tunnel' }))
  })

  it('keeps absent, disabled and empty exports isolated and checks return independently', () => {
    const topology = azInterWanFixture()
    topology.interWanVpns = []
    expect(forward(topology).status).not.toBe('delivered')
    topology.interWanVpns = azInterWanFixture().interWanVpns
    topology.interWanVpns![0].enabled = false
    expect(forward(topology).status).not.toBe('delivered')
    topology.interWanVpns![0].enabled = true
    topology.interWanVpns![0].aToB = []
    expect(forward(topology).status).toBe('delivered')
    expect(traceAzNetFlow(topology, simulateAzNet(topology), target, '10.1.1.4').status).not.toBe('delivered')
    topology.interWanVpns![0].bToA = ['10.2.1.0/24']
    expect(forward(topology).status).not.toBe('delivered')
  })

  it('matches native-v1 branch controls and exports VNet routes even with branch transit disabled', () => {
    const topology = azInterWanFixture()
    topology.sites = [{ id: 'branch', name: 'Branch', asn: 65001, prefixes: ['192.0.2.0/24'] }]
    topology.vpnConnections = [{ id: 'branch-vpn', name: 'Branch VPN', siteId: 'branch',
      targetKind: 'vwan-hub', targetId: 'a-edge', enabled: true, bgpEnabled: true }]
    topology.interWanVpns![0].aToB.push('192.0.2.0/24')
    const legacy: Topology = {
      version: 1, name: topology.name, wans: topology.wans,
      hubs: topology.vwanHubs.map((hub) => ({ ...hub, prefix: '10.100.0.0/23',
        routingIntent: { ...hub.routingIntent, privatePrefixes: [] } })),
      spokes: topology.vnets.map((vnet) => ({ id: vnet.id, name: vnet.name,
        prefixes: vnet.prefixes, hubId: vnet.vwanHubAttachment!.hubId })),
      sites: topology.sites, connections: [{ id: 'branch-vpn', name: 'Branch VPN', siteId: 'branch', hubId: 'a-edge',
        transport: 'VPN', enabled: true, learnSiteRoutes: true, inbound: [], outbound: [] }],
      siteLinks: [], interWanVpns: topology.interWanVpns,
    }
    for (const [exporting, receiving, delivered] of [[true, true, true], [false, true, false], [true, false, true]] as const) {
      topology.wans![0].allowBranchToBranchTraffic = exporting
      topology.wans![1].allowBranchToBranchTraffic = receiving
      const current = traceAzNetFlow(topology, simulateAzNet(topology), target, '192.0.2.4')
      const prior = traceFlow(legacy, simulate(legacy), 'b-outer', '192.0.2.4')[0]
      expect(current.status === 'delivered').toBe(delivered)
      expect(prior.status === 'delivered').toBe(delivered)
      expect(forward(topology).status).toBe('delivered')
    }
  })

  it('propagates unknown provenance and endpoint routing incompleteness without certifying isolation', () => {
    const topology = azInterWanFixture()
    topology.interWanVpns![0].status = 'unknown'
    expect(forward(topology).status).toBe('not-assessed')
    topology.interWanVpns![0].status = 'configured'
    topology.vwanHubs[2].routeTablesStatus = 'unknown'
    expect(forward(topology).status).toBe('not-assessed')
  })

  it('advertises imported routes to receiving-WAN ExpressRoute branches only when branch transit is enabled', () => {
    const topology = azInterWanFixture()
    topology.erLocations = [{ id: 'msee', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Premium' }]
    topology.sites = [{ id: 'er-branch', name: 'ER branch', asn: 65001, prefixes: ['172.20.0.0/16'] }]
    topology.erLinks = [
      { id: 'er-hub', name: 'ER hub', locationId: 'msee', targetKind: 'vwan-hub', targetId: 'b-outer', enabled: true },
      { id: 'er-site', name: 'ER site', locationId: 'msee', targetKind: 'site', targetId: 'er-branch', enabled: true },
    ]
    topology.interWanVpns![0].bToA.push('172.20.0.0/16')
    const trace = () => traceAzNetFlow(topology, simulateAzNet(topology), { kind: 'site', siteId: 'er-branch' }, '10.1.1.4')
    expect(trace().status, JSON.stringify(trace())).toBe('delivered')
    expect(traceAzNetFlow(topology, simulateAzNet(topology), source, '172.20.0.4').status).toBe('delivered')
    topology.wans![1].allowBranchToBranchTraffic = false
    expect(trace().status).not.toBe('delivered')
    expect(forward(topology).status).toBe('delivered')
  })

  it('withdraws endpoint failures without mutating the saved link and rejects invalid moves atomically', () => {
    const topology = azInterWanFixture()
    const before = structuredClone(topology)
    expect(() => assignAzHubWan(topology, 'a-edge', 'wan-b')).toThrow(/different explicit WAN/)
    expect(topology).toEqual(before)
    topology.vwanHubs[1].region = 'eastus'
    const fault = { kind: 'region' as const, id: 'eastus', name: 'East US' }
    const projection = projectAzFailures(topology, [fault])
    expect(projection.affected['original-tunnel']).toEqual([fault])
    expect(projection.active.interWanVpns).toEqual([])
    expect(forward(projection.active).status).not.toBe('delivered')
    expect(topology.interWanVpns).toHaveLength(1)
  })

  it('validates semantic constraints, preserves extension fields and refuses lossy deployment', () => {
    const topology = azInterWanFixture()
    Object.assign(topology.interWanVpns![0], { futureTunnel: { retained: true } })
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(() => generateAzNetBicep(topology)).toThrow(/inter-WAN/)
    for (const patch of [
      { bHubId: 'a-outer' }, { bHubId: 'missing' }, { id: 'a-edge' }, { enabled: undefined },
      { status: 'observed' }, { aToB: ['0.0.0.0/0'] }, { bToA: ['invalid'] }, { aToB: Array(101).fill('10.1.0.0/16') },
    ]) expect(() => parseAzNetTopology({ ...topology, interWanVpns: [{ ...topology.interWanVpns![0], ...patch }] })).toThrow()
    topology.interWanVpns!.push({ ...topology.interWanVpns![0], id: 'second' })
    expect(() => parseAzNetTopology(topology)).toThrow(/one/)
  })

  it('evaluates the same independent bidirectional flow through the public contract', () => {
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology: azInterWanFixture() }, requirements: [{
        id: 'cross-wan', kind: 'flow', source, target,
        sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow',
      }] })
    expect(result.status, JSON.stringify(result)).toBe('complete')
    expect(result.assessments).toMatchObject([{ id: 'cross-wan', outcome: 'satisfied' }])
    const scene = createFlowExportScene(result, 'cross-wan')
    expect(scene.lanes.map((lane) => lane.nodes.filter((node) => node.kind === 'hub').map((node) => node.id)))
      .toEqual([
        ['vwan-hub:a-outer', 'vwan-hub:a-edge', 'vwan-hub:b-edge', 'vwan-hub:b-outer'],
        ['vwan-hub:b-outer', 'vwan-hub:b-edge', 'vwan-hub:a-edge', 'vwan-hub:a-outer'],
      ])
  })
})
