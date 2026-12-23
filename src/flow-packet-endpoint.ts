import { namedEndpoints, type InventoryTopology } from './inventory'
import type { PacketEndpoint } from './packet-flow'
import { contextPacketEndpoints, type FlowEndpointContext, type FlowPacketEndpointResolution } from './flow-explorer'
import { subnetHostCandidate, subnetHostError } from './subnet-host'
import { siteHostError } from './site-host'

export function flowPacketEndpoint(topology: InventoryTopology, context: FlowEndpointContext | undefined, addressOverride = ''): FlowPacketEndpointResolution {
  if (!context) return { provenance: 'unknown', reason: 'Choose a source and destination before adding packet details.' }
  const declared = context.packetEndpoint
  const siteId = context.siteId ?? (declared?.kind === 'site-host' ? declared.siteId : undefined)
  if (siteId !== undefined) {
    const endpoint = { kind: 'site-host' as const, siteId,
      address: addressOverride || context.address || (declared?.kind === 'site-host' ? declared.address : '') }
    const reason = siteHostError(topology, endpoint)
    return { endpoint: reason ? undefined : endpoint, address: endpoint.address, prefix: context.prefix,
      provenance: context.addressIsRepresentative && !addressOverride ? 'Representative prefix address' : 'Explicit traffic values', reason }
  }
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
