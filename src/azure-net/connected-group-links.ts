import { connectedGroupEdgeId, connectedGroupRegionsEligible, connectedGroupRoutesBetween } from './connected-groups'
import type { AzNetTopology } from './model'

interface Box { x: number; y: number; width: number; height: number }

export function connectedGroupBoxes(topology: AzNetTopology): Record<string, Box> {
  return Object.fromEntries((topology.connectedGroups ?? []).map((group, index) => {
    const saved = topology.layout?.positions[topology.layout.mode]?.[group.id]
    return [group.id, { x: saved?.x ?? 190 + index * 280, y: saved?.y ?? 195, width: 250, height: 62 }]
  }))
}

export function placeConnectedGroupBoxes(topology: AzNetTopology, groups: Record<string, Box>, occupied: Box[], previewId?: string) {
  for (const [id, box] of Object.entries(groups)) {
    if (topology.layout?.positions[topology.layout.mode]?.[id] || previewId === id) continue
    for (let attempt = 0; attempt < 20 && occupied.some((other) =>
      box.x < other.x + other.width + 8 && box.x + box.width + 8 > other.x
      && box.y < other.y + other.height + 8 && box.y + box.height + 8 > other.y); attempt++) box.y += box.height + 20
    occupied.push(box)
  }
}

export function connectedGroupLinks(topology: AzNetTopology) {
  const pairs = new Map<string, { id: string; from: string; to: string; groupIds: string[] }>()
  const vnets = new Map(topology.vnets.map((vnet) => [vnet.id, vnet]))
  for (const group of topology.connectedGroups ?? []) {
    const members = group.memberVnetIds.flatMap((id) => vnets.has(id) ? [vnets.get(id)!] : [])
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const a = members[i], b = members[j]
      if (!connectedGroupRegionsEligible(group, a, b)) continue
      const id = connectedGroupEdgeId(a.id, b.id)
      const existing = pairs.get(id)
      if (existing) existing.groupIds.push(group.id)
      else pairs.set(id, { id, from: `vnet:${a.id}`, to: `vnet:${b.id}`, groupIds: [group.id] })
    }
  }
  return [...pairs.values()].flatMap((link) => {
    const from = link.from.slice(5), to = link.to.slice(5)
    const routes = [...connectedGroupRoutesBetween(topology, from, to), ...connectedGroupRoutesBetween(topology, to, from)]
    const eligible = new Set(routes.flatMap((route) => route.groups.map((group) => group.id)))
    const groupIds = link.groupIds.filter((id) => eligible.has(id))
    return groupIds.length ? [{ ...link, groupIds }] : []
  })
}
