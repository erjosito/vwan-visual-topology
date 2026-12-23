import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { executePlatform } from '../src/platform/service'
import type { PacketRequirement, PlatformRequest } from '../src/platform/contract'
import { PlatformJobs } from './jobs'
import { overlappingVnets, overlapEndpoint } from '../tests/fixtures/overlapping-vnets'
import { composedNat, composedNatRequest } from '../tests/fixtures/composed-nat'
import { privateLinkTopology, privateLinkRequest } from '../tests/fixtures/private-link'
import { hybridCapstoneTopology } from '../src/learning/hybrid-capstone-scenario'

const compiled = createRequire(import.meta.url)('../platform-dist/service.cjs') as { executePlatform: typeof executePlatform }
function input(): PlatformRequest {
  const topology = createEmptyAzNetTopology(), owner = { kind: 'vnet' as const, id: 'network' }
  const backend = { workloadId: 'server', nicId: 'server-nic', ipConfigurationId: 'server-ip' }
  topology.vnets = [{ id: 'network', name: 'Network', role: 'standalone', region: 'westeurope', prefixes: ['10.1.0.0/16'],
    subnets: [{ id: 'app', name: 'App', prefix: '10.1.1.0/24', defaultOutboundAccess: false },
      { id: 'front', name: 'Frontend', prefix: '10.1.2.0/24', defaultOutboundAccess: false }], gateways: [], appliances: [] }]
  topology.inventory = { publicIps: [], workloads: [{ id: 'server', name: 'Server', nicIds: ['server-nic'] }, { id: 'client', name: 'Client', nicIds: ['client-nic'] }],
    nics: [{ id: 'server-nic', name: 'Server NIC', owner, ipConfigurations: [{ id: 'server-ip', name: 'Primary', subnetId: 'app', privateIp: '10.1.1.4', primary: true }] },
      { id: 'client-nic', name: 'Client NIC', owner, ipConfigurations: [{ id: 'client-ip', name: 'Primary', subnetId: 'front', privateIp: '10.1.2.5', primary: true }] }],
    networkSecurityGroups: [{ id: 'nsg', name: 'Backend NSG', rules: [] }],
    nsgAssociations: [{ owner, target: { kind: 'nic', id: 'server-nic' }, nsgId: 'nsg' }],
    loadBalancers: [{ id: 'lb', name: 'Internal LB', sku: 'Standard', owner,
      frontends: [{ id: 'frontend', name: 'Frontend', kind: 'private', subnetId: 'front', privateIp: '10.1.2.10' }],
      pools: [{ id: 'pool', name: 'Servers', members: [backend] }],
      probes: [{ id: 'probe', name: 'Probe', protocol: 'tcp', port: 8080, health: [] }],
      rules: [{ id: 'rule', name: 'Web', frontendId: 'frontend', poolId: 'pool', probeId: 'probe', protocol: 'tcp', frontendPort: 443, backendPort: 8443 }],
      inboundNatRules: [], outboundRules: [] }] }
  return { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements: [{
    id: 'configured-service', kind: 'packet', sourceAddress: '10.1.2.5', destinationAddress: '10.1.2.10', expectation: 'configured',
    requiredBackend: { ...backend, address: '10.1.1.4' },
    packet: { source: { kind: 'workload', workloadId: 'client', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
      target: { kind: 'load-balancer', loadBalancerId: 'lb', frontendId: 'frontend' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 },
  }] }
}
const topology = (request: PlatformRequest) => {
  return request.document.topology
}
const goal = (request: PlatformRequest) => request.requirements![0] as PacketRequirement
const outcome = (request: PlatformRequest) => executePlatform(request).assessments[0]?.outcome
const healthy = (request: PlatformRequest) => {
  const lb = topology(request).inventory!.loadBalancers![0]
  lb.probes[0].health = [{ target: lb.pools[0].members[0], status: 'healthy' }]
}

describe('bounded original packet configuration rubrics', () => {
  it('preserves explicit site tuples through source, compiled and worker execution without certifying unknown filtering', async () => {
    const packet: NonNullable<PlatformRequest['packet']> = {
      source: { kind: 'site-host', siteId: 'branch', address: '172.22.1.10' },
      target: { kind: 'site-host', siteId: 'datacenter', address: '172.21.1.10' },
      protocol: 'tcp', sourcePort: 1025, destinationPort: 443,
    }
    const request: PlatformRequest = { contractVersion: 2, operation: 'simulate',
      document: { mode: 'full', topology: hybridCapstoneTopology(true, true, true) }, packet }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.packet?.forward.routing).toBe('reachable')
    expect(result.packet?.forward.tuple).toMatchObject({ sourceAddress: '172.22.1.10', destinationAddress: '172.21.1.10',
      sourcePort: 1025, destinationPort: 443 })
    expect(compiled.executePlatform(request)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(request)).toEqual(result) } finally { jobs.close() }
    request.operation = 'evaluate'
    request.requirements = [{ id: 'site-filtering-unknown', kind: 'packet', packet,
      sourceAddress: '172.22.1.10', destinationAddress: '172.21.1.10', expectation: 'configured' }]
    delete request.packet
    expect(outcome(request)).toBe('not assessed')
  })
  it('accepts typed hypothetical subnet probes consistently without certifying a configured workload', async () => {
    const request = input()
    request.operation = 'simulate'
    request.requirements = []
    request.packet = { source: { kind: 'subnet-host', owner: { kind: 'vnet', id: 'network' }, subnetId: 'front', address: '10.1.2.6' },
      target: { kind: 'workload', workloadId: 'server', nicId: 'server-nic', ipConfigurationId: 'server-ip' },
      protocol: 'tcp', sourcePort: 49152, destinationPort: 443 }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.packet?.forward.routing).toBe('reachable')
    expect(result.packet?.nsg?.forward.outcome).toBe('not-assessed')
    expect(result.packet?.delivery).toBe('not-assessed')
    expect(compiled.executePlatform(request)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(request)).toEqual(result) } finally { jobs.close() }
    request.operation = 'evaluate'
    request.requirements = [{ id: 'assumed-not-configured', kind: 'packet', packet: request.packet,
      sourceAddress: '10.1.2.6', destinationAddress: '10.1.1.4', expectation: 'configured' }]
    delete request.packet
    expect(outcome(request)).toBe('not assessed')
  })
  it('preserves original Private Link associations, approval unknowns and blocked connections in all execution surfaces', async () => {
    const network = privateLinkTopology()
    const request: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: network },
      requirements: ['a', 'b'].map((id) => ({ id: `private-service-${id}`, kind: 'packet',
        sourceAddress: '100.64.1.4', destinationAddress: '100.64.2.10', expectation: 'configured',
        requiredBackend: { workloadId: 'provider-vm', nicId: 'provider-nic', ipConfigurationId: 'provider-ip', address: '10.91.3.4' },
        packet: privateLinkRequest(id) })) }
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      for (const state of ['approved', 'pending', 'unknown'] as const) {
        network.inventory!.privateEndpointConnections![0].state = state
        const result = executePlatform(request)
        expect(result.errors).toEqual([])
        expect(result.assessments.map((assessment) => assessment.outcome))
          .toEqual([state === 'approved' ? 'satisfied' : state === 'pending' ? 'violated' : 'not assessed', 'satisfied'])
        expect(compiled.executePlatform(request)).toEqual(result)
        expect(await jobs.run(request)).toEqual(result)
      }
    } finally { jobs.close() }
  })
  it('preserves composed translations and negative return controls in source, compiled and isolated execution', async () => {
    const network = composedNat()
    const request: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: network },
      requirements: [{ id: 'private-chain', kind: 'packet', sourceAddress: '10.90.1.4', destinationAddress: '10.90.4.4',
        expectation: 'configured', packet: composedNatRequest }] }
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try {
      for (const broken of [false, true]) {
        if (broken) network.vnets[0].appliances[1].staticRoutes.push({ id: 'discard-return', prefix: '10.90.2.0/24', nextHopKind: 'drop', enabled: true })
        const result = executePlatform(request)
        expect(result.errors).toEqual([])
        expect(result.assessments[0].outcome).toBe(broken ? 'violated' : 'satisfied')
        expect(compiled.executePlatform(request)).toEqual(result)
        expect(await jobs.run(request)).toEqual(result)
      }
    } finally { jobs.close() }
  })
  it('grades overlapping endpoints by original network and preserves that binding in compiled and isolated execution', async () => {
    const network = overlappingVnets()
    const request: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: network },
      requirements: ['a', 'b'].flatMap((id): PacketRequirement[] => [
        { id: `local-${id}`, kind: 'packet', sourceAddress: '100.64.1.4', destinationAddress: '100.64.2.4', expectation: 'configured',
          packet: { source: overlapEndpoint(id), target: overlapEndpoint(id, 'server'), protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } },
        { id: `remote-${id}`, kind: 'packet', sourceAddress: '100.64.1.4', destinationAddress: '100.64.2.4', expectation: 'configured',
          packet: { source: overlapEndpoint(id), target: overlapEndpoint(id === 'a' ? 'b' : 'a', 'server'), protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } },
      ]) }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.assessments.map((assessment) => assessment.outcome)).toEqual(['satisfied', 'violated', 'satisfied', 'violated'])
    expect(compiled.executePlatform(request)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(request)).toEqual(result) } finally { jobs.close() }
  })

  it('retains metadata-only packet grading but never certifies unqualified ARS summary routing', () => {
    const request = input()
    healthy(request)
    const network = topology(request).vnets[0]
    network.bgpCommunities = { virtualNetworkCommunity: '12076:20001' }
    expect(outcome(request)).toBe('satisfied')
    network.subnets.push({ id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.1.254.0/26' })
    network.appliances.push({ id: 'nva', name: 'BGP NVA', kind: 'nva-vm', subnetId: 'app', privateIp: '10.1.1.20',
      enableIpForwarding: true, staticRoutes: [], bgpEnabled: true, asn: 65002 })
    network.routeServer = { id: 'ars', name: 'ARS', subnetId: 'ars-subnet', enabled: true,
      branchToBranchTraffic: true, peerApplianceIds: ['nva'], hubRoutingPreference: 'ASPath' }
    network.summarizedGatewayPrefixes = ['10.0.0.0/8']
    expect(outcome(request)).toBe('not assessed')
    goal(request).expectation = 'blocked'
    expect(outcome(request)).toBe('not assessed')
  })
  it('does not certify delivery or isolation for overlapping shared-transit destinations', () => {
    const network = overlappingVnets()
    network.vwanHubs.push({ id: 'hub', name: 'Shared transit', preference: 'ExpressRoute', routingIntent: { private: false, internet: false } })
    for (const vnet of network.vnets) vnet.vwanHubAttachment = { hubId: 'hub', enabled: true }
    network.vnets.push({ id: 'transit', name: 'Transit client network', role: 'standalone', region: 'westeurope', prefixes: ['10.80.0.0/16'],
      subnets: [{ id: 'transit-app', name: 'Client', prefix: '10.80.1.0/24' }], gateways: [], appliances: [],
      vwanHubAttachment: { hubId: 'hub', enabled: true } })
    network.inventory!.workloads.push({ id: 'transit-client', name: 'Transit client', nicIds: ['transit-client-nic'] })
    network.inventory!.nics.push({ id: 'transit-client-nic', name: 'Transit NIC', owner: { kind: 'vnet', id: 'transit' },
      ipConfigurations: [{ id: 'transit-client-ip', name: 'Primary', subnetId: 'transit-app', privateIp: '10.80.1.4' }] })
    const request: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: network },
      requirements: ['configured', 'blocked'].map((expectation): PacketRequirement => ({
        id: expectation, kind: 'packet', sourceAddress: '10.80.1.4', destinationAddress: '100.64.2.4',
        expectation: expectation === 'configured' ? 'configured' : 'blocked',
        packet: { source: overlapEndpoint('transit'), target: overlapEndpoint('a', 'server'), protocol: 'tcp', sourcePort: 49152, destinationPort: 443 },
      })) }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.assessments.map((assessment) => assessment.outcome)).toEqual(['not assessed', 'not assessed'])
    expect(compiled.executePlatform(request)).toEqual(result)
  })
  it('never grades unknown health as a configured service or verified isolation, then checks independent probe denial', () => {
    const request = input()
    expect(outcome(request)).toBe('not assessed')
    goal(request).expectation = 'blocked'
    expect(outcome(request)).toBe('not assessed')
    healthy(request); goal(request).expectation = 'configured'
    expect(outcome(request)).toBe('satisfied')
    topology(request).inventory!.networkSecurityGroups![0].rules.push({ id: 'deny-probe', name: 'DenyProbe', priority: 100,
      direction: 'inbound', action: 'deny', protocol: 'tcp', sources: ['AzureLoadBalancer'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['8080'] })
    expect(outcome(request)).toBe('violated')
    goal(request).expectation = 'blocked'
    expect(outcome(request)).toBe('satisfied')
  })

  it('pins original endpoint/backend addresses and distinguishes a return black hole from a blocked initiation', () => {
    const request = input(); healthy(request)
    topology(request).inventory!.nics[0].ipConfigurations[0].privateIp = '10.1.1.6'
    expect(outcome(request)).toBe('not assessed')
    topology(request).inventory!.nics[0].ipConfigurations[0].privateIp = '10.1.1.4'
    topology(request).vnets[0].subnets[0].routeTableId = 'drop'
    topology(request).udrTables.push({ id: 'drop', name: 'Drop response', disableBgpRoutePropagation: false,
      routes: [{ id: 'client', name: 'Client', prefix: '10.1.2.5/32', nextHopType: 'None', enabled: true }] })
    expect(outcome(request)).toBe('violated')
    goal(request).expectation = 'blocked'
    expect(outcome(request)).toBe('violated')
    goal(request).sourceAddress = '10.1.2.6'
    expect(outcome(request)).toBe('not assessed')
  })

  it('requires explicit supported egress and preserves unknown allocation instead of awarding an outbound pass', () => {
    const request = input(), requirement = goal(request)
    delete requirement.requiredBackend
    requirement.packet.target = { kind: 'external', address: '8.8.8.8' }; requirement.destinationAddress = '8.8.8.8'
    expect(outcome(request)).toBe('violated')
    const inventory = topology(request).inventory!
    inventory.publicIps.push({ id: 'public', name: 'NAT public', sku: 'Standard', allocation: 'Static' })
    inventory.natGateways = [{ id: 'nat', name: 'NAT Gateway', sku: 'Standard', owner: { kind: 'vnet', id: 'network' }, subnetIds: ['front'], publicIpIds: ['public'] }]
    expect(outcome(request)).toBe('not assessed')
    inventory.publicIps[0].address = '20.40.50.60'
    expect(outcome(request)).toBe('satisfied')
    expect(executePlatform(request).assessments[0].reasons.join(' ')).toContain('not observed connectivity')
  })

  it('rejects unsupported readiness fields and keeps configuration evidence identical in source, Node and isolated jobs', async () => {
    const request = input(); healthy(request)
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(compiled.executePlatform(request)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(request)).toEqual(result) } finally { jobs.close() }
    expect(executePlatform({ ...request, requirements: [{ ...goal(request), certifyListener: true }] }).status).toBe('invalid')
  })

  it('keeps incomplete captured service scope unassessed in source, Node and isolated jobs', async () => {
    const request = input(); healthy(request)
    topology(request).inventory!.capture = { version: 1, configurationComplete: false, resourceIds: {} }
    request.requirements!.push({ ...goal(request), id: 'missing-capture-is-not-isolation', expectation: 'blocked' })
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.assessments.map((assessment) => assessment.outcome)).toEqual(['not assessed', 'not assessed'])
    expect(compiled.executePlatform(request)).toEqual(result)
    const jobs = new PlatformJobs(resolve('platform-dist', 'worker.cjs'))
    try { expect(await jobs.run(request)).toEqual(result) } finally { jobs.close() }
  })
})
