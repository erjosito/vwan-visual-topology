import { armKey, normalizeObservedPrefix, normalizeObservedAsPath, type AzureObservation } from '../azure-observation'
import type { AzNetTopology } from './model'
import type { AzSimulationResult } from './engine'
import { cidr } from '../ipv4'

export interface AzWanTableComparison {
  resourceId: string
  hubName: string
  tableId: string
  capturedAt: string
  status: string
  rows: {
    prefix: string; status: 'match' | 'different' | 'unknown'; observed: string; predicted: string; reason: string;
    assessment?: 'exact' | 'address-coverage-only' | 'unknown'; blockers?: string[];
  }[]
}

export function compareWanObservations(topology: AzNetTopology, simulation: AzSimulationResult, observations: AzureObservation[], now = Date.now()): AzWanTableComparison[] {
  return observations.flatMap(observation => observation.tables.map(table => {
    const source = topology.azureImport?.hubs.find(hub => armKey(hub.resourceId) === armKey(table.hubResourceId))
    const hub = topology.vwanHubs.find(hub => hub.id === source?.hubId)
    const observedTableId = table.resourceId.slice(table.resourceId.lastIndexOf('/') + 1)
    const tableId = (hub ? Object.keys(simulation.vwanHubTables[hub.id] ?? {})
      .find(id => id.toLowerCase() === observedTableId.toLowerCase()) : undefined) ?? observedTableId
    const routes = hub ? simulation.vwanHubTables[hub.id]?.[tableId] : undefined
    const age = now - Date.parse(table.capturedAt)
    const complete = !!hub && !!routes && observation.inventoryComplete
      && table.status === 'complete' && table.warnings.length === 0 && age >= 0 && age <= 86400000
      && simulation.vwanHubTableCoverage[hub.id]?.[tableId]?.complete
    const rows: AzWanTableComparison['rows'] = table.routes.flatMap(route => route.addressPrefixes.map(raw => {
      const prefix = normalizeObservedPrefix(raw)
      const selected = routes?.filter(candidate => candidate.preferred && candidate.prefix === prefix) ?? []
      const protocol = /expressroute/i.test(route.nextHopType) ? 'ExpressRoute'
        : /vpn.?s2s.?gateway|vpngateway/i.test(route.nextHopType) ? 'VPN' : undefined
      const branches = topology.azureImport?.branches?.filter(branch => branch.hubId === hub?.id && branch.protocol === protocol) ?? []
      const staticConnections = topology.azureImport?.staticInterWanConnections?.filter(connection =>
        connection.hubId === hub?.id && Math.abs(Date.parse(connection.capturedAt) - Date.parse(table.capturedAt)) <= 86400000) ?? []
      const staticNextHop = (next: string) => {
        const matches = staticConnections.filter(connection =>
          (armKey(connection.gatewayResourceId) === armKey(next) || armKey(connection.resourceId) === armKey(next))
          && connection.prefixes.includes(prefix ?? '')
          && topology.interWanVpns?.some(vpn => vpn.id === connection.interWanVpnId && vpn.enabled && vpn.status !== 'unknown'
            && ((vpn.aHubId === connection.hubId && vpn.bHubId === connection.peerHubId && vpn.bToA.includes(prefix ?? ''))
              || (vpn.bHubId === connection.hubId && vpn.aHubId === connection.peerHubId && vpn.aToB.includes(prefix ?? '')))))
        return matches.length === 1 ? matches[0] : undefined
      }
      const staticRoute = protocol === 'VPN' && route.nextHops.length > 0 && route.nextHops.every(next => !!staticNextHop(next))
      // Gateway identity is weaker than connection identity; only a unique captured
      // branch can be resolved through a gateway-only observed next hop.
      const observedBranch = (next: string) => {
        const exact = branches.find(branch => armKey(branch.resourceId) === armKey(next))
        if (exact) return exact
        const gateway = branches.filter(branch => armKey(branch.gatewayResourceId) === armKey(next))
        return gateway.length === 1 ? gateway[0] : undefined
      }
      const observed = route.nextHops.map(next => {
        const staticConnection = staticRoute ? staticNextHop(next) : undefined
        if (staticConnection) return `static:${staticConnection.interWanVpnId}:${staticConnection.peerHubId}`
        const branch = observedBranch(next)
        if (branch) return `${branch.protocol}:${branch.importedId}`
        const connection = observation.hubs.flatMap(hub => hub.spokes).find(spoke => armKey(spoke.resourceId) === armKey(next))
        const targetHub = topology.azureImport?.hubs.find(hub => armKey(hub.resourceId) === armKey(next))
        return connection && topology.vnets.some(vnet => vnet.id === connection.importedId)
          && /virtual.?network.?connection/i.test(route.nextHopType.replaceAll(' ', ''))
          ? `vnet:${connection.importedId}`
          : targetHub && topology.vwanHubs.some(hub => hub.id === targetHub.hubId)
            && /hub/i.test(route.nextHopType) ? `hub:${targetHub.hubId}` : undefined
      })
      const predicted = selected.map(candidate => {
        if (staticRoute && candidate.vpnStatic && candidate.interWanVpnId) {
          return `static:${candidate.interWanVpnId}:${candidate.nextHopId}`
        }
        const branch = topology.azureImport?.branches?.find(branch => branch.hubId === hub?.id
          && branch.importedId === candidate.connectionId && branch.protocol === candidate.originProtocol)
        if (branch) return `${branch.protocol}:${branch.importedId}`
        return candidate.nextHopKind === 'local' && candidate.originProtocol === 'VNet'
        && topology.vnets.some(vnet => vnet.id === candidate.nextHopId)
        ? `vnet:${candidate.nextHopId}` : candidate.nextHopKind === 'vwan-hub' ? `hub:${candidate.nextHopId}` : undefined
      })
      const observedPath = normalizeObservedAsPath(route.asPath)
      const pathComparable = !!protocol && observedPath !== undefined && observedPath !== ''
      const blockers: string[] = []
      if (!hub || !routes) blockers.push('No original hub/table mapping.')
      if (!observation.inventoryComplete) blockers.push('Capture inventory is incomplete.')
      if (table.status !== 'complete' || table.warnings.length) blockers.push('Observed table is partial, unavailable or has warnings.')
      if (!Number.isFinite(age) || age < 0 || age > 86400000) blockers.push('Observed table timestamp is stale, invalid or in the future.')
      if (hub && !simulation.vwanHubTableCoverage[hub.id]?.[tableId]?.complete) blockers.push('Modeled table coverage is incomplete; unknown competing sources cannot be excluded.')
      if (!prefix) blockers.push('Observed prefix is unsupported.')
      if (!observed.length || observed.some(value => !value)) blockers.push('Observed next-hop identity is missing or ambiguous.')
      if (!selected.length) blockers.push('No exact-prefix preferred modeled route; absence is not graded.')
      if (predicted.some(value => !value)) blockers.push('Modeled next-hop kind has no supported observation identity mapping.')
      if (selected.some(candidate => candidate.tieSelection === 'unresolved')) blockers.push('Modeled tie selection is unresolved.')
      if (protocol && (staticRoute ? observedPath !== '' : !pathComparable
        || topology.azureImport?.externalAdvertisementProvenance?.complete !== true)) {
        blockers.push(staticRoute ? 'Static VPN observation has a nonempty or invalid AS path.'
          : 'BGP comparison requires a nonempty AS path and complete independent external advertisements; static VPN identity has not been established.')
      }
      const comparable = complete && blockers.length === 0
      const canonical = (values: (string | undefined)[]) => JSON.stringify([...new Set(values)].sort())
      const match = canonical(observed) === canonical(predicted)
        && (!protocol || staticRoute || selected.every(candidate => candidate.asPath.join(' ') === observedPath))
      const range = prefix ? cidr(prefix) : undefined
      const poolCoverage = complete && range && topology.p2sGateways?.filter(gateway =>
        gateway.hubId === hub?.id && gateway.enabled && gateway.status === 'captured').flatMap(gateway =>
        gateway.configurations.filter(config => config.hubRouting.status !== 'unknown').flatMap(config => config.pools))
        .find(pool => {
          const configured = cidr(pool)
          if (!configured || range.network < configured.network
            || range.network + 2 ** (32 - range.length) > configured.network + 2 ** (32 - configured.length)) return false
          const intervals = table.routes.filter(candidate => candidate.nextHopType === route.nextHopType
            && canonical(candidate.nextHops) === canonical(route.nextHops))
            .flatMap(candidate => candidate.addressPrefixes.map(cidr).filter(value => !!value))
            .filter(value => value.network >= configured.network
              && value.network + 2 ** (32 - value.length) <= configured.network + 2 ** (32 - configured.length))
            .sort((a, b) => a.network - b.network)
          let cursor = configured.network
          for (const interval of intervals) {
            if (interval.network !== cursor) return false
            cursor += 2 ** (32 - interval.length)
          }
          return cursor === configured.network + 2 ** (32 - configured.length)
        })
      return { prefix: prefix ?? raw, status: comparable ? match ? 'match' as const : 'different' as const : 'unknown' as const,
        assessment: comparable ? 'exact' as const : poolCoverage ? 'address-coverage-only' as const : 'unknown' as const,
        blockers,
        observed: `${route.nextHops.join(', ')}${protocol ? ` · ${protocol} · AS ${route.asPath}` : ''}`,
        predicted: selected.map(candidate => `${candidate.nextHopName}${protocol ? ` · ${candidate.originProtocol} · AS ${candidate.asPath.join(' ')}` : ''}`).join(', '),
        reason: comparable ? staticRoute
          ? 'Compared exact-prefix selected static inter-WAN identity using independent gateway/site/link ownership and directional exports. Empty AS path is not a BGP assertion; no live delivery or instance selection is certified.'
          : protocol
          ? 'Compared exact-prefix selected original branch identity, protocol and AS path against independently supplied external advertisements; not vendor internals, convergence or live delivery.'
          : 'Compared exact-prefix selected original next-hop identities only; AS paths, firewall policy and live delivery are not certified.'
          : poolCoverage
            ? `Observed prefixes cover configured P2S pool ${poolCoverage}, but the observed gateway label does not establish P2S origin/instance ownership. Address coverage only, not an exact next-hop match.`
            : `${blockers.join(' ')} Route absence is not inferred.` }
    }))
    if (!rows.length) rows.push({ prefix: '(no observed routes)', status: 'unknown', observed: table.status, predicted: '',
      reason: 'An empty or unavailable observed table does not establish complete expected routing or isolation.' })
    return { resourceId: table.resourceId, hubName: hub?.name ?? table.hubResourceId, tableId, capturedAt: table.capturedAt, status: table.status, rows }
  }))
}
