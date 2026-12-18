import { cidr, contains } from './ipv4'
import type { InterWanVpn, VirtualWan } from './model'

export function interWanExportIncludes(exports: string[], prefix: string): boolean {
  const route = cidr(prefix)
  return !!route && route.length > 0 && exports.some((value) => {
    const exported = cidr(value)
    return !!exported && exported.length > 0 && exported.length <= route.length && contains(value, route.network)
  })
}

export function interWanExportRoutes<T extends { prefix: string; p2sConfigurationId?: string; p2sPool?: string; p2sGatewayId?: string }>(
  exports: string[], routes: T[], sourceComplete: boolean,
): T[] {
  const summarized = new Set<string>()
  return routes.flatMap(route => {
    if (!interWanExportIncludes(exports, route.prefix)) return []
    const poolPrefix = route.p2sPool
    const pool = poolPrefix && cidr(poolPrefix)
    if (!sourceComplete || !poolPrefix || !pool || !route.p2sGatewayId || !route.p2sConfigurationId
      || !interWanExportIncludes(exports, poolPrefix)) return [route]
    const halves = new Set(routes.filter(other => other.p2sPool === poolPrefix && other.p2sGatewayId === route.p2sGatewayId
      && other.p2sConfigurationId === route.p2sConfigurationId
      && cidr(other.prefix)?.length === pool.length + 1 && contains(poolPrefix, cidr(other.prefix)!.network))
      .map(other => other.prefix))
    // Keep an explicitly exported pool summary only when both allocation halves survived source policy.
    if (halves.size !== 2) return [route]
    const key = JSON.stringify([route.p2sGatewayId, route.p2sConfigurationId, poolPrefix])
    if (summarized.has(key)) return []
    summarized.add(key)
    return [{ ...route, prefix: poolPrefix }]
  })
}

export function interWanVpnErrors(wans: VirtualWan[] | undefined, hubs: { id: string; wanId?: string }[], links: InterWanVpn[] = []): string[] {
  const errors: string[] = []
  if (links.length > 1) errors.push('At most one explicit inter-WAN VPN is supported.')
  for (const link of links) {
    const a = hubs.find((hub) => hub.id === link.aHubId), b = hubs.find((hub) => hub.id === link.bHubId)
    if (!wans || !a?.wanId || !b?.wanId || a.wanId === b.wanId
      || ![a.wanId, b.wanId].every((id) => wans.some((wan) => wan.id === id))) {
      errors.push('An inter-WAN VPN needs endpoints in two different explicit WAN scopes.')
    }
    if (typeof link.enabled !== 'boolean' || !['configured', 'unknown'].includes(link.status)) {
      errors.push('Inter-WAN VPN needs explicit enabled and configured/unknown status.')
    }
    for (const prefixes of [link.aToB, link.bToA]) {
      if (!Array.isArray(prefixes) || prefixes.length > 100 || prefixes.some((prefix) => {
        const parsed = typeof prefix === 'string' ? cidr(prefix) : undefined
        return !parsed || parsed.length === 0
      })) errors.push('Inter-WAN VPN exports require at most 100 IPv4 CIDRs per direction; default-route export is unsupported.')
    }
  }
  return errors
}
