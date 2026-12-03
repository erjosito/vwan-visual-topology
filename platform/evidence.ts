import { z } from 'zod'
import { cidr } from '../src/ipv4'
import { hubRouteTables } from '../src/hub-routing'
import type { PlatformResult } from '../src/platform/contract'
import { routeCoverage } from '../src/platform/routing-coverage'

const resourceId = z.string().min(1).max(2048)
export const evidenceQuerySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assessment'), assessmentId: z.string().min(1).max(120) }).strict(),
  z.object({
    kind: z.literal('routes'),
    table: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('subnet'), vnetId: resourceId, subnetId: resourceId }).strict(),
      z.object({ kind: z.literal('hub'), hubId: resourceId, tableId: resourceId }).strict(),
    ]),
    prefix: z.string().max(18).refine(value => !!cidr(value), 'Canonical IPv4 CIDR required.').optional(),
  }).strict(),
])
type EvidenceQuery = z.infer<typeof evidenceQuerySchema>
type Projection = { available: boolean; scopeComplete: boolean; data: Record<string, unknown> }
const unavailable = (reason: string): Projection => ({
  available: false, scopeComplete: false, data: { evidence: null, reason },
})

function projectEvidence(result: PlatformResult, query: EvidenceQuery): Projection {
  if (query.kind === 'assessment') {
    const assessment = result.assessments.find(assessment => assessment.id === query.assessmentId)
    if (!assessment) return unavailable('No assessment with that exact requirement ID exists in this result.')
    const coverage = assessment.coverage
    const records = coverage
      ? result.routingLimitations?.filter(record => coverage.limitationIds.includes(record.id))
      : result.routingLimitations
    return {
      available: true, scopeComplete: assessment.outcome !== 'not assessed',
      data: {
        assessment, limitationScope: coverage ? 'assessment' : 'document',
        limitations: coverage ? (records ?? []).map(record => record.message) : result.limitations,
        routingLimitations: records ?? null,
      },
    }
  }
  const { document, simulation } = result
  if (!document) return unavailable('No admitted document is available to establish table ownership.')
  const { table, prefix } = query
  const matches = (route: { prefix: string }) => prefix === undefined || route.prefix === prefix
  if (document.mode === 'vwan') {
    if (table.kind !== 'hub') throw new Error('Standalone VWAN route queries require an owned hub table, not a subnet.')
    const hub = document.topology.hubs.find(hub => hub.id === table.hubId)
    if (!hub || !hubRouteTables(hub).some(entry => entry.id === table.tableId)) throw new Error('Unknown owned hub table.')
    if (!simulation) return unavailable('No simulation evidence is available for this owned table.')
    if ('subnetTables' in simulation) throw new Error('Stored simulation provider does not match the document.')
    const routes = simulation.hubTables?.[hub.id]?.[table.tableId]
    if (!routes) return unavailable('No route evidence is available for this owned table.')
    const coverage = simulation.hubTableCoverage?.[hub.id]?.[table.tableId]
    return {
      available: true, scopeComplete: simulation.converged && coverage?.complete === true,
      data: {
        routeShape: 'vwan-decisions', routes: routes.filter(matches),
        coverage: coverage ?? null, converged: simulation.converged,
        limitationScope: 'document', limitations: result.limitations,
      },
    }
  }
  if (table.kind === 'hub') {
    const hub = document.topology.vwanHubs.find(hub => hub.id === table.hubId)
    if (!hub || !hubRouteTables(hub).some(entry => entry.id === table.tableId)) throw new Error('Unknown owned hub table.')
  } else {
    const vnet = document.topology.vnets.find(vnet => vnet.id === table.vnetId)
    if (!vnet?.subnets.some(subnet => subnet.id === table.subnetId)) throw new Error('Unknown subnet or mismatched VNet owner.')
  }
  if (!simulation) return unavailable('No simulation evidence is available for this owned table.')
  if (!('subnetTables' in simulation)) throw new Error('Stored simulation provider does not match the document.')
  const { coverage, limitations } = routeCoverage(document.topology, simulation, {
    id: 'query-evidence', kind: 'route', expectation: 'present', prefix: prefix ?? '0.0.0.0/0',
    table: table.kind === 'hub' ? table.hubId : table.subnetId,
    ...(table.kind === 'hub' ? { hubTableId: table.tableId } : {}),
  }, result.revision)
  const context = { coverage, limitationScope: 'table', limitations: limitations.map(record => record.message), routingLimitations: limitations }
  if (table.kind === 'hub') {
    const routes = simulation.vwanHubTables[table.hubId]?.[table.tableId]
    if (!routes) return unavailable('No route evidence is available for this owned table.')
    return {
      available: true, scopeComplete: coverage.complete,
      data: { routeShape: 'azure-bgp-routes', routes: routes.filter(matches), ...context },
    }
  }
  const routes = simulation.subnetTables[table.subnetId]
  if (!routes) return unavailable('No route evidence is available for this owned table.')
  if (routes.vnetId !== table.vnetId) throw new Error('Stored route table does not match the requested VNet owner.')
  return {
    available: true, scopeComplete: coverage.complete,
    data: {
      routeShape: 'azure-effective-routes',
      table: { ...routes, routes: routes.routes.filter(matches),
        suppressedBgpRoutes: routes.suppressedBgpRoutes.filter(matches),
        suppressedPeeringRoutes: routes.suppressedPeeringRoutes.filter(matches) },
      ...context,
    },
  }
}

export function queryEvidence(result: PlatformResult, input: unknown, offset = 0, limit = 8000) {
  const query = evidenceQuerySchema.parse(input)
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 16000) throw new Error('Invalid evidence query chunk bounds.')
  const projection = projectEvidence(result, query)
  const text = JSON.stringify({ ...projection.data, errors: result.errors })
  if (offset > text.length) throw new Error('Offset outside queried evidence.')
  const nextOffset = Math.min(offset + limit, text.length)
  return {
    query, engineVersion: result.engineVersion, revision: result.revision, resultStatus: result.status,
    available: projection.available, scopeComplete: projection.scopeComplete,
    offset, nextOffset, totalCharacters: text.length, complete: nextOffset === text.length,
    jsonText: text.slice(offset, nextOffset),
  }
}
