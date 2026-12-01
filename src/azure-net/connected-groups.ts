import type { AzConnectedGroup, AzNetTopology, AzVNet } from './model'
import { udrRegionKey } from './udr-regions'
import { cidr, contains } from '../validation'

export const MAX_CONNECTED_GROUPS = 32
export const MAX_CONNECTED_GROUP_MEMBERS = 64

export function connectedGroupsBetween(topology: AzNetTopology, fromId: string, toId: string): AzConnectedGroup[] {
  if (fromId === toId || !topology.connectedGroups?.length) return []
  const shared = topology.connectedGroups.filter((group) => group.memberVnetIds.includes(fromId) && group.memberVnetIds.includes(toId))
  if (!shared.length) return []
  const from = topology.vnets.find((vnet) => vnet.id === fromId)
  const to = topology.vnets.find((vnet) => vnet.id === toId)
  if (!from || !to) return []
  return shared.filter((group) => connectedGroupRegionsEligible(group, from, to))
}

export function connectedGroupRegionsEligible(group: AzConnectedGroup, from: AzVNet, to: AzVNet): boolean {
  if (group.scope === 'global') return true
  const region = udrRegionKey(from.region)
  return region !== undefined && region === udrRegionKey(to.region)
}

export function connectedGroupRegionUnknown(topology: AzNetTopology, fromId: string, toId: string): boolean {
  if (!topology.connectedGroups?.length || fromId === toId || connectedGroupsBetween(topology, fromId, toId).length) return false
  const from = topology.vnets.find((vnet) => vnet.id === fromId)
  const to = topology.vnets.find((vnet) => vnet.id === toId)
  return Boolean(from && to && (!udrRegionKey(from.region) || !udrRegionKey(to.region)) &&
    topology.connectedGroups?.some((group) => group.scope !== 'global' &&
      group.memberVnetIds.includes(fromId) && group.memberVnetIds.includes(toId)))
}

export function connectedGroupEdgeId(fromId: string, toId: string): string {
  return `connected-group-direct:${JSON.stringify([fromId, toId].sort())}`
}

export function connectedGroupRoutesBetween(topology: AzNetTopology, fromId: string, toId: string) {
  const shared = connectedGroupsBetween(topology, fromId, toId)
  if (!shared.length) return []
  const target = topology.vnets.find((vnet) => vnet.id === toId)
  if (!target || !shared.length) return []
  return target.prefixes.flatMap((prefix) => {
    const range = cidr(prefix)
    if (!range) return []
    const groups = shared.filter((group) => !topology.vnets.some((other) =>
      other.id !== target.id && group.memberVnetIds.includes(other.id) && connectedGroupRegionsEligible(group, target, other) &&
      other.prefixes.some((space) => {
        const remote = cidr(space)
        return remote && (contains(prefix, remote.network) || contains(space, range.network))
      })))
    return groups.length ? [{ prefix, groups }] : []
  })
}

export function connectedGroupPartialOverlap(topology: AzNetTopology, fromId: string, toId: string, address?: number): boolean {
  const shared = connectedGroupsBetween(topology, fromId, toId)
  const target = topology.vnets.find((vnet) => vnet.id === toId)
  return Boolean(target && shared.length && target.prefixes.some((prefix) => {
    const range = cidr(prefix)
    if (!range || address !== undefined && !contains(prefix, address)) return false
    return shared.some((group) => topology.vnets.some((other) => other.id !== target.id &&
      group.memberVnetIds.includes(other.id) && connectedGroupRegionsEligible(group, target, other) &&
      other.prefixes.some((space) => {
        const remote = cidr(space)
        return remote && remote.length !== range.length && (contains(prefix, remote.network) || contains(space, range.network))
      })))
  }))
}

export function connectedGroupErrors(topology: AzNetTopology): string[] {
  const groups = topology.connectedGroups ?? []
  if (!groups.length) return []
  const errors: string[] = []
  if (groups.length > MAX_CONNECTED_GROUPS) return [`At most ${MAX_CONNECTED_GROUPS} connected groups are supported by the simulator.`]
  let work = 0
  for (const group of groups) {
    if (group.memberVnetIds.length > MAX_CONNECTED_GROUP_MEMBERS) {
      errors.push(`Connected group "${group.name}" exceeds the simulator limit of ${MAX_CONNECTED_GROUP_MEMBERS} members.`)
      continue
    }
    if (new Set(group.memberVnetIds).size !== group.memberVnetIds.length) errors.push(`Connected group "${group.name}" has duplicate members.`)
    for (const id of group.memberVnetIds) {
      if (!topology.vnets.some((vnet) => vnet.id === id)) errors.push(`Connected group "${group.name}" references missing VNet "${id}".`)
    }
    const members = topology.vnets.filter((vnet) => group.memberVnetIds.includes(vnet.id))
    for (const member of members) work += member.subnets.length * members.filter((other) => other.id !== member.id).reduce((sum, other) => sum + other.prefixes.length, 0)
  }
  for (const vnet of topology.vnets) {
    if (groups.filter((group) => group.memberVnetIds.includes(vnet.id)).length > 2) errors.push(`VNet "${vnet.name}" can belong to at most two connected groups.`)
  }
  if (work > 16_384) errors.push('Connected-group derived routes exceed the simulator work budget of 16384.')
  return errors
}
