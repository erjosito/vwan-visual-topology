import { failedWorkloadVm, loadBalancerOutboundCandidates, natGatewayForSubnet, sameInventoryOwner, workloadEndpointKey, type InventoryOwner, type InventoryTopology } from './inventory'
import type { ApplicationReference } from './application'
import type { AzNvaBgpPeer } from './azure-net/engine'
import { nvaInterfaces, type NvaInterfaceEvidence } from './azure-net/nva-interfaces'
import type { AzAppliance } from './azure-net/model'

export function networkDetailInternetPosture(topology: InventoryTopology, owner: InventoryOwner, subnetId: string) {
  const inventory = topology.inventory
  const subnet = topology.version === 2 && owner.kind === 'vnet'
    ? topology.vnets.find(vnet => vnet.id === owner.id)?.subnets.find(subnet => subnet.id === subnetId) : undefined
  const sources = (inventory?.nics ?? []).filter(nic => sameInventoryOwner(nic.owner, owner)).flatMap(nic =>
    nic.ipConfigurations.filter(config => config.subnetId === subnetId).map(config => {
      const workload = inventory?.workloads.find(workload => workload.nicIds.includes(nic.id))
      const target = workload && { workloadId: workload.id, nicId: nic.id, ipConfigurationId: config.id }
      return {
        nic, config, workload,
        publicIp: inventory?.publicIps.find(ip => ip.id === config.publicIpId),
        tcp: target ? loadBalancerOutboundCandidates(topology, target, 'tcp') : [],
        udp: target ? loadBalancerOutboundCandidates(topology, target, 'udp') : [],
      }
    }))
  const table = topology.version === 2 ? topology.udrTables.find(table => table.id === subnet?.routeTableId) : undefined
  const defaultOutbound: 'not-modeled' | 'disabled' | 'enabled' | 'legacy' = !subnet ? 'not-modeled'
    : subnet.defaultOutboundAccess === false ? 'disabled' : subnet.defaultOutboundAccess === true ? 'enabled' : 'legacy'
  return {
    defaultOutbound,
    nat: natGatewayForSubnet(topology, owner, subnetId),
    natUnknown: subnet?.internetEgressStatus === 'unknown',
    captureIncomplete: inventory?.capture?.configurationComplete === false,
    sources,
    routeTableId: subnet?.routeTableId,
    table,
    nsgs: (inventory?.nsgAssociations ?? []).filter(binding => sameInventoryOwner(binding.owner, owner)
      && (binding.target.kind === 'subnet' ? binding.target.id === subnetId : sources.some(source => source.nic.id === binding.target.id)))
      .map(binding => ({ binding, nsg: inventory?.networkSecurityGroups?.find(nsg => nsg.id === binding.nsgId) })),
  }
}

export interface DetailBgpRelationship {
  applianceId: string
  routeServerId: string
  label: string
  availability: 'available' | 'unavailable' | 'unknown'
  peerState?: AzNvaBgpPeer['state']
}

export function networkDetailBgpRelationships(topology: InventoryTopology, owner: InventoryOwner,
  peers?: Record<string, AzNvaBgpPeer[]>): DetailBgpRelationship[] {
  if (topology.version !== 2 || owner.kind !== 'vnet') return []
  const vnet = topology.vnets.find(vnet => vnet.id === owner.id)
  const ars = vnet?.routeServer
  if (!ars) return []
  return (vnet.appliances ?? []).filter(app => app.kind === 'nva-vm' && ars.peerApplianceIds.includes(app.id)).map(app => {
    const peer = peers?.[app.id]?.find(peer => peer.routeServerId === ars.id
      && peer.routeServerVnetId === vnet.id && peer.applianceVnetId === vnet.id)
    return {
      applianceId: app.id, routeServerId: ars.id, label: `${app.name} (${app.id}) - ${ars.name} (${ars.id})`,
      availability: peer ? peer.state === 'available' ? 'available' : 'unavailable' : 'unknown',
      peerState: peer?.state,
    }
  })
}

export type DetailTarget =
  | { kind: 'network' | 'subnet' | 'appliance' | 'gateway' | 'route-server' | 'site'; id: string }

export interface DetailEntity {
  nvaInterfaces?: NvaInterfaceEvidence[]
  nvaRouting?: AzAppliance['interfaceRouting']
  nvaSnat?: import('./inventory').RouterSnatPolicy
  nvaDnat?: import('./inventory').RouterDnatPolicy
  id: string
  name: string
  kind: 'nic' | 'appliance' | 'gateway' | 'route-server' | 'nat' | 'load-balancer' | 'private-endpoint' | 'application'
  label: string
  subnetIds: string[]
  addresses: string[]
  subnetAddresses?: { subnetId: string; address: string }[]
  workloadIds: string[]
  backingDeviceId?: string
  simulatedVmFailure?: boolean
  nicIds?: string[]
  lbMemberships?: { id: string; name: string; poolId: string; ipConfigurationId: string }[]
  target?: DetailTarget
  original: object
  backendHealth?: {
    loadBalancerId: string
    loadBalancerName: string
    probeId: string
    probeName: string
    status: 'healthy' | 'unhealthy' | 'unknown'
    simulated?: boolean
  }[]
  loadBalancer?: {
    rules: { id: string; kind: 'HA ports' | 'Inbound NAT' | 'Outbound SNAT' | 'Service rule'; floating?: boolean }[]
    frontends: { id: string; name: string; kind: 'private' | 'public'; address?: string; subnetId?: string; publicIpId?: string }[]
    pools: { id: string; name: string; unknown: boolean; members: { key: string; workloadId: string; name: string; nicId: string; ipConfigurationId: string; subnetId?: string; address?: string }[] }[]
  }
}

/** Project declared references, including gateways hosted in their VNet's existing GatewaySubnet. */
export function networkDetailProjection(topology: InventoryTopology, owner: InventoryOwner): DetailEntity[] {
  const inventory = topology.inventory
  const nics = (inventory?.nics ?? []).filter((nic) => sameInventoryOwner(nic.owner, owner))
  const workloads = inventory?.workloads ?? []
  const vnet = topology.version === 2 && owner.kind === 'vnet' ? topology.vnets.find((entry) => entry.id === owner.id) : undefined
  const entities: DetailEntity[] = nics.map((nic) => ({
    id: nic.id, name: nic.name, kind: 'nic', label: 'NIC',
    subnetIds: [...new Set(nic.ipConfigurations.map((config) => config.subnetId))],
    addresses: nic.ipConfigurations.flatMap((config) => config.privateIp ? [config.privateIp] : []),
    subnetAddresses: nic.ipConfigurations.flatMap((config) => config.privateIp ? [{ subnetId: config.subnetId, address: config.privateIp }] : []),
    workloadIds: workloads.filter((workload) => workload.nicIds.includes(nic.id)).map((workload) => workload.id),
    lbMemberships: (inventory?.loadBalancers ?? []).filter((lb) => sameInventoryOwner(lb.owner, owner)).flatMap((lb) =>
      lb.pools.flatMap((pool) => pool.members.filter((member) => member.nicId === nic.id
        && workloads.some((workload) => workload.id === member.workloadId && workload.nicIds.includes(nic.id)))
        .map((member) => ({ id: lb.id, name: lb.name, poolId: pool.id, ipConfigurationId: member.ipConfigurationId })))),
    original: nic,
  }))
  if (topology.version === 1 && owner.kind === 'spoke') {
    const siteIds = new Set(topology.connections.filter((connection) => connection.transport === 'SpokeNVA' && connection.spokeId === owner.id).map((connection) => connection.siteId))
    for (const site of topology.sites.filter((site) => siteIds.has(site.id))) entities.push({
      id: site.id, name: site.name, kind: 'appliance', label: 'NVA', subnetIds: [],
      addresses: [...new Set(topology.connections.filter((connection) => connection.transport === 'SpokeNVA' && connection.spokeId === owner.id && connection.siteId === site.id)
        .flatMap((connection) => connection.peerIp ? [connection.peerIp] : []))],
      workloadIds: workloads.filter((workload) => workload.backingDeviceId === site.id).map((workload) => workload.id),
      target: { kind: 'site', id: site.id }, original: site,
    })
  }
  for (const device of vnet?.appliances ?? []) entities.push({
    id: device.id, name: device.name, kind: 'appliance',
    label: device.kind === 'vnra' ? 'Managed VNRA' : device.kind === 'azure-firewall' ? 'Azure Firewall' : 'NVA',
    subnetIds: [device.subnetId], addresses: [device.privateIp],
    workloadIds: workloads.filter((workload) => workload.backingDeviceId === device.id).map((workload) => workload.id),
    target: { kind: 'appliance', id: device.id }, original: device,
    simulatedVmFailure: device.simulatedVmFailure,
  })
  const gatewaySubnet = vnet?.subnets.find((subnet) => subnet.name === 'GatewaySubnet')
  for (const gateway of vnet?.gateways ?? []) entities.push({
    id: gateway.id, name: gateway.name, kind: 'gateway', label: gateway.kind === 'Vpn' ? 'VPN Gateway' : 'ExpressRoute Gateway',
    subnetIds: gatewaySubnet ? [gatewaySubnet.id] : [], addresses: [], workloadIds: [], target: { kind: 'gateway', id: gateway.id }, original: gateway,
  })
  if (vnet?.routeServer) {
    const server = vnet.routeServer
    entities.push({ id: server.id, name: server.name, kind: 'route-server', label: 'Azure Route Server',
      subnetIds: server.subnetId ? [server.subnetId] : [], addresses: [], workloadIds: [],
      target: { kind: 'route-server', id: server.id }, original: server })
  }
  for (const subnet of vnet?.subnets ?? []) for (const endpoint of subnet.privateEndpoints ?? []) entities.push({
    id: endpoint.id, name: endpoint.name, kind: 'private-endpoint', label: 'Private endpoint',
    subnetIds: [subnet.id], addresses: [endpoint.ipAddress, endpoint.serviceName], workloadIds: [], original: endpoint,
  })
  for (const nat of inventory?.natGateways ?? []) if (sameInventoryOwner(nat.owner, owner)) entities.push({
    id: nat.id, name: nat.name, kind: 'nat', label: 'NAT Gateway', subnetIds: nat.subnetIds, addresses: [], workloadIds: [], original: nat,
  })
  const memberSubnets = (ref: { workloadId: string; nicId: string; ipConfigurationId: string }) =>
    workloads.find((workload) => workload.id === ref.workloadId)?.nicIds.includes(ref.nicId)
      ? nics.find((nic) => nic.id === ref.nicId)?.ipConfigurations.filter((config) => config.id === ref.ipConfigurationId).map((config) => config.subnetId) ?? [] : []
  for (const lb of inventory?.loadBalancers ?? []) if (sameInventoryOwner(lb.owner, owner)) entities.push({
    id: lb.id, name: lb.name, kind: 'load-balancer',
    label: !lb.frontends.length ? 'Standard Load Balancer · frontend scope unknown'
      : lb.frontends.every((frontend) => frontend.kind === 'private') ? 'Internal Standard Load Balancer'
        : lb.frontends.every((frontend) => frontend.kind === 'public') ? 'Public Standard Load Balancer' : 'Standard Load Balancer · internal and public frontends',
    subnetIds: [...new Set(lb.frontends.flatMap((frontend) => frontend.kind === 'private' ? [frontend.subnetId] : []))],
    addresses: [], workloadIds: [], original: lb,
    loadBalancer: {
      rules: [...lb.rules.map((rule) => ({ id: rule.id, kind: rule.haPorts ? 'HA ports' as const : 'Service rule' as const, floating: rule.floatingIp === true })),
        ...lb.inboundNatRules.map((rule) => ({ id: rule.id, kind: 'Inbound NAT' as const })),
        ...lb.outboundRules.map((rule) => ({ id: rule.id, kind: 'Outbound SNAT' as const }))],
      frontends: lb.frontends.map((frontend) => frontend.kind === 'private'
        ? { ...frontend, address: frontend.privateIp }
        : { ...frontend, address: inventory?.publicIps.find((ip) => ip.id === frontend.publicIpId)?.address }),
      pools: lb.pools.map((pool) => ({ id: pool.id, name: pool.name, unknown: pool.membersStatus === 'unknown',
        members: pool.members.map((ref) => {
          const workload = workloads.find((workload) => workload.id === ref.workloadId)
          const config = workload?.nicIds.includes(ref.nicId)
            ? nics.find((nic) => nic.id === ref.nicId)?.ipConfigurations.find((config) => config.id === ref.ipConfigurationId) : undefined
          return { ...ref, key: JSON.stringify([ref.workloadId, ref.nicId, ref.ipConfigurationId]),
            name: vnet?.appliances.find((device) => device.id === workload?.backingDeviceId)?.name ?? workload?.name ?? ref.workloadId,
            subnetId: config?.subnetId, address: config?.privateIp }
        }),
      })),
    },
  })
  const applications = [...(topology.application?.services ?? []), ...(topology.application?.dnsProfiles ?? [])]
  const applicationsById = new Map(applications.map((application) => [application.id, application]))
  const referenceSubnets = (ref: ApplicationReference): string[] => {
    if (ref.kind === 'subnet') return sameInventoryOwner(ref.owner, owner) ? [ref.id] : []
    if (ref.kind === 'workload') return memberSubnets(ref)
    if (ref.kind === 'public-ip') return [...new Set(nics.flatMap((nic) =>
      nic.ipConfigurations.filter((config) => config.publicIpId === ref.id).map((config) => config.subnetId)))]
    if (ref.kind === 'load-balancer-frontend' || ref.kind === 'load-balancer-pool') {
      const lb = inventory?.loadBalancers?.find((lb) => lb.id === ref.loadBalancerId && sameInventoryOwner(lb.owner, owner))
      if (ref.kind === 'load-balancer-pool') return lb?.pools.find((pool) => pool.id === ref.id)?.members.flatMap(memberSubnets) ?? []
      const frontend = lb?.frontends.find((frontend) => frontend.id === ref.id)
      return frontend?.kind === 'private' ? [frontend.subnetId] : []
    }
    return []
  }
  for (const application of applications) {
    const subnets = new Set<string>(), seen = new Set([application.id])
    const pending = [...application.references].reverse()
    // Visit shared services once per root, including cycles, rather than once per path through a DAG.
    while (pending.length) {
      const ref = pending.pop()!
      if (ref.kind === 'service' || ref.kind === 'dns-profile') {
        if (seen.has(ref.id)) continue
        seen.add(ref.id)
        const references = applicationsById.get(ref.id)?.references ?? []
        for (let index = references.length - 1; index >= 0; index--) pending.push(references[index])
      } else for (const subnetId of referenceSubnets(ref)) subnets.add(subnetId)
    }
    const subnetIds = [...subnets]
    if (subnetIds.length || ('owner' in application && application.owner && sameInventoryOwner(application.owner, owner))) entities.push({
      id: application.id, name: application.name, kind: 'application', label: 'Application reference',
      subnetIds, addresses: [], workloadIds: [], original: application,
    })
  }
  for (const entity of entities.filter(entity => entity.kind === 'appliance')) {
    const app = vnet?.appliances.find(app => app.id === entity.id)
    if (app?.interfaceRouting && topology.version === 2 && vnet) {
      entity.nvaRouting = app.interfaceRouting
      entity.nvaSnat = topology.inventory?.routerSnatPolicies?.find(policy => policy.owner.kind === 'appliance' && policy.owner.id === app.id)
      entity.nvaDnat = topology.inventory?.routerDnatPolicies?.find(policy => policy.owner.kind === 'appliance' && policy.owner.id === app.id)
      for (const ref of nvaInterfaces(topology, vnet, app)) {
        const nicEntity = entities.find(entry => entry.kind === 'nic' && entry.id === ref.nicId)
        if (nicEntity) (nicEntity.nvaInterfaces ??= []).push(ref)
      }
    }
    const backingWorkloads = workloads.filter(workload => entity.workloadIds.includes(workload.id))
    const backingNics = nics.filter(nic => backingWorkloads.some(workload => workload.nicIds.includes(nic.id)))
    entity.nicIds = backingNics.map(nic => nic.id)
    entity.subnetIds = [...new Set([...entity.subnetIds, ...backingNics.flatMap(nic => nic.ipConfigurations.map(config => config.subnetId))])]
    entity.backendHealth = (inventory?.loadBalancers ?? []).filter(lb => sameInventoryOwner(lb.owner, owner)).flatMap(lb => {
      const members = new Map(lb.pools.flatMap(pool => pool.members)
        .filter(member => entity.workloadIds.includes(member.workloadId) && memberSubnets(member).length)
        .map(member => [workloadEndpointKey({ kind: 'workload', ...member }), member]))
      return lb.probes.flatMap(probe => [...members.keys()].map(key => {
        const state = probe.health.find(entry => workloadEndpointKey({ kind: 'workload', ...entry.target }) === key)
        return {
          loadBalancerId: lb.id, loadBalancerName: lb.name, probeId: probe.id, probeName: probe.name,
          status: state?.status ?? 'unknown',
          ...(state?.simulatedNvaFailure?.applianceId === entity.id ? { simulated: true } : {}),
        }
      }))
    })
  }
  for (const entity of entities.filter(entity => entity.kind === 'nic')) {
    const backingIds = entities.filter(candidate => candidate.kind === 'appliance'
      && candidate.nicIds?.includes(entity.id)).map(candidate => candidate.id)
    if (backingIds.length === 1) entity.backingDeviceId = backingIds[0]
    if (entity.workloadIds.some(id => failedWorkloadVm(topology, id))) entity.simulatedVmFailure = true
  }
  return entities
}
