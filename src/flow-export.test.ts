import { describe, expect, it } from 'vitest'
import { azHubFirewallTopology, firewallAddresses } from '../tests/fixtures/hub-firewall'
import type { FirewallEndpoint } from '../tests/fixtures/hub-firewall'
import { executePlatform } from './platform/service'
import { createFlowExportScene, flowSceneSvg } from './flow-export'
import type { FlowRequirement, PlatformMode } from './platform/contract'
import { example } from './model'
import { createEmptyAzNetTopology } from './azure-net/model'
import { connectedGroupTopology } from '../tests/fixtures/connected-groups'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import { simulateAzNet, traceAzNetFlow, type AzPairFlowAnalysis } from './azure-net/engine'

it.each([false, true])('exports directional ER gateway data-plane participation (Private Endpoint: %s)', (privateEndpoint) => {
  const topology = dualExpressRouteTopology()
  topology.erLinks = topology.erLinks.filter(link => link.id.endsWith('-a'))
  if (privateEndpoint) topology.vnets[0].subnets[1].privateEndpoints = [{
    id: 'pe', name: 'Private service', serviceName: 'Storage', ipAddress: '10.254.1.4',
  }]
  const result = executePlatform({
    contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [{ id: 'expressroute', kind: 'flow', source: { kind: 'subnet', vnetId: 'azure', subnetId: 'workload' },
      target: { kind: 'site', siteId: 'site' }, sourceAddress: '10.254.1.4', destinationAddress: '172.31.100.4', expectation: 'allow' }],
  })
  expect(result.assessments[0].outcome).toBe('satisfied')
  const scene = createFlowExportScene(result, 'expressroute')
  expect(scene.lanes.find(lane => lane.direction === 'forward')?.nodes.some(node => node.id === 'vnet-gateway:gateway')).toBe(privateEndpoint)
  expect(scene.lanes.find(lane => lane.direction === 'return')?.nodes.some(node => node.id === 'vnet-gateway:gateway')).toBe(true)
  expect(scene.lanes.every(lane => lane.nodes.some(node => node.id === 'er-location:circuit-a'))).toBe(true)
  if (!privateEndpoint) {
    const pair = result.assessments[0].evidence as AzPairFlowAnalysis
    pair.forward = traceAzNetFlow(topology, simulateAzNet(topology), pair.forward.source, pair.forward.destinationIp)
    const unknown = createFlowExportScene(result, 'expressroute')
    expect(unknown.lanes.find(lane => lane.direction === 'forward')?.status).toBe('unknown')
    expect(unknown.lanes.find(lane => lane.direction === 'forward')?.nodes.some(node => node.id === 'vnet-gateway:gateway')).toBe(false)
  }
})

it.each(['full'] as const)('exports ConnectedGroup as direct member traversal without fabric hops (%s)', (mode) => {
  const topology = connectedGroupTopology()
  const result = executePlatform({
    contractVersion: 2, operation: 'evaluate', document: { mode, topology },
    requirements: [{ id: 'mesh', kind: 'flow', source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
      target: { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' },
      sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow' }],
  })
  expect(result.assessments[0].outcome).toBe('satisfied')
  const scene = createFlowExportScene(result, 'mesh')
  for (const lane of scene.lanes) {
    expect(lane.nodes.map((node) => node.id)).toEqual(lane.direction === 'forward'
      ? ['subnet:a-subnet', 'subnet:b-subnet'] : ['subnet:b-subnet', 'subnet:a-subnet'])
    expect(lane.nodes.some((node) => node.id.includes('group'))).toBe(false)
    expect(lane.details.some((detail) => detail.includes('ConnectedGroup'))).toBe(true)
  }
  expect(flowSceneSvg(scene, 0, true)).toContain('animateMotion')
})

it('keeps explicit VWAN fabric owners and membership out of exported packet lanes', () => {
  const topology = { ...createEmptyAzNetTopology(),
    wans: [{ id: 'wan', name: 'Virtual WAN', type: 'Standard' as const, allowBranchToBranchTraffic: true }],
    vwanHubs: example.hubs.map(hub => ({ ...structuredClone(hub), wanId: 'wan' })),
    vnets: example.spokes.map(spoke => ({ id: spoke.id, name: spoke.name, region: 'swedencentral', role: 'spoke' as const,
      prefixes: spoke.prefixes, subnets: [], appliances: [], gateways: [], vwanHubAttachment: { hubId: spoke.hubId!, enabled: true } })) }
  const result = executePlatform({
    contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [{ id: 'backbone', kind: 'flow', source: { kind: 'vnet', vnetId: 'eu-apps' }, target: { kind: 'vnet', vnetId: 'us-apps' },
      sourceAddress: '10.1.0.4', destinationAddress: '10.2.0.4', expectation: 'allow' }],
  })
  expect(result.assessments[0].outcome).toBe('satisfied')
  const scene = createFlowExportScene(result, 'backbone')
  for (const lane of scene.lanes) {
    expect(lane.nodes.filter(node => node.kind === 'hub').map(node => node.id)).toEqual(lane.direction === 'forward' ? ['vwan-hub:eu', 'vwan-hub:us'] : ['vwan-hub:us', 'vwan-hub:eu'])
    expect(lane.nodes.some(node => node.id === topology.wans![0].id)).toBe(false)
  }
})

function evaluate(mode: PlatformMode, source: FirewallEndpoint, target: FirewallEndpoint, published = false) {
  const endpoint = (id: FirewallEndpoint) => id.startsWith('branch') ? { kind: 'site' as const, siteId: id } : { kind: 'subnet' as const, vnetId: id, subnetId: `sub-${id}` }
  const topology = azHubFirewallTopology(published ? 'published-branch' : undefined)
  const requirement: FlowRequirement = {
    kind: 'flow', id: 'selected-flow', source: endpoint(source), target: endpoint(target),
    sourceAddress: firewallAddresses[source], destinationAddress: firewallAddresses[target], expectation: 'allow',
  }
  return executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode, topology }, requirements: [requirement] })
}

describe.each(['full'] as const)('evidence-backed flow export (%s)', mode => {
  it.each([
    ['trusted-a', 'branch-a', false], ['trusted-a', 'trusted-b', false],
    ['untrusted-a', 'branch-a', true], ['trusted-a', 'untrusted-a', true],
  ] as const)('exports %s -> %s with independently evidenced inspection=%s', (source, target, inspection) => {
    const result = evaluate(mode, source, target)
    const scene = createFlowExportScene(result, 'selected-flow')
    expect(scene.revision).toBe(result.revision)
    expect(scene.lanes.map(lane => lane.direction).sort()).toEqual(['forward', 'return'])
    expect(scene.lanes.every(lane => lane.status === 'delivered')).toBe(true)
    for (const lane of scene.lanes) {
      expect(lane.nodes.some(node => node.kind === 'firewall')).toBe(inspection)
      expect(lane.nodes[0].label).toBe(lane.direction === 'forward' ? source : target)
      expect(lane.nodes.at(-1)?.label).toBe(lane.direction === 'forward' ? target : source)
      expect(lane.nodes.filter(node => node.label === source)).toHaveLength(1)
      expect(lane.nodes.filter(node => node.label === target)).toHaveLength(1)
    }
    expect(flowSceneSvg(scene, 250)).not.toBe(flowSceneSvg(scene, 1000))
  })

  it('does not mirror the forward route when the actual return crosses a Firewall', () => {
    const scene = createFlowExportScene(evaluate(mode, 'untrusted-a', 'trusted-a', true), 'selected-flow')
    expect(scene.lanes.find(lane => lane.direction === 'forward')?.nodes.some(node => node.kind === 'firewall')).toBe(false)
    expect(scene.lanes.find(lane => lane.direction === 'return')?.nodes.some(node => node.kind === 'firewall')).toBe(true)
  })
})

it('marks unknown evidence without moving traffic and rejects routes or missing evidence', () => {
  const result = evaluate('full', 'trusted-a', 'branch-a')
  result.assessments[0].outcome = 'not assessed'
  const scene = createFlowExportScene(result, 'selected-flow')
  expect(scene.lanes.every(lane => lane.status === 'unknown')).toBe(true)
  expect(flowSceneSvg(scene, 0, true)).not.toContain('animateMotion')
  expect(() => createFlowExportScene(result, 'missing')).toThrow('flow')
  result.assessments[0].evidence = []
  expect(() => createFlowExportScene(result, 'selected-flow')).toThrow('flow')
})

it('renders a blocked flow only up to the last evidenced node, without inventing target delivery', () => {
  const topology = azHubFirewallTopology()
  topology.vwanHubs[0].routeTables!.find(table => table.id === 'untrusted')!.staticRoutes = []
  const result = executePlatform({
    contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: [{ id: 'blocked', kind: 'flow', source: { kind: 'subnet', vnetId: 'untrusted-a', subnetId: 'sub-untrusted-a' }, target: { kind: 'site', siteId: 'branch-a' },
      sourceAddress: '10.30.0.4', destinationAddress: '10.50.0.4', expectation: 'allow' }],
  })
  const lane = createFlowExportScene(result, 'blocked').lanes.find(lane => lane.direction === 'forward')!
  expect(lane.status).toBe('stopped')
  expect(lane.nodes.map(node => node.id)).not.toContain('branch-a')
})

it('escapes labels and bounds render options instead of accepting arbitrary SVG or unbounded output', () => {
  const scene = createFlowExportScene(evaluate('full', 'trusted-a', 'branch-a'), 'selected-flow')
  scene.lanes[0].nodes[0].label = '<script>&'
  const svg = flowSceneSvg(scene)
  expect(svg).toContain('&lt;script&gt;&amp;')
  expect(svg).not.toContain('<script>')
  expect(() => createFlowExportScene(evaluate('full', 'trusted-a', 'branch-a'), 'selected-flow', { width: 9000 })).toThrow()
})
