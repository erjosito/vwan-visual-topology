import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { executePlatform } from '../src/platform/service'
import { simulateAzNet } from '../src/azure-net/engine'
import { parseAzNetTopology } from '../src/azure-net/admission'
import { loadLanguage, translate } from '../src/messages'
import { PlatformJobs } from './jobs'
import type { PlatformRequest } from '../src/platform/contract'
import { engineVersion } from '../src/platform/contract'
import { createPlatformRequest } from '../src/platform/request'
import { validatePlatformResult } from '../src/platform/result'
import { validateRequest } from '../src/platform/service'
import { resolve } from 'node:path'
import { bgpNeighborTopology } from '../tests/fixtures/bgp-neighbors'
import { coexistenceTopology, erRouteLearningTopology } from '../tests/fixtures/coexistence'
import { routeCoverage } from '../src/platform/routing-coverage'
import { connectedGroupTopology } from '../tests/fixtures/connected-groups'
import { azInterWanFixture } from '../tests/fixtures/az-inter-wan'
import { azP2sTopology } from '../tests/fixtures/az-p2s'
import { addressSpaceParity } from '../tests/fixtures/address-space-parity'
import { createFlowExportScene } from '../src/flow-export'
import { queryEvidence } from './evidence'
import { discoverSchema, schemaTopics, simulationRequestSchema } from './schemas'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation'
import { haBackend, haPacket, haPortsTopology } from '../tests/fixtures/ha-ports'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'
import { bgpResourceKey } from '../src/bgp-neighbors'

const require = createRequire(import.meta.url)
const compiled = require('../platform-dist/service.cjs') as { executePlatform: typeof executePlatform }
it('preserves whole-VM failure and restoration in compiled HA packet and direct-endpoint assessments', async () => {
  const topology = haPortsTopology()
  topology.inventory!.loadBalancers![0].probes[0].health[1].status = 'healthy'
  topology.udrTables[1].routes[0].nextHopIp = topology.vnets[0].appliances[0].privateIp
  const original = structuredClone(topology)
  const input: PlatformRequest = {
    contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [{ id: 'original-ha', kind: 'packet', packet: haPacket,
      sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'configured',
      requiredBackend: { ...haBackend('primary'), address: '10.80.1.4' } },
    { id: 'original-direct', kind: 'packet', packet: { ...haPacket, target: { kind: 'workload', ...haBackend('primary') } },
      sourceAddress: '10.81.1.10', destinationAddress: '10.80.1.4', expectation: 'configured' }],
  }
  const baseline = executePlatform(input)
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try {
    topology.vnets[0].appliances[0].simulatedVmFailure = true
    const failed = executePlatform(input)
    expect(failed.status).toBe('complete')
    expect(failed.revision).not.toBe(baseline.revision)
    expect(failed.document?.topology).toEqual(topology)
    expect(failed.assessments.map(assessment => assessment.outcome)).toEqual(['violated', 'violated'])
    expect(failed.assessments[0].evidence).toHaveProperty('haPorts.forward.0.applianceId', 'standby')
    expect(JSON.stringify(failed.assessments)).toContain('dropped-vm-failed')
    expect(compiled.executePlatform(input)).toEqual(failed)
    expect(await jobs.run(input)).toEqual(failed)
    expect(topology.inventory).toEqual(original.inventory)
    expect(topology.udrTables).toEqual(original.udrTables)
    delete topology.vnets[0].appliances[0].simulatedVmFailure
    expect(topology).toEqual(original)
    expect(executePlatform(input)).toEqual(baseline)
    expect(compiled.executePlatform(input)).toEqual(baseline)
    expect(await jobs.run(input)).toEqual(baseline)
  } finally { jobs.close() }
})

it('preserves failed ARS peer withdrawals and restored original identities through platform execution', () => {
  const topology = nvaBgpTopology()
  const input: PlatformRequest = { contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology } }
  const original = structuredClone(topology), baseline = executePlatform(input)
  topology.vnets[0].appliances[0].simulatedVmFailure = true
  const failed = executePlatform(input)
  expect(failed.status).toBe('complete')
  expect(failed.revision).not.toBe(baseline.revision)
  expect(failed.document?.topology).toEqual(topology)
  expect(failed.simulation).toHaveProperty('nvaBgpPeers.west-source.0.state', 'vm-failed')
  expect(failed.simulation).toHaveProperty('nvaBgpPeers.west-source.0.routes', [])
  expect(failed.simulation).toHaveProperty('routeServerInboundPrePolicy.west-ars.nva:west-source', [])
  expect(failed.simulation).toHaveProperty('routeServerInbound.west-ars.nva:west-source', [])
  const neighbors = failed.bgpNeighbors!.neighbors.filter(neighbor => neighbor.localResourceKey === bgpResourceKey({ kind: 'appliance', id: 'west-source' }))
  expect(neighbors.length).toBeGreaterThan(0)
  expect(neighbors.every(neighbor => neighbor.availability === 'unavailable')).toBe(true)
  expect(neighbors.every(neighbor => /VM failure/i.test(neighbor.reason))).toBe(true)
  expect(failed.bgpNeighbors!.neighbors.map(neighbor => neighbor.id)).toEqual(baseline.bgpNeighbors!.neighbors.map(neighbor => neighbor.id))
  expect(compiled.executePlatform(input)).toEqual(failed)
  delete topology.vnets[0].appliances[0].simulatedVmFailure
  expect(topology).toEqual(original)
  expect(executePlatform(input)).toEqual(baseline)
  expect(compiled.executePlatform(input)).toEqual(baseline)
})

it('preserves selected-subnet ExpressRoute routes, independent forwarding and unsupported guards through compiled workers', async () => {
  const topology = parseAzNetTopology(JSON.parse(readFileSync(new URL('../verification/blog-qualification/subnet-er.native.json', import.meta.url), 'utf8')))
  const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [
      { id: 'unselected-visible-route', kind: 'route', table: 'subnetB', prefix: '1.1.1.1/32', expectation: 'present' },
      { id: 'selected-branch-flow', kind: 'flow', source: { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetA' },
        target: { kind: 'site', siteId: 'megaport' }, sourceAddress: '10.1.2.4', destinationAddress: '1.1.1.1', expectation: 'allow' },
      { id: 'unselected-no-transit', kind: 'flow', source: { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetB' },
        target: { kind: 'site', siteId: 'megaport' }, sourceAddress: '10.1.2.20', destinationAddress: '1.1.1.1', expectation: 'deny' },
    ] }
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try {
    for (const kind of ['ExpressRoute', 'Vpn'] as const) {
      topology.vnets[0].gateways[0].kind = kind
      const expected = executePlatform(input)
      expect(expected.errors).toEqual([])
      expect(expected.assessments.map(item => item.outcome)).toEqual(Array(3).fill(kind === 'ExpressRoute' ? 'satisfied' : 'not assessed'))
      expect(compiled.executePlatform(input)).toEqual(expected)
      expect(await jobs.run(input)).toEqual(expected)
    }
  } finally { jobs.close() }
})
it('preserves subnet-free address-space endpoints and uncertainty through compiled workers', async () => {
  const { native } = addressSpaceParity()
  const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: native },
    requirements: [{ id: 'address-space', kind: 'flow', source: { kind: 'vnet', vnetId: 'local' },
      target: { kind: 'vnet', vnetId: 'remote-work' }, sourceAddress: '10.11.0.4', destinationAddress: '10.3.0.4', expectation: 'allow' }] }
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try {
    for (const status of ['configured', 'unknown'] as const) {
      native.interWanVpns![0].status = status
      const expected = executePlatform(input)
      expect(expected.assessments[0].outcome).toBe(status === 'configured' ? 'satisfied' : 'not assessed')
      expect(compiled.executePlatform(input)).toEqual(expected)
      expect(await jobs.run(input)).toEqual(expected)
    }
  } finally { jobs.close() }
})
it('preserves explicit inter-WAN routes, original identities and uncertainty through compiled workers', async () => {
  const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate',
    document: { mode: 'full', topology: azInterWanFixture() }, requirements: [{
      id: 'cross-wan', kind: 'flow',
      source: { kind: 'subnet', vnetId: 'vnet-a', subnetId: 'subnet-a' },
      target: { kind: 'subnet', vnetId: 'vnet-b', subnetId: 'subnet-b' },
      sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow',
    }] }
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try {
    for (const status of ['configured', 'unknown'] as const) {
      input.document.topology.interWanVpns![0].status = status
      const expected = executePlatform(input)
      expect(expected.assessments[0].outcome).toBe(status === 'configured' ? 'satisfied' : 'not assessed')
      expect(compiled.executePlatform(input)).toEqual(expected)
      expect(await jobs.run(input)).toEqual(expected)
    }
  } finally { jobs.close() }
})
function sample(file: string) { return JSON.parse(readFileSync(new URL(`../public/docs/samples/${file}`, import.meta.url), 'utf8')) }
it('preserves Full Hybrid P2S evidence, endpoint identities and independent replies through compiled workers', async () => {
  const topology = azP2sTopology()
  const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements: [{
    id: 'remote-client', kind: 'flow', source: { kind: 'p2sClient', clientId: 'client' },
    target: { kind: 'subnet', vnetId: 'remote-work', subnetId: 'remote-work-subnet' },
    sourceAddress: '172.30.240.4', destinationAddress: '10.3.0.4', expectation: 'allow',
  }] }
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try {
    for (const status of ['predicted', 'unknown', 'configured'] as const) {
      topology.p2sClients![0].routes = { status, prefixes: status === 'configured' ? ['10.0.0.0/8'] : [] }
      if (status === 'configured') topology.interWanVpns![0].aToB = ['10.0.0.0/8']
      const expected = executePlatform(input)
      expect(expected.errors).toEqual([])
      expect(expected.assessments[0].outcome).toBe(status === 'predicted' ? 'satisfied' : status === 'unknown' ? 'not assessed' : 'violated')
      expect(compiled.executePlatform(input)).toEqual(expected)
      expect(await jobs.run(input)).toEqual(expected)
      const scene = createFlowExportScene(expected, 'remote-client', { width: 900, durationMs: 1500 })
      if (status === 'predicted') {
        for (const lane of scene.lanes) {
          expect(lane.nodes.map(node => node.id)).toEqual(expect.arrayContaining(['p2s-client:client', 'p2s-gateway:user-vpn',
            'vwan-hub:access', 'vwan-hub:regional', 'vwan-hub:remote']))
        }
      }
    }
    const requirement = input.requirements![0]
    if (requirement.kind !== 'flow') throw new Error('Expected the P2S flow requirement.')
    requirement.source = { kind: 'p2sClient', clientId: 'absent' }
    expect(executePlatform(input).assessments[0].outcome).toBe('not assessed')
  } finally { jobs.close() }
})
export const request = (): PlatformRequest => ({
  contractVersion: 1, operation: 'simulate',
  document: { mode: 'full', topology: sample('azure-net/hybrid-vwan-and-hub-spoke.json') },
})

it.each(['vwan', 'hub-spoke'] as const)('rejects retired %s modes instead of aliasing their topology', async mode => {
  const input = { ...request(), document: { ...request().document, mode } }
  expect(() => validateRequest(input)).toThrow('Only full mode')
  expect(simulationRequestSchema.safeParse(input).success).toBe(false)
  expect(() => discoverSchema(mode as 'full', 'request')).toThrow('Only full mode')
  const result = executePlatform(input)
  expect(result.status).toBe('invalid')
  expect(result.document).toBeUndefined()
  expect(result.simulation).toBeUndefined()
  expect(result.assessments).toEqual([])
  expect(compiled.executePlatform(input)).toEqual(result)
  const retained = { ...executePlatform(request()), document: input.document } as unknown as ReturnType<typeof executePlatform>
  expect(() => queryEvidence(retained, { kind: 'assessment', assessmentId: 'retired' })).toThrow('Only full mode')
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  try { await expect(jobs.run(input)).rejects.toThrow('Only full mode') }
  finally { jobs.close() }
})

it('rejects native v1 JSON rather than converting it into a full document', () => {
  const input = { ...request(), document: { mode: 'full', topology: sample('hub-routing-preferences.json') } }
  expect(executePlatform(input)).toMatchObject({ status: 'invalid', assessments: [] })
  expect(compiled.executePlatform(input)).toEqual(executePlatform(input))
})

describe('topic-specific schema discovery', () => {
  const validator = new AjvJsonSchemaValidator()
  const checkSchema = (mode: 'full', topic: typeof schemaTopics[number]) => {
    const schema: JsonSchemaType = JSON.parse(JSON.stringify(discoverSchema(mode, topic).schema))
    return validator.getValidator(schema)
  }
  it.each(['full'] as const)('provides independently usable %s schemas without claiming semantic admission', mode => {
    for (const topic of schemaTopics) {
      const discovery = discoverSchema(mode, topic)
      expect(() => checkSchema(mode, topic)).not.toThrow()
      expect(JSON.stringify(discovery).length).toBeLessThan(16_000)
      expect(discovery.coverage.level).toBe('structural')
    }
    const endpoint = { kind: 'site', siteId: 'site-a' }
    const check = checkSchema(mode, 'requirements')
    const flow = { id: 'original-goal', kind: 'flow', source: endpoint, target: endpoint,
      sourceAddress: '10.0.0.4', destinationAddress: '10.1.0.4', expectation: 'allow' }
    expect(check(flow).valid).toBe(true)
    const p2s = { kind: 'p2sClient', clientId: 'original-client' }
    expect(check({ ...flow, source: p2s }).valid).toBe(true)
    {
      expect(check({ ...flow, source: { kind: 'vnet', vnetId: 'original-vnet' } }).valid).toBe(true)
      expect(check({ ...flow, source: { kind: 'vnet', id: 'original-vnet' } }).valid).toBe(false)
      expect(check({ ...flow, source: { kind: 'vnet', vnetId: 'original-vnet', subnetId: 'invented' } }).valid).toBe(false)
    }
    expect(check({ ...flow, source: { kind: 'p2sClient', id: 'original-client' } }).valid).toBe(false)
    expect(check({ ...flow, source: { kind: 'site', id: 'site-a' } }).valid).toBe(false)
    expect(check({ ...flow, inventedGoal: true }).valid).toBe(false)
    expect(check({ ...flow, id: 'x'.repeat(121) }).valid).toBe(false)
    expect(check({ id: 'route-goal', kind: 'route', table: 'original-table', hubTableId: 'custom-table',
      prefix: '10.0.0.0/16', expectation: 'absent' }).valid).toBe(true)
    const req = { ...request(), document: { mode, topology: {} }, operation: 'evaluate', requirements: [flow] }
    expect(checkSchema(mode, 'request')(req).valid).toBe(true)
    expect(simulationRequestSchema.safeParse(req).success).toBe(true)
    // A structurally accepted address still has to pass the shared semantic validator.
    const invalidAddress = { ...req, requirements: [{ ...flow, sourceAddress: 'not-an-ip' }] }
    expect(checkSchema(mode, 'request')(invalidAddress).valid).toBe(true)
    expect(() => validateRequest(invalidAddress)).toThrow(/IPv4/)
    expect(discoverSchema(mode, 'request').coverage.opaqueFields).toEqual([
      'document.topology', 'application', 'vpnTransition.previousTopology', 'gatewayChain', 'privateResolver',
    ])
  })

  it('describes destination-only packet owners, eligibility bindings and strict evidence selectors', () => {
    const packet = { source: { kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' },
      target: { kind: 'private-endpoint', privateEndpointId: 'pe' }, protocol: 'tcp', sourcePort: 12345, destinationPort: 443 }
    const checkPacket = checkSchema('full', 'packet')
    expect(checkPacket(packet).valid).toBe(true)
    expect(checkPacket({ ...packet, source: packet.target }).valid).toBe(false)
    expect(checkPacket({ ...packet, destinationPort: 65536 }).valid).toBe(false)
    const assumed = { kind: 'subnet-host', owner: { kind: 'vnet', id: 'original' }, subnetId: 'original-subnet', address: '10.0.0.4' }
    expect(checkPacket({ ...packet, source: assumed, target: assumed }).valid).toBe(true)
    expect(checkPacket({ ...packet, source: { ...assumed, owner: { ...assumed.owner, copied: true } } }).valid).toBe(false)
    expect(checkPacket({ ...packet, source: { ...assumed, workloadId: 'invented' } }).valid).toBe(false)
    expect(checkPacket({ ...packet, source: { kind: 'subnet-host', address: assumed.address } }).valid).toBe(false)
    const site = { kind: 'site-host', siteId: 'original-site', address: '172.22.1.10' }
    expect(checkPacket({ ...packet, source: site, target: site }).valid).toBe(true)
    expect(checkPacket({ ...packet, source: { kind: 'site-host', address: site.address } }).valid).toBe(false)
    expect(checkPacket({ ...packet, target: { ...site, workloadId: 'invented' } }).valid).toBe(false)
    const checkRequirement = checkSchema('full', 'requirements')
    expect(checkRequirement({ id: 'packet-goal', kind: 'packet', packet, sourceAddress: '10.0.0.4',
      destinationAddress: '10.1.0.4', expectation: 'configured' }).valid).toBe(true)
    expect(checkRequirement({ id: 'tunnel-goal', kind: 'vpn-tunnel', connectionId: 'connection', tunnelId: 'tunnel',
      expectation: 'eligible', binding: { azureAddress: '10.0.0.4', cpeAddress: '10.1.0.4', gatewayInstanceId: 'instance' } }).valid).toBe(true)
    const checkQuery = checkSchema('full', 'evidence-query')
    expect(checkQuery({ kind: 'routes', table: { kind: 'hub', hubId: 'hub', tableId: 'custom' }, prefix: '10.0.0.0/16' }).valid).toBe(true)
    expect(checkQuery({ kind: 'assessment', assessmentId: 'goal', table: { kind: 'hub', hubId: 'hub', tableId: 'custom' } }).valid).toBe(false)
  })
})

function queriedEvidence(result: ReturnType<typeof executePlatform>, query: unknown, limit = 137) {
  let text = ''
  for (let offset = 0; offset < 100_000;) {
    const chunk = queryEvidence(result, query, offset, limit)
    expect(chunk).toMatchObject({ revision: result.revision, engineVersion: result.engineVersion, resultStatus: result.status, offset })
    expect(chunk.jsonText.length).toBeLessThanOrEqual(limit)
    expect(chunk.nextOffset).toBe(offset + chunk.jsonText.length)
    text += chunk.jsonText
    if (chunk.complete) return { ...chunk, data: JSON.parse(text) }
    expect(chunk.nextOffset).toBeGreaterThan(offset)
    offset = chunk.nextOffset
  }
  throw new Error('Query exceeded the test evidence bound.')
}

describe('targeted retained evidence', () => {
  it('retrieves only the exact assessment, including large and unassessed evidence without changing outcomes', () => {
    const input = request()
    input.operation = 'evaluate'
    input.requirements = ['wanted', 'other'].map(id => ({
      id, kind: 'route', table: 'vhub-weu-sec', hubTableId: 'defaultRouteTable', prefix: '10.50.0.0/16', expectation: 'present',
    }))
    const result = executePlatform(input)
    expect(result.status).toBe('complete')
    const before = JSON.stringify(result)
    const selected = queriedEvidence(result, { kind: 'assessment', assessmentId: 'wanted' })
    expect(selected).toMatchObject({ available: true, scopeComplete: true, data: { assessment: JSON.parse(JSON.stringify(result.assessments[0])) } })
    expect(selected.data).not.toHaveProperty('assessments')
    expect(JSON.stringify(result)).toBe(before)
    result.assessments[0] = { ...result.assessments[0], outcome: 'not assessed', evidence: { detail: 'x'.repeat(17000) } }
    expect(queriedEvidence(result, { kind: 'assessment', assessmentId: 'wanted' })).toMatchObject({
      available: true, scopeComplete: false, data: { assessment: result.assessments[0] },
    })
    expect(queriedEvidence(result, { kind: 'assessment', assessmentId: 'missing' })).toMatchObject({ available: false, scopeComplete: false })
  })

  it.each(['full'] as const)('retains inactive and suppressed subnet routes with original ownership (%s)', mode => {
    const topology = coexistenceTopology()
    topology.udrTables.push({
      id: 'query-table', name: 'Query table', disableBgpRoutePropagation: true, disablePeeringRoutePropagation: true,
      routes: [
        { id: 'local-drop', name: 'Local override', prefix: '10.0.0.0/16', nextHopType: 'None', enabled: true },
        { id: 'peer-drop', name: 'Peer override', prefix: '10.20.0.0/16', nextHopType: 'None', enabled: true },
      ],
    })
    topology.vnets.push({
      id: 'peer', name: 'Peer', role: 'spoke', region: 'West Europe', prefixes: ['10.20.0.0/16'],
      subnets: [{ id: 'peer-subnet', name: 'Peer workload', prefix: '10.20.1.0/24' }], gateways: [], appliances: [],
    })
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings.push({ id: 'peer-link', name: 'Peering', vnetAId: 'hub', vnetBId: 'peer', enabled: true, aToB: flags, bToA: flags })
    topology.vnets[0].subnets.find(subnet => subnet.id === 'app')!.routeTableId = 'query-table'
    const result = executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode, topology } })
    if (!result.simulation || !('subnetTables' in result.simulation)) throw new Error('Expected Azure simulation.')
    const table = result.simulation.subnetTables.app
    expect(table.routes.some(route => !route.active)).toBe(true)
    expect(table.suppressedBgpRoutes.length).toBeGreaterThan(0)
    expect(table.suppressedPeeringRoutes.length).toBeGreaterThan(0)
    const query = { kind: 'routes', table: { kind: 'subnet', vnetId: 'hub', subnetId: 'app' } }
    expect(queriedEvidence(result, query)).toMatchObject({
      available: true, scopeComplete: true, data: { routeShape: 'azure-effective-routes', table: JSON.parse(JSON.stringify(table)) },
    })
    expect(queriedEvidence(result, { ...query, prefix: table.suppressedBgpRoutes[0].prefix }).data.table.suppressedBgpRoutes)
      .toEqual(table.suppressedBgpRoutes.filter(route => route.prefix === table.suppressedBgpRoutes[0].prefix))
    expect(queriedEvidence(result, { ...query, prefix: '203.0.113.0/24' })).toMatchObject({
      available: true, scopeComplete: true, data: { table: { routes: [], suppressedBgpRoutes: [], suppressedPeeringRoutes: [] } },
    })
    expect(() => queryEvidence(result, { ...query, table: { ...query.table, vnetId: 'wrong' } })).toThrow('owner')
    topology.vnets[0].gateways[0].activeActive = false
    const unknown = executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode, topology } })
    expect(queriedEvidence(unknown, query)).toMatchObject({
      available: true, scopeComplete: false, data: { coverage: { complete: false }, routingLimitations: expect.arrayContaining([
        expect.objectContaining({ code: 'ARS_GATEWAY_EXCHANGE_UNQUALIFIED' }),
      ]) },
    })
    const assessed = executePlatform({
      contractVersion: 1, operation: 'evaluate', document: { mode, topology },
      requirements: [{ id: 'unknown-route', kind: 'route', table: 'app', prefix: '10.0.0.0/16', expectation: 'present' }],
    })
    const assessment = queriedEvidence(assessed, { kind: 'assessment', assessmentId: 'unknown-route' })
    expect(assessment).toMatchObject({
      available: true, scopeComplete: false,
      data: { assessment: JSON.parse(JSON.stringify(assessed.assessments[0])), limitationScope: 'assessment' },
    })
    expect(assessment.data.routingLimitations).toEqual(assessed.routingLimitations?.filter(record =>
      assessed.assessments[0].coverage!.limitationIds.includes(record.id)))
  })

  it('queries mixed hub tables without substituting a subnet or default table', () => {
    const topology = erRouteLearningTopology()
    const result = executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology } })
    if (!result.simulation || !('subnetTables' in result.simulation)) throw new Error('Expected mixed simulation.')
    const query = { kind: 'routes', table: { kind: 'hub', hubId: 'hub', tableId: 'defaultRouteTable' } }
    expect(queriedEvidence(result, query)).toMatchObject({
      available: true, scopeComplete: true, data: { routes: JSON.parse(JSON.stringify(result.simulation.vwanHubTables.hub.defaultRouteTable)) },
    })
    expect(() => queryEvidence(result, { ...query, table: { ...query.table, tableId: 'missing' } })).toThrow('owned hub table')
    const validated = executePlatform({ contractVersion: 1, operation: 'validate', document: { mode: 'full', topology } })
    expect(queriedEvidence(validated, query)).toMatchObject({ available: false, scopeComplete: false })
  })

  it('rejects invalid selectors, prefix interpretations and pagination instead of silently ignoring them', () => {
    const result = executePlatform(request())
    const query = { kind: 'routes', table: { kind: 'hub', hubId: 'hub-weu', tableId: 'defaultRouteTable' } }
    for (const invalid of [
      { ...query, jsonPath: '$.routes' }, { ...query, prefix: '10.50.1.1/16' }, { ...query, prefix: '::/0' },
      { ...query, prefix: '10.50.0.0' }, { kind: 'assessment', assessmentId: 'wanted', table: query.table },
      { kind: 'bgp', peerId: 'peer' }, { ...query, table: { ...query.table, subnetId: 'app' } },
    ]) expect(() => queryEvidence(result, invalid)).toThrow()
    for (const [offset, limit] of [[-1, 100], [0, 0], [0, 16001], [0.5, 100], [100000, 100]]) {
      expect(() => queryEvidence(result, query, offset, limit)).toThrow()
    }
    expect(() => queryEvidence(result, { ...query, table: { kind: 'subnet', vnetId: 'v', subnetId: 's' } })).toThrow('Unknown subnet')
  })
})

describe('browser-free platform contract', () => {
  it.each(['full'] as const)('preserves ER receiving controls, scoped route outcomes and uncertainty through the compiled worker (%s)', async (mode) => {
    const topology = erRouteLearningTopology()
    Object.assign(topology.vnets[0].gateways[0], { allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false })
    const input: PlatformRequest = { contractVersion: 2, operation: 'evaluate', document: { mode, topology }, requirements: [
      { id: 'remote-filtered', kind: 'route', table: 'a-subnet', prefix: '10.2.0.0/16', expectation: 'absent' },
      { id: 'wan-filtered', kind: 'route', table: 'a-subnet', prefix: '10.3.0.0/16', expectation: 'absent' },
      { id: 'customer-retained', kind: 'route', table: 'a-subnet', prefix: '10.90.0.0/16', expectation: 'present' },
      { id: 'other-receiver', kind: 'route', table: 'b-subnet', prefix: '10.1.0.0/16', expectation: 'present' },
      { id: 'remote-denied', kind: 'flow', source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
        target: { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' },
        sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'deny' },
      { id: 'customer-allowed', kind: 'flow', source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
        target: { kind: 'site', siteId: 'site' }, sourceAddress: '10.1.1.4', destinationAddress: '10.90.1.4', expectation: 'allow' },
    ] }
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      const result = executePlatform(input)
      expect(result.assessments.map((assessment) => assessment.outcome)).toEqual(Array(6).fill('satisfied'))
      expect(result.document?.topology).toEqual(topology)
      expect(compiled.executePlatform(input)).toEqual(result)
      expect(await jobs.run(input)).toEqual(result)
      topology.vwanHubs[0].erVnetRouteTagging = 'unknown'
      const unknown = executePlatform(input)
      expect(unknown.assessments.find((assessment) => assessment.id === 'wan-filtered')?.outcome).toBe('not assessed')
      expect(unknown.assessments.find((assessment) => assessment.id === 'remote-denied')?.outcome).toBe('not assessed')
      expect(await jobs.run(input)).toEqual(unknown)
    } finally { jobs.close() }
  })

  it.each(['missing-region', 'private-endpoint', 'same-pair-peering'] as const)('does not certify incomplete ConnectedGroup route scopes (%s)', (boundary) => {
    const topology = connectedGroupTopology()
    if (boundary === 'missing-region') topology.vnets[1].region = ''
    if (boundary === 'private-endpoint') topology.vnets[1].subnets[0].privateEndpoints = [
      { id: 'pe', name: 'Private endpoint', ipAddress: '10.2.1.10', serviceName: 'Storage' },
    ]
    if (boundary === 'same-pair-peering') {
      const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
      topology.vnetPeerings = [{ id: 'peering', name: 'Peering', vnetAId: 'a', vnetBId: 'b', enabled: true, aToB: flags, bToA: flags }]
    }
    const result = executePlatform({ contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology }, requirements: [
      { id: 'route', kind: 'route', table: 'a-subnet', prefix: '10.2.0.0/16', expectation: boundary === 'missing-region' ? 'absent' : 'present' },
      { id: 'workload', kind: 'flow', source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
        target: { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' }, sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4',
        expectation: boundary === 'missing-region' ? 'deny' : 'allow' },
      { id: 'unrelated', kind: 'flow', source: { kind: 'subnet', vnetId: 'c', subnetId: 'c-subnet' },
        target: { kind: 'subnet', vnetId: 'c', subnetId: 'c-subnet' }, sourceAddress: '10.3.1.4', destinationAddress: '10.3.1.5', expectation: 'allow' },
    ] })
    expect(result.assessments.map((assessment) => assessment.outcome)).toEqual([
      'not assessed', boundary === 'private-endpoint' ? 'satisfied' : 'not assessed', 'satisfied',
    ])
    expect(result.assessments[0].coverage?.complete).toBe(false)
  })

  it.each(['full'] as const)('evaluates original ConnectedGroup route/flow witnesses through the compiled worker (%s)', async (mode) => {
    const topology = connectedGroupTopology()
    const input: PlatformRequest = { contractVersion: 2, operation: 'evaluate', document: { mode, topology },
      requirements: [
        { id: 'route', kind: 'route', table: 'a-subnet', prefix: '10.2.0.0/16', expectation: 'present' },
        { id: 'mesh', kind: 'flow', source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
          target: { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' },
          sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow' },
        { id: 'isolated', kind: 'route', table: 'a-subnet', prefix: '10.3.0.0/16', expectation: 'absent' },
      ] }
    const result = executePlatform(input)
    expect(result.status).toBe('complete')
    expect(result.assessments.map((assessment) => assessment.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied'])
    expect(result.document?.topology).toEqual(topology)
    expect(compiled.executePlatform(input)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(input)).toEqual(result) } finally { jobs.close() }
  })

  it('retains a scoped unknown and independent definite route outcomes through the real worker', async () => {
    const topology = coexistenceTopology()
    topology.vnets[0].gateways[0].activeActive = false
    topology.vnets.push({
      id: 'isolated', name: 'Independent VNet', role: 'standalone', region: 'West Europe', prefixes: ['10.90.0.0/16'],
      subnets: [{ id: 'isolated-subnet', name: 'Workload', prefix: '10.90.1.0/24' }], gateways: [], appliances: [],
    })
    const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [
        { id: 'independent', kind: 'route', table: 'isolated-subnet', prefix: '10.90.0.0/16', expectation: 'present' },
        { id: 'definite-failure', kind: 'route', table: 'isolated-subnet', prefix: '203.0.113.0/24', expectation: 'present' },
        { id: 'affected', kind: 'route', table: 'app', prefix: '10.0.0.0/16', expectation: 'present' },
      ] }
    const result = executePlatform(input)
    expect(result.status).toBe('not assessed')
    expect(result.assessments.map(assessment => assessment.outcome)).toEqual(['satisfied', 'violated', 'not assessed'])
    expect(queriedEvidence(result, { kind: 'routes', table: { kind: 'subnet', vnetId: 'isolated', subnetId: 'isolated-subnet' } }))
      .toMatchObject({ resultStatus: 'not assessed', available: true, scopeComplete: true, data: { routingLimitations: [] } })
    expect(result.assessments[2].coverage).toMatchObject({ complete: false, scope: { kind: 'subnet-table', subnetId: 'app' } })
    expect(result.routingLimitations).toContainEqual(expect.objectContaining({
      code: 'ARS_GATEWAY_EXCHANGE_UNQUALIFIED', owner: { kind: 'gateway', id: 'vpn' },
    }))
    expect(compiled.executePlatform(input)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(input)).toEqual(result) } finally { jobs.close() }
    const independent = executePlatform({ ...input, requirements: input.requirements!.slice(0, 1) })
    expect(independent.status).toBe('complete')
    expect((independent.simulation as ReturnType<typeof simulateAzNet>).controlPlaneComplete).toBe(false)
    expect(validatePlatformResult(independent, { ...input, requirements: input.requirements!.slice(0, 1) })).toBe(independent)
    expect(routeCoverage(topology, { ...independent.simulation as ReturnType<typeof simulateAzNet>, controlPlaneComplete: undefined },
      { id: 'route', kind: 'route', table: 'isolated-subnet', prefix: '10.90.0.0/16', expectation: 'present' }, 'revision').coverage.complete).toBe(false)
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings.push({ id: 'configured-link', name: 'Disabled but retained relationship', vnetAId: 'hub', vnetBId: 'isolated',
      enabled: false, aToB: flags, bToA: { ...flags } })
    expect(executePlatform(input).assessments.map(assessment => assessment.outcome)).toEqual(['not assessed', 'not assessed', 'not assessed'])
  })
  it('does not confuse community metadata limitations with exact route presence, or prose acknowledgement with coverage', () => {
    const topology = coexistenceTopology()
    topology.vnets[0].bgpCommunities = { virtualNetworkCommunity: '12076:20001' }
    const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [{ id: 'route', kind: 'route', table: 'app', prefix: '10.0.0.0/16', expectation: 'present' }] }
    const result = executePlatform(input)
    expect(result.assessments[0]).toMatchObject({ outcome: 'satisfied', coverage: { complete: true, limitationIds: [] } })
    expect(result.routingLimitations).toContainEqual(expect.objectContaining({ code: 'VNET_COMMUNITY_METADATA', operations: ['bgp'] }))
    expect(executePlatform({ ...input, locale: 'ja' }).assessments).toEqual(result.assessments)
    topology.warningAcknowledgements = ['warning:v1:aznet:00000000000000000000000000000000']
    topology.vnets[0].gateways[0].activeActive = false
    expect(executePlatform(input).assessments[0].outcome).toBe('not assessed')
    expect(() => validatePlatformResult(result, input)).toThrow('coverage')
    expect(() => validatePlatformResult({ ...result, revision: 'stale' }, input)).toThrow('revision')
    const coverage = result.assessments[0].coverage!
    expect(() => validatePlatformResult({ ...result, assessments: [{ ...result.assessments[0],
      coverage: { ...coverage, revision: 'stale' } }] }, input)).toThrow('coverage')
    expect(() => validatePlatformResult({ ...result, assessments: [{ ...result.assessments[0],
      coverage: { ...coverage, complete: false } }] }, input)).toThrow('coverage')
  })
  it('keeps unclassified warnings, missing completeness and nonconvergence globally fail-closed', () => {
    const topology = coexistenceTopology()
    const simulation = simulateAzNet(topology)
    const requirement = { id: 'route', kind: 'route' as const, table: 'app', prefix: '10.0.0.0/16', expectation: 'present' as const }
    expect(routeCoverage(topology, { ...simulation, warnings: ['New unqualified behavior'], routingLimitations: [] }, requirement, 'revision').coverage.complete).toBe(false)
    expect(routeCoverage(topology, { ...simulation, warnings: [], routingLimitations: [], controlPlaneComplete: false }, requirement, 'revision').coverage.complete).toBe(false)
    expect(routeCoverage(topology, { ...simulation, warnings: [], routingLimitations: [], controlPlaneComplete: undefined }, requirement, 'revision').coverage.complete).toBe(false)
    expect(routeCoverage(topology, { ...simulation, warnings: ['Nonconverged'], routingLimitations: [] }, requirement, 'revision').coverage.complete).toBe(false)
  })
  it('does not grade unqualified NVA gateway-summary exchange from an otherwise populated subnet table', () => {
    const topology = coexistenceTopology()
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/15']
    topology.vnets[0].appliances = [{ id: 'nva', name: 'BGP NVA', kind: 'nva-vm', subnetId: 'app', privateIp: '10.0.1.4',
      enableIpForwarding: true, staticRoutes: [], bgpEnabled: true, asn: 65002 }]
    topology.vnets[0].routeServer!.peerApplianceIds = ['nva']
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [{ id: 'route', kind: 'route', table: 'app', prefix: '10.0.0.0/16', expectation: 'present' }] })
    expect(result.assessments[0].outcome).toBe('not assessed')
    expect(result.routingLimitations).toContainEqual(expect.objectContaining({
      code: 'ARS_NVA_GATEWAY_SUMMARY_UNQUALIFIED',
      evidenceReferences: [['nvaBgpPeers', 'nva', '0', 'gatewaySummaryAssessment']],
    }))
  })
  it('omits absent typed request options without sanitizing live topology or unknown contract inputs', async () => {
    const input = createPlatformRequest({ ...request(), locale: undefined, requirements: undefined,
      budget: { maxMillis: undefined, maxOutputBytes: 1000 } })
    expect(Object.hasOwn(input, 'locale')).toBe(false)
    expect(input.budget).toEqual({ maxOutputBytes: 1000 })
    expect(validateRequest(input)).toEqual(input)
    const topology = input.document.topology
    Object.assign(topology, { unknownExtension: { keep: true } })
    expect(validateRequest(input).document.topology).toHaveProperty('unknownExtension.keep', true)
    topology.name = 'Live unsaved Node edit'
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      const live = createPlatformRequest({ ...input, budget: { maxMillis: undefined } })
      const result = await jobs.run(live)
      expect(result.status).toBe('complete')
      expect(result.document?.topology.name).toBe('Live unsaved Node edit')
    } finally { jobs.close() }
    Object.assign(topology, { unsafeUnset: undefined })
    expect(() => validateRequest(input)).toThrow('Plain JSON data required. Field path: ["document","topology","unsafeUnset"] (undefined).')
    Object.assign(topology, { unsafeUnset: { nested: [new Date(0)] } })
    expect(() => validateRequest(input)).toThrow('Plain JSON data required. Field path: ["document","topology","unsafeUnset","nested",0] (object).')
    delete (topology as unknown as Record<string, unknown>).unsafeUnset
    expect(() => validateRequest(createPlatformRequest({ ...input, unknownOption: true } as PlatformRequest))).toThrow('Unknown contract field')
    let accessed = false
    const accessor = Object.defineProperty({ ...input }, 'locale', { get: () => { accessed = true; return 'en' }, enumerable: true })
    expect(() => createPlatformRequest(accessor)).toThrow('Unsafe request option')
    expect(accessed).toBe(false)
  })
  it('rejects wrong-provider, malformed and incomplete worker envelopes without upgrading uncertainty', () => {
    const input = request()
    const result = executePlatform(input)
    expect(validatePlatformResult(result, input)).toBe(result)
    expect(() => validatePlatformResult({ ...result, simulation: undefined }, input)).toThrow('simulation evidence')
    expect(() => validatePlatformResult({ ...result, contractVersion: 2 }, input)).toThrow()
    expect(() => validatePlatformResult({ ...result, document: { ...result.document, mode: 'vwan' } }, input)).toThrow('provider')
    expect(() => validatePlatformResult({ ...result, simulation: { subnetTables: {}, warnings: [] } }, input)).toThrow('provider')
    expect(() => validatePlatformResult({ ...result, errors: null }, input)).toThrow('envelope')
    const document = input.document
    const evaluation: PlatformRequest = { ...input, operation: 'evaluate', requirements: [
      { id: 'owned-table', kind: 'route', table: document.topology.vwanHubs[0].id, hubTableId: 'defaultRouteTable', prefix: '10.0.0.0/8', expectation: 'present' },
    ] }
    const assessed = executePlatform(evaluation)
    expect(validatePlatformResult(assessed, evaluation)).toBe(assessed)
    expect(() => validatePlatformResult({ ...assessed, assessments: [] }, evaluation)).toThrow('incomplete')
    expect(() => validatePlatformResult({ ...assessed, status: 'complete', assessments: [
      { ...assessed.assessments[0], outcome: 'not assessed' },
    ] }, evaluation)).toThrow('inconsistent')
  })
  it.each(['full'] as const)('preserves coexistence configuration and supported static-VPN ARS exchange in compiled %s execution', (mode) => {
    const topology = coexistenceTopology()
    topology.vnets[0].gateways[0].bgpEnabled = false
    topology.vpnConnections[0].bgpEnabled = false
    const input = { contractVersion: 1, operation: 'simulate', document: { mode, topology } }
    const result = executePlatform(input)
    expect(result.status).toBe('complete')
    expect(compiled.executePlatform(input)).toEqual(result)
    expect(result.document?.topology).toEqual(topology)
    expect((result.simulation as ReturnType<typeof simulateAzNet>).siteRibs['er-site']).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '192.0.2.0/24', preferred: true }),
    ]))
    topology.vnets[0].gateways[0].activeActive = false
    expect(executePlatform(input).status).toBe('not assessed')
    topology.vnets[0].gateways[0].sku = 'Basic'
    expect(executePlatform({ ...input, operation: 'validate' })).toMatchObject({
      status: 'invalid', errors: [{ message: expect.stringContaining('does not support ER/VPN coexistence') }],
    })
  })
  it.each(['full'] as const)('exports serializable BGP speaker/session identities and logical scopes through the compiled %s contract', (mode) => {
    const topology = bgpNeighborTopology()
    const input = { contractVersion: 1, operation: 'simulate', document: { mode, topology } }
    const result = executePlatform(input)
    expect(compiled.executePlatform(input)).toEqual(result)
    const inspection = result.bgpNeighbors!
    const reader = inspection.neighbors.filter((neighbor) => neighbor.localResourceKey === JSON.stringify(['appliance', 'reader']))
    expect(reader).toHaveLength(4)
    expect(new Set(reader.map((neighbor) => neighbor.remoteInstanceId)).size).toBe(4)
    expect(reader.every((neighbor) => neighbor.received?.scope === 'received-post-policy')).toBe(true)
    expect(inspection.resources.find((resource) => resource.id === 'vpn-as')!.instances).toHaveLength(1)
    expect(inspection.resources.find((resource) => resource.id === 'edge-location')!.instances).toHaveLength(0)
    expect(JSON.parse(JSON.stringify(inspection))).toEqual(inspection)
    expect(result.document?.topology).toEqual(topology)
  })
  it.each(['full'] as const)('preserves VNet community advertisements and provenance in %s compiled headless execution', (mode) => {
    const topology = parseAzNetTopology(sample('azure-net/uc9-expressroute-hairpin-two-vnets.json'))
    topology.vnets[1].bgpCommunities = { virtualNetworkCommunity: '12076:20001', regionalCommunity: '12076:50004' }
    const input = { contractVersion: 1, operation: 'simulate', document: { mode, topology } }
    const result = executePlatform(input)
    expect(result.status).toBe('complete')
    expect(compiled.executePlatform(input)).toEqual(result)
    const simulation = result.simulation as ReturnType<typeof simulateAzNet>
    const advertisement = Object.values(simulation.erLocationRibs).flat().find((route) => route.prefix === topology.vnets[1].prefixes[0])!
    expect(advertisement.communities).toEqual(['12076:20001', '12076:50004'])
    expect(advertisement.vnetCommunityOrigin).toEqual({ vnetId: topology.vnets[1].id, ...topology.vnets[1].bgpCommunities })
    expect(result.document?.topology).toEqual(topology)
  })
  it('counts original NSG and Load Balancer entities against the existing platform node bound', () => {
    const owner = { kind: 'vnet', id: 'network' }
    const topology = { version: 2, kind: 'azure-network-topology', name: 'Bounded services', vwanHubs: [], sites: [], vpnConnections: [], siteLinks: [],
      udrTables: [], vnetPeerings: [], erLocations: [], erLinks: [], erGlobalReachLinks: [],
      vnets: [{ id: 'network', name: 'Network', region: 'swedencentral', role: 'spoke', prefixes: ['10.1.0.0/16'], subnets: [], gateways: [], appliances: [] }],
      inventory: { workloads: [], nics: [], publicIps: [],
        networkSecurityGroups: Array.from({ length: 256 }, (_, index) => ({ id: `nsg-${index}`, name: `NSG ${index}`, rules: [] })),
        loadBalancers: Array.from({ length: 255 }, (_, index) => ({ id: `lb-${index}`, name: `LB ${index}`, sku: 'Standard', owner,
          frontends: [], pools: [], probes: [], rules: [], inboundNatRules: [], outboundRules: [] })) } }
    const input = { contractVersion: 1, operation: 'validate', document: { mode: 'full', topology } }
    expect(executePlatform(input).status).toBe('complete')
    topology.inventory.loadBalancers.push({ ...topology.inventory.loadBalancers[0], id: 'one-too-many' })
    expect(executePlatform(input)).toMatchObject({ status: 'invalid', errors: [{ message: 'Topology node limit exceeded.' }] })
    expect(compiled.executePlatform(input)).toEqual(executePlatform(input))
  })
  it.each([
    ['full', 'azure-net/hybrid-vwan-and-hub-spoke.json'],
  ] as const)('preserves %s engine semantics and native JSON across compiled Node execution', (mode, file) => {
    const input = { contractVersion: 1, operation: 'simulate', document: { mode, topology: sample(file) } }
    const result = executePlatform(input)
    expect(result.errors).toEqual([])
    const expected = simulateAzNet(parseAzNetTopology(input.document.topology))
    expect(result.simulation).toEqual(expected)
    expect(compiled.executePlatform(input)).toEqual(result)
    expect(executePlatform({ ...input, document: JSON.parse(JSON.stringify(result.document)) }).document).toEqual(result.document)
    const inputs: string[] = JSON.parse(readFileSync(new URL('../platform-dist/service.inputs.json', import.meta.url), 'utf8'))
    expect(inputs.some((file) => /node_modules\/react|src\/i18n\.ts|worker/.test(file))).toBe(false)
  })

  it('does not leak locale state across clients or interpret placeholders inside user data', async () => {
    await loadLanguage('ja')
    expect(translate('ja', 'Shortest learned AS path ({0} ASNs).', 2)).not.toEqual(translate('en', 'Shortest learned AS path ({0} ASNs).', 2))
    expect(translate('en', '{0}', '{1}', 'private')).toBe('{1}')
    expect(executePlatform({ ...request(), locale: 'ja' }).simulation).toEqual(executePlatform({ ...request(), locale: 'en' }).simulation)
  })

  it('keeps owned mixed route goals identical in source, compiled Node and isolated worker execution', async () => {
    const topology = sample('azure-net/hybrid-vwan-and-hub-spoke.json')
    const hub = topology.vwanHubs[0]
    const vnet = topology.vnets.find((vnet: { vwanHubAttachment?: { hubId: string } }) => vnet.vwanHubAttachment?.hubId === hub.id)
    const input: PlatformRequest = {
      contractVersion: 1, engineVersion, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [
        { id: 'hub', kind: 'route', table: hub.id, hubTableId: 'defaultRouteTable', prefix: vnet.prefixes[0], expectation: 'present' },
        { id: 'unsupported', kind: 'route', table: hub.id, hubTableId: 'custom', prefix: vnet.prefixes[0], expectation: 'absent' },
        { id: 'mismatch', kind: 'route', table: vnet.subnets[0].id, hubTableId: 'defaultRouteTable', prefix: vnet.prefixes[0], expectation: 'present' },
      ],
    }
    const result = executePlatform(input)
    expect(result.assessments.map((goal) => goal.outcome)).toEqual(['satisfied', 'not assessed', 'not assessed'])
    expect(result.document).toEqual(input.document)
    expect(compiled.executePlatform(input)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(input)).toEqual(result) }
    finally { jobs.close() }
  })

  it('rejects malformed versions, duplicate/missing requirements, unsafe JSON and input limits', () => {
    for (const input of [
      { ...request(), contractVersion: 3 }, { ...request(), operation: 'evaluate' },
      { ...request(), engineVersion: '' }, { ...request(), locale: '' }, { ...request(), budget: 0 },
      { ...request(), budget: { maxMillis: 15001 } },
      JSON.parse('{"__proto__":{}}'),
      { ...request(), document: { mode: 'vwan', topology: { version: 2 } } },
      { ...request(), padding: 'x'.repeat(8_000_001) },
    ]) expect(executePlatform(input).status).toBe('invalid')
  })
  it('keeps named workload packet evidence identical in source, compiled Node and isolated workers', async () => {
    const topology = parseAzNetTopology(sample('azure-net/hub-spoke-firewall-udr.json'))
    const vnet = topology.vnets.find((vnet) => vnet.role === 'spoke-vnet' || vnet.role === 'spoke')!
    const subnet = vnet.subnets[0]
    const prefix = subnet.prefix.split('/')[0].split('.').slice(0, 3).join('.')
    topology.inventory = {
      workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
      nics: [{ id: 'nic', name: 'NIC', owner: { kind: 'vnet', id: vnet.id }, ipConfigurations: [{ id: 'ip', name: 'Primary', subnetId: subnet.id, privateIp: `${prefix}.4` }] }],
      publicIps: [],
    }
    const input: PlatformRequest = {
      contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology },
      packet: { source: { kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' },
        target: { kind: 'external', address: '20.50.60.70' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 },
    }
    const result = executePlatform(input)
    expect(result.status).toBe('complete')
    expect(result.packet?.reply.routing).toBe('not-assessed')
    expect(compiled.executePlatform(input)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(input)).toEqual(result) } finally { jobs.close() }
  })

  it('counts explicit inventory identities against the platform node budget', () => {
    const topology = parseAzNetTopology(sample('azure-net/hub-spoke-firewall-udr.json'))
    topology.inventory = { workloads: [], nics: [], publicIps: Array.from({ length: 512 }, (_, index) => ({ id: `pip-${index}`, name: `IP ${index}` })) }
    expect(executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology } })).toMatchObject({
      status: 'invalid', errors: [{ code: 'INVALID_REQUEST_OR_TOPOLOGY', message: 'Topology node limit exceeded.' }],
    })
  })

  it('rejects array accessors without evaluating user code', () => {
    let accessed = false
    const input = request()
    Object.defineProperty(input.document.topology.vwanHubs, '0', { enumerable: true, get() { accessed = true; return {} } })
    expect(executePlatform(input).status).toBe('invalid')
    expect(accessed).toBe(false)
  })

  it('isolates jobs, cancels only the requested job and withholds oversized/timed-out results', async () => {
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      const cancelled = jobs.start(request())
      jobs.cancel(cancelled)
      expect(jobs.get(cancelled).result?.status).toBe('not assessed')
      const complete = await jobs.run(request())
      expect(complete.simulation).toEqual(executePlatform(request()).simulation)
      expect((await jobs.run({ ...request(), budget: { maxOutputBytes: 100 } })).errors[0].code).toBe('OUTPUT_LIMIT')
      expect((await jobs.run({ ...request(), budget: { maxMillis: 1 } })).errors[0].code).toBe('TIME_LIMIT')
    } finally { jobs.close() }
  })

  it('rejects concurrent overload rather than spawning extra workers', () => {
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      jobs.start(request())
      jobs.start(request())
      expect(() => jobs.start(request())).toThrow('Active worker capacity')
    } finally { jobs.close() }
  })

  it('distinguishes retained capacity from concurrency and cancellation from release', async () => {
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    const handles: string[] = []
    try {
      for (let index = 0; index < 8; index++) {
        const handle = await vi.waitFor(() => jobs.start(request()), { interval: 10 })
        handles.push(handle)
        jobs.cancel(handle)
        expect(jobs.get(handle).result).toMatchObject({ status: 'not assessed', errors: [{ code: 'CANCELLED' }] })
      }
      await vi.waitFor(() => expect(() => jobs.start(request())).toThrow('Retained result capacity'), { interval: 10 })
      await jobs.release(handles[0])
      expect(() => jobs.get(handles[0])).toThrow('Unknown or expired result handle.')
      const replacement = jobs.start(request())
      await jobs.release(replacement)
      expect(() => jobs.get(replacement)).toThrow('Unknown or expired result handle.')
      await expect(jobs.release(replacement)).rejects.toThrow('Unknown or expired result handle.')
      expect(jobs.get(handles[1]).result?.errors[0].code).toBe('CANCELLED')
    } finally { jobs.close() }
  })

  it('waits for running worker capacity to be reclaimed before release resolves', async () => {
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      const first = jobs.start(request())
      const second = jobs.start(request())
      await jobs.release(first)
      const replacement = jobs.start(request())
      expect(() => jobs.get(first)).toThrow('Unknown or expired result handle.')
      await Promise.all([jobs.release(second), jobs.release(replacement)])
      const next = jobs.start(request())
      await jobs.release(next)
    } finally { jobs.close() }
  })

  it('rejects expired lifecycle handles and reclaims their retained slots', async () => {
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      const handle = jobs.start(request())
      await vi.waitFor(() => expect(jobs.get(handle).status).toBe('finished'), { interval: 10 })
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 600_001)
      try {
        expect(() => jobs.get(handle)).toThrow('Unknown or expired result handle.')
        expect(() => jobs.cancel(handle)).toThrow('Unknown or expired result handle.')
        await expect(jobs.release(handle)).rejects.toThrow('Unknown or expired result handle.')
      } finally { clock.mockRestore() }
      const replacement = jobs.start(request())
      await jobs.release(replacement)
    } finally { jobs.close() }
  })
})
