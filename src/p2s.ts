import type { P2sClient, Topology } from './model'
import type { Simulation } from './routing'
import { DEFAULT_HUB_TABLE } from './hub-routing'
import { wanBranchTransit } from './wan-scopes'
export { p2sAttachments } from './hub-routing'

export const p2sLimitation = 'P2S models declared IPv4 client routing, not authentication, installed OS routes, gateway-instance selection or measured packet delivery. Client-to-client and forced tunneling are not assessed.'

export function p2sClientRoutes(topology: Topology, simulation: Simulation, client: P2sClient): { prefixes: string[]; complete: boolean } {
  const gateway = topology.p2sGateways?.find(gateway => gateway.id === client.gatewayId)
  const config = gateway?.configurations.find(config => config.id === client.configurationId)
  if (!gateway || !config) return { prefixes: [], complete: false }
  if (!gateway.enabled || !client.connected) return { prefixes: [], complete: true }
  if (gateway.status === 'unknown' || config.hubRouting.status === 'unknown'
    || client.routes.status === 'unknown' || !simulation.converged
    || simulation.hubTableCoverage?.[gateway.hubId]?.[DEFAULT_HUB_TABLE]?.complete === false) return { prefixes: [], complete: false }
  if (client.routes.status !== 'predicted') return { prefixes: [...new Set(client.routes.prefixes)], complete: true }
  return { prefixes: (simulation.bgpTables[gateway.hubId] ?? []).filter(row => row.prefix !== '0.0.0.0/0'
    && row.selected.some(route => route.transport !== 'P2S' && route.kind !== 'policy' && route.kind !== 'hub-static'
      && (route.transport === 'VNet' || wanBranchTransit(topology, route.originHubId))))
    .map(row => row.prefix), complete: true }
}
