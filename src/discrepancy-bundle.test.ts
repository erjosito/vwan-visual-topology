import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createDiscrepancyBundle, discrepancyFiles, discrepancyIssueUrl, DISCREPANCY_MAX_BYTES, readDiscrepancyBundle } from './discrepancy-bundle'
import type { DiscrepancySource } from './discrepancy-bundle'
import { createEmptyAzNetTopology } from './azure-net/model'
import { compareAzNetWithObservations } from './azure-net/azure-import'
import { simulateAzNet } from './azure-net/engine'
import type { AzCapturedObservations } from './azure-net/azure-import'

const app = { version: '0.20.0', revision: 'original-commit', engineRevision: 'original-commit', host: 'web' as const }
const description = { summary: 'An unexpected route', expected: 'The exact prefix uses the VNet.', actual: 'Azure returned a different next hop.' }
function network(): DiscrepancySource {
  const topology = createEmptyAzNetTopology()
  topology.vnets.push({ id: 'a', name: 'vnet', region: 'westeurope', role: 'spoke-vnet', prefixes: ['10.1.0.0/16'],
    subnets: [{ id: 's', name: 'work', prefix: '10.1.0.0/24' }], gateways: [], appliances: [] })
  const observations: AzCapturedObservations = {
    capturedAt: '2026-01-01T00:00:00.000Z', collectorVersion: 'test', resourceGroup: 'network', observationVersion: 1,
    configurationComplete: false, sections: { nicEffectiveRoutes: { state: 'denied', complete: false } },
    nicEffectiveRoutes: [{ nicName: 'vm-nic', nicId: '/nic', vnetName: 'vnet', subnetName: 'work',
      effectiveRoutes: [], observation: { state: 'denied', complete: false } }],
    vngLearnedRoutes: { gateway: [{ network: '172.16.0.0/16', asPath: '65001 65001', nextHop: '10.0.0.4' }] },
    vngBgpPeerStatus: { gateway: [{ neighbor: '10.0.0.4', asn: 65001, state: 'Connected' }] },
  }
  return { mode: 'azure-network', topology, observations,
    comparison: compareAzNetWithObservations(topology, simulateAzNet(topology), observations),
    notices: ['Incomplete capture'], comparisonCurrent: true }
}
const encode = (source: DiscrepancySource) => createDiscrepancyBundle(source, description, app)
const edit = (bytes: Uint8Array, name: string, value: unknown) => zipSync({ ...unzipSync(bytes), [name]: strToU8(JSON.stringify(value)) }, { level: 0 })

describe('Full Hybrid offline discrepancy bundles', () => {
  it('retains original identities, partial NIC/BGP evidence, capture and provenance and reruns the engine', async () => {
    const source = network()
    source.capture = { kind: 'azure-network-capture', version: 2, originalConfigurationField: 'retained' }
    const before = structuredClone(source), bytes = encode(source), files = unzipSync(bytes)
    const result = await readDiscrepancyBundle(bytes)
    expect(Object.keys(files).sort()).toEqual([...discrepancyFiles].sort())
    expect(result.manifest).toMatchObject({ version: 1, mode: 'azure-network', app, ...description })
    expect(result.source).toMatchObject(source)
    expect(result.originalReport).toEqual(source.comparison)
    expect(source).toEqual(before)
  })
  it('retains stale evidence without presenting the prior comparison as current', async () => {
    const source = network(); source.comparisonCurrent = false
    const result = await readDiscrepancyBundle(encode(source))
    expect(result.manifest.comparisonAt).toBeNull()
    expect(result.originalReport).toBeNull()
    expect(result.source.comparison).toBeNull()
    expect(result.source.observations).toEqual(source.observations)
  })
  it('packages a design without inventing Azure observations', async () => {
    const source = network(); source.observations = null; source.comparison = null
    const result = await readDiscrepancyBundle(encode(source))
    expect(result.source.observations).toBeNull()
    expect(result.originalReport).toBeNull()
  })
  it('does not trust serialized findings or put user evidence in issue URLs', async () => {
    const source = network(), result = await readDiscrepancyBundle(edit(encode(source), 'report.json', { maliciousClaim: 'Everything matches' }))
    expect(result.originalReport).toEqual({ maliciousClaim: 'Everything matches' })
    expect(result.source.comparison).toEqual(source.comparison)
    for (const secret of [description.summary, description.expected, source.topology.name, app.revision]) {
      expect(decodeURIComponent(discrepancyIssueUrl())).not.toContain(secret)
    }
  })
  it('rejects retired modes, unsupported versions, malformed evidence and legacy topologies', async () => {
    const bytes = encode(network()), files = unzipSync(bytes), manifest = JSON.parse(strFromU8(files['manifest.json']))
    for (const [name, value] of [
      ['manifest.json', { ...manifest, mode: 'vwan' }], ['manifest.json', { ...manifest, version: 99 }],
      ['evidence.json', { observations: { nicEffectiveRoutes: 'invalid' }, notices: [] }],
      ['topology.json', { version: 1, hubs: [] }],
    ] as const) await expect(readDiscrepancyBundle(edit(bytes, name, value))).rejects.toThrow()
  })
  it('rejects unsafe ZIP paths, extra/missing files, compression and excessive size', async () => {
    const files = unzipSync(encode(network())), missing = { ...files }; delete missing['report.json']
    for (const bytes of [
      zipSync({ ...files, '../outside.json': strToU8('{}') }, { level: 0 }),
      zipSync({ ...files, 'extra.json': strToU8('{}') }, { level: 0 }),
      zipSync(missing, { level: 0 }), zipSync(files, { level: 6 }), new Uint8Array(DISCREPANCY_MAX_BYTES + 1),
    ]) await expect(readDiscrepancyBundle(bytes)).rejects.toThrow()
  })
})
