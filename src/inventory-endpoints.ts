import type { InventoryOwner, InventoryTopology, NamedEndpoint, WorkloadIpReference } from './inventory'

export function workloadEndpointKey(ref: WorkloadIpReference & { kind: 'workload' }): string {
  return JSON.stringify(['workload', ref.workloadId, ref.nicId, ref.ipConfigurationId])
}

export function sameInventoryOwner(a: InventoryOwner, b: InventoryOwner) {
  return a.kind === b.kind && a.id === b.id
}

export function namedEndpoints(topology: InventoryTopology): NamedEndpoint[] {
  return (topology.inventory?.workloads ?? []).flatMap((workload) => workload.nicIds.flatMap((id) => {
    const nic = topology.inventory?.nics.find((nic) => nic.id === id)
    return nic ? nic.ipConfigurations.map((config) => ({ workload, nic, config })) : []
  }))
}

export function loadBalancerOutboundCandidates(topology: InventoryTopology, target: WorkloadIpReference, protocol?: 'tcp' | 'udp') {
  const endpoint = namedEndpoints(topology).find(({ workload, nic, config }) => workload.id === target.workloadId
    && nic.id === target.nicId && config.id === target.ipConfigurationId)
  if (!endpoint) return []
  const primaryKnown = endpoint.config.primary === true || endpoint.config.primary === undefined && endpoint.nic.ipConfigurations.length === 1
  return (topology.inventory?.loadBalancers ?? []).flatMap((lb) => lb.pools.flatMap((pool) => {
    if (!pool.members.some((member) => member.workloadId === target.workloadId && member.nicId === target.nicId
      && member.ipConfigurationId === target.ipConfigurationId)) return []
    const explicit = lb.outboundRules.filter((rule) => rule.poolId === pool.id && (!protocol || rule.protocol === 'any' || rule.protocol === protocol))
      .map((rule) => ({ lb, pool, ruleId: rule.id, primaryKnown, unsupported: false,
        frontends: lb.frontends.filter((frontend) => frontend.kind === 'public' && rule.frontendIds.includes(frontend.id)) }))
    const implicit = lb.rules.filter((rule) => rule.poolId === pool.id && rule.disableOutboundSnat !== true
      && (!protocol || rule.protocol === protocol || rule.protocol === 'all')
      && lb.frontends.some((frontend) => frontend.id === rule.frontendId && frontend.kind === 'public'))
      .map((rule) => ({ lb, pool, ruleId: rule.id, primaryKnown, unsupported: rule.haPorts === true || rule.floatingIp === true,
        frontends: lb.frontends.filter((frontend) => frontend.id === rule.frontendId) }))
    return [...explicit, ...implicit]
  }))
}
