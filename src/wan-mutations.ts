import type { Topology } from './model'
import { nativeWans, nativeWanId } from './wan-scopes'

export function materializeWans(topology: Topology): void {
  if (topology.wans) return
  topology.wans = nativeWans(topology)
  for (const hub of topology.hubs) hub.wanId = topology.wans[0].id
}

export function moveHubToWan(topology: Topology, hubId: string, wanId: string): void {
  const hub = topology.hubs.find(hub => hub.id === hubId)
  if (!hub || !nativeWans(topology).some(wan => wan.id === wanId)) throw new Error('Hub and VWAN must exist.')
  const owner = (id: string) => {
    const other = topology.hubs.find(hub => hub.id === id)
    return other && nativeWanId(topology, other)
  }
  if (topology.interWanVpns?.some(vpn => vpn.aHubId === hubId && owner(vpn.bHubId) === wanId
    || vpn.bHubId === hubId && owner(vpn.aHubId) === wanId)) {
    throw new Error('Move would place inter-WAN VPN endpoints in the same VWAN. Remove that VPN declaration first.')
  }
  materializeWans(topology)
  hub.wanId = wanId
}
