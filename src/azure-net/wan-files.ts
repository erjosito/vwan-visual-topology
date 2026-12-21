import { importAzureCapture } from '../azure-import'
import { azureObjectId } from '../azure-identity'
import type { HubRoutingConfiguration, Topology } from '../model'
import type { AzNetTopology } from './model'
import { parseAzNetTopology } from './admission'
import { importWanBranches } from './wan-branches'
import { importStaticInterWanEvidence } from './wan-static-evidence'

// A structural boundary for the shared WAN capture parser and deployment starter,
// never a legacy-file converter or a replacement routing engine.
export function wanFileProjection(topology: AzNetTopology): Topology {
  return {
    version: 1, name: topology.name, wans: topology.wans,
    hubs: topology.vwanHubs.map(hub => ({ ...hub,
      routingIntent: { ...hub.routingIntent, privatePrefixes: hub.routingIntent.privatePrefixes ?? [] } })),
    spokes: topology.vnets.map(vnet => ({
      id: vnet.id, name: vnet.name, region: vnet.region, prefixes: vnet.prefixes,
      ...(vnet.addressSpaceStatus === undefined ? {} : { addressSpaceStatus: vnet.addressSpaceStatus }),
      hubId: vnet.vwanHubAttachment?.enabled ? vnet.vwanHubAttachment.hubId : undefined,
      hubRouting: vnet.vwanHubAttachment?.hubRouting,
      propagateDefaultRoute: vnet.vwanHubAttachment?.propagateDefaultRoute,
      bgpCommunities: vnet.bgpCommunities,
    })),
    sites: topology.sites, connections: [], siteLinks: [],
    p2sGateways: topology.p2sGateways, p2sClients: topology.p2sClients,
    interWanVpns: topology.interWanVpns, azureImport: topology.azureImport,
  }
}

export function importAzWanCapture(input: unknown): AzNetTopology {
  const captured = importAzureCapture(input)
  const info = { ...captured.azureImport! }
  // Effective routes are observations, not editable routing configuration.
  delete info.tables
  if (captured.azureImport!.tables?.length) info.warnings = [...info.warnings,
    'Hub effective-route rows are retained separately in the original capture and local evidence archive, not embedded in native topology files. Export an issue ZIP to share them.']
  info.hubs.forEach(hub => { if (hub.routingScopeComplete === undefined) hub.routingScopeComplete = false })
  if (info.hubs.some(hub => hub.limitations.some(message => /spoke is omitted/.test(message)))) {
    throw new Error('WAN capture contains unread or IPv6-only VNet address spaces. Supply the missing IPv4 inventory; no referenced VNet was removed and the current design is unchanged.')
  }
  const wanId = azureObjectId('wan', info.wanId)
  const routing = (hubId: string, config?: HubRoutingConfiguration): HubRoutingConfiguration | undefined => {
    if (!config || config.status !== 'unknown') return config
    const tables = captured.hubs.find(hub => hub.id === hubId)?.routeTables ?? []
    const known = (id: string | null) => tables.some(table => table.id === id)
    return { ...config, associatedTableId: known(config.associatedTableId) ? config.associatedTableId : null,
      propagatedTableIds: config.propagatedTableIds.filter(known),
      limitations: [...(config.limitations ?? []), `Captured unresolved routing references: ${JSON.stringify(config)}`] }
  }
  const topology: AzNetTopology = {
    version: 2, kind: 'azure-network-topology', name: captured.name,
    wans: captured.wans ?? [{ id: wanId, name: captured.name,
      ...(captured.allowBranchToBranchTraffic === undefined ? {} : { allowBranchToBranchTraffic: captured.allowBranchToBranchTraffic }) }],
    vwanHubs: captured.hubs.map(hub => ({ ...hub, wanId: hub.wanId ?? wanId,
      prefix: info.hubs.find(source => source.hubId === hub.id)!.addressPrefix })),
    vnets: captured.spokes.map(spoke => ({
      id: spoke.id, name: spoke.name, region: captured.hubs.find(hub => hub.id === spoke.hubId)?.region ?? '',
      role: 'spoke', prefixes: [...spoke.prefixes], subnets: [], gateways: [], appliances: [],
      ...(spoke.bgpCommunities ? { bgpCommunities: spoke.bgpCommunities } : {}),
      vwanHubAttachment: { hubId: spoke.hubId!, enabled: true,
        ...(spoke.hubRouting ? { hubRouting: routing(spoke.hubId!, spoke.hubRouting) } : {}),
        ...(spoke.propagateDefaultRoute === undefined ? {} : { propagateDefaultRoute: spoke.propagateDefaultRoute }) },
    })),
    sites: [], siteLinks: [], vpnConnections: [], erLocations: [], erLinks: [], vnetPeerings: [], udrTables: [],
    ...(captured.p2sGateways ? { p2sGateways: captured.p2sGateways } : {}),
    ...(captured.interWanVpns ? { interWanVpns: captured.interWanVpns } : {}),
    azureImport: info,
  }
  importWanBranches(topology, input)
  importStaticInterWanEvidence(topology, input)
  return parseAzNetTopology(topology)
}
