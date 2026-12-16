import type { HttpBackendConfiguration, HttpProxyConfiguration } from './application'

export const httpPathLimits = { maxRules: 32, maxBackends: 32, maxPatterns: 16, maxPathLength: 2048 } as const
const literalPath = /^\/[a-zA-Z0-9._~!$&'()+,;=:@/-]*$/
const dotSegment = /(?:^|\/)\.{1,2}(?:\/|$)/
export const supportedHttpMatchPath = (path: string) => path.length <= httpPathLimits.maxPathLength
  && literalPath.test(path) && !dotSegment.test(path) && !path.includes('//')
export const supportedHttpPathPattern = (pattern: string) =>
  supportedHttpMatchPath(pattern.endsWith('*') ? pattern.slice(0, -1) : pattern)

export function selectHttpBackend(config: HttpProxyConfiguration, requestPath: string): {
  backend: HttpBackendConfiguration; ruleId: string | null; pattern: string | null; matchPath: string; assessed: boolean
} {
  const matchPath = requestPath.split(/[?#]/, 1)[0]
  if (!config.pathMap) return { backend: config, ruleId: null, pattern: null, matchPath, assessed: true }
  if (!supportedHttpMatchPath(matchPath)) return { backend: config, ruleId: null, pattern: null, matchPath, assessed: false }
  const path = matchPath.toLowerCase()
  for (const rule of config.pathMap.rules) {
    const pattern = rule.paths.find((pattern) => pattern.endsWith('*')
      ? path.startsWith(pattern.slice(0, -1).toLowerCase()) : path === pattern.toLowerCase())
    if (pattern !== undefined) {
      const backend = rule.poolId === config.poolId ? config : config.pathMap.backends.find((backend) => backend.poolId === rule.poolId)
      return { backend: backend ?? config, ruleId: rule.id, pattern, matchPath, assessed: !!backend }
    }
  }
  return { backend: config, ruleId: null, pattern: null, matchPath, assessed: true }
}
