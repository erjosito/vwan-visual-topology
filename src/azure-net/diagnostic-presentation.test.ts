import { describe, expect, it } from 'vitest'
import { azPairFindingGroups } from './diagnostic-presentation'
import type { AzDiagnosticFinding } from './diagnostics'

const pair = { scope: 'pair' as const, sourceKey: 'data', destinationKey: 'munich' }
function finding(id: string, extra: Partial<AzDiagnosticFinding> = {}): AzDiagnosticFinding {
  return { id, severity: 'warning', category: 'gateway-configuration', title: id, summary: id, remediation: id, ...extra }
}

describe('selected pair diagnostic presentation', () => {
  it('uses explicit pair associations in either direction, including grouped occurrences', () => {
    const global = finding('unknown gateway', { severity: 'error' })
    const unrelated = finding('other pair', { sourceKey: 'other', destinationKey: 'munich' })
    const direct = finding('direct', { sourceKey: 'data', destinationKey: 'munich' })
    const grouped = finding('group', { occurrences: [
      unrelated, finding('reverse', { sourceKey: 'munich', destinationKey: 'data' }),
    ] })
    expect(azPairFindingGroups([global, direct, unrelated, grouped], pair))
      .toEqual({ selected: [direct, grouped], other: [global, unrelated] })
  })

  it('keeps unassociated global findings even when no selected-pair finding exists', () => {
    const findings = [finding('unknown'), finding('global error', { severity: 'error' })]
    expect(azPairFindingGroups(findings, pair)).toEqual({ selected: [], other: findings })
    expect(azPairFindingGroups([], pair)).toEqual({ selected: [], other: [] })
  })

  it('preserves order and original evidence without treating missing associations as selected', () => {
    const findings = [
      finding('first', { sourceKey: 'data', destinationKey: 'munich' }),
      finding('partial', { sourceKey: 'data' }),
      finding('second', { sourceKey: 'munich', destinationKey: 'data' }),
    ]
    const before = structuredClone(findings)
    const groups = azPairFindingGroups(findings, pair)
    expect(groups.selected.map((entry) => entry.id)).toEqual(['first', 'second'])
    expect(groups.other.map((entry) => entry.id)).toEqual(['partial'])
    expect(groups.selected[0]).toBe(findings[0])
    expect(findings).toEqual(before)
  })
})
