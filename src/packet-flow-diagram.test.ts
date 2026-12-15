import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { PacketFlowDiagram } from './PacketFlowDiagram'
import { tracePacket } from './packet-flow'
import { haLessonPacket, haLessonTopology } from './learning/ha-scenario'
import { azContextEndpointKey, azEndpointContext, contextPacketEndpoints, exactContextPacketKey, packetNativePaths, packetNativeTraces } from './flow-explorer'
import { getAzNetEndpoints } from './azure-net/endpoints'
import { privateLinkRequest, privateLinkTopology } from '../tests/fixtures/private-link'
import { FlowHopDiagram } from './FlowHopDiagram'
import { simulateAzNet, traceAzNetPair } from './azure-net/engine'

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
