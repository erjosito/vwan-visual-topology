import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAzNetTopology } from './azure-net/admission'
import { validateAzNetTopology } from './azure-net/model'
import { lookupSubnetEffectiveRoute, simulateAzNet, traceAzNetPair } from './azure-net/engine'
import { contains, ipv4 } from './ipv4'
import type { AzEndpointRef, AzSimulationResult } from './azure-net/engine'
import type { AzNetTopology } from './azure-net/model'

const load = (id: string) => parseAzNetTopology(JSON.parse(readFileSync(
  resolve('public', 'docs', 'samples', 'azure-net', `${id}.json`), 'utf8')))

function pair(topology: AzNetTopology, result: AzSimulationResult, a: AzEndpointRef, aIp: string, b: AzEndpointRef, bIp: string) {
  for (const [endpoint, address] of [[a, aIp], [b, bIp]] as const) {
    const prefixes = endpoint.kind === 'site'
      ? topology.sites.find((site) => site.id === endpoint.siteId)!.prefixes
      : endpoint.kind === 'subnet'
        ? [topology.vnets.find((vnet) => vnet.id === endpoint.vnetId)!.subnets.find((subnet) => subnet.id === endpoint.subnetId)!.prefix]
        : []
    expect(prefixes.some((prefix) => contains(prefix, ipv4(address)!)), address).toBe(true)
  }
  return traceAzNetPair(topology, result, a, aIp, b, bIp)
}

const a: AzEndpointRef = { kind: 'subnet', vnetId: 'vnet-a', subnetId: 'sub-a' }
const b: AzEndpointRef = { kind: 'subnet', vnetId: 'vnet-b', subnetId: 'sub-b' }

describe('minimal gallery reference experiments', () => {
  it('isolates a multi-hub attachment withdrawal from same-hub spoke connectivity', () => {
    const topology = load('multi-hub-vwan-baseline')
    const mirror = parseAzNetTopology(JSON.parse(readFileSync(
      resolve('samples', 'azure-net', 'multi-hub-vwan-baseline.json'), 'utf8')))
    expect(topology).toEqual(mirror)
    expect(validateAzNetTopology(topology)).toEqual([])
    const original = structuredClone(topology)
    const west: AzEndpointRef = { kind: 'subnet', vnetId: 'west-app', subnetId: 'west-work' }
    const north: AzEndpointRef = { kind: 'subnet', vnetId: 'north-app', subnetId: 'north-work' }
    const control: AzEndpointRef = { kind: 'subnet', vnetId: 'west-control', subnetId: 'control-work' }
    const attachment = topology.vnets.find((vnet) => vnet.id === 'north-app')!.vwanHubAttachment!
    for (const enabled of [true, false, true]) {
      attachment.enabled = enabled
      const result = simulateAzNet(topology)
      expect(result.controlPlaneComplete).toBe(true)
      expect(result.vwanHubTables['hub-west'].defaultRouteTable.some((route) => route.prefix === '10.42.0.0/16'))
        .toBe(enabled)
      const remote = pair(topology, result, west, '10.40.1.4', north, '10.42.1.4')
      expect(remote.forward.status).toBe(enabled ? 'delivered' : 'dropped-blackhole')
      expect(remote.reverse.status).toBe(enabled ? 'delivered' : 'dropped-blackhole')
      if (enabled) {
        expect(remote.forward.hops.filter((hop) => hop.nodeKind === 'vwan-hub').map((hop) => hop.nodeId))
          .toEqual(['hub-west', 'hub-north'])
        expect(remote.reverse.hops.filter((hop) => hop.nodeKind === 'vwan-hub').map((hop) => hop.nodeId))
          .toEqual(['hub-north', 'hub-west'])
        expect(lookupSubnetEffectiveRoute(result.subnetTables['west-work'], '10.42.1.4')).toMatchObject({
          prefix: '10.42.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway',
        })
        expect(lookupSubnetEffectiveRoute(result.subnetTables['north-work'], '10.40.1.4')).toMatchObject({
          prefix: '10.40.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway',
        })
      }
      const local = pair(topology, result, west, '10.40.1.4', control, '10.41.1.4')
      expect(local.forward.status).toBe('delivered')
      expect(local.reverse.status).toBe('delivered')
    }
    expect(topology).toEqual(original)
  })

  it('uses whole-VNet peering in both directions and isolates a peering removal from local routing', () => {
    const topology = load('minimal-vnet-peering')
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(topology.vnets).toHaveLength(2)
    expect(topology.vnetPeerings).toHaveLength(1)
    expect(topology.vnetPeerings[0]).toMatchObject({ enabled: true, scope: { type: 'whole-vnet' } })
    expect(topology.udrTables).toEqual([])
    for (const enabled of [true, false, true]) {
      topology.vnetPeerings[0].enabled = enabled
      const result = simulateAzNet(topology)
      const flow = pair(topology, result, a, '10.40.1.4', b, '10.41.1.4')
      if (enabled) {
        expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-a'], '10.41.1.4')).toMatchObject({
          prefix: '10.41.0.0/16', source: 'System', nextHopType: 'VNetPeering',
        })
        expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-b'], '10.40.1.4')).toMatchObject({
          prefix: '10.40.0.0/16', source: 'System', nextHopType: 'VNetPeering',
        })
        expect(flow.forward.status).toBe('delivered')
        expect(flow.reverse.status).toBe('delivered')
      } else {
        expect(result.subnetTables['sub-a'].routes.some((route) => route.active && route.nextHopType === 'VNetPeering')).toBe(false)
        expect(result.subnetTables['sub-b'].routes.some((route) => route.active && route.nextHopType === 'VNetPeering')).toBe(false)
        expect(flow.forward.status).toBe('dropped-blackhole')
        expect(flow.reverse.status).toBe('dropped-blackhole')
      }
      expect(flow.forward.traversedApplianceIds).toEqual([])
      expect(flow.reverse.traversedApplianceIds).toEqual([])
      const local = pair(topology, result, a, '10.40.1.4', a, '10.40.1.5')
      expect(local.forward.status).toBe('delivered')
      expect(local.reverse.status).toBe('delivered')
    }
  })

  it('repairs only the /32 peering override, preserving the neighboring address and independent return', () => {
    const topology = load('minimal-peering-route-override')
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(topology.vnets).toHaveLength(2)
    expect(topology.udrTables).toHaveLength(1)
    expect(topology.udrTables[0].routes).toHaveLength(1)
    expect(topology.udrTables[0].routes[0].enabled).toBe(true)
    for (const enabled of [true, false, true]) {
      topology.udrTables[0].routes[0].enabled = enabled
      const result = simulateAzNet(topology)
      expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-a'], '10.41.1.4')).toMatchObject(enabled
        ? { prefix: '10.41.1.4/32', source: 'User', nextHopType: 'None' }
        : { prefix: '10.41.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
      const flow = pair(topology, result, a, '10.40.1.4', b, '10.41.1.4')
      expect(flow.forward.status).toBe(enabled ? 'dropped-blackhole' : 'delivered')
      expect(flow.reverse.status).toBe('delivered')
      expect(flow.forward.traversedApplianceIds).toEqual([])
      expect(flow.reverse.traversedApplianceIds).toEqual([])
      const control = pair(topology, result, a, '10.40.1.4', b, '10.41.1.5')
      expect(control.forward.status).toBe('delivered')
      expect(control.reverse.status).toBe('delivered')
    }
  })

  it('shows /16 BGP over /8 UDR, then equal-prefix UDR priority without breaking NVA onward or return routes', () => {
    const topology = load('minimal-bgp-lpm')
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(topology.vnets).toHaveLength(1)
    expect(topology.vnets[0].subnets).toHaveLength(3)
    expect(topology.vnets[0].routeServer).toBeUndefined()
    const workload: AzEndpointRef = { kind: 'subnet', vnetId: 'vnet-lpm', subnetId: 'sub-work' }
    const branch: AzEndpointRef = { kind: 'site', siteId: 'branch-lpm' }
    const route = topology.udrTables.find((table) => table.id === 'rt-work')!.routes.find((route) => route.id === 'matching-inspection')!
    expect(route.enabled).toBe(true)
    for (const enabled of [true, false, true]) {
      route.enabled = enabled
      const result = simulateAzNet(topology)
      expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-work'], '10.250.0.100')).toMatchObject(enabled
        ? { prefix: '10.250.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.50.2.4' }
        : { prefix: '10.250.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'gw-vpn' })
      expect(result.subnetTables['sub-work'].routes).toContainEqual(expect.objectContaining({
        prefix: '10.0.0.0/8', source: 'User', active: true,
      }))
      expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-gw'], '10.50.1.4')).toMatchObject({
        prefix: '10.50.1.0/24', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.50.2.4',
      })
      expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-nva'], '10.250.0.100')).toMatchObject({
        prefix: '10.250.0.0/16', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'gw-vpn',
      })
      expect(lookupSubnetEffectiveRoute(result.subnetTables['sub-nva'], '10.50.1.4')).toMatchObject({
        source: 'System', nextHopType: 'VnetLocal',
      })
      const flow = pair(topology, result, workload, '10.50.1.4', branch, '10.250.0.100')
      expect(flow.forward.status).toBe('delivered')
      expect(flow.reverse.status).toBe('delivered')
      expect(flow.forward.traversedApplianceIds).toEqual(enabled ? ['nva-lpm'] : [])
      expect(flow.reverse.traversedApplianceIds).toEqual(['nva-lpm'])
      const local = pair(topology, result, workload, '10.50.1.4', workload, '10.50.1.5')
      expect(local.forward.status).toBe('delivered')
      expect(local.reverse.status).toBe('delivered')
      expect(local.forward.traversedApplianceIds).toEqual([])
    }
  })

  it('demonstrates exactly four configured next-hop types, a deliberate one-way drop, and unchanged controls', () => {
    const topology = load('minimal-udr-next-hops')
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(topology.vnets).toHaveLength(1)
    expect(topology.vnets[0].subnets).toHaveLength(3)
    expect(topology.vnets[0].gateways).toEqual([])
    expect([...new Set(topology.udrTables.flatMap((table) => table.routes.map((route) => route.nextHopType)))].sort())
      .toEqual(['Internet', 'None', 'VirtualAppliance', 'VnetLocal'].sort())
    const source: AzEndpointRef = { kind: 'subnet', vnetId: 'vnet-hops', subnetId: 'sub-a' }
    const target: AzEndpointRef = { kind: 'subnet', vnetId: 'vnet-hops', subnetId: 'sub-b' }
    const route = topology.udrTables.find((table) => table.id === 'rt-a')!.routes.find((route) => route.id === 'to-b')!
    expect(route.nextHopType).toBe('VirtualAppliance')
    for (const nextHopType of ['VirtualAppliance', 'None', 'VirtualAppliance'] as const) {
      route.nextHopType = nextHopType
      expect(validateAzNetTopology(topology)).toEqual([])
      const result = simulateAzNet(topology)
      const table = result.subnetTables['sub-a']
      expect(lookupSubnetEffectiveRoute(table, '10.60.3.4')).toMatchObject({ prefix: '10.60.3.0/24', source: 'User', nextHopType })
      expect(lookupSubnetEffectiveRoute(table, '10.60.1.5')).toMatchObject({ prefix: '10.60.1.0/24', source: 'User', nextHopType: 'VnetLocal' })
      expect(lookupSubnetEffectiveRoute(table, '198.18.0.4')).toMatchObject({ prefix: '198.18.0.0/15', source: 'User', nextHopType: 'None' })
      expect(lookupSubnetEffectiveRoute(table, '8.8.8.8')).toMatchObject({ prefix: '8.8.8.8/32', source: 'User', nextHopType: 'Internet' })
      const flow = pair(topology, result, source, '10.60.1.4', target, '10.60.3.4')
      expect(flow.forward.status).toBe(nextHopType === 'None' ? 'dropped-blackhole' : 'delivered')
      expect(flow.reverse.status).toBe('delivered')
      expect(flow.forward.traversedApplianceIds).toEqual(nextHopType === 'None' ? [] : ['nva-hops'])
      expect(flow.reverse.traversedApplianceIds).toEqual(['nva-hops'])
      const control = pair(topology, result, source, '10.60.1.4', source, '10.60.1.5')
      expect(control.forward.status).toBe('delivered')
      expect(control.reverse.status).toBe('delivered')
      expect(control.forward.traversedApplianceIds).toEqual([])
    }
  })
})
