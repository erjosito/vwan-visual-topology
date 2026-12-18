import type { P2sClient, P2sGateway, Topology } from './model'
import type { Simulation } from './routing'
import { DEFAULT_HUB_TABLE } from './hub-routing'
import { wanBranchTransit } from './wan-scopes'
export { p2sAttachments } from './hub-routing'

export const p2sLimitation = 'P2S models declared IPv4 client routing, not authentication, installed OS routes, gateway-instance selection or measured packet delivery. Pool routes assume one HA pair when scaleUnit is omitted; multi-pair allocation is not assessed. Client-to-client and forced tunneling are not assessed.'

export function declaredP2sClientRoutes(gateway: P2sGateway | undefined, client: P2sClient,
  evidence: { complete: boolean; predictedPrefixes: string[] }): { prefixes: string[]; complete: boolean } {
  const config = gateway?.configurations.find(config => config.id === client.configurationId)
  if (!gateway || !config) return { prefixes: [], complete: false }
  if (!gateway.enabled || !client.connected) return { prefixes: [], complete: true }
  if (gateway.status === 'unknown' || config.hubRouting.status === 'unknown'
    || client.routes.status === 'unknown' || !evidence.complete) return { prefixes: [], complete: false }
  if (client.routes.status !== 'predicted') return { prefixes: [...new Set(client.routes.prefixes)], complete: true }
  return { prefixes: [...new Set(evidence.predictedPrefixes)], complete: true }
}

export function p2sClientRoutes(topology: Topology, simulation: Simulation, client: P2sClient): { prefixes: string[]; complete: boolean } {
  const gateway = topology.p2sGateways?.find(gateway => gateway.id === client.gatewayId)
  return declaredP2sClientRoutes(gateway, client, {
    complete: simulation.converged && !!gateway && simulation.hubTableCoverage?.[gateway.hubId]?.[DEFAULT_HUB_TABLE]?.complete !== false,
    predictedPrefixes: (gateway ? simulation.bgpTables[gateway.hubId] ?? [] : []).filter(row => row.prefix !== '0.0.0.0/0'
    && row.selected.some(route => route.transport !== 'P2S' && route.kind !== 'policy' && route.kind !== 'hub-static'
      && (route.transport === 'VNet' || wanBranchTransit(topology, route.originHubId))))
    .map(row => row.prefix),
  })
}
