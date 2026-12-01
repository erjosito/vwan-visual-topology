import type { Hub, Topology, VirtualWan } from './model'

export const implicitWanId = 'default-wan'
export const resolvedWanId = (hub: { wanId?: string }): string => hub.wanId ?? implicitWanId

export function resolvedWans(wans: VirtualWan[] | undefined, hubs: { id: string; wanId?: string }[]): VirtualWan[] {
  return wans ?? (hubs.length ? [{ id: implicitWanId, name: 'Virtual WAN' }] : [])
}

export function nativeWans(topology: Pick<Topology, 'wans' | 'hubs' | 'spokes' | 'sites' | 'connections' | 'siteLinks' | 'erLocations' | 'erLinks' | 'routeMaps' | 'p2sGateways' | 'p2sClients' | 'allowBranchToBranchTraffic'>): VirtualWan[] {
  if (topology.wans) return topology.wans
  const occupied = new Set([...topology.hubs, ...topology.spokes, ...topology.sites, ...topology.connections, ...topology.siteLinks,
    ...(topology.erLocations ?? []), ...(topology.erLinks ?? []), ...(topology.routeMaps ?? []),
    ...(topology.p2sGateways ?? []), ...(topology.p2sClients ?? []),
    ...topology.connections.flatMap(connection => [...connection.inbound, ...connection.outbound]),
    ...(topology.routeMaps ?? []).flatMap(map => map.rules),
    ...topology.sites.flatMap(site => site.vpnStaticRoutes ?? []),
    ...(topology.p2sGateways ?? []).flatMap(gateway => gateway.configurations)].map(owner => owner.id))
  let id = implicitWanId
  while (occupied.has(id)) id += '-wan'
  return topology.hubs.length ? [{
    id, name: 'Virtual WAN',
    ...(topology.allowBranchToBranchTraffic === undefined ? {} : { allowBranchToBranchTraffic: topology.allowBranchToBranchTraffic }),
  }] : []
}

export function nativeWanId(topology: Topology, hub: { wanId?: string }): string {
  return hub.wanId ?? nativeWans(topology)[0]?.id ?? implicitWanId
}

export function sameWan(a: Pick<Hub, 'wanId'>, b: Pick<Hub, 'wanId'>): boolean {
  return resolvedWanId(a) === resolvedWanId(b)
}

export function wanBranchTransit(topology: Topology, hubId: string): boolean {
  const hub = topology.hubs.find((entry) => entry.id === hubId)
  return (topology.wans?.find((wan) => wan.id === hub?.wanId)?.allowBranchToBranchTraffic
    ?? topology.allowBranchToBranchTraffic) !== false
}
