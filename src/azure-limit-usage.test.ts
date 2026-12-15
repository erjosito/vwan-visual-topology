import { describe, expect, it } from 'vitest'
import { azureLimitUsage, type AzureLimitUsage, type LimitDimension } from './azure-limit-usage'
import { simulateAzNet } from './azure-net/engine'
import { createEmptyAzNetTopology, type AzNetTopology } from './azure-net/model'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'

const row = (rows: AzureLimitUsage[], dimension: LimitDimension, id: string) =>
  rows.find(item => item.dimension === dimension && item.object.id === id)!

describe('Azure topology limit usage', () => {
  it('counts configured objects at the resource scope, includes disabled entries, preserves overages and sorts by raw percentage', () => {
    const topology = nvaBgpTopology()
    topology.vnetPeerings[0].enabled = false
    topology.connectedGroups = [{ id: 'group', name: 'Group', memberVnetIds: ['west', 'east', 'shared'] }]
    topology.udrTables = [{
      id: 'routes', name: 'Routes', disableBgpRoutePropagation: false,
      routes: Array.from({ length: 1001 }, (_, index) => ({
        id: `route-${index}`, name: `Route ${index}`, prefix: `10.${Math.floor(index / 256)}.${index % 256}.0/24`,
        enabled: false, nextHopType: 'None',
      })),
    }]
    topology.vnets[0].gateways = ['one', 'two'].map(id => ({
      id, name: id, kind: 'Vpn', asn: 65515, enabled: false, bgpEnabled: true,
    }))
    const original = structuredClone(topology)
    const rows = azureLimitUsage(topology, simulateAzNet(topology))
    expect(row(rows, 'udr-routes', 'routes')).toMatchObject({ current: 1001, maximum: 1000, percent: 100.1 })
    expect(row(rows, 'vpn-gateways', 'west')).toMatchObject({ current: 2, maximum: 1, percent: 200 })
    expect(row(rows, 'peerings', 'west')).toMatchObject({ current: 1, maximum: 650 })
    expect(row(rows, 'peerings', 'shared')).toMatchObject({ current: 2, maximum: 650 })
    expect(row(rows, 'subnets', 'west')).toMatchObject({ current: 2, maximum: 3000 })
    expect(rows[0].dimension).toBe('vpn-gateways')
    const percentages = rows.flatMap(item => item.percent === undefined ? [] : [item.percent])
    expect(percentages).toEqual([...percentages].sort((a, b) => b - a))
    expect(topology).toEqual(original)
  })

  it('measures each ER direction after policy and summarization, deduplicating paths and respecting circuit tiers', () => {
    const topology = dualExpressRouteTopology()
    topology.sites[0].prefixes = ['172.31.100.0/24', '172.31.101.0/24']
    topology.vnets[0].subnets[0].name = 'GatewaySubnet'
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
    delete topology.erLocations[0].sku
    topology.erLocations[1].sku = 'Premium'
    topology.routeMaps = [{
      id: 'filter', name: 'Filter one export', siteId: 'site',
      rules: [{ id: 'drop', prefixes: ['172.31.101.0/24'], match: 'equals', action: 'drop', prepend: [], summaryPrefixes: [], nextStep: 'terminate' }],
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId: 'site-a', outboundMapId: 'filter' }]
    const simulation = simulateAzNet(topology)
    const azureRoute = simulation.erLocationRibs['circuit-a'].find(route => route.nextHopKind === 'vnet-gateway')!
    simulation.erLocationRibs['circuit-a'].push({ ...azureRoute, id: 'duplicate-path' })
    const rows = azureLimitUsage(topology, simulation)
    expect(row(rows, 'er-onprem-prefixes', 'site-a')).toMatchObject({ current: 1, maximum: 4000, tier: 'Standard' })
    expect(row(rows, 'er-onprem-prefixes', 'site-b')).toMatchObject({ current: 2, maximum: 10000, tier: 'Premium' })
    expect(row(rows, 'er-azure-prefixes', 'azure-a')).toMatchObject({ current: 1, maximum: 1000, percent: 0.1 })
    expect(row(rows, 'er-azure-prefixes', 'azure-b')).toMatchObject({ current: 1, maximum: 1000 })
    topology.erLinks.find(link => link.id === 'azure-a')!.enabled = false
    expect(row(azureLimitUsage(topology, simulateAzNet(topology)), 'er-azure-prefixes', 'azure-a').current).toBe(0)
  })

  it.each(['vnet-gateway', 'vwan-hub'] as const)('reports the 1,000-prefix Azure-to-ER boundary and overage for %s, including Premium', targetKind => {
    const topology = dualExpressRouteTopology()
    topology.erLinks = topology.erLinks.filter(link => link.id === 'azure-a')
    topology.erLocations[0].sku = 'Premium'
    topology.vnets[0].prefixes = Array.from({ length: 1001 }, (_, index) =>
      `10.${Math.floor(index / 256)}.${index % 256}.0/24`)
    if (targetKind === 'vwan-hub') {
      topology.vnets[0].gateways = []
      topology.vnets[0].vwanHubAttachment = { hubId: 'hub', enabled: true }
      topology.vwanHubs = [{
        id: 'hub', name: 'Hub', preference: 'ExpressRoute',
        routingIntent: { private: false, internet: false },
      }]
      topology.erLinks[0].targetKind = targetKind
      topology.erLinks[0].targetId = 'hub'
    }
    let rows = azureLimitUsage(topology, simulateAzNet(topology))
    expect(row(rows, 'er-azure-prefixes', 'azure-a')).toMatchObject({
      current: 1001, maximum: 1000, percent: 100.1, tier: 'Premium',
    })
    expect(rows[0].dimension).toBe('er-azure-prefixes')
    topology.vnets[0].prefixes.pop()
    rows = azureLimitUsage(topology, simulateAzNet(topology))
    expect(row(rows, 'er-azure-prefixes', 'azure-a')).toMatchObject({ current: 1000, maximum: 1000, percent: 100 })
  })

  it('counts Virtual WAN Azure exports from the actual hub connection after outbound filtering', () => {
    const topology = dualExpressRouteTopology()
    topology.vnets[0].gateways = []
    topology.vnets[0].prefixes = ['10.252.0.0/16', '10.253.0.0/16']
    topology.vnets[0].vwanHubAttachment = { hubId: 'hub', enabled: true }
    topology.vwanHubs = [{
      id: 'hub', name: 'Hub', preference: 'ExpressRoute',
      routingIntent: { private: false, internet: false },
      routeMapAssignments: [{ connectionId: 'hub-er', outboundMapId: 'filter' }],
    }]
    topology.erLinks = [{ id: 'hub-er', name: 'Hub ER', targetKind: 'vwan-hub', targetId: 'hub', locationId: 'circuit-a', enabled: true }]
    topology.routeMaps = [{
      id: 'filter', name: 'Hub export filter', hubId: 'hub',
      rules: [{ id: 'drop', prefixes: ['10.253.0.0/16'], match: 'equals', action: 'drop', prepend: [], summaryPrefixes: [], nextStep: 'terminate' }],
    }]
    const simulation = simulateAzNet(topology)
    expect(simulation.erLocationRibs['circuit-a'].filter(route => route.connectionId === 'hub-er').map(route => route.prefix)).toEqual(['10.252.0.0/16'])
    expect(row(azureLimitUsage(topology, simulation), 'er-azure-prefixes', 'hub-er')).toMatchObject({ current: 1, maximum: 1000 })
  })

  it('keeps Route Server per-peer counts pre-inbound-policy and does not invent a zero for unavailable evidence', () => {
    const topology = nvaBgpTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMaps = [{
      id: 'filter', name: 'Inbound filter',
      rules: [{ id: 'drop', prefixes: ['198.18.0.0/24'], match: 'equals', action: 'drop', prepend: [], summaryPrefixes: [], nextStep: 'terminate' }],
    }]
    ars.routeMapAssignments = [{ connectionId: 'nva:west-source', inboundMapId: 'filter' }]
    const simulation = simulateAzNet(topology)
    expect(simulation.routeServerInbound!['west-ars']['nva:west-source']).toHaveLength(1)
    let rows = azureLimitUsage(topology, simulation)
    expect(row(rows, 'ars-peers', 'west-ars')).toMatchObject({ current: 2, maximum: 16 })
    expect(row(rows, 'ars-prefixes', 'west-source')).toMatchObject({ current: 2, maximum: 4000 })
    delete simulation.routeServerInboundPrePolicy!['west-ars']
    rows = azureLimitUsage(topology, simulation)
    expect(row(rows, 'ars-prefixes', 'west-source').current).toBeUndefined()
    expect(row(rows, 'ars-prefixes', 'west-source').percent).toBeUndefined()
  })

  it('uses WAN-local hub scope and the private-intent address-space limit instead of treating it as a route-table quota', () => {
    const topology: AzNetTopology = dualExpressRouteTopology()
    topology.vwanHubs = ['a', 'b', 'other'].map(id => ({
      id, name: id, wanId: id === 'other' ? 'other-wan' : 'wan', preference: 'ExpressRoute',
      routingIntent: { private: id === 'b', internet: id === 'b' },
    }))
    topology.vnets[0].prefixes.push('10.253.0.0/16')
    topology.vnets[0].vwanHubAttachment = { hubId: 'b', enabled: false }
    topology.vpnConnections.push(
      { id: 'vpn', name: 'VPN', targetKind: 'vwan-hub', targetId: 'a', siteId: 'site', enabled: false, bgpEnabled: true },
      { id: 'sdwan', name: 'SDWAN', targetKind: 'vwan-hub', targetId: 'a', siteId: 'site', enabled: true, bgpEnabled: true, transport: 'SDWAN' },
    )
    topology.erLinks.push({ id: 'hub-er', name: 'Hub ER', targetKind: 'vwan-hub', targetId: 'a', locationId: 'circuit-a', enabled: false })
    const rows = azureLimitUsage(topology, simulateAzNet(topology))
    expect(row(rows, 'wan-vnets', 'a')).toMatchObject({ current: 0, maximum: 498 })
    expect(row(rows, 'wan-vnets', 'other')).toMatchObject({ maximum: 499 })
    expect(row(rows, 'wan-vnets', 'b')).toBeUndefined()
    expect(row(rows, 'wan-intent-prefixes', 'b')).toMatchObject({ current: 2, maximum: 600 })
    expect(row(rows, 'wan-vpn-connections', 'a')).toMatchObject({ current: 1, maximum: 1000 })
    expect(row(rows, 'wan-er-connections', 'a')).toMatchObject({ current: 1, maximum: 8 })
  })

  it('sorts unassessed route measurements last while keeping configured counts usable', () => {
    const topology = dualExpressRouteTopology()
    const simulation = simulateAzNet(topology)
    simulation.controlPlaneComplete = false
    const rows = azureLimitUsage(topology, simulation)
    for (const item of rows.filter(item => item.dimension.startsWith('er-') && item.dimension.endsWith('prefixes'))) {
      expect(item.current).toBeUndefined()
      expect(item.percent).toBeUndefined()
    }
    expect(row(rows, 'er-gateways', 'azure').current).toBe(1)
    expect(rows.slice(-4).every(item => item.percent === undefined)).toBe(true)
    expect(azureLimitUsage(createEmptyAzNetTopology(), simulateAzNet(createEmptyAzNetTopology()))).toEqual([])
  })
})
