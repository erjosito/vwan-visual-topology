import { DEFAULT_HUB_TABLE, hubRouteTables, hubTableCoverage, propagatesLocally, p2sAttachments } from '../hub-routing'
import type { HubRoutingConfiguration, Topology } from '../model'
import type { AzNetTopology, AzVwanHub } from './model'
import { connectionStaticLimitations, connectionStaticRoutes } from './vnet-connection-routes'
import { routingIntentForwarding } from '../routing-intent'
import { resolvedWanId, sameWan } from '../wan-scopes'

export const legacyAzHubRouting: HubRoutingConfiguration = {
  status: 'configured', associatedTableId: DEFAULT_HUB_TABLE,
  propagatedTableIds: [DEFAULT_HUB_TABLE], labels: ['default'],
}

export function azHubRouting(config?: HubRoutingConfiguration): HubRoutingConfiguration {
  return config ?? legacyAzHubRouting
}

export function azInterHubId(a: string, b: string): string {
  return JSON.stringify(['vwan-transit', ...[a, b].sort()])
}

export function azInterHubLinks(topology: AzNetTopology) {
  return topology.vwanHubs.flatMap((hub, index) => topology.vwanHubs.slice(index + 1).filter((other) => sameWan(hub, other)).map((other) => ({
    id: azInterHubId(hub.id, other.id), from: `vwan-hub:${hub.id}`, to: `vwan-hub:${other.id}`,
  })))
}

export function azHubAssociation(config?: HubRoutingConfiguration): string {
  return azHubRouting(config).associatedTableId ?? DEFAULT_HUB_TABLE
}

export function azHubAttachments(topology: AzNetTopology, hubId: string) {
  return [
    ...topology.vnets.filter((vnet) => vnet.vwanHubAttachment?.enabled && vnet.vwanHubAttachment.hubId === hubId)
      .map((vnet) => ({ id: `vhub-attach:${vnet.id}:${hubId}`, name: vnet.name, hubRouting: vnet.vwanHubAttachment!.hubRouting })),
    ...topology.erLinks.filter((link) => link.enabled && link.targetKind === 'vwan-hub' && link.targetId === hubId),
    ...topology.vpnConnections.filter((link) => link.enabled && link.targetKind === 'vwan-hub' && link.targetId === hubId),
    ...p2sAttachments(topology).filter(config => config.enabled && config.hubId === hubId),
  ]
}

export function azHubVnetExports(topology: AzNetTopology, hub: AzVwanHub, config?: HubRoutingConfiguration) {
  const table = hubRouteTables(hub).find((table) => table.id === azHubAssociation(config))
  if (!table || azHubRouting(config).status === 'unknown') return []
  return topology.vnets.filter((vnet) => vnet.vwanHubAttachment?.enabled
    && vnet.vwanHubAttachment.hubId === hub.id
    && propagatesLocally(routingIntentForwarding(hub, azHubRouting(vnet.vwanHubAttachment.hubRouting)), table))
}

export function azHubTableCoverage(topology: AzNetTopology) {
  const projection: Topology = {
    version: 1, name: topology.name,
    wans: topology.wans,
    azureImport: topology.azureImport,
    hubs: topology.vwanHubs.map((hub) => ({
      ...hub, routingIntent: { ...hub.routingIntent, privatePrefixes: hub.routingIntent.privatePrefixes ?? [] },
    })),
    spokes: topology.vwanHubs.flatMap((hub) => azHubAttachments(topology, hub.id).map((attachment) => ({
      ...attachment, hubId: hub.id, prefixes: [],
      ...(topology.vnets.some(vnet => vnet.addressSpaceStatus === 'unknown'
        && attachment.id === `vhub-attach:${vnet.id}:${hub.id}`) ? { addressSpaceStatus: 'unknown' as const } : {}),
    }))),
    sites: [], connections: [], siteLinks: [],
  }
  const coverage = Object.assign({}, ...[...new Set(topology.vwanHubs.map(resolvedWanId))].map((wanId) => {
    const hubs = projection.hubs.filter((hub) => resolvedWanId(hub) === wanId)
    return hubTableCoverage({ ...projection, hubs, spokes: projection.spokes.filter((spoke) => hubs.some((hub) => hub.id === spoke.hubId)) })
  })) as ReturnType<typeof hubTableCoverage>
  const limitationsByWan = new Map<string, string[]>()
  for (const gateway of topology.p2sGateways ?? []) {
    if (!gateway.enabled || gateway.status !== 'unknown') continue
    const hub = topology.vwanHubs.find(hub => hub.id === gateway.hubId)
    if (hub) {
      const wanId = resolvedWanId(hub)
      limitationsByWan.set(wanId, [...(limitationsByWan.get(wanId) ?? []), 'P2S gateway configuration is unknown; pool route presence and absence are not established.'])
    }
  }
  for (const vnet of topology.vnets) {
    const hub = topology.vwanHubs.find((hub) => hub.id === vnet.vwanHubAttachment?.hubId)
    if (!hub) continue
    const wanId = resolvedWanId(hub)
    limitationsByWan.set(wanId, [...(limitationsByWan.get(wanId) ?? []), ...connectionStaticLimitations(topology, vnet)])
  }
  for (const hub of topology.vwanHubs) {
    const statics = topology.vnets.filter((vnet) => vnet.vwanHubAttachment?.enabled && vnet.vwanHubAttachment.hubId === hub.id)
      .flatMap((vnet) => connectionStaticRoutes(topology, vnet))
    const nextHops = new Map<string, string>()
    for (const route of statics) {
      if (nextHops.has(route.prefix) && nextHops.get(route.prefix) !== route.appliance.id) {
        const wanId = resolvedWanId(hub)
        limitationsByWan.set(wanId, [...(limitationsByWan.get(wanId) ?? []), 'Multiple next hops for the same connection static prefix require exhaustive assessment.'])
        break
      }
      nextHops.set(route.prefix, route.appliance.id)
    }
  }
  for (const hub of topology.vwanHubs) for (const entry of Object.values(coverage[hub.id])) {
    const limitations = limitationsByWan.get(resolvedWanId(hub)) ?? []
    if (limitations.length) {
      entry.complete = false
      entry.limitations = [...entry.limitations, ...new Set(limitations)]
    }
  }
  if (topology.vnets.some((vnet) => vnet.vwanHubAttachment?.enabled && 'hubRouting' in vnet)) {
    for (const tables of Object.values(coverage)) for (const entry of Object.values(tables)) {
      entry.complete = false
      entry.limitations = ['Retained mixed hub policy configuration is not modeled; reachability is not established.']
    }
  }
  for (const link of topology.interWanVpns ?? []) {
    if (!link.enabled) continue
    if (link.status === 'unknown' || [link.aHubId, link.bHubId].some((id) => !coverage[id]?.[DEFAULT_HUB_TABLE]?.complete)) {
      for (const tables of Object.values(coverage)) for (const entry of Object.values(tables)) {
        entry.complete = false
        entry.limitations = [...entry.limitations, 'Inter-WAN VPN provenance or endpoint Default-table routing is incomplete; reachability and isolation are not established.']
      }
    }
  }
  return coverage
}
