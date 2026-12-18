import { implicitWanId, resolvedWans } from '../wan-scopes'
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
    topology.wans = resolvedWans(undefined, topology.vwanHubs).map(wan => ({
      ...wan, id, allowBranchToBranchTraffic: topology.allowBranchToBranchTraffic,
    }))
    for (const hub of topology.vwanHubs) hub.wanId = id
  }
  return topology.wans
}

export function moveAzWan(topology: AzNetTopology, wanId: string, x: number, y: number) {
  const legacy = topology.wans === undefined
  const wans = normalizeAzWans(topology)
  topology.layout ??= { mode: 'layered', positions: {} }
  const positions = topology.layout.positions[topology.layout.mode] ??= {}
  positions[legacy ? wans[0].id : wanId] = { x, y }
}

export function moveAzNode(topology: AzNetTopology,
  kind: 'private-dns-zone' | 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site', id: string, x: number, y: number) {
  if (kind === 'wan') moveAzWan(topology, id, x, y)
  else if (kind === 'connected-group' || kind === 'private-dns-zone') {
    const layout = topology.layout ??= { mode: 'layered', positions: {} }
    ;(layout.positions[layout.mode] ??= {})[id] = { x, y }
  } else {
    const nodes = { vnet: topology.vnets, 'vwan-hub': topology.vwanHubs, 'er-location': topology.erLocations, site: topology.sites }
    const node = nodes[kind].find(entry => entry.id === id)
    if (node) Object.assign(node, { x, y })
  }
}
