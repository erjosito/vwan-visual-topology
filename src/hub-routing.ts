import type { Hub, HubRouteTable, HubRoutingConfiguration, Topology } from './model'
import { cidr, formatIpv4 } from './ipv4'
import { routingIntentConfigurationMatches, routingIntentConflicts } from './routing-intent'

export const DEFAULT_HUB_TABLE = 'defaultRouteTable'
export const NONE_HUB_TABLE = 'noneRouteTable'
export const hubRoutingCoverageMessage = 'Hub route-table configuration is unknown or unsupported; reachability is not established. See #22.'

const legacyRouting: HubRoutingConfiguration = {
  status: 'configured', associatedTableId: DEFAULT_HUB_TABLE, propagatedTableIds: [DEFAULT_HUB_TABLE], labels: ['default'],
}

export function p2sAttachments(topology: Pick<Topology, 'p2sGateways'>) {
  return (topology.p2sGateways ?? []).flatMap(gateway => gateway.configurations.map(config => {
    const limitations = [
      ...(gateway.scaleUnit !== undefined && gateway.scaleUnit > 20
        ? ['P2S pool allocation across multiple HA pairs (scaleUnit > 20) is not assessed.'] : []),
      ...(config.pools.some(pool => cidr(pool)?.length === 32)
        ? ['P2S /32 pools cannot be split into two HA-pair allocation routes; routing is not assessed.'] : []),
    ]
    const poolRoutes = limitations.length ? [] : config.pools.flatMap(pool => {
      const { network, length } = cidr(pool)!
      const halfSize = 2 ** (31 - length)
      return [network, network + halfSize].map(address => ({ pool, prefix: `${formatIpv4(address)}/${length + 1}` }))
    })
    return {
      ...config, poolRoutes, hubId: gateway.hubId, enabled: gateway.enabled, gatewayId: gateway.id,
      hubRouting: gateway.status === 'unknown' || limitations.length
        ? { ...config.hubRouting, status: 'unknown' as const, limitations: [...(config.hubRouting.limitations ?? []), ...limitations] }
        : config.hubRouting,
    }
  }))
}

export function hubRouteTables(hub: Pick<Hub, 'routeTables'>): HubRouteTable[] {
  const tables: HubRouteTable[] = [
    { id: DEFAULT_HUB_TABLE, name: 'Default', labels: ['default'] },
    { id: NONE_HUB_TABLE, name: 'None', labels: ['none'] },
  ]
  for (const table of hub.routeTables ?? []) {
    const index = tables.findIndex((entry) => entry.id === table.id)
    if (index < 0) tables.push(table)
    else tables[index] = table
  }
  return tables
}

export function hubRouteTableLabel(hubName: string, table: Pick<HubRouteTable, 'id' | 'name'>): string {
  const name = table.id === DEFAULT_HUB_TABLE ? 'default' : table.id === NONE_HUB_TABLE ? 'none' : table.name
  return `${hubName}/${name}`
}

type FirewallHub = Pick<Hub, 'firewall'> & { routingIntent: Pick<Hub['routingIntent'], 'private' | 'internet'> }

export function supportsHubStaticTable(hub: FirewallHub, table: HubRouteTable, hubCount: number): boolean {
  return hubCount === 1 && !!hub.firewall?.id.trim() && !!hub.firewall.name.trim()
    && (!(hub.routingIntent.private || hub.routingIntent.internet) || table.id === DEFAULT_HUB_TABLE) && table.id !== NONE_HUB_TABLE
    && !!table.staticRoutes?.length && table.staticRoutes.every((route) =>
      route.destinationType === 'CIDR' && route.nextHopType === 'ResourceId' && route.nextHop === hub.firewall!.id
      && !!route.name.trim() && route.destinations.length > 0 && route.destinations.every((prefix) => !!cidr(prefix)))
}

export function hubStaticPrefixes(hub: FirewallHub, table: HubRouteTable, hubCount: number) {
  return supportsHubStaticTable(hub, table, hubCount) ? table.staticRoutes!.flatMap((route, index) =>
    [...new Set(route.destinations)].map((prefix) => ({ prefix, name: route.name, index }))) : []
}

export function attachmentHubRouting(topology: Topology, attachmentId: string): HubRoutingConfiguration {
  const connection = topology.connections.find((entry) => entry.id === attachmentId)
  const hostId = connection?.transport === 'SpokeNVA' ? connection.spokeId : attachmentId
  return topology.spokes.find((entry) => entry.id === hostId)?.hubRouting
    ?? connection?.hubRouting ?? topology.erLinks?.find((entry) => entry.id === attachmentId)?.hubRouting
    ?? p2sAttachments(topology).find(entry => entry.id === attachmentId)?.hubRouting ?? legacyRouting
}

export function propagationLabels(config: HubRoutingConfiguration): string[] {
  if (config.labels.includes('none') || config.propagatedTableIds.includes(NONE_HUB_TABLE)) return []
  if (config.labels.length) return config.labels
  return config.propagatedTableIds.length ? [] : ['default']
}

export function propagatesLocally(config: HubRoutingConfiguration, table: HubRouteTable): boolean {
  return config.status !== 'unknown' && table.id !== NONE_HUB_TABLE && !config.propagatedTableIds.includes(NONE_HUB_TABLE) && !config.labels.includes('none')
    && (config.propagatedTableIds.includes(table.id) || propagationLabels(config).some((label) => table.labels.includes(label)))
}

export function propagatesRemotely(config: HubRoutingConfiguration, origin: HubRouteTable, destination: HubRouteTable, originTables: HubRouteTable[]): boolean {
  const labels = propagationLabels(config).filter((label) => destination.labels.includes(label))
  const matchingOrigins = originTables.filter((table) => table.id !== NONE_HUB_TABLE && labels.some((label) => table.labels.includes(label)))
  return config.status !== 'unknown' && origin.id !== NONE_HUB_TABLE && destination.id !== NONE_HUB_TABLE
    && !config.propagatedTableIds.includes(NONE_HUB_TABLE) && labels.length > 0
    && (!matchingOrigins.length || matchingOrigins.some((table) => table.id === origin.id))
}

export function hubTableCoverage(topology: Topology): Record<string, Record<string, { complete: boolean; limitations: string[] }>> {
  const attachments = [...topology.spokes, ...topology.connections, ...(topology.erLinks ?? []), ...p2sAttachments(topology)]
    .filter((entry) => !('enabled' in entry) || entry.enabled)
  const unknownAddresses = topology.spokes.some(spoke => spoke.addressSpaceStatus === 'unknown')
  const unknownPropagation = topology.hubs.some((hub) => hub.routeTablesStatus === 'unknown')
    || attachments.some((entry) => {
      const hub = topology.hubs.find((hub) => hub.id === entry.hubId)
      return hub && !routingIntentConfigurationMatches(hub, entry.hubRouting)
    })
    || topology.interWanVpns?.some((vpn) => vpn.enabled && vpn.status === 'unknown')
    || topology.azureImport?.hubs.some((hub) => hub.routingScopeComplete === false || hub.limitations.length > 0)
    || attachments.some((entry) => entry.hubRouting?.status === 'unknown' || entry.hubRouting?.limitations?.length)
  const remoteOnlySources = attachments.filter((entry) => {
    const hub = topology.hubs.find((hub) => hub.id === entry.hubId)
    if (!hub) return false
    const config = attachmentHubRouting(topology, entry.id)
    return config.status !== 'unknown' && !config.propagatedTableIds.includes(NONE_HUB_TABLE)
      && !hubRouteTables(hub).some((table) => propagatesLocally(config, table))
  })
  const unsupportedSources = topology.hubs.flatMap((hub) => hubRouteTables(hub)
    .filter((table) => table.staticRoutes?.length && !supportsHubStaticTable(hub, table, topology.hubs.length) || ((hub.routingIntent.private || hub.routingIntent.internet)
      && hubRouteTables(hub).some((entry) => ![DEFAULT_HUB_TABLE, NONE_HUB_TABLE].includes(entry.id))))
    .map((table) => ({ hubId: hub.id, table })))
  return Object.fromEntries(topology.hubs.map((hub) => [hub.id, Object.fromEntries(hubRouteTables(hub).map((table) => {
    const unsupported = unsupportedSources.some((source) => source.hubId === hub.id && source.table.id === table.id
      || source.table.labels.some((label) => table.labels.includes(label))
      || attachments.some((entry) => {
        if (entry.hubId !== source.hubId || entry.hubId === hub.id) return false
        const config = attachmentHubRouting(topology, entry.id)
        const originTables = hubRouteTables(topology.hubs.find((origin) => origin.id === source.hubId)!)
        return propagatesLocally(config, source.table) && propagatesRemotely(config, source.table, table, originTables)
      }))
      || remoteOnlySources.some((source) => source.hubId !== hub.id
        && propagationLabels(attachmentHubRouting(topology, source.id)).some((label) => table.labels.includes(label)))
      || (table.id !== DEFAULT_HUB_TABLE && table.id !== NONE_HUB_TABLE
        && topology.hubs.some((origin) => origin.routingIntent.private || origin.routingIntent.internet))
    const conflicts = hub.routingIntent.private || hub.routingIntent.internet ? routingIntentConflicts(hub) : []
    const complete = !unknownAddresses && !unknownPropagation && !unsupported && !conflicts.length
    return [table.id, { complete, limitations: complete ? [] : [
      ...(unknownAddresses ? ['VNet address space is unknown; routing coverage is incomplete.'] : []),
      ...(unknownPropagation || unsupported || conflicts.length ? [hubRoutingCoverageMessage, ...conflicts] : []),
      ...new Set(attachments.flatMap(entry => entry.hubRouting?.limitations ?? [])),
    ] }]
  }))]))
}
