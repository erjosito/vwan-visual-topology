import { armKey, azureObjectId } from '../azure-identity'
import { normalizeObservedPrefix } from '../azure-observation'
import type { HubRoutingConfiguration } from '../model'
import type { AzNetTopology } from './model'

const fail = (): never => { throw new Error('Invalid WAN branch configuration or independent external advertisement supplement.') }
function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail()
  return value as Record<string, unknown>
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return fail()
  return value
}
function list(value: unknown, max = 128): unknown[] {
  if (!Array.isArray(value) || value.length > max) return fail()
  return value
}
function fields(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) return fail()
}
function asn(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 4294967294) return fail()
  return value
}
function arm(value: unknown, type: string): string {
  const id = text(value)
  if (!new RegExp(`^/subscriptions/[a-f0-9-]{36}/resourceGroups/[^/?#\\r\\n]+/providers/Microsoft\\.Network/${type}/[^/?#\\r\\n]+$`, 'i').test(id)) return fail()
  return id
}

/** Configuration and external-device inventory only. Never consumes observed route rows. */
export function importWanBranches(topology: AzNetTopology, input: unknown) {
  const root = obj(input)
  if (root.kind === 'azure-vwan-federation') {
    const captures = list(root.captures, 2)
    if (captures.some(capture => obj(capture).externalAdvertisements !== undefined)) {
      throw new Error('Independent branch supplements currently support a single WAN capture, not federation.')
    }
    for (const capture of captures) importWanBranches(topology, capture)
    return
  }
  const supplement = root.externalAdvertisements === undefined ? undefined : obj(root.externalAdvertisements)
  const inventory = new Map<string, { asn: number; prefixes: string[]; prepend: number[] }>()
  if (supplement) {
    fields(supplement, ['version', 'complete', 'provenance', 'connections'])
    const provenance = obj(supplement.provenance)
    fields(provenance, ['kind', 'source', 'capturedAt', 'independentOfAzureSelectedRoutes'])
    if (supplement.version !== 1 || typeof supplement.complete !== 'boolean'
      || !['external-device-config', 'external-device-runtime'].includes(text(provenance.kind))
      || provenance.independentOfAzureSelectedRoutes !== true
      || !Number.isFinite(Date.parse(text(provenance.capturedAt)))) return fail()
    text(provenance.source)
    let prefixCount = 0
    for (const value of list(supplement.connections)) {
      const source = obj(value), id = armKey(text(source.connectionId))
      fields(source, ['connectionId', 'asn', 'prefixes', 'prepend'])
      if (inventory.has(id)) return fail()
      const prefixes = list(source.prefixes, 1000).map(value => {
        const prefix = text(value)
        if (normalizeObservedPrefix(prefix) !== prefix) return fail()
        return prefix
      })
      prefixCount += prefixes.length
      if (prefixCount > 1000) return fail()
      if (new Set(prefixes).size !== prefixes.length) return fail()
      inventory.set(id, { asn: asn(source.asn), prefixes, prepend: list(source.prepend, 32).map(asn) })
    }
    topology.azureImport!.externalAdvertisementProvenance = {
      kind: provenance.kind as 'external-device-config' | 'external-device-runtime',
      source: text(provenance.source), capturedAt: text(provenance.capturedAt),
      independentOfAzureSelectedRoutes: true, complete: supplement.complete,
    }
  }
  const consumed = new Set<string>()
  const seen = new Set<string>()
  for (const value of list(root.hubs, 20)) {
    const source = obj(value), resourceId = text(source.id)
    const info = topology.azureImport!.hubs.find(hub => armKey(hub.resourceId) === armKey(resourceId))!
    const hub = topology.vwanHubs.find(hub => hub.id === info.hubId)!
    if (source.branchConnections == null) {
      if (supplement) return fail()
      continue
    }
    const branches = obj(source.branchConnections)
    if (!['captured', 'unknown'].includes(text(branches.status))) return fail()
    let supported = branches.status === 'captured' && (!supplement
      || Math.abs(Date.parse(text(obj(supplement.provenance).capturedAt)) - Date.parse(text(root.capturedAt))) <= 86400000)
    const protocols = new Set<string>()
    for (const value of list(branches.connections)) {
      const connection = obj(value), protocol = text(connection.protocol)
      if (!['ExpressRoute', 'VPN'].includes(protocol) || !list(source.gatewayTypes, 3).includes(protocol)) return fail()
      protocols.add(protocol)
      const gatewayId = arm(connection.gatewayId, protocol === 'VPN' ? 'vpnGateways' : 'expressRouteGateways')
      if (gatewayId.split('/')[2].toLowerCase() !== resourceId.split('/')[2].toLowerCase()) return fail()
      const id = text(connection.id), prefix = `${armKey(gatewayId)}/${protocol === 'VPN' ? 'vpnconnections' : 'expressrouteconnections'}/`
      if (!armKey(id).startsWith(prefix) || !/^[^/?#\r\n]+$/.test(id.slice(prefix.length)) || seen.has(armKey(id))) return fail()
      seen.add(armKey(id))
      const externalId = protocol === 'VPN' ? arm(connection.siteId, 'vpnSites') : arm(connection.circuitId, 'expressRouteCircuits')
      const routing = obj(connection.routingConfiguration)
      if (!['captured', 'unknown'].includes(text(routing.status))) return fail()
      const table = (value: unknown) => {
        const id = text(value), prefix = `${armKey(resourceId)}/hubroutetables/`
        if (!armKey(id).startsWith(prefix)) return fail()
        return hub.routeTables?.find(table => table.id.toLowerCase() === id.slice(prefix.length).toLowerCase())?.id
      }
      const associatedTableId = routing.associatedTableId === null ? undefined : table(routing.associatedTableId)
      const propagatedTableIds = list(routing.propagatedTableIds, 64).map(table)
      const labels = list(routing.labels, 64).map(text)
      const known = routing.status === 'captured' && !!associatedTableId && propagatedTableIds.every(Boolean)
        && connection.enableBgp === true && list(connection.unsupportedControls).length === 0
      const hubRouting: HubRoutingConfiguration = { status: known ? 'captured' : 'unknown',
        associatedTableId: associatedTableId ?? null, propagatedTableIds: propagatedTableIds.filter((id): id is string => !!id), labels }
      const importedId = azureObjectId('branch', id), siteId = azureObjectId('branch-site', id)
      topology.azureImport!.branches ??= []
      topology.azureImport!.branches.push({ resourceId: id, gatewayResourceId: gatewayId, externalResourceId: externalId,
        importedId, hubId: hub.id, protocol: protocol as 'ExpressRoute' | 'VPN' })
      const advertisement = inventory.get(armKey(id))
      if (advertisement) consumed.add(armKey(id))
      supported &&= known && !!advertisement
      if (!advertisement || !known) continue
      topology.sites.push({ id: siteId, name: externalId.split('/').at(-1)!, asn: advertisement.asn, prefixes: advertisement.prefixes })
      if (protocol === 'VPN') {
        topology.vpnConnections.push({ id: importedId, name: id.split('/').at(-1)!, siteId, targetKind: 'vwan-hub',
          targetId: hub.id, enabled: true, bgpEnabled: true, inboundPrepend: advertisement.prepend, hubRouting })
      } else {
        // A location is a bounded circuit domain, not inferred vendor-internal topology.
        const locationId = azureObjectId('circuit', externalId)
        if (!topology.erLocations.some(location => location.id === locationId)) topology.erLocations.push({ id: locationId, name: externalId.split('/').at(-1)! })
        topology.erLinks.push({ id: importedId, name: id.split('/').at(-1)!, locationId, targetKind: 'vwan-hub', targetId: hub.id, enabled: true, hubRouting },
          { id: `${importedId}-external`, name: 'Independent external advertisement', locationId, targetKind: 'site', targetId: siteId, enabled: true, prepend: advertisement.prepend })
      }
    }
    const gateways = list(source.gatewayTypes, 3)
    supported &&= gateways.every(type => protocols.has(type as string)
      || type === 'P2S' && topology.p2sGateways?.some(gateway => gateway.hubId === hub.id && gateway.status === 'captured') === true)
    info.routingScopeComplete = root.complete === true && source.branchRoutingStatus === 'captured'
      && hub.routeTablesStatus === 'captured' && info.limitations.length === 0 && supported
      && (!protocols.size || supplement?.complete === true)
    if (!info.routingScopeComplete && protocols.size) topology.azureImport!.warnings.push(`${hub.name}: external branch advertisement inventory or supported routing controls are incomplete; route selection remains unassessed.`)
    if (info.routingScopeComplete && protocols.size) {
      topology.azureImport!.warnings = topology.azureImport!.warnings.filter(warning =>
        ![`${hub.name}: VPN gateway connectivity is not reconstructed.`, `${hub.name}: ExpressRoute gateway connectivity is not reconstructed.`].includes(warning))
    }
  }
  if ([...inventory.keys()].some(id => !consumed.has(id))) return fail()
  const branches = topology.azureImport!.branches ?? []
  for (const branch of branches.filter(branch => branch.protocol === 'ExpressRoute')) {
    if (branches.filter(other => other.protocol === 'ExpressRoute'
      && armKey(other.externalResourceId) === armKey(branch.externalResourceId)).length > 1) {
      topology.azureImport!.hubs.find(hub => hub.hubId === branch.hubId)!.routingScopeComplete = false
      topology.azureImport!.warnings.push('Shared-circuit multi-connection import is unsupported; its affected hub routing scope remains unknown.')
    }
  }
  if (branches.length) topology.azureImport!.warnings.push(supplement
    ? 'Branch inputs are user-declared independent external advertisement inventory, not Azure-selected winners. Provenance is retained, not authenticated; vendor internals and live convergence are not captured.'
    : 'Branch connection structure is captured without external advertisement inventory; branch selection remains unknown.')
}
