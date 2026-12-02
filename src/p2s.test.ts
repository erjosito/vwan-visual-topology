import { describe, expect, it } from 'vitest'
import { p2sTopology } from '../tests/fixtures/p2s'
import { validateTopology } from './validation'
import { simulate } from './routing'
import { traceNodePath } from './paths'
import { p2sClientRoutes } from './p2s'
import { executePlatform } from './platform/service'
import { deleteTopologyObject } from './topology-mutations'
import { projectVwanFailures } from './failures'
import { bicepDefaults, generateBicep } from './bicep-export'
import { applyRoutingIntentEdit } from './native-routing-intent'
import { createFlowExportScene } from './flow-export'

const path = (topology = p2sTopology(), destination = '10.3.0.4') =>
  traceNodePath(topology, simulate(topology), { kind: 'p2sClient', id: 'client' }, destination)
const reply = (topology = p2sTopology()) =>
  traceNodePath(topology, simulate(topology), { kind: 'spoke', id: 'remote-work' }, '172.30.240.4')

describe('bounded declared P2S routing', () => {
  it('retains client ownership and separate local, inter-hub and cross-WAN paths', () => {
    const topology = validateTopology(p2sTopology())
    expect(validateTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(path(topology, '10.1.0.4')).toMatchObject([{ status: 'delivered', hubs: ['access'] }])
    expect(path(topology, '10.2.0.4')).toMatchObject([{ status: 'delivered', hubs: ['access', 'regional'] }])
    expect(path(topology)).toMatchObject([{ status: 'delivered', hubs: ['access', 'regional', 'remote'] }])
    expect(reply(topology)).toMatchObject([{ status: 'delivered', hubs: ['remote', 'regional', 'access'], terminalKind: 'p2sClient', siteId: 'client' }])
    expect(simulate(topology).tables.access.find(row => row.prefix === '172.30.240.0/24')?.selected[0])
      .toMatchObject({ transport: 'P2S', asPath: [], kind: 'system', connectionId: 'users' })
  })

  it('requires both directional exports without inventing cross-WAN connectivity', () => {
    const topology = p2sTopology()
    topology.interWanVpns![0].aToB = ['10.0.0.0/8']
    expect(path(topology)[0].status).toBe('delivered')
    expect(reply(topology)[0].status).toBe('unreachable')
    topology.interWanVpns![0].bToA = []
    expect(path(topology)[0].status).toBe('unreachable')
    topology.interWanVpns = []
    expect(path(topology)[0].status).toBe('unreachable')
  })

  it('separates predicted, declared, observed and unknown client routes', () => {
    const topology = p2sTopology(), client = topology.p2sClients![0]
    expect(p2sClientRoutes(topology, simulate(topology), client).prefixes).toContain('10.3.0.0/24')
    client.routes = { status: 'configured', prefixes: ['10.1.0.0/24', '10.1.0.0/24'] }
    expect(p2sClientRoutes(topology, simulate(topology), client).prefixes).toEqual(['10.1.0.0/24'])
    expect(path(topology)[0]).toMatchObject({ status: 'unreachable', termination: 'no-route' })
    client.routes = { status: 'observed', prefixes: ['10.3.0.0/24'], capturedAt: '2026-11-30T12:00:00Z' }
    expect(path(validateTopology(topology))[0].status).toBe('delivered')
    client.routes.status = 'unknown'
    expect(path(topology)[0]).toMatchObject({ status: 'unknown', traceComplete: false })
  })

  it('withdraws disabled gateways and None propagation, and never certifies undeclared pool addresses', () => {
    const topology = p2sTopology()
    topology.p2sGateways![0].enabled = false
    expect(path(topology)[0].status).toBe('unreachable')
    expect(reply(topology)[0].status).toBe('unreachable')
    topology.p2sGateways![0].enabled = true
    topology.p2sGateways![0].configurations[0].hubRouting = {
      status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['noneRouteTable'], labels: ['none'],
    }
    expect(reply(topology)[0].status).toBe('unreachable')
    const normal = p2sTopology()
    expect(traceNodePath(normal, simulate(normal), { kind: 'spoke', id: 'local' }, '172.30.240.5')[0].status).toBe('unknown')
    expect(path(normal, '172.30.240.5')[0].status).toBe('unknown')
  })

  it('keeps branch transit, unknown gateway provenance and incomplete imported routing explicit', () => {
    const topology = p2sTopology()
    topology.wans![0].allowBranchToBranchTraffic = false
    expect(path(topology)[0].status).toBe('unreachable')
    expect(reply(topology)[0].status).toBe('unreachable')
    expect(path(topology, '10.1.0.4')[0].status).toBe('delivered')
    topology.wans![0].allowBranchToBranchTraffic = true
    topology.p2sGateways![0].status = 'unknown'
    expect(path(topology)[0].status).toBe('unknown')
    expect(reply(topology)[0].status).toBe('unknown')
  })

  it('retains inspected client routes and withdraws isolated custom-table routes', () => {
    const topology = p2sTopology()
    const previous = structuredClone(topology)
    topology.hubs[0].routingIntent.private = true
    applyRoutingIntentEdit(previous, topology)
    expect(path(validateTopology(topology), '10.1.0.4')[0]).toMatchObject({ status: 'delivered', firewalls: ['access'] })
    expect(reply(topology)[0].status).toBe('delivered')
    const inspected = structuredClone(topology)
    topology.hubs[0].routingIntent.private = false
    applyRoutingIntentEdit(inspected, topology)
    topology.hubs[0].routeTables = [{ id: 'isolated', name: 'Isolated', labels: ['private'] }]
    topology.spokes[0].hubRouting = { status: 'configured', associatedTableId: 'isolated', propagatedTableIds: ['isolated'], labels: ['private'] }
    expect(path(validateTopology(topology), '10.1.0.4')[0].status).toBe('unreachable')
  })

  it('does not use a disconnected representative or a summarized route as evidence of delivery', () => {
    const topology = p2sTopology()
    topology.p2sClients![0].connected = false
    topology.p2sClients![0].routes.status = 'unknown'
    expect(path(topology)[0].status).toBe('unreachable')
    expect(reply(topology)[0].status).not.toBe('delivered')
    topology.p2sClients![0].connected = true
    topology.p2sClients![0].routes = { status: 'configured', prefixes: ['10.0.0.0/8'] }
    expect(path(topology, '10.9.0.4')[0].status).toBe('unreachable')
    topology.p2sGateways![0].configurations[0].hubRouting.status = 'unknown'
    expect(path(topology)[0].status).toBe('unknown')
  })

  it.each(['overlap', 'client-address', 'timestamp', 'default', 'duplicate', 'owner'])('rejects invalid %s configuration', test => {
    const topology = p2sTopology()
    if (test === 'overlap') topology.p2sGateways![0].configurations[0].pools = ['10.1.0.0/24']
    if (test === 'client-address') topology.p2sClients![0].address = '192.0.2.4'
    if (test === 'timestamp') topology.p2sClients![0].routes = { status: 'observed', prefixes: [] }
    if (test === 'default') topology.p2sClients![0].routes = { status: 'configured', prefixes: ['0.0.0.0/0'] }
    if (test === 'duplicate') topology.p2sClients!.push({ ...topology.p2sClients![0], id: 'other' })
    if (test === 'owner') topology.p2sGateways![0].hubId = 'absent'
    expect(() => validateTopology(topology)).toThrow(/P2S/)
  })

  it('assesses exact owned forward/reply requirements through the shared headless provider', () => {
    const request = { contractVersion: 1, operation: 'evaluate', document: { mode: 'vwan', topology: p2sTopology() },
      requirements: [{ id: 'remote', kind: 'flow', source: { kind: 'p2sClient', id: 'client' }, target: { kind: 'spoke', id: 'remote-work' },
        sourceAddress: '172.30.240.4', destinationAddress: '10.3.0.4', expectation: 'allow' }] }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.assessments[0]?.outcome).toBe('satisfied')
    const scene = createFlowExportScene(result, 'remote')
    expect(scene.lanes[0].nodes.slice(0, 2).map(node => node.id)).toEqual(['client', 'user-vpn'])
    expect(scene.lanes[1].nodes.slice(-2).map(node => node.id)).toEqual(['user-vpn', 'client'])
    request.document.topology.interWanVpns![0].aToB = []
    expect(executePlatform(request).assessments[0]?.outcome).toBe('violated')
    request.document.topology.p2sClients![0].routes.status = 'unknown'
    expect(executePlatform(request).assessments[0]?.outcome).toBe('not assessed')
  })

  it('cascades hub failures/deletion and blocks incomplete deployment export', () => {
    const topology = p2sTopology()
    const deleted = deleteTopologyObject(topology, { kind: 'hub', id: 'access' })
    expect(deleted.p2sGateways).toEqual([])
    expect(deleted.p2sClients).toEqual([])
    const failed = projectVwanFailures(topology, [{ kind: 'region', id: 'westeurope', name: 'West Europe' }])
    expect(failed.active.p2sClients).toEqual([])
    expect(failed.affected.client).toHaveLength(1)
    expect(() => generateBicep(topology, bicepDefaults(topology))).toThrow(/P2S/)
  })
})
