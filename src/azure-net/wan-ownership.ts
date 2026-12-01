import { resolvedWanId } from '../wan-scopes'
import type { AzNetTopology } from './model'

export function azWanBranchTransit(topology: AzNetTopology, hubId: string) {
  const hub = topology.vwanHubs.find((entry) => entry.id === hubId)
  const wan = hub && topology.wans?.find((entry) => entry.id === resolvedWanId(hub))
  return wan?.allowBranchToBranchTraffic ?? topology.allowBranchToBranchTraffic ?? true
}
