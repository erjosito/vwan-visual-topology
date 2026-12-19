import { cloneAzNetTopology, type AzNetTopology } from './model'
export { routingDisplayResult as azDisplayResult } from '../routing-display'

const infrastructureSubnets = new Set(['GatewaySubnet', 'AzureFirewallSubnet', 'RouteServerSubnet', 'VirtualNetworkApplianceSubnet'])

/**
 * Routing runs against stable display tokens. Rebinding the resulting plain data to current
 * names avoids both rerouting on rename and stale prose in cached routes/diagnostics/traces.
 * Infrastructure subnet names and inferred ER locations are routing inputs, not decoration.
 */
export function azRoutingInput(topology: AzNetTopology) {
  const routing = cloneAzNetTopology(topology)
  const names: string[] = []
  const name = (entity: { name: string }) => {
    const index = names.push(entity.name) - 1
    entity.name = `\0aznet-name:${index}\0`
  }
  const node = (entity: { name: string; label?: string; x?: number; y?: number }) => {
    name(entity)
    delete entity.label; delete entity.x; delete entity.y
  }
  name(routing)
  delete routing.subtitle
  delete routing.layout
  delete routing.warningAcknowledgements
  delete routing.bestPracticeAcknowledgements
  routing.wans?.forEach(name)
  routing.interWanVpns?.forEach(name)
  routing.p2sGateways?.forEach(gateway => { name(gateway); gateway.configurations.forEach(name) })
  routing.p2sClients?.forEach(name)
  routing.connectedGroups?.forEach(name)
  for (const vnet of routing.vnets) {
    node(vnet)
    for (const subnet of vnet.subnets) {
      if (!infrastructureSubnets.has(subnet.name)) name(subnet)
      for (const endpoint of subnet.privateEndpoints ?? []) name(endpoint)
    }
    vnet.gateways.forEach(name)
    vnet.appliances.forEach(name)
    if (vnet.routeServer) {
      name(vnet.routeServer)
      vnet.routeServer.routeMaps?.forEach(name)
    }
  }
  for (const hub of routing.vwanHubs) {
    node(hub)
    hub.routeTables?.forEach(name)
  }
  for (const location of routing.erLocations) {
    location.peeringLocation ??= location.name
    node(location)
  }
  routing.sites.forEach(node)
  for (const table of routing.udrTables) { name(table); table.routes.forEach(name) }
  routing.routeMaps?.forEach(name)
  routing.vnetPeerings.forEach(name)
  routing.erLinks.forEach(name)
  routing.erGlobalReachLinks?.forEach(name)
  routing.vpnConnections.forEach(name)
  routing.siteLinks.forEach(name)
  return { routing, revision: JSON.stringify(routing), names, nameRevision: JSON.stringify(names) }
}
