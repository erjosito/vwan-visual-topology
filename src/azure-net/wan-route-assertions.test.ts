import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { contextObservationFixture, hubArm } from '../../tests/azure-observation-fixture'
import { importAzNetCapture } from './azure-import'
import { assessWanObservedRoutes, type WanObservedRouteRequirement } from './wan-route-assertions'
import { executePlatform } from '../platform/service'

const requirement: WanObservedRouteRequirement = {
  id: 'forbidden', hubResourceId: hubArm, tableResourceId: `${hubArm}/hubRouteTables/business`,
  prefix: '10.99.0.0/16', expectation: 'absent',
}
function fixture() {
  const { observations } = importAzNetCapture(contextObservationFixture())
  const wan = observations!.wan!
  return { wan, table: wan[0].tables[1], now: Date.parse(wan[0].tables[1].capturedAt) }
}

describe('explicit observed WAN route requirements', () => {
  it('detects an unexpected route independently of positive-row comparison or next-hop mapping', () => {
    const { wan, table, now } = fixture()
    const before = structuredClone(wan)
    expect(assessWanObservedRoutes(wan, [requirement], now)[0]).toMatchObject({ outcome: 'satisfied', matchingRowIndices: [] })
    expect(wan).toEqual(before)
    table.routes.push({ ...table.routes[0], addressPrefixes: [requirement.prefix], nextHops: ['unmapped-hop'] })
    expect(assessWanObservedRoutes(wan, [requirement], now)[0]).toMatchObject({ outcome: 'violated', matchingRowIndices: [2] })
    expect(assessWanObservedRoutes(wan, [{ ...requirement, expectation: 'present' }], now)[0].outcome).toBe('satisfied')
    expect(assessWanObservedRoutes(wan, [{ ...requirement, prefix: '10.98.0.0/16', expectation: 'present' }], now)[0].outcome).toBe('violated')
  })

  it('requires exact owned snapshots and refuses ambiguous, missing or unconfigured contexts', () => {
    const { wan, now } = fixture()
    expect(assessWanObservedRoutes(wan, [{ ...requirement, tableResourceId: `${hubArm}/hubRouteTables/missing` }], now)[0].outcome).toBe('not assessed')
    expect(assessWanObservedRoutes([...wan, ...wan], [requirement], now)[0].outcome).toBe('not assessed')
    const mixedCase = { ...requirement, hubResourceId: hubArm.toUpperCase(), tableResourceId: requirement.tableResourceId.toUpperCase() }
    expect(assessWanObservedRoutes(wan, [mixedCase], now)[0].outcome).toBe('satisfied')
    wan[0].hubs[0].routeTablesStatus = 'unknown'
    expect(assessWanObservedRoutes(wan, [requirement], now)[0].outcome).toBe('not assessed')
    wan[0].hubs[0].routeTablesStatus = 'captured'
    wan[0].tables[1].hubResourceId = `${hubArm}-other`
    expect(assessWanObservedRoutes(wan, [requirement], now)[0].outcome).toBe('not assessed')
  })

  it.each(['empty', 'denied', 'failed', 'truncated', 'unsupported'] as const)('does not turn %s evidence into successful isolation', status => {
    const { wan, table, now } = fixture()
    table.status = status
    table.routes = []
    expect(assessWanObservedRoutes(wan, [requirement], now)[0].outcome).toBe('not assessed')
  })

  it('fails closed for incomplete inventory, warnings, missing rows and unsupported prefixes', () => {
    for (const mutate of [
      ({ wan }: ReturnType<typeof fixture>) => { wan[0].inventoryComplete = false },
      ({ table }: ReturnType<typeof fixture>) => { table.resourceType = 'VirtualNetworkConnection' },
      ({ table }: ReturnType<typeof fixture>) => { table.warnings = ['Incomplete page'] },
      ({ table }: ReturnType<typeof fixture>) => { table.routes = [] },
      ({ table }: ReturnType<typeof fixture>) => { table.routes[0].addressPrefixes = ['2001:db8::/32'] },
      ({ table }: ReturnType<typeof fixture>) => { table.routes[0].addressPrefixes = [] },
    ]) {
      const state = fixture()
      mutate(state)
      expect(assessWanObservedRoutes(state.wan, [requirement], state.now)[0].outcome).toBe('not assessed')
    }
  })

  it('uses the exact evaluation clock and never substitutes today for historical evidence', () => {
    const { wan, table, now } = fixture()
    expect(assessWanObservedRoutes(wan, [requirement], now + 86_400_000)[0].outcome).toBe('satisfied')
    expect(assessWanObservedRoutes(wan, [requirement], now + 86_400_001)[0].outcome).toBe('not assessed')
    expect(assessWanObservedRoutes(wan, [requirement], now - 1)[0].outcome).toBe('not assessed')
    table.capturedAt = 'invalid'
    expect(assessWanObservedRoutes(wan, [requirement], now)[0].outcome).toBe('not assessed')
  })

  it('keeps exact route absence distinct from forwarding isolation through aggregates', () => {
    const { wan, table, now } = fixture()
    table.routes[0].addressPrefixes = ['10.0.0.0/8']
    const result = assessWanObservedRoutes(wan, [requirement], now)[0]
    expect(result.outcome).toBe('satisfied')
    expect(result.reason).toContain('packet delivery and firewall isolation are not certified')
    table.routes[0].addressPrefixes = ['10.99.0.123/16']
    expect(assessWanObservedRoutes(wan, [requirement], now)[0].outcome).toBe('violated')
  })

  it('rejects invalid requirement sets instead of dropping goals', () => {
    const { wan, now } = fixture()
    for (const requirements of [
      [requirement, requirement], [{ ...requirement, id: '' }],
      [{ ...requirement, prefix: '10.99.0.1/16' }], [{ ...requirement, prefix: '' }],
      [{ ...requirement, nextHop: 'not-an-implemented-condition' }],
      [{ ...requirement, tableResourceId: `${hubArm}-other/hubRouteTables/business` }],
      [{ ...requirement, tableResourceId: `${hubArm}/hubRouteTables/business/extra` }],
      Array.from({ length: 1001 }, (_, index) => ({ ...requirement, id: String(index) })),
    ]) expect(() => assessWanObservedRoutes(wan, requirements, now)).toThrow()
    expect(() => assessWanObservedRoutes(wan, [requirement], NaN)).toThrow('finite evaluation time')
  })

  it('grades all required and forbidden color prefixes independently in the untouched Azure isolation capture and current model', () => {
    const capture = JSON.parse(readFileSync(resolve('verification/2026-12-vwan/evidence/isolated-v2.json'), 'utf8'))
    const { topology, observations } = importAzNetCapture(capture)
    const wan = observations!.wan!
    const requirements = wan.flatMap(observation => observation.tables.filter(table => /\/(red|blue)$/i.test(table.resourceId))
      .flatMap(table => ['10.81.0.0/16', '10.82.0.0/16', '10.83.0.0/16', '10.84.0.0/16'].map((prefix, index) => ({
        id: `${table.resourceId.split('/').slice(-3).join('-')}-${index}`,
        hubResourceId: table.hubResourceId, tableResourceId: table.resourceId, prefix,
        expectation: (table.resourceId.endsWith('/red') === (index % 2 === 0) ? 'present' : 'absent') as 'present' | 'absent',
      }))))
    const assessed = assessWanObservedRoutes(wan, requirements, Date.parse(capture.capturedAt))
    expect(requirements).toHaveLength(16)
    expect(requirements.filter(item => item.expectation === 'absent')).toHaveLength(8)
    expect(assessed.every(item => item.outcome === 'satisfied')).toBe(true)
    const modeled = executePlatform({
      contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: requirements.map(item => ({
        id: item.id, kind: 'route', prefix: item.prefix, expectation: item.expectation,
        table: topology.azureImport!.hubs.find(hub => hub.resourceId.toLowerCase() === item.hubResourceId.toLowerCase())!.hubId,
        hubTableId: item.tableResourceId.split('/').at(-1)!,
      })),
    })
    expect(modeled.status).toBe('complete')
    expect(modeled.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
    const table = wan[0].tables.find(table => table.resourceId.endsWith('/red'))!
    table.routes.push({ ...table.routes[0], addressPrefixes: ['10.82.0.0/16'], nextHops: ['unmapped-hop'] })
    expect(assessWanObservedRoutes(wan, requirements, Date.parse(capture.capturedAt)).filter(item => item.outcome === 'violated')).toHaveLength(1)
  })
})
