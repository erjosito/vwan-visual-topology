import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { createEmptyAzNetTopology } from '../../src/azure-net/model'
import { parseAzNetTopology } from '../../src/azure-net/admission'
import { bicepDefaults } from '../../src/bicep-export'
import { wanFileProjection } from '../../src/azure-net/wan-files'
import { generateAzNetBicep } from '../../src/azure-net/bicep-export'
import { importAzNetCapture, compareAzNetWithObservations } from '../../src/azure-net/azure-import'
import { simulateAzNet, traceAzNetPair } from '../../src/azure-net/engine'
import { createDiscrepancyBundle, readDiscrepancyBundle } from '../../src/discrepancy-bundle'
import { contextObservationFixture } from '../../tests/azure-observation-fixture'

const directory = process.env.VWAN_EVIDENCE_DIR
assert(directory, 'Set VWAN_EVIDENCE_DIR to the local evidence directory')
mkdirSync(directory, { recursive: true })
const save = (name: string, value: unknown) =>
  writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + '\n')
const operation = process.argv[2]
const provenance = { version: '0.20.2', revision: '6255ca4e99f311485d633e66a96c6b489655041e',
  engineRevision: '6255ca4e99f311485d633e66a96c6b489655041e', host: 'web' as const }

if (operation === 'generate') {
  const subscription = process.env.VWAN_SUBSCRIPTION
  assert(subscription && /^[a-f0-9-]{36}$/i.test(subscription), 'Set VWAN_SUBSCRIPTION')
  const resourceGroup = 'lab-aznetsim-vwan-20261215-3ab721ad'
  const base = `/subscriptions/${subscription}/resourceGroups/${resourceGroup}/providers/Microsoft.Network`
  const topology = createEmptyAzNetTopology()
  topology.name = 'Unified VWAN qualification'
  topology.wans = [{ id: 'wan', name: 'qualification-wan', allowBranchToBranchTraffic: true }]
  topology.vwanHubs = [
    { id: 'north', name: 'qualification-north', wanId: 'wan', region: 'swedencentral',
      prefix: '10.245.0.0/23', preference: 'ExpressRoute',
      routingIntent: { private: false, internet: false } },
    { id: 'west', name: 'qualification-west', wanId: 'wan', region: 'northeurope',
      prefix: '10.246.0.0/23', preference: 'ASPath',
      routingIntent: { private: false, internet: false } },
  ]
  topology.vnets = ['north-red', 'north-blue', 'west-red', 'west-blue'].map((id, i) => ({
    id, name: id, region: i < 2 ? 'swedencentral' : 'northeurope', role: 'spoke',
    prefixes: [`10.${81 + i}.0.0/16`], subnets: [], gateways: [], appliances: [],
    vwanHubAttachment: { hubId: i < 2 ? 'north' : 'west', enabled: true },
  }))
  const admitted = parseAzNetTopology(topology)
  const settings = bicepDefaults(wanFileProjection(admitted))
  settings.hubs.forEach(hub => {
    const prefix = admitted.vwanHubs.find(item => item.id === hub.hubId)?.prefix
    assert(prefix, 'Generated export hub requires its declared infrastructure prefix')
    hub.addressPrefix = prefix
  })
  settings.spokes!.forEach(spoke => {
    spoke.selected = true
    spoke.existingVnetId = `${base}/virtualNetworks/${spoke.spokeId}`
  })
  const result = generateAzNetBicep(admitted, { vwan: settings })
  assert.equal(result.resourceCount, 7)
  writeFileSync(join(directory, 'main.bicep'), result.text)
  save('authored.json', admitted)
  save('export-settings.json', settings)
  save('export-review.json', { warnings: result.warnings, resourceCount: result.resourceCount })
  save('manifest.json', { correlation: '3ab721ad-20261215', resourceGroup, subscription,
    regions: ['swedencentral', 'northeurope'], compute: [], megaport: [], google: [],
    resources: ['qualification-wan', ...settings.hubs.map(hub => hub.name), ...admitted.vnets.map(vnet => vnet.name)],
    template: 'main.bicep', prerequisiteVnets: admitted.vnets })
  console.log(JSON.stringify({ operation, resources: result.resourceCount, vnets: admitted.vnets.length }))
} else if (operation === 'capture') {
  const filename = process.argv[3]
  assert(filename, 'Supply capture filename relative to evidence directory')
  const scenario = process.argv[4]
  assert(scenario === 'baseline' || scenario === 'isolation', 'Supply baseline or isolation scenario')
  const capture = JSON.parse(readFileSync(join(directory, filename), 'utf8'))
  const imported = importAzNetCapture(capture)
  const { topology, observations } = imported
  assert.equal(topology.vwanHubs.length, 2)
  assert.equal(topology.vnets.length, 4)
  assert.deepEqual(topology.vnets.flatMap(vnet => vnet.prefixes).sort(),
    ['10.81.0.0/16', '10.82.0.0/16', '10.83.0.0/16', '10.84.0.0/16'])
  assert.deepEqual(topology.vwanHubs.map(hub => [hub.name, hub.region, hub.prefix, hub.preference]).sort(), [
    ['qualification-north', 'swedencentral', '10.245.0.0/23', 'ExpressRoute'],
    ['qualification-west', 'northeurope', '10.246.0.0/23', 'ASPath'],
  ])
  for (const [index, name] of ['north-red', 'north-blue', 'west-red', 'west-blue'].entries()) {
    const vnet = topology.vnets.find(vnet => vnet.name === name)
    assert(vnet?.vwanHubAttachment?.enabled, `Missing original attachment for ${name}`)
    assert.deepEqual(vnet.prefixes, [`10.${81 + index}.0.0/16`])
    assert.equal(topology.vwanHubs.find(hub => hub.id === vnet.vwanHubAttachment!.hubId)?.name,
      `qualification-${name.split('-')[0]}`)
    const context = vnet.vwanHubAttachment.hubRouting
    const table: string = scenario === 'baseline' ? 'defaultRouteTable' : name.split('-')[1]
    assert(context, `Missing captured routing context for ${name}`)
    assert.equal(context.status, 'captured')
    assert.equal(context.associatedTableId, table)
    assert.deepEqual(context.propagatedTableIds.toSorted(), [...new Set([table, 'defaultRouteTable'])].sort())
    assert.deepEqual(context.labels.toSorted(), [...new Set([scenario === 'baseline' ? 'default' : table, 'default'])].sort())
  }
  assert(topology.vnets.every(vnet => vnet.subnets.length === 0 && vnet.gateways.length === 0))
  assert.deepEqual(parseAzNetTopology(JSON.parse(JSON.stringify(topology))), topology)
  const simulation = simulateAzNet(topology)
  const comparison = observations ? compareAzNetWithObservations(topology, simulation, observations) : undefined
  const stem = filename.replace(/\.json$/, '')
  save(`${stem}-native.json`, topology)
  save(`${stem}-comparison.json`, comparison ?? null)
  const flows = []
  for (const source of topology.vnets) for (const destination of topology.vnets) {
    if (source.id === destination.id) continue
    const pair = traceAzNetPair(topology, simulation, { kind: 'vnet', vnetId: source.id },
      source.prefixes[0].replace('0.0/16', '0.4'),
      { kind: 'vnet', vnetId: destination.id }, destination.prefixes[0].replace('0.0/16', '0.4'))
    const expected = scenario === 'baseline' || source.name.split('-').at(-1) === destination.name.split('-').at(-1)
      ? 'delivered' : 'dropped-no-route'
    flows.push({ source: source.name, destination: destination.name, expected,
      passed: pair.forward.status === expected && pair.reverse.status === expected,
      forward: pair.forward.status, reverse: pair.reverse.status,
      forwardReason: pair.forward.summaryReason, reverseReason: pair.reverse.summaryReason })
  }
  save(`${stem}-flows.json`, flows)
  let bicepReview
  try {
    const settings = bicepDefaults(wanFileProjection(topology))
    settings.spokes!.forEach(spoke => {
      spoke.selected = true
      spoke.existingVnetId = `/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/${topology.vnets.find(vnet => vnet.id === spoke.spokeId)!.name}`
    })
    const result = generateAzNetBicep(topology, { vwan: settings })
    writeFileSync(join(directory, `${stem}-review-only.bicep`), result.text)
    bicepReview = { resourceCount: result.resourceCount, warnings: result.warnings,
      deployed: false, targetIds: 'Explicit synthetic reviewed-targets IDs, never source capture IDs' }
  } catch (error) {
    bicepReview = { blocked: error instanceof Error ? error.message : String(error) }
  }
  let replay
  if (observations && comparison) {
    const bytes = createDiscrepancyBundle({ mode: 'azure-network', topology, observations, comparison,
      comparisonCurrent: true, notices: imported.warnings, capture },
    { summary: `Live qualification: ${stem}`, expected: 'Preserve captured Azure tables', actual: 'See original observations and recomputed report' },
    provenance)
    const restored = await readDiscrepancyBundle(bytes)
    assert.equal(restored.source.mode, 'azure-network')
    if (restored.source.mode !== 'azure-network') throw new Error('Wrong replay provider')
    assert.deepEqual(restored.source.topology, topology)
    assert.deepEqual(restored.source.observations, observations)
    assert.deepEqual(restored.source.capture, capture)
    assert.equal(restored.source.comparison?.totalMatchedRoutes, comparison.totalMatchedRoutes)
    assert.equal(restored.source.comparison?.totalMismatchedRoutes, comparison.totalMismatchedRoutes)
    writeFileSync(join(directory, `${stem}.zip`), bytes)
    replay = { bytes: bytes.length, matched: restored.source.comparison?.totalMatchedRoutes,
      mismatched: restored.source.comparison?.totalMismatchedRoutes }
  }
  const summary = { capture: filename, complete: capture.complete, hubs: topology.vwanHubs.length,
    vnets: topology.vnets.length, warnings: imported.warnings, replay,
    matched: comparison?.totalMatchedRoutes, mismatched: comparison?.totalMismatchedRoutes,
    unknown: comparison?.totalUnknownRoutes, bicepReview,
    structuralFidelity: { prefixes: true, originalHubOwnership: true, regions: true,
      hubRoutingPreference: true, tableAssociations: true, propagationIdsAndLabels: true },
    flowMatrix: { orderedPairs: flows.length, passed: flows.filter(flow => flow.passed).length,
      notAssessed: flows.filter(flow => flow.forward === 'not-assessed' || flow.reverse === 'not-assessed').length },
    tables: comparison?.hubComparisons?.map(table => ({ ...table, rows: undefined })) }
  save(`${stem}-summary.json`, summary)
  console.log(JSON.stringify(summary, null, 2))
  assert(flows.every(flow => flow.passed), 'Modeled bidirectional matrix differs; see saved flows')
} else if (operation === 'probe-replay') {
  const capture = contextObservationFixture()
  const imported = importAzNetCapture(capture)
  const comparison = compareAzNetWithObservations(imported.topology, simulateAzNet(imported.topology), imported.observations!)
  assert.equal(comparison.totalMatchedRoutes, 2)
  const bundle = createDiscrepancyBundle({ mode: 'azure-network', topology: imported.topology,
    observations: imported.observations!, comparison, comparisonCurrent: true, notices: imported.warnings, capture },
  { summary: 'Historical replay probe', expected: 'Keep original clock while replaying saved evidence', actual: 'Compare immediate and 48-hour replay' },
  provenance)
  const immediate = await readDiscrepancyBundle(bundle)
  const clock = Date.now
  let delayed
  try {
    const later = clock() + 48 * 60 * 60 * 1000
    Date.now = () => later
    delayed = await readDiscrepancyBundle(bundle)
  } finally { Date.now = clock }
  const result = { syntheticClockOnly: true, azureAccess: false, originalMatches: comparison.totalMatchedRoutes,
    immediateMatches: immediate.source.comparison?.totalMatchedRoutes,
    after48HoursMatches: delayed.source.comparison?.totalMatchedRoutes,
    after48HoursUnknown: delayed.source.comparison?.totalUnknownRoutes,
    originalReportPreserved: delayed.originalReport,
    manifestComparisonAt: delayed.manifest.comparisonAt }
  save('historical-replay-probe.json', result)
  console.log(JSON.stringify(result, null, 2))
} else if (operation === 'probe-size') {
  const baseline = importAzNetCapture(contextObservationFixture())
  const capture = contextObservationFixture()
  const table = capture.observations.tables[1]
  capture.observations.tables = [0, 1].map(index => ({
    ...table,
    resourceId: table.resourceId.replace('/business', index ? '/business' : '/defaultRouteTable'),
    routes: Array.from({ length: 6000 }, (_, offset) => ({
      ...table.routes[0], addressPrefixes: [`10.${100 + index}.${Math.floor(offset / 256)}.${offset % 256}/32`],
    })),
  }))
  const text = JSON.stringify(capture)
  const bytes = Buffer.byteLength(text)
  assert(bytes > 4_000_000 && bytes < 8_000_000, `Expected collector-valid 4-8 MB capture, got ${bytes}`)
  let importerError
  try { importAzNetCapture(capture) }
  catch (error) { importerError = error instanceof Error ? error.message : String(error) }
  let bundleError
  try {
    createDiscrepancyBundle({ mode: 'azure-network', topology: baseline.topology,
      observations: baseline.observations!, comparison: null, comparisonCurrent: false, notices: baseline.warnings, capture },
    { summary: 'Large capture probe', expected: 'Preserve collector-valid evidence', actual: 'Inspect consumer boundaries' },
    provenance)
  } catch (error) { bundleError = error instanceof Error ? error.message : String(error) }
  writeFileSync(join(directory, 'large-capture.json'), text)
  capture.observations.tables = [{ ...table, routes: capture.observations.tables[0].routes.slice(0, 4097) }]
  const smallerText = JSON.stringify(capture)
  let smallerImporterError
  try { importAzNetCapture(capture) }
  catch (error) { smallerImporterError = error instanceof Error ? error.message : String(error) }
  writeFileSync(join(directory, '4097-row-capture.json'), smallerText)
  assert(importerError && bundleError && smallerImporterError, 'Expected current boundary mismatches')
  const result = { synthetic: true, bytes, rows: 12000, rowsPerTable: 6000,
    withinCollectorByteLimit: true, importerError, bundleError,
    below4MB: { bytes: Buffer.byteLength(smallerText), rows: 4097, importerError: smallerImporterError } }
  save('size-probe.json', result)
  console.log(JSON.stringify(result, null, 2))
} else if (operation === 'verify-desktop') {
  const filename = process.env.VWAN_BROWSER_CAPTURE
  assert(filename, 'Set VWAN_BROWSER_CAPTURE to the desktop probe input')
  const capture = JSON.parse(readFileSync(join(directory, filename), 'utf8'))
  const imported = importAzNetCapture(capture)
  const restored = await readDiscrepancyBundle(readFileSync(join(directory, 'desktop-issue.zip')))
  assert.deepEqual(restored.source.topology, JSON.parse(readFileSync(join(directory, 'desktop-native.json'), 'utf8')))
  const result = { capture: filename,
    originalCapturePreserved: isDeepStrictEqual(restored.source.capture, capture),
    observationsPreserved: isDeepStrictEqual(restored.source.observations, imported.observations),
    nativeTopologyPreserved: true, comparisonAt: restored.manifest.comparisonAt,
    recomputedComparisonPresent: restored.source.comparison !== null,
    matched: restored.source.comparison?.totalMatchedRoutes,
    mismatched: restored.source.comparison?.totalMismatchedRoutes,
    unknown: restored.source.comparison?.totalUnknownRoutes }
  save('desktop-bundle-validation.json', result)
  console.log(JSON.stringify(result, null, 2))
  assert(result.originalCapturePreserved && result.observationsPreserved, 'Downloaded Windows ZIP loses capture/observation evidence after reload')
} else if (operation === 'publish') {
  const output = process.argv[3]
  assert(output, 'Supply sanitized evidence output directory')
  mkdirSync(output, { recursive: true })
  const names = ['baseline-v1.json', 'baseline-v2.json', 'isolated-v2.json',
    'Baseline-route-checks.json', 'Isolation-route-checks.json',
    'historical-replay-probe.json', 'size-probe.json', 'main.bicep', 'authored.json', 'export-review.json',
    'desktop-result.json', 'desktop-bundle-validation.json', 'browser-evidence-retention.json']
  const sources = names.map(name => ({ name, text: readFileSync(join(directory, name), 'utf8') }))
  const deployment = JSON.parse(readFileSync(join(directory, 'export-deployment.json'), 'utf8')).properties
  const validation = JSON.parse(readFileSync(join(directory, 'export-validation.json'), 'utf8')).properties
  const whatIf = JSON.parse(readFileSync(join(directory, 'export-what-if.json'), 'utf8'))
  sources.push({ name: 'deployment-result.json', text: JSON.stringify({
    validation: validation.provisioningState, whatIf: whatIf.status,
    deployment: deployment.provisioningState, duration: deployment.duration,
    completedAt: deployment.timestamp, outputResources: deployment.outputResources,
    scope: 'Exact seven-resource generated WAN/hub/attachment starter; four prerequisite VNets created separately.',
  }, null, 2) + '\n' })
  const rawWan = JSON.parse(readFileSync(join(directory, 'baseline-wan-arm.json'), 'utf8'))
  const rawHub = JSON.parse(readFileSync(join(directory, 'baseline-hub-arm.json'), 'utf8'))
  sources.push({ name: 'transit-flag-evidence.json', text: JSON.stringify({
    apiVersion: '2024-10-01', source: 'Direct live ARM GETs after baseline collection; no flag edits.',
    requestedWanAllowBranchToBranchTraffic: true, requestedWanAllowVnetToVnetTraffic: true,
    returnedWanAllowBranchToBranchTraffic: rawWan.properties.allowBranchToBranchTraffic,
    returnedWanHasAllowVnetToVnetTraffic: Object.hasOwn(rawWan.properties, 'allowVnetToVnetTraffic'),
    returnedWanAllowVnetToVnetTraffic: rawWan.properties.allowVnetToVnetTraffic ?? null,
    returnedHubAllowBranchToBranchTraffic: rawHub.properties.allowBranchToBranchTraffic,
    privateWanResponseSha256: createHash('sha256').update(readFileSync(join(directory, 'baseline-wan-arm.json'))).digest('hex'),
    privateHubResponseSha256: createHash('sha256').update(readFileSync(join(directory, 'baseline-hub-arm.json'))).digest('hex'),
  }, null, 2) + '\n' })
  const firstIsolation = readdirSync(directory).filter(name => /^Isolation-\d/.test(name)).sort()[0]
  assert(firstIsolation, 'Missing retained first isolation attempt')
  sources.push({ name: 'isolation-initial-assumptions.json', text: JSON.stringify({
    note: 'Initial extra assumption that unused default tables must show all prefixes was not an established oracle. Active red/blue tables passed the requested isolation matrix. Unused default snapshots were empty despite configured propagation; retained ungraded, not called product failure or proof of isolation.',
    firstAttempt: JSON.parse(readFileSync(join(directory, firstIsolation, '1-checks.json'), 'utf8')),
  }, null, 2) + '\n' })
  const ids = [...new Set(sources.flatMap(source =>
    (source.text.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi) ?? []).map(id => id.toLowerCase())))].sort()
  const replacements = new Map(ids.map((id, index) => [id, `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`]))
  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
  const records = sources.map(({ name, text }) => {
    const sanitized = text.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi,
      id => replacements.get(id.toLowerCase())!).replace(/\r\n/g, '\n')
    if (name.endsWith('.json')) JSON.parse(sanitized)
    writeFileSync(join(output, name), sanitized)
    return { name, originalSha256: sha256(text), sanitizedSha256: sha256(sanitized) }
  })
  writeFileSync(join(output, 'sanitization.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    method: 'Consistently replaced UUID-shaped subscription, tenant and fixture identifiers; normalized text line endings to LF before hashing. Original-to-synthetic map withheld. No raw account inventory or credentials published.',
    regeneratedNativeAndBundles: 'Import sanitized captures to regenerate derived IDs and comparison packages.',
    records,
  }, null, 2) + '\n')
  console.log(`Published ${records.length} sanitized evidence artifacts`)
} else throw new Error('Expected generate, capture, probe-replay, probe-size, verify-desktop or publish operation')
