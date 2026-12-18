import type { ApplicationOutcome, HttpProxyConfiguration } from './application'
import type { AzNetTopology } from './azure-net/model'
import type { AzSimulationResult } from './azure-net/engine'
import { nsgAssociation, type InventoryOwner } from './inventory'
import { assessNsg, nsgScope } from './packet-security'

export function httpManagementConstraints(topology: AzNetTopology, simulation: AzSimulationResult, owner: InventoryOwner,
  config: HttpProxyConfiguration): ApplicationOutcome {
  const subnet = topology.vnets.find((entry) => entry.id === owner.id)!.subnets.find((entry) => entry.id === config.subnetId)!
  if (config.deployment === 'unknown') return 'not-assessed'
  if (config.deployment === 'enhanced') return subnet.delegations?.includes('Microsoft.Network/applicationGateways') ? 'satisfied' : 'violated'
  if (!config.frontends.some((frontend) => frontend.kind === 'public')) return 'violated'
  const routes = simulation.subnetTables[subnet.id]?.routes.filter((route) => route.active && route.prefix === '0.0.0.0/0') ?? []
  if (routes.some((route) => route.nextHopType !== 'Internet')) return 'violated'
  const binding = nsgAssociation(topology, owner, { kind: 'subnet', id: subnet.id })
  const group = topology.inventory?.networkSecurityGroups?.find((entry) => entry.id === binding?.nsgId)
  if (binding?.status === 'unknown' || binding?.nsgId && !group || !config.instanceAddress) return 'not-assessed'
  if (group) {
    const scope = nsgScope(topology, owner, subnet.id, simulation)
    // Symbolic service tags deliberately do not invent current Azure IP ranges.
    const checks = [assessNsg(group, 'inbound', { protocol: 'tcp', sourceAddress: '0.0.0.0', destinationAddress: config.instanceAddress,
      sourcePort: 49152, destinationPort: 65200 }, { ...scope, sourceServiceTag: 'GatewayManager',
      uncertainty: { sourcePorts: [0, 65535], destinationPorts: [65200, 65535], destinationAddressPrefixes: [subnet.prefix] } }),
    ...(['tcp', 'udp'] as const).map((protocol) => assessNsg(group, 'outbound', { protocol, sourceAddress: config.instanceAddress!,
      destinationAddress: '0.0.0.0', sourcePort: 49152, destinationPort: 443 }, { ...scope, destinationServiceTag: 'Internet',
      uncertainty: { sourceAddressPrefixes: [subnet.prefix], sourcePorts: [0, 65535], destinationPorts: [0, 65535] } }))]
    if (checks.some((check) => check.outcome === 'denied')) return 'violated'
    if (checks.some((check) => check.outcome === 'not-assessed')) return 'not-assessed'
  }
  return routes.length && simulation.controlPlaneComplete ? 'satisfied' : 'not-assessed'
}
