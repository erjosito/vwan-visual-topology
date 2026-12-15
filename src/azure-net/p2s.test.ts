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
      prefix: '172.30.240.0/24', asPath: [], originProtocol: 'P2S', hubTransport: 'P2S', connectionId: 'users',
    }))
    topology.interWanVpns![0].aToB = ['10.0.0.0/8']
    const asymmetric = traceAzNetPair(topology, simulateAzNet(topology), client, '172.30.240.4', subnet('remote-work'), '10.3.0.4')
    expect(asymmetric.forward.status).toBe('delivered')
    expect(asymmetric.reverse.status).not.toBe('delivered')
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
