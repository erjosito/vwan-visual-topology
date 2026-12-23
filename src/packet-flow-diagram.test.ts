import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import * as i18n from './i18n'
import subnetIcon from './assets/azure/subnet.svg'
import firewallIcon from './assets/azure/firewall.svg'
import applianceIcon from './assets/azure/vnet-appliance.svg'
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
import { composedNat, composedNatRequest } from '../tests/fixtures/composed-nat'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import { hybridCapstoneTopology } from './learning/hybrid-capstone-scenario'
import { vpnNatFixture } from '../tests/fixtures/vpn-nat'

it('traces the explicit SD-WAN to ER TCP tuple without a VM, load balancer or application gateway', () => {
  const topology = hybridCapstoneTopology(true, true, true)
  const original = JSON.stringify(topology)
  const packet: PacketRequest = { source: { kind: 'site-host', siteId: 'branch', address: '172.22.1.10' },
    target: { kind: 'site-host', siteId: 'datacenter', address: '172.21.1.10' }, protocol: 'tcp', sourcePort: 1025, destinationPort: 443 }
  validatePacketRequest(packet)
  const result = tracePacket(topology, packet)
  expect(result.forward.routing).toBe('reachable')
  expect(result.reply.routing).toBe('reachable')
  expect(result.forward.tuple).toEqual({ sourceAddress: '172.22.1.10', destinationAddress: '172.21.1.10',
    protocol: 'tcp', sourcePort: 1025, destinationPort: 443 })
  expect(result.reply.tuple).toMatchObject({ sourceAddress: '172.21.1.10', destinationAddress: '172.22.1.10', sourcePort: 443, destinationPort: 1025 })
  expect(result.forward.steps.filter((step) => step.entity.kind === 'appliance').map((step) => step.entity.id))
    .toEqual(['sdwan-edge', 'azure-firewall'])
  expect(result.nsg?.forward.outcome).toBe('not-assessed')
  expect(result.security).toBe('not-assessed')
  expect(result.delivery).toBe('not-assessed')
  expect(result.translation).toBe('not-assessed')
  expect(result.reply.session).toBeUndefined()
  expect(result.limitations).toContain('Site IP probes preserve the selected site and explicit address; on-premises host inventory, filtering, listeners and application delivery are not assessed.')
  expect(JSON.stringify(topology)).toBe(original)
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(html).toContain('172.22.1.10:1025')
  expect(html).toContain('172.21.1.10:443')

  topology.sites.push({ id: 'unconnected', name: 'Overlapping but unconnected', asn: 65023, prefixes: ['172.21.1.0/24'] })
  expect(tracePacket(topology, { ...packet, target: { kind: 'site-host', siteId: 'unconnected', address: '172.21.1.10' } })
    .forward.routing).not.toBe('reachable')
  for (const target of [{ kind: 'site-host' as const, siteId: 'missing', address: '172.21.1.10' },
    { kind: 'site-host' as const, siteId: 'datacenter', address: '172.22.1.10' }]) {
    expect(tracePacket(topology, { ...packet, target }).forward.routing).toBe('not-assessed')
  }
})

it.each(['classic', 'vwan'] as const)('does not bypass %s connection-owned VPN NAT for a site IP probe', (provider) => {
  const topology = vpnNatFixture(provider)
  topology.sites[0].prefixes = ['172.22.1.0/24']
  topology.vpnConnections[0].nat!.rules = topology.vpnConnections[0].nat!.rules.filter((rule) => rule.mode === 'IngressSNAT')
  topology.vpnConnections[0].nat!.rules[0].internalMapping = '172.22.1.0/24'
  const result = tracePacket(topology, { source: { kind: 'site-host', siteId: 'branch', address: '172.22.1.10' },
    target: { kind: 'subnet-host', owner: { kind: 'vnet', id: 'azure' }, subnetId: 'work', address: '10.0.0.5' },
    protocol: 'tcp', sourcePort: 1025, destinationPort: 443 })
  expect(result.forward.routing).toBe('not-assessed')
  expect(result.forward.reasons.join(' ')).toContain('VPN NAT needs an explicit five-tuple')
  expect(result.forward.steps.at(-1)?.after).toBeNull()
  expect(result.translation).toBe('not-assessed')
  expect(result.reply.session).toBeUndefined()
})

it('supports a site-to-empty-subnet probe but does not infer a site Internet mapping', () => {
  const topology = dualExpressRouteTopology()
  const packet: PacketRequest = { source: { kind: 'site-host', siteId: 'site', address: '172.31.100.10' },
    target: { kind: 'subnet-host', owner: { kind: 'vnet', id: 'azure' }, subnetId: 'workload', address: '10.254.1.4' },
    protocol: 'udp', sourcePort: 1025, destinationPort: 53 }
  const result = tracePacket(topology, packet)
  expect(result.forward.routing).toBe('reachable')
  expect(result.forward.tuple?.protocol).toBe('udp')
  expect(result.security).toBe('not-assessed')
  expect(tracePacket(topology, { ...packet, target: { kind: 'external', address: '8.8.8.8' } }).forward.routing).toBe('not-assessed')
  expect(() => validatePacketRequest({ ...packet, source: { kind: 'site-host', address: '172.31.100.10' } })).toThrow(/original site identity/)
  expect(() => validatePacketRequest({ ...packet, source: { ...packet.source, workloadId: 'invented' } })).toThrow(/original site identity/)
})

it.each(['source', 'target'] as const)('traces site/VM probes with the original %s VM and declared port filtering', (vmSide) => {
  const topology = dualExpressRouteTopology()
  topology.inventory = { publicIps: [], workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
    nics: [{ id: 'nic', name: 'NIC', owner: { kind: 'vnet', id: 'azure' },
      ipConfigurations: [{ id: 'ip', name: 'Primary', subnetId: 'workload', privateIp: '10.254.1.4' }] }] }
  const vm = { kind: 'workload' as const, workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' }
  const site = { kind: 'site-host' as const, siteId: 'site', address: '172.31.100.10' }
  const packet: PacketRequest = { source: vmSide === 'source' ? vm : site, target: vmSide === 'target' ? vm : site,
    protocol: 'tcp', sourcePort: 1025, destinationPort: 443 }
  const result = tracePacket(topology, packet)
  expect(result.forward.routing).toBe('reachable')
  expect(result.reply.routing).toBe('reachable')
  expect(result.nsg?.forward.outcome).toBe('not-assessed')
  expect(result.reply.session).toBeUndefined()
  topology.inventory.networkSecurityGroups = [{ id: 'deny', name: 'Deny TCP 443', rules: [{
    id: 'deny-443', name: 'Deny', direction: vmSide === 'source' ? 'outbound' : 'inbound', priority: 100,
    action: 'deny', protocol: 'tcp', sources: ['*'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['443'],
  }] }]
  topology.inventory.nsgAssociations = [{ owner: { kind: 'vnet', id: 'azure' }, target: { kind: 'subnet', id: 'workload' }, nsgId: 'deny' }]
  expect(tracePacket(topology, packet).security).toBe('denied')
  expect(tracePacket(topology, { ...packet, destinationPort: 8443 }).security).not.toBe('denied')
})

it('renders ordinary outbound ER hops without a gateway icon while retaining the inbound gateway', () => {
  const topology = dualExpressRouteTopology()
  topology.erLinks = topology.erLinks.filter(link => link.id.endsWith('-a'))
  const pair = traceAzNetPair(topology, simulateAzNet(topology),
    { kind: 'subnet', vnetId: 'azure', subnetId: 'workload' }, '10.254.1.4',
    { kind: 'site', siteId: 'site' }, '172.31.100.4')
  const html = renderToStaticMarkup(createElement(FlowHopDiagram, {
    topology, result: { kind: 'aznet', forward: pair.forward, reverse: pair.reverse, pair },
  }))
  const [forward, reverse] = html.split('<h4>Return routing')
  expect(forward).toContain('er-location: circuit-a')
  expect(forward).not.toContain('vnet-gateway: gateway')
  expect(forward).toContain('route-learning control-plane dependency')
  expect(reverse).toContain('vnet-gateway: gateway')
})

function subnetProbe() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{ id: 'network', name: 'Network', region: 'swedencentral', role: 'standalone', prefixes: ['10.0.0.0/16'],
    subnets: [{ id: 'a', name: 'A', prefix: '10.0.1.64/27' }, { id: 'b', name: 'B', prefix: '10.0.2.0/24' }], gateways: [], appliances: [] }]
  const source: SubnetHostEndpoint = { kind: 'subnet-host', owner: { kind: 'vnet', id: 'network' }, subnetId: 'a', address: '10.0.1.68' }
  const target: SubnetHostEndpoint = { ...source, subnetId: 'b', address: '10.0.2.4' }
  const packet: PacketRequest = { source, target, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 }
  return { topology, source, target, packet }
}

it.each(['azure-firewall', 'nva-vm', 'vnra'] as const)('presents %s by its resource type in both packet and route directions without changing native evidence', (kind) => {
  const { topology, packet } = subnetProbe()
  topology.vnets[0].subnets.push({ id: 'inspection', name: 'Inspection', prefix: '10.0.3.0/24' })
  topology.vnets[0].appliances = [{ id: 'device', name: kind === 'azure-firewall' ? 'Inspection service' : 'Azure Firewall azfw-1',
    kind, subnetId: 'inspection', privateIp: '10.0.3.4', enableIpForwarding: true, staticRoutes: [] }]
  topology.udrTables = ['a', 'b'].map((id, index) => ({
    id: `routes-${id}`, name: `Routes ${id}`, disableBgpRoutePropagation: false,
    routes: [{ id: `route-${id}`, name: 'Inspection', prefix: index === 0 ? '10.0.2.0/24' : '10.0.1.64/27',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.0.3.4', enabled: true }],
  }))
  for (const subnet of topology.vnets[0].subnets.slice(0, 2)) subnet.routeTableId = `routes-${subnet.id}`
  const result = tracePacket(topology, packet)
  const traces = packetNativeTraces(result)
  for (const leg of [result.forward, result.reply]) {
    expect(leg.steps.some(step => step.entity.kind === 'appliance' && step.entity.id === 'device')).toBe(true)
  }
  const original = JSON.stringify({ topology, result })
  const packetHtml = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  const routeHtml = renderToStaticMarkup(createElement(FlowHopDiagram, {
    topology, result: { kind: 'aznet', ...traces },
  }))
  const image = (src: string) => renderToStaticMarkup(createElement('img', { src, alt: '' })).match(/<img[^>]+>/)![0]
  const expectedIcon = image(kind === 'azure-firewall' ? firewallIcon : applianceIcon)
  const otherIcon = image(kind === 'azure-firewall' ? applianceIcon : firewallIcon)
  for (const html of [packetHtml, routeHtml]) {
    const headings = html.match(/<div class="packet-hop-heading">.*?<\/small>/g) ?? []
    const deviceHeadings = headings.filter(heading => heading.includes(expectedIcon))
    expect(deviceHeadings.length).toBeGreaterThanOrEqual(2)
    for (const heading of deviceHeadings) expect(heading).toContain(`<small>${kind === 'azure-firewall' ? 'Azure Firewall' : 'appliance'}</small>`)
    expect(headings.some(heading => heading.includes(otherIcon))).toBe(false)
  }
  expect(routeHtml).toContain('appliance: device')
  expect(packetHtml).toContain('Original resource ID')
  expect(packetHtml).toContain('<strong>Before</strong>')
  expect(packetHtml).toContain('<strong>After</strong>')
  expect(JSON.stringify({ topology, result })).toBe(original)
})

it('keeps original packet fields before a translated range, including unchanged stages', () => {
  const { topology, packet } = subnetProbe()
  const result = tracePacket(topology, packet)
  const before = { sourceAddress: '10.0.1.68', destinationAddress: '20.40.1.5', protocol: 'tcp' as const, sourcePort: 12345, destinationPort: 443 }
  const after = { ...before, sourceAddress: '20.40.2.4', sourcePort: 49152 }
  result.forward.steps = [{ entity: { kind: 'nat-gateway', id: 'nat' }, before, after, evidence: 'Declared SNAT',
    uncertainty: { sourceAddressPrefixes: ['20.40.2.0/24'], sourcePorts: [1024, 65535] } },
    { entity: { kind: 'subnet', id: 'b' }, before: after, after, evidence: 'Unchanged stage',
      uncertainty: { sourceAddressPrefixes: ['20.40.2.0/24'], sourcePorts: [1024, 65535] } }]
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(html).toContain('<code>10.0.1.68:12345</code>')
  expect(html.match(/<code>20.40.2.0\/24:1024–65535<\/code>/g)).toHaveLength(3)
  expect(html).toContain('Unchanged stage')
})

it('preserves the Firewall private handoff range before its consecutive NAT Gateway translation', () => {
  const { topology, packet } = subnetProbe()
  const owner = { kind: 'vnet' as const, id: 'network' }
  topology.vnets[0].subnets[0].routeTableId = 'steering'
  topology.vnets[0].subnets[1].name = 'AzureFirewallSubnet'
  topology.vnets[0].appliances = [{ id: 'firewall', name: 'Firewall', kind: 'azure-firewall', subnetId: 'b',
    privateIp: '10.0.2.4', enableIpForwarding: true, staticRoutes: [] }]
  topology.udrTables = [{ id: 'steering', name: 'Steering', disableBgpRoutePropagation: false,
    routes: [{ id: 'default', name: 'Default', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true }] }]
  topology.inventory = { workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }],
    nics: [{ id: 'nic', name: 'NIC', owner, ipConfigurations: [{ id: 'ip', name: 'Primary', subnetId: 'a', privateIp: '10.0.1.68' }] }],
    publicIps: [{ id: 'public', name: 'Public', address: '20.40.2.4', sku: 'Standard', allocation: 'Static' }],
    natGateways: [{ id: 'nat', name: 'NAT', sku: 'Standard', owner, subnetIds: ['b'], publicIpIds: ['public'] }],
    routerSnatPolicies: [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules', publicIpIds: [], zoneRedundant: false }] }
  const result = tracePacket(topology, { ...packet, source: { kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' },
    target: { kind: 'external', address: '8.8.8.8' }, sourcePort: 12345 })
  expect(result.translation).toBe('snat')
  const index = result.forward.steps.findIndex((step) => step.entity.kind === 'nat-gateway')
  expect(index).toBeGreaterThan(0)
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  const inputs = html.match(/<strong>Before<\/strong><div class="packet-tuple">.*?<\/div>/g) ?? []
  expect(inputs[index]).toContain('<code>10.0.2.0/24:0–65535</code>')
  expect(inputs[index - 1]).toContain('<code>10.0.1.68:12345</code>')
  expect(inputs[index - 1]).not.toContain('10.0.2.0/24')
})

it('preserves private NVA handoff port uncertainty before the next real translating stage', () => {
  const topology = composedNat()
  const result = tracePacket(topology, composedNatRequest)
  const index = result.forward.steps.findIndex((step) => step.entity.id === 'second' && step.after
    && step.before.sourceAddress !== step.after.sourceAddress)
  expect(index).toBeGreaterThan(0)
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  const inputs = html.match(/<strong>Before<\/strong><div class="packet-tuple">.*?<\/div>/g) ?? []
  expect(inputs[index]).toContain('<code>10.90.2.4:0–65535</code>')
  expect(inputs[index]).not.toContain(`<code>10.90.2.4:${result.forward.steps[index].before.sourcePort}</code>`)
})

it.each(['forward', 'reply'] as const)('inherits consecutive %s translation uncertainty only inside that leg', (direction) => {
  const { topology, packet } = subnetProbe()
  const result = tracePacket(topology, packet)
  const before = { sourceAddress: '10.0.1.68', destinationAddress: '20.40.2.4', protocol: 'tcp' as const, sourcePort: 12345, destinationPort: 443 }
  const handoff = { ...before, sourceAddress: '10.0.2.4', sourcePort: 22222 }
  const after = { ...before, sourceAddress: '20.40.3.4', sourcePort: 33333 }
  result[direction].steps = [
    { entity: { kind: 'appliance', id: 'first' }, before, after: handoff, evidence: 'First mapping',
      uncertainty: { sourceAddressPrefixes: ['10.0.2.0/24'], sourcePorts: [0, 65535] } },
    { entity: { kind: 'nat-gateway', id: 'second' }, before: handoff, after, evidence: 'Second mapping',
      uncertainty: { sourceAddressPrefixes: ['20.40.3.0/24'], sourcePorts: [1024, 65535] } },
  ]
  result[direction === 'forward' ? 'reply' : 'forward'].steps = [
    { ...result[direction].steps[1], entity: { kind: 'appliance', id: 'independent' } },
  ]
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  const inputs = html.match(/<strong>Before<\/strong><div class="packet-tuple">.*?<\/div>/g) ?? []
  const offset = direction === 'forward' ? 0 : 1
  expect(inputs[offset]).toContain('<code>10.0.1.68:12345</code>')
  expect(inputs[offset + 1]).toContain('<code>10.0.2.0/24:0–65535</code>')
  expect(inputs[direction === 'forward' ? 2 : 0]).toContain('<code>10.0.2.4:22222</code>')
})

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

it('shows Before and After for every packet hop, including unchanged tuples and explicit null boundaries', () => {
  const { topology, packet } = subnetProbe()
  const result = tracePacket(topology, packet)
  const first = result.forward.steps[0]
  result.forward.steps = [{ ...first, before: first.before, after: first.before }, { ...first, after: null }]
  result.reply.steps = []
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result, summary: false }))
  expect(html.match(/<strong>Before<\/strong>/g)).toHaveLength(2)
  expect(html.match(/<strong>After<\/strong>/g)).toHaveLength(2)
  expect(html).toContain('Unknown (null)')
  expect(html).toContain('Post-boundary tuple unknown')
  expect(html).toContain('Hypothetical host input; no observed host or NIC is implied.')
  expect(html).toContain('Model / representative values; not observed')
  expect(html).toContain('<summary>Hop evidence</summary>')
  expect(html).toContain('class="packet-hop-number">1</span>')
  expect(html).toContain('class="packet-hop-number">2</span>')
  expect(html).toContain(renderToStaticMarkup(createElement('img', { src: subnetIcon, alt: '' })))
})

it('prioritizes uncertainty ranges and unknowns over illustrative scalars in both hop and expandable NSG tuples', () => {
  const { topology, packet } = subnetProbe()
  const result = tracePacket(topology, packet)
  const original = result.forward.steps[0]
  const tuple = { ...original.before, sourceAddress: '192.0.2.199', sourcePort: 64321, destinationAddress: '198.51.100.199', destinationPort: 54321 }
  const uncertainty = { sourceAddressPrefixes: ['192.0.2.0/24'], sourcePorts: [1024, 65535] as [number, number],
    destinationAddressPrefixes: [], destinationPorts: [80, 443] as [number, number] }
  result.forward.steps = [{ ...original, before: tuple, after: tuple, uncertainty }]
  result.reply.steps = []
  result.nsg!.forward.checks = [{ ...result.nsg!.forward.checks[0], tuple, uncertainty }]
  result.nsg!.reply.checks = []
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result, summary: false }))
  expect(html).not.toContain('192.0.2.199')
  expect(html).not.toContain('64321')
  expect(html).not.toContain('198.51.100.199')
  expect(html).not.toContain('54321')
  expect(html).toContain('192.0.2.0/24:1024–65535')
  expect(html).toContain('Unknown range:80–443')
  expect(html).toContain('Range / unknown takes precedence over illustrative values.')
  expect(html).toContain('<summary>NSG checks (1)</summary>')
  expect(html).toContain('No NSG is associated at this enforcement point')
})

it('keeps actual private-link translations and conditional-response provenance without claiming application proxy connections', () => {
  const topology = privateLinkTopology()
  const result = tracePacket(topology, privateLinkRequest('a'))
  const original = JSON.stringify(result)
  const translation = result.forward.steps.find((step) => step.entity.kind === 'private-link-service')!
  const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(html).toContain(translation.before.destinationAddress)
  expect(html).toContain(translation.after!.destinationAddress)
  expect(html).toContain(':0–65535')
  expect(html).toContain('Conditional response path')
  expect(html).toContain('Conditional response, not a new Internet initiation')
  expect(html).toContain('Packet and routing evidence do not establish application proxy connections.')
  expect(JSON.stringify(result)).toBe(original)
})

it('presents route lookups as per-hop query context in shared Azure-icon lanes, never as packet tuples', () => {
  const { topology } = subnetProbe()
  const pair = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'subnet', vnetId: 'network', subnetId: 'a' }, '10.0.1.68',
    { kind: 'subnet', vnetId: 'network', subnetId: 'b' }, '10.0.2.4')
  const html = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'aznet', ...pair },
    queryContext: { source: 'Assumed source · 10.0.1.68', destination: 'Target · 10.0.2.4', sourceIsRepresentative: true } }))
  const [forward, reverse] = html.split('aria-label="Return routing"')
  expect(html).toContain('aria-label="Path"')
  expect(html).toContain(renderToStaticMarkup(createElement('img', { src: subnetIcon, alt: '' })))
  expect(forward).toContain('QUERY source context</dt><dd><code>Assumed source · 10.0.1.68')
  expect(reverse).toContain('QUERY source context</dt><dd><code>Target · 10.0.2.4')
  expect(html).toContain('Representative query address')
  expect(html).toContain('Translation unassessed; route lookup does not establish a packet tuple.')
  expect(html).not.toContain('class="packet-tuple"')
  expect(html).not.toContain('<strong>Before</strong>')
  expect(html.match(/<summary>Hop evidence<\/summary>/g)).toHaveLength(pair.forward.hops.length + pair.reverse.hops.length)
})

it('bounds packet hops, route hops, and native route alternatives without collapsing or fabricating them', () => {
  const { topology, packet } = subnetProbe()
  const result = tracePacket(topology, packet)
  result.forward.steps = Array.from({ length: 101 }, (_, index) => ({ ...result.forward.steps[0], evidence: `bounded-packet-${index}` }))
  result.reply.steps = []
  const packetHtml = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
  expect(packetHtml).toContain('bounded-packet-99')
  expect(packetHtml).not.toContain('bounded-packet-100')
  expect(packetHtml).toContain('Only the first 100 steps are displayed.')

  const pair = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'subnet', vnetId: 'network', subnetId: 'a' }, '10.0.1.68',
    { kind: 'subnet', vnetId: 'network', subnetId: 'b' }, '10.0.2.4')
  pair.forward.hops = Array.from({ length: 101 }, (_, index) => ({ ...pair.forward.hops[0], detail: `bounded-route-${index}` }))
  pair.reverse.hops = []
  const routeHtml = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'aznet', ...pair } }))
  expect(routeHtml).toContain('bounded-route-99')
  expect(routeHtml).not.toContain('bounded-route-100')
  expect(routeHtml).toContain('Only the first 100 steps are displayed.')
  expect(routeHtml).toContain('QUERY source context</dt><dd><code>network / a')
  const vwanHtml = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'vwan', reverse: [],
    paths: Array.from({ length: 21 }, (_, index) => ({ hubs: [], steps: [`alternative-${index}`], status: 'unknown' as const })) } }))
  expect(vwanHtml).toContain('alternative-19')
  expect(vwanHtml).not.toContain('alternative-20')
  expect(vwanHtml).toContain('Only the first 20 alternatives are displayed.')
  expect(vwanHtml).toContain('ECMP alternatives are not a measured traffic path.')
  expect(vwanHtml).toContain('Source context not supplied')
  expect(vwanHtml).not.toContain('class="packet-tuple"')
})

it('localizes shared Path, uncertainty, and query labels using the feature-local Japanese catalog', () => {
  const translator = vi.spyOn(i18n, 't').mockImplementation((message, ...values) => i18n.translate('ja', message, ...values))
  try {
    const { topology, packet } = subnetProbe()
    const result = tracePacket(topology, packet)
    result.forward.steps[0].after = null
    const html = renderToStaticMarkup(createElement(PacketFlowDiagram, { topology, result }))
    expect(html).toContain('aria-label="パス"')
    expect(html).toContain('<strong>変更前</strong>')
    expect(html).toContain('<strong>変更後</strong>')
    expect(html).toContain('不明 (null)')
    expect(html).toContain('<summary>ホップの根拠</summary>')
    const pair = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'subnet', vnetId: 'network', subnetId: 'a' }, '10.0.1.68',
      { kind: 'subnet', vnetId: 'network', subnetId: 'b' }, '10.0.2.4')
    const routeHtml = renderToStaticMarkup(createElement(FlowHopDiagram, { result: { kind: 'aznet', ...pair } }))
    expect(routeHtml).toContain('クエリの送信元コンテキスト')
    expect(routeHtml).toContain('クエリの検索先')
    expect(routeHtml).toContain('変換は未評価です')
  } finally { translator.mockRestore() }
})
