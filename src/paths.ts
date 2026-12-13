import type { ObjectSelection, Topology } from './model'
import { topologyObject } from './model'
import type { FlowPath, Simulation } from './routing'
import { traceFlow } from './routing'
import { azureRoutesAtSites } from './site-routing'
import type { SiteAdvertisement } from './site-routing'
export { azureRoutesAtSites } from './site-routing'
export type { SiteAdvertisement } from './site-routing'
import { downstreamVnetForAddress, resolveAttachment, standaloneSites } from './topology-graph'
import { cidr, contains, ipv4 } from './validation'
import { attachmentHubRouting, DEFAULT_HUB_TABLE, hubRoutingCoverageMessage } from './hub-routing'
import { p2sClientRoutes, p2sLimitation } from './p2s'
import { wanBranchTransit } from './wan-scopes'

export type PathNode = ObjectSelection & { kind: 'hub' | 'spoke' | 'site' | 'p2sClient' }
export interface NodePath extends FlowPath { sourceP2sClientId?: string; sourceConnectionId?: string; sourceSiteHops?: string[]; sourceSiteLinkIds?: string[]; sourceErLinkIds?: string[]; sourceSpokeId?: string; sourceNvaSpokeId?: string }
export interface GroupPath extends NodePath {
  sourceName: string; destinationPrefix: string; destinationName: string
  sourceNode?: PathNode; targetNode?: PathNode; direction?: 'forward' | 'return'
}
export type PathGroup = 'vnets' | 'sites' | 'everywhere'
export type PathDirection = 'to' | 'from'

export function nodePrefixes(topology: Topology, node: PathNode): string[] {
  if (node.kind === 'p2sClient') {
    const client = topology.p2sClients?.find(client => client.id === node.id)
    return client ? [`${client.address}/32`] : []
  }
  if (node.kind === 'spoke') return topology.spokes.find((s) => s.id === node.id)?.prefixes ?? []
  if (node.kind === 'hub') return topology.spokes.filter((s) => s.hubId === node.id).flatMap((s) => s.prefixes)
  const site = topology.sites.find((s) => s.id === node.id)
  return site?.prefixes.length ? site.prefixes : [...new Set(site?.vpnStaticRoutes?.map((r) => r.prefix) ?? [])]
}

export function traceGroupedPaths(topology: Topology, simulation: Simulation, anchor: PathNode, direction: PathDirection, group: PathGroup): GroupPath[] {
  const object = topologyObject(topology, anchor)
  if (!simulation.converged || !object) return []
  const nodes = [
    ...(group !== 'sites' ? topology.spokes.map((spoke) => ({ ...spoke, kind: 'spoke' as const })) : []),
    ...(group !== 'vnets' ? standaloneSites(topology).map((site) => ({ ...site, kind: 'site' as const })) : []),
    ...(group === 'everywhere' ? (topology.p2sClients ?? []).map(client => ({ ...client, kind: 'p2sClient' as const })) : []),
  ].filter((node) => node.kind !== anchor.kind || node.id !== anchor.id)
  const needsSiteRoutes = (node: PathNode) => node.kind === 'site' || (node.kind === 'spoke' && !topology.spokes.find((s) => s.id === node.id)?.hubId)
  const siteRoutes = (direction === 'to' ? needsSiteRoutes(anchor) : nodes.some(needsSiteRoutes))
    ? azureRoutesAtSites(topology, simulation) : undefined
  if (direction === 'from') {
    return nodes.flatMap((source) => [...new Set(nodePrefixes(topology, anchor))].flatMap((prefix) =>
      traceNodePath(topology, simulation, source, prefix.split('/')[0], siteRoutes)
        .map((path) => ({ ...path, sourceName: source.name, destinationPrefix: prefix, destinationName: object.name,
          sourceNode: { kind: source.kind, id: source.id }, targetNode: anchor }))))
  }
  const destinations = new Map<string, string[]>()
  for (const node of nodes) {
    for (const prefix of nodePrefixes(topology, node)) {
      destinations.set(prefix, [...new Set([...(destinations.get(prefix) ?? []), node.name])])
    }
  }
  return [...destinations].flatMap(([prefix, names]) => {
    const owners = nodes.filter((node) => nodePrefixes(topology, node).includes(prefix))
    return traceNodePath(topology, simulation, anchor, prefix.split('/')[0], siteRoutes)
      .map((path) => ({ ...path, sourceName: object.name, destinationPrefix: prefix, destinationName: names.join(', '),
        sourceNode: anchor, ...(owners.length === 1 ? { targetNode: { kind: owners[0].kind, id: owners[0].id } } : {}) }))
  })
}

export function traceNodePath(topology: Topology, simulation: Simulation, source: PathNode, destination: string, siteRoutes?: ReturnType<typeof azureRoutesAtSites>, hubTableId = DEFAULT_HUB_TABLE): NodePath[] {
  const address = ipv4(destination)
  if (address === undefined || !simulation.converged) return []
  if (source.kind === 'p2sClient') {
    const client = topology.p2sClients?.find(client => client.id === source.id)
    const gateway = topology.p2sGateways?.find(gateway => gateway.id === client?.gatewayId)
    if (!client || !gateway) return []
    const result = p2sClientRoutes(topology, simulation, client)
    const stopped = (status: FlowPath['status'], reason: string): NodePath[] => [{
      hubs: [], status, traceComplete: status !== 'unknown', termination: status === 'unknown' ? 'unknown-context' : 'no-route',
      steps: [reason, p2sLimitation],
    }]
    if (!result.complete) return stopped('unknown', 'P2S client routes or gateway routing are unknown.')
    if (!client.connected || !gateway.enabled) return stopped('unreachable', 'P2S client or gateway is disabled.')
    if ((topology.p2sGateways ?? []).some(gateway => gateway.configurations.some(config => config.pools.some(pool => contains(pool, address))))) {
      return stopped('unknown', 'P2S client-to-client traffic is not assessed.')
    }
    if (!result.prefixes.some(prefix => contains(prefix, address))) return stopped('unreachable', 'No client-installed or declared route for this destination.')
    const row = (simulation.bgpTables[gateway.hubId] ?? []).filter(row => contains(row.prefix, address))
      .sort((a, b) => cidr(b.prefix)!.length - cidr(a.prefix)!.length)[0]
    if (row?.selected.some(route => route.transport !== 'VNet' && !wanBranchTransit(topology, route.originHubId))) {
      return stopped('unreachable', 'WAN branch-to-branch propagation does not supply this route to the P2S client.')
    }
    return traceFlow(topology, simulation, gateway.hubId, destination).map(path => ({
      ...path, sourceP2sClientId: client.id,
      steps: [`P2S client ${client.name} (${client.address}) via ${gateway.name}; client routes: ${client.routes.status}.`, ...path.steps, p2sLimitation],
    }))
  }
  if (source.kind !== 'site') {
    const spoke = source.kind === 'spoke' ? topology.spokes.find((s) => s.id === source.id) : undefined
    if (spoke?.prefixes.some((prefix) => contains(prefix, address))) return [{
      hubs: [], siteId: spoke.id, steps: ['Destination is within the source spoke; no Virtual WAN hop is required.'], status: 'delivered',
      termination: 'owner', terminalKind: 'spoke', traceComplete: true,
    }]
    if (spoke && !spoke.hubId) {
      if (!spoke.nvaSpokeIds?.length) return [{
        hubs: [], steps: ['Standalone VNet is not connected to a Virtual WAN hub or spoke NVA.'], status: 'unreachable',
        termination: 'no-route', traceComplete: true,
      }]
      const nvaConns = topology.connections.filter((c) => c.enabled && c.transport === 'SpokeNVA' && c.spokeId && spoke.nvaSpokeIds?.includes(c.spokeId))
      if (!nvaConns.length) return [{
        hubs: [], steps: ['No enabled spoke BGP NVA is attached to this VNet.'], status: 'unreachable',
        termination: 'no-route', traceComplete: true,
      }]
      const learned = siteRoutes ?? azureRoutesAtSites(topology, simulation)
      if (!learned.converged) return [{ hubs: [], steps: ['On-premises Azure advertisement propagation did not converge.'], status: 'unreachable', termination: 'nonconverged', traceComplete: false }]
      const candidateConns = nvaConns.flatMap((conn) => (learned.tables[conn.siteId] ?? [])
        .filter((r) => contains(r.prefix, address))
        .map((route) => ({ conn, route })))
      if (!candidateConns.length) return [{
        hubs: [], steps: ['No route at the attached spoke BGP NVA for this destination.'], status: 'unreachable',
        termination: 'no-route', traceComplete: learned.selectionComplete,
      }]
      const longest = Math.max(...candidateConns.map((c) => cidr(c.route.prefix)!.length))
      const longestMatches = candidateConns.filter((c) => cidr(c.route.prefix)!.length === longest)
      const shortest = Math.min(...longestMatches.map((c) => c.route.asPath.length))
      const winningConns = [...new Map(longestMatches.filter((c) => c.route.asPath.length === shortest).map((c) => [c.conn.id, c.conn])).values()]
      return winningConns.flatMap((conn) => traceNodePath(topology, simulation, { kind: 'site', id: conn.siteId }, destination, learned).map((path) => ({
        ...path,
        sourceSpokeId: spoke.id,
        sourceNvaSpokeId: conn.spokeId,
        steps: [`Exit downstream VNet ${spoke.name} via spoke NVA on ${topology.spokes.find((s) => s.id === conn.spokeId)?.name ?? conn.spokeId}.`, ...path.steps],
      })))
    }
    const hubId = source.kind === 'hub' ? source.id : spoke?.hubId
    const tableId = spoke ? attachmentHubRouting(topology, spoke.id).associatedTableId : hubTableId
    return hubId ? traceFlow(topology, simulation, hubId, destination, tableId ?? '').map((path) => ({
      ...path, ...(spoke && path.hubs.length ? { sourceSpokeId: spoke.id } : {}),
    })) : []
  }
  if (Object.values(simulation.hubTableCoverage ?? {}).some((tables) => tables[DEFAULT_HUB_TABLE]?.complete === false)) {
    return [{ hubs: [], status: 'unknown', termination: 'unknown-context', traceComplete: false,
      steps: [...new Set(Object.values(simulation.hubTableCoverage ?? {}).flatMap(tables =>
        tables[DEFAULT_HUB_TABLE]?.limitations ?? [hubRoutingCoverageMessage]))] }]
  }
  const learned = siteRoutes ?? azureRoutesAtSites(topology, simulation)
  if (!learned.converged) return [{ hubs: [], steps: ['On-premises Azure advertisement propagation did not converge.'], status: 'unreachable', termination: 'nonconverged', traceComplete: false }]
  const routes = (learned.tables[source.id] ?? []).filter((r) => contains(r.prefix, address))
  const longest = Math.max(...routes.map((r) => cidr(r.prefix)!.length))
  const matches = routes.filter((r) => cidr(r.prefix)!.length === longest)
  const shortest = Math.min(...matches.map((r) => r.asPath.length))
  const preferred = matches.filter((r) => r.asPath.length === shortest).slice(0, 32)
  if (!preferred.length) return [{ hubs: [], steps: ['No BGP route at the source site. Azure routes must be advertised on an enabled connection.'], status: 'unreachable', termination: 'no-route', traceComplete: learned.selectionComplete }]
  const contributions = (route: SiteAdvertisement): SiteAdvertisement[] => {
    if (!route.forwardingRoutes) return [route]
    const matches = route.forwardingRoutes.filter((child) => contains(child.prefix, address)).flatMap((child) => contributions(child as SiteAdvertisement))
    const longest = Math.max(...matches.map((child) => cidr(child.prefix)!.length))
    return matches.filter((child) => cidr(child.prefix)!.length === longest)
  }
  const paths = preferred.flatMap((selected): NodePath[] => {
    const actual = contributions(selected)
    if (!actual.length) return [{ hubs: [], steps: ['The mapped summary has no known contributing route for this destination.'], status: 'unreachable', termination: 'summary-hole', lookupPrefix: selected.prefix }]
    return actual.flatMap((route): NodePath[] => {
      const steps = [
        ...(selected.localPreference !== undefined ? [`Local preference: ${selected.localPreference}.`] : []),
        `Source site: longest prefix ${selected.prefix}, shortest AS path ${selected.asPath.join(' ') || 'local'}.`,
      ]
      if (!route.connectionId) {
        const terminalSiteId = route.sitePath.at(-1)
        const downstreamHit = downstreamVnetForAddress(topology, terminalSiteId, address)
        const downstreamVnet = downstreamHit?.spoke
        const terminalNvaSpokeId = downstreamHit?.nvaSpokeId
        return [{
          hubs: [], siteHops: route.sitePath, siteLinkIds: route.siteLinkIds,
          ...(route.erLinkIds?.length ? { erLinkIds: route.erLinkIds, sourceErLinkIds: route.erLinkIds } : {}),
          siteId: downstreamVnet?.id ?? terminalSiteId,
          ...(downstreamVnet && terminalNvaSpokeId ? { nvaSpokeId: terminalNvaSpokeId } : {}),
          steps: [
            ...steps,
            ...(route.erLinkIds?.length ? ['ExpressRoute Global Reach transit via Microsoft Enterprise Edge (AS 12076).'] : []),
            ...(downstreamVnet ? [`Downstream VNet: ${downstreamVnet.name}.`] : []),
          ],
          status: 'delivered', termination: 'owner',
          terminalKind: downstreamVnet ? 'spoke' : 'site', lookupPrefix: selected.prefix,
        }]
      }
      const connection = resolveAttachment(topology, route.connectionId)
      const erHub = connection?.kind === 'erLink' ? topology.erLinks?.find((link) => link.id === route.erHubLinkId) : undefined
      const hubId = connection?.hubId ?? erHub?.hubId
      if (!connection || !hubId) return [{ hubs: [], steps: [...steps, 'The Azure attachment is unavailable.'], status: 'unreachable', termination: 'attachment-unavailable', lookupPrefix: selected.prefix }]
      const combinedSourceErLinkIds = [...(route.erLinkIds ?? []), ...(erHub ? [connection.id, erHub.id] : [])]
      return traceFlow(topology, simulation, hubId, destination, attachmentHubRouting(topology, erHub?.id ?? connection.id).associatedTableId ?? '').map((path) => {
        const loop = path.siteHops?.some((id) => route.sitePath.includes(id))
        const unsupportedInspection = path.firewalls?.some((id) => {
          const hub = topology.hubs.find((hub) => hub.id === id)
          return hub?.firewall && !hub.routingIntent.private && !hub.routingIntent.internet && hub.routeTables?.some((table) => table.staticRoutes?.length)
        })
          && path.terminalKind === 'site'
        return {
          ...path, sourceConnectionId: connection.id, sourceSiteHops: route.sitePath, sourceSiteLinkIds: route.siteLinkIds,
          ...(connection.kind === 'connection' && connection.spokeId ? { sourceNvaSpokeId: connection.spokeId } : {}),
          ...(combinedSourceErLinkIds.length ? { sourceErLinkIds: combinedSourceErLinkIds } : {}),
          status: unsupportedInspection ? 'unknown' : loop ? 'loop' : path.status,
          termination: unsupportedInspection ? 'unknown-context' : loop ? 'loop' : path.termination,
          steps: [...steps, `Enter Azure via ${connection.name}${erHub ? ` → ${topology.erLocations?.find((location) => location.id === erHub.locationId)?.name} → ${erHub.name}` : ''}.`, ...path.steps,
            ...(unsupportedInspection ? ['Static hub Firewall branch-to-branch inspection is not supported; use routing intent.'] : []),
            ...(loop ? ['The selected Azure route returns to the source-side site path.'] : [])],
        }
      })
    })
  })
  const complete = learned.selectionComplete && paths.length <= 128 && paths.every((path) => path.traceComplete !== false)
  return paths.slice(0, 128).map((path) => ({ ...path, traceComplete: complete }))
}
