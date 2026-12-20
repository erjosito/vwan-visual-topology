import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { contextObservationFixture, azureBase } from '../../tests/azure-observation-fixture'
import { importAzNetCapture, compareAzNetWithObservations } from './azure-import'
import { AZNET_MAX_JSON_LENGTH, parseAzNetJson, parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetPair } from './engine'
import { bicepDefaults } from '../bicep-export'
import { generateAzNetBicep } from './bicep-export'
import { wanFileProjection } from './wan-files'
import { compareWanObservations } from './wan-observations'
import { createDiscrepancyBundle, readDiscrepancyBundle } from '../discrepancy-bundle'
import { importAzureCapture } from '../azure-import'

describe('Full Hybrid WAN file workflows', () => {
  it('round-trips explicitly reviewed unknown VNet addresses with captured identity and provenance', () => {
    const { topology } = importAzNetCapture(contextObservationFixture())
    topology.vnets[0].prefixes = []
    topology.vnets[0].addressSpaceStatus = 'unknown'
    const before = structuredClone(topology)
    const admitted = parseAzNetJson(JSON.stringify(topology))
    expect(admitted).toEqual(before)
    expect(admitted.azureImport).toEqual(before.azureImport)
    expect(admitted.vnets[0].vwanHubAttachment).toEqual(before.vnets[0].vwanHubAttachment)
    expect(wanFileProjection(admitted).spokes[0]).toMatchObject({
      id: topology.vnets[0].id, prefixes: [], addressSpaceStatus: 'unknown',
    })
    expect(() => generateAzNetBicep(admitted, { vwan: bicepDefaults(wanFileProjection(admitted)) })).toThrow(/address spaces are unknown/)
    const unmarked = structuredClone(topology)
    delete unmarked.vnets[0].addressSpaceStatus
    expect(() => parseAzNetTopology(unmarked)).toThrow(/needs at least one prefix/)
    expect(topology).toEqual(before)
  })

  it('qualifies the untouched ARM-shaped live captures without requiring a non-returned transit flag', () => {
    for (const filename of ['baseline-v1', 'baseline-v2', 'isolated-v2']) {
      const capture = JSON.parse(readFileSync(resolve('verification/2026-12-vwan/evidence', `${filename}.json`), 'utf8'))
      const { topology, observations } = importAzNetCapture(capture)
      expect(topology.azureImport!.hubs.every(hub => hub.routingScopeComplete)).toBe(true)
      const simulation = simulateAzNet(topology)
      for (const a of topology.vnets) for (const b of topology.vnets.filter(vnet => vnet.id !== a.id)) {
        const pair = traceAzNetPair(topology, simulation, { kind: 'vnet', vnetId: a.id }, a.prefixes[0].replace('0.0/16', '0.4'),
          { kind: 'vnet', vnetId: b.id }, b.prefixes[0].replace('0.0/16', '0.4'))
        const expected = filename === 'isolated-v2' && a.name.split('-')[1] !== b.name.split('-')[1] ? 'dropped-blackhole' : 'delivered'
        expect(pair.forward.status, `${filename}: ${a.name} -> ${b.name}: ${pair.forward.summaryReason}`).toBe(expected)
        expect(pair.reverse.status).toBe(expected)
      }
      if (observations) {
        const report = compareAzNetWithObservations(topology, simulation, observations, Date.parse(capture.capturedAt))
        expect(report.totalMatchedRoutes).toBe(8)
        expect(report.totalMismatchedRoutes).toBe(0)
        expect(report.totalUnknownRoutes).toBe(filename === 'isolated-v2' ? 2 : 0)
      }
      if (filename !== 'isolated-v2') {
        const settings = bicepDefaults(wanFileProjection(topology))
        expect(generateAzNetBicep(topology, { vwan: settings }).text).toContain('Microsoft.Network/virtualWans@')
      }
    }
    const capture = contextObservationFixture()
    capture.wan.allowVnetToVnetTraffic = false
    expect(importAzNetCapture(capture).topology.azureImport!.hubs[0].routingScopeComplete).toBe(false)
    expect(() => importAzNetCapture({ ...capture, wan: { ...capture.wan, allowVnetToVnetTraffic: 'true' } })).toThrow('VNet-to-VNet')
  })

  it('imports original WAN/hub/VNet identities and contexts without inferred subnet or device inventory', () => {
    const capture = contextObservationFixture()
    const before = structuredClone(capture)
    const { topology, observations } = importAzNetCapture(capture)
    expect(topology.version).toBe(2)
    expect(topology.wans).toHaveLength(1)
    expect(topology.vwanHubs[0].prefix).toBe('10.250.0.0/23')
    expect(topology.vnets.map(vnet => vnet.prefixes)).toEqual([['10.1.0.0/24'], ['10.2.0.0/24']])
    expect(topology.vnets.every(vnet => !vnet.subnets.length && !vnet.gateways.length && !vnet.appliances.length)).toBe(true)
    expect(topology.vnets[0].vwanHubAttachment?.hubRouting?.associatedTableId).toBe('business')
    expect(topology.azureImport?.tables).toBeUndefined()
    expect(observations?.wan?.[0].tables).toHaveLength(2)
    const simulation = simulateAzNet(topology)
    const pair = traceAzNetPair(topology, simulation, { kind: 'vnet', vnetId: topology.vnets[0].id }, '10.1.0.4',
      { kind: 'vnet', vnetId: topology.vnets[1].id }, '10.2.0.4')
    expect(pair.forward.status, pair.forward.summaryReason).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(capture).toEqual(before)
    const legacyCapture = { ...capture, version: 1, observations: undefined, routingContextVersion: undefined }
    const structural = importAzNetCapture(legacyCapture)
    expect(structural.observations).toBeUndefined()
    expect(structural.topology.azureImport?.hubs.every(hub => hub.routingScopeComplete === false)).toBe(true)
  })

  it('retains original P2S pools without clients and refuses missing address-space inventory', () => {
    const capture = contextObservationFixture()
    const hub = capture.hubs[0], id = `${azureBase}/p2sVpnGateways/users`
    Object.assign(hub, { gatewayTypes: ['P2S'], p2sGateway: { id, name: 'Users', enabled: true, status: 'captured',
      configurations: [{ id: `${id}/p2sConnectionConfigurations/users`, name: 'Users', pools: ['172.30.240.0/24'],
        routingConfiguration: { status: 'captured', associatedTableId: `${hub.id}/hubRouteTables/defaultRouteTable`,
          propagatedTableIds: [`${hub.id}/hubRouteTables/defaultRouteTable`], labels: ['default'] } }] } })
    const { topology } = importAzNetCapture(capture)
    expect(topology.p2sGateways?.[0].configurations[0].pools).toEqual(['172.30.240.0/24'])
    expect(topology.p2sClients).toBeUndefined()
    expect(topology.p2sGateways?.[0].hubId).toBe(topology.vwanHubs[0].id)
    hub.connections[0].addressPrefixes = null
    expect(() => importAzNetCapture(capture)).toThrow('missing IPv4 inventory')
  })

  it('retains separate federation scopes and incomplete capture evidence instead of certifying routing', () => {
    const a = contextObservationFixture()
    const b = JSON.parse(JSON.stringify(a).replaceAll('/resourceGroups/network/', '/resourceGroups/remote/')
      .replaceAll('10.1.', '10.11.').replaceAll('10.2.', '10.12.').replaceAll('10.250.', '10.251.')) as typeof a
    const imported = importAzNetCapture({ kind: 'azure-vwan-federation', version: 1, name: 'Two WANs', captures: [a, b], interWanVpns: [] })
    expect(imported.topology.wans).toHaveLength(2)
    expect(new Set(imported.topology.vwanHubs.map(hub => hub.wanId)).size).toBe(2)
    expect(imported.topology.vnets).toHaveLength(4)
    expect(imported.observations?.wan).toHaveLength(2)
    const incomplete = contextObservationFixture()
    incomplete.complete = false
    const { topology } = importAzNetCapture(incomplete)
    expect(simulateAzNet(topology).vwanHubTableCoverage[topology.vwanHubs[0].id].business.complete).toBe(false)
    expect(() => parseAzNetTopology({ ...topology, azureImport: { ...topology.azureImport, capturedAt: 'invalid' } })).toThrow('capture timestamp')
  })

  it('preserves explicit captured P2S scale instead of degrading multi-pair uncertainty to an omitted value', () => {
    const capture = contextObservationFixture()
    const hub = capture.hubs[0], id = `${azureBase}/p2sVpnGateways/users`
    const gateway = { id, name: 'Users', enabled: true, status: 'captured', scaleUnit: 40 as number | undefined,
      configurations: [{ id: `${id}/p2sConnectionConfigurations/users`, name: 'Users', pools: ['172.30.240.0/24'],
        routingConfiguration: { status: 'captured', associatedTableId: `${hub.id}/hubRouteTables/defaultRouteTable`,
          propagatedTableIds: [`${hub.id}/hubRouteTables/defaultRouteTable`], labels: ['default'] } }] }
    Object.assign(hub, { gatewayTypes: ['P2S'], p2sGateway: gateway })
    for (const scale of [1, 20, 40, 200, undefined]) {
      gateway.scaleUnit = scale
      const { topology } = importAzNetCapture(capture)
      expect(topology.p2sGateways![0].scaleUnit).toBe(scale)
      if (scale && scale > 20) {
        expect(simulateAzNet(topology).vwanHubTableCoverage[topology.vwanHubs[0].id].defaultRouteTable.complete).toBe(false)
      }
    }
    gateway.scaleUnit = 21
    expect(() => importAzNetCapture(capture)).toThrow('scale unit')
  })

  it('compares exact original hub next hops without grading stale, missing, partial or unknown evidence', () => {
    const { topology, observations } = importAzNetCapture(contextObservationFixture())
    const simulation = simulateAzNet(topology)
    const report = compareAzNetWithObservations(topology, simulation, observations!)
    expect(report.totalMatchedRoutes).toBe(2)
    expect(report.totalUnknownRoutes).toBe(1)
    const wan = observations!.wan!
    const business = wan[0].tables[1]
    business.resourceId = business.resourceId.replace('/business', '/BUSINESS')
    expect(compareAzNetWithObservations(topology, simulation, observations!).totalMatchedRoutes).toBe(2)
    const originalId = wan[0].hubs[0].spokes[0].importedId
    wan[0].hubs[0].spokes[0].importedId = 'not-in-current-design'
    expect(compareAzNetWithObservations(topology, simulation, observations!).totalUnknownRoutes).toBe(2)
    wan[0].hubs[0].spokes[0].importedId = originalId
    business.routes[0].nextHops = [wan[0].hubs[0].spokes[1].resourceId]
    expect(compareAzNetWithObservations(topology, simulation, observations!).totalMismatchedRoutes).toBe(1)
    business.status = 'denied'
    expect(compareAzNetWithObservations(topology, simulation, observations!).totalMatchedRoutes).toBe(0)
    business.status = 'complete'
    expect(compareWanObservations(topology, simulation, wan, Date.parse(business.capturedAt) + 86400001)
      .flatMap(table => table.rows).every(row => row.status === 'unknown')).toBe(true)
  })

  it('exports a reviewed single-WAN secured-hub/existing-VNet starter without silently deploying classic resources', () => {
    const { topology } = importAzNetCapture(contextObservationFixture())
    topology.vwanHubs[0].routeTables = undefined
    topology.vwanHubs[0].routeTablesStatus = undefined
    topology.vwanHubs[0].routingIntent.private = true
    topology.vnets.forEach(vnet => { delete vnet.vwanHubAttachment!.hubRouting })
    delete topology.azureImport
    const settings = bicepDefaults(wanFileProjection(topology))
    settings.hubs[0].addressPrefix = '10.250.0.0/23'
    settings.hubs[0].firewallPolicyId = `${azureBase}/firewallPolicies/reviewed-policy`
    settings.spokes![0].selected = true
    settings.spokes![0].existingVnetId = `${azureBase}/virtualNetworks/reviewed-target`
    const exported = generateAzNetBicep(topology, { vwan: settings })
    expect(exported.text).toContain('Microsoft.Network/virtualWans@')
    expect(exported.text).toContain('Microsoft.Network/virtualHubs/routingIntent@')
    expect(exported.text).toContain('Microsoft.Network/azureFirewalls@')
    expect(exported.text).toContain('Microsoft.Network/virtualHubs/hubVirtualNetworkConnections@')
    expect(exported.text).toContain('reviewed-target')
    expect(exported.text).not.toContain('10.1.0.0/24')
    expect(exported.warnings).toContainEqual(expect.stringContaining('Full Hybrid exclusions'))
    const directory = resolve('test-artifacts', 'azure-files', 'bicep')
    mkdirSync(directory, { recursive: true })
    writeFileSync(resolve(directory, 'full-hybrid-wan.bicep'), exported.text)
    settings.hubs[0].addressPrefix = '10.1.0.0/23'
    expect(() => generateAzNetBicep(topology, { vwan: settings })).toThrow('overlap')
    settings.hubs[0].addressPrefix = '10.250.0.0/23'
    settings.hubs[0].firewallPolicyId = ''
    expect(() => generateAzNetBicep(topology, { vwan: settings })).toThrow('existing Firewall Policy')
    settings.hubs[0].firewallPolicyId = `${azureBase}/firewallPolicies/reviewed-policy`
    topology.wans!.push({ id: 'other', name: 'Other' })
    expect(() => generateAzNetBicep(topology, { vwan: settings })).toThrow('Federated WAN')
  })

  it('keeps captured hub evidence in native discrepancy bundles and replays the same bounded comparison', async () => {
    const capture = contextObservationFixture(), { topology, observations, warnings } = importAzNetCapture(capture)
    const comparison = compareAzNetWithObservations(topology, simulateAzNet(topology), observations!)
    const bytes = createDiscrepancyBundle({ mode: 'azure-network', topology, observations: observations!, comparison,
      comparisonCurrent: true, notices: warnings, capture }, { summary: 'WAN capture', expected: 'Compare original hubs', actual: 'Bounded evidence' },
      { version: '0.19.0', revision: 'source', engineRevision: 'source', host: 'web' })
    const restored = await readDiscrepancyBundle(bytes)
    expect(restored.source.mode).toBe('azure-network')
    if (restored.source.mode !== 'azure-network') throw new Error('Wrong native source')
    expect(restored.source.observations?.wan).toEqual(observations!.wan)
    expect(restored.source.comparison?.totalMatchedRoutes).toBe(2)
    const source = restored.source
    expect(() => createDiscrepancyBundle({ ...source, capture: { ...capture, version: 999 } },
      { summary: 'Invalid capture', expected: 'Reject', actual: 'Malformed source' },
      { version: '0.19.0', revision: 'source', engineRevision: 'source', host: 'web' })).toThrow('Unsupported Azure capture')
  })

  it('replays at the recorded comparison time while a fresh comparison still rejects aged evidence', async () => {
    const capture = contextObservationFixture()
    const { topology, observations, warnings } = importAzNetCapture(capture)
    const recorded = Date.parse(capture.capturedAt) + 86400000
    const comparison = compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, recorded)
    expect(comparison).toMatchObject({ totalMatchedRoutes: 2, totalUnknownRoutes: 1 })
    const bytes = createDiscrepancyBundle({ mode: 'azure-network', topology, observations: observations!, comparison,
      comparisonCurrent: true, notices: warnings, capture, comparisonAt: new Date(recorded).toISOString() },
    { summary: 'Historical replay', expected: 'Stable recorded-time comparison', actual: 'Retain unknown empty table' },
    { version: 'test', revision: 'source', engineRevision: 'source', host: 'web' }, new Date(recorded + 48 * 3600000))
    const replay = await readDiscrepancyBundle(bytes)
    expect(replay.manifest.comparisonAt).toBe(new Date(recorded).toISOString())
    expect(replay.source.comparison).toEqual(comparison)
    expect(compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, recorded + 1))
      .toMatchObject({ totalMatchedRoutes: 0, totalUnknownRoutes: 3 })
    expect(compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, recorded + 48 * 3600000))
      .toMatchObject({ totalMatchedRoutes: 0, totalUnknownRoutes: 3 })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(recorded + 48 * 3600000)
    try { expect((await readDiscrepancyBundle(bytes)).source.comparison).toEqual(comparison) }
    finally { clock.mockRestore() }
  })

  it('round-trips collector-scale WAN observations through native JSON and stored issue ZIPs without truncating', async () => {
    for (const [tableCount, rowCount] of [[1, 4097], [2, 6000], [2, 10000]]) {
      const capture = contextObservationFixture()
      capture.observations.tables = Array.from({ length: tableCount }, (_, index) => ({
        ...capture.observations.tables[index], status: 'complete',
        routes: Array.from({ length: rowCount }, (_, row) => ({ ...capture.observations.tables[1].routes[0],
          addressPrefixes: [`10.${100 + index}.${Math.floor(row / 256)}.${row % 256}/32`],
          ...(rowCount === 10000 ? { routeOrigin: '' } : {}) })),
      }))
      const raw = JSON.stringify(capture)
      expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(AZNET_MAX_JSON_LENGTH)
      if (rowCount === 6000) expect(raw.length).toBeGreaterThan(4_000_000)
      const { topology, observations, warnings } = importAzNetCapture(JSON.parse(raw))
      const native = parseAzNetJson(JSON.stringify(topology))
      expect(native.azureImport!.tables).toBeUndefined()
      const legacy = { ...native, azureImport: { ...native.azureImport!, tables: importAzureCapture(capture).azureImport!.tables } }
      const legacyJson = JSON.stringify(legacy)
      if (new TextEncoder().encode(legacyJson).length <= AZNET_MAX_JSON_LENGTH) {
        expect(parseAzNetJson(legacyJson).azureImport!.tables!.map(table => table.routes.length)).toEqual(Array(tableCount).fill(rowCount))
      } else expect(() => parseAzNetJson(legacyJson)).toThrow('8 MB')
      expect(observations!.wan![0].tables.map(table => table.routes.length)).toEqual(Array(tableCount).fill(rowCount))
      const comparison = compareAzNetWithObservations(native, simulateAzNet(native), observations!)
      const bytes = createDiscrepancyBundle({ mode: 'azure-network', topology: native, observations: observations!, comparison,
        comparisonCurrent: true, notices: warnings, capture },
      { summary: 'Collector-scale evidence', expected: 'Every row survives', actual: 'No silent truncation' },
      { version: 'test', revision: 'source', engineRevision: 'source', host: 'web' })
      const result = await readDiscrepancyBundle(bytes)
      expect(result.source.capture).toEqual(capture)
      expect(result.source.observations).toEqual(observations)
      expect(result.source.topology).toEqual(native)
      expect(result.source.comparison).toEqual(comparison)
      capture.observations.tables[0].routes.push(capture.observations.tables[0].routes[0])
      if (rowCount === 10000) expect(() => importAzNetCapture(capture)).toThrow()
    }
    expect(() => parseAzNetTopology({ ...importAzNetCapture(contextObservationFixture()).topology,
      unexpected: Array(4097).fill(null) })).toThrow('4096')
  }, 30000)
})
