import { implicitWanId, resolvedWanId, resolvedWans } from '../wan-scopes'
import type { AzNetTopology } from './model'
import { t } from '../i18n'
import { interWanVpnErrors } from '../inter-wan-vpn'
import type { AzSelectedEntity } from './AzureNetDiagram'
export { azWanBranchTransit } from './wan-ownership'

export type AzWanAction =
  | { kind: 'add-wan' }
  | { kind: 'delete-wan'; wanId: string }
  | { kind: 'add-hub'; x?: number; y?: number; wanId?: string }
  | { kind: 'attach-vnet'; vnetId: string; hubId: string }
  | { kind: 'move-node'; nodeKind: 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site'; nodeId: string; x: number; y: number }

export function applyAzWanAction(action: AzWanAction, topology: AzNetTopology,
  commit: (mutate: (draft: AzNetTopology) => void) => boolean,
  onCreated: (entity: AzSelectedEntity) => void,
  onChoose: (position: { x?: number; y?: number }) => void) {
  if (action.kind === 'delete-wan') {
    commit((draft) => deleteAzWan(draft, action.wanId))
    return
  }
  if (action.kind === 'move-node') {
    commit((draft) => {
      if (action.nodeKind === 'wan') {
        moveAzWan(draft, action.nodeId, action.x, action.y)
      } else {
        const nodes = { vnet: draft.vnets, 'vwan-hub': draft.vwanHubs, 'er-location': draft.erLocations, site: draft.sites }
        const node = nodes[action.nodeKind].find((entry) => entry.id === action.nodeId)
        if (node) Object.assign(node, { x: action.x, y: action.y })
      }
    })
    return
  }
  if (action.kind === 'attach-vnet') {
    commit((draft) => {
      const vnet = draft.vnets.find((entry) => entry.id === action.vnetId)
      if (vnet && !vnet.vwanHubAttachment && draft.vwanHubs.some((hub) => hub.id === action.hubId)) {
        vnet.vwanHubAttachment = { hubId: action.hubId, enabled: true, propagateDefaultRoute: true }
      }
    })
    return
  }
  if (action.kind === 'add-hub' && !action.wanId && resolvedWans(topology.wans, topology.vwanHubs).length > 1) {
    onChoose({ x: action.x, y: action.y })
    return
  }
  let id = ''
  const created = commit((draft) => {
    id = action.kind === 'add-wan' ? createAzWan(draft).id : createAzHub(draft, action.x, action.y, action.wanId)
  })
  if (created) onCreated(action.kind === 'add-wan' ? { kind: 'wan', wanId: id } : { kind: 'vwan-hub', hubId: id })
}

function occupiedAzIds(topology: AzNetTopology): Set<string> {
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

export function moveAzWan(topology: AzNetTopology, wanId: string, x: number, y: number) {
  const legacy = topology.wans === undefined
  const wans = normalizeAzWans(topology)
  topology.layout ??= { mode: 'layered', positions: {} }
  const positions = topology.layout.positions[topology.layout.mode] ??= {}
  positions[legacy ? wans[0].id : wanId] = { x, y }
}

export function createAzWan(topology: AzNetTopology) {
  const wans = normalizeAzWans(topology)
  if (wans.length >= 2) throw new Error('A maximum of two Virtual WANs is supported.')
  const ids = occupiedAzIds(topology)
  let index = 1
  while (ids.has(`wan-${index}`)) index++
  const wan = { id: `wan-${index}`, name: `Virtual WAN ${index}` }
  wans.push(wan)
  return wan
}

export function assignAzHubWan(topology: AzNetTopology, hubId: string, wanId: string) {
  const legacy = topology.wans === undefined
  const wans = normalizeAzWans(topology)
  if (legacy && wanId === implicitWanId) wanId = wans[0]?.id ?? wanId
  if (!wans.some((wan) => wan.id === wanId)) throw new Error('Select a Virtual WAN.')
  const hub = topology.vwanHubs.find((entry) => entry.id === hubId)
  if (!hub) throw new Error('Virtual WAN hub not found.')
  const errors = interWanVpnErrors(topology.wans, topology.vwanHubs.map((entry) => entry.id === hubId ? { ...entry, wanId } : entry), topology.interWanVpns)
  if (errors.length) throw new Error(errors.join(' '))
  hub.wanId = wanId
}

export function deleteAzWan(topology: AzNetTopology, wanId: string) {
  if (topology.vwanHubs.some((hub) => resolvedWanId(hub) === wanId)) {
    throw new Error(t('Move all hubs to another Virtual WAN before deleting this WAN.'))
  }
  topology.wans = normalizeAzWans(topology).filter((wan) => wan.id !== wanId)
  for (const positions of Object.values(topology.layout?.positions ?? {})) delete positions?.[wanId]
}

export function azWanPeers(topology: AzNetTopology, hubId: string, wanId: string) {
  return topology.vwanHubs.filter((hub) => hub.id !== hubId && resolvedWanId(hub) === wanId).map((hub) => hub.name)
}

export function createAzHub(topology: AzNetTopology, x?: number, y?: number, ownerId?: string) {
  const legacy = topology.wans === undefined
  const wans = normalizeAzWans(topology)
  if (!wans.length) createAzWan(topology)
  const wanId = legacy && ownerId === implicitWanId ? wans[0].id : ownerId ?? (wans.length === 1 ? wans[0].id : undefined)
  if (!wans.some((wan) => wan.id === wanId)) throw new Error('Select a Virtual WAN.')
  const ids = occupiedAzIds(topology)
  let index = topology.vwanHubs.length + 1
  while (ids.has(`vhub-custom-${index}`)) index++
  const id = `vhub-custom-${index}`
  topology.vwanHubs.push({
    id, wanId, name: `vWAN-Hub-${index}`, region: 'West Europe', prefix: `10.${190 + index}.0.0/23`,
    preference: 'ExpressRoute', routingIntent: { private: false, internet: false },
    allowNonVirtualWanTraffic: false, erVnetRouteTagging: 'unknown',
    ...(x === undefined || y === undefined ? {} : { x, y }),
  })
  return id
}
