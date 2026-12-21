import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { armKey } from '../src/azure-observation-data'
import { importAzNetCapture } from '../src/azure-net/azure-import'
import { simulateAzNet } from '../src/azure-net/engine'
import { assessWanObservedRoutes, type WanObservedRouteRequirement } from '../src/azure-net/wan-route-assertions'
import { engineVersion, platformLimits, type Assessment, type RouteRequirement } from '../src/platform/contract'
import { executePlatform } from '../src/platform/service'

const [capturePath, requirementsPath, evaluationTime] = process.argv.slice(2)
if (!capturePath || !requirementsPath || !evaluationTime) {
  throw new Error('Usage: wan-route-matrix <capture.json> <requirements.json> <explicit ISO evaluation time>')
}
const now = Date.parse(evaluationTime)
if (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(evaluationTime) || !Number.isFinite(now)) {
  throw new Error('Supply an explicit ISO evaluation time with a timezone; historical captures must not silently use today.')
}
const captureBytes = readFileSync(capturePath)
const requirementBytes = readFileSync(requirementsPath)
const { topology, observations } = importAzNetCapture(JSON.parse(captureBytes.toString('utf8')))
const requirements: WanObservedRouteRequirement[] = JSON.parse(requirementBytes.toString('utf8'))
const observed = assessWanObservedRoutes(observations?.wan ?? [], requirements, now)
if (!requirements.length) throw new Error('Supply at least one explicit route requirement.')
const modeled = new Map<string, Assessment>()
const simulation = simulateAzNet(topology)
const batch: RouteRequirement[] = []
const evaluateBatch = () => {
  if (!batch.length) return
  const result = executePlatform({
    contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements: batch,
  })
  if (result.status === 'invalid' || result.errors.length) {
    throw new Error(`The current model could not evaluate the requested matrix: ${JSON.stringify(result.errors)}`)
  }
  for (const assessment of result.assessments) modeled.set(assessment.id, assessment)
  batch.length = 0
}
for (const requirement of requirements) {
  const hubs = topology.azureImport?.hubs.filter(hub => armKey(hub.resourceId) === armKey(requirement.hubResourceId)) ?? []
  if (hubs.length !== 1) {
    modeled.set(requirement.id, {
      id: requirement.id, outcome: 'not assessed', evidence: null,
      reasons: ['Exactly one original imported hub must own the requested modeled table.'],
    })
    continue
  }
  const observedTableId = requirement.tableResourceId.slice(requirement.tableResourceId.lastIndexOf('/') + 1)
  const hubTableId = Object.keys(simulation.vwanHubTables[hubs[0].hubId] ?? {})
    .find(tableId => tableId.toLowerCase() === observedTableId.toLowerCase()) ?? observedTableId
  batch.push({
    id: requirement.id, kind: 'route', table: hubs[0].hubId,
    hubTableId,
    prefix: requirement.prefix, expectation: requirement.expectation,
  })
  if (batch.length === platformLimits.maxRequirements) evaluateBatch()
}
evaluateBatch()
const results = requirements.map((requirement, index) => {
  const model = modeled.get(requirement.id)
  if (!model) throw new Error(`The model did not return requirement ${requirement.id}.`)
  return { requirement, observed: observed[index], modeled: model }
})
const summary = {
  requirements: results.length,
  required: requirements.filter(item => item.expectation === 'present').length,
  forbidden: requirements.filter(item => item.expectation === 'absent').length,
  observed: {
    satisfied: observed.filter(item => item.outcome === 'satisfied').length,
    violated: observed.filter(item => item.outcome === 'violated').length,
    unassessed: observed.filter(item => item.outcome === 'not assessed').length,
  },
  modeled: {
    satisfied: results.filter(item => item.modeled.outcome === 'satisfied').length,
    violated: results.filter(item => item.modeled.outcome === 'violated').length,
    unassessed: results.filter(item => item.modeled.outcome === 'not assessed').length,
  },
}
console.log(JSON.stringify({
  engineVersion, evaluatedAt: new Date(now).toISOString(),
  captureSha256: createHash('sha256').update(captureBytes).digest('hex'),
  requirementsSha256: createHash('sha256').update(requirementBytes).digest('hex'),
  scope: 'Exact-prefix routes in explicitly owned hub tables only. Observation and current-model assertions are independent; agreement does not certify packet delivery, firewall policy, covering routes or historical engine equivalence.',
  summary, results,
}, null, 2))
process.exitCode = summary.observed.violated || summary.modeled.violated ? 1
  : summary.observed.unassessed || summary.modeled.unassessed ? 2 : 0
