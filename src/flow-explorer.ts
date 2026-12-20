import { namedEndpoints, sameInventoryOwner, workloadEndpointKey, type InventoryOwner, type InventoryTopology } from './inventory'
import type { PacketEndpoint, PacketResult, WorkloadEndpoint } from './packet-flow'
import type { AzFlowTrace, AzPairFlowAnalysis } from './azure-net/engine'
import type { NodePath } from './paths'
import type { AzEndpointOption } from './azure-net/endpoints'
import { contains, ipv4 } from './validation'
import { subnetHostCandidate, subnetHostError } from './subnet-host'

export type FlowIntent = 'routing' | 'packet'
export type FlowView = 'topology' | 'hops' | 'evidence'

export function canonicalJson(value: unknown): string {
  if (!value || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`
}

export interface FlowEndpointContext {
  routeKey?: string
  owner?: InventoryOwner
  subnetId?: string
  prefix?: string
  workloadId?: string
  nicId?: string
  ipConfigurationId?: string
  address?: string
  addressIsRepresentative?: boolean
  packetEndpoint?: PacketEndpoint
}
export interface FlowRoutingDraft {
  options: AzEndpointOption[]
  sourceKey: string
  targetKey: string
  sourceAddress: string
  targetAddress: string
  grouped: boolean
  hasResult: boolean
  stale: boolean
  onInvalidate: () => void
  onChange: (source: FlowEndpointContext, target: FlowEndpointContext) => void
  onRun: () => string | undefined
}
export interface FlowLaunchContext extends FlowEndpointContext {
  requestId?: string
  role?: 'source' | 'target'
  target?: FlowEndpointContext
  loadBalancerRule?: { loadBalancerId: string; ruleId: string }
}
export interface FlowPacketEndpointResolution {
  endpoint?: PacketEndpoint
  address?: string
  prefix?: string
  provenance: string
  hypothetical?: boolean
  reason?: string
}
export type RoutingFlowResult = {
  kind: 'aznet'
  forward?: AzFlowTrace | null
  reverse?: AzFlowTrace | null
  pair?: AzPairFlowAnalysis | null
} | { kind: 'vwan'; paths: NodePath[]; reverse: NodePath[] }

export function contextPacketEndpoints(topology: InventoryTopology, context: FlowEndpointContext): WorkloadEndpoint[] {
  return namedEndpoints(topology).filter(({ workload, nic, config }) =>
    (!context.owner || sameInventoryOwner(context.owner, nic.owner))
    && (!context.subnetId || context.subnetId === config.subnetId)
    && (!context.workloadId || context.workloadId === workload.id)
    && (!context.nicId || context.nicId === nic.id)
    && (!context.ipConfigurationId || context.ipConfigurationId === config.id)
    && (!context.address || context.address === config.privateIp))
    .map(({ workload, nic, config }) => ({ kind: 'workload', workloadId: workload.id, nicId: nic.id, ipConfigurationId: config.id }))
}

export function exactContextPacketKey(topology: InventoryTopology, context: FlowEndpointContext): string {
  // Network/subnet context is not consent to choose a workload, even if only one exists.
  if (!context.workloadId && !context.nicId && !context.ipConfigurationId) return ''
  const endpoints = contextPacketEndpoints(topology, context)
  return endpoints.length === 1 ? workloadEndpointKey(endpoints[0]) : ''
}

export function packetEndpointContext(topology: InventoryTopology, endpoint?: PacketEndpoint): FlowEndpointContext {
  if (!endpoint) return {}
  if (endpoint.kind === 'subnet-host') return { owner: endpoint.owner, subnetId: endpoint.subnetId, address: endpoint.address, packetEndpoint: endpoint }
  if (endpoint.kind !== 'workload') return { packetEndpoint: endpoint }
  const entry = namedEndpoints(topology).find(({ workload, nic, config }) =>
    workload.id === endpoint.workloadId && nic.id === endpoint.nicId && config.id === endpoint.ipConfigurationId)
  return entry ? { ...endpoint, owner: entry.nic.owner, subnetId: entry.config.subnetId, address: entry.config.privateIp, packetEndpoint: endpoint } : { ...endpoint }
}

export function flowPacketEndpoint(topology: InventoryTopology, context: FlowEndpointContext | undefined, addressOverride = ''): FlowPacketEndpointResolution {
  if (!context) return { provenance: 'unknown', reason: 'Choose a source and destination before adding packet details.' }
  const declared = context.packetEndpoint
  if (declared?.kind === 'external') {
    const address = addressOverride || declared.address
    return { endpoint: { ...declared, address }, address, prefix: `${address}/32`, provenance: 'Explicit traffic values' }
  }
  if (declared && declared.kind !== 'subnet-host') {
    return { endpoint: declared, address: context.address, prefix: context.prefix, provenance: 'Declared endpoint identity' }
  }
  if (context.workloadId || context.nicId || context.ipConfigurationId) {
    const endpoints = contextPacketEndpoints(topology, context)
    if (endpoints.length !== 1) return {
      provenance: 'unknown', reason: 'Choose an exact workload, NIC, and IP configuration; no identity is selected automatically.',
    }
    const endpoint = endpoints[0]
    const entry = namedEndpoints(topology).find(({ workload, nic, config }) =>
      workload.id === endpoint.workloadId && nic.id === endpoint.nicId && config.id === endpoint.ipConfigurationId)
    if (!entry?.config.privateIp) return {
      provenance: 'unknown', reason: 'The selected workload IP address is unknown, so packet checks are unavailable.',
    }
    return { endpoint, address: entry.config.privateIp, prefix: context.prefix ?? `${entry.config.privateIp}/32`, provenance: 'Declared inventory address' }
  }
  if (context.packetEndpoint?.kind === 'subnet-host') {
    const endpoint = { ...context.packetEndpoint, address: addressOverride || context.packetEndpoint.address }
    const reason = subnetHostError(topology, endpoint)
    return { endpoint: reason ? undefined : endpoint, address: endpoint.address, prefix: context.prefix, provenance: 'Hypothetical address', hypothetical: true, reason }
  }
  if (context.owner?.kind !== 'vnet' || !context.subnetId) {
    return { provenance: 'unknown', reason: 'This route endpoint has no supported packet endpoint identity. Routing remains available.' }
  }
  if (contextPacketEndpoints(topology, { owner: context.owner, subnetId: context.subnetId }).length > 0) {
    return {
      provenance: 'unknown', reason: 'This subnet has workload inventory. Select an exact workload/NIC/IP configuration; a hypothetical host is not offered.',
    }
  }
  const candidate = subnetHostCandidate(topology, context.owner, context.subnetId)
  if (!candidate.address) return { provenance: 'unknown', reason: candidate.reason ?? 'A hypothetical address is unavailable for this subnet.' }
  const address = addressOverride || (context.address && !context.addressIsRepresentative ? context.address : candidate.address)
  const endpoint: PacketEndpoint = { kind: 'subnet-host', owner: context.owner, subnetId: context.subnetId, address }
  const reason = subnetHostError(topology, endpoint)
  return {
    endpoint: reason ? undefined : endpoint,
    address,
    prefix: context.prefix,
    provenance: 'Hypothetical address',
    hypothetical: true,
    reason,
  }
}

export function packetNativeTraces(result?: PacketResult) {
  return {
    forward: result && !Array.isArray(result.forward.native) ? result.forward.native ?? null : null,
    reverse: result && !Array.isArray(result.reply.native) ? result.reply.native ?? null : null,
  }
}

export function packetNativePaths(result?: PacketResult): NodePath[] {
  if (!result) return []
  return [result.forward, result.reply].flatMap((leg) => Array.isArray(leg.native) ? leg.native : [])
}

export function azEndpointContext(topology: InventoryTopology, option?: AzEndpointOption): FlowEndpointContext {
  if (!option) return {}
  if (option.group === 'named-workload') {
    const entry = namedEndpoints(topology).find(({ workload, nic, config }) =>
      workloadEndpointKey({ kind: 'workload', workloadId: workload.id, nicId: nic.id, ipConfigurationId: config.id }) === option.key)
    if (entry) return { routeKey: option.key, owner: entry.nic.owner, subnetId: entry.config.subnetId, prefix: option.prefix, workloadId: entry.workload.id,
      nicId: entry.nic.id, ipConfigurationId: entry.config.id, address: entry.config.privateIp }
  }

  const context: FlowEndpointContext = option.ref.kind === 'subnet' ? { owner: { kind: 'vnet', id: option.ref.vnetId }, subnetId: option.ref.subnetId, prefix: option.prefix }
    : option.ref.kind === 'vnet' ? { owner: { kind: 'vnet', id: option.ref.vnetId } }
    : option.ref.kind === 'internet' ? { packetEndpoint: { kind: 'external', address: option.defaultIp } } : {}
  return { ...context, routeKey: option.key, address: option.defaultIp, prefix: option.prefix,
    addressIsRepresentative: option.group !== 'p2s-client' }
}

export function azContextEndpointKey(topology: InventoryTopology, options: AzEndpointOption[], context: FlowEndpointContext): string {
  if (context.routeKey && options.some((option) => option.key === context.routeKey)) return context.routeKey
  const candidates = options.filter((option) => {
    const candidate = azEndpointContext(topology, option)
    if (context.packetEndpoint?.kind === 'external') return option.ref.kind === 'internet' && option.defaultIp === context.packetEndpoint.address
    if (context.workloadId || context.nicId || context.ipConfigurationId) return option.group === 'named-workload'
      && (!context.workloadId || context.workloadId === candidate.workloadId)
      && (!context.nicId || context.nicId === candidate.nicId)
      && (!context.ipConfigurationId || context.ipConfigurationId === candidate.ipConfigurationId)
      && (!context.owner || candidate.owner && sameInventoryOwner(context.owner, candidate.owner))
    return !!context.owner && candidate.owner && sameInventoryOwner(context.owner, candidate.owner)
      && (option.ref.kind !== 'vnet' || !context.address || contains(option.prefix, ipv4(context.address) ?? -1))
      && option.group !== 'named-workload' && (!context.subnetId || candidate.subnetId === context.subnetId)
  })
  return candidates.length === 1 ? candidates[0].key : ''
}
