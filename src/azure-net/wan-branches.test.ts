import { describe, expect, it } from 'vitest'
import { contextObservationFixture, azureBase } from '../../tests/azure-observation-fixture'
import { importAzNetCapture, compareAzNetWithObservations } from './azure-import'
import { simulateAzNet } from './engine'
import { parseAzNetTopology } from './admission'
import { createDiscrepancyBundle, readDiscrepancyBundle } from '../discrepancy-bundle'

function fixture() {
  const capture = contextObservationFixture()
  const hub = capture.hubs[0]
  const routing = { status: 'captured', associatedTableId: `${hub.id}/hubRouteTables/defaultRouteTable`,
    propagatedTableIds: [`${hub.id}/hubRouteTables/defaultRouteTable`], labels: ['default'] }
  const erGateway = `${azureBase}/expressRouteGateways/er`, vpnGateway = `${azureBase}/vpnGateways/vpn`
  const er = `${erGateway}/expressRouteConnections/branch`, vpn = `${vpnGateway}/vpnConnections/branch`
  return { ...capture, hubs: [{ ...hub, hubRoutingPreference: 'ExpressRoute', gatewayTypes: ['ExpressRoute', 'VPN'],
    expressRouteGateway: { allowNonVirtualWanTraffic: false }, branchRoutingStatus: 'captured',
    branchConnections: { status: 'captured', connections: [
      { id: er, protocol: 'ExpressRoute', gatewayId: erGateway, circuitId: `${azureBase}/expressRouteCircuits/circuit`,
        enableBgp: true, routingConfiguration: routing, unsupportedControls: [] },
      { id: vpn, protocol: 'VPN', gatewayId: vpnGateway, siteId: `${azureBase}/vpnSites/branch`,
        enableBgp: true, routingConfiguration: routing, unsupportedControls: [] },
    ] } }],
  externalAdvertisements: { version: 1, complete: true, provenance: { kind: 'external-device-runtime',
    source: 'reviewed-google-runtime-and-bird-export.json', capturedAt: capture.capturedAt, independentOfAzureSelectedRoutes: true },
  connections: [
    { connectionId: er, asn: 16550, prefixes: ['172.30.100.0/24', '172.30.101.0/24'], prepend: [133937] },
    { connectionId: vpn, asn: 65020, prefixes: ['172.30.100.0/24', '172.30.102.0/24'], prepend: [] },
  ] },
  observations: { ...capture.observations, tables: [{ ...capture.observations.tables[0], status: 'complete',
    routes: [{ addressPrefixes: ['172.30.100.0/24'], nextHopType: 'ExpressRouteGateway',
      nextHops: [erGateway], routeOrigin: '', asPath: '12076-133937-16550' }] }] } }
}

describe('independent hybrid WAN import and comparison', () => {
  it('imports original branch identities and independent advertisements, not selected observed rows', () => {
    const capture = fixture(), before = structuredClone(capture)
    const { topology, observations } = importAzNetCapture(capture)
    expect(topology.sites).toHaveLength(2)
    expect(topology.azureImport!.hubs[0].routingScopeComplete).toBe(true)
    expect(topology.azureImport!.branches).toHaveLength(2)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    const simulation = simulateAzNet(topology)
    expect(simulation.vwanHubTableCoverage[topology.vwanHubs[0].id].defaultRouteTable.complete).toBe(true)
    expect(compareAzNetWithObservations(topology, simulation, observations!, Date.parse(capture.capturedAt)))
      .toMatchObject({ totalMatchedRoutes: 1, totalMismatchedRoutes: 0 })
    capture.observations.tables[0].routes[0].asPath = '12076-999-16550'
    const changed = importAzNetCapture(capture)
    expect(changed.topology).toEqual(topology)
    expect(compareAzNetWithObservations(changed.topology, simulateAzNet(changed.topology), changed.observations!, Date.parse(capture.capturedAt)).totalMismatchedRoutes).toBe(1)
    expect(before.externalAdvertisements).toEqual(capture.externalAdvertisements)
    capture.observations.tables[0].routes[0] = { ...capture.observations.tables[0].routes[0], nextHopType: 'VPN_S2S_Gateway',
      nextHops: [capture.hubs[0].branchConnections.connections[1].gatewayId], asPath: '65020' }
    const differentProtocol = importAzNetCapture(capture)
    expect(compareAzNetWithObservations(differentProtocol.topology, simulateAzNet(differentProtocol.topology),
      differentProtocol.observations!, Date.parse(capture.capturedAt)).totalMismatchedRoutes).toBe(1)
    for (const preference of ['VpnGateway', 'ASPath']) {
      capture.hubs[0].hubRoutingPreference = preference
      capture.observations.tables[0].routes[0] = { ...capture.observations.tables[0].routes[0], nextHopType: 'VPN_S2S_Gateway',
        nextHops: [capture.hubs[0].branchConnections.connections[1].gatewayId], asPath: '65020' }
      const imported = importAzNetCapture(capture)
      expect(compareAzNetWithObservations(imported.topology, simulateAzNet(imported.topology), imported.observations!, Date.parse(capture.capturedAt)).totalMatchedRoutes).toBe(1)
    }
  })

  it('retains the independent source and untouched evidence through a discrepancy ZIP', async () => {
    const capture = fixture(), { topology, observations, warnings } = importAzNetCapture(capture)
    const comparisonAt = capture.capturedAt
    const comparison = compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, Date.parse(comparisonAt))
    const bytes = createDiscrepancyBundle({ mode: 'azure-network', topology, observations: observations!, comparison,
      comparisonCurrent: true, notices: warnings, capture, comparisonAt },
    { summary: 'Independent hybrid inputs', expected: 'Preserve provenance', actual: 'Compare selected original branch' },
    { version: 'test', revision: 'source', engineRevision: 'source', host: 'web' })
    const replay = await readDiscrepancyBundle(bytes)
    expect(replay.source.capture).toEqual(capture)
    expect(replay.source.topology.azureImport?.externalAdvertisementProvenance).toEqual(topology.azureImport?.externalAdvertisementProvenance)
    expect(replay.source.comparison).toEqual(comparison)
  })

  it('models explicit withdrawal from complete independent inventory without learning the observed winner', () => {
    const capture = fixture()
    capture.externalAdvertisements.connections[0].prefixes = []
    const { topology } = importAzNetCapture(capture)
    const simulation = simulateAzNet(topology)
    expect(topology.azureImport!.hubs[0].routingScopeComplete).toBe(true)
    const routes = simulation.vwanHubTables[topology.vwanHubs[0].id].defaultRouteTable
    expect(routes.filter(route => route.prefix === '172.30.100.0/24' && route.preferred).map(route => route.originProtocol)).toEqual(['VPN'])
    expect(routes.some(route => route.prefix === '172.30.101.0/24')).toBe(false)
  })

  it('keeps absent, partial, unsupported, stale and missing-path evidence unknown', () => {
    const check = (capture: unknown) => {
      const { topology, observations } = importAzNetCapture(capture)
      return compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, Date.parse(fixture().capturedAt))
    }
    const capture = fixture()
    const { externalAdvertisements: _, ...without } = capture
    expect(importAzNetCapture(without).topology.sites).toEqual([])
    expect(check(without).totalUnknownRoutes).toBe(1)
    const cases = [
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.complete = false },
      (c: ReturnType<typeof fixture>) => { c.complete = false },
      (c: ReturnType<typeof fixture>) => { c.hubs[0].branchConnections.status = 'unknown' },
      (c: ReturnType<typeof fixture>) => { c.hubs[0].branchConnections.connections[0].enableBgp = false },
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.provenance.capturedAt = '2020-01-01T00:00:00Z' },
      (c: ReturnType<typeof fixture>) => { c.observations.tables[0].routes[0].asPath = '' },
      (c: ReturnType<typeof fixture>) => { c.observations.tables[0].status = 'truncated' },
    ]
    for (const mutate of cases) { const c = fixture(); mutate(c); expect(check(c).totalUnknownRoutes).toBe(1) }
  })

  it('rejects duplicate, foreign, malformed and circularly sourced supplements', () => {
    const cases = [
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.provenance.kind = 'azure-selected-routes' },
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.provenance.independentOfAzureSelectedRoutes = false },
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.connections[0].prefixes = ['172.30.100.1/24'] },
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.connections.push(c.externalAdvertisements.connections[0]) },
      (c: ReturnType<typeof fixture>) => { c.externalAdvertisements.connections[0].connectionId += '-foreign' },
      (c: ReturnType<typeof fixture>) => { c.hubs[0].branchConnections.connections[0].id += '/bad' },
      (c: ReturnType<typeof fixture>) => { Object.assign(c.externalAdvertisements.connections[0], { perPrefixPaths: [] }) },
    ]
    for (const mutate of cases) { const c = fixture(); mutate(c); expect(() => importAzNetCapture(c)).toThrow('Invalid WAN branch') }
  })
})
