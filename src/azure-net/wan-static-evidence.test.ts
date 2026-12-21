import { describe, expect, it } from 'vitest'
import { retainedStaticFederation, recordedComparisonAt } from '../../verification/2026-12-p2s-offline/fixture'
import { compareAzNetWithObservations, importAzNetCapture } from './azure-import'
import { simulateAzNet } from './engine'
import { parseAzNetTopology } from './admission'

function assess(input = retainedStaticFederation(), now = Date.parse(recordedComparisonAt)) {
  const imported = importAzNetCapture(input)
  return { ...imported, report: compareAzNetWithObservations(imported.topology,
    simulateAzNet(imported.topology), imported.observations!, now) }
}

describe('independent static inter-WAN evidence', () => {
  it('clarifies five exact identities and two address-coverages without rewriting the historical capture', () => {
    const input = retainedStaticFederation(), before = structuredClone(input)
    const { topology, report } = assess(input)
    expect(report).toMatchObject({ totalMatchedRoutes: 5, totalMismatchedRoutes: 0, totalUnknownRoutes: 2 })
    expect(report.hubComparisons!.flatMap(table => table.rows).filter(row => row.assessment === 'address-coverage-only'))
      .toHaveLength(2)
    expect(topology.azureImport!.staticInterWanConnections).toHaveLength(2)
    expect(topology.azureImport!.hubs.every(hub => hub.routingScopeComplete)).toBe(true)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(input).toEqual(before)
    const { staticInterWanEvidence: _, ...original } = input
    expect(assess(original).report).toMatchObject({ totalMatchedRoutes: 0, totalMismatchedRoutes: 0, totalUnknownRoutes: 7 })
    const partial = structuredClone(topology)
    partial.azureImport!.staticInterWanConnections!.pop()
    expect(() => parseAzNetTopology(partial)).toThrow('both original directions')
    const ambiguous = structuredClone(topology)
    ambiguous.azureImport!.staticInterWanConnections![1] = ambiguous.azureImport!.staticInterWanConnections![0]
    expect(() => parseAzNetTopology(ambiguous)).toThrow('Ambiguous static inter-WAN')
  })

  it('uses configuration exports, never the observed winners, as routing input', () => {
    const input = retainedStaticFederation()
    const before = assess(input).topology
    input.captures[0].observations.tables[0].routes[2].asPath = '65000'
    const changed = assess(input)
    expect(changed.topology).toEqual(before)
    expect(changed.report.totalUnknownRoutes).toBe(3)
    expect(changed.report.hubComparisons![0].rows[2].blockers).toContain('Static VPN observation has a nonempty or invalid AS path.')
    input.captures[0].observations.tables[0].routes[3].nextHops = ['unmapped-gateway']
    expect(assess(input).report.totalUnknownRoutes).toBe(4)
  })

  it('accepts paired collector projections and rejects stale direction ownership after topology edits', () => {
    const input = retainedStaticFederation()
    const { staticInterWanEvidence, ...federation } = input
    for (let index = 0; index < 2; index++) {
      federation.captures[index].staticVpnConfiguration = {
        ...staticInterWanEvidence, gateways: [staticInterWanEvidence.gateways[index]],
      }
    }
    const { topology, observations, report } = assess(federation)
    expect(report.totalMatchedRoutes).toBe(5)
    topology.interWanVpns![0].aToB = []
    const changed = compareAzNetWithObservations(topology, simulateAzNet(topology), observations!, Date.parse(recordedComparisonAt))
    expect(changed.totalMatchedRoutes).toBeLessThan(5)
    expect(changed.hubComparisons!.flatMap(table => table.rows)
      .filter(row => row.status === 'match' && row.reason.includes('static inter-WAN'))).toHaveLength(1)
  })

  it('does not certify missing, partial, unsupported, stale or not-ready configuration', () => {
    const cases = [
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.complete = false },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways.pop() },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.captures[0].complete = false },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].supported = false },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].links[0].enableBgp = true },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].links[0].status = 'Updating' },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.capturedAt = '2020-01-01T00:00:00Z' },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.captures[0].hubs[0].branchConnections.connections[0].unsupportedControls.push('Route maps unsupported.') },
    ]
    for (const mutate of cases) {
      const input = retainedStaticFederation()
      mutate(input)
      const { topology, report } = assess(input)
      expect(topology.azureImport!.staticInterWanConnections).toBeUndefined()
      expect(report.totalUnknownRoutes).toBe(7)
    }
    expect(assess(undefined, Date.parse(recordedComparisonAt) + 86400001).report.totalUnknownRoutes).toBe(7)
    const partial = retainedStaticFederation()
    partial.captures[0].observations.tables[0].status = 'truncated'
    expect(assess(partial).report.hubComparisons![0].rows.every(row => row.assessment === 'unknown')).toBe(true)
  })

  it('rejects conflicting exports, ambiguous endpoints, duplicate identities and circular provenance', () => {
    const cases = [
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.independentOfAzureSelectedRoutes = false },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.kind = 'selected-route-rows' },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].sitePrefixes = ['192.0.2.0/24'] },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].siteLinks[0].ipAddress = '192.0.2.1' },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways.push(c.staticInterWanEvidence.gateways[0]) },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.staticInterWanEvidence.gateways[0].connections[0].links[0].siteLinkId += '-foreign' },
      (c: ReturnType<typeof retainedStaticFederation>) => { Object.assign(c.staticInterWanEvidence.gateways[0].connections[0], { unsupportedRouteMap: 'do-not-ignore' }) },
      (c: ReturnType<typeof retainedStaticFederation>) => { c.captures[0].staticVpnConfiguration = c.staticInterWanEvidence },
    ]
    for (const mutate of cases) {
      const input = retainedStaticFederation()
      mutate(input)
      expect(() => assess(input)).toThrow('Invalid independent static inter-WAN')
    }
  })

  it('keeps pool origin unknown and refuses coverage for gaps, duplicates or competing origins', () => {
    for (const change of ['gap', 'duplicate', 'origin'] as const) {
      const input = retainedStaticFederation()
      const rows = input.captures[0].observations.tables[0].routes
      if (change === 'gap') rows[1].addressPrefixes = ['172.27.40.128/26']
      if (change === 'duplicate') rows.push(structuredClone(rows[0]))
      if (change === 'origin') rows[1].nextHops = ['unmapped-gateway']
      const report = assess(input).report
      expect(report.hubComparisons![0].rows.filter(row => row.assessment === 'address-coverage-only')).toHaveLength(0)
      expect(report.totalMatchedRoutes).toBe(5)
    }
  })
})
