import { armKey, normalizeObservedPrefix, type AzureObservation } from '../azure-observation'
import type { AzNetTopology } from './model'
import type { AzSimulationResult } from './engine'

export interface AzWanTableComparison {
  resourceId: string
  hubName: string
  tableId: string
  capturedAt: string
  status: string
  rows: { prefix: string; status: 'match' | 'different' | 'unknown'; observed: string; predicted: string; reason: string }[]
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
      && table.status === 'complete' && age >= 0 && age <= 86400000
      && simulation.vwanHubTableCoverage[hub.id]?.[tableId]?.complete
    const rows: AzWanTableComparison['rows'] = table.routes.flatMap(route => route.addressPrefixes.map(raw => {
      const prefix = normalizeObservedPrefix(raw)
      const selected = routes?.filter(candidate => candidate.preferred && candidate.prefix === prefix) ?? []
      const observed = route.nextHops.map(next => {
        const connection = observation.hubs.flatMap(hub => hub.spokes).find(spoke => armKey(spoke.resourceId) === armKey(next))
        const targetHub = topology.azureImport?.hubs.find(hub => armKey(hub.resourceId) === armKey(next))
        return connection && topology.vnets.some(vnet => vnet.id === connection.importedId)
          && /virtual.?network.?connection/i.test(route.nextHopType.replaceAll(' ', ''))
          ? `vnet:${connection.importedId}`
          : targetHub && topology.vwanHubs.some(hub => hub.id === targetHub.hubId)
            && /hub/i.test(route.nextHopType) ? `hub:${targetHub.hubId}` : undefined
      })
      const predicted = selected.map(candidate => candidate.nextHopKind === 'local' && candidate.originProtocol === 'VNet'
        && topology.vnets.some(vnet => vnet.id === candidate.nextHopId)
        ? `vnet:${candidate.nextHopId}` : candidate.nextHopKind === 'vwan-hub' ? `hub:${candidate.nextHopId}` : undefined)
      const comparable = complete && !!prefix && observed.length > 0 && observed.every(Boolean)
        && selected.length > 0 && predicted.every(Boolean) && selected.every(candidate => candidate.tieSelection !== 'unresolved')
      const canonical = (values: (string | undefined)[]) => JSON.stringify([...new Set(values)].sort())
      return { prefix: prefix ?? raw, status: comparable ? canonical(observed) === canonical(predicted) ? 'match' as const : 'different' as const : 'unknown' as const,
        observed: route.nextHops.join(', '), predicted: selected.map(candidate => candidate.nextHopName).join(', '),
        reason: comparable ? 'Compared exact-prefix selected original next-hop identities only; AS paths, firewall policy and live delivery are not certified.'
          : 'Unmapped, missing, stale, partial or unsupported table/next-hop evidence is not compared. Route absence is not inferred.' }
    }))
    if (!rows.length) rows.push({ prefix: '(no observed routes)', status: 'unknown', observed: table.status, predicted: '',
      reason: 'An empty or unavailable observed table does not establish complete expected routing or isolation.' })
    return { resourceId: table.resourceId, hubName: hub?.name ?? table.hubResourceId, tableId, capturedAt: table.capturedAt, status: table.status, rows }
  }))
}
