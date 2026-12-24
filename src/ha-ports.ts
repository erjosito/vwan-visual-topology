import { loadBalancerOutboundCandidates, namedEndpoints, sameInventoryOwner, workloadEndpointKey, type WorkloadIpReference } from './inventory'
import { assessEndpointNsg, nsgScope, type NsgCheck } from './packet-security'
import { contains, ipv4 } from './validation'
import type { AzNetTopology } from './azure-net/model'
import type { AzSimulationResult } from './azure-net/engine'
import { compatibleInterfaceCompanion, interfaceBackend } from './ha-ports-configuration'

export interface HaPortsAssessment {
  loadBalancerId: string
  frontendId: string
  frontendAddress?: string
  frontendSubnetId?: string
  ruleId?: string
  poolId?: string
  floatingIp?: boolean
  interfaceAware?: boolean
  eligible: WorkloadIpReference[]
  selected?: WorkloadIpReference
  applianceId?: string
  backendAddress?: string
  probes: { target: WorkloadIpReference; declared: 'healthy' | 'unhealthy' | 'unknown'; eligibility: 'eligible' | 'ineligible' | 'unknown'; checks: NsgCheck[]; vmFailure?: boolean }[]
  status: 'selected' | 'blocked' | 'not-assessed'
  reason: string
}

const key = (target: WorkloadIpReference) => workloadEndpointKey({ kind: 'workload', ...target })
const endpointKey = (entry: ReturnType<typeof namedEndpoints>[number]) =>
  key({ workloadId: entry.workload.id, nicId: entry.nic.id, ipConfigurationId: entry.config.id })

export function resolveHaPortsNextHop(topology: AzNetTopology, simulation: AzSimulationResult, address?: string): HaPortsAssessment | undefined {
  if (!address || ipv4(address) === undefined) return
  const candidates = (topology.inventory?.loadBalancers ?? []).flatMap((lb) => lb.frontends
    .filter((frontend) => frontend.kind === 'private' && (frontend.privateIp === address || !frontend.privateIp
      && topology.vnets.find((vnet) => vnet.id === lb.owner.id)?.subnets
        .some((subnet) => subnet.id === frontend.subnetId && contains(subnet.prefix, ipv4(address)!))))
    .map((frontend) => ({ lb, frontend })))
  if (!candidates.length) return
  const { lb, frontend } = candidates[0]
  const result: HaPortsAssessment = { loadBalancerId: lb.id, frontendId: frontend.id,
    frontendAddress: frontend.kind === 'private' ? frontend.privateIp : undefined,
    frontendSubnetId: frontend.kind === 'private' ? frontend.subnetId : undefined,
    eligible: [], probes: [], status: 'not-assessed', reason: '' }
  const stop = (reason: string, blocked = false) => {
    result.status = blocked ? 'blocked' : 'not-assessed'; result.reason = reason; return result
  }
  if (candidates.length !== 1 || topology.vnets.some((vnet) => vnet.appliances.some((device) => device.privateIp === address))
    || namedEndpoints(topology).some((entry) => entry.config.privateIp === address)) return stop('HA ports frontend ownership is ambiguous.')
  if (!result.frontendAddress || topology.inventory?.capture?.configurationComplete === false) return stop('HA ports frontend allocation or capture coverage is unknown.')
  const rules = lb.rules.filter((rule) => rule.frontendId === frontend.id)
  const rule = rules[0]
  if (lb.sku !== 'Standard' || lb.owner.kind !== 'vnet' || lb.frontends.length !== 1 || lb.pools.length !== 1
    || rules.length !== 1 || lb.rules.length !== 1 || lb.inboundNatRules.length || lb.outboundRules.length
    || lb.rulesStatus === 'unknown' || !rule?.haPorts || rule.protocol !== 'all'
    || rule.frontendPort !== 0 || rule.backendPort !== 0 || rule.haPortsForwarding !== 'preserve-tuple') {
    return stop('HA ports forwarding requires one internal Standard frontend/pool, one HA-ports rule and an explicit tuple-preserving NVA forwarding declaration.')
  }
  result.ruleId = rule.id; result.poolId = rule.poolId; result.floatingIp = rule.floatingIp === true
  const vnet = topology.vnets.find((vnet) => vnet.id === lb.owner.id)
  if (frontend.kind !== 'private' || !vnet?.subnets.some((subnet) => subnet.id === frontend.subnetId && contains(subnet.prefix, ipv4(address)!))
    || topology.vnets.filter((vnet) => vnet.prefixes.some((prefix) => contains(prefix, ipv4(address)!))).length !== 1) {
    return stop('HA ports frontend subnet ownership is unknown or ambiguous.')
  }
  const pool = lb.pools.find((pool) => pool.id === rule.poolId), probe = lb.probes.find((probe) => probe.id === rule.probeId)
  if (!pool || pool.membersStatus === 'unknown' || !probe) return stop('HA ports original pool membership or probe ownership is unknown.')
  const endpoints = namedEndpoints(topology)
  const interfaceBackends = pool.members.map((target) => interfaceBackend(topology, vnet, target, endpoints))
  const qualified = interfaceBackends.filter((backend) => backend !== undefined)
  const interfaceAware = pool.members.length === 2 && qualified.length === 2
    && new Set(qualified.map((backend) => backend.entry.workload.id)).size === 2
    && new Set(qualified.map((backend) => backend.device.id)).size === 2
  if (!rule.floatingIp && !interfaceAware) return stop('Nonfloating HA ports routed transit requires explicit original dual-NIC LAN/WAN NVA ownership and tuple-preserving guest forwarding.')
  if (interfaceAware && qualified.some(({ device }) => device.interfaceRouting!.guestForwarding !== 'enabled'
    || device.interfaceRouting!.guestTranslation === 'unknown')) return stop('HA ports guest forwarding or translation is unknown or disabled; no routed transit is inferred.')
  if (interfaceAware) result.interfaceAware = true
  if (interfaceAware && (lb.probes.length !== 1 || probe.protocol !== 'tcp'
    || probe.health.some((state) => !pool.members.some((target) => key(target) === key(state.target)))
    || new Set(probe.health.map((state) => key(state.target))).size !== probe.health.length)) {
    return stop('Interface-aware HA ports requires one original TCP probe with unambiguous original LAN targets.')
  }
  const sharedLbs = (topology.inventory?.loadBalancers ?? []).filter((other) => other.id !== lb.id
    && (interfaceAware && sameInventoryOwner(other.owner, lb.owner)
      || other.pools.some((otherPool) => otherPool.members.some((member) => pool.members.some((target) =>
        target.workloadId === member.workloadId || interfaceAware && qualified.some((backend) =>
          backend.entry.workload.nicIds.includes(member.nicId)))))))
  if (interfaceAware && sharedLbs.length) {
    if (sharedLbs.length !== 1 || !compatibleInterfaceCompanion(topology, lb, sharedLbs[0], qualified)) {
      return stop('Interface-aware HA ports permits only one compatible public Standard companion LB with original WAN NIC/IP targets on the same VMs; other multi-LB layouts are unassessed.')
    }
  } else if (sharedLbs.length) {
    const outbound = sharedLbs[0], outboundPool = outbound.pools[0]
    const members = new Set(pool.members.map(key))
    if (sharedLbs.length !== 1 || outbound.sku !== 'Standard' || !sameInventoryOwner(outbound.owner, lb.owner)
      || outbound.rulesStatus === 'unknown' || outbound.rules.length || outbound.inboundNatRules.length || outbound.probes.length
      || outbound.frontends.length !== 1 || outbound.pools.length !== 1 || outboundPool?.membersStatus === 'unknown'
      || outboundPool.members.length !== members.size || new Set(outboundPool.members.map(key)).size !== members.size
      || outboundPool.members.some((member) => !members.has(key(member))) || !outbound.outboundRules.length
      || outbound.frontends.some((frontend) => {
        const ip = frontend.kind === 'public' ? topology.inventory?.publicIps.find((ip) => ip.id === frontend.publicIpId) : undefined
        return !ip || ip.sku !== 'Standard' || ip.allocation !== 'Static' || !ip.address || ipv4(ip.address) === undefined
      })
      || outbound.outboundRules.some((rule) => rule.poolId !== outboundPool.id || !['tcp', 'udp', 'any'].includes(rule.protocol)
        || rule.frontendIds.length !== 1 || rule.frontendIds[0] !== outbound.frontends[0].id)
      || pool.members.some((target) => {
        const candidates = loadBalancerOutboundCandidates(topology, target).filter((candidate) => candidate.lb.id === outbound.id)
        return !candidates.length || candidates.some((candidate) => !candidate.primaryKnown || candidate.unsupported || !candidate.frontends.length)
      })) {
      return stop('HA ports sharing permits only one known public outbound-only Standard LB with one frontend/pool and the same original NIC/IP backends; other multi-LB layouts are unassessed.')
    }
  }
  for (const target of pool.members) {
    const entry = endpoints.find((entry) => key(target) === endpointKey(entry))
    const device = vnet.appliances.find((device) => device.id === entry?.workload.backingDeviceId)
    if (!entry || !device || !entry.config.privateIp || !interfaceAware && (device.kind !== 'nva-vm' || entry.workload.nicIds.length !== 1 || entry.nic.ipConfigurations.length !== 1
      || entry.nic.owner.kind !== 'vnet' || entry.nic.owner.id !== vnet.id || entry.config.subnetId !== device.subnetId
      || entry.config.privateIp !== device.privateIp
      || endpoints.filter((other) => other.config.privateIp === entry.config.privateIp).length !== 1
      || topology.vnets.filter((network) => network.prefixes.some((prefix) => contains(prefix, ipv4(entry.config.privateIp!)!))).length !== 1
      || topology.inventory?.routerSnatPolicies?.some((policy) => policy.owner.id === device.id)
      || topology.inventory?.routerDnatPolicies?.some((policy) => policy.owner.id === device.id))) {
      return stop('HA ports needs original single-NIC/single-IP NVA backends with matching device ownership and no additional router NAT policy.')
    }
    const declared = probe.health.find((state) => key(state.target) === key(target))?.status ?? 'unknown'
    const permission = assessEndpointNsg(topology, entry.nic.owner, entry.nic.id, entry.config.subnetId, 'inbound',
      { sourceAddress: '168.63.129.16', destinationAddress: entry.config.privateIp, protocol: 'tcp', sourcePort: 49152, destinationPort: probe.port },
      { ...nsgScope(topology, entry.nic.owner, entry.config.subnetId, simulation), purpose: 'health-probe',
        uncertainty: { sourcePorts: [1, 65535] } })
    const eligibility = device.simulatedVmFailure || declared === 'unhealthy' || permission.outcome === 'denied' ? 'ineligible'
      : declared === 'healthy' && permission.outcome === 'allowed' ? 'eligible' : 'unknown'
    result.probes.push({ target, declared, eligibility, checks: permission.checks, ...(device.simulatedVmFailure ? { vmFailure: true } : {}) })
    if (eligibility === 'eligible') result.eligible.push(target)
  }
  if (result.probes.some((probe) => probe.eligibility === 'unknown')) return stop('HA ports backend eligibility is unknown; no passing selection is inferred.')
  if (!result.eligible.length) return stop('HA ports has no declared eligible probe-permitted backend for this new flow.', true)
  result.selected = [...result.eligible].sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)[0]
  const selectedEndpoint = endpoints.find((entry) => endpointKey(entry) === key(result.selected!))!
  result.applianceId = selectedEndpoint.workload.backingDeviceId
  result.backendAddress = selectedEndpoint.config.privateIp
  result.status = 'selected'
  result.reason = `HA ports ${lb.name}: frontend ${frontend.id}, ${result.floatingIp ? 'floating' : 'nonfloating'} rule ${rule.id}, pool ${pool.id}, original NVA ${result.applianceId}. Tuple preserved for routed transit; stable original-ID selection is illustrative, not Azure hashing or live health.${interfaceAware ? ' Private forwarding only; public LB selection, cross-LB symmetry and sessions are not assessed. Guest translation scope is assessed separately by the packet layer.' : ''}`
  return result
}
