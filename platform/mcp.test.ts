import { it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { executePlatform } from '../src/platform/service'
import { vpnNatFixture } from '../tests/fixtures/vpn-nat'
import { azHubFirewallTopology } from '../tests/fixtures/hub-firewall'
import { scenarioTopologies } from '../src/learning/scenario-topologies'
import { scenarioBundle } from '../src/learning/scenario-course'
import { haRoutingRequirements, haRoutingTopology } from '../tests/fixtures/ha-routing'
import { haBackend, haPacket, haPortsTopology } from '../tests/fixtures/ha-ports'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'
import { readFileSync } from 'node:fs'
import { vpnErTopology } from '../tests/fixtures/vpn-er'
import { vpnInstanceTopology, vpnMigrationSnapshots } from '../tests/fixtures/vpn-instance'
import { privateLinkTopology, privateLinkRequest } from '../tests/fixtures/private-link'
import { connectedGroupTopology } from '../tests/fixtures/connected-groups'
import { erRouteLearningTopology } from '../tests/fixtures/coexistence'
import { vpnGatewayModeTopology } from '../tests/fixtures/vpn-gateway-mode'
import { discoverSchema, schemaTopics } from './schemas'
import type { PlatformRequest } from '../src/platform/contract'
import { parseAzNetTopology } from '../src/azure-net/admission'
import { PlatformJobs } from './jobs'

it.each(['opnazure-twonics', 'opnazure-active-active'])('preserves shipped %s workload, NAT, independent return and unknown witnesses across source, built worker and stdio', async (sample) => {
  const original = parseAzNetTopology(JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', `${sample}.json`), 'utf8')))
  const ha = sample === 'opnazure-active-active'
  const client = new Client({ name: 'original-nva-composition-test', version: '1' })
  const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError || !response.structuredContent) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, unknown>
  }
  const handles: unknown[] = []
  try {
    for (const variant of ['egress', 'return-failure', 'unknown', 'dnat', 'management', ...(ha ? ['unknown-health', 'vm-failure', 'evaluate'] : [])]) {
      const topology = structuredClone(original)
      if (variant === 'return-failure') topology.vnets[0].appliances[0].interfaceRouting!.routes.find((route) => route.id.endsWith('return-blackhole'))!.enabled = true
      if (variant === 'unknown') topology.vnets[0].appliances[0].interfaceRouting!.guestTranslation = 'unknown'
      if (variant === 'unknown-health') topology.inventory!.loadBalancers!.forEach((lb) => lb.probes[0].health.forEach((state) => { state.status = 'unknown' }))
      if (variant === 'vm-failure') topology.vnets[0].appliances.forEach((app) => { app.simulatedVmFailure = true })
      const workload = ha
        ? { kind: 'workload' as const, workloadId: 'Windows-VM', nicId: 'Windows-NIC', ipConfigurationId: 'Windows-ipconfig1' }
        : { kind: 'workload' as const, workloadId: 'vm-windows', nicId: 'nic-windows', ipConfigurationId: 'ip-windows' }
      const packet = variant === 'dnat' || variant === 'management'
        ? { source: { kind: 'external' as const, address: variant === 'management' ? '203.0.113.10' : '198.51.100.20' },
          target: { kind: 'public-ip' as const, publicIpId: ha ? 'OPNsense-PublicIP' : variant === 'management' ? 'pip-windows' : 'pip-opn' },
          protocol: 'tcp' as const, sourcePort: 49152, destinationPort: ha && variant === 'management' ? 50443 : 3389 }
        : { source: workload, target: { kind: 'external' as const, address: '8.8.8.8' },
          protocol: 'tcp' as const, sourcePort: 49152, destinationPort: 443 }
      const input: PlatformRequest = variant === 'evaluate'
        ? { contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
          requirements: [{ id: 'original-forwarded-egress', kind: 'packet', packet, sourceAddress: '10.0.2.4', destinationAddress: '8.8.8.8', expectation: 'configured' }] }
        : { contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology }, packet }
      const expected = executePlatform(input)
      expect(expected.errors).toEqual([])
      if (variant === 'evaluate') expect(expected.assessments).toMatchObject([{ id: 'original-forwarded-egress', outcome: 'satisfied' }])
      else expect(expected.packet?.forward.routing).toBe(variant === 'vm-failure' ? 'unreachable'
        : ha && (variant === 'unknown' || variant === 'unknown-health') ? 'not-assessed' : 'reachable')
      if (variant !== 'vm-failure' && variant !== 'evaluate') expect(expected.packet?.reply.routing).toBe(variant === 'return-failure' ? 'unreachable'
        : variant === 'unknown' || variant === 'unknown-health' ? 'not-assessed' : 'reachable')
      expect(await jobs.run(input)).toEqual(expected)
      const started = await call('start_simulation', { request: input })
      handles.push(started.handle)
      let state: Record<string, unknown> = {}
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle: started.handle })
        if (state.status === 'finished') break
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      expect(state.status).toBe('finished')
      expect(state.revision).toBe(expected.revision)
      let json = ''
      for (let offset = 0; offset < 1_000_000;) {
        const page = await call('get_evidence', { handle: started.handle, section: variant === 'evaluate' ? 'assessments' : 'packet', offset, limit: 16000 })
        if (typeof page.jsonText !== 'string' || !page.jsonText.length) throw new Error('Missing original NVA composition evidence.')
        json += page.jsonText
        if (page.complete) break
        offset += page.jsonText.length
      }
      expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(variant === 'evaluate' ? expected.assessments : expected.packet)))
      await call('release_job', { handle: handles.pop() })
    }
  } finally {
    for (const handle of handles) await call('release_job', { handle })
    jobs.close()
    await client.close()
  }
}, 60_000)

it('validates and evaluates the exact dual-NIC gallery document with original-interface packet evidence over stdio', async () => {
  const topology = parseAzNetTopology(JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'nva-dual-nic-private-transit.json'), 'utf8')))
  const client = new Client({ name: 'nva-interface-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError || !response.structuredContent || typeof response.structuredContent !== 'object'
      || Array.isArray(response.structuredContent)) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, unknown>
  }
  const run = async (input: PlatformRequest) => {
    const started = await call('start_simulation', { request: input })
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await call('get_job', { handle: started.handle })
      if (state.status === 'finished') return { handle: started.handle, state }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('Dual-NIC MCP job did not finish.')
  }
  const input: PlatformRequest = {
    contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [{ id: 'private-interface-transit', kind: 'flow',
      source: { kind: 'subnet', vnetId: 'vnet-transit', subnetId: 'sub-client' },
      target: { kind: 'subnet', vnetId: 'vnet-transit', subnetId: 'sub-server' },
      sourceAddress: '10.80.1.4', destinationAddress: '10.80.4.4', expectation: 'allow',
      applianceChain: { forward: ['nva'], reverse: ['nva'] } }],
  }
  const packetInput: PlatformRequest = { contractVersion: 2, operation: 'simulate', document: input.document,
    packet: { source: { kind: 'workload', workloadId: 'vm-client', nicId: 'nic-client', ipConfigurationId: 'ip-client' },
      target: { kind: 'workload', workloadId: 'vm-server', nicId: 'nic-server', ipConfigurationId: 'ip-server' },
      protocol: 'tcp', sourcePort: 49152, destinationPort: 443 },
  }
  try {
    expect(await call('get_capabilities')).toHaveProperty('nvaInterfaceRouting')
    expect(await call('get_schema', { mode: 'full' })).toHaveProperty('inventoryShapes.nvaInterfaceRouting.guestTranslation')
    const validated = await run({ contractVersion: 2, operation: 'validate', document: input.document })
    expect(validated.state.resultStatus).toBe('complete')
    await call('release_job', { handle: validated.handle })
    const evaluated = await run(input)
    expect(evaluated.state).toMatchObject({ resultStatus: 'complete',
      assessments: [{ id: 'private-interface-transit', outcome: 'satisfied' }] })
    const packetJob = await run(packetInput)
    let text = ''
    for (let offset = 0; offset < 1_000_000;) {
      const page = await call('get_evidence', { handle: packetJob.handle, section: 'packet', offset, limit: 16000 })
      if (typeof page.jsonText !== 'string' || !page.jsonText.length) throw new Error('Missing NVA packet evidence.')
      text += page.jsonText
      if (page.complete) break
      offset += page.jsonText.length
    }
    const packet: NonNullable<ReturnType<typeof executePlatform>['packet']> = JSON.parse(text)
    expect(packet).toEqual(JSON.parse(JSON.stringify(executePlatform(packetInput).packet)))
    expect(packet.forward.steps.find(step => step.nvaInterfaces)?.nvaInterfaces?.guestRouteId).toBe('guest-servers')
    await call('release_job', { handle: evaluated.handle })
    await call('release_job', { handle: packetJob.handle })
    topology.vnets[0].appliances[0].interfaceRouting!.guestForwarding = 'unknown'
    const unknown = await run(input)
    expect(unknown.state).toMatchObject({ assessments: [{ outcome: 'not assessed' }] })
    await call('release_job', { handle: unknown.handle })
  } finally { await client.close() }
}, 30_000)

it('retains failed/restored NVA VM evidence, original configuration and unavailable neighbors over stdio', async () => {
  const client = new Client({ name: 'whole-vm-failure-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError || !response.structuredContent || typeof response.structuredContent !== 'object'
      || Array.isArray(response.structuredContent)) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, unknown>
  }
  const retrieve = async (handle: unknown, section: string): Promise<unknown> => {
    let text = ''
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section, offset, limit: 16000 })
      if (typeof chunk.jsonText !== 'string' || !chunk.jsonText.length) throw new Error('Missing evidence chunk.')
      text += chunk.jsonText
      if (chunk.complete) return JSON.parse(text)
      offset += chunk.jsonText.length
    }
    throw new Error('Evidence retrieval limit exceeded.')
  }
  try {
    expect(await call('get_capabilities')).toHaveProperty('nvaBgp.vmFailure')
    expect(await call('get_capabilities')).toHaveProperty('haPorts.vmFailure')
    expect(await call('get_schema', { mode: 'full' })).toHaveProperty('inventoryShapes.nvaVmFailure.appliance.simulatedVmFailure', true)
    for (const kind of ['ha', 'ars'] as const) {
      const topology = kind === 'ha' ? haPortsTopology() : nvaBgpTopology()
      if (kind === 'ha') {
        topology.inventory!.loadBalancers![0].probes[0].health[1].status = 'healthy'
        topology.udrTables[1].routes[0].nextHopIp = topology.vnets[0].appliances[0].privateIp
      }
      const original = structuredClone(topology)
      const request: PlatformRequest = {
        contractVersion: 2, operation: kind === 'ha' ? 'evaluate' : 'simulate', document: { mode: 'full', topology },
        ...(kind === 'ha' ? { requirements: [{ id: 'original-ha', kind: 'packet' as const, packet: haPacket,
          sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'configured' as const }] } : {}),
      }
      const baseline = executePlatform(request)
      for (const failed of [true, false]) {
        if (failed) topology.vnets[0].appliances[0].simulatedVmFailure = true
        else delete topology.vnets[0].appliances[0].simulatedVmFailure
        const expected = executePlatform(request)
        const { handle } = await call('start_simulation', { request })
        let state
        for (let attempt = 0; attempt < 100; attempt++) {
          state = await call('get_job', { handle })
          if (state.status === 'finished') break
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        expect(state).toMatchObject({ status: 'finished', resultStatus: 'complete', revision: expected.revision })
        for (const section of ['document', 'simulation', 'bgpNeighbors', 'assessments'] as const) {
          expect(await retrieve(handle, section)).toEqual(JSON.parse(JSON.stringify(expected[section])))
        }
        if (failed) {
          expect(expected.revision).not.toBe(baseline.revision)
          if (kind === 'ha') {
            expect(expected.assessments[0].outcome).toBe('violated')
            expect(JSON.stringify(expected.assessments)).toContain('dropped-vm-failed')
            const query = await call('query_evidence', { handle, query: { kind: 'assessment', assessmentId: 'original-ha' }, limit: 16000 })
            expect(query).toMatchObject({ available: true, scopeComplete: true, revision: expected.revision })
          } else {
            expect(expected.simulation).toHaveProperty('nvaBgpPeers.west-source.0.state', 'vm-failed')
            expect(expected.simulation).toHaveProperty('routeServerInbound.west-ars.nva:west-source', [])
          }
        } else {
          expect(topology).toEqual(original)
          expect(expected).toEqual(baseline)
        }
        expect(topology.inventory).toEqual(original.inventory)
        await call('release_job', { handle })
      }
    }
  } finally { await client.close() }
}, 20_000)

it('exposes every server tool in repository registration and serves bounded topic schemas over stdio', async () => {
  const client = new Client({ name: 'schema-discovery-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  try {
    const inventory = await client.listTools()
    const registration = JSON.parse(readFileSync(resolve('.github', 'mcp.json'), 'utf8'))
    expect(registration.mcpServers['azure-network-simulator'].tools.toSorted())
      .toEqual(inventory.tools.map(tool => tool.name).toSorted())
    expect(inventory.tools.find(tool => tool.name === 'get_schema')?.inputSchema.required).toEqual(['mode'])
    for (const mode of ['full'] as const) {
      for (const topic of schemaTopics) {
        const response = await client.callTool({ name: 'get_schema', arguments: { mode, topic } })
        expect(response.isError).not.toBe(true)
        expect(response.structuredContent).toEqual(discoverSchema(mode, topic))
      }
      const example = await client.callTool({ name: 'get_schema', arguments: { mode } })
      expect(example.isError).not.toBe(true)
      expect(example.structuredContent).toHaveProperty('example.version', 2)
      expect(example.structuredContent).not.toHaveProperty('topic')
    }
    for (const mode of ['vwan', 'hub-spoke']) {
      expect((await client.callTool({ name: 'get_schema', arguments: { mode } })).isError).toBe(true)
      expect((await client.callTool({ name: 'start_simulation', arguments: {
        request: { contractVersion: 1, operation: 'simulate', document: { mode, topology: azHubFirewallTopology() } },
      } })).isError).toBe(true)
    }
    const invalid = await client.callTool({ name: 'get_schema', arguments: { mode: 'full', topic: 'invented' } })
    expect(invalid.isError).toBe(true)
  } finally { await client.close() }
}, 15_000)

it('retains ER controls, filtered route evidence and the unknown-upgrade caveat through real MCP workers', async () => {
  const client = new Client({ name: 'er-route-learning-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  try {
    expect((await call('get_capabilities')).erRouteLearning).toMatchObject({
      standaloneGateway: ['allowRemoteVnetTraffic', 'allowVirtualWanTraffic'], modes: ['full'],
    })
    expect((await call('get_schema', { mode: 'full' })).optionalErRouteLearning).toMatchObject({
      standaloneGateway: { allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false },
      vwanHub: { allowNonVirtualWanTraffic: false },
    })
    const topology = erRouteLearningTopology()
    Object.assign(topology.vnets[0].gateways[0], { allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false })
    for (const operation of ['validate', 'evaluate', 'evaluate'] as const) {
      const request = { contractVersion: 2 as const, operation, document: { mode: 'full' as const, topology },
        ...(operation === 'evaluate' ? { requirements: [
          { id: 'wan-filter', kind: 'route' as const, table: 'a-subnet', prefix: '10.3.0.0/16', expectation: 'absent' as const },
          { id: 'remote-filter', kind: 'route' as const, table: 'a-subnet', prefix: '10.2.0.0/16', expectation: 'absent' as const },
          { id: 'customer', kind: 'route' as const, table: 'a-subnet', prefix: '10.90.0.0/16', expectation: 'present' as const },
        ] } : {}) }
      const expected = executePlatform(request)
      if (operation === 'evaluate') expect(expected.assessments[0].outcome)
        .toBe(topology.vwanHubs[0].erVnetRouteTagging === 'legacy' ? 'satisfied' : 'not assessed')
      const { handle } = await call('start_simulation', { request })
      let state
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle })
        if (state.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(state?.status).toBe('finished')
      for (const section of ['document', 'assessments'] as const) {
        const chunks: string[] = []
        let complete = false
        for (let offset = 0; offset < 1_000_000;) {
          const chunk = await call('get_evidence', { handle, section, offset, limit: 4000 })
          if (typeof chunk.jsonText !== 'string' || !chunk.jsonText.length) throw new Error('Missing ExpressRoute evidence chunk.')
          chunks.push(chunk.jsonText)
          if (chunk.complete) { complete = true; break }
          offset += chunk.jsonText.length
        }
        expect(complete).toBe(true)
        expect(JSON.parse(chunks.join(''))).toEqual(expected[section])
      }
      if (operation === 'evaluate') topology.vwanHubs[0].erVnetRouteTagging = 'unknown'
    }
  } finally { await client.close() }
}, 20000)

const serverPath = resolve(process.env.MCP_PACKAGE_DIR ?? 'platform-dist', 'mcp.cjs')

it('validates and evaluates the multi-hub gallery experiment through MCP workers', async () => {
  const client = new Client({ name: 'multi-hub-gallery-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  const evidence = async (handle: unknown, section: string) => {
    let text = ''
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section, offset, limit: 4000 })
      if (chunk.available === false) return null
      if (typeof chunk.jsonText !== 'string' || typeof chunk.nextOffset !== 'number') throw new Error('Invalid evidence chunk')
      text += chunk.jsonText
      if (chunk.complete) return JSON.parse(text)
      offset = chunk.nextOffset
    }
    throw new Error('Evidence exceeds retrieval limit')
  }
  const run = async (request: PlatformRequest) => {
    const { handle } = await call('start_simulation', { request })
    try {
      await expect.poll(async () => (await call('get_job', { handle })).status, { timeout: 10000 }).toBe('finished')
      const job = await call('get_job', { handle })
      expect(job.resultStatus).toBe('complete')
      const assessments = await evidence(handle, 'assessments')
      const limitations = await evidence(handle, 'limitations')
      const routingLimitations = await evidence(handle, 'routingLimitations')
      expect(limitations).toEqual([])
      expect(routingLimitations === null || Array.isArray(routingLimitations)).toBe(true)
      if (request.operation === 'evaluate') expect(routingLimitations).toEqual([])
      return assessments
    } finally {
      await call('release_job', { handle })
    }
  }
  try {
    expect(await call('get_capabilities')).toMatchObject({ modes: ['full'] })
    expect(await call('get_schema', { mode: 'full' })).toHaveProperty('example.version', 2)
    const topology = JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'multi-hub-vwan-baseline.json'), 'utf8'))
    const document = { mode: 'full' as const, topology }
    await run({ contractVersion: 2, operation: 'validate', document })
    const west = { kind: 'subnet' as const, vnetId: 'west-app', subnetId: 'west-work' }
    const north = { kind: 'subnet' as const, vnetId: 'north-app', subnetId: 'north-work' }
    const control = { kind: 'subnet' as const, vnetId: 'west-control', subnetId: 'control-work' }
    for (const enabled of [true, false, true]) {
      topology.vnets.find((vnet: { id: string }) => vnet.id === 'north-app').vwanHubAttachment.enabled = enabled
      const assessments = await run({ contractVersion: 2, operation: 'evaluate', document, requirements: [
        { id: 'remote-pair', kind: 'flow', source: west, target: north, sourceAddress: '10.40.1.4',
          destinationAddress: '10.42.1.4', expectation: enabled ? 'allow' : 'deny' },
        { id: 'same-hub-control', kind: 'flow', source: west, target: control, sourceAddress: '10.40.1.4',
          destinationAddress: '10.41.1.4', expectation: 'allow' },
        { id: 'west-hub-remote-prefix', kind: 'route', table: 'hub-west', hubTableId: 'defaultRouteTable',
          prefix: '10.42.0.0/16', expectation: enabled ? 'present' : 'absent' },
      ] })
      expect(assessments).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'remote-pair', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'same-hub-control', outcome: 'satisfied' }),
        expect.objectContaining({ id: 'west-hub-remote-prefix', outcome: 'satisfied' }),
      ]))
    }
  } finally { await client.close() }
}, 30000)

it('queries exact assessment and owned route evidence through stdio with bounded, revision-bound pages', async () => {
  const client = new Client({ name: 'targeted-evidence-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  const read = async (handle: unknown, query: Record<string, unknown>) => {
    let text = ''
    for (let offset = 0; offset < 100_000;) {
      const chunk = await call('query_evidence', { handle, query, offset, limit: 97 })
      if (typeof chunk.jsonText !== 'string' || typeof chunk.nextOffset !== 'number') throw new Error('Invalid query chunk.')
      expect(chunk).toMatchObject({ query, offset })
      expect(chunk.jsonText.length).toBeLessThanOrEqual(97)
      expect(chunk.nextOffset).toBe(offset + chunk.jsonText.length)
      text += chunk.jsonText
      if (chunk.complete) return { ...chunk, data: JSON.parse(text) }
      expect(chunk.nextOffset).toBeGreaterThan(offset)
      offset = chunk.nextOffset
    }
    throw new Error('Targeted evidence exceeded the test bound.')
  }
  try {
    for (const mode of ['full'] as const) {
      const request = { contractVersion: 1, operation: 'evaluate', document: {
        mode, topology: erRouteLearningTopology(),
      }, requirements: [
        { id: 'wanted', kind: 'route', table: 'a-subnet', prefix: '10.10.0.0/16', expectation: 'absent' },
        { id: 'other', kind: 'route', table: 'missing', prefix: '10.99.0.0/16', expectation: 'absent' },
      ] }
      const expected = JSON.parse(JSON.stringify(executePlatform(request)))
      const { handle } = await call('start_simulation', { request })
      await expect.poll(async () => (await call('get_job', { handle })).status, { timeout: 5000 }).toBe('finished')
      const assessmentQuery = { kind: 'assessment', assessmentId: 'wanted' }
      const selected = await read(handle, assessmentQuery)
      expect(selected).toMatchObject({
        available: true, scopeComplete: true, revision: expected.revision,
        engineVersion: expected.engineVersion, resultStatus: expected.status,
        data: { assessment: expected.assessments[0] },
      })
      expect(selected.data).not.toHaveProperty('assessments')
      const full = await call('get_evidence', { handle, section: 'assessments', limit: 16000 })
      expect(full.complete).toBe(true)
      expect(JSON.parse(String(full.jsonText))).toEqual(expected.assessments)
      const table = { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' }
      const routes = await read(handle, { kind: 'routes', table })
      expect(routes).toMatchObject({ available: true, scopeComplete: true, revision: expected.revision })
      {
        expect(routes.data.table).toEqual(expected.simulation.subnetTables['a-subnet'])
        const hub = await read(handle, { kind: 'routes', table: { kind: 'hub', hubId: 'hub', tableId: 'defaultRouteTable' } })
        expect(hub.data.routes).toEqual(expected.simulation.vwanHubTables.hub.defaultRouteTable)
      }
      const empty = await read(handle, { kind: 'routes', table, prefix: '203.0.113.0/24' })
      expect(empty).toMatchObject({ available: true, scopeComplete: true })
      expect(empty.data.table.routes).toEqual([])
      expect(await read(handle, { kind: 'assessment', assessmentId: 'unknown' })).toMatchObject({ available: false, scopeComplete: false })
      for (const query of [
        { ...assessmentQuery, prefix: '10.0.0.0/8' }, { kind: 'routes', table, prefix: '10.0.0.1/8' },
        { kind: 'routes', table, jsonPath: '$.routes' },
      ]) expect((await client.callTool({ name: 'query_evidence', arguments: { handle, query } })).isError).toBe(true)
      await expect(call('query_evidence', { handle, query: { kind: 'routes', table: { kind: 'hub', hubId: 'missing', tableId: 'defaultRouteTable' } } })).rejects.toThrow('owned hub table')
      await call('release_job', { handle })
      await expect(call('query_evidence', { handle, query: assessmentQuery })).rejects.toThrow('Unknown or expired')
    }
    await expect(call('query_evidence', {
      handle: '11111111-1111-4111-8111-111111111111', query: { kind: 'assessment', assessmentId: 'wanted' },
    })).rejects.toThrow('Unknown or expired')
  } finally { await client.close() }
}, 30000)

it('reclaims finished, cancelled and running job slots through stdio without losing other jobs', async () => {
  const client = new Client({ name: 'job-release-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  const request = { contractVersion: 1, operation: 'validate', document: { mode: 'full', topology: azHubFirewallTopology() } }
  const start = async () => {
    const { handle } = await call('start_simulation', { request })
    if (typeof handle !== 'string') throw new Error('Missing simulation handle.')
    return handle
  }
  try {
    const retained = await start()
    await call('cancel_job', { handle: retained })
    for (let index = 0; index < 10; index++) {
      const handle = await start()
      await expect.poll(async () => (await call('get_job', { handle })).status).toBe('finished')
      expect(await call('release_job', { handle })).toEqual({ handle, released: true })
      await expect(call('get_job', { handle })).rejects.toThrow('Unknown or expired result handle.')
    }
    const running = await start()
    await call('release_job', { handle: running })
    const replacement = await start()
    await call('cancel_job', { handle: replacement })
    expect(await call('get_job', { handle: replacement })).toMatchObject({ resultStatus: 'not assessed', errors: [{ code: 'CANCELLED' }] })
    await call('release_job', { handle: replacement })
    await expect(call('get_evidence', { handle: replacement, section: 'assessments' })).rejects.toThrow('Unknown or expired result handle.')
    await expect(call('cancel_job', { handle: replacement })).rejects.toThrow('Unknown or expired result handle.')
    await expect(call('release_job', { handle: replacement })).rejects.toThrow('Unknown or expired result handle.')
    expect(await call('get_job', { handle: retained })).toMatchObject({ resultStatus: 'not assessed', errors: [{ code: 'CANCELLED' }] })
    await call('release_job', { handle: retained })
    await expect(call('release_job', { handle: '11111111-1111-4111-8111-111111111111' })).rejects.toThrow('Unknown or expired result handle.')
  } finally { await client.close() }
}, 20000)

it('retrieves full limitation envelopes beyond the summary and identifies absent optional sections', async () => {
  const client = new Client({ name: 'limitation-evidence-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  try {
    const topology = vpnGatewayModeTopology()
    const template = topology.vnets[0]
    topology.sites = []
    topology.vpnConnections = []
    topology.vnets = Array.from({ length: 24 }, (_, index) => ({
      ...template, id: `vnet-${index}`, name: `VNet ${index}`, prefixes: [`10.${index}.0.0/16`],
      subnets: template.subnets.map((subnet) => ({ ...subnet, id: `${subnet.id}-${index}`, prefix: subnet.prefix.replace('10.0.', `10.${index}.`) })),
      gateways: template.gateways.map((gateway) => ({ ...gateway, id: `${gateway.id}-${index}`, name: `VPN ${index}` })),
      routeServer: { ...template.routeServer!, id: `ars-${index}`, subnetId: `ars-subnet-${index}` },
    }))
    const request = { contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology } }
    const expected = executePlatform(request)
    expect(expected.status).not.toBe('invalid')
    expect(expected.limitations.length).toBeGreaterThan(20)
    expect(expected.routingLimitations!.length).toBeGreaterThan(20)
    const { handle } = await call('start_simulation', { request })
    await expect.poll(async () => (await call('get_job', { handle })).status).toBe('finished')
    const summary = await call('get_job', { handle })
    expect(summary.limitations).toEqual(expected.limitations.slice(0, 20))
    expect(summary.sections).toEqual(expect.arrayContaining(['limitations', 'routingLimitations']))
    expect(summary.sections).not.toContain('packet')
    for (const section of ['limitations', 'routingLimitations'] as const) {
      let text = ''
      let complete = false
      for (let offset = 0; offset < 1_000_000;) {
        const chunk = await call('get_evidence', { handle, section, offset, limit: 137 })
        expect(chunk).toMatchObject({ section, available: true, offset })
        if (typeof chunk.jsonText !== 'string' || typeof chunk.nextOffset !== 'number') throw new Error('Invalid evidence chunk.')
        expect(chunk.jsonText.length).toBeGreaterThan(0)
        expect(chunk.jsonText.length).toBeLessThanOrEqual(137)
        expect(chunk.nextOffset).toBe(offset + chunk.jsonText.length)
        text += chunk.jsonText
        if (chunk.complete) { complete = true; break }
        offset = chunk.nextOffset
      }
      expect(complete).toBe(true)
      expect(JSON.parse(text)).toEqual(expected[section])
    }
    expect(await call('get_evidence', { handle, section: 'packet' })).toMatchObject({ available: false, complete: true, jsonText: 'null' })
    await call('release_job', { handle })
    const validated = await call('start_simulation', { request: { ...request, operation: 'validate' } })
    await expect.poll(async () => (await call('get_job', { handle: validated.handle })).status).toBe('finished')
    expect(await call('get_evidence', { handle: validated.handle, section: 'limitations' })).toMatchObject({ available: true, jsonText: '[]' })
    expect(await call('get_evidence', { handle: validated.handle, section: 'routingLimitations' })).toMatchObject({ available: false, jsonText: 'null' })
    await call('release_job', { handle: validated.handle })
  } finally { await client.close() }
}, 20000)

it('validates, evaluates and round-trips original connected groups through real MCP worker evidence', async () => {
  const client = new Client({ name: 'connected-group-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  try {
    const schema = await call('get_schema', { mode: 'full' })
    expect(schema.optionalConnectedGroups).toMatchObject({
      connectedGroups: [{ scope: 'regional' }], boundary: { modes: ['full'] },
    })
    const example = schema.optionalConnectedGroups
    if (!example || typeof example !== 'object' || !('example' in example)) throw new Error('Missing native connected-group example.')
    const sample = executePlatform({ contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology: example.example }, requirements: [
      { id: 'regional', kind: 'route', table: 'apps-workload', prefix: '10.81.0.0/16', expectation: 'present' },
      { id: 'global', kind: 'route', table: 'services-workload', prefix: '10.82.0.0/16', expectation: 'present' },
      { id: 'no-bridging', kind: 'route', table: 'apps-workload', prefix: '10.82.0.0/16', expectation: 'absent' },
    ] })
    expect(sample.assessments.map((assessment) => assessment.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied'])
    const topology = connectedGroupTopology()
    for (const operation of ['validate', 'evaluate'] as const) {
      const request = { contractVersion: 2 as const, operation, document: { mode: 'full' as const, topology },
        ...(operation === 'evaluate' ? { requirements: [
          { id: 'direct', kind: 'flow' as const, source: { kind: 'subnet' as const, vnetId: 'a', subnetId: 'a-subnet' },
            target: { kind: 'subnet' as const, vnetId: 'b', subnetId: 'b-subnet' },
            sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow' as const },
        ] } : {}) }
      const { handle } = await call('start_simulation', { request })
      let state
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle })
        if (state.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(state?.status).toBe('finished')
      expect(state?.resultStatus).toBe('complete')
      const expected = executePlatform(request)
      for (const section of ['document', 'assessments'] as const) {
        const chunks: string[] = []
        let complete = false
        for (let offset = 0; offset < 1_000_000;) {
          const chunk = await call('get_evidence', { handle, section, offset, limit: 4000 })
          if (typeof chunk.jsonText !== 'string' || !chunk.jsonText.length) throw new Error('Missing connected-group evidence chunk.')
          chunks.push(chunk.jsonText)
          if (chunk.complete) { complete = true; break }
          offset += chunk.jsonText.length
        }
        expect(complete).toBe(true)
        expect(JSON.parse(chunks.join(''))).toEqual(expected[section])
      }
    }
  } finally { await client.close() }
}, 20000)

it('retains explicit Private Link connection identity and complete translated evidence through stdio', async () => {
  const client = new Client({ name: 'private-link-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    const data = response.structuredContent
    if (response.isError || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(JSON.stringify(response.content))
    return data as Record<string, unknown>
  }
  try {
    const schema = await call('get_schema', { mode: 'full' })
    expect(schema.packetDestinationShapes).toContainEqual({ kind: 'private-endpoint', privateEndpointId: 'original consumer Private Endpoint ID' })
    const topology = privateLinkTopology()
    const request = { contractVersion: 1 as const, operation: 'simulate' as const, document: { mode: 'full' as const, topology },
      packet: privateLinkRequest('b') }
    const { handle } = await call('start_simulation', { request })
    let status: unknown
    for (let attempt = 0; attempt < 100; attempt++) {
      status = (await call('get_job', { handle })).status
      if (status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(status).toBe('finished')
    const chunks: string[] = []
    let complete = false
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section: 'packet', offset, limit: 4000 })
      if (typeof chunk.jsonText !== 'string' || !chunk.jsonText.length) throw new Error('Missing Private Link evidence chunk.')
      chunks.push(chunk.jsonText)
      if (chunk.complete) { complete = true; break }
      offset += chunk.jsonText.length
    }
    expect(complete).toBe(true)
    const packet: unknown = JSON.parse(chunks.join(''))
    expect(packet).toEqual(executePlatform(request).packet)
    expect(packet).toMatchObject({ ingress: 'configured', reply: { session: 'conditional-response' },
      forward: { steps: expect.arrayContaining([expect.objectContaining({ entity: { kind: 'private-endpoint', id: 'b-pe' }, routeId: 'b-connection' })]) } })
  } finally { await client.close() }
}, 20000)

it('exposes private VPN ER dependencies and directional protection through the actual stdio worker', async () => {
  const client = new Client({ name: 'vpn-over-er-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  const read = async (handle: string, section: string) => {
    const chunks: string[] = []
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section, offset, limit: 4000 })
      chunks.push(chunk.jsonText)
      if (chunk.complete) return JSON.parse(chunks.join(''))
      expect(chunk.jsonText.length).toBeGreaterThan(0)
      offset += chunk.jsonText.length
    }
    throw new Error('Private VPN evidence exceeded the test retrieval bound.')
  }
  try {
    expect((await call('get_schema', { mode: 'full' })).optionalVpnOverEr.connection.underlay.kind).toBe('express-route')
    const topology = vpnErTopology()
    const request = { contractVersion: 1 as const, operation: 'evaluate' as const, document: { mode: 'full' as const, topology },
      requirements: [{ id: 'private-workload', kind: 'flow' as const, source: { kind: 'subnet' as const, vnetId: 'hub', subnetId: 'app' },
        target: { kind: 'site' as const, siteId: 'site' }, sourceAddress: '10.0.1.4', destinationAddress: '192.168.10.4', expectation: 'allow' as const }] }
    const { handle } = await call('start_simulation', { request })
    let state
    for (let attempt = 0; attempt < 100; attempt++) {
      state = await call('get_job', { handle })
      if (state.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(state?.status).toBe('finished')
    expect(state?.resultStatus).toBe('complete')
    const expected = executePlatform(request)
    expect(await read(handle, 'simulation')).toEqual(expected.simulation)
    const assessments = await read(handle, 'assessments')
    expect(assessments).toEqual(expected.assessments)
    expect(assessments[0].outcome).toBe('satisfied')
    expect(assessments[0].evidence.forward.vpnProtection[0].protection).toBe('intended-ipsec')
    expect(assessments[0].evidence.reverse.vpnProtection[0].underlay.onPremEndpoint).toBe('172.16.0.4')
    for (const failEr of [false, true]) {
      const topology = vpnInstanceTopology()
      topology.erLinks[0].enabled = !failEr
      const bindingRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
        vpnTransition: { previousTopology: vpnMigrationSnapshots()[2].topology, event: { id: failEr ? 'fail-er' : 'enable-bgp', description: 'Synthetic authored snapshot change; no live SA event' } },
        requirements: [
          ...['private-west', 'private-east'].map((tunnelId) => ({ id: tunnelId, kind: 'vpn-tunnel', connectionId: 'private', tunnelId,
            expectation: failEr ? 'ineligible' : 'eligible', underlayState: failEr ? 'unavailable' : 'available' })),
          { id: 'public-backup', kind: 'vpn-tunnel', connectionId: 'backup', tunnelId: 'internet-west', expectation: 'eligible',
            binding: { azureAddress: '169.254.21.2', cpeAddress: '169.254.21.1', gatewayInstanceId: 'instance-west' } },
        ] }
      const job = await call('start_simulation', { request: bindingRequest })
      let state
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle: job.handle })
        if (state.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(state?.status).toBe('finished')
      expect(state?.resultStatus).toBe('complete')
      expect(state?.assessments.map((assessment: { outcome: string }) => assessment.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied'])
      const expected = executePlatform(bindingRequest)
      expect(await read(job.handle, 'simulation')).toEqual(expected.simulation)
      expect(await read(job.handle, 'bgpNeighbors')).toEqual(expected.bgpNeighbors)
      expect(await read(job.handle, 'vpnTransition')).toEqual(expected.vpnTransition)
    }
  } finally { await client.close() }
}, 20000)

it('qualifies subnet-peering route visibility separately from forwarding through the actual stdio engine', async () => {
  const client = new Client({ name: 'subnet-peering-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  try {
    expect((await call('get_schema', { mode: 'full' })).subnetPeering.modes).toEqual(['full'])
    const topology = JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'subnet-peering.json'), 'utf8'))
    const request = { contractVersion: 1 as const, operation: 'evaluate' as const, document: { mode: 'full' as const, topology }, requirements: [
      { id: 'preview-visibility', kind: 'route' as const, table: 'a2', prefix: '10.81.1.0/24', expectation: 'present' as const },
      { id: 'no-whole-vnet-route', kind: 'route' as const, table: 'a1', prefix: '10.81.0.0/16', expectation: 'absent' as const },
      { id: 'selected-forwarding', kind: 'flow' as const, source: { kind: 'subnet' as const, vnetId: 'vnet-a', subnetId: 'a1' },
        target: { kind: 'subnet' as const, vnetId: 'vnet-b', subnetId: 'b1' }, sourceAddress: '10.80.1.4', destinationAddress: '10.81.1.4', expectation: 'allow' as const },
      { id: 'unselected-forwarding', kind: 'flow' as const, source: { kind: 'subnet' as const, vnetId: 'vnet-a', subnetId: 'a2' },
        target: { kind: 'subnet' as const, vnetId: 'vnet-b', subnetId: 'b1' }, sourceAddress: '10.80.2.4', destinationAddress: '10.81.1.4', expectation: 'deny' as const },
    ] }
    const { handle } = await call('start_simulation', { request })
    let state
    for (let attempt = 0; attempt < 100; attempt++) {
      state = await call('get_job', { handle })
      if (state.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(state?.status).toBe('finished')
    const result: Record<string, any> = {}
    for (const section of ['simulation', 'assessments', 'document']) {
      const chunks: string[] = []
      for (let offset = 0; offset < 1_000_000;) {
        const chunk = await call('get_evidence', { handle, section, offset, limit: 4000 })
        chunks.push(chunk.jsonText)
        if (chunk.complete) break
        expect(chunk.jsonText.length).toBeGreaterThan(0)
        offset += chunk.jsonText.length
      }
      result[section] = JSON.parse(chunks.join(''))
    }
    const expected = executePlatform(request)
    expect(result).toEqual({ simulation: expected.simulation, assessments: expected.assessments, document: expected.document })
    expect(result.assessments.map((assessment: any) => assessment.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied', 'satisfied'])
  } finally { await client.close() }
}, 20000)

it('exposes original per-NVA received-route evidence through the freshly built stdio engine without implying subnet injection', async () => {
  const client = new Client({ name: 'nva-bgp-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  const run = async (request: unknown, expectedStatus = 'complete') => {
    const { handle } = await call('start_simulation', { request })
    let state
    for (let attempt = 0; attempt < 100; attempt++) {
      state = await call('get_job', { handle })
      if (state.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(state?.status).toBe('finished')
    expect(state?.resultStatus).toBe(expectedStatus)
    return handle
  }
  try {
    const capabilities = await call('get_capabilities')
    expect(capabilities.nvaBgp.evidence).toBe('simulation.nvaBgpPeers[originalApplianceId][]')
    expect((await call('get_schema', { mode: 'full' })).nvaBgp).toEqual(capabilities.nvaBgp)
    const topology = nvaBgpTopology()
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/12', '203.0.113.0/24']
    const base = { contractVersion: 1 as const, document: { mode: 'full' as const, topology } }
    await run({ ...base, operation: 'validate' })
    const request = { ...base, operation: 'evaluate' as const, requirements: [
      { id: 'bgp-reception-does-not-inject-host-subnet', kind: 'route' as const, table: 'reader-subnet', prefix: '198.18.0.0/24', expectation: 'absent' as const },
    ] }
    const handle = await run(request, 'not assessed')
    const neighborChunks: string[] = []
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section: 'bgpNeighbors', offset, limit: 16000 })
      neighborChunks.push(chunk.jsonText)
      if (chunk.complete) break
      expect(chunk.jsonText.length).toBeGreaterThan(0)
      offset += chunk.jsonText.length
    }
    const neighbors = JSON.parse(neighborChunks.join(''))
    expect(neighbors).toEqual(executePlatform(request).bgpNeighbors)
    expect(neighbors.neighbors.filter((neighbor: any) => neighbor.localResourceKey === JSON.stringify(['appliance', 'reader']))).toHaveLength(4)
    const chunks: string[] = []
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle, section: 'simulation', offset, limit: 2000 })
      chunks.push(chunk.jsonText)
      if (chunk.complete) break
      expect(chunk.jsonText.length).toBeGreaterThan(0)
      offset += chunk.jsonText.length
    }
    const simulation = JSON.parse(chunks.join(''))
    expect(simulation).toEqual(executePlatform(request).simulation)
    expect(simulation.nvaBgpPeers.reader).toHaveLength(2)
    expect(simulation.nvaBgpPeers.reader[0].gatewaySummaryAssessment).toMatchObject({
      status: 'not-assessed', configuredPrefixes: ['10.0.0.0/12', '203.0.113.0/24'], gatewayIds: [], branchToBranch: true,
    })
    expect(simulation.nvaBgpPeers.reader[1].gatewaySummaryAssessment).toBeUndefined()
    expect(simulation.nvaBgpPeers.reader.flatMap((peer: any) => peer.routes.filter((route: any) => route.prefix === '198.18.0.0/24'))).toHaveLength(2)
    expect(simulation.nvaBgpPeers.reader[0].routes.find((route: any) => route.prefix === '198.18.0.0/24')).toMatchObject({
      asPath: [65515, 65020], nextHopId: 'west-ars', wireAttributes: { nextHop: 'not-assessed' },
      sourceRoute: { nextHopId: 'west-source', nextHopIp: '10.10.1.4', asPath: [65020] },
    })
    const assessments = await call('get_evidence', { handle, section: 'assessments', limit: 16000 })
    expect(assessments.complete).toBe(true)
    expect(JSON.parse(assessments.jsonText)[0]).toMatchObject({ outcome: 'not assessed', coverage: { complete: false } })
    expect(simulation.subnetTables['reader-subnet'].routes.filter((route: any) => route.prefix === '198.18.0.0/24' && route.active)).toHaveLength(0)
    topology.vnets[0].routeServer!.branchToBranchTraffic = false
    const offRequest = { ...base, operation: 'simulate' }
    const offHandle = await run(offRequest)
    const offChunks: string[] = []
    for (let offset = 0; offset < 1_000_000;) {
      const chunk = await call('get_evidence', { handle: offHandle, section: 'bgpNeighbors', offset, limit: 16000 })
      offChunks.push(chunk.jsonText)
      if (chunk.complete) break
      expect(chunk.jsonText.length).toBeGreaterThan(0)
      offset += chunk.jsonText.length
    }
    const directOff = executePlatform(offRequest).bgpNeighbors!
    expect(JSON.parse(offChunks.join(''))).toEqual(directOff)
    const readerNeighbors = directOff.neighbors.filter((neighbor) => neighbor.localResourceKey === JSON.stringify(['appliance', 'reader']))
    expect(readerNeighbors).toHaveLength(4)
    expect(readerNeighbors.every((neighbor) => neighbor.availability === 'available')).toBe(true)
    expect(readerNeighbors.filter((neighbor) => neighbor.remoteResourceKey === JSON.stringify(['route-server', 'west-ars']))
      .map((neighbor) => neighbor.received!.routes.length)).toEqual([1, 1])
    expect(readerNeighbors.filter((neighbor) => neighbor.remoteResourceKey === JSON.stringify(['route-server', 'east-ars']))
      .map((neighbor) => neighbor.received!.routes.length)).toEqual([3, 3])
  } finally { await client.close() }
}, 20000)

it('qualifies owned HA-port forwarding and fail-closed alternatives through the actual stdio engine', async () => {
  const client = new Client({ name: 'ha-ports-contract-test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }))
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  try {
    expect((await call('get_capabilities')).haPorts.modes).toEqual(['full'])
    expect((await call('get_schema', { mode: 'full' })).inventoryShapes.haPortsRule.haPortsForwarding).toBe('preserve-tuple')
    for (const variant of ['healthy', 'unknown', 'unhealthy', 'wrong-return'] as const) {
      const topology = haPortsTopology()
      if (variant === 'unknown' || variant === 'unhealthy') topology.inventory!.loadBalancers![0].probes[0].health[0].status = variant
      if (variant === 'wrong-return') topology.udrTables[1].routes[0].nextHopIp = '10.80.2.4'
      const request = { contractVersion: 2 as const, operation: 'evaluate' as const, document: { mode: 'full' as const, topology },
        requirements: [{ id: 'original-ha-packet', kind: 'packet' as const, packet: haPacket,
          sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'configured' as const,
          requiredBackend: { ...haBackend('primary'), address: '10.80.1.4' } }, ...haRoutingRequirements('primary')] }
      const job = await call('start_simulation', { request })
      let state
      for (let attempt = 0; attempt < 100; attempt++) {
        state = await call('get_job', { handle: job.handle })
        if (state.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(state?.status).toBe('finished')
      expect(state?.resultStatus).toBe(variant === 'unknown' ? 'not assessed' : 'complete')
      const chunks: string[] = []
      for (let offset = 0; offset < 1_000_000;) {
        const chunk = await call('get_evidence', { handle: job.handle, section: 'assessments', offset, limit: 16000 })
        chunks.push(chunk.jsonText)
        if (chunk.complete) break
        expect(chunk.jsonText.length).toBeGreaterThan(0)
        offset += chunk.jsonText.length
      }
      const evidence = JSON.parse(chunks.join(''))
      expect(evidence).toEqual(executePlatform(request).assessments)
      expect(evidence[0].outcome).toBe(variant === 'healthy' ? 'satisfied' : variant === 'unknown' ? 'not assessed' : 'violated')
      expect(evidence.at(-1).outcome).toBe('satisfied')
    }
  } finally { await client.close() }
}, 20000)

it('serves actual stdio discovery, validation, grading, bounded evidence and cancellation without privileged tools', async () => {
  const client = new Client({ name: 'platform-contract-test', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', (chunk) => { stderr += chunk })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  try {
    const list = await client.listTools()
    expect(list.tools.map((tool) => tool.name).sort()).toEqual(['cancel_job', 'cancel_render', 'get_artifact', 'get_capabilities', 'get_evidence', 'get_job', 'get_render_job', 'get_schema', 'query_evidence', 'release_job', 'release_render', 'start_render', 'start_simulation'])
    expect((await call('get_capabilities')).modes).toEqual(['full'])
    const topology = {
      version: 2, kind: 'azure-network-topology', name: 'MCP owned VNets',
      vwanHubs: [{ id: 'a', name: 'A', region: 'swedencentral', preference: 'ExpressRoute', routingIntent: { private: false, internet: false } }],
      vnets: ['s', 't'].map((id, index) => ({ id, name: id, role: 'spoke', region: 'swedencentral', prefixes: [`10.${index + 1}.0.0/16`],
        subnets: [{ id: `subnet-${id}`, name: 'App', prefix: `10.${index + 1}.0.0/24` }], gateways: [], appliances: [],
        vwanHubAttachment: { hubId: 'a', enabled: true } })),
      sites: [], vpnConnections: [], siteLinks: [], udrTables: [], vnetPeerings: [], erLocations: [], erLinks: [], erGlobalReachLinks: [],
    }
    const request = {
      contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [{ id: 'goal', kind: 'flow', source: { kind: 'subnet', vnetId: 's', subnetId: 'subnet-s' }, target: { kind: 'subnet', vnetId: 't', subnetId: 'subnet-t' }, sourceAddress: '10.1.0.4', destinationAddress: '10.2.0.4', expectation: 'allow' }],
    }
    const schema = await call('get_schema', { mode: 'full' })
    expect(schema.example.kind).toBe('azure-network-topology')
    expect(schema.inventoryShapes.nics[0].owner.kind).toBe('vnet')
    expect(schema.optionalPacket.operation).toBe('simulate')
    expect(schema.requirementShapes.some((shape: Record<string, unknown>) => shape.applianceChain)).toBe(true)
    const chainTopology = structuredClone(scenarioTopologies['colocated-chain'])
    chainTopology.udrTables.find((table) => table.id === 'inspection-onward')!.routes[0].enabled = true
    const chainCheck = scenarioBundle.checks.find((check) => check.id === 'colocated-chain.repair-check')!
    if (chainCheck.kind !== 'requirements.satisfied') throw new Error('Expected chain check')
    const chainJob = await call('start_simulation', { request: { contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology: chainTopology }, requirements: chainCheck.params.requirements } })
    let chainResult
    for (let attempt = 0; attempt < 100; attempt++) {
      chainResult = await call('get_job', { handle: chainJob.handle })
      if (chainResult.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(chainResult?.resultStatus).toBe('complete')
    expect(chainResult?.assessments.map((entry: { outcome: string }) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied'])
    const haTopology = haRoutingTopology()
    haTopology.vpnConnections[0].enabled = false
    const haRequirements = haRoutingRequirements('primary')
    if (haRequirements[0].kind !== 'flow') throw new Error('Expected branch flow')
    delete haRequirements[0].applianceChain
    const haJob = await call('start_simulation', { request: { contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology: haTopology }, requirements: haRequirements } })
    let haResult
    for (let attempt = 0; attempt < 100; attempt++) {
      haResult = await call('get_job', { handle: haJob.handle })
      if (haResult.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(haResult?.resultStatus).toBe('complete')
    expect(haResult?.assessments.map((entry: { outcome: string }) => entry.outcome)).toEqual(['violated', 'satisfied', 'satisfied'])
    const { handle } = await call('start_simulation', { request })
    let result
    for (let attempt = 0; attempt < 100; attempt++) {
      result = await call('get_job', { handle })
      if (result.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(result?.resultStatus).toBe('complete')
    expect(result?.assessments[0].outcome).toBe('satisfied')
    const chunk = await call('get_evidence', { handle, section: 'assessments', offset: 0, limit: 100 })
    expect(chunk.jsonText.length).toBeLessThanOrEqual(100)
    expect(chunk.complete).toBe(false)
    const packetRequest = {
      contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: {
        ...topology,
        inventory: {
          workloads: [{ id: 'mcp-vm', name: 'MCP workload', nicIds: ['mcp-nic'] }],
          nics: [{ id: 'mcp-nic', name: 'MCP NIC', owner: { kind: 'vnet', id: 's' },
            ipConfigurations: [{ id: 'primary', name: 'Primary', subnetId: 'subnet-s', privateIp: '10.1.0.4' }] }],
          publicIps: [],
        },
      } },
      packet: { source: { kind: 'workload', workloadId: 'mcp-vm', nicId: 'mcp-nic', ipConfigurationId: 'primary' },
        target: { kind: 'external', address: '20.50.60.70' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 },
    }
    const packetJob = await call('start_simulation', { request: packetRequest })
    let packetStatus
    for (let attempt = 0; attempt < 100; attempt++) {
      packetStatus = await call('get_job', { handle: packetJob.handle })
      if (packetStatus.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(packetStatus?.resultStatus).toBe('complete')
    expect(packetStatus?.sections).toContain('packet')
    const packetChunk = await call('get_evidence', { handle: packetJob.handle, section: 'packet', limit: 16000 })
    expect(packetChunk.complete).toBe(true)
    expect(JSON.parse(packetChunk.jsonText)).toEqual(executePlatform(packetRequest).packet)
    expect(JSON.parse(packetChunk.jsonText).reply.routing).toBe('not-assessed')
    const badPacket = await client.callTool({ name: 'start_simulation', arguments: {
      request: { ...packetRequest, packet: { ...packetRequest.packet, sourcePort: 0 } },
    } })
    expect(badPacket.isError).toBe(true)
    const vpnRequest = { contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: vpnNatFixture('vwan') },
      vpnPacket: { connectionId: 'vpn', direction: 'ingress', tuple: { sourceAddress: '10.0.0.4',
        destinationAddress: '192.168.2.5', sourcePort: 12345, destinationPort: 443, protocol: 'tcp' } } }
    const vpnJob = await call('start_simulation', { request: vpnRequest })
    let vpnStatus
    for (let attempt = 0; attempt < 100; attempt++) {
      vpnStatus = await call('get_job', { handle: vpnJob.handle })
      if (vpnStatus.status === 'finished') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(vpnStatus?.resultStatus).toBe('complete')
    expect(vpnStatus?.sections).toContain('vpnPacket')
    const vpnChunk = await call('get_evidence', { handle: vpnJob.handle, section: 'vpnPacket', limit: 16000 })
    expect(vpnChunk.complete).toBe(true)
    const vpnEvidence = JSON.parse(vpnChunk.jsonText)
    expect(vpnEvidence).toEqual(executePlatform(vpnRequest).vpnPacket)
    expect(vpnEvidence.forward.routing).toBe('reachable')
    expect(vpnEvidence.reply.routing).toBe('reachable')
    const second = await call('start_simulation', { request })
    await call('cancel_job', { handle: second.handle })
    expect((await call('get_job', { handle: second.handle })).resultStatus).toBe('not assessed')
    await expect(call('get_job', { handle: '11111111-1111-4111-8111-111111111111' })).rejects.toThrow()
    const invalid = await client.callTool({ name: 'start_simulation', arguments: { request: { ...request, operation: 'deploy' } } })
    expect(invalid.isError).toBe(true)
    expect(stderr).toBe('')
  } finally { await client.close() }
}, 20000)

it('exports real custom-routing bypass and inspected GIF artifacts through bounded MCP chunks', async () => {
  const client = new Client({ name: 'flow-export-test', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    if (response.isError) throw new Error(JSON.stringify(response.content))
    return response.structuredContent as Record<string, any>
  }
  const wait = async (name: string, handle: string) => {
    const deadline = Date.now() + 35000
    for (;;) {
      const state = await call(name, { handle })
      if (state.status !== 'running') return state
      if (Date.now() > deadline) throw new Error('Job did not finish.')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  try {
    const requirements = [
      { id: 'vnet-bypass', target: { kind: 'subnet', vnetId: 'trusted-b', subnetId: 'sub-trusted-b' }, destinationAddress: '10.20.0.4', inspect: false },
      { id: 'branch-bypass', target: { kind: 'site', siteId: 'branch-a' }, destinationAddress: '10.50.0.4', inspect: false },
      { id: 'inspected', target: { kind: 'subnet', vnetId: 'untrusted-a', subnetId: 'sub-untrusted-a' }, destinationAddress: '10.30.0.4', inspect: true },
    ].map(({ inspect, ...goal }) => ({
      ...goal, kind: 'flow', source: { kind: 'subnet', vnetId: 'trusted-a', subnetId: 'sub-trusted-a' }, sourceAddress: '10.10.0.4', expectation: 'allow',
      firewallPolicy: { hubId: 'hub-local', forward: inspect ? 'required' : 'bypassed', reverse: inspect ? 'required' : 'bypassed' },
    }))
    const { handle } = await call('start_simulation', { request: {
      contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: azHubFirewallTopology() }, requirements,
    } })
    const evaluation = await wait('get_job', handle)
    expect(evaluation.assessments.every((a: any) => a.outcome === 'satisfied')).toBe(true)
    for (const goal of requirements) {
      const rendered = await call('start_render', { handle, assessmentId: goal.id, options: { width: 640, durationMs: 1500 } })
      const job = await wait('get_render_job', rendered.handle)
      expect(job.status, JSON.stringify(job)).toBe('finished')
      expect(job.revision).toBe(evaluation.revision)
      expect(job.mimeType).toBe('image/gif')
      expect(job.lanes).toHaveLength(2)
      expect(job.lanes.every((lane: any) => lane.nodes.some((node: any) => node.kind === 'firewall') === (goal.id === 'inspected'))).toBe(true)
      const chunks: Buffer[] = []
      let offset = 0
      for (;;) {
        const chunk = await call('get_artifact', { handle: rendered.handle, offset, limit: 997 })
        expect(chunk.offset).toBe(offset)
        const decoded = Buffer.from(chunk.data, 'base64')
        expect(decoded.length).toBe(chunk.nextOffset - chunk.offset)
        chunks.push(decoded)
        offset = chunk.nextOffset
        if (chunk.complete) break
      }
      const bytes = Buffer.concat(chunks)
      expect(bytes.length).toBe(job.byteLength)
      expect(bytes.subarray(0, 6).toString()).toBe('GIF89a')
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(job.sha256)
      await expect(call('get_artifact', { handle: rendered.handle, offset: job.byteLength + 1 })).rejects.toThrow()
      await call('release_render', { handle: rendered.handle })
      await expect(call('get_render_job', { handle: rendered.handle })).rejects.toThrow()
    }
    await expect(call('start_render', { handle, assessmentId: 'missing' })).rejects.toThrow()
    const cancelled = await call('start_render', { handle, assessmentId: 'inspected' })
    await call('cancel_render', { handle: cancelled.handle })
    expect((await call('get_render_job', { handle: cancelled.handle })).status).toBe('cancelled')
    await expect(call('get_artifact', { handle: cancelled.handle })).rejects.toThrow()
    await call('release_render', { handle: cancelled.handle })
    const retained: string[] = []
    for (let index = 0; index < 4; index++) {
      const job = await call('start_render', { handle, assessmentId: 'vnet-bypass', options: { format: 'svg' } })
      expect((await wait('get_render_job', job.handle)).status).toBe('finished')
      retained.push(job.handle)
    }
    await expect(call('start_render', { handle, assessmentId: 'vnet-bypass' })).rejects.toThrow('capacity')
    await call('release_render', { handle: retained[0] })
    const replacement = await call('start_render', { handle, assessmentId: 'vnet-bypass', options: { format: 'svg' } })
    await call('release_job', { handle })
    await expect(call('get_job', { handle })).rejects.toThrow()
    expect((await wait('get_render_job', replacement.handle)).status).toBe('finished')
    expect((await call('get_artifact', { handle: replacement.handle })).data).toBeTruthy()
    expect((await call('get_artifact', { handle: retained[1] })).data).toBeTruthy()
  } finally { await client.close() }
}, 60000)

it('assesses static hub Firewall required/bypassed legs through actual stdio with the same evidence as the local API', async () => {
  const client = new Client({ name: 'static-hub-firewall-test', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args })
    expect(response.isError).not.toBe(true)
    return response.structuredContent as Record<string, any>
  }
  try {
    expect((await call('get_capabilities')).staticHubFirewall.scope).toContain('Single hub')
    for (const mode of ['full'] as const) {
      const schema = await call('get_schema', { mode })
      expect(schema.optionalStaticHubFirewall.staticRoute.nextHop).toBe(schema.optionalStaticHubFirewall.firewall.id)
      const request = { contractVersion: 1, operation: 'evaluate', document: { mode,
        topology: azHubFirewallTopology('published-branch') },
      requirements: [{ id: 'asymmetric', kind: 'flow',
        source: { kind: 'subnet', vnetId: 'untrusted-a', subnetId: 'sub-untrusted-a' },
        target: { kind: 'subnet', vnetId: 'trusted-a', subnetId: 'sub-trusted-a' },
        sourceAddress: '10.30.0.4', destinationAddress: '10.10.0.4', expectation: 'allow',
        firewallPolicy: { hubId: 'hub-local', forward: 'bypassed', reverse: 'required' } }] }
      const { handle } = await call('start_simulation', { request })
      let result
      for (let attempt = 0; attempt < 100; attempt++) {
        result = await call('get_job', { handle })
        if (result.status === 'finished') break
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(result?.resultStatus).toBe('complete')
      expect(result?.assessments[0].outcome).toBe('satisfied')
      const evidence = await call('get_evidence', { handle, section: 'assessments', limit: 16000 })
      expect(evidence.complete).toBe(true)
      expect(JSON.parse(evidence.jsonText)).toEqual(executePlatform(request).assessments)
    }
  } finally { await client.close() }
}, 20000)
