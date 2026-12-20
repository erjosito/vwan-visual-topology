import type { P2sClient, P2sGateway } from './model'
import { cidr, contains, ipv4 } from './ipv4'
import { DEFAULT_HUB_TABLE } from './hub-routing'

export function parseP2s(input: Record<string, unknown>, topology: { hubs: { id: string }[]; spokes: { prefixes: string[] }[]; sites: { prefixes: string[] }[] }, id: (value: unknown) => string,
  routing: (value: unknown, hubId: string) => P2sGateway['configurations'][number]['hubRouting']) {
  const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('P2S requires a JSON object.')
    return value as Record<string, unknown>
  }
  const array = (value: unknown, max: number): unknown[] => {
    if (!Array.isArray(value) || value.length > max) throw new Error(`P2S array exceeds its ${max}-entry budget.`)
    return value
  }
  const text = (value: unknown): string => {
    if (typeof value !== 'string' || !value.trim() || value.length > 120) throw new Error('P2S names and references require 1-120 characters.')
    return value
  }
  const boolean = (value: unknown): boolean => {
    if (typeof value !== 'boolean') throw new Error('P2S enabled/connected must be boolean.')
    return value
  }
  const prefixes = (value: unknown, max: number) => array(value, max).map(value => {
    const prefix = text(value)
    if (!cidr(prefix) || prefix === '0.0.0.0/0') throw new Error('P2S requires IPv4 CIDRs; forced tunneling is unsupported.')
    return prefix
  })
  const gateways: P2sGateway[] = array(input.p2sGateways ?? [], 20).map(value => {
    const gateway = object(value), hubId = text(gateway.hubId)
    if (!topology.hubs.some(hub => hub.id === hubId)) throw new Error('P2S gateway references a missing hub.')
    if (!['configured', 'captured', 'unknown'].includes(String(gateway.status))) throw new Error('Invalid P2S gateway provenance.')
    if (gateway.scaleUnit !== undefined && (typeof gateway.scaleUnit !== 'number' || !Number.isInteger(gateway.scaleUnit)
      || !(gateway.scaleUnit >= 1 && gateway.scaleUnit <= 20 || gateway.scaleUnit >= 40 && gateway.scaleUnit <= 200 && gateway.scaleUnit % 20 === 0))) {
      throw new Error('P2S scaleUnit must be 1-20 or a multiple of 20 from 40-200.')
    }
    const configurations = array(gateway.configurations, 8).map(value => {
      const config = object(value)
      const hubRouting = routing(config.hubRouting, hubId)
      if (hubRouting.status !== 'unknown' && hubRouting.associatedTableId !== DEFAULT_HUB_TABLE) throw new Error('P2S must associate with the Default hub table.')
      return { ...config, id: id(config.id), name: text(config.name), pools: prefixes(config.pools, 16), hubRouting }
    })
    if (!configurations.length && gateway.status !== 'unknown') throw new Error('Known P2S gateways require a connection configuration.')
    if (configurations.some(config => !config.pools.length && gateway.status !== 'unknown')) throw new Error('Known P2S configurations require address pools.')
    return { ...gateway, id: id(gateway.id), name: text(gateway.name), hubId, enabled: boolean(gateway.enabled),
      status: gateway.status as P2sGateway['status'],
      ...(gateway.scaleUnit === undefined ? {} : { scaleUnit: gateway.scaleUnit as number }), configurations }
  })
  if (new Set(gateways.map(gateway => gateway.hubId)).size !== gateways.length) throw new Error('Only one P2S gateway is supported per hub.')
  const pools = gateways.flatMap(gateway => gateway.configurations.flatMap(config => config.pools))
  if (pools.length > 64) throw new Error('P2S supports at most 64 address pools per workspace.')
  const occupied = [...topology.spokes.flatMap(spoke => spoke.prefixes), ...topology.sites.flatMap(site => site.prefixes)]
  for (const [index, pool] of pools.entries()) {
    const network = cidr(pool)!
    if ([...pools.slice(index + 1), ...occupied].some(prefix => {
      const other = cidr(prefix)
      return other && (contains(prefix, network.network) || contains(pool, other.network))
    })) throw new Error('P2S address pools must not overlap pools, connected VNets, hubs or site prefixes.')
  }
  const clients: P2sClient[] = array(input.p2sClients ?? [], 64).map(value => {
    const client = object(value), gatewayId = text(client.gatewayId), configurationId = text(client.configurationId)
    const config = gateways.find(gateway => gateway.id === gatewayId)?.configurations.find(config => config.id === configurationId)
    const address = text(client.address), numeric = ipv4(address)
    if (!config || numeric === undefined || !config.pools.some(pool => contains(pool, numeric))) throw new Error('P2S client requires an address in its gateway configuration pool.')
    const routes = object(client.routes)
    if (!['predicted', 'configured', 'observed', 'unknown'].includes(String(routes.status))) throw new Error('Invalid P2S client route provenance.')
    const routePrefixes = prefixes(routes.prefixes, 1000)
    if (routes.status === 'predicted' && routePrefixes.length) throw new Error('Predicted P2S routes are derived, not supplied.')
    if (routes.capturedAt !== undefined && (typeof routes.capturedAt !== 'string' || !Number.isFinite(Date.parse(routes.capturedAt)))) throw new Error('Invalid P2S route observation timestamp.')
    if (routes.status === 'observed' && routes.capturedAt === undefined) throw new Error('Observed P2S routes require a timestamp.')
    return { ...client, id: id(client.id), name: text(client.name), gatewayId, configurationId, address, connected: boolean(client.connected),
      routes: { ...routes, status: routes.status as P2sClient['routes']['status'], prefixes: routePrefixes } }
  })
  if (new Set(clients.map(client => client.address)).size !== clients.length) throw new Error('P2S representative client addresses must be unique.')
  return { ...(input.p2sGateways === undefined ? {} : { p2sGateways: gateways }), ...(input.p2sClients === undefined ? {} : { p2sClients: clients }) }
}
