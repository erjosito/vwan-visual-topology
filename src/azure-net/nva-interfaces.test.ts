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
