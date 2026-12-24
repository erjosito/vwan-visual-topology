import { loadBalancerOutboundCandidates, namedEndpoints, sameInventoryOwner, workloadEndpointKey } from './inventory-endpoints'
import type { NetworkLoadBalancer, WorkloadIpReference } from './inventory'
import { contains, ipv4 } from './ipv4'
import type { AzNetTopology, AzVNet } from './azure-net/model'
import { nvaInterfaces } from './azure-net/nva-interfaces'

const key = (target: WorkloadIpReference) => workloadEndpointKey({ kind: 'workload', ...target })
const endpointKey = (entry: ReturnType<typeof namedEndpoints>[number]) =>
  key({ workloadId: entry.workload.id, nicId: entry.nic.id, ipConfigurationId: entry.config.id })

export function interfaceBackend(topology: AzNetTopology, vnet: AzVNet, target: WorkloadIpReference, endpoints: ReturnType<typeof namedEndpoints>) {
  const entries = endpoints.filter((entry) => endpointKey(entry) === key(target)), entry = entries[0]
  const devices = topology.vnets.flatMap((network) => network.appliances).filter((device) => device.id === entry?.workload.backingDeviceId)
  const device = devices[0], routing = device?.interfaceRouting
  if (entries.length !== 1 || devices.length !== 1 || !vnet.appliances.includes(device) || device.kind !== 'nva-vm' || !routing
    || routing.interfaces.length !== 2 || new Set(routing.interfaces.map((ref) => ref.id)).size !== 2
    || entry.workload.nicIds.length !== 2 || new Set(entry.workload.nicIds).size !== 2
    || topology.inventory!.workloads.filter((workload) => workload.backingDeviceId === device.id).length !== 1
    || device.staticRoutes.some((route) => route.enabled && route.nextHopKind === 'appliance')) return
  const interfaces = nvaInterfaces(topology, vnet, device)
  const lan = interfaces.find((ref) => ref.role === 'lan'), wan = interfaces.find((ref) => ref.role === 'wan')
  if (interfaces.length !== 2 || !lan || !wan || lan.nicId === wan.nicId || lan.subnetId === wan.subnetId
    || key(lan) !== key(target) || !interfaces.some((ref) => ref.address === device.privateIp && ref.subnetId === device.subnetId)
    || interfaces.some((ref) => {
      const original = endpoints.filter((candidate) => endpointKey(candidate) === key(ref)), address = ipv4(ref.address)
      const owners = topology.vnets.flatMap((network) => network.appliances)
        .filter((app) => app.interfaceRouting?.interfaces.some((candidate) => candidate.nicId === ref.nicId))
      return ref.workloadId !== entry.workload.id || original.length !== 1 || original[0].nic.ipConfigurations.length !== 1
        || topology.inventory!.nics.filter((nic) => nic.id === ref.nicId).length !== 1
        || endpoints.filter((candidate) => candidate.nic.id === ref.nicId).length !== 1
        || endpoints.filter((candidate) => candidate.config.privateIp === ref.address).length !== 1
        || owners.length !== 1 || owners[0] !== device
        || topology.vnets.some((network) => network.appliances.some((other) => other !== device && other.privateIp === ref.address))
        || address === undefined || topology.vnets.filter((network) => network.prefixes.some((prefix) => contains(prefix, address))).length !== 1
    })) return
  return { entry, device, lan, wan }
}

export function compatibleInterfaceCompanion(topology: AzNetTopology, internal: NetworkLoadBalancer, companion: NetworkLoadBalancer,
  backends: NonNullable<ReturnType<typeof interfaceBackend>>[], configurationOnly = false) {
  const frontend = companion.frontends[0], pool = companion.pools[0], service = companion.rules[0]
  const publicIp = frontend?.kind === 'public' ? topology.inventory?.publicIps.find((ip) => ip.id === frontend.publicIpId) : undefined
  if (companion.sku !== 'Standard' || !sameInventoryOwner(companion.owner, internal.owner) || !configurationOnly && companion.rulesStatus === 'unknown'
    || companion.frontends.length !== 1 || companion.pools.length !== 1 || !pool || !configurationOnly && pool.membersStatus === 'unknown'
    || pool.members.length !== backends.length || new Set(pool.members.map(key)).size !== backends.length
    || pool.members.some((member) => !backends.some((backend) => key(backend.wan) === key(member)))
    || !publicIp || publicIp.sku !== 'Standard' || publicIp.allocation !== 'Static'
    || !configurationOnly && (!publicIp.address || ipv4(publicIp.address) === undefined)
    || companion.rules.length !== 1 || !service || service.frontendId !== frontend.id || service.poolId !== pool.id
    || service.floatingIp !== true || service.haPorts || service.disableOutboundSnat !== true
    || !['tcp', 'udp'].includes(service.protocol) || service.frontendPort < 1 || service.frontendPort > 65535
    || service.backendPort !== service.frontendPort || companion.probes.length !== 1 || companion.probes[0].id !== service.probeId
    || companion.probes[0].health.some((state) => !pool.members.some((member) => key(member) === key(state.target)))
    || new Set(companion.probes[0].health.map((state) => key(state.target))).size !== companion.probes[0].health.length
    || companion.inboundNatRules.length !== backends.length
    || new Set(companion.inboundNatRules.map((rule) => key(rule.target))).size !== backends.length
    || new Set(companion.inboundNatRules.map((rule) => `${rule.protocol}:${rule.frontendPort}`)).size !== backends.length
    || companion.inboundNatRules.some((rule) => rule.frontendId !== frontend.id || rule.poolId !== pool.id
      || !pool.members.some((member) => key(member) === key(rule.target)) || !['tcp', 'udp'].includes(rule.protocol)
      || rule.frontendPort < 1 || rule.frontendPort > 65535 || rule.backendPort < 1 || rule.backendPort > 65535
      || rule.protocol === service.protocol && rule.frontendPort === service.frontendPort)
    || companion.outboundRules.length !== 1 || companion.outboundRules[0].protocol !== 'any'
    || companion.outboundRules[0].poolId !== pool.id || companion.outboundRules[0].frontendIds.length !== 1
    || companion.outboundRules[0].frontendIds[0] !== frontend.id
    || pool.members.some((target) => {
      const candidates = loadBalancerOutboundCandidates(topology, target).filter((candidate) => candidate.lb.id === companion.id)
      return candidates.length !== 1 || candidates.some((candidate) => !candidate.primaryKnown || candidate.unsupported || !candidate.frontends.length)
    })) return false
  return true
}

export function interfaceHaPortsConfiguration(topology: AzNetTopology, internal: NetworkLoadBalancer, configurationOnly = false) {
  const vnet = topology.vnets.find((network) => internal.owner.kind === 'vnet' && network.id === internal.owner.id)
  const rule = internal.rules[0], pool = internal.pools[0], frontend = internal.frontends[0]
  if (!vnet || internal.sku !== 'Standard' || internal.frontends.length !== 1 || frontend?.kind !== 'private'
    || internal.pools.length !== 1 || pool?.members.length !== 2 || internal.rules.length !== 1
    || !rule?.haPorts || rule.haPortsForwarding !== 'preserve-tuple' || rule.protocol !== 'all'
    || rule.frontendPort !== 0 || rule.backendPort !== 0 || rule.frontendId !== frontend.id || rule.poolId !== pool.id
    || internal.inboundNatRules.length || internal.outboundRules.length
    || !configurationOnly && (internal.rulesStatus === 'unknown' || pool.membersStatus === 'unknown')) return
  const endpoints = namedEndpoints(topology)
  const backends = pool.members.map((target) => interfaceBackend(topology, vnet, target, endpoints)).filter((backend) => backend !== undefined)
  if (backends.length !== 2 || new Set(backends.map((backend) => backend.device.id)).size !== 2) return
  const companions = (topology.inventory?.loadBalancers ?? []).filter((lb) => lb !== internal
    && (sameInventoryOwner(lb.owner, internal.owner) || lb.pools.some((pool) => pool.members.some((member) =>
      backends.some((backend) => backend.entry.workload.id === member.workloadId || backend.entry.workload.nicIds.includes(member.nicId))))))
  if (companions.length !== 1 || !compatibleInterfaceCompanion(topology, internal, companions[0], backends, configurationOnly)) return
  return { internal, companion: companions[0], backends }
}

export function publicHaPortsConfiguration(topology: AzNetTopology, publicId: string, configurationOnly = false) {
  for (const lb of topology.inventory?.loadBalancers ?? []) {
    if (!lb.frontends.some((frontend) => frontend.kind === 'private')) continue
    const configuration = interfaceHaPortsConfiguration(topology, lb, configurationOnly)
    if (configuration?.companion.frontends.some((frontend) => frontend.kind === 'public' && frontend.publicIpId === publicId)) return configuration
  }
}
