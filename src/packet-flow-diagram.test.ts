import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { PacketFlowDiagram } from './PacketFlowDiagram'
import { tracePacket } from './packet-flow'
import { haLessonPacket, haLessonTopology } from './learning/ha-scenario'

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
