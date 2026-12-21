import { describe, expect, it } from 'vitest'
import { createEmptyAzNetTopology } from './azure-net/model'
import type { Topology } from './model'
import { networkDetailBgpRelationships, networkDetailInternetPosture, networkDetailProjection } from './network-detail-projection'
import type { ApplicationReference, ApplicationService } from './application'
import { haLessonTopology } from './learning/ha-scenario'
import { arsNvaHaTopology } from '../tests/fixtures/ars-nva-ha'
import { simulateAzNet } from './azure-net/engine'

describe('network detail Internet configuration evidence', () => {
  const owner = { kind: 'vnet' as const, id: 'net' }
  function network() {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [{ id: 'net', name: 'Network', role: 'standalone', region: 'westeurope', prefixes: ['10.0.0.0/16'],
      subnets: [{ id: 'sub', name: 'Subnet', prefix: '10.0.1.0/24' }], gateways: [], appliances: [] }]
    return topology
  }
  it('retains explicit private, enabled and omitted legacy state without inventing workloads', () => {
    const topology = network()
    const project = () => networkDetailInternetPosture(topology, owner, 'sub')
    const before = structuredClone(topology)
    expect(project()).toMatchObject({ defaultOutbound: 'legacy', sources: [], nat: undefined })
    expect(topology).toEqual(before)
    topology.vnets[0].subnets[0].defaultOutboundAccess = false
    expect(project().defaultOutbound).toBe('disabled')
    topology.vnets[0].subnets[0].defaultOutboundAccess = true
    expect(project().defaultOutbound).toBe('enabled')
  })
  it('keeps NAT, per-IP PIP and protocol-specific LB candidates distinct, never using a frontend as SNAT', () => {
    const topology = network(), target = { workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip' }
    topology.inventory = { workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }], publicIps: [{ id: 'pip', name: 'PIP', sku: 'Standard' }],
      nics: [{ id: 'nic', name: 'NIC', owner, ipConfigurations: [{ id: 'ip', name: 'Primary', subnetId: 'sub', primary: true, publicIpId: 'pip' },
        { id: 'secondary', name: 'Secondary', subnetId: 'sub', primary: false }] }],
      natGateways: [{ id: 'nat', name: 'NAT', owner, sku: 'Standard', subnetIds: ['sub'], publicIpIds: ['pip'] }],
      loadBalancers: [{ id: 'lb', name: 'Public LB', sku: 'Standard', owner,
        frontends: [{ id: 'front', name: 'Frontend', kind: 'public', publicIpId: 'pip' }],
        pools: [{ id: 'pool', name: 'Pool', members: [target] }], rules: [], probes: [], inboundNatRules: [], outboundRules: [] }],
    }
    const project = () => networkDetailInternetPosture(topology, owner, 'sub')
    expect(project()).toMatchObject({ nat: { id: 'nat' }, sources: [
      { publicIp: { id: 'pip' }, tcp: [], udp: [] }, { publicIp: undefined, tcp: [], udp: [] },
    ] })
    const lb = topology.inventory.loadBalancers![0]
    lb.inboundNatRules.push({ id: 'inbound', name: 'Inbound only', frontendId: 'front', poolId: 'pool', target,
      protocol: 'tcp', frontendPort: 22, backendPort: 22 })
    expect(project().sources[0].tcp).toEqual([])
    lb.outboundRules.push({ id: 'out', name: 'TCP only', frontendIds: ['front'], poolId: 'pool', protocol: 'tcp' })
    expect(project().sources[0].tcp).toMatchObject([{ ruleId: 'out', primaryKnown: true }])
    expect(project().sources[0].udp).toEqual([])
    expect(project().sources[1].tcp).toEqual([])
    lb.rulesStatus = 'unknown'; lb.pools[0].membersStatus = 'unknown'
    expect(project().sources[0].tcp[0]).toMatchObject({ lb: { rulesStatus: 'unknown' }, pool: { membersStatus: 'unknown' } })
    topology.inventory.nics[0].owner = { kind: 'vnet', id: 'other' }
    expect(project().sources).toEqual([])
  })
  it('preserves unknown captured NAT and NSG associations alongside forced-tunnel UDR declarations', () => {
    const topology = network()
    Object.assign(topology.vnets[0].subnets[0], { defaultOutboundAccess: false, internetEgressStatus: 'unknown', routeTableId: 'forced' })
    topology.udrTables = [{ id: 'forced', name: 'Forced tunnel', disableBgpRoutePropagation: false,
      routes: [{ id: 'default', name: 'Firewall route', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true }] }]
    topology.inventory = { workloads: [], nics: [], publicIps: [], capture: { version: 1, configurationComplete: false, resourceIds: {} },
      nsgAssociations: [{ owner, target: { kind: 'subnet', id: 'sub' }, status: 'unknown' }] }
    const before = structuredClone(topology)
    expect(networkDetailInternetPosture(topology, owner, 'sub')).toMatchObject({
      defaultOutbound: 'disabled', captureIncomplete: true, natUnknown: true,
      table: { routes: [{ nextHopType: 'VirtualAppliance' }] }, nsgs: [{ binding: { status: 'unknown' }, nsg: undefined }],
    })
    expect(topology).toEqual(before)
  })
})

describe('network detail identity projection', () => {
  it('keeps configured BGP relationships during VM failure, without inventing availability or remote endpoints', () => {
    const topology = arsNvaHaTopology(), owner = { kind: 'vnet' as const, id: 'hub' }
    const relationships = () => networkDetailBgpRelationships(topology, owner, simulateAzNet(topology).nvaBgpPeers)
    expect(relationships()).toMatchObject([
      { applianceId: 'primary', routeServerId: 'ars', availability: 'available', peerState: 'available' },
      { applianceId: 'standby', routeServerId: 'ars', availability: 'available', peerState: 'available' },
    ])
    topology.vnets[0].appliances[0].simulatedVmFailure = true
    expect(relationships()[0]).toMatchObject({ applianceId: 'primary', availability: 'unavailable', peerState: 'vm-failed' })
    expect(networkDetailBgpRelationships(topology, owner)[0]).toMatchObject({ availability: 'unknown', peerState: undefined })
    delete topology.vnets[0].appliances[0].simulatedVmFailure
    topology.vnets[0].routeServer!.peerApplianceIds = ['standby', 'missing', 'remote-nva']
    expect(relationships().map(link => link.applianceId)).toEqual(['standby'])
    expect(networkDetailBgpRelationships(topology, { kind: 'vnet', id: 'remote' })).toEqual([])
  })

  it('projects declared probe health only through original NVA backend identities without mutating them', () => {
    const topology = haLessonTopology(true), lb = topology.inventory!.loadBalancers![0]
    lb.probes[0].health[0].status = 'unhealthy'
    lb.pools.push({ id: 'another-pool', name: 'Same original backend', members: [structuredClone(lb.pools[0].members[0])] })
    topology.vnets[0].appliances[1].name = topology.vnets[0].appliances[0].name
    const before = structuredClone(topology)
    const entities = networkDetailProjection(topology, { kind: 'vnet', id: 'hub' })
    expect(entities.find(entity => entity.kind === 'appliance' && entity.id === 'primary')!.backendHealth).toEqual([{
      loadBalancerId: 'transit-lb', loadBalancerName: 'Transit LB',
      probeId: 'transit-probe', probeName: 'Declared transit health', status: 'unhealthy',
    }])
    expect(entities.find(entity => entity.kind === 'appliance' && entity.id === 'standby')!.backendHealth).toMatchObject([{ status: 'healthy' }])
    expect(entities.find(entity => entity.kind === 'nic' && entity.id === 'primary-nic')!.backendHealth).toBeUndefined()
    expect(topology).toEqual(before)
  })

  it('keeps missing probe health unknown and ignores declarations for a different IP configuration or owner', () => {
    const topology = haLessonTopology(true), lb = topology.inventory!.loadBalancers![0]
    const original = structuredClone(lb.probes[0].health[0])
    lb.probes[0].health[0] = { target: { ...original.target, ipConfigurationId: 'other-ip' }, status: 'unhealthy' }
    const project = () => networkDetailProjection(topology, { kind: 'vnet', id: 'hub' })
      .find(entity => entity.kind === 'appliance' && entity.id === 'primary')!.backendHealth
    expect(project()).toMatchObject([{ status: 'unknown' }])
    lb.probes[0].health[0] = original
    expect(project()).toMatchObject([{ status: 'healthy' }])
    lb.owner = { kind: 'vnet', id: 'remote' }
    expect(project()).toEqual([])
  })

  it('uses explicit backing identity for multiple NICs in one subnet, without merging lookalike devices', () => {
    const topology = haLessonTopology()
    const hub = topology.vnets.find(vnet => vnet.id === 'hub')!
    const primary = hub.appliances.find(device => device.id === 'primary')!
    const nic = topology.inventory!.nics.find(nic => nic.id === 'primary-nic')!
    topology.inventory!.nics.push({
      ...structuredClone(nic), id: 'primary-extra-nic', name: 'Additional NIC',
      ipConfigurations: [{ ...nic.ipConfigurations[0], id: 'extra-ip', privateIp: '10.80.1.6' }],
    })
    topology.inventory!.workloads.find(workload => workload.id === 'primary-vm')!.nicIds.push('primary-extra-nic')
    hub.appliances.find(device => device.id === 'standby')!.name = primary.name
    const entities = networkDetailProjection(topology, { kind: 'vnet', id: 'hub' })
    expect(entities.find(entity => entity.kind === 'appliance' && entity.id === 'primary')).toMatchObject({
      nicIds: ['primary-nic', 'primary-extra-nic'], subnetIds: [primary.subnetId],
    })
    expect(entities.filter(entity => entity.kind === 'nic' && entity.backingDeviceId === 'primary').map(entity => entity.id))
      .toEqual(['primary-nic', 'primary-extra-nic'])
    expect(entities.find(entity => entity.kind === 'nic' && entity.id === 'standby-nic')!.backingDeviceId).toBe('standby')
  })

  it('separates the HA frontend placement from original backend identities without changing the model', () => {
    const topology = haLessonTopology(), before = structuredClone(topology)
    const lb = networkDetailProjection(topology, { kind: 'vnet', id: 'hub' }).find((entity) => entity.id === 'transit-lb')!
    expect(lb.label).toBe('Internal Standard Load Balancer')
    expect(lb.subnetIds).toEqual(['nva-subnet'])
    expect(lb.original).toBe(topology.inventory!.loadBalancers![0])
    expect(lb.loadBalancer!.frontends).toMatchObject([{ kind: 'private', address: '10.80.1.10', subnetId: 'nva-subnet' }])
    expect(lb.loadBalancer!.pools[0].members).toMatchObject([
      { workloadId: 'primary-vm', name: 'Preferred NVA', subnetId: 'nva-subnet', address: '10.80.1.4' },
      { workloadId: 'standby-vm', name: 'Standby NVA', subnetId: 'nva-subnet', address: '10.80.1.5' },
    ])
    expect(topology).toEqual(before)
  })

  it('retains multiple public/private frontends and explicitly unknown addresses and membership', () => {
    const topology = haLessonTopology(), original = topology.inventory!.loadBalancers![0]
    topology.inventory!.publicIps.push({ id: 'pip', name: 'Original public IP', address: '203.0.113.8' })
    original.frontends.push({ id: 'public', name: 'Public', kind: 'public', publicIpId: 'pip' },
      { id: 'unknown', name: 'Unresolved public', kind: 'public', publicIpId: 'missing' })
    original.pools[0].membersStatus = 'unknown'
    const project = () => networkDetailProjection(topology, { kind: 'vnet', id: 'hub' }).find((entity) => entity.id === original.id)!
    expect(project().label).toBe('Standard Load Balancer · internal and public frontends')
    expect(project().loadBalancer!.frontends).toMatchObject([
      { id: 'transit-vip', address: '10.80.1.10' }, { id: 'public', address: '203.0.113.8', publicIpId: 'pip' },
      { id: 'unknown', address: undefined, publicIpId: 'missing' },
    ])
    expect(project().loadBalancer!.pools[0].unknown).toBe(true)
    original.frontends = original.frontends.filter((frontend) => frontend.kind === 'public')
    expect(project().label).toBe('Public Standard Load Balancer')
    expect(project().subnetIds).toEqual([])
    original.frontends = []
    expect(project().label).toBe('Standard Load Balancer · frontend scope unknown')
  })
  it('attaches coexisting gateways only to their owning VNet GatewaySubnet without mutating originals', () => {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [
      { id: 'net', name: 'Network', role: 'hub', region: 'westeurope', prefixes: ['10.0.0.0/16'],
        subnets: [{ id: 'gateway', name: 'GatewaySubnet', prefix: '10.0.255.0/27' },
          { id: 'firewall', name: 'AzureFirewallSubnet', prefix: '10.0.1.0/26' }],
        gateways: [
          { id: 'vpn', name: 'VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true },
          { id: 'er', name: 'ER', kind: 'ExpressRoute', asn: 65515, enabled: false, bgpEnabled: true },
        ],
        appliances: [{ id: 'fw', name: 'Firewall', kind: 'azure-firewall', subnetId: 'firewall',
          privateIp: '10.0.1.4', enableIpForwarding: true, staticRoutes: [] }] },
      { id: 'other', name: 'Network', role: 'hub', region: 'westeurope', prefixes: ['10.1.0.0/16'],
        subnets: [{ id: 'other-gateway', name: 'GatewaySubnet', prefix: '10.1.255.0/27' }], gateways: [], appliances: [] },
    ]
    const owner = { kind: 'vnet' as const, id: 'net' }, before = structuredClone(topology)
    const entities = networkDetailProjection(topology, owner)
    for (const gateway of topology.vnets[0].gateways) {
      const entity = entities.find((entry) => entry.id === gateway.id)!
      expect(entity.subnetIds).toEqual(['gateway'])
      expect(entity.original).toBe(gateway)
      expect(entity.target).toEqual({ kind: 'gateway', id: gateway.id })
    }
    expect(entities.find((entity) => entity.id === 'fw')!.subnetIds).toEqual(['firewall'])
    expect(networkDetailProjection(topology, { kind: 'vnet', id: 'other' })).toEqual([])
    expect(topology).toEqual(before)
    topology.vnets[0].subnets = topology.vnets[0].subnets.filter((subnet) => subnet.id !== 'gateway')
    const withoutSubnet = structuredClone(topology)
    for (const gateway of networkDetailProjection(topology, owner).filter((entity) => entity.kind === 'gateway')) {
      expect(gateway.subnetIds).toEqual([])
    }
    expect(topology).toEqual(withoutSubnet)
  })

  it('bounds shared application graph traversal while retaining every reachable owner subnet through cycles', () => {
    const topology = createEmptyAzNetTopology(), owner = { kind: 'vnet' as const, id: 'net' }
    topology.vnets = [
      { id: 'net', name: 'Network', role: 'standalone', region: 'westeurope', prefixes: ['10.0.0.0/16'], gateways: [], appliances: [],
        subnets: [{ id: 'one', name: 'One', prefix: '10.0.1.0/24' }, { id: 'two', name: 'Two', prefix: '10.0.2.0/24' }] },
      { id: 'other', name: 'Other network', role: 'standalone', region: 'westeurope', prefixes: ['10.1.0.0/16'], gateways: [], appliances: [],
        subnets: [{ id: 'foreign', name: 'Foreign', prefix: '10.1.1.0/24' }] },
    ]
    const services: ApplicationService[] = [{ id: 'base', name: 'Base', kind: 'application-gateway', unsupportedFeatures: [], references: [
      { kind: 'subnet', owner, id: 'one' }, { kind: 'subnet', owner: { kind: 'vnet', id: 'other' }, id: 'foreign' },
      { kind: 'dns-profile', id: 'root' },
    ] }]
    let previous = ['base']
    for (let layer = 0; layer < 24; layer++) {
      const current = [`left-${layer}`, `right-${layer}`]
      for (const id of current) services.push({ id, name: id, kind: 'application-gateway', unsupportedFeatures: [],
        references: previous.map((id) => ({ kind: 'service' as const, id })) })
      previous = current
    }
    services.push({ id: 'cycle', name: 'Cycle', kind: 'application-gateway', unsupportedFeatures: [], references: [
      { kind: 'dns-profile', id: 'root' }, { kind: 'subnet', owner, id: 'two' },
    ] })
    topology.application = { version: 1, services, dnsProfiles: [{ id: 'root', name: 'Root', kind: 'traffic-manager', unsupportedFeatures: [],
      references: [...previous, 'cycle'].map((id) => ({ kind: 'service' as const, id })) }] }
    const applications = [...services, ...topology.application.dnsProfiles]
    let expansions = 0
    for (const application of applications) {
      const references: ApplicationReference[] = application.references
      Object.defineProperty(application, 'references', { get: () => {
        if (++expansions > applications.length ** 2) throw new Error('Shared graph expanded more than once per application root')
        return references
      } })
    }
    const entities = networkDetailProjection(topology, owner)
    expect(entities).toHaveLength(applications.length)
    for (const entity of entities) expect([...entity.subnetIds].sort()).toEqual(['one', 'two'])
    expect(expansions).toBeLessThanOrEqual(applications.length ** 2)
    expect(entities.find((entity) => entity.id === 'root')!.original).toBe(topology.application.dnsProfiles[0])
  })

  it('shares originals across explicit associations without inventing a gateway subnet or changing coordinates', () => {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [{ id: 'net', name: 'Network', role: 'standalone', region: 'westeurope', prefixes: ['10.0.0.0/16'], x: 123, y: 456,
      subnets: [{ id: 'one', name: 'One', prefix: '10.0.1.0/24', privateEndpoints: [{ id: 'pe', name: 'Private service', ipAddress: '10.0.1.9', serviceName: 'storage' }] },
        { id: 'two', name: 'Two', prefix: '10.0.2.0/24' }],
      gateways: [{ id: 'gw', name: 'VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true }],
      routeServer: { id: 'ars', name: 'ARS', subnetId: 'two', enabled: true, branchToBranchTraffic: false, hubRoutingPreference: 'ASPath', peerApplianceIds: [] },
      appliances: [{ id: 'router', name: 'Router', kind: 'vnra', subnetId: 'one', privateIp: '10.0.1.8', enableIpForwarding: true, staticRoutes: [] }] }]
    const owner = { kind: 'vnet' as const, id: 'net' }
    topology.inventory = {
      workloads: [{ id: 'vm', name: 'Original VM', nicIds: ['nic'], backingDeviceId: 'router' }],
      nics: [{ id: 'nic', name: 'Original NIC', owner, ipConfigurations: [{ id: 'ip1', name: 'One', subnetId: 'one', privateIp: '10.0.1.4' }, { id: 'ip2', name: 'Two', subnetId: 'two', privateIp: '10.0.2.4' }] }],
      publicIps: [], natGateways: [{ id: 'nat', name: 'Original NAT', owner, sku: 'Standard', subnetIds: ['one', 'two'], publicIpIds: [] }],
      loadBalancers: [{ id: 'lb', name: 'Original LB', owner, sku: 'Standard', frontends: [{ id: 'front', name: 'Frontend', kind: 'private', subnetId: 'two' }],
        pools: [{ id: 'pool', name: 'Backends', members: [{ workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip1' }] }], probes: [], rules: [], inboundNatRules: [], outboundRules: [] }],
    }
    topology.application = { version: 1, services: [{ id: 'app', name: 'Application', kind: 'application-gateway', references: [
      { kind: 'workload', workloadId: 'vm', nicId: 'nic', ipConfigurationId: 'ip2' },
    ], unsupportedFeatures: [] }], dnsProfiles: [] }
    const before = structuredClone(topology)
    const entities = networkDetailProjection(topology, owner)
    expect(entities.find((entity) => entity.id === 'nic')).toMatchObject({ original: topology.inventory.nics[0], subnetIds: ['one', 'two'], workloadIds: ['vm'] })
    expect(entities.find((entity) => entity.id === 'nic')!.original).toBe(topology.inventory.nics[0])
    expect(entities.find((entity) => entity.id === 'nat')!.original).toBe(topology.inventory.natGateways![0])
    expect(entities.find((entity) => entity.id === 'gw')!.subnetIds).toEqual([])
    expect(entities.find((entity) => entity.id === 'ars')!.subnetIds).toEqual(['two'])
    expect(entities.find((entity) => entity.id === 'pe')!.subnetIds).toEqual(['one'])
    expect(entities.find((entity) => entity.id === 'router')!.workloadIds).toEqual(['vm'])
    expect(entities.find((entity) => entity.id === 'lb')!.subnetIds).toEqual(['two'])
    expect(entities.find((entity) => entity.id === 'app')!.subnetIds).toEqual(['two'])
    expect(topology).toEqual(before)
    topology.vnets[0].routeServer!.subnetId = undefined
    expect(networkDetailProjection(topology, owner).find((entity) => entity.id === 'ars')!.subnetIds).toEqual([])
  })

  it('scopes VWAN inventory by original owner, not matching names, prefixes or unrelated workload references', () => {
    const owner = { kind: 'spoke' as const, id: 'net' }, other = { kind: 'spoke' as const, id: 'other' }
    const topology: Topology = { version: 1, name: 'WAN', hubs: [], sites: [], connections: [], siteLinks: [],
      spokes: [{ id: 'net', name: 'Same', prefixes: ['10.0.0.0/16'] }, { id: 'other', name: 'Same', prefixes: ['10.0.0.0/16'] }],
      inventory: { workloads: [{ id: 'vm', name: 'VM', nicIds: ['remote'] }], publicIps: [],
        nics: [{ id: 'remote', name: 'NIC', owner: other, ipConfigurations: [{ id: 'ip', name: 'IP', subnetId: 'sub', privateIp: '10.0.1.4' }] }],
        natGateways: [{ id: 'nat', name: 'NAT', owner: other, sku: 'Standard', subnetIds: ['sub'], publicIpIds: [] }] },
      application: { version: 1, services: [{ id: 'app', name: 'App', kind: 'application-gateway', references: [
        { kind: 'workload', workloadId: 'vm', nicId: 'remote', ipConfigurationId: 'ip' },
      ], unsupportedFeatures: [] }], dnsProfiles: [] },
    }
    expect(networkDetailProjection(topology, owner)).toEqual([])
    expect(networkDetailProjection(topology, other).map((entity) => entity.id)).toEqual(['remote', 'nat', 'app'])
    expect(topology.spokes[0].subnets).toBeUndefined()
  })

  it('keeps explicitly hosted VWAN NVAs at network level even when a peer address falls within a declared subnet', () => {
    const topology: Topology = { version: 1, name: 'WAN', hubs: [], siteLinks: [],
      spokes: [{ id: 'net', name: 'Network', prefixes: ['10.0.0.0/16'], subnets: [{ id: 'sub', name: 'Subnet', prefix: '10.0.1.0/24' }] }],
      sites: [{ id: 'nva', name: 'Original NVA', asn: 65001, role: 'spoke-nva', prefixes: [] }],
      connections: [{ id: 'connection', name: 'Attachment', siteId: 'nva', spokeId: 'net', hubId: 'hub', transport: 'SpokeNVA',
        peerIp: '10.0.1.4', enabled: true, learnSiteRoutes: true, inbound: [], outbound: [] }],
    }
    const [entity] = networkDetailProjection(topology, { kind: 'spoke', id: 'net' })
    expect(entity.original).toBe(topology.sites[0])
    expect(entity.target).toEqual({ kind: 'site', id: 'nva' })
    expect(entity.addresses).toEqual(['10.0.1.4'])
    expect(entity.subnetIds).toEqual([])
  })
})
