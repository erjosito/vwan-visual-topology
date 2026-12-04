import { describe, expect, it } from 'vitest'
import { matrixConfig, matrixFixture, mixedMatrixFixture } from '../tests/fixtures/vwan-routing-matrix'
import { vwanRoutingMatrix } from './vwan-routing-matrix'

describe.each([['VWAN', matrixFixture], ['Full Hybrid', mixedMatrixFixture]] as const)('%s routing matrix', (_, fixture) => {
  it('resolves explicit local-only, label, overlapping and remote-seeded propagation without conflating table identities', () => {
    const topology = fixture(), before = JSON.stringify(topology)
    const matrix = vwanRoutingMatrix(topology, 'wan')
    const row = (id: string) => matrix.rows.find(row => row.id === id)!
    const cell = (id: string, hubId: string, tableId: string) => row(id).cells.find(cell => cell.tableKey === JSON.stringify(['wan', hubId, tableId]))!
    expect(cell('local', 'a', 'red').marker).toBe('explicit')
    expect(cell('local', 'b', 'red').marker).toBe('no')
    expect(cell('label', 'a', 'red').marker).toBe('label')
    expect(cell('label', 'b', 'red')).toMatchObject({ marker: 'label', labels: ['red'], originTableIds: ['red'] })
    expect(cell('label', 'b', 'blue').marker).toBe('no')
    expect(cell('both', 'a', 'red').marker).toBe('both')
    expect(cell('both', 'b', 'red').marker).toBe('label')
    expect(cell('seeded', 'b', 'shared')).toMatchObject({ marker: 'label', originTableIds: ['red'], labels: ['remote'] })
    expect(cell('unseeded', 'b', 'shared').marker).toBe('unknown')
    expect(row('unseeded').issues).toContain('export-unresolved')
    expect(row('wrong-association').association).toMatchObject({ id: 'blue', hubId: 'a' })
    expect(row('local').issues).toEqual([])
    expect(matrix.hubs.map(hub => hub.id)).toEqual(['a', 'b', 'secure'])
    expect(matrix.rows.some(row => row.id === 'outside-row')).toBe(false)
    expect(new Set(matrix.rows.map(row => row.key)).size).toBe(matrix.rows.length)
    expect(new Set(matrix.hubs.flatMap(hub => hub.tables.map(table => table.key))).size).toBe(matrix.hubs.flatMap(hub => hub.tables).length)
    expect(JSON.stringify(topology)).toBe(before)
  })

  it('keeps unknown, disabled, None and intent-managed settings distinct from model defaults and policy expectations', () => {
    const matrix = vwanRoutingMatrix(fixture(), 'wan')
    const row = (id: string) => matrix.rows.find(row => row.id === id)!
    expect(row('unknown').cells.every(cell => cell.marker === 'unknown')).toBe(true)
    expect(row('isolated').cells.every(cell => cell.marker === 'no')).toBe(true)
    expect(row('isolated').issues).toEqual([])
    expect(row('intent')).toMatchObject({ managed: true, config: { propagatedTableIds: ['noneRouteTable'] },
      policy: { propagatedTableIds: ['noneRouteTable'] }, issues: [] })
    expect(row('intent').cells.every(cell => cell.marker === 'no')).toBe(true)
    expect(matrix.hubs.flatMap(hub => hub.tables).some(table => table.id === 'noneRouteTable')).toBe(false)
    expect(row('vpn-disabled')).toMatchObject({ enabled: false, association: { id: 'defaultRouteTable' } })
    expect(row('vpn-disabled').cells.some(cell => cell.marker === 'explicit')).toBe(true)
    expect(row('legacy')).toMatchObject({ legacy: true, association: { id: 'defaultRouteTable' } })
    expect(row('legacy').cells.find(cell => cell.tableKey === JSON.stringify(['wan', 'b', 'defaultRouteTable']))?.marker).toBe('default')
  })
})

it('preserves partial capture, unresolved local references, case-sensitive/unmatched labels and the original source IDs', () => {
  const topology = matrixFixture()
  topology.hubs[1].routeTablesStatus = 'unknown'
  topology.spokes[0].hubRouting = matrixConfig(['missing'], ['RED'], 'other-hub-only')
  topology.spokes[1].hubRouting = matrixConfig(['noneRouteTable', 'red'], ['red'])
  topology.azureImport = { capturedAt: '2026-12-04', collectorVersion: '1', wanId: 'wan', warnings: [],
    hubs: [{ hubId: 'a', resourceId: '/hubs/a', addressPrefix: '', limitations: ['Original limitation'], routingScopeComplete: false }],
    spokes: [{ spokeId: 'local', resourceId: '/hubs/a/connections/local', virtualNetworkId: '/vnets/local' }] }
  const matrix = vwanRoutingMatrix(topology, 'wan')
  expect(matrix.rows[0]).toMatchObject({ association: undefined, sourceIds: ['/hubs/a/connections/local', '/vnets/local'],
    issues: expect.arrayContaining(['association-missing', 'target-missing', 'label-unmatched']),
    limitations: ['Original limitation', 'capture-scope-incomplete'] })
  expect(matrix.rows[0].cells.every(cell => cell.marker === 'unknown')).toBe(true)
  expect(matrix.rows[1].issues).toContain('none-mixed')
  expect(matrix.rows[1].cells.every(cell => cell.marker === 'no')).toBe(true)
  expect(matrix.hubs.find(hub => hub.id === 'b')?.inventoryUnknown).toBe(true)
})

it('uses native hosting-VNet routing for SpokeNVA, retains P2S identities and distinguishes managed policy from saved mismatch', () => {
  const topology = matrixFixture()
  topology.connections.push({ ...topology.connections[0], id: 'nva', enabled: true, transport: 'SpokeNVA', spokeId: 'local',
    hubRouting: matrixConfig(['blue'], []) })
  topology.p2sGateways = [{ id: 'p2s', name: 'User VPN', hubId: 'a', enabled: false, status: 'unknown',
    configurations: [{ id: 'p2s-config', name: 'Profile', pools: ['192.168.0.0/24'], hubRouting: matrixConfig(['red'], []) }] }]
  topology.spokes.find(spoke => spoke.id === 'intent')!.hubRouting = matrixConfig(['defaultRouteTable'], ['default'], 'defaultRouteTable')
  const matrix = vwanRoutingMatrix(topology, 'wan')
  expect(matrix.rows.find(row => row.id === 'nva')).toMatchObject({ config: topology.spokes[0].hubRouting, legacy: false, routingOwnerId: 'local' })
  expect(matrix.rows.find(row => row.id === 'p2s-config')).toMatchObject({ enabled: false, kind: 'User VPN', config: { status: 'unknown' } })
  expect(matrix.rows.find(row => row.id === 'intent')).toMatchObject({
    config: { propagatedTableIds: ['defaultRouteTable'] }, policy: { propagatedTableIds: ['noneRouteTable'] },
  })
})
