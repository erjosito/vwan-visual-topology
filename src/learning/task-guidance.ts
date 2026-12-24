import type { CourseCheck, CourseGuidance } from './course-contract'
import type { PlatformDocument } from '../platform/contract'
import type { PacketRequest } from '../packet-flow'
import { hubRouteTables } from '../hub-routing'
import { guidanceAnchor, type GuidancePlan } from './guidance'

export function resolveGuidance(document: PlatformDocument, cue: CourseGuidance): GuidancePlan {
  const topology = document.topology
  if (cue.action === 'failure.open') return topology.erLocations.some((location) => location.id === cue.params.locationId)
    ? { anchors: [guidanceAnchor('failure-action', cue.params.locationId)] } : { reason: 'entity' }
  if (cue.action === 'diagnostics.open') return { anchors: [guidanceAnchor('diagnostic', cue.params.findingId)] }
  if (cue.action === 'path.open') return topology.vnets.some((vnet) => vnet.id === cue.params.vnetId
    && vnet.subnets.some((subnet) => subnet.id === cue.params.subnetId))
    ? { anchors: [guidanceAnchor('path-controls')] } : { reason: 'entity' }
  if (cue.action === 'peering.configure') return topology.vnetPeerings.some((peering) => peering.id === cue.params.peeringId)
    ? { anchors: [guidanceAnchor('peering-editor', cue.params.peeringId)] } : { reason: 'entity' }
  if (cue.action === 'load-balancer.configure') return topology.inventory?.loadBalancers?.some((lb) =>
    lb.id === cue.params.loadBalancerId && lb.owner.kind === 'vnet' && lb.owner.id === cue.params.vnetId)
    ? { anchors: [guidanceAnchor('load-balancer-health', cue.params.vnetId, cue.params.loadBalancerId)] } : { reason: 'entity' }
  if (cue.action === 'gateway-routes.open') {
    const { vnetId, gatewayId, prefix } = cue.params
    return topology.vnets.some((vnet) => vnet.id === vnetId && vnet.gateways.some((gateway) => gateway.id === gatewayId))
      ? { anchors: [guidanceAnchor('gateway-effective-prefix', vnetId, gatewayId, prefix), guidanceAnchor('gateway-effective-table', vnetId, gatewayId)] }
      : { reason: 'entity' }
  }
  if (cue.action === 'er-routes.open') return topology.erLocations.some((location) => location.id === cue.params.locationId)
    ? { anchors: [guidanceAnchor('er-effective-prefix', cue.params.locationId, cue.params.prefix), guidanceAnchor('er-effective-table', cue.params.locationId)] }
    : { reason: 'entity' }
  if (cue.action === 'connection.configure') {
    const connections = cue.params.kind === 'er-link' ? topology.erLinks : topology.vpnConnections
    return connections.some((connection) => connection.id === cue.params.connectionId)
      ? { anchors: [guidanceAnchor('connection-editor', cue.params.kind, cue.params.connectionId)] } : { reason: 'entity' }
  }
  if (cue.action === 'site-routes.open') return topology.sites.some((site) => site.id === cue.params.siteId)
    ? { anchors: [guidanceAnchor('site-effective-table', cue.params.siteId)] } : { reason: 'entity' }
  if (cue.action === 'packet-probe.open') return topology.vnets.some((vnet) => vnet.id === cue.params.vnetId)
    ? { anchors: [guidanceAnchor('packet-probe', cue.params.vnetId)] } : { reason: 'entity' }
  if (cue.action === 'wan.configure') return topology.wans?.some((wan) => wan.id === cue.params.wanId)
    ? { anchors: [guidanceAnchor('wan-editor', cue.params.wanId)] } : { reason: 'entity' }
  if (cue.action === 'connection-routing.open') return topology.vnets.some((vnet) =>
    vnet.id === cue.params.vnetId && vnet.vwanHubAttachment?.hubId === cue.params.hubId)
    ? { anchors: [guidanceAnchor('connection-routing', cue.params.hubId, cue.params.vnetId)] } : { reason: 'entity' }
  if (cue.action === 'hub.configure') {
    const params = cue.params
    const hubs = topology.vwanHubs.filter((hub) => 'hubId' in params ? hub.id === params.hubId : hub.name === params.hubName)
    return hubs.length === 1 ? { anchors: [guidanceAnchor('hub-editor', hubs[0].id)] } : { reason: 'entity' }
  }
  if (cue.action === 'network.configure') return topology.vnets.some((vnet) => vnet.id === cue.params.vnetId)
    ? { anchors: [guidanceAnchor('network-editor', cue.params.vnetId)] } : { reason: 'entity' }
  if (cue.action === 'hub-routes.open') {
    const hub = topology.vwanHubs.find((hub) => hub.id === cue.params.hubId)
    if (hub?.routeTablesStatus === 'unknown') return { reason: 'capture' }
    return hub && hubRouteTables(hub).some((table) => table.id === cue.params.tableId)
      ? { anchors: [
        ...(cue.params.prefix ? [guidanceAnchor('hub-effective-prefix', hub.id, cue.params.tableId, cue.params.prefix)] : []),
        guidanceAnchor('hub-effective-table', hub.id, cue.params.tableId),
      ] } : { reason: 'entity' }
  }
  if (cue.action === 'peering.command') {
    const { vnetAId, vnetBId } = cue.params
    if (vnetAId === vnetBId || ![vnetAId, vnetBId].every((id) => topology.vnets.some((v) => v.id === id))) return { reason: 'entity' }
    if (topology.vnetPeerings.some((p) => p.vnetAId === vnetAId && p.vnetBId === vnetBId || p.vnetAId === vnetBId && p.vnetBId === vnetAId)) return { reason: 'peered' }
    return { anchors: [guidanceAnchor('peer-target', vnetAId, vnetBId), guidanceAnchor('peer-menu', vnetAId)] }
  }
  const { vnetId, subnetId } = cue.params
  const subnet = topology.vnets.find((v) => v.id === vnetId)?.subnets.find((s) => s.id === subnetId)
  if (!subnet) return { reason: 'entity' }
  if (cue.action === 'routes.open') return { anchors: [
    guidanceAnchor('effective-prefix', vnetId, subnetId, cue.params.prefix),
    guidanceAnchor('effective-table', vnetId, subnetId),
  ] }
  const { routeTableId, routeId } = cue.params
  if (subnet.routeTableId !== routeTableId) return { reason: 'association' }
  const table = topology.udrTables.find((t) => t.id === routeTableId)
  if (!table || routeId && !table.routes.some((r) => r.id === routeId)) return { reason: 'entity' }
  if (!routeId) return { anchors: [guidanceAnchor('udr-table', vnetId, subnetId, routeTableId)] }
  return { anchors: [guidanceAnchor('udr-route', vnetId, subnetId, routeTableId, routeId)] }
}

export function resolvePeeringGuidance(document: PlatformDocument, cue: CourseGuidance): CourseGuidance {
  if (cue.action !== 'peering.command') return cue
  const { vnetAId, vnetBId } = cue.params
  const existing = document.topology.vnetPeerings.find((peering) =>
    peering.vnetAId === vnetAId && peering.vnetBId === vnetBId
    || peering.vnetAId === vnetBId && peering.vnetBId === vnetAId)
  return existing && (!existing.enabled || !existing.aToB.allowVirtualNetworkAccess || !existing.bToA.allowVirtualNetworkAccess)
    ? { ...cue, action: 'peering.configure', params: { peeringId: existing.id } } : cue
}

export function packetObservationKey(packet: PacketRequest) {
  const endpoint = (value: PacketRequest['source']) => Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([endpoint(packet.source), endpoint(packet.target), packet.protocol, packet.sourcePort, packet.destinationPort])
}

export function inspectionScope(check?: CourseCheck) {
  if (check?.kind === 'configuration.inspected') return { hubId: check.params.hubId, vnetId: check.params.vnetId, prefix: 'connection-routing' }
  if (check?.kind === 'routes.inspected') {
    const { vnetId, subnetId, prefix } = check.params
    return { vnetId, subnetId, prefix }
  }
  if (check?.kind === 'control-routes.inspected') {
    const { requirements: _requirements, failures: _failures, path: _path, diagnostic: _diagnostic,
      baseline: _baseline, returnRoute: _returnRoute, ...scope } = check.params
    return scope
  }
  if (check?.kind === 'scenario.loaded') return check.params.inspection
  if (check?.kind === 'packet.inspected') return { vnetId: check.params.vnetId, prefix: packetObservationKey(check.params.packet) }
}

/** Navigation preference only; completion still requires the runner's full check. */
export function selectPrimaryGuidance(document: PlatformDocument, check: CourseCheck, cues: CourseGuidance[], pathObserved = true) {
  if (!pathObserved && 'path' in check.params && check.params.path && cues[0]?.action === 'path.open') return cues[0]
  {
    const topology = document.topology
    if (check.kind === 'peerings.configured' || check.kind === 'routes.inspected'
      || check.kind === 'topology.configured' && check.params.peerings) {
      const pairs = check.kind === 'peerings.configured' || check.kind === 'topology.configured' ? check.params.peerings!
        : cues.flatMap((cue) => cue.action === 'peering.command' ? [cue.params] : [])
      const pending = pairs.find((pair) => !topology.vnetPeerings.some((peering) =>
        peering.enabled && peering.aToB.allowVirtualNetworkAccess && peering.bToA.allowVirtualNetworkAccess
        && ((peering.vnetAId === pair.vnetAId && peering.vnetBId === pair.vnetBId)
          || (peering.vnetBId === pair.vnetAId && peering.vnetAId === pair.vnetBId))))
      const cue = pending && cues.find((cue) => cue.action === 'peering.command'
        && ((cue.params.vnetAId === pending.vnetAId && cue.params.vnetBId === pending.vnetBId)
          || (cue.params.vnetBId === pending.vnetAId && cue.params.vnetAId === pending.vnetBId)))
      if (cue) return cue
      if (check.kind === 'routes.inspected') {
        const inspection = cues.find((cue) => cue.action === 'routes.open'
          && cue.params.vnetId === check.params.vnetId && cue.params.subnetId === check.params.subnetId
          && cue.params.prefix === check.params.prefix)
        if (inspection) return inspection
      }
    }
    if (check.kind === 'udrs.configured') {
      const pending = check.params.routes.find((scope) => {
        const subnet = topology.vnets.find((vnet) => vnet.id === scope.vnetId)?.subnets.find((entry) => entry.id === scope.subnetId)
        return !topology.udrTables.find((table) => table.id === subnet?.routeTableId)?.routes.some((route) =>
          route.enabled && route.prefix === scope.prefix && route.nextHopType === 'VirtualAppliance' && route.nextHopIp === scope.nextHopIp)
      })
      const cue = pending && cues.find((cue) => cue.action === 'route-table.configure'
        && cue.params.vnetId === pending.vnetId && cue.params.subnetId === pending.subnetId)
      if (cue) return cue
    }
  }
  return cues[0]
}
