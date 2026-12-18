import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { createEmptyAzNetTopology, type AzNetTopology } from '../../src/azure-net/model'
import { parseAzNetTopology } from '../../src/azure-net/admission'
import { importAzNetCapture, compareAzNetWithObservations } from '../../src/azure-net/azure-import'
import { wanFileProjection } from '../../src/azure-net/wan-files'
import { bicepDefaults } from '../../src/bicep-export'
import { generateAzNetBicep } from '../../src/azure-net/bicep-export'
import { applyAzRoutingIntentEdit } from '../../src/azure-net/routing-intent'
import { assessWanObservedRoutes, type WanObservedRouteRequirement } from '../../src/azure-net/wan-route-assertions'
import type { PlatformRequest, PlatformResult, RouteRequirement } from '../../src/platform/contract'

const directory = process.env.VWAN_EXTENDED_OUTPUT
assert(directory, 'Set VWAN_EXTENDED_OUTPUT to a new output directory, never historical evidence')
const output = resolve(directory)
assert(!output.toLowerCase().includes(`${resolve('verification/2026-12-vwan/evidence').toLowerCase()}`),
  'Historical evidence is immutable')
mkdirSync(output, { recursive: true })
const save = (name: string, value: unknown) =>
  writeFileSync(join(output, name), JSON.stringify(value, null, 2) + '\n')
const require = createRequire(import.meta.url)
const { executePlatform } = require(resolve('platform-dist/service.cjs')) as {
  executePlatform: (request: PlatformRequest) => PlatformResult
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version
const common = '172.30.100.0/24', erOnly = '172.30.101.0/24', vpnOnly = '172.30.102.0/24'
const never = '172.30.199.0/24'
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

function authored(): AzNetTopology {
  const topology = createEmptyAzNetTopology()
  topology.name = 'Authored extended VWAN hypotheses - NOT a live capture'
  topology.wans = [{ id: 'wan', name: 'Qualification WAN', allowBranchToBranchTraffic: true }]
  topology.vwanHubs = [{
    id: 'hub', name: 'Qualification hub', wanId: 'wan', region: 'swedencentral',
    prefix: '10.247.0.0/23', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false },
  }]
  topology.vnets = ['a', 'b'].map((id, index) => ({
    id, name: `Spoke ${id}`, region: 'swedencentral', role: 'spoke',
    prefixes: [`10.${91 + index}.0.0/16`],
    subnets: [{ id: `${id}-subnet`, name: 'Workload', prefix: `10.${91 + index}.1.0/24` }],
    gateways: [], appliances: [], vwanHubAttachment: { hubId: 'hub', enabled: true },
  }))
  topology.sites = [
    { id: 'er-site', name: 'ER advertiser hypothesis', asn: 65010, prefixes: [common, erOnly] },
    { id: 'vpn-site', name: 'VPN advertiser hypothesis', asn: 65020, prefixes: [common, vpnOnly] },
  ]
  topology.erLocations = [{ id: 'msee', name: 'Provider peering hypothesis', globalReachEnabled: false }]
  topology.erLinks = [
    { id: 'hub-er', name: 'Hub ER', locationId: 'msee', targetKind: 'vwan-hub', targetId: 'hub', enabled: true },
    { id: 'site-er', name: 'Site ER', locationId: 'msee', targetKind: 'site', targetId: 'er-site', enabled: true },
  ]
  topology.vpnConnections = [{
    id: 'hub-vpn', name: 'Hub VPN', siteId: 'vpn-site', targetKind: 'vwan-hub', targetId: 'hub',
    enabled: true, bgpEnabled: true,
  }]
  return topology
}

function route(id: string, prefix: string, expectation: 'present' | 'absent'): RouteRequirement {
  return { id, kind: 'route', table: 'hub', hubTableId: 'defaultRouteTable', prefix, expectation }
}

const scenarios: { id: string; topology: AzNetTopology; selected?: 'ExpressRoute' | 'VPN' }[] = []
for (const preference of ['ExpressRoute', 'VPN', 'ASPath'] as const) {
  const topology = authored()
  topology.vwanHubs[0].preference = preference
  // ER includes the MSEE ASN; VPN is shorter without destabilizing the MSEE's own best path.
  scenarios.push({ id: `hrp-${preference}`, topology, selected: preference === 'ExpressRoute' ? 'ExpressRoute' : 'VPN' })
}
const withdrawn = authored()
withdrawn.sites[0].prefixes = [common]
scenarios.push({ id: 'er-prefix-withdrawn', topology: withdrawn })
const secured = authored()
secured.vwanHubs[0].routingIntent.private = true
applyAzRoutingIntentEdit(authored(), secured)
scenarios.push({ id: 'private-routing-intent', topology: secured })

const checks: unknown[] = []
let competitionUnassessed = 0
for (const scenario of scenarios) {
  const topology = parseAzNetTopology(scenario.topology)
  const requirements: PlatformRequest['requirements'] = [
    route('shared-present', common, 'present'), route('vpn-only-present', vpnOnly, 'present'),
    route('er-only', erOnly, scenario.id === 'er-prefix-withdrawn' ? 'absent' : 'present'),
    route('never-advertised-absent', never, 'absent'),
    route('spoke-a-present', '10.91.0.0/16', 'present'),
    route('spoke-b-present', '10.92.0.0/16', 'present'),
  ]
  if (scenario.id === 'private-routing-intent') requirements.push({
    id: 'private-bidirectional-inspection', kind: 'flow',
    source: { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
    target: { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' },
    sourceAddress: '10.91.1.4', destinationAddress: '10.92.1.4',
    expectation: 'allow', requiredFirewallHubId: 'hub',
  })
  const request: PlatformRequest = { contractVersion: 2, operation: 'evaluate',
    document: { mode: 'full', topology }, requirements }
  const validation = executePlatform({ ...request, operation: 'validate' })
  assert.equal(validation.status, 'complete', JSON.stringify(validation.errors))
  const result = executePlatform(request)
  save(`${scenario.id}-request.json`, request)
  save(`${scenario.id}-result.json`, result)
  assert.equal(result.status, 'complete', JSON.stringify(result.errors))
  assert(result.assessments.every(item => item.outcome === 'satisfied'),
    `${scenario.id}: ${JSON.stringify(result.assessments)}`)
  const candidates = result.simulation!.vwanHubTables.hub.defaultRouteTable.filter(row => row.prefix === common)
  let competition: { outcome: 'satisfied' | 'not assessed'; reason: string } | null = null
  if (scenario.selected) {
    const selected = candidates.filter(row => row.preferred)
    assert(selected.length > 0, 'HRP requires a selected candidate, not an empty pass')
    assert(selected.every(row => row.originProtocol === scenario.selected),
      `${scenario.id}: unexpected selected transport ${JSON.stringify(selected)}`)
    const competing = candidates.some(row => row.originProtocol !== scenario.selected && !row.preferred)
    competition = { outcome: competing ? 'satisfied' : 'not assessed',
      reason: competing ? 'Both opposing transport candidates retained; selected protocol checked independently.'
        : 'Opposing transport is missing from converged hub candidates. Expected winner alone cannot qualify competing-route HRP selection.' }
    if (!competing) competitionUnassessed++
  }
  checks.push({ id: scenario.id, source: 'authored-model-only', liveQualified: false,
    assessments: result.assessments.map(({ id, outcome, reasons }) => ({ id, outcome, reasons })),
    selectedTransport: scenario.selected ?? null, competition, commonCandidates: candidates,
    mseeCommonCandidates: result.simulation!.erLocationRibs.msee.filter(row => row.prefix === common),
    engineVersion: result.engineVersion, revision: result.revision })
}

const historical = []
for (const name of ['baseline-v2', 'isolated-v2']) {
  const path = resolve('verification/2026-12-vwan/evidence', `${name}.json`)
  const original = readFileSync(path)
  const capture = JSON.parse(original.toString('utf8'))
  const { topology, observations } = importAzNetCapture(capture)
  const result = executePlatform({ contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology } })
  assert.equal(result.status, 'complete')
  const comparison = compareAzNetWithObservations(topology, result.simulation!, observations!, Date.parse(capture.capturedAt))
  assert.equal(comparison.totalMatchedRoutes, 8)
  assert.equal(comparison.totalMismatchedRoutes, 0)
  save(`${name}-comparison.json`, comparison)
  historical.push({ capture: name, evidenceTime: capture.capturedAt, captureSha256: digest(original),
    matched: comparison.totalMatchedRoutes, different: comparison.totalMismatchedRoutes,
    unknown: comparison.totalUnknownRoutes, liveQualifiedByThisRun: false })
  const observedRequirements: WanObservedRouteRequirement[] = []
  const modeledRequirements: RouteRequirement[] = []
  for (const hub of topology.azureImport!.hubs) {
    const tables = name === 'baseline-v2' ? ['defaultRouteTable'] : ['red', 'blue']
    for (const table of tables) for (const [prefix, color] of [
      ['10.81.0.0/16', 'red'], ['10.82.0.0/16', 'blue'],
      ['10.83.0.0/16', 'red'], ['10.84.0.0/16', 'blue'],
      ...(name === 'baseline-v2' ? [[never, 'never']] : []),
    ]) {
      const id = `${hub.hubId}-${table}-${prefix}`
      const expectation = color === 'never' || table !== 'defaultRouteTable' && table !== color ? 'absent' : 'present'
      observedRequirements.push({ id, hubResourceId: hub.resourceId,
        tableResourceId: `${hub.resourceId}/hubRouteTables/${table}`, prefix, expectation })
      modeledRequirements.push({ id, kind: 'route', table: hub.hubId, hubTableId: table, prefix, expectation })
    }
  }
  const observed = assessWanObservedRoutes(observations!.wan!, observedRequirements, Date.parse(capture.capturedAt))
  const modeled = executePlatform({ contractVersion: 2, operation: 'evaluate',
    document: { mode: 'full', topology }, requirements: modeledRequirements })
  save(`${name}-requirements.json`, observedRequirements)
  save(`${name}-exact-matrix.json`, { source: 'historical replay, not new live evidence',
    evaluatedAt: capture.capturedAt, observed, modeled: modeled.assessments })
  assert(observed.every(item => item.outcome === 'satisfied'))
  assert(modeled.assessments.length === observedRequirements.length
    && modeled.assessments.every(item => item.outcome === 'satisfied'))
  assert.equal(digest(readFileSync(path)), digest(original), 'Historical input changed')
}

// This synthetic gateway marker must remain unknown, not manufacture branch routes.
const gatewayCapture = JSON.parse(readFileSync('verification/2026-12-vwan/evidence/baseline-v2.json', 'utf8'))
gatewayCapture.hubs[0].gatewayTypes = ['ExpressRoute', 'VPN']
const gatewayImport = importAzNetCapture(gatewayCapture)
assert.equal(gatewayImport.topology.sites.length + gatewayImport.topology.vpnConnections.length
  + gatewayImport.topology.erLinks.length + gatewayImport.topology.erLocations.length, 0)
const gatewayResult = executePlatform({ contractVersion: 2, operation: 'evaluate',
  document: { mode: 'full', topology: gatewayImport.topology },
  requirements: [{ ...route('do-not-certify-uncaptured-branch-absence', common, 'absent'),
    table: gatewayImport.topology.vwanHubs[0].id }] })
assert.equal(gatewayResult.assessments[0].outcome, 'not assessed')
save('synthetic-gateway-import-boundary.json', { source: 'synthetic marker added to historical capture in memory',
  newLiveEvidence: false, warnings: gatewayImport.warnings, assessment: gatewayResult.assessments[0],
  reconstructedBranches: 0 })

const exactSecuredSettings = bicepDefaults(wanFileProjection(secured))
exactSecuredSettings.hubs[0].addressPrefix = '10.247.0.0/23'
exactSecuredSettings.hubs[0].firewallPolicyId = '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/firewallPolicies/reviewed-policy'
exactSecuredSettings.spokes!.forEach(spoke => {
  spoke.selected = true
  spoke.existingVnetId = `/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/${spoke.spokeId}`
})
let exactExport: { blocked: string } | { resourceCount: number }
try {
  const result = generateAzNetBicep(secured, { vwan: exactSecuredSettings })
  exactExport = { resourceCount: result.resourceCount }
} catch (error) {
  if (!(error instanceof Error)) throw error
  assert.match(error.message, /Custom or unknown VNet association\/propagation/)
  exactExport = { blocked: error.message }
}
save('exact-secured-export-review.json', { ...exactExport, deployed: false,
  source: 'Exact authored RI topology after applyAzRoutingIntentEdit; no context discarded' })
const starterTopology = authored()
starterTopology.vwanHubs[0].routingIntent.private = true
const settings = bicepDefaults(wanFileProjection(starterTopology))
settings.hubs[0].addressPrefix = '10.247.0.0/23'
settings.hubs[0].firewallPolicyId = '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/firewallPolicies/reviewed-policy'
settings.spokes!.forEach(spoke => {
  spoke.selected = true
  spoke.existingVnetId = `/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/${spoke.spokeId}`
})
const exported = generateAzNetBicep(starterTopology, { vwan: settings })
for (const type of ['virtualWans', 'virtualHubs', 'azureFirewalls', 'virtualHubs/routingIntent']) {
  assert(exported.text.includes(`Microsoft.Network/${type}@`), `Missing supported export type ${type}`)
}
for (const type of ['expressRouteGateways', 'vpnGateways', 'expressRouteCircuits', 'vpnSites', 'virtualMachines']) {
  assert(!exported.text.includes(`/${type}@`), `Unexpected hybrid resource ${type}`)
}
assert(exported.warnings.some(warning => warning.includes('Full Hybrid exclusions')))
writeFileSync(join(output, 'supported-starter.bicep'), exported.text)
save('supported-export-review.json', { source: 'authored synthetic reviewed targets', deployed: false,
  compilation: 'Separate validation step; see validation.json', armValidated: false,
  resourceCount: exported.resourceCount, warnings: exported.warnings,
  excludes: ['ER/VPN gateways', 'circuit', 'VPN site', 'external advertisements', 'VMs', 'Firewall Policy rules'],
  distinction: 'Independent authored starter with implicit attachment defaults, not a rewritten import or lossless export of the exact secured scenario',
  sha256: digest(exported.text) })
const summary = { productRevision: revision, packageVersion, executedAt: new Date().toISOString(),
  qualificationHarnessSha256: digest(readFileSync('verification/2026-12-vwan-extended/qualify.ts')),
  serviceBundleSha256: digest(readFileSync('platform-dist/service.cjs')),
  serviceBuildInputsSha256: digest(readFileSync('platform-dist/service.inputs.json')),
  provenance: 'current checkout built native platform; no connected MCP used for evaluation',
  liveQualification: 'blocked - concrete bootstrap approval unavailable; no cloud writes',
  authoredScenarios: checks, historicalReplay: historical,
  newLiveErVpnRoutingIntentHrpEvidence: false }
save('summary.json', summary)
console.log(JSON.stringify({ authoredScenarios: checks.length,
  assertions: scenarios.length * 6 + 1, historicalCaptures: historical.length,
  gatewayBoundary: 'not assessed', competitionUnassessed,
  supportedExportResources: exported.resourceCount, liveQualified: false }))
if (competitionUnassessed) process.exitCode = 2
