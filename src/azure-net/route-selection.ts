import { cidr } from '../ipv4'
import { chooseVwanHubRoutes } from '../hub-route-selection'
import type { Transport } from '../model'
import type { Candidate } from '../routing'
import type { AzArsPreference, AzErLink } from './model'

export interface AzBgpRibEntry {
  p2sPool?: string
  p2sGatewayId?: string
  p2sConfigurationId?: string
  interWanVpnId?: string
  erOrigin?: { kind: 'standalone-vnet' | 'vwan-vnet' | 'transit'; hubId?: string }
  vpnTunnelId?: string
  vpnGatewayInstanceId?: string
  natOriginalPrefix?: string
  natRuleId?: string
  id: string
  prefix: string
  asPath: number[]
  communities?: string[]
  vnetCommunityOrigin?: { vnetId: string; virtualNetworkCommunity?: string; regionalCommunity?: string }
  sourceVnetId?: string
  nextHopName: string
  nextHopIp?: string
  nextHopKind: 'er-location' | 'site' | 'vnet-gateway' | 'appliance' | 'vwan-hub' | 'local' | 'hub-firewall' | 'p2s-gateway'
  nextHopId: string
  originProtocol: 'ExpressRoute' | 'VPN' | 'BGP-NVA' | 'VNet' | 'InterHub' | 'Static' | 'P2S'
  preferred: boolean
  tieSelection?: 'ecmp-eligible' | 'unresolved'
  weight?: number
  explanation: string
  advertisedSummaryFrom?: string
  forwardingRoutes?: AzBgpRibEntry[]
  routeMapTrace?: string[]
  connectionId?: string
  originHubTableId?: string
  originHubRouteId?: string
  protectedVnet?: boolean
  hubPath?: string[]
  vpnStatic?: boolean
  hubTransport?: Transport | 'VNet' | 'P2S'
  erVwanVnetOrigin?: boolean
  secureOrigin?: boolean
  localPreference?: number
  staticRouteName?: string
}

export const ER_ECMP_LIMIT = 'Modeled ECMP eligibility for standalone ER gateway egress across circuits. Azure selects one path per flow; installed next hops and flow hashing are not assessed. Trace is a deterministic representative, not packet distribution.'
export const BGP_TIE_LIMIT = 'Equal-ranked model candidates; final best path and multipath eligibility are unresolved. Router-specific tie-breakers are not modeled.'
export const BGP_REPRESENTATIVE_LIMIT = 'Representative modeled path only; the real selected path and return-path symmetry are not assessed.'

export function chooseBgpWinners(
  entries: AzBgpRibEntry[],
  preference: AzArsPreference | 'VPN',
  siteSelection = false,
  standaloneErLinks?: readonly Pick<AzErLink, 'id' | 'locationId'>[],
): AzBgpRibEntry[] {
  const byPrefix = new Map<string, AzBgpRibEntry[]>()
  for (const entry of entries) {
    const list = byPrefix.get(entry.prefix) ?? []
    list.push(entry)
    byPrefix.set(entry.prefix, list)
  }

  const normalizedPref: AzArsPreference = preference === 'VPN' ? 'VpnGateway' : preference

  const protocolRank = (entry: AzBgpRibEntry): number => {
    if (entry.originProtocol === 'VNet') return 0
    if (normalizedPref === 'ASPath') {
      return 1
    }
    if (normalizedPref === 'VpnGateway') {
      if (entry.originProtocol === 'VPN' || entry.originProtocol === 'BGP-NVA') return 1
      if (entry.originProtocol === 'ExpressRoute') return 2
      return 3
    }
    // Default ExpressRoute preference
    if (entry.originProtocol === 'ExpressRoute') return 1
    if (entry.originProtocol === 'VPN' || entry.originProtocol === 'BGP-NVA') return 2
    return 3
  }

  const output: AzBgpRibEntry[] = []
  for (const [, candidates] of byPrefix) {
    const rank = (route: AzBgpRibEntry) => siteSelection && route.nextHopKind === 'local' ? -2
      : siteSelection && route.originProtocol === 'Static' && route.vpnTunnelId ? -1 : protocolRank(route)
    const minProto = Math.min(...candidates.map(rank))
    const protoFiltered = candidates.filter((c) => rank(c) === minProto)
    const maxLocalPreference = Math.max(...protoFiltered.map((route) => siteSelection ? route.localPreference ?? 100 : 100))
    const preferenceFiltered = protoFiltered.filter((route) => !siteSelection || (route.localPreference ?? 100) === maxLocalPreference)
    const maxWeight = Math.max(...preferenceFiltered.map((c) => c.weight ?? 0))
    const weightFiltered = preferenceFiltered.filter((c) => (c.weight ?? 0) === maxWeight)
    const minAsLen = Math.min(...weightFiltered.map((c) => c.asPath.length))
    const winners = new Set(
      weightFiltered.filter((c) => c.asPath.length === minAsLen).map((c) => c.id),
    )
    const equalRoutes = candidates.filter((route) => winners.has(route.id))
    const circuits = equalRoutes.map((route) => standaloneErLinks?.find((link) => link.id === route.connectionId)?.locationId)
    const ecmpEligible = !siteSelection && Boolean(standaloneErLinks) &&
      equalRoutes.every((route) => route.originProtocol === 'ExpressRoute') &&
      circuits.every(Boolean) && new Set(circuits).size === equalRoutes.length

    for (const c of candidates) {
      const isWinner = winners.has(c.id)
      let explanation = 'Selected as best BGP route'
      if (!isWinner) {
        if (rank(c) > minProto) {
          explanation = `Not preferred under routing preference (${normalizedPref})`
        } else if (siteSelection && (c.localPreference ?? 100) < maxLocalPreference) {
          explanation = `Lower site local preference (${c.localPreference ?? 100} < ${maxLocalPreference})`
        } else if ((c.weight ?? 0) < maxWeight) {
          explanation = `Lower ExpressRoute link weight (${c.weight ?? 0} < ${maxWeight})`
        } else {
          explanation = `Longer AS path (${c.asPath.length} > ${minAsLen} hops)`
        }
      } else if (candidates.length > 1) {
        explanation =
          normalizedPref === 'ASPath'
            ? `Won via shortest AS path (${minAsLen} hops)`
            : `Won via ${normalizedPref} routing preference (AS path len ${minAsLen})`
      }
      const tieSelection = isWinner && winners.size > 1 ? ecmpEligible ? 'ecmp-eligible' : 'unresolved' : undefined
      if (tieSelection) explanation = tieSelection === 'ecmp-eligible' ? ER_ECMP_LIMIT : BGP_TIE_LIMIT
      if (c.advertisedSummaryFrom) explanation += ` · Advertised gateway summary from ${c.advertisedSummaryFrom}; not a local forwarding route`
      if (c.routeMapTrace?.length) explanation += ` · ${c.routeMapTrace.join('; ')}`
      output.push({ ...c, preferred: isWinner, tieSelection, explanation })
    }
  }
  const ranges = new Map(output.map(route => [route.prefix, cidr(route.prefix)]))
  return output.sort((a, b) => {
    const ca = ranges.get(a.prefix)
    const cb = ranges.get(b.prefix)
    if (ca && cb && ca.network !== cb.network) return ca.network - cb.network
    if (ca && cb && ca.length !== cb.length) return ca.length - cb.length
    return Number(b.preferred) - Number(a.preferred)
  })
}

export function chooseHubWinners(hub: { id: string; preference: 'ExpressRoute' | 'VPN' | 'ASPath' }, entries: AzBgpRibEntry[]): AzBgpRibEntry[] {
  return [...new Set(entries.map((route) => route.prefix))].flatMap((prefix) => {
    const routes = entries.filter((route) => route.prefix === prefix)
    const candidates = routes.map((route): Candidate => ({
      key: route.id, prefix, asPath: route.asPath, weight: route.weight,
      kind: route.nextHopKind === 'hub-firewall' || (route.staticRouteName && !route.originHubTableId) ? 'hub-static' : route.originProtocol === 'VNet' || route.originProtocol === 'P2S' ? 'system' : route.vpnStatic ? 'vpn-static' : 'bgp',
      transport: route.nextHopKind === 'hub-firewall' ? 'Firewall' : route.hubTransport ?? (route.originProtocol === 'VNet' ? 'VNet' : route.originProtocol === 'BGP-NVA' ? 'SpokeNVA' : route.originProtocol === 'VPN' ? 'VPN' : 'ExpressRoute'),
      connectionId: route.connectionId ?? '', siteId: '', originHubId: route.originHubTableId ? route.nextHopId : hub.id,
      remote: Boolean(route.originHubTableId), secureOrigin: route.secureOrigin,
    }))
    const decision = chooseVwanHubRoutes(hub, prefix, candidates)
    const selected = new Set(decision.selected.map((route) => route.key))
    return routes.map((route) => ({
      ...route, preferred: selected.has(route.id),
      tieSelection: selected.has(route.id) && selected.size > 1 ? 'unresolved' as const : undefined,
      explanation: `${selected.has(route.id) ? 'Selected' : 'Not selected'}: ${decision.explanation.join(' ')}${route.routeMapTrace?.length ? ` · ${route.routeMapTrace.join('; ')}` : ''}${route.p2sPool ? ` · Configured P2S pool ${route.p2sPool}; derived allocation assumes one HA pair when scaleUnit is unspecified, not observed physical instance or session evidence.` : ''}`,
    }))
  })
}
