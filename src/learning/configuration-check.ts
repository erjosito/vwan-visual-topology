import { normalizeAzureRegionName } from '../er-locations-catalog'

/** Declarative native fields only; array entries retain their original identities. */
export function matchesConfiguration(actual: unknown, expected: unknown): boolean {
  return configurationMismatch(actual, expected) === undefined
}

export type ConfigurationMismatch = { path: string[]; reason: 'different' | 'expected-empty' }

export function configurationMismatch(actual: unknown, expected: unknown, path: string[] = []): ConfigurationMismatch | undefined {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return { path, reason: 'different' }
    if (!expected.length) return actual.length ? { path, reason: 'expected-empty' } : undefined
    const used = new Set<number>()
    for (const entry of expected) {
      const index = actual.findIndex((candidate, index) => !used.has(index) && matchesConfiguration(candidate, entry))
      if (index < 0) return { path, reason: 'different' }
      used.add(index)
    }
    return undefined
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return { path, reason: 'different' }
    for (const [key, value] of Object.entries(expected)) {
      const field = [...path, key]
      if (key === 'simulatedVmFailure' && value === false && !Object.hasOwn(actual, key)) continue
      if (!Object.hasOwn(actual, key)) return { path: field, reason: 'different' }
      const candidate = (actual as Record<string, unknown>)[key]
      if (key === 'region' && typeof candidate === 'string' && typeof value === 'string') {
        if (normalizeAzureRegionName(candidate) !== normalizeAzureRegionName(value)) return { path: field, reason: 'different' }
      } else {
        const mismatch = configurationMismatch(candidate, value, field)
        if (mismatch) return mismatch
      }
    }
    return undefined
  }
  return actual === expected ? undefined : { path, reason: 'different' }
}
