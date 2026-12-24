import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAzNetTopology } from './azure-net/admission'
import { simulateAzNet, traceAzNetFlow } from './azure-net/engine'
import { tracePacket, type PacketRequest } from './packet-flow'
import { executePlatform } from './platform/service'
import { opnHaBackend } from '../tests/fixtures/opnazure-ha-interfaces'

const load = () => parseAzNetTopology(JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'opnazure-active-active.json'), 'utf8')))
const outbound: PacketRequest = { source: { kind: 'workload', workloadId: 'Windows-VM', nicId: 'Windows-NIC', ipConfigurationId: 'Windows-ipconfig1' },
  target: { kind: 'external', address: '8.8.8.8' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 }
const inbound: PacketRequest = { source: { kind: 'external', address: '198.51.100.20' },
  target: { kind: 'public-ip', publicIpId: 'OPNsense-PublicIP' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 3389 }

describe('shipped original OPNazure Active-Active composition', () => {
  it('admits exact nonfloating LAN HA and preserves the same original dual-NIC VM identities on the public WAN pool', () => {
    const topology = load(), before = JSON.stringify(topology), simulation = simulateAzNet(topology)
    const flow = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'OPN-VNET', subnetId: 'Windows-VM-Subnet' }, '8.8.8.8')
    expect(flow).toMatchObject({ status: 'delivered', traversedApplianceIds: ['OPNsense-Primary-nva'] })
    expect(flow.hops.find((hop) => hop.haPorts)?.haPorts).toMatchObject({
      floatingIp: false, interfaceAware: true, selected: opnHaBackend('Primary'), backendAddress: '10.0.1.4',
    })
    expect(JSON.stringify(topology)).toBe(before)
  })

  it.each(['tcp', 'udp'] as const)('composes forwarded workload %s guest WAN SNAT then public outbound LB, with independently evaluated guest return', (protocol) => {
    const topology = load(), packet = tracePacket(topology, { ...outbound, protocol })
    expect(packet).toMatchObject({ egress: 'configured', translation: 'snat', forward: { routing: 'reachable' }, reply: { routing: 'reachable', session: 'conditional-response' },
      haPorts: { symmetry: 'not-assessed', forward: [{ backendAddress: '10.0.1.4' }] } })
    const translations = packet.forward.steps.filter((step) => step.after && step.before.sourceAddress !== step.after.sourceAddress)
    expect(translations.map((step) => [step.entity.kind, step.before.sourceAddress, step.after!.sourceAddress]))
      .toEqual([['appliance', '10.0.2.4', '10.0.0.4'], ['load-balancer', '10.0.0.4', '203.0.113.80']])
    expect(packet.nsg?.forward.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: { kind: 'nic', id: 'OPNsense-Primary-Trusted-NIC' }, direction: 'inbound',
        tuple: expect.objectContaining({ sourceAddress: '10.0.2.4', destinationAddress: '8.8.8.8' }) }),
      expect.objectContaining({ target: { kind: 'nic', id: 'OPNsense-Primary-Untrusted-NIC' }, direction: 'outbound',
        tuple: expect.objectContaining({ sourceAddress: '10.0.0.4', destinationAddress: '8.8.8.8' }) }),
    ]))
    topology.vnets[0].appliances[0].interfaceRouting!.routes.find((route) => route.id === 'return-blackhole')!.enabled = true
    expect(tracePacket(topology, { ...outbound, protocol })).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'unreachable' } })
  })

  it('keeps NVA-originated outbound mapping distinct from forwarded guest SNAT', () => {
    const packet = tracePacket(load(), { ...outbound, source: { kind: 'workload', ...opnHaBackend('Primary', 'Untrusted') } })
    expect(packet.egress).toBe('configured')
    expect(packet.forward.steps.filter((step) => step.after && step.before.sourceAddress !== step.after.sourceAddress)
      .map((step) => step.entity.kind)).toEqual(['load-balancer'])
  })

  it('preserves floating public tuple at WAN filtering, applies explicit guest DNAT/LAN source translation, and returns through that original VM', () => {
    const topology = load(), packet = tracePacket(topology, inbound)
    expect(packet).toMatchObject({ ingress: 'configured', translation: 'snat-dnat', forward: { routing: 'reachable' }, reply: { routing: 'reachable' },
      loadBalancer: { selected: expect.objectContaining({ nicId: expect.stringContaining('Untrusted-NIC') }) } })
    const selected = packet.loadBalancer!.selected!
    const device = topology.vnets[0].appliances.find((app) => app.id === topology.inventory!.workloads.find((vm) => vm.id === selected.workloadId)!.backingDeviceId)!
    const lan = topology.inventory!.nics.find((nic) => nic.id === selected.nicId.replace('Untrusted', 'Trusted'))!.ipConfigurations[0].privateIp!
    const guest = packet.forward.steps.find((step) => step.routeId?.startsWith('inbound-rdp-'))!
    expect(guest).toMatchObject({ entity: { id: device.id }, before: { destinationAddress: '203.0.113.80' },
      after: { sourceAddress: lan, destinationAddress: '10.0.2.4', destinationPort: 3389 } })
    expect(packet.nsg?.forward.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: { kind: 'nic', id: selected.nicId }, direction: 'inbound',
        tuple: expect.objectContaining({ sourceAddress: '198.51.100.20', destinationAddress: '203.0.113.80' }) }),
      expect.objectContaining({ target: { kind: 'nic', id: selected.nicId.replace('Untrusted', 'Trusted') }, direction: 'outbound',
        tuple: expect.objectContaining({ sourceAddress: lan, destinationAddress: '10.0.2.4' }) }),
    ]))
    expect(packet.haPorts).toBeUndefined()
    expect(packet.limitations.join(' ')).toContain('not the ILB selection/hash')
  })

  it('does not equate public selection with the ILB or silently guarantee a preserved-client return', () => {
    const topology = load()
    for (const policy of topology.inventory!.routerDnatPolicies!) if (policy.kind === 'nva-dnat') {
      policy.sourceTranslation = 'preserve'; delete policy.sourceTranslationInterfaceId
    }
    const results = Array.from({ length: 16 }, (_, index) => tracePacket(topology, { ...inbound, sourcePort: 40000 + index }))
    const alternate = results.find((packet) => packet.loadBalancer?.selected?.workloadId === 'OPNsense-Secondary')!
    expect(alternate).toBeDefined()
    expect(alternate.forward.routing).toBe('reachable')
    expect(alternate.reply.routing).not.toBe('reachable')
    expect(alternate.reply.steps.some((step) => step.evidence.includes('reverses') && step.after)).toBe(false)
  })

  it.each([50443, 50444])('retains management inbound NAT %s on its original WAN NIC without guest service DNAT', (destinationPort) => {
    const packet = tracePacket(load(), { ...inbound, destinationPort })
    expect(packet).toMatchObject({ ingress: 'configured', translation: 'dnat', forward: { routing: 'reachable' }, reply: { routing: 'reachable' },
      loadBalancer: { kind: 'inbound-nat', selected: opnHaBackend(destinationPort === 50443 ? 'Primary' : 'Secondary', 'Untrusted') } })
    expect(packet.forward.steps.some((step) => step.routeId?.startsWith('inbound-rdp-'))).toBe(false)
  })

  it('excludes a failed original VM from both independent LB selections without changing its authored probe health', () => {
    const topology = load(), primary = topology.vnets[0].appliances[0]
    primary.simulatedVmFailure = true
    const snapshot = JSON.stringify(topology.inventory!.loadBalancers!.map(lb => lb.probes))
    const outgoing = tracePacket(topology, outbound), incoming = tracePacket(topology, inbound)
    expect(outgoing).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'reachable' },
      haPorts: { forward: [{ selected: opnHaBackend('Secondary'), backendAddress: '10.0.1.5' }] } })
    expect(incoming).toMatchObject({ forward: { routing: 'reachable' }, reply: { routing: 'reachable' },
      loadBalancer: { selected: opnHaBackend('Secondary', 'Untrusted') } })
    expect(JSON.stringify(topology.inventory!.loadBalancers!.map(lb => lb.probes))).toBe(snapshot)
  })

  it('grades explicit original-identity packet requirements without treating an unknown or failed return as configured', () => {
    const topology = load()
    const evaluate = () => executePlatform({ contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [
        { id: 'forwarded-internet', kind: 'packet', packet: outbound, sourceAddress: '10.0.2.4', destinationAddress: '8.8.8.8', expectation: 'configured',
          requiredBackend: { ...opnHaBackend('Primary'), address: '10.0.1.4' } },
        { id: 'guest-public-service', kind: 'packet', packet: inbound, sourceAddress: '198.51.100.20', destinationAddress: '203.0.113.80', expectation: 'configured' },
      ] })
    expect(evaluate().assessments.map(assessment => assessment.outcome)).toEqual(['satisfied', 'satisfied'])
    topology.vnets[0].appliances[0].interfaceRouting!.routes.find(route => route.id === 'return-blackhole')!.enabled = true
    expect(evaluate().assessments[0].outcome).toBe('violated')
    topology.vnets[0].appliances.forEach(app => { app.interfaceRouting!.guestTranslation = 'unknown' })
    expect(evaluate().assessments.map(assessment => assessment.outcome)).toEqual(['not assessed', 'not assessed'])
  })

  it.each(['unknown-health', 'all-unhealthy', 'vm-failure', 'unknown-guest'] as const)('retains %s boundaries without a fabricated forwarding/session witness', (fault) => {
    const topology = load()
    if (fault === 'unknown-health' || fault === 'all-unhealthy') topology.inventory!.loadBalancers!.forEach((lb) => {
      lb.probes[0].health.forEach((state) => { state.status = fault === 'unknown-health' ? 'unknown' : 'unhealthy' })
    })
    if (fault === 'vm-failure') topology.vnets[0].appliances.forEach((app) => { app.simulatedVmFailure = true })
    if (fault === 'unknown-guest') topology.vnets[0].appliances.forEach((app) => { app.interfaceRouting!.guestTranslation = 'unknown' })
    for (const request of [outbound, inbound]) {
      const packet = tracePacket(parseAzNetTopology(topology), request)
      expect(packet.forward.routing).not.toBe('reachable')
      expect(packet.reply.session).toBeUndefined()
      expect(packet.delivery).toBe('not-assessed')
    }
  })
})
