import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { PacketFlowDiagram } from './PacketFlowDiagram'
import { PacketFlowPanel } from './PacketFlowPanel'
import { tracePacket, validatePacketRequest, type PacketRequest } from './packet-flow'
import { haLessonPacket, haLessonTopology } from './learning/ha-scenario'
import { azContextEndpointKey, azEndpointContext, contextPacketEndpoints, exactContextPacketKey, packetNativePaths, packetNativeTraces } from './flow-explorer'
import { getAzNetEndpoints } from './azure-net/endpoints'
import { privateLinkRequest, privateLinkTopology } from '../tests/fixtures/private-link'
import { FlowHopDiagram } from './FlowHopDiagram'
import { simulateAzNet, traceAzNetPair } from './azure-net/engine'
import { createEmptyAzNetTopology } from './azure-net/model'
import { subnetHostCandidate, subnetHostError, type SubnetHostEndpoint } from './subnet-host'
import { packetEndpointContext } from './flow-explorer'

function subnetProbe() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{ id: 'network', name: 'Network', region: 'swedencentral', role: 'standalone', prefixes: ['10.0.0.0/16'],
    subnets: [{ id: 'a', name: 'A', prefix: '10.0.1.64/27' }, { id: 'b', name: 'B', prefix: '10.0.2.0/24' }], gateways: [], appliances: [] }]
  const source: SubnetHostEndpoint = { kind: 'subnet-host', owner: { kind: 'vnet', id: 'network' }, subnetId: 'a', address: '10.0.1.68' }
  const target: SubnetHostEndpoint = { ...source, subnetId: 'b', address: '10.0.2.4' }
  const packet: PacketRequest = { source, target, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 }
  return { topology, source, target, packet }
}

it.each(['known', 'unknown', 'invalid'] as const)('offers hypothetical hosts only outside original multi-NIC workload membership with %s addresses', (addressing) => {
  const { topology, source } = subnetProbe()
  topology.vnets.push({ ...structuredClone(topology.vnets[0]), id: 'overlapping-owner', name: 'Overlapping owner' })
  topology.inventory = { publicIps: [], workloads: [{ id: 'vm', name: 'NVA VM', nicIds: ['nic-a', 'nic-b'], backingDeviceId: 'nva' }],
    nics: ['a', 'b'].map((subnetId) => ({ id: `nic-${subnetId}`, name: `NIC ${subnetId}`, owner: source.owner,
      ipConfigurations: [{ id: `ip-${subnetId}`, name: 'IP', subnetId,
        privateIp: addressing === 'known' ? subnetId === 'a' ? source.address : '10.0.2.4' : addressing === 'invalid' ? 'not-an-ip' : undefined }] })) }
  const html = renderToStaticMarkup(createElement(PacketFlowPanel, { topology, simulation: simulateAzNet(topology) }))
  for (const subnetId of ['a', 'b']) {
    expect(html).not.toContain(`value="[&quot;subnet-host&quot;,&quot;network&quot;,&quot;${subnetId}&quot;]"`)
    expect(html.match(new RegExp(`value="\\[&quot;subnet-host&quot;,&quot;overlapping-owner&quot;,&quot;${subnetId}&quot;\\]"`, 'g'))).toHaveLength(2)
    expect(html.match(new RegExp(`value="\\[&quot;workload&quot;,&quot;vm&quot;,&quot;nic-${subnetId}&quot;,&quot;ip-${subnetId}&quot;\\]"`, 'g'))).toHaveLength(2)
  }
})

it('traces explicit assumed hosts with native subnet routes but no invented inventory, NIC permission or delivery', () => {
  const { topology, source, target, packet } = subnetProbe()
  const original = JSON.stringify(topology)
  const result = tracePacket(topology, packet)
  expect(result.forward.routing).toBe('reachable')
  expect(result.reply.routing).toBe('reachable')
  expect(result.forward.tuple).toMatchObject({ sourceAddress: source.address, destinationAddress: target.address })
  expect(result.reply.tuple).toMatchObject({ sourceAddress: target.address, destinationAddress: source.address })
  expect(result.nsg?.forward.outcome).toBe('not-assessed')
  expect(result.nsg?.forward.checks.filter((check) => check.target.kind === 'subnet').map((check) => check.outcome)).toEqual(['allowed', 'allowed'])
  expect(result.nsg?.forward.checks.filter((check) => check.target.kind === 'interface-unknown')).toHaveLength(2)
  expect(result.nsg?.reply.outcome).toBe('not-assessed')
  expect(result.reply.session).toBeUndefined()
  expect(result.delivery).toBe('not-assessed')
  expect(result.translation).toBe('not-assessed')
  expect(result.forward.steps.some((step) => step.entity.kind === 'workload')).toBe(false)
  expect(packetEndpointContext(topology, source)).toMatchObject({ owner: source.owner, subnetId: source.subnetId, address: source.address })
  expect(JSON.stringify(topology)).toBe(original)
})

it.each(['source', 'target'] as const)('evaluates a declared %s subnet denial without assuming a hypothetical NIC allow', (side) => {
  const { topology, source, target, packet } = subnetProbe()
  topology.inventory = { workloads: [], nics: [], publicIps: [], networkSecurityGroups: [{ id: 'deny', name: 'Deny', rules: [{
    id: 'deny-tcp', name: 'Deny TCP', direction: side === 'source' ? 'outbound' : 'inbound', priority: 100, protocol: 'tcp', action: 'deny',
    sources: ['*'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['443'],
  }] }], nsgAssociations: [{ owner: source.owner, target: { kind: 'subnet', id: side === 'source' ? source.subnetId : target.subnetId }, nsgId: 'deny' }] }
  const result = tracePacket(topology, packet)
  expect(result.security).toBe('denied')
  expect(result.nsg?.forward.checks.find((check) => check.ruleId === 'deny-tcp')?.outcome).toBe('denied')
  expect(result.reply.session).toBeUndefined()
})

it('suggests network-base plus four, skips known allocations, and validates reserved/outside/occupied addresses', () => {
  const { topology, source } = subnetProbe()
  expect(subnetHostCandidate(topology, source.owner, source.subnetId)).toEqual({ address: '10.0.1.68' })
  topology.inventory = { publicIps: [], workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
    nics: [{ id: 'nic', name: 'NIC', owner: source.owner, ipConfigurations: [{ id: 'ip', name: 'IP', subnetId: 'a', privateIp: source.address }] }] }
  expect(subnetHostCandidate(topology, source.owner, source.subnetId)).toEqual({ address: '10.0.1.69' })
  expect(subnetHostError(topology, source)).toContain('already declared')
  for (const address of ['10.0.1.64', '10.0.1.67', '10.0.1.95', '10.0.2.5', 'not-an-ip']) {
    expect(subnetHostError(topology, { ...source, address })).toContain('Azure-reserved')
  }
  topology.vnets[0].subnets[0].prefix = '10.0.1.64/30'
  expect(subnetHostCandidate(topology, source.owner, source.subnetId).reason).toContain('no usable address')
})

it.each(['GatewaySubnet', 'RouteServerSubnet', 'AzureFirewallSubnet', 'AzureFirewallManagementSubnet', 'AzureBastionSubnet', 'delegated', 'overlap', 'missing'] as const)(
  'does not invent a hypothetical workload in an unsupported %s subnet', (kind) => {
    const { topology, source, packet } = subnetProbe()
    if (kind === 'missing') topology.vnets[0].subnets.shift()
    else if (kind === 'delegated') topology.vnets[0].subnets[0].delegations = ['Microsoft.Web/serverFarms']
    else if (kind === 'overlap') topology.vnets[0].subnets.push({ id: 'duplicate', name: 'Duplicate', prefix: '10.0.1.64/27' })
    else topology.vnets[0].subnets[0].name = kind
    expect(subnetHostCandidate(topology, source.owner, source.subnetId).address).toBeUndefined()
    expect(tracePacket(topology, packet).forward.routing).toBe('not-assessed')
  })

it('retains real workload identity alongside an assumed host, but does not infer service or Internet mappings', () => {
  const { topology, source, packet } = subnetProbe()
  topology.inventory = { publicIps: [], workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
    nics: [{ id: 'nic', name: 'NIC', owner: source.owner, ipConfigurations: [{ id: 'ip', name: 'IP', subnetId: 'b', privateIp: '10.0.2.5' }] }] }
  const mixed = tracePacket(topology, { ...packet, target: { kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' } })
  expect(mixed.forward.steps.some((step) => step.entity.kind === 'workload' && step.entity.id === 'vm')).toBe(true)
  expect(mixed.nsg?.forward.outcome).toBe('not-assessed')
  for (const target of [{ kind: 'external' as const, address: '8.8.8.8' }, { kind: 'public-ip' as const, publicIpId: 'missing' }]) {
    const result = tracePacket(topology, { ...packet, target })
    expect(result.forward.routing).toBe('not-assessed')
    expect(result.forward.steps).toEqual([])
  }
  expect(() => validatePacketRequest({ ...packet, source: { ...source, workloadId: 'invented' } })).toThrow()
  expect(() => validatePacketRequest({ ...packet, source: { ...source, owner: null } })).toThrow()
})

it('rejects stale subnet ownership and infrastructure bindings even with ordinary subnet labels', () => {
  const { topology, source, packet } = subnetProbe()
  expect(tracePacket(topology, { ...packet, source: { ...source, owner: { kind: 'vnet', id: 'missing' } } }).forward.routing).toBe('not-assessed')
  expect(tracePacket(topology, { ...packet, source: { ...source, owner: { kind: 'spoke', id: 'network' } } }).forward.routing).toBe('not-assessed')
  topology.vnets[0].routeServer = { id: 'ars', name: 'ARS', subnetId: 'a', enabled: true,
    branchToBranchTraffic: false, hubRoutingPreference: 'ASPath', peerApplianceIds: [] }
  expect(subnetHostCandidate(topology, source.owner, source.subnetId).reason).toContain('infrastructure')
  expect(tracePacket(topology, packet).forward.routing).toBe('not-assessed')
})

it('keeps missing captured subnet policy unknown instead of assuming it permits an assumed host', () => {
  const { topology, source, packet } = subnetProbe()
  topology.inventory = { publicIps: [], workloads: [], nics: [], nsgAssociations: [
    { owner: source.owner, target: { kind: 'subnet', id: source.subnetId }, nsgId: 'uncaptured' },
  ] }
  const result = tracePacket(topology, packet)
  expect(result.forward.routing).toBe('reachable')
  expect(result.nsg?.forward.checks.find((check) => check.target.kind === 'subnet' && check.target.id === 'a')?.outcome).toBe('not-assessed')
  expect(result.nsg?.forward.outcome).toBe('not-assessed')
})

it('shows friendly packet-hop names while preserving original IDs for inspection', () => {
  const topology = haLessonTopology()
  const result = tracePacket(topology, haLessonPacket)
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(html).toContain('title="work">Workload</span>')
  expect(html).toContain('title="remote-work">Remote workload</span>')
  expect(html).toContain('title="client">Application client</span>')
  expect(html).toContain('title="transit-lb">Transit LB</span>')
  expect(html).toContain('title="primary">Preferred NVA</span>')
})

it('resolves subnet names within their VNet and falls back to IDs for unresolved entities', () => {
  const topology = haLessonTopology()
  const result = tracePacket(topology, haLessonPacket)
  topology.vnets[0].subnets.push({ id: 'work', name: 'Unrelated subnet', prefix: '10.80.2.0/24' })
  const step = result.forward.steps.find((step) => step.entity.kind === 'subnet')!
  expect(step.entity.vnetId).toBe('application')
  result.forward.steps.push({ ...step, entity: { kind: 'subnet', id: 'missing-subnet', vnetId: 'application' } })
  result.forward.steps.push({ ...step, entity: { kind: 'subnet', id: 'work' } })
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(html).toContain('title="work">Workload</span>')
  expect(html).not.toContain('>Unrelated subnet</span>')
  expect(html).toContain('title="missing-subnet">missing-subnet</span>')
  expect(html).toContain('title="work">work</span>')
})

it('preserves exact subnet/workload ownership without selecting a workload from a subnet or a multi-IP NIC', () => {
  const topology = haLessonTopology()
  const owner = { kind: 'vnet' as const, id: 'application' }
  const subnet = { owner, subnetId: 'work' }
  expect(contextPacketEndpoints(topology, subnet)).toEqual([haLessonPacket.source])
  expect(exactContextPacketKey(topology, subnet)).toBe('')
  expect(azContextEndpointKey(topology, getAzNetEndpoints(topology), subnet)).toBe('subnet:application:work')
  const nic = topology.inventory!.nics.find((nic) => nic.id === 'client-nic')!
  nic.ipConfigurations.push({ ...nic.ipConfigurations[0], id: 'second-ip', privateIp: '10.81.1.11' })
  expect(exactContextPacketKey(topology, { owner, workloadId: 'client' })).toBe('')
  expect(azContextEndpointKey(topology, getAzNetEndpoints(topology), { owner, workloadId: 'client' })).toBe('')
  const exact = { owner, workloadId: 'client', nicId: nic.id, ipConfigurationId: 'second-ip' }
  expect(exactContextPacketKey(topology, exact)).toBe('["workload","client","client-nic","second-ip"]')
  const key = azContextEndpointKey(topology, getAzNetEndpoints(topology), exact)
  expect(azEndpointContext(topology, getAzNetEndpoints(topology).find((option) => option.key === key))).toMatchObject({
    ...exact, subnetId: 'work', address: '10.81.1.11',
  })
  topology.inventory!.workloads = []
  expect(exactContextPacketKey(topology, exact)).toBe('')
  expect(azContextEndpointKey(topology, getAzNetEndpoints(topology), subnet)).toBe('subnet:application:work')
})

it('projects only packet-native directional evidence across translated private-link/backend boundaries', () => {
  const topology = privateLinkTopology()
  const result = tracePacket(topology, privateLinkRequest('a'))
  const projection = packetNativeTraces(result)
  expect(projection.forward).toBe(result.forward.native)
  expect(projection.reverse).toBe(result.reply.native)
  expect(packetNativePaths(result)).toEqual([])
  expect(result.forward.steps.some((step) => step.before.destinationAddress !== step.after?.destinationAddress)).toBe(true)
  expect(packetNativeTraces()).toEqual({ forward: null, reverse: null })
})

it('renders directional routing hops including original matched route/table evidence and repeated hops', () => {
  const topology = haLessonTopology(), simulation = simulateAzNet(topology)
  const pair = traceAzNetPair(topology, simulation, { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, '10.81.1.10',
    { kind: 'subnet', vnetId: 'remote', subnetId: 'remote-work' }, '10.82.1.10')
  pair.forward.hops.push({ ...pair.forward.hops[0], action: 'loop', detail: 'Repeated original hop, forwarding loop' })
  const html = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'aznet', ...pair, pair } }))
  expect(html).toContain('Forward routing')
  expect(html).toContain('Return routing')
  expect(html).toContain('Repeated original hop, forwarding loop')
  expect(html).toContain('udr:work:application-path · 10.82.0.0/16')
  expect(html.match(/subnet: work/g)?.length).toBeGreaterThan(1)
  pair.forward.status = 'not-assessed'
  pair.symmetricInspection = true
  const stopped = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'aznet', ...pair, pair } }))
  expect(stopped).toContain('Inspection symmetry: Not assessed')
  expect(stopped).not.toContain('Inspection symmetry: symmetric')
})
