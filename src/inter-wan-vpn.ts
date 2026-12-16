import { cidr, contains } from './ipv4'
import type { InterWanVpn, VirtualWan } from './model'

export function interWanExportIncludes(exports: string[], prefix: string): boolean {
  const route = cidr(prefix)
  return !!route && route.length > 0 && exports.some((value) => {
    const exported = cidr(value)
    return !!exported && exported.length > 0 && exported.length <= route.length && contains(value, route.network)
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
