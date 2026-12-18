import { describe, expect, it } from 'vitest'
import { azP2sTopology } from '../../tests/fixtures/az-p2s'
import { p2sTopology } from '../../tests/fixtures/p2s'
import { parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetFlow, traceAzNetPair } from './engine'
import { azP2sClientRoutes } from './p2s'
import { p2sClientRoutes } from '../p2s'
import { simulate } from '../routing'
import { traceNodePath } from '../paths'
import { applyAzRoutingIntentEdit } from './routing-intent'
import { projectAzFailures } from '../failures'
import { generateAzNetBicep } from './bicep-export'
import { analyzeAzNetConnectivity } from './diagnostics'

const client = { kind: 'p2sClient' as const, clientId: 'client' }
const subnet = (id: string) => ({ kind: 'subnet' as const, vnetId: id, subnetId: `${id}-subnet` })
const flow = (topology = azP2sTopology(), destination = '10.3.0.4') =>
  traceAzNetFlow(topology, simulateAzNet(topology), client, destination)
const hubs = (trace: ReturnType<typeof flow>) => [...new Set(trace.hops.filter(hop => hop.nodeKind === 'vwan-hub').map(hop => hop.nodeId))]

describe('Full Hybrid P2S parity', () => {
  it('preserves client, gateway, configuration, every hub and independently routed reply', () => {
    const topology = parseAzNetTopology(azP2sTopology()), simulation = simulateAzNet(topology)
    for (const [destination, expected] of [['10.1.0.4', ['access']], ['10.2.0.4', ['access', 'regional']],
      ['10.3.0.4', ['access', 'regional', 'remote']]] as const) {
      const current = traceAzNetFlow(topology, simulation, client, destination)
      const prior = traceNodePath(p2sTopology(), simulate(p2sTopology()), { kind: 'p2sClient', id: 'client' }, destination)[0]
      expect(current.status, JSON.stringify(current)).toBe('delivered')
      expect(prior.status).toBe('delivered')
      expect(hubs(current)).toEqual(expected)
      expect(current.hops).toContainEqual(expect.objectContaining({ nodeKind: 'p2s-gateway', nodeId: 'user-vpn' }))
    }
    const pair = traceAzNetPair(topology, simulation, client, '172.30.240.4', subnet('remote-work'), '10.3.0.4')
    expect(pair.reverse.status, JSON.stringify(pair.reverse)).toBe('delivered')
    expect(hubs(pair.reverse)).toEqual(['remote', 'regional', 'access'])
    expect(pair.reverse.hops.at(-1)).toMatchObject({ nodeKind: 'p2s-client', nodeId: 'client' })
    expect(simulation.vwanHubTables.access.defaultRouteTable).toContainEqual(expect.objectContaining({
      prefix: '172.30.240.0/25', asPath: [], originProtocol: 'P2S', hubTransport: 'P2S', connectionId: 'users',
    }))
    topology.interWanVpns![0].aToB = ['10.0.0.0/8']
    const asymmetric = traceAzNetPair(topology, simulateAzNet(topology), client, '172.30.240.4', subnet('remote-work'), '10.3.0.4')
    expect(asymmetric.forward.status).toBe('delivered')
    expect(asymmetric.reverse.status).not.toBe('delivered')
  })

  it('derives both pool halves without changing saved pools or representative client ownership', () => {
    const topology = azP2sTopology()
    const gateway = topology.p2sGateways![0]
    gateway.scaleUnit = 20
    gateway.configurations[0].pools = ['172.27.40.0/24', '192.168.252.0/23']
    gateway.configurations.push({ ...structuredClone(gateway.configurations[0]), id: 'other-users', pools: ['172.28.0.0/16'] })
    topology.p2sClients = [2, 130].map((last, index) => ({
      ...topology.p2sClients![0], id: `half-${index}`, address: `172.27.40.${last}`,
    }))
    const saved = structuredClone(topology)
    const admitted = parseAzNetTopology(JSON.parse(JSON.stringify(topology)))
    const simulation = simulateAzNet(admitted)
    const localRoutes = simulation.vwanHubTables.access.defaultRouteTable.filter(route => route.originProtocol === 'P2S')
    expect(localRoutes.map(route => route.prefix).sort()).toEqual([
      '172.27.40.0/25', '172.27.40.128/25', '172.28.0.0/17', '172.28.128.0/17', '192.168.252.0/24', '192.168.253.0/24',
    ])
    expect(localRoutes.filter(route => route.connectionId === 'other-users')).toHaveLength(2)
    for (const route of localRoutes) {
      expect(route).toMatchObject({ nextHopKind: 'p2s-gateway', nextHopId: gateway.id, asPath: [], hubTransport: 'P2S' })
      expect(route.explanation).toContain('not observed physical instance or session evidence')
    }
    for (const current of admitted.p2sClients!) {
      const pair = traceAzNetPair(admitted, simulation, { kind: 'p2sClient', clientId: current.id },
        current.address, subnet('local'), '10.1.0.4')
      expect(pair.forward.status).toBe('delivered')
      expect(pair.reverse.status).toBe('delivered')
      expect(pair.reverse.hops.at(-1)).toMatchObject({ nodeKind: 'p2s-client', nodeId: current.id })
    }
    expect(traceAzNetFlow(admitted, simulation, subnet('local'), '172.27.40.131').status).toBe('not-assessed')
    expect(topology).toEqual(saved)
    expect(admitted.p2sGateways).toEqual(saved.p2sGateways)
    expect(admitted.p2sClients).toEqual(saved.p2sClients)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(admitted))).p2sGateways).toEqual(saved.p2sGateways)
  })

  it('keeps declared inter-WAN summaries independent from local halves and honors specific-only exports', () => {
    const topology = azP2sTopology()
    const prefixes = (hubId: string) => simulateAzNet(topology).vwanHubTables[hubId].defaultRouteTable
      .filter(route => route.preferred && route.p2sPool).map(route => route.prefix).sort()
    expect(prefixes('access')).toEqual(['172.30.240.0/25', '172.30.240.128/25'])
    expect(prefixes('regional')).toEqual(['172.30.240.0/25', '172.30.240.128/25'])
    expect(prefixes('remote')).toEqual(['172.30.240.0/24'])
    topology.interWanVpns![0].aToB = ['10.0.0.0/8', '172.30.240.128/25']
    expect(prefixes('remote')).toEqual(['172.30.240.128/25'])
    topology.p2sClients![0].address = '172.30.240.130'
    expect(traceAzNetFlow(topology, simulateAzNet(topology), subnet('remote-work'), '172.30.240.130').status).toBe('delivered')
    topology.p2sClients![0].address = '172.30.240.4'
    expect(traceAzNetFlow(topology, simulateAzNet(topology), subnet('remote-work'), '172.30.240.4').status).not.toBe('delivered')
    topology.interWanVpns![0].aToB = ['10.0.0.0/8']
    expect(prefixes('remote')).toEqual([])
  })

  it.each([40, 100, 200, 'host-pool'] as const)('leaves unsupported allocation %s unknown instead of fabricating instance routes', scale => {
    const topology = azP2sTopology(), legacy = p2sTopology()
    for (const candidate of [topology, legacy]) {
      if (scale === 'host-pool') candidate.p2sGateways![0].configurations[0].pools = ['172.30.240.4/32']
      else candidate.p2sGateways![0].scaleUnit = scale
    }
    const admitted = parseAzNetTopology(JSON.parse(JSON.stringify(topology)))
    expect(admitted.p2sGateways).toEqual(topology.p2sGateways)
    const simulation = simulateAzNet(admitted)
    const coverage = simulation.vwanHubTableCoverage.access.defaultRouteTable
    expect(coverage.complete).toBe(false)
    expect(coverage.limitations.join(' ')).toContain(scale === 'host-pool' ? '/32 pools' : 'multiple HA pairs')
    expect(simulation.vwanHubTables.access.defaultRouteTable.some(route => route.originProtocol === 'P2S')).toBe(false)
    expect(flow(admitted).status).toBe('not-assessed')
    expect(traceAzNetFlow(admitted, simulation, subnet('local'), '172.30.240.4').status).toBe('not-assessed')
    expect(simulate(legacy).hubTableCoverage!.access.defaultRouteTable.complete).toBe(false)
    expect(traceNodePath(legacy, simulate(legacy), { kind: 'p2sClient', id: 'client' }, '10.1.0.4')[0].status).toBe('unknown')
    admitted.p2sGateways![0].enabled = false
    expect(simulateAzNet(admitted).vwanHubTableCoverage.access.defaultRouteTable.complete).toBe(true)
  })

  it.each([0, 21, 39, 41, 201, 1.5, '20', null])('rejects invalid scale unit %s rather than silently assuming a pair', scaleUnit => {
    const topology = azP2sTopology()
    Object.assign(topology.p2sGateways![0], { scaleUnit })
    expect(() => parseAzNetTopology(topology)).toThrow(/P2S scaleUnit/)
  })

  it('preserves predicted, configured and observed client-route evidence without certifying unknowns', () => {
    const topology = azP2sTopology(), legacy = p2sTopology()
    const current = topology.p2sClients![0], prior = legacy.p2sClients![0]
    for (const routes of [
      { status: 'predicted' as const, prefixes: [] },
      { status: 'configured' as const, prefixes: ['10.1.0.0/24', '10.1.0.0/24'] },
      { status: 'observed' as const, prefixes: ['10.3.0.0/24'], capturedAt: '2026-01-01T00:00:00Z' },
      { status: 'unknown' as const, prefixes: [] },
    ]) {
      current.routes = routes; prior.routes = routes
      expect(azP2sClientRoutes(topology, simulateAzNet(topology), current))
        .toEqual(p2sClientRoutes(legacy, simulate(legacy), prior))
      const trace = flow(topology)
      const old = traceNodePath(legacy, simulate(legacy), { kind: 'p2sClient', id: 'client' }, '10.3.0.4')[0]
      expect(trace.status === 'delivered').toBe(old.status === 'delivered')
      expect(trace.status === 'not-assessed').toBe(old.status === 'unknown')
    }
    current.connected = false
    expect(flow(topology).status).toBe('dropped-no-route')
    current.connected = true
    topology.p2sGateways![0].status = 'unknown'
    expect(flow(topology).status).toBe('not-assessed')
    expect(traceAzNetFlow(topology, simulateAzNet(topology), subnet('remote-work'), current.address).status).toBe('not-assessed')
  })

  it('withdraws disabled/None propagation, honors WAN branch controls and never delivers arbitrary pool addresses', () => {
    const topology = azP2sTopology()
    topology.p2sGateways![0].enabled = false
    expect(flow(topology).status).toBe('dropped-no-route')
    expect(traceAzNetFlow(topology, simulateAzNet(topology), subnet('remote-work'), '172.30.240.4').status).not.toBe('delivered')
    topology.p2sGateways![0].enabled = true
    topology.wans![0].allowBranchToBranchTraffic = false
    expect(flow(topology).status).not.toBe('delivered')
    expect(flow(topology, '10.1.0.4').status).toBe('delivered')
    topology.wans![0].allowBranchToBranchTraffic = true
    topology.p2sGateways![0].configurations[0].hubRouting.propagatedTableIds = ['noneRouteTable']
    expect(traceAzNetFlow(topology, simulateAzNet(topology), subnet('remote-work'), '172.30.240.4').status).not.toBe('delivered')
    const complete = azP2sTopology(), simulation = simulateAzNet(complete)
    expect(traceAzNetFlow(complete, simulation, subnet('remote-work'), '172.30.240.8').status).toBe('not-assessed')
    expect(flow(complete, '172.30.240.4').status).toBe('not-assessed')
  })

  it('uses Default only and preserves private routing-intent inspection', () => {
    const topology = azP2sTopology()
    topology.vwanHubs[0].routingIntent.private = true
    applyAzRoutingIntentEdit(azP2sTopology(), topology)
    expect(flow(topology).traversedApplianceIds).toContain('vhub-fw:access')
    const secured = structuredClone(topology)
    topology.vwanHubs[0].routingIntent.private = false
    applyAzRoutingIntentEdit(secured, topology)
    topology.vwanHubs[0].routeTables = [{ id: 'isolated', name: 'Isolated', labels: ['isolated'] }]
    topology.vnets[0].vwanHubAttachment!.hubRouting = {
      status: 'configured', associatedTableId: 'isolated', propagatedTableIds: ['isolated'], labels: ['isolated'],
    }
    expect(flow(topology, '10.1.0.4').status).not.toBe('delivered')
  })

  it('does not certify empty unknown gateway scopes, wrong assigned endpoints or unexamined landscape clients', () => {
    const topology = azP2sTopology()
    const simulation = simulateAzNet(topology)
    const wrongSource = traceAzNetPair(topology, simulation, client, '172.30.240.8', subnet('local'), '10.1.0.4')
    expect(wrongSource.forward.status).toBe('not-assessed')
    const wrongTarget = traceAzNetPair(topology, simulation, subnet('local'), '10.1.0.4',
      { kind: 'p2sClient', clientId: 'absent' }, '172.30.240.4')
    expect(wrongTarget.forward.status).toBe('not-assessed')
    topology.p2sClients![0].routes.status = 'unknown'
    const report = analyzeAzNetConnectivity(topology, simulateAzNet(topology), { scope: 'landscape' })
    expect(report).toMatchObject({ complete: true, checked: 6, total: 6 })
    expect(report.findings.filter(finding => finding.category === 'routing-not-assessed')).toHaveLength(3)
    topology.p2sClients = []
    topology.p2sGateways![0].status = 'unknown'
    topology.p2sGateways![0].configurations = []
    expect(simulateAzNet(topology).vwanHubTableCoverage.access.defaultRouteTable.complete).toBe(false)
    topology.p2sGateways![0].enabled = false
    expect(simulateAzNet(topology).vwanHubTableCoverage.access.defaultRouteTable.complete).toBe(true)
  })

  it('validates ownership, provenance, overlaps, identities and explicit unsupported deployment', () => {
    for (const change of [
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sClients![0].address = '172.31.0.4' },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sClients![0].routes = { status: 'observed', prefixes: [] } },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sClients![0].routes = { status: 'configured', prefixes: ['0.0.0.0/0'] } },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sGateways![0].configurations[0].pools = ['10.0.0.0/8'] },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sGateways![0].hubId = 'absent' },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sClients![0].id = t.vnets[0].id },
      (t: ReturnType<typeof azP2sTopology>) => { t.vwanHubs[0].prefix = '172.30.240.0/23' },
      (t: ReturnType<typeof azP2sTopology>) => { t.p2sGateways![0].configurations[0].id = '__proto__' },
    ]) {
      const topology = azP2sTopology(); change(topology)
      expect(() => parseAzNetTopology(topology)).toThrow()
    }
    expect(() => generateAzNetBicep(azP2sTopology())).toThrow(/P2S/)
    const projection = projectAzFailures(azP2sTopology(), [{ kind: 'region', id: 'westeurope', name: 'West Europe outage' }])
    expect(projection.active.p2sGateways).toEqual([])
    expect(projection.active.p2sClients).toEqual([])
    expect(projection.affected['user-vpn']).toBeDefined()
    expect(projection.affected.client).toBeDefined()
  })
})
