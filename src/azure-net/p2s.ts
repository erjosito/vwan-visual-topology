import { parseP2s } from '../p2s-admission'
import { DEFAULT_HUB_TABLE, hubRouteTables } from '../hub-routing'
import { declaredP2sClientRoutes } from '../p2s'
import type { P2sClient } from '../model'
import type { AzNetTopology } from './model'
import type { AzSimulationResult } from './engine'
import { azWanBranchTransit } from './wan-ownership'

export function parseAzP2s(topology: AzNetTopology, register?: (value: unknown) => string) {
  const ids = new Set<string>()
  return parseP2s({ ...topology }, {
    hubs: topology.vwanHubs, sites: topology.sites,
    spokes: [...topology.vnets, ...topology.vwanHubs.flatMap(hub => hub.prefix ? [{ prefixes: [hub.prefix] }] : []),
      ...topology.vpnConnections.flatMap(connection => connection.nat?.rules.flatMap(rule =>
        [{ prefixes: [rule.internalMapping, rule.externalMapping] }]) ?? [])],
  }, value => {
    if (typeof value !== 'string' || !value.trim() || value.length > 120 || value.includes('\0')
      || ['__proto__', 'constructor', 'prototype'].includes(value) || ids.has(value)) throw new Error('P2S requires unique IDs of 1-120 characters without NUL or reserved object keys.')
    ids.add(value)
    return register ? register(value) : value
  }, (value, hubId) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('P2S hub routing requires a JSON object.')
    const config = value as Record<string, unknown>
    const hub = topology.vwanHubs.find(hub => hub.id === hubId)
    if (!hub) throw new Error('P2S gateway references a missing hub.')
    const tables = hubRouteTables(hub)
    const { status, associatedTableId } = config
    if (status !== 'configured' && status !== 'captured' && status !== 'unknown'
      || !(associatedTableId === null || typeof associatedTableId === 'string')
      || associatedTableId === null && status !== 'unknown'
      || associatedTableId !== null && !tables.some(table => table.id === associatedTableId)) throw new Error('Invalid P2S hub route-table configuration.')
    const strings = (value: unknown) => {
      if (!Array.isArray(value) || value.length > 4096) throw new Error('Invalid P2S routing array.')
      return value.map(value => {
        if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) throw new Error('Invalid P2S routing text.')
        return value
      })
    }
    const propagatedTableIds = strings(config.propagatedTableIds)
    if (propagatedTableIds.some(id => !tables.some(table => table.id === id))) throw new Error('P2S propagation references a missing hub table.')
    return { ...config, status, associatedTableId, propagatedTableIds, labels: strings(config.labels),
      ...(config.limitations === undefined ? {} : { limitations: strings(config.limitations) }) }
  })
}

export function pruneDeletedAzP2s(next: AzNetTopology, previous: AzNetTopology) {
  const removedHubs = new Set(previous.vwanHubs.filter(hub => !next.vwanHubs.some(current => current.id === hub.id)).map(hub => hub.id))
  if (next.p2sGateways) next.p2sGateways = next.p2sGateways.filter(gateway => !removedHubs.has(gateway.hubId))
  const removedConfigurations = new Set((previous.p2sGateways ?? []).flatMap(gateway => gateway.configurations
    .filter(config => !next.p2sGateways?.some(current => current.id === gateway.id && current.configurations.some(value => value.id === config.id)))
    .map(config => JSON.stringify([gateway.id, config.id]))))
  if (next.p2sClients) next.p2sClients = next.p2sClients.filter(client => !removedConfigurations.has(JSON.stringify([client.gatewayId, client.configurationId])))
}

export function azP2sClientRoutes(topology: AzNetTopology, simulation: AzSimulationResult, client: P2sClient) {
  const gateway = topology.p2sGateways?.find(gateway => gateway.id === client.gatewayId)
  return declaredP2sClientRoutes(gateway, client, {
    complete: simulation.controlPlaneComplete !== false && !!gateway
      && simulation.vwanHubTableCoverage[gateway.hubId]?.[DEFAULT_HUB_TABLE]?.complete !== false,
    predictedPrefixes: (gateway ? simulation.vwanHubTables[gateway.hubId]?.[DEFAULT_HUB_TABLE] ?? [] : [])
      .filter(route => route.preferred && route.prefix !== '0.0.0.0/0' && route.hubTransport !== 'P2S'
        && route.originProtocol !== 'P2S' && !route.staticRouteName && route.nextHopKind !== 'hub-firewall'
        && (route.hubTransport === 'VNet' || route.originProtocol === 'VNet' || !!gateway && azWanBranchTransit(topology, gateway.hubId)))
      .map(route => route.prefix),
  })
}
