import type { Spoke, Topology } from './model'
import type { AzNetTopology, AzSite, AzVNet } from './azure-net/model'
import { attachmentHubRouting } from './hub-routing'

export interface SpokeGroup<T> {
  representative: T
  members: T[]
  hubId: string
}

function configurationKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(configurationKey).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value)
    .filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => `${JSON.stringify(key)}:${configurationKey(entry)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

function collectGroups<T extends { id: string }>(entries: T[], key: (entry: T) => { hubId: string; settings: unknown } | undefined): SpokeGroup<T>[] {
  const buckets = new Map<string, SpokeGroup<T>>()
  for (const entry of entries) {
    const config = key(entry)
    if (!config) continue
    const signature = configurationKey(config)
    const group = buckets.get(signature)
    if (group) group.members.push(entry)
    else buckets.set(signature, { representative: entry, members: [entry], hubId: config.hubId })
  }
  return [...buckets.values()].filter(group => group.members.length > 1)
}

export function groupVwanSpokes(topology: Topology, excluded: ReadonlySet<string> = new Set()): SpokeGroup<Spoke>[] {
  if (topology.application || topology.inventory) return []
  const transit = new Set([
    ...topology.connections.flatMap(connection => connection.spokeId ? [connection.spokeId] : []),
    ...topology.spokes.flatMap(spoke => spoke.nvaSpokeIds ?? []),
  ])
  return collectGroups(topology.spokes, spoke => {
    if (!spoke.hubId || excluded.has(spoke.id) || transit.has(spoke.id) || spoke.nvaSpokeIds?.length
      || spoke.addressSpaceStatus === 'unknown' || spoke.subnets?.length
      || topology.hubs.some(hub => hub.routeMapAssignments?.some(assignment => assignment.connectionId === spoke.id))) return
    const routing = attachmentHubRouting(topology, spoke.id)
    if (routing.status === 'unknown' || routing.limitations?.length) return
    const { id: _id, name: _name, label: _label, prefixes: _prefixes, hubRouting: _routing, ...settings } = spoke
    return { hubId: spoke.hubId, settings: { ...settings, propagateDefaultRoute: spoke.propagateDefaultRoute ?? false,
      hubRouting: { ...routing, propagatedTableIds: [...routing.propagatedTableIds].sort(), labels: [...routing.labels].sort() } } }
  })
}

export function isHubVnetRole(role: string): boolean {
  return role === 'hub' || role === 'hub-vnet' || role === 'transit' || role === 'transit-vnet'
}

export function groupAzNetSpokes(topology: AzNetTopology, excluded: ReadonlySet<string> = new Set()): SpokeGroup<AzVNet>[] {
  if (topology.application || topology.inventory) return []
  const groupedMembers = new Set(topology.connectedGroups?.flatMap(group => group.memberVnetIds))
  return collectGroups(topology.vnets, vnet => {
    if (excluded.has(vnet.id) || groupedMembers.has(vnet.id) || isHubVnetRole(vnet.role)
      || vnet.addressSpaceStatus === 'unknown' || !vnet.prefixes.length || vnet.gateways.length || vnet.appliances.length || vnet.routeServer
      || vnet.subnets.some(subnet => subnet.privateEndpoints?.length || subnet.internetEgressStatus === 'unknown')) return
    const peerings = topology.vnetPeerings.filter(link => link.vnetAId === vnet.id || link.vnetBId === vnet.id)
    let hubId: string
    let connection: unknown
    if (vnet.vwanHubAttachment) {
      if (peerings.length || !vnet.vwanHubAttachment.enabled || vnet.vwanHubAttachment.hubRouting?.status === 'unknown'
        || vnet.vwanHubAttachment.hubRouting?.limitations?.length
        || topology.vwanHubs.some(hub => hub.routeMapAssignments?.some(assignment => assignment.connectionId === vnet.id))) return
      hubId = vnet.vwanHubAttachment.hubId
      connection = vnet.vwanHubAttachment
    } else {
      if (peerings.length !== 1) return
      const peering = peerings[0]
      if (!peering.enabled || peering.scope?.type === 'subnets') return
      const isA = peering.vnetAId === vnet.id
      const hub = topology.vnets.find(node => node.id === (isA ? peering.vnetBId : peering.vnetAId))
      if (!hub || !isHubVnetRole(hub.role)) return
      hubId = hub.id
      connection = { toHub: isA ? peering.aToB : peering.bToA, fromHub: isA ? peering.bToA : peering.aToB }
    }
    const { id: _id, name: _name, label: _label, prefixes: _prefixes, x: _x, y: _y,
      subnets: _subnets, vwanHubAttachment: _attachment, ...settings } = vnet
    const subnets = vnet.subnets.map(({ id: _id, name: _name, prefix: _prefix, ...settings }) => settings)
      .sort((a, b) => configurationKey(a).localeCompare(configurationKey(b)))
    return { hubId, settings: { ...settings, subnets, connection } }
  })
}

export function spokeGroupProjection<T extends { id: string }>(nodes: T[], groups: SpokeGroup<T>[]) {
  const byRepresentative = new Map(groups.map(group => [group.representative.id, group]))
  const hidden = new Set(groups.flatMap(group => group.members.slice(1).map(member => member.id)))
  return { byRepresentative, hidden, visible: hidden.size ? nodes.filter(node => !hidden.has(node.id)) : nodes }
}

export function groupAzNetSites(topology: AzNetTopology, excluded: ReadonlySet<string> = new Set()): SpokeGroup<AzSite>[] {
  if (topology.application || topology.inventory) return []
  return collectGroups(topology.sites, site => {
    if (excluded.has(site.id) || site.vpnRouting || site.routeMapAssignments?.length
      || topology.siteLinks.some(link => link.siteAId === site.id || link.siteBId === site.id)) return
    const er = topology.erLinks.filter(link => link.targetKind === 'site' && link.targetId === site.id)
    const vpn = topology.vpnConnections.filter(link => link.siteId === site.id)
    if ((!er.length && !vpn.length) || !site.prefixes.length) return
    const connectionIds = new Set([...er, ...vpn].map(link => link.id))
    if (topology.vwanHubs.some(hub => hub.routeMapAssignments?.some(assignment => connectionIds.has(assignment.connectionId)))) return
    if (er.some(link => link.hubRouting?.status === 'unknown' || link.hubRouting?.limitations?.length)) return
    if (vpn.some(link => link.underlay || link.tunnels?.length || link.capturedConfiguration
      || link.hubRouting?.status === 'unknown' || link.hubRouting?.limitations?.length)) return
    const connections = [
      ...er.map(({ id: _id, name: _name, targetId: _targetId, ...settings }) => ({ kind: 'er', ...settings })),
      ...vpn.map(({ id: _id, name: _name, siteId: _siteId, ...settings }) => ({ kind: 'vpn', ...settings })),
    ].sort((a, b) => configurationKey(a).localeCompare(configurationKey(b)))
    const { id: _id, name: _name, label: _label, prefixes: _prefixes, asn: _asn, x: _x, y: _y, ...settings } = site
    return { hubId: '', settings: { ...settings, connections } }
  })
}
