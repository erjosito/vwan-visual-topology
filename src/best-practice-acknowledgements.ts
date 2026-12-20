export interface BestPracticeAcknowledgement {
  token: string
  kind: 'acknowledged' | 'exception'
  rationale?: string
  ruleId?: string
  resource?: string
}

export function parseBestPracticeAcknowledgements(value: unknown): BestPracticeAcknowledgement[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 4096) throw new Error('Invalid best-practice acknowledgements.')
  const tokens = new Set<string>()
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid best-practice acknowledgement.')
    const { token, kind, rationale, ruleId, resource } = entry as Record<string, unknown>
    if (typeof token !== 'string' || !/^best-practice:v1:aznet:[0-9a-f]{32}$/.test(token)
      || tokens.has(token) || (kind !== 'acknowledged' && kind !== 'exception')
      || rationale !== undefined && (typeof rationale !== 'string' || rationale.length > 1000 || rationale.includes('\0'))
      || ruleId !== undefined && (typeof ruleId !== 'string' || ruleId.length > 80 || !/^[a-z0-9-]+$/.test(ruleId))
      || resource !== undefined && (typeof resource !== 'string' || resource.length > 1000 || resource.includes('\0'))) {
      throw new Error('Invalid best-practice acknowledgement.')
    }
    tokens.add(token)
    return { token, kind, ...(rationale !== undefined ? { rationale: rationale as string } : {}),
      ...(ruleId !== undefined ? { ruleId: ruleId as string } : {}),
      ...(resource !== undefined ? { resource: resource as string } : {}) }
  })
}

export function setBestPracticeAcknowledgement(topology: { bestPracticeAcknowledgements?: BestPracticeAcknowledgement[] },
  token: string, entry?: Omit<BestPracticeAcknowledgement, 'token'>) {
  const entries = (parseBestPracticeAcknowledgements(topology.bestPracticeAcknowledgements) ?? []).filter(item => item.token !== token)
  if (entry) entries.push({ token, ...entry })
  topology.bestPracticeAcknowledgements = parseBestPracticeAcknowledgements(entries)
  if (!entries.length) delete topology.bestPracticeAcknowledgements
}
