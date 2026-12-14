import type { Topology } from '../../src/model'
import { createEmptyAzNetTopology, type AzNetTopology, type AzPeeringDirectionFlags } from '../../src/azure-net/model'

export function nativeSpokeGroupingTopology(): Topology {
  return {
    version: 1, name: 'Synthetic regional spokes', sites: [], connections: [], siteLinks: [],
    hubs: ['hub-a', 'hub-b'].map(id => ({
      id, name: id, region: 'swedencentral', preference: 'ASPath',
      routingIntent: { private: false, internet: false, privatePrefixes: [] },
    })),
    spokes: Array.from({ length: 5 }, (_, index) => ({
      id: `spoke-${index}`, name: `Workload ${index}`, hubId: index === 4 ? 'hub-b' : 'hub-a',
      prefixes: Array.from({ length: 12 }, (_, prefix) => `10.${index + 1}.${prefix}.0/24`),
      ...(index === 3 ? { propagateDefaultRoute: true } : {}),
    })),
  }
}

export function mixedSpokeGroupingTopology(attachment: 'classic' | 'vwan'): AzNetTopology {
  const native = nativeSpokeGroupingTopology()
  const topology: AzNetTopology = {
    ...createEmptyAzNetTopology(), name: `Synthetic ${attachment} grouping`,
    vnets: native.spokes.map(spoke => ({
      id: spoke.id, name: spoke.name, region: 'swedencentral', prefixes: [...spoke.prefixes], role: 'spoke-vnet',
      subnets: [{ id: `${spoke.id}-subnet`, name: 'Workloads', prefix: spoke.prefixes[0].replace('/24', '/25') }],
      gateways: [], appliances: [],
      ...(attachment === 'vwan' ? { vwanHubAttachment: {
        hubId: spoke.hubId!, enabled: true, ...(spoke.propagateDefaultRoute ? { propagateDefaultRoute: true } : {}),
      } } : {}),
    })),
  }

  if (attachment === 'vwan') topology.vwanHubs = native.hubs
  else {
    const flags: AzPeeringDirectionFlags = {
      allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false,
    }
    topology.vnets.push(...native.hubs.map((hub, index) => ({
      id: hub.id, name: hub.name, region: 'swedencentral', role: 'hub-vnet' as const,
      prefixes: [`10.${200 + index}.0.0/16`], subnets: [], gateways: [], appliances: [],
    })))
    topology.vnetPeerings = native.spokes.map((spoke, index) => ({
      id: `peer-${spoke.id}`, name: `Peering ${spoke.name}`, vnetAId: spoke.id, vnetBId: spoke.hubId!, enabled: true,
      aToB: { ...flags, ...(index === 3 ? { allowForwardedTraffic: false } : {}) }, bToA: { ...flags },
    }))
  }
  return topology
}

export function siteGroupingTopology(): AzNetTopology {
  const topology = mixedSpokeGroupingTopology('vwan')
  topology.name = 'Equivalent hybrid sites'
  topology.erLocations = ['er-a', 'er-b'].map(id => ({ id, name: id }))
  topology.sites = Array.from({ length: 3 }, (_, index) => ({
    id: `site-${index}`, name: `Branch ${index}`, asn: 65001 + index, prefixes: [`172.${16 + index}.0.0/16`],
  }))
  topology.erLinks = topology.sites.flatMap(site => topology.erLocations.map(location => ({
    id: `${site.id}-${location.id}`, name: `${site.name} to ${location.name}`,
    locationId: location.id, targetKind: 'site' as const, targetId: site.id, enabled: true,
  })))
  topology.vpnConnections = topology.sites.flatMap(site => topology.vwanHubs.map(hub => ({
    id: `${site.id}-${hub.id}`, name: `${site.name} to ${hub.name}`,
    siteId: site.id, targetKind: 'vwan-hub' as const, targetId: hub.id, enabled: true, bgpEnabled: true,
  })))
  return topology
}
