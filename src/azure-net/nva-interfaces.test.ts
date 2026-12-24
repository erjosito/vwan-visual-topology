import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetPair } from './engine'
import { tracePacket, type PacketRequest } from '../packet-flow'
import { networkDetailProjection } from '../network-detail-projection'
import { generateAzNetBicep } from './bicep-export'

const load = () => parseAzNetTopology(JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'nva-dual-nic-private-transit.json'), 'utf8')))
const owner = { kind: 'vnet', id: 'vnet-transit' } as const
const request: PacketRequest = {
  source: { kind: 'workload', workloadId: 'vm-client', nicId: 'nic-client', ipConfigurationId: 'ip-client' },
  target: { kind: 'workload', workloadId: 'vm-server', nicId: 'nic-server', ipConfigurationId: 'ip-server' },
  protocol: 'tcp', sourcePort: 49152, destinationPort: 443,
}
const pair = (topology: ReturnType<typeof load>) => traceAzNetPair(topology, simulateAzNet(topology),
  { kind: 'subnet', vnetId: owner.id, subnetId: 'sub-client' }, '10.80.1.4',
  { kind: 'subnet', vnetId: owner.id, subnetId: 'sub-server' }, '10.80.4.4')

const loadTwoNics = () => parseAzNetTopology(JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'opnazure-twonics.json'), 'utf8')))
const workload = { kind: 'workload', workloadId: 'vm-windows', nicId: 'nic-windows', ipConfigurationId: 'ip-windows' } as const
const outbound: PacketRequest = { source: workload, target: { kind: 'external', address: '8.8.8.8' },
  protocol: 'tcp', sourcePort: 49152, destinationPort: 443 }
const ingress: PacketRequest = { source: { kind: 'external', address: '198.51.100.20' },
  target: { kind: 'public-ip', publicIpId: 'pip-opn' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 3389 }

describe('shipped OPNazure TwoNics guest routing and translation', () => {
  it('forwards a distinct workload through LAN, guest WAN SNAT, original WAN public mapping and independent guest return', () => {
    const topology = loadTwoNics(), before = structuredClone(topology)
    const result = tracePacket(topology, outbound)
    expect(result).toMatchObject({ translation: 'snat', egress: 'configured',
      forward: { routing: 'reachable' }, reply: { routing: 'reachable', session: 'conditional-response' } })
    expect(result.forward.steps.filter(step => step.after && step.before.sourceAddress !== step.after.sourceAddress)
      .map(step => [step.entity.id, step.before.sourceAddress, step.after!.sourceAddress]))
      .toEqual([['opnsense', '10.0.2.4', '10.0.0.4'], ['pip-opn', '10.0.0.4', '20.80.0.10']])
    expect(result.forward.steps.find(step => step.nvaInterfaces)?.nvaInterfaces).toMatchObject({
      ingress: { id: 'lan', nicId: 'nic-lan' }, egress: { id: 'wan', nicId: 'nic-wan' }, guestRouteId: 'guest-default',
    })
    expect(result.reply.steps.find(step => step.nvaInterfaces)?.nvaInterfaces).toMatchObject({
      ingress: { id: 'wan' }, egress: { id: 'lan' }, guestRouteId: 'guest-windows',
    })
    expect(result.nsg?.forward.checks.filter(check => check.waypointId).map(check =>
      [check.target.id, check.direction, check.tuple.sourceAddress])).toEqual([
      ['trusted', 'inbound', '10.0.2.4'], ['nic-lan', 'inbound', '10.0.2.4'],
      ['nic-wan', 'outbound', '10.0.0.4'], ['untrusted', 'outbound', '10.0.0.4'],
    ])
    topology.vnets[0].appliances[0].interfaceRouting!.routes[0].enabled = false
    const fallback = tracePacket(topology, outbound)
    expect(fallback.reply.routing).toBe('reachable')
    expect(fallback.reply.steps.find(step => step.nvaInterfaces)?.nvaInterfaces?.egress?.id).toBe('wan')
    topology.vnets[0].appliances[0].interfaceRouting!.routes[3].enabled = true
    expect(tracePacket(topology, outbound)).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'unreachable' } })
    expect(before.vnets[0].appliances[0]).toMatchObject({ privateIp: '10.0.0.4', subnetId: 'untrusted' })
    expect(generateAzNetBicep(before).warnings).toContainEqual(expect.stringContaining('including no NAT, SNAT and DNAT'))
  })

  it('keeps unknown guest NAT, missing WAN public binding and unknown capture egress unassessed', () => {
    for (const edit of ['unknown', 'binding', 'capture'] as const) {
      const topology = loadTwoNics()
      if (edit === 'unknown') topology.vnets[0].appliances[0].interfaceRouting!.guestTranslation = 'unknown'
      if (edit === 'binding') delete topology.inventory!.nics[0].ipConfigurations[0].publicIpId
      if (edit === 'capture') topology.vnets[0].subnets[0].internetEgressStatus = 'unknown'
      expect(tracePacket(parseAzNetTopology(topology), outbound)).toMatchObject({ translation: 'not-assessed', egress: 'not-assessed' })
    }
    const topology = loadTwoNics()
    topology.vnets[0].appliances[0].interfaceRouting!.guestTranslation = 'none'
    topology.inventory!.routerSnatPolicies = []
    topology.inventory!.routerDnatPolicies = []
    expect(tracePacket(parseAzNetTopology(topology), outbound)).toMatchObject({ translation: 'none', egress: 'blocked',
      forward: { routing: 'unreachable' }, reply: { routing: 'not-assessed' } })
  })

  it('retains the independent management-source Internet exception and a created-but-unassociated route table', () => {
    const topology = loadTwoNics()
    const management: PacketRequest = { ...ingress, source: { kind: 'external', address: '203.0.113.10' },
      target: { kind: 'public-ip', publicIpId: 'pip-windows' } }
    expect(tracePacket(topology, management)).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'reachable' } })
    expect(tracePacket(topology, { ...outbound, target: { kind: 'external', address: '203.0.113.10' } })
      .forward.steps.some(step => step.entity.id === 'opnsense')).toBe(false)
    topology.udrTables[0].routes[1].enabled = false
    expect(tracePacket(topology, management).reply.routing).toBe('unreachable')
    delete topology.vnets[0].subnets[2].routeTableId
    const bypass = tracePacket(topology, outbound)
    expect(bypass.forward.steps.some(step => step.entity.id === 'opnsense')).toBe(false)
    expect(bypass.forward.steps.at(-1)?.after?.sourceAddress).toBe('20.80.0.11')
    expect(topology.udrTables).toHaveLength(1)
  })

  it('assesses manually declared direct-WAN guest DNAT, independent return and pre/post translation NSG points', () => {
    const topology = loadTwoNics()
    const result = tracePacket(topology, ingress)
    expect(result).toMatchObject({ ingress: 'configured', translation: 'dnat',
      forward: { routing: 'reachable' }, reply: { routing: 'reachable' } })
    expect(result.forward.steps.filter(step => step.after && step.before.destinationAddress !== step.after.destinationAddress)
      .map(step => [step.entity.id, step.before.destinationAddress, step.after!.destinationAddress]))
      .toEqual([['pip-opn', '20.80.0.10', '10.0.0.4'], ['opnsense', '10.0.0.4', '10.0.2.4']])
    expect(result.nsg?.forward.checks.filter(check => check.target.kind === 'nic').map(check =>
      [check.target.id, check.direction, check.tuple.destinationAddress]))
      .toEqual([['nic-wan', 'inbound', '10.0.0.4'], ['nic-lan', 'outbound', '10.0.2.4'], ['nic-windows', 'inbound', '10.0.2.4']])
    const asymmetric = tracePacket(topology, { ...ingress, source: { kind: 'external', address: '203.0.113.10' } })
    expect(asymmetric.forward.routing).toBe('reachable')
    expect(asymmetric.reply.routing).toBe('unreachable')
    topology.vnets[0].appliances[0].interfaceRouting!.routes[2] = {
      id: 'guest-default', prefix: '0.0.0.0/0', enabled: true, nextHopKind: 'drop',
    }
    expect(tracePacket(topology, ingress)).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'unreachable' } })
  })

  it('checks original guest forwarding, route ambiguity and simulated failure without certifying a session', () => {
    const topology = loadTwoNics(), app = topology.vnets[0].appliances[0]
    app.interfaceRouting!.guestForwarding = 'unknown'
    expect(tracePacket(topology, outbound).forward.routing).toBe('not-assessed')
    app.interfaceRouting!.guestForwarding = 'enabled'
    app.interfaceRouting!.routes.push({ ...app.interfaceRouting!.routes[2], id: 'ambiguous-default' })
    expect(tracePacket(topology, outbound).forward.routing).toBe('not-assessed')
    app.simulatedVmFailure = true
    expect(tracePacket(topology, ingress)).toMatchObject({ ingress: 'blocked', forward: { routing: 'unreachable' } })
  })

  it('uses only matching interface-bound SNAT and evaluates WAN outbound NSGs after guest translation', () => {
    const topology = loadTwoNics(), policy = topology.inventory!.routerSnatPolicies![0]
    if (policy.kind !== 'nva-snat') throw new Error('Expected shipped guest SNAT.')
    policy.protocol = 'udp'
    expect(tracePacket(topology, outbound)).toMatchObject({ translation: 'none', egress: 'blocked' })
    policy.protocol = 'any'
    topology.inventory!.networkSecurityGroups![0].rules.unshift({
      id: 'deny-wan-source', name: 'Deny-Translated-WAN', priority: 100, direction: 'outbound', action: 'deny', protocol: 'tcp',
      sources: ['10.0.0.4'], destinations: ['8.8.8.8'], sourcePorts: ['*'], destinationPorts: ['443'],
    })
    const result = tracePacket(topology, outbound)
    expect(result).toMatchObject({ security: 'denied', egress: 'blocked' })
    expect(result.forward.steps.at(-1)).toMatchObject({ entity: { id: 'nic-wan' },
      before: { sourceAddress: '10.0.0.4' }, after: null })
    expect(result.forward.steps.some(step => step.entity.id === 'pip-opn')).toBe(false)
    expect(result.reply.session).toBeUndefined()
  })

  it('does not let declared public translation override the actual WAN Azure route or invent additional NAT stages', () => {
    const topology = loadTwoNics()
    topology.vnets[0].subnets[0].routeTableId = 'rt-wan'
    topology.udrTables.push({ id: 'rt-wan', name: 'WAN block', disableBgpRoutePropagation: false, routes: [
      { id: 'block-internet', name: 'Block Internet test destination', prefix: '8.8.8.8/32', enabled: true, nextHopType: 'None' },
    ] })
    const packet = tracePacket(parseAzNetTopology(topology), outbound)
    expect(packet.forward.routing).toBe('unreachable')
    expect(packet.translation).toBe('not-assessed')
    expect(packet.forward.steps.some(step => step.entity.id === 'pip-opn')).toBe(false)
    expect(packet.reply.session).toBeUndefined()
    delete topology.vnets[0].subnets[0].routeTableId
    topology.inventory!.publicIps.push({ id: 'pip-nat', name: 'NAT public IP', sku: 'Standard', allocation: 'Static', address: '20.80.0.12' })
    topology.inventory!.natGateways = [{ id: 'nat-wan', name: 'Additional WAN translation', sku: 'Standard',
      owner: { kind: 'vnet', id: 'vnet-opn' }, subnetIds: ['untrusted'], publicIpIds: ['pip-nat'] }]
    expect(tracePacket(parseAzNetTopology(topology), outbound)).toMatchObject({ translation: 'not-assessed', egress: 'not-assessed' })
  })

  it('can explicitly source-translate guest DNAT to the selected LAN interface, never the WAN-primary shortcut', () => {
    const topology = loadTwoNics()
    Object.assign(topology.inventory!.routerDnatPolicies![0], { sourceTranslation: 'interface', sourceTranslationInterfaceId: 'lan' })
    const result = tracePacket(parseAzNetTopology(topology), { ...ingress, source: { kind: 'external', address: '203.0.113.10' } })
    expect(result).toMatchObject({ ingress: 'configured', translation: 'snat-dnat',
      forward: { routing: 'reachable' }, reply: { routing: 'reachable' } })
    expect(result.forward.steps.find(step => step.entity.id === 'opnsense'
      && step.after?.sourceAddress === '10.0.1.4')?.after?.destinationAddress).toBe('10.0.2.4')
    expect(result.reply.steps.at(-1)).toMatchObject({ entity: { id: 'pip-opn' },
      after: { sourceAddress: '20.80.0.10', destinationAddress: '203.0.113.10' } })
    Object.assign(topology.inventory!.routerDnatPolicies![0], { sourceTranslationInterfaceId: 'wan' })
    expect(tracePacket(parseAzNetTopology(topology), ingress).ingress).toBe('not-assessed')
  })

  it.each(['snat', 'dnat', 'source'] as const)('rejects invented %s interface bindings in native admission', edit => {
    const topology = loadTwoNics()
    if (edit === 'snat') Object.assign(topology.inventory!.routerSnatPolicies![0], { egressInterfaceId: 'missing' })
    if (edit === 'dnat') Object.assign(topology.inventory!.routerDnatPolicies![0], { ingressInterfaceId: 'missing' })
    if (edit === 'source') Object.assign(topology.inventory!.routerDnatPolicies![0], { sourceTranslation: 'interface', sourceTranslationInterfaceId: 'missing' })
    expect(() => parseAzNetTopology(topology)).toThrow(/interface/i)
  })
})

describe('original NVA interfaces and declared guest forwarding', () => {
  it('loads the shipped gallery JSON and independently swaps ingress/egress on the same VM', () => {
    const topology = load(), before = structuredClone(topology)
    const flow = pair(topology)
    expect(flow.forward.status).toBe('delivered')
    expect(flow.reverse.status).toBe('delivered')
    expect(flow.forward.hops.find(hop => hop.nvaInterfaces)).toMatchObject({
      nodeId: 'nva', nvaInterfaces: { ingress: { id: 'lan', nicId: 'nic-lan', address: '10.80.2.4' },
        egress: { id: 'wan', nicId: 'nic-wan', address: '10.80.3.4' }, guestRouteId: 'guest-servers' },
    })
    expect(flow.reverse.hops.find(hop => hop.nvaInterfaces)).toMatchObject({
      nodeId: 'nva', nvaInterfaces: { ingress: { id: 'wan' }, egress: { id: 'lan' }, guestRouteId: 'guest-clients' },
    })
    expect(flow.reverse.hops.find(hop => hop.matchedRoute?.nextHopIp === '10.80.3.4')?.detail).toContain('10.80.3.4')
    expect(flow.forward.traversedApplianceIds).toEqual(['nva'])
    expect(flow.reverse.traversedApplianceIds).toEqual(['nva'])
    expect(tracePacket(topology, request)).toMatchObject({ translation: 'none',
      forward: { routing: 'reachable' }, reply: { routing: 'reachable' } })
    const entities = networkDetailProjection(topology, owner)
    expect(entities.filter(entity => entity.kind === 'appliance')).toHaveLength(1)
    expect(entities.find(entity => entity.id === 'nva')).toMatchObject({ nicIds: ['nic-lan', 'nic-wan'] })
    expect(topology).toEqual(before)
  })

  it.each(['unknown', 'disabled'] as const)('does not infer guest forwarding when it is %s', state => {
    const topology = load()
    topology.vnets[0].appliances[0].interfaceRouting!.guestForwarding = state
    const flow = pair(topology)
    expect(flow.forward.status).toBe(state === 'unknown' ? 'not-assessed' : 'dropped-ip-forwarding-disabled')
    expect(flow.reverse.status).toBe(flow.forward.status)
  })

  it('keeps Azure IP forwarding and whole-VM failure independent of guest forwarding', () => {
    const topology = load(), app = topology.vnets[0].appliances[0]
    app.enableIpForwarding = false
    expect(pair(topology).reverse.status).toBe('dropped-ip-forwarding-disabled')
    app.enableIpForwarding = true
    app.simulatedVmFailure = true
    expect(pair(topology)).toMatchObject({ forward: { status: 'dropped-vm-failed' }, reverse: { status: 'dropped-vm-failed' } })
    expect(tracePacket(topology, { ...request, target: { kind: 'workload', workloadId: 'vm-nva', nicId: 'nic-wan', ipConfigurationId: 'ip-wan' } })
      .forward.routing).toBe('unreachable')
  })

  it('uses guest LPM, respects disabled/missing/drop routes and refuses equal-prefix guesses', () => {
    const topology = load(), routes = topology.vnets[0].appliances[0].interfaceRouting!.routes
    routes[1].enabled = false
    expect(pair(topology)).toMatchObject({ forward: { status: 'dropped-no-route' }, reverse: { status: 'delivered' } })
    routes[1].enabled = true
    routes.push({ id: 'drop-server', prefix: '10.80.4.4/32', enabled: true, nextHopKind: 'drop' })
    expect(pair(topology).forward.status).toBe('dropped-blackhole')
    routes.push({ ...routes[2], id: 'other-drop' })
    expect(pair(topology).forward.status).toBe('not-assessed')
  })

  it('applies the selected egress subnet UDR rather than the primary subnet shortcut, preserving loops', () => {
    const topology = load()
    topology.vnets[0].subnets[2].routeTableId = 'rt-egress'
    topology.udrTables.push({ id: 'rt-egress', name: 'Egress policy', disableBgpRoutePropagation: false, routes: [
      { id: 'egress-block', name: 'Block servers', prefix: '10.80.4.0/24', nextHopType: 'None', enabled: true },
    ] })
    expect(pair(topology)).toMatchObject({ forward: { status: 'dropped-blackhole' }, reverse: { status: 'delivered' } })
    Object.assign(topology.udrTables[2].routes[0], { nextHopType: 'VirtualAppliance', nextHopIp: '10.80.2.4' })
    expect(pair(topology).forward.status).toBe('loop')
  })

  it('retains the forwarding gate when the egress NIC crosses whole-VNet peering', () => {
    const topology = load(), router = topology.vnets[0]
    router.subnets = router.subnets.filter(subnet => subnet.id !== 'sub-server')
    router.appliances[0].interfaceRouting!.routes[1].prefix = '10.81.1.0/24'
    topology.udrTables[0].routes[0].prefix = '10.81.1.0/24'
    topology.inventory!.nics[3].owner.id = 'vnet-server'
    topology.inventory!.nics[3].ipConfigurations[0].privateIp = '10.81.1.4'
    topology.vnets.push({ id: 'vnet-server', name: 'Peered server', role: 'spoke-vnet', region: 'westeurope',
      prefixes: ['10.81.0.0/16'], subnets: [{ id: 'sub-server', name: 'Servers', prefix: '10.81.1.0/24', routeTableId: 'rt-server' }],
      gateways: [], appliances: [] })
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings.push({ id: 'peer', name: 'Direct', vnetAId: owner.id, vnetBId: 'vnet-server', enabled: true,
      aToB: { ...flags }, bToA: { ...flags } })
    const probe = () => traceAzNetPair(topology, simulateAzNet(topology),
      { kind: 'subnet', vnetId: owner.id, subnetId: 'sub-client' }, '10.80.1.4',
      { kind: 'subnet', vnetId: 'vnet-server', subnetId: 'sub-server' }, '10.81.1.4')
    parseAzNetTopology(topology)
    expect(probe()).toMatchObject({ forward: { status: 'delivered' }, reverse: { status: 'delivered' } })
    topology.vnetPeerings[0].bToA.allowForwardedTraffic = false
    expect(probe().forward.status).toBe('dropped-peering-forwarded-traffic')
  })

  it.each([
    ['nic-wan', 'outbound', 'denied'],
    ['nic-lan', 'inbound', 'denied'],
    ['nic-lan', 'outbound', 'allowed'],
    ['nic-wan', 'inbound', 'allowed'],
  ] as const)('checks the actual %s %s filtering point for forward transit', (id, direction, outcome) => {
    const topology = load()
    topology.inventory!.networkSecurityGroups = [{ id: 'deny', name: 'Deny clients', rules: [{
      id: 'deny-client', name: 'DenyOriginalTuple', priority: 100, direction, action: 'deny', protocol: 'tcp',
      sources: ['10.80.1.4'], destinations: ['10.80.4.4'], sourcePorts: ['49152'], destinationPorts: ['443'],
    }] }]
    topology.inventory!.nsgAssociations = [{ owner, target: { kind: 'nic', id }, nsgId: 'deny' }]
    const packet = tracePacket(parseAzNetTopology(topology), request)
    expect(packet.nsg?.forward.outcome).toBe(outcome)
    const checks = packet.nsg!.forward.checks.filter(check => check.waypointId === 'nva')
    expect(checks.some(check => check.target.id === id && check.direction === direction)).toBe(outcome === 'denied')
    expect(checks.every(check => check.tuple.sourceAddress === '10.80.1.4' && check.tuple.destinationAddress === '10.80.4.4')).toBe(true)
  })

  it('keeps unknown translation explicit and does not apply the legacy primary-interface NAT model', () => {
    const topology = load()
    topology.vnets[0].appliances[0].interfaceRouting!.guestTranslation = 'unknown'
    const packet = tracePacket(topology, request)
    expect(packet.translation).toBe('not-assessed')
    expect(packet.forward.steps.at(-1)?.uncertainty?.destinationAddressPrefixes).toEqual(['0.0.0.0/0'])
  })

  it.each(['nic', 'ip', 'workload', 'egress', 'duplicate', 'primary', 'no-inventory'] as const)('rejects invalid %s ownership/references', edit => {
    const topology = load(), app = topology.vnets[0].appliances[0], config = app.interfaceRouting!
    if (edit === 'nic') config.interfaces[1].nicId = 'missing'
    if (edit === 'ip') config.interfaces[1].ipConfigurationId = 'missing'
    if (edit === 'workload') config.interfaces[1].workloadId = 'vm-client'
    if (edit === 'egress') config.routes[0].egressInterfaceId = 'missing'
    if (edit === 'duplicate') config.interfaces.push({ ...config.interfaces[1], id: 'duplicate' })
    if (edit === 'primary') app.privateIp = '10.80.2.5'
    if (edit === 'no-inventory') delete topology.inventory
    expect(() => parseAzNetTopology(topology)).toThrow(/NVA|nva|appliance/)
  })

  it('preserves legacy single-interface forwarding when the opt-in declaration is absent', () => {
    const topology = load()
    delete topology.vnets[0].appliances[0].interfaceRouting
    topology.udrTables[1].routes[0].nextHopIp = '10.80.2.4'
    expect(pair(topology)).toMatchObject({ forward: { status: 'delivered' }, reverse: { status: 'delivered' } })
    expect(pair(topology).forward.hops.some(hop => hop.nvaInterfaces)).toBe(false)
  })

  it('does not present a Bicep network starter as an equivalent interface-aware VM/guest deployment', () => {
    const topology = load(), before = structuredClone(topology)
    expect(generateAzNetBicep(topology).warnings).toContainEqual(expect.stringContaining('not an equivalent dual-NIC transit deployment'))
    expect(topology).toEqual(before)
  })
})
