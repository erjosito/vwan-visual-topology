import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { importAzNetCapture, compareAzNetWithObservations } from '../../src/azure-net/azure-import'
import { simulateAzNet } from '../../src/azure-net/engine'
import { historicalPath, historicalSha256, retainedStaticFederation, recordedComparisonAt } from './fixture'

const directory = 'verification/2026-12-p2s-offline'
const hash = (path: string) => createHash('sha256').update(readFileSync(path, 'utf8').replaceAll('\r\n', '\n')).digest('hex')
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const nativeP2sMergeRevision = 'afe22f42f8acb2a61a2ebeacfda6a50ff1476738'
git('diff', '--quiet', 'HEAD', '--', 'src', 'package.json', `${directory}/fixture.ts`, `${directory}/qualify.ts`)
git('merge-base', '--is-ancestor', nativeP2sMergeRevision, 'HEAD')
const historical = JSON.parse(readFileSync('verification/2026-12-p2s-interwan/SHA256SUMS.json', 'utf8'))
for (const [file, expected] of Object.entries(historical.files)) {
  assert.equal(hash(`verification/2026-12-p2s-interwan/${file}`), expected, `Historical ${file} changed`)
}
const archive = JSON.parse(readFileSync(historicalPath, 'utf8')).artifacts
const originalComparison = archive['imported-comparison.json'].comparison
assert.deepEqual(
  [originalComparison.totalMatchedRoutes, originalComparison.totalMismatchedRoutes,
    originalComparison.totalUnknownRoutes], [0, 0, 7],
)
const input = retainedStaticFederation()
const { topology, observations } = importAzNetCapture(input)
const simulation = simulateAzNet(topology)
const comparison = compareAzNetWithObservations(topology, simulation, observations!, Date.parse(recordedComparisonAt))
assert.deepEqual([comparison.totalMatchedRoutes, comparison.totalMismatchedRoutes, comparison.totalUnknownRoutes], [5, 0, 2])
assert.equal(comparison.hubComparisons!.flatMap(table => table.rows)
  .filter(row => row.assessment === 'address-coverage-only').length, 2)
assert.equal(topology.p2sGateways![0].scaleUnit, 1)
assert.equal(simulation.vwanHubTables[topology.vwanHubs[0].id].defaultRouteTable
  .filter(route => route.preferred && route.originProtocol === 'P2S').length, 2)
const result = {
  schemaVersion: 1,
  kind: 'offline-derived-wan-comparison',
  historical: {
    qualifiedAppVersion: '0.20.7', qualifiedSourceRevision: '053c2789b2defdb75f64f40fc8feffaf29cf6a31',
    reportRevision: '796d142d6167e662e24256f4ac8c4ade355ad3bc',
    archive: historicalPath, archiveSha256: historicalSha256,
    retainedComparison: { matched: 0, different: 0, unknown: 7 },
  },
  replay: {
    sourceRevision: git('rev-parse', 'HEAD'), sourceTree: git('rev-parse', 'HEAD:src'),
    appVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
    nativeP2sMergeRevision,
    fixtureSha256: hash(`${directory}/fixture.ts`), replaySha256: hash(`${directory}/qualify.ts`),
    comparisonAt: recordedComparisonAt, azureRequests: 0,
  },
  derivedInputs: {
    staticInterWanEvidence: input.staticInterWanEvidence,
    p2sScale: { source: `${historicalPath}#artifacts/interwan-stable-10/p2s-gateway.json`,
      gatewayResourceId: archive['interwan-stable-10/p2s-gateway.json'].id,
      sourceProperty: 'properties.vpnGatewayScaleUnit', capturedScaleUnit: 1 },
  },
  importedEvidence: {
    staticInterWanConnections: topology.azureImport!.staticInterWanConnections,
    hubScopes: topology.azureImport!.hubs.map(hub => ({ hubId: hub.hubId, routingScopeComplete: hub.routingScopeComplete })),
  },
  selectedModelRoutes: Object.fromEntries(Object.entries(simulation.vwanHubTables).map(([hub, tables]) =>
    [hub, Object.fromEntries(Object.entries(tables).map(([table, routes]) => [table, routes.filter(route => route.preferred)]))])),
  comparison,
  conclusion: 'Five exact-prefix next-hop identities assessed; two observed P2S pool halves establish address coverage only. No observed P2S origin/instance identity, client RIB equality, convergence or new live delivery is certified. Historical qualification is unchanged.',
}
const output = `${directory}/assessment.json`
if (process.argv[2] === 'write') {
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
} else {
  assert.equal(process.argv[2], 'check', 'Choose write or check')
  const expected = JSON.parse(readFileSync(output, 'utf8'))
  // Documentation-only commits can retain the exact assessed source tree.
  result.replay.sourceRevision = expected.replay.sourceRevision
  assert.deepEqual(JSON.parse(JSON.stringify(result)), expected)
}
console.log('5 exact matches; 0 differences; 2 unknown next-hop identities with address coverage only. Historical evidence unchanged.')
