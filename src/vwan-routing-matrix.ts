import type { HubRouteTable, HubRoutingConfiguration, Topology, Transport, VirtualWan } from './model'
import type { AzNetTopology } from './azure-net/model'
import { azHubRouting } from './azure-net/hub-routing'
import { attachmentHubRouting, DEFAULT_HUB_TABLE, hubRouteTables, NONE_HUB_TABLE, p2sAttachments,
  propagatesLocally, propagatesRemotely, propagationLabels } from './hub-routing'
import { nativeWanId, nativeWans, resolvedWanId, resolvedWans } from './wan-scopes'
import { routingIntentConfiguration, routingIntentManaged } from './routing-intent'

export type MatrixTopology = Topology | AzNetTopology
export type MatrixConnectionKind = Transport | 'VNet' | 'User VPN'
export type PropagationMarker = 'explicit' | 'label' | 'both' | 'default' | 'no' | 'unknown'
export type MatrixIssue = 'configuration-unknown' | 'inventory-unknown' | 'association-missing' | 'target-missing'
  | 'label-unmatched' | 'none-mixed' | 'export-unresolved'
export interface MatrixTable extends HubRouteTable { key: string; hubId: string }
export interface MatrixHub {
  id: string; key: string; name: string; tables: MatrixTable[]; inventoryUnknown: boolean; limitations: string[]
  sourceId?: string
  routingIntent: { private: boolean; internet: boolean }
}
export interface MatrixRow {
  key: string; id: string; name: string; hubId: string; kind: MatrixConnectionKind; enabled: boolean
  config: HubRoutingConfiguration; legacy: boolean; sourceIds: string[]; prefixes: string[]
  routingOwnerId?: string
  managed: boolean; policy?: HubRoutingConfiguration; issues: MatrixIssue[]; limitations: string[]
  association?: MatrixTable
  cells: { tableKey: string; marker: PropagationMarker; labels: string[]; originTableIds: string[] }[]
}
export interface RoutingMatrix { wan?: VirtualWan; hubs: MatrixHub[]; rows: MatrixRow[] }

export function vwanRoutingMatrix(topology: MatrixTopology, wanId: string): RoutingMatrix {
  const mixed = 'vwanHubs' in topology
  const allHubs = mixed ? topology.vwanHubs : topology.hubs
  const wan = (mixed ? resolvedWans(topology.wans, allHubs) : nativeWans(topology)).find(wan => wan.id === wanId)
  const hubs: MatrixHub[] = allHubs.filter(hub => (mixed ? resolvedWanId(hub) : nativeWanId(topology, hub)) === wanId).map(hub => {
    const capture = !mixed ? topology.azureImport?.hubs.find(entry => entry.hubId === hub.id) : undefined
    return {
      id: hub.id, key: JSON.stringify([wanId, hub.id]), name: hub.name, routingIntent: hub.routingIntent,
      sourceId: capture?.resourceId,
      inventoryUnknown: hub.routeTablesStatus === 'unknown',
      limitations: [...(capture?.limitations ?? []), ...(capture?.routingScopeComplete === false ? ['capture-scope-incomplete'] : [])],
      tables: hubRouteTables(hub).filter(table => table.id !== NONE_HUB_TABLE).map(table => ({
        ...table, hubId: hub.id, key: JSON.stringify([wanId, hub.id, table.id]),
      })),
    }
  })
  const attachments: { id: string; name: string; hubId?: string; kind: MatrixConnectionKind; enabled: boolean;
    config?: HubRoutingConfiguration; effectiveConfig: HubRoutingConfiguration; sourceIds?: string[]; routingOwnerId?: string; prefixes?: string[] }[] = mixed ? [
      ...topology.vnets.flatMap(vnet => vnet.vwanHubAttachment ? [{
        id: vnet.id, name: vnet.name, hubId: vnet.vwanHubAttachment.hubId, kind: 'VNet' as const, enabled: vnet.vwanHubAttachment.enabled,
        config: vnet.vwanHubAttachment.hubRouting, effectiveConfig: azHubRouting(vnet.vwanHubAttachment.hubRouting), prefixes: vnet.prefixes,
      }] : []),
      ...topology.erLinks.filter(link => link.targetKind === 'vwan-hub').map(link => ({
        ...link, hubId: link.targetId, kind: 'ExpressRoute' as const, config: link.hubRouting, effectiveConfig: azHubRouting(link.hubRouting),
      })),
      ...topology.vpnConnections.filter(link => link.targetKind === 'vwan-hub').map(link => ({
        ...link, hubId: link.targetId, kind: link.transport ?? 'VPN', config: link.hubRouting, effectiveConfig: azHubRouting(link.hubRouting),
      })),
    ] : [
      ...topology.spokes.map(spoke => ({
        ...spoke, kind: 'VNet' as const, enabled: true, config: spoke.hubRouting, effectiveConfig: attachmentHubRouting(topology, spoke.id),
        sourceIds: topology.azureImport?.spokes?.filter(entry => entry.spokeId === spoke.id)
          .flatMap(entry => [entry.resourceId, entry.virtualNetworkId]),
      })),
      ...topology.connections.map(connection => {
        const owner = connection.transport === 'SpokeNVA' ? topology.spokes.find(spoke => spoke.id === connection.spokeId) : undefined
        return { ...connection, kind: connection.transport, config: owner?.hubRouting ?? connection.hubRouting,
          effectiveConfig: attachmentHubRouting(topology, connection.id), routingOwnerId: owner?.id }
      }),
      ...(topology.erLinks ?? []).map(link => ({
        ...link, kind: 'ExpressRoute' as const, config: link.hubRouting, effectiveConfig: attachmentHubRouting(topology, link.id),
      })),
      ...p2sAttachments(topology).map(config => ({
        ...config, kind: 'User VPN' as const, config: config.hubRouting, effectiveConfig: config.hubRouting,
      })),
    ]
  const rows = hubs.flatMap(hub => attachments.filter(attachment => attachment.hubId === hub.id).map(attachment => {
    const config = attachment.effectiveConfig
    const legacy = !attachment.config
    const association = hub.tables.find(table => table.id === (config.associatedTableId ?? (legacy ? DEFAULT_HUB_TABLE : null)))
    const none = config.propagatedTableIds.includes(NONE_HUB_TABLE) || config.labels.includes('none')
    const issues = new Set<MatrixIssue>()
    if (config.status === 'unknown') issues.add('configuration-unknown')
    if (hub.inventoryUnknown) issues.add('inventory-unknown')
    if (!association) issues.add('association-missing')
    const missingIds = config.propagatedTableIds.filter(id => id !== NONE_HUB_TABLE && !hub.tables.some(table => table.id === id))
    if (missingIds.length) issues.add('target-missing')
    if (!none && propagationLabels(config).some(label => !hubs.some(hub => hub.tables.some(table => table.labels.includes(label))))) issues.add('label-unmatched')
    if (none && (config.propagatedTableIds.some(id => id !== NONE_HUB_TABLE) || config.labels.some(label => label !== 'none'))) issues.add('none-mixed')
    const origins = hub.tables.filter(table => propagatesLocally(config, table))
    const cells = hubs.flatMap(destination => destination.tables.map(table => {
      const local = hub.id === destination.id
      const labels = propagationLabels(config).filter(label => table.labels.includes(label))
      const explicit = local && config.propagatedTableIds.includes(table.id)
      const originTableIds = local ? [] : origins.filter(origin => propagatesRemotely(config, origin, table, hub.tables)).map(table => table.id)
      const eligible = local ? propagatesLocally(config, table) : originTableIds.length > 0
      const unresolvedExport = !local && !none && labels.length > 0 && !originTableIds.length
      if (unresolvedExport) issues.add('export-unresolved')
      let marker: PropagationMarker = 'no'
      if (eligible) marker = legacy || !config.labels.length && !config.propagatedTableIds.length ? 'default'
        : explicit && labels.length ? 'both' : explicit ? 'explicit' : 'label'
      if (config.status === 'unknown' || unresolvedExport || !eligible && !none
        && (hub.inventoryUnknown || destination.inventoryUnknown || missingIds.length > 0)) marker = 'unknown'
      return { tableKey: table.key, marker, labels, originTableIds }
    }))
    const managed = routingIntentManaged(hub)
    return {
      key: JSON.stringify([wanId, hub.id, attachment.kind, attachment.id]), id: attachment.id, name: attachment.name,
      hubId: hub.id, kind: attachment.kind, enabled: attachment.enabled, config, legacy, managed,
      routingOwnerId: attachment.routingOwnerId,
      sourceIds: attachment.sourceIds ?? [], prefixes: attachment.prefixes ?? [], policy: managed ? routingIntentConfiguration(hub) : undefined,
      association, cells, issues: [...issues], limitations: [...hub.limitations, ...(config.limitations ?? [])],
    }
  }))
  return { wan, hubs, rows }
}
