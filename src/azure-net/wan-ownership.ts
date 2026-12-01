import { implicitWanId, resolvedWanId, resolvedWans } from '../wan-scopes'
import type { AzNetTopology } from './model'

export function occupiedAzIds(topology: AzNetTopology): Set<string> {
  const ids = new Set<string>()
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    if ('id' in value && typeof value.id === 'string') ids.add(value.id)
    for (const child of Object.values(value)) visit(child)
  }
  visit(topology)
  return ids
}

export function normalizeAzWans(topology: AzNetTopology) {
  if (topology.wans === undefined) {
    const occupied = occupiedAzIds(topology)
    let id = implicitWanId
    while (occupied.has(id)) id += '-wan'
    topology.wans = resolvedWans(undefined, topology.vwanHubs).map((wan) => ({
      ...wan, id, allowBranchToBranchTraffic: topology.allowBranchToBranchTraffic,
    }))
    for (const hub of topology.vwanHubs) hub.wanId = id
  }
  return topology.wans
}

export function azWanBranchTransit(topology: AzNetTopology, hubId: string) {
  const hub = topology.vwanHubs.find((entry) => entry.id === hubId)
  const wan = hub && topology.wans?.find((entry) => entry.id === resolvedWanId(hub))
  return wan?.allowBranchToBranchTraffic ?? topology.allowBranchToBranchTraffic ?? true
}
