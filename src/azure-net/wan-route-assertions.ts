import { armKey, normalizeObservedPrefix, type AzureObservation } from '../azure-observation-data'

export interface WanObservedRouteRequirement {
  id: string
  hubResourceId: string
  tableResourceId: string
  prefix: string
  expectation: 'present' | 'absent'
}

export interface WanObservedRouteAssessment {
  id: string
  outcome: 'satisfied' | 'violated' | 'not assessed'
  reason: string
  capturedAt: string | null
  matchingRowIndices: number[]
}

export function assessWanObservedRoutes(
  observations: AzureObservation[],
  requirements: WanObservedRouteRequirement[],
  now = Date.now(),
): WanObservedRouteAssessment[] {
  if (!Number.isFinite(now)) throw new Error('Use a finite evaluation time for observed route assertions.')
  if (!Array.isArray(requirements) || requirements.length > 1000) throw new Error('Use up to 1000 explicit observed route assertions.')
  const ids = new Set<string>()
  for (const requirement of requirements) {
    if (!requirement || typeof requirement.id !== 'string' || !requirement.id.trim()
      || requirement.id.length > 120 || ids.has(requirement.id)
      || Object.keys(requirement).some(key => !['id', 'hubResourceId', 'tableResourceId', 'prefix', 'expectation'].includes(key))
      || typeof requirement.hubResourceId !== 'string' || !requirement.hubResourceId.trim() || requirement.hubResourceId.length > 2048
      || typeof requirement.tableResourceId !== 'string' || requirement.tableResourceId.length > 2048
      || typeof requirement.prefix !== 'string' || normalizeObservedPrefix(requirement.prefix) !== requirement.prefix
      || !['present', 'absent'].includes(requirement.expectation)) {
      throw new Error('Observed route assertions require unique IDs, owned hub/table resource IDs, canonical IPv4 prefixes and present/absent expectations.')
    }
    const tablePrefix = `${armKey(requirement.hubResourceId)}/hubroutetables/`
    if (!armKey(requirement.tableResourceId).startsWith(tablePrefix)
      || !/^[^/?#\r\n]+$/.test(armKey(requirement.tableResourceId).slice(tablePrefix.length))) {
      throw new Error('The asserted route table must belong to the exact asserted hub resource ID.')
    }
    ids.add(requirement.id)
  }
  return requirements.map(requirement => {
    const unknown = (reason: string, capturedAt: string | null = null): WanObservedRouteAssessment =>
      ({ id: requirement.id, outcome: 'not assessed', reason, capturedAt, matchingRowIndices: [] })
    const candidates = observations.flatMap(observation => observation.tables
      .filter(table => armKey(table.resourceId) === armKey(requirement.tableResourceId))
      .map(table => ({ observation, table })))
    if (candidates.length !== 1) return unknown('Exactly one captured snapshot of the requested table is required; missing or duplicate snapshots do not establish absence.')
    const { observation, table } = candidates[0]
    const hubs = observation.hubs.filter(hub => armKey(hub.resourceId) === armKey(requirement.hubResourceId))
    const tableId = requirement.tableResourceId.slice(requirement.tableResourceId.lastIndexOf('/') + 1)
    if (table.resourceType.toLowerCase() !== 'routetable'
      || armKey(table.hubResourceId) !== armKey(requirement.hubResourceId) || hubs.length !== 1
      || hubs[0].routeTablesStatus !== 'captured'
      || !hubs[0].routeTables?.some(candidate => candidate.id.toLowerCase() === tableId.toLowerCase())) {
      return unknown('The exact hub and configured table ownership must be captured, not inferred from a table name.', table.capturedAt)
    }
    const age = now - Date.parse(table.capturedAt)
    if (!Number.isFinite(age) || age < 0 || age > 86_400_000) {
      return unknown('The snapshot is stale, future-dated or has an invalid timestamp at the explicit evaluation time.', table.capturedAt)
    }
    if (!observation.inventoryComplete || table.status !== 'complete' || !table.routes.length || table.warnings.length) {
      return unknown('Only a complete nonempty table from a complete inventory without table warnings can establish an exact-prefix assertion; empty, denied, failed, truncated or unsupported evidence remains unassessed.', table.capturedAt)
    }
    if (table.routes.some(route => !route.addressPrefixes.length || route.addressPrefixes.some(prefix => !normalizeObservedPrefix(prefix)))) {
      return unknown('Unsupported or invalid address-family evidence prevents a complete exact-prefix assessment.', table.capturedAt)
    }
    const matchingRowIndices = table.routes.flatMap((route, index) =>
      route.addressPrefixes.some(prefix => normalizeObservedPrefix(prefix) === requirement.prefix) ? [index] : [])
    const present = matchingRowIndices.length > 0
    return {
      id: requirement.id,
      outcome: present === (requirement.expectation === 'present') ? 'satisfied' : 'violated',
      capturedAt: table.capturedAt,
      matchingRowIndices,
      reason: `The exact prefix is ${present ? 'present' : 'absent'} in the requested complete snapshot. Covering or more-specific routes, next-hop selection, packet delivery and firewall isolation are not certified.`,
    }
  })
}
