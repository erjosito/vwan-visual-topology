import { describe, expect, it } from 'vitest'
import { haBackend, haPacket, haPortsTopology } from '../tests/fixtures/ha-ports'
import { haRoutingRequirements, withdrawHaPrimary } from '../tests/fixtures/ha-routing'
import { parseAzNetTopology } from './azure-net/admission'
import { lookupSubnetEffectiveRoute, simulateAzNet, traceAzNetFlow } from './azure-net/engine'
import { tracePacket } from './packet-flow'
import { executePlatform } from './platform/service'
import type { Requirement } from './platform/contract'
import { runAzNetStaticDiagnostics } from './azure-net/diagnostics'
import { haLessonTopology } from './learning/ha-scenario'
import { opnazureHaTopology, opnHaBackend } from '../tests/fixtures/opnazure-ha-interfaces'
import { resolveHaPortsNextHop } from './ha-ports'

function assess(topology = haPortsTopology(), backend: 'primary' | 'standby' = 'primary') {
  const requirements: Requirement[] = [{ id: 'original-workload-conversation', kind: 'packet', packet: haPacket,
    sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'configured',
    requiredBackend: { ...haBackend(backend), address: backend === 'primary' ? '10.80.1.4' : '10.80.2.4' } },
  ...haRoutingRequirements(backend)]
  return executePlatform({ contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology }, requirements })
}
describe('owned internal HA-ports NVA forwarding', () => {
  it('does not report a modeled HA-ports frontend as a missing UDR appliance', () => {
    const topology = haPortsTopology()
    expect(runAzNetStaticDiagnostics(topology, simulateAzNet(topology))
      .some((finding) => finding.category === 'udr-next-hop-unresolved')).toBe(false)
  })

  describe('original interface-qualified OPNazure HA routed transit', () => {
    const resolve = (topology = opnazureHaTopology()) => resolveHaPortsNextHop(topology, simulateAzNet(topology), '10.0.1.10')!

    it('retains the nonfloating ILB and original public management, floating service and outbound rules without inferring their behavior', () => {
      const topology = opnazureHaTopology(), before = JSON.stringify(topology), result = resolve(topology)
      expect(result).toMatchObject({
        status: 'selected', floatingIp: false, applianceId: 'OPNsense-Primary-nva',
        selected: opnHaBackend('Primary'), backendAddress: '10.0.1.4',
        eligible: [opnHaBackend('Primary'), opnHaBackend('Secondary')],
      })
      expect(result.reason).toContain('nonfloating rule')
      expect(result.reason).toContain('public LB selection, cross-LB symmetry and sessions are not assessed')
      expect(result.reason).toContain('Guest translation scope is assessed separately')
      expect(topology.inventory!.loadBalancers![1].probes[0].health.every((state) => state.status === 'unknown')).toBe(true)
      expect(JSON.stringify(topology)).toBe(before)
    })

    it('uses the exact selected LAN reference, independent of pool, workload NIC and interface declaration ordering', () => {
      const topology = opnazureHaTopology(), selected = resolve(topology).selected
      topology.inventory!.loadBalancers!.forEach((lb) => { lb.pools[0].members.reverse(); lb.probes[0].health.reverse() })
      topology.inventory!.workloads.reverse()
      topology.inventory!.nics.reverse()
      topology.inventory!.workloads.forEach((vm) => vm.nicIds.reverse())
      topology.vnets[0].appliances.forEach((device) => device.interfaceRouting!.interfaces.reverse())
      expect(resolve(topology)).toMatchObject({ status: 'selected', selected, backendAddress: '10.0.1.4' })
      topology.inventory!.loadBalancers![0].rules[0].floatingIp = true
      expect(resolve(topology)).toMatchObject({ status: 'selected', floatingIp: true, selected, backendAddress: '10.0.1.4' })
    })

    it('does not turn unknown LAN health into a selection or confuse a whole VM failure with a single NIC failure', () => {
      const topology = opnazureHaTopology(), health = topology.inventory!.loadBalancers![0].probes[0].health
      health[0].status = 'unknown'
      expect(resolve(topology)).toMatchObject({ status: 'not-assessed', reason: expect.stringContaining('eligibility is unknown') })
      expect(resolve(topology).selected).toBeUndefined()
      topology.vnets[0].appliances[0].simulatedVmFailure = true
      expect(resolve(topology)).toMatchObject({ status: 'selected', selected: opnHaBackend('Secondary'), backendAddress: '10.0.1.5',
        probes: [{ target: opnHaBackend('Primary'), eligibility: 'ineligible', vmFailure: true }, { eligibility: 'eligible' }] })
      topology.vnets[0].appliances[1].simulatedVmFailure = true
      expect(resolve(topology)).toMatchObject({ status: 'blocked', eligible: [] })
    })

    it('still requires probe NSG permission on the selected original LAN NICs', () => {
      const topology = opnazureHaTopology()
      topology.inventory!.networkSecurityGroups![0].rules[0].action = 'deny'
      expect(resolve(topology)).toMatchObject({ status: 'blocked', eligible: [],
        probes: [{ eligibility: 'ineligible' }, { eligibility: 'ineligible' }] })
    })

    it.each(['wrong-vm-nic', 'lan-in-public-pool', 'duplicate-target', 'foreign-target', 'unknown-membership', 'unknown-rules',
      'extra-internal-lb', 'extra-pool', 'extra-frontend', 'management-target', 'nonfloating-service', 'implicit-outbound'] as const)(
      'rejects %s companion evidence rather than treating shared VM names as matching WAN references', (fault) => {
        const topology = opnazureHaTopology(), internal = topology.inventory!.loadBalancers![0], external = topology.inventory!.loadBalancers![1]
        if (fault === 'wrong-vm-nic') external.pools[0].members[0].workloadId = opnHaBackend('Secondary').workloadId
        if (fault === 'lan-in-public-pool') external.pools[0].members[0] = opnHaBackend('Primary')
        if (fault === 'duplicate-target') external.pools[0].members[1] = external.pools[0].members[0]
        if (fault === 'foreign-target') external.pools[0].members[0] = { workloadId: 'foreign', nicId: 'foreign-nic', ipConfigurationId: 'foreign-ip' }
        if (fault === 'unknown-membership') external.pools[0].membersStatus = 'unknown'
        if (fault === 'unknown-rules') external.rulesStatus = 'unknown'
        if (fault === 'extra-internal-lb') topology.inventory!.loadBalancers!.push({ ...structuredClone(internal), id: 'second-internal' })
        if (fault === 'extra-pool') external.pools.push({ id: 'extra', name: 'Extra', members: [] })
        if (fault === 'extra-frontend') external.frontends.push({ id: 'extra', name: 'Extra', kind: 'public', publicIpId: 'OPNsense-PublicIP' })
        if (fault === 'management-target') external.inboundNatRules[0].target = opnHaBackend('Primary')
        if (fault === 'nonfloating-service') external.rules[0].floatingIp = false
        if (fault === 'implicit-outbound') { external.outboundRules = []; external.rules[0].disableOutboundSnat = false }
        const result = resolve(topology)
        expect(result.status).toBe('not-assessed')
        expect(result.selected).toBeUndefined()
      })

    it.each(['tuple', 'interfaces', 'forwarding', 'translation', 'display-role-only', 'duplicate-lan', 'extra-ip', 'foreign-owner',
      'overlapping-owner', 'nested-appliance'] as const)('does not qualify an undeclared or ambiguous %s contract', (fault) => {
      const topology = opnazureHaTopology(), device = topology.vnets[0].appliances[0]
      if (fault === 'tuple') delete topology.inventory!.loadBalancers![0].rules[0].haPortsForwarding
      if (fault === 'interfaces') delete device.interfaceRouting
      if (fault === 'forwarding') device.interfaceRouting!.guestForwarding = 'unknown'
      if (fault === 'translation') device.interfaceRouting!.guestTranslation = 'unknown'
      if (fault === 'display-role-only') device.interfaceRouting!.interfaces[1].nicId = opnHaBackend('Secondary').nicId
      if (fault === 'duplicate-lan') topology.inventory!.loadBalancers![0].pools[0].members[1] = opnHaBackend('Primary')
      if (fault === 'extra-ip') topology.inventory!.nics[1].ipConfigurations.push({
        id: 'extra', name: 'Extra', subnetId: 'Trusted-Subnet', privateIp: '10.0.1.20',
      })
      if (fault === 'foreign-owner') topology.inventory!.nics[1].owner = { kind: 'vnet', id: 'other-vnet' }
      if (fault === 'overlapping-owner') topology.vnets[0].appliances[1].interfaceRouting!.interfaces.push(device.interfaceRouting!.interfaces[1])
      if (fault === 'nested-appliance') device.staticRoutes.push({
        id: 'chain', prefix: '0.0.0.0/0', enabled: true, nextHopKind: 'appliance', nextHopIp: '10.0.0.5',
      })
      expect(resolve(topology).status).toBe('not-assessed')
      expect(resolve(topology).selected).toBeUndefined()
    })
  })

  it.each(['tcp', 'udp'] as const)('preserves the original %s tuple and VIP route while independently traversing the original NVA in both legs', (protocol) => {
    const topology = parseAzNetTopology(haPortsTopology()), simulation = simulateAzNet(topology)
    const request = { ...haPacket, protocol, sourcePort: 41000, destinationPort: 65000 }
    const before = JSON.stringify(topology), packet = tracePacket(topology, request, simulation)
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables.work, '10.82.1.10')).toMatchObject({ source: 'User', nextHopIp: '10.80.3.10' })
    const native = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, '10.82.1.10')
    expect(native.hops.find((hop) => hop.haPorts)).toMatchObject({ nodeId: 'work', subnetId: 'work',
      matchedRoute: { nextHopIp: '10.80.3.10' }, haPorts: { frontendSubnetId: 'frontend-subnet' } })
    expect(native.hops.some((hop) => hop.nodeId === 'frontend-subnet')).toBe(false)
    expect(packet).toMatchObject({ translation: 'none', delivery: 'not-assessed',
      forward: { routing: 'reachable' }, reply: { routing: 'reachable' },
      haPorts: { symmetry: 'symmetric', forward: [{ loadBalancerId: 'transit-lb', frontendId: 'transit-vip',
        ruleId: 'transit-rule', poolId: 'transit-pool', selected: haBackend('primary'), applianceId: 'primary' }] } })
    for (const leg of [packet.forward, packet.reply]) {
      expect(leg.steps.filter((step) => step.entity.kind === 'load-balancer')).toHaveLength(1)
      expect(leg.steps.every((step) => JSON.stringify(step.before) === JSON.stringify(step.after))).toBe(true)
    }
    expect(packet.forward.tuple).toMatchObject({ protocol, sourcePort: 41000, destinationPort: 65000,
      sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10' })
    expect(assess(topology).errors).toEqual([])
    expect(assess(topology).assessments.map((entry) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied', 'satisfied'])
    expect(JSON.stringify(topology)).toBe(before)
  })

  it('selects only the declared standby snapshot and does not infer a healthy return from forward selection', () => {
    const topology = haPortsTopology(), health = topology.inventory!.loadBalancers![0].probes[0].health
    health[0].status = 'unhealthy'; health[1].status = 'healthy'
    expect(assess(topology, 'standby').assessments[1].outcome).toBe('violated')
    withdrawHaPrimary(topology)
    expect(assess(topology, 'standby').assessments.map((entry) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied', 'satisfied'])
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].selected).toEqual(haBackend('standby'))
  })

  it('does not silently replace disabled forwarding with another backend or conceal an independent return fault', () => {
    const topology = haPortsTopology()
    topology.vnets[0].appliances[0].enableIpForwarding = false
    expect(assess(topology).assessments[0].outcome).toBe('violated')
    topology.vnets[0].appliances[0].enableIpForwarding = true
    topology.udrTables[1].routes[0].nextHopIp = '10.80.2.4'
    const packet = tracePacket(topology, haPacket)
    expect(packet).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'reachable' }, haPorts: { symmetry: 'asymmetric' } })
    expect(packet.reply.session).toBeUndefined()
    expect(assess(topology).assessments[0].outcome).toBe('violated')
    topology.udrTables[1].routes[0].nextHopType = 'None'
    expect(assess(topology).assessments[0].outcome).toBe('violated')
  })

  it.each(['unhealthy', 'unknown'] as const)('does not pass with %s backend eligibility and retains the unrelated witness', (status) => {
    const topology = haPortsTopology()
    topology.inventory!.loadBalancers![0].probes[0].health.forEach((state) => { state.status = status })
    const result = assess(topology)
    expect(result.errors).toEqual([])
    expect(result.assessments[0].outcome).toBe(status === 'unknown' ? 'not assessed' : 'violated')
    expect(result.assessments.at(-1)?.outcome).toBe('satisfied')
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].selected).toBeUndefined()
  })

  it.each(['nonfloating', 'undeclared', 'unknown-pool', 'unknown-backend', 'multi-nic', 'multi-ip', 'multi-lb'] as const)(
    'keeps %s ownership/layout explicitly unassessed', (fault) => {
      const topology = haPortsTopology(), lb = topology.inventory!.loadBalancers![0]
      if (fault === 'nonfloating') { lb.rules[0].floatingIp = false; delete lb.rules[0].haPortsForwarding }
      if (fault === 'undeclared') delete lb.rules[0].haPortsForwarding
      if (fault === 'unknown-pool') lb.pools[0].membersStatus = 'unknown'
      if (fault === 'unknown-backend') {
        delete topology.inventory!.workloads[0].backingDeviceId
        delete topology.inventory!.nics[0].ipConfigurations[0].privateIp
      }
      if (fault === 'multi-ip') topology.inventory!.nics[0].ipConfigurations.push({ id: 'secondary-ip', name: 'Secondary',
        subnetId: 'primary-subnet', privateIp: '10.80.1.5' })
      if (fault === 'multi-nic') {
        const nic = structuredClone(topology.inventory!.nics[0])
        nic.id = 'second-nic'; nic.ipConfigurations = [{ id: 'second-ip', name: 'Primary', subnetId: 'primary-subnet', privateIp: '10.80.1.5' }]
        topology.inventory!.nics.push(nic)
        topology.inventory!.workloads[0].nicIds.push(nic.id)
      }
      if (fault === 'multi-lb') {
        const second = structuredClone(lb); second.id = 'second-lb'
        second.frontends[0] = { id: 'second-front', name: 'Second VIP', kind: 'private', subnetId: 'frontend-subnet', privateIp: '10.80.3.11' }
        second.pools[0].id = 'second-pool'; second.probes[0].id = 'second-probe'
        second.rules[0] = { ...second.rules[0], id: 'second-rule', frontendId: 'second-front', poolId: 'second-pool', probeId: 'second-probe' }
        topology.inventory!.loadBalancers!.push(second)
      }
      const parsed = parseAzNetTopology(topology)
      expect(tracePacket(parsed, haPacket).forward.routing).toBe('not-assessed')
      expect(assess(parsed).assessments[0].outcome).toBe('not assessed')
      expect(assess(parsed).assessments.at(-1)?.outcome).toBe('satisfied')
    })

  it.each(['inbound-rule', 'inbound-nat', 'unknown-rules', 'unknown-pool', 'unknown-address', 'missing-outbound',
    'partial-pool', 'extra-pool', 'third-lb'] as const)('does not qualify %s as the outbound-only coexistence exception', (fault) => {
    const topology = haLessonTopology(), lb = topology.inventory!.loadBalancers![1]
    topology.udrTables[1].routes[0].nextHopIp = '10.80.1.10'
    if (fault === 'inbound-rule') {
      lb.probes = [{ id: 'public-probe', name: 'Public probe', protocol: 'tcp', port: 8080, health: [] }]
      lb.rules = [{ id: 'public-inbound', name: 'Public inbound', frontendId: lb.frontends[0].id, poolId: lb.pools[0].id,
        probeId: 'public-probe', protocol: 'tcp', frontendPort: 443, backendPort: 443, disableOutboundSnat: true }]
    }
    if (fault === 'inbound-nat') lb.inboundNatRules = [{ id: 'public-inbound-nat', name: 'Public inbound NAT',
      frontendId: lb.frontends[0].id, poolId: lb.pools[0].id, target: haBackend('primary'),
      protocol: 'tcp', frontendPort: 443, backendPort: 443 }]
    if (fault === 'unknown-rules') lb.rulesStatus = 'unknown'
    if (fault === 'unknown-pool') lb.pools[0].membersStatus = 'unknown'
    if (fault === 'unknown-address') delete topology.inventory!.publicIps[0].address
    if (fault === 'missing-outbound') lb.outboundRules = []
    if (fault === 'partial-pool') lb.pools[0].members.pop()
    if (fault === 'extra-pool') lb.pools.push({ id: 'extra-pool', name: 'Extra pool', members: [] })
    if (fault === 'third-lb') {
      const third = structuredClone(lb)
      third.id = 'third-lb'; third.frontends = [{ id: 'third-frontend', name: 'Third frontend', kind: 'public', publicIpId: 'third-ip' }]
      third.pools[0].id = 'third-pool'
      third.outboundRules[0] = { ...third.outboundRules[0], id: 'third-outbound', frontendIds: ['third-frontend'], poolId: 'third-pool' }
      topology.inventory!.publicIps.push({ id: 'third-ip', name: 'Third IP', sku: 'Standard', allocation: 'Static', address: '203.0.113.81' })
      topology.inventory!.loadBalancers!.push(third)
    }
    const parsed = parseAzNetTopology(topology), packet = tracePacket(parsed, haPacket)
    expect(packet.forward.routing).toBe('not-assessed')
    expect(packet.haPorts?.forward[0]).toMatchObject({ status: 'not-assessed',
      reason: expect.stringContaining('public outbound-only Standard LB') })
  })

  it('does not combine outbound-only LB coexistence with additional guest NAT policies', () => {
    const topology = haLessonTopology()
    topology.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'primary' }, kind: 'nva-snat',
      publicIpIds: [], sourcePrefixes: ['10.81.0.0/16'], destinationPrefixes: ['10.82.0.0/16'], protocol: 'any' }]
    expect(tracePacket(parseAzNetTopology(topology), haPacket).haPorts?.forward[0]).toMatchObject({
      status: 'not-assessed', reason: expect.stringContaining('no additional router NAT policy'),
    })
  })

  it('does not treat probe permission as data permission or denied probes as eligible', () => {
    const topology = haPortsTopology(), owner = { kind: 'vnet' as const, id: 'hub' }
    topology.inventory!.networkSecurityGroups = [{ id: 'backend-nsg', name: 'Backend NSG', rules: [{
      id: 'deny-data', name: 'Deny original client data', priority: 100, direction: 'inbound', action: 'deny', protocol: 'tcp',
      sources: ['10.81.0.0/16'], destinations: ['10.82.0.0/16'], sourcePorts: ['*'], destinationPorts: ['443'],
    }] }]
    topology.inventory!.nsgAssociations = [{ owner, target: { kind: 'nic', id: 'primary-nic' }, nsgId: 'backend-nsg' }]
    expect(tracePacket(topology, haPacket)).toMatchObject({ security: 'denied', haPorts: { forward: [{ status: 'selected' }] } })
    topology.inventory!.networkSecurityGroups[0].rules[0].sources = ['AzureLoadBalancer']
    topology.inventory!.networkSecurityGroups[0].rules[0].destinations = ['*']
    topology.inventory!.networkSecurityGroups[0].rules[0].destinationPorts = ['8080']
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].status).toBe('blocked')
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].selected).toBeUndefined()
  })

  it('does not invent a frontend mapping from a direct-IP UDR or an unknown VIP allocation', () => {
    const topology = haPortsTopology()
    topology.udrTables[0].routes[0].nextHopIp = '10.80.1.4'
    const trace = traceAzNetFlow(topology, simulateAzNet(topology), { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, '172.31.80.10')
    expect(trace.hops.some((hop) => hop.haPorts)).toBe(false)
    const frontend = topology.inventory!.loadBalancers![0].frontends[0]
    if (frontend.kind === 'private') delete frontend.privateIp
    expect(assess(topology).assessments[0].outcome).toBe('not assessed')
  })

  it('keeps illustrative selection stable across pool order and does not assume an unknown alternate is ineligible', () => {
    const topology = haPortsTopology(), lb = topology.inventory!.loadBalancers![0]
    lb.probes[0].health[1].status = 'healthy'
    const selected = tracePacket(topology, haPacket).haPorts?.forward[0].selected
    lb.pools[0].members.reverse()
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].selected).toEqual(selected)
    lb.probes[0].health[1].status = 'unknown'
    expect(assess(topology).assessments[0].outcome).toBe('not assessed')
  })

  it('keeps direct VIP destinations and nested NVA-to-LB forwarding outside the assessed slice', () => {
    const topology = haPortsTopology()
    topology.udrTables[0].routes.push({ id: 'to-vip', name: 'Direct VIP', prefix: '10.80.3.10/32',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.80.3.10', enabled: true })
    const vip = traceAzNetFlow(topology, simulateAzNet(topology),
      { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, '10.80.3.10')
    expect(vip.status).toBe('not-assessed')
    expect(vip.hops.find((hop) => hop.haPorts)?.haPorts?.selected).toBeUndefined()
    topology.vnets[0].appliances[0].staticRoutes = [{ id: 'nested-lb', prefix: '10.82.0.0/16',
      nextHopKind: 'appliance', nextHopIp: '10.80.3.10', enabled: true }]
    const result = assess(topology)
    expect(result.errors).toEqual([])
    expect(result.assessments[0].outcome).toBe('not assessed')
  })
})
