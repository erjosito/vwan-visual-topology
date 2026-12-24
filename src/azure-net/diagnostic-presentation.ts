import type { AzConnectivityScope, AzDiagnosticFinding } from './diagnostics'

export function azPairFindingGroups(findings: AzDiagnosticFinding[], pair: Extract<AzConnectivityScope, { scope: 'pair' }>) {
  const selected: AzDiagnosticFinding[] = []
  const other: AzDiagnosticFinding[] = []
  for (const finding of findings) {
    const associated = (finding.occurrences ?? [finding]).some((entry) =>
      (entry.sourceKey === pair.sourceKey && entry.destinationKey === pair.destinationKey)
      || (entry.sourceKey === pair.destinationKey && entry.destinationKey === pair.sourceKey))
    if (associated) selected.push(finding)
    else other.push(finding)
  }
  return { selected, other }
}
