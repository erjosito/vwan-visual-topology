import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as addressPrimitives from '../ipv4'
import {
  compareAzNetWithObservations,
  importAzNetCapture,
  type AzCapturedNicObservation,
} from './azure-import'
import { generateAzNetBicep } from './bicep-export'
import { applyAzArsRouteMap, azArsPeers, validateAzArsRouteMaps } from './ars-route-maps'
import type { RouteMapAdvertisement } from '../bgp'
import { analyzeAzNetConnectivity, createAzNetConnectivityAnalysis, azFindingFlows, azFindingImpact, groupAzNetFindings, runAzNetDiagnostics, runAzNetStaticDiagnostics } from './diagnostics'
import { getAzNetEndpoints } from './endpoints'
import {
  lookupSubnetEffectiveRoute,
  simulateAzNet,
  traceAzNetFlow,
  traceAzNetPair,
  type AzBgpRibEntry,
} from './engine'
import { chooseBgpWinners, chooseHubWinners, BGP_TIE_LIMIT } from './route-selection'
import { createEmptyAzNetTopology, validateAzNetTopology, type AzNetTopology } from './model'
import { AZURE_NET_SAMPLES } from './samples'
import {
  ER_PEERING_LOCATIONS_CATALOG,
  evaluateErSkuRegionalCompatibility,
  findErPeeringLocationEntry,
} from '../er-locations-catalog'
import { applyAzSiteRouteMap, pruneAzSiteRouteMaps } from './route-maps'
import { pruneAzArsRouteMaps } from './ars-route-maps'
import type { RouteMapRule } from '../model'
import { AZNET_MAX_JSON_LENGTH, parseAzNetJson, parseAzNetTopology } from './admission'
import { AZNET_STORAGE_KEY, loadAzWorkspace } from './workspace'
import { azDisplayResult, azRoutingInput } from './routing-input'
import { analyzeAzResilience } from '../failure-analysis'
import { dualExpressRouteTopology } from '../../tests/fixtures/dual-expressroute'

describe('native route-selection compatibility', () => {
  const route = (id: string, fields: Partial<AzBgpRibEntry> = {}): AzBgpRibEntry => ({
    id, prefix: '10.20.0.0/16', asPath: [12076, 65010], nextHopName: id, nextHopKind: 'er-location',
    nextHopId: id, originProtocol: 'ExpressRoute', preferred: false, explanation: 'Before selection', ...fields,
  })

  it.each([
    ['ExpressRoute', 'er'],
    ['VpnGateway', 'vpn'],
    ['VPN', 'vpn'],
    ['ASPath', 'vpn'],
  ] as const)('preserves %s preference, candidates and input state', (preference, winner) => {
    const entries = [
      route('long-er', { asPath: [12076, 64496, 65010] }),
      route('nva', { originProtocol: 'BGP-NVA', asPath: [65020, 65030] }),
      route('vpn', { originProtocol: 'VPN', asPath: [65040] }),
      route('er'),
    ]
    const before = structuredClone(entries)
    const selected = chooseBgpWinners(entries, preference)
    expect(selected.filter((entry) => entry.preferred).map((entry) => entry.id)).toEqual([winner])
    expect(selected.map((entry) => entry.id)).toEqual([winner, ...entries.filter((entry) => entry.id !== winner).map((entry) => entry.id)])
    expect(entries).toEqual(before)
  })

  it('keeps site local preference separate from Azure weight and retains exact rejection reasons', () => {
    const entries = [
      route('weighted', { weight: 200, localPreference: 90, asPath: [12076] }),
      route('default', { asPath: [12076, 64496, 65010] }),
      route('site-preferred', { localPreference: 200, asPath: [12076, 64496, 64496, 65010] }),
    ]
    const azure = chooseBgpWinners(entries, 'ASPath')
    expect(azure.map((entry) => [entry.id, entry.preferred, entry.explanation])).toEqual([
      ['weighted', true, 'Won via shortest AS path (1 hops)'],
      ['default', false, 'Lower ExpressRoute link weight (0 < 200)'],
      ['site-preferred', false, 'Lower ExpressRoute link weight (0 < 200)'],
    ])
    const site = chooseBgpWinners(entries, 'ASPath', true)
    expect(site.map((entry) => [entry.id, entry.preferred, entry.explanation])).toEqual([
      ['site-preferred', true, 'Won via shortest AS path (4 hops)'],
      ['weighted', false, 'Lower site local preference (90 < 200)'],
      ['default', false, 'Lower site local preference (100 < 200)'],
    ])
  })

  it('preserves local and tunnel-static site origins ahead of learned alternatives', () => {
    const entries = [
      route('learned', { localPreference: 500, weight: 100 }),
      route('tunnel-static', { originProtocol: 'Static', vpnTunnelId: 'original-tunnel', asPath: [] }),
      route('local', { nextHopKind: 'local', asPath: [65010, 65010] }),
    ]
    expect(chooseBgpWinners(entries, 'ASPath', true).filter((entry) => entry.preferred).map((entry) => entry.id)).toEqual(['local'])
    expect(chooseBgpWinners(entries.slice(0, 2), 'ASPath', true).filter((entry) => entry.preferred).map((entry) => entry.id)).toEqual(['tunnel-static'])
    expect(chooseBgpWinners([route('learned', { weight: 100 }), route('vnet', { originProtocol: 'VNet', asPath: [] })], 'ExpressRoute')
      .filter((entry) => entry.preferred).map((entry) => entry.id)).toEqual(['vnet'])
  })

  it('retains tie order, prefix ordering and summary/policy provenance without claiming unqualified ECMP', () => {
    const entries = [
      route('later-network', { prefix: '10.30.0.0/16' }),
      route('longer', { asPath: [12076, 64496, 65010] }),
      route('tie-b', { advertisedSummaryFrom: 'Original gateway', routeMapTrace: ['Inbound permit', 'Community retained'] }),
      route('tie-a'),
      route('more-specific', { prefix: '10.20.0.0/24' }),
    ]
    const output = chooseBgpWinners(entries, 'ExpressRoute')
    expect(output.map((entry) => entry.id)).toEqual(['tie-b', 'tie-a', 'longer', 'more-specific', 'later-network'])
    expect(output[0]).toEqual({
      ...entries[2], preferred: true,
      tieSelection: 'unresolved',
      explanation: `${BGP_TIE_LIMIT} · Advertised gateway summary from Original gateway; not a local forwarding route · Inbound permit; Community retained`,
    })
    expect(output[2].explanation).toBe('Longer AS path (3 > 2 hops)')
  })

  it('qualifies only standalone ER egress across distinct circuits and clears stale tie evidence on preference changes', () => {
    const links = [{ id: 'a', locationId: 'amsterdam' }, { id: 'b', locationId: 'london' }]
    const entries = [route('first', { connectionId: 'a' }), route('second', { connectionId: 'b' })]
    const qualified = chooseBgpWinners(entries, 'ExpressRoute', false, links)
    expect(qualified.map((entry) => entry.tieSelection)).toEqual(['ecmp-eligible', 'ecmp-eligible'])
    expect(qualified.every((entry) => entry.explanation.includes('one path per flow'))).toBe(true)
    expect(chooseHubWinners({ id: 'hub', preference: 'ExpressRoute' }, qualified)
      .map((entry) => entry.tieSelection)).toEqual(['unresolved', 'unresolved'])
    for (const result of [
      chooseBgpWinners(entries, 'ASPath'),
      chooseBgpWinners(entries, 'ASPath', true, links),
      chooseBgpWinners(entries, 'ExpressRoute', false, links.map((link) => ({ ...link, locationId: 'one-circuit' }))),
      chooseBgpWinners(entries.map((entry) => ({ ...entry, originProtocol: 'VPN' })), 'ExpressRoute', false, links),
    ]) {
      expect(result.map((entry) => entry.tieSelection)).toEqual(['unresolved', 'unresolved'])
      expect(result.every((entry) => entry.explanation.includes('ECMP eligibility'))).toBe(false)
    }
    const preferred = chooseBgpWinners(qualified.map((entry, index) => ({ ...entry, weight: index })), 'ExpressRoute', false, links)
    expect(preferred.map((entry) => entry.tieSelection)).toEqual([undefined, undefined])
    expect(preferred.filter((entry) => entry.preferred).map((entry) => entry.id)).toEqual(['second'])
  })

  it('preserves native hub grouping, original route metadata and shared locality decisions', () => {
    const entries = [
      route('remote', { originHubTableId: 'remote-table', nextHopId: 'remote-hub', asPath: [12076] }),
      route('other-prefix', { prefix: '10.1.0.0/16' }),
      route('local', { connectionId: 'original-link', communities: ['12076:20001'], routeMapTrace: ['Inbound permit'] }),
    ]
    const before = structuredClone(entries)
    expect(chooseHubWinners({ id: 'local-hub', preference: 'ExpressRoute' }, entries)).toEqual([
      { ...entries[0], preferred: false, explanation: 'Not selected: Local connections are preferred over remote-hub connections.' },
      { ...entries[2], preferred: true, explanation: 'Selected: Local connections are preferred over remote-hub connections. · Inbound permit' },
      { ...entries[1], preferred: true, explanation: 'Selected: Only available path, or all paths have equal modeled preference.' },
    ])
    expect(chooseHubWinners({ id: 'local-hub', preference: 'ASPath' }, entries).filter((entry) => entry.preferred)
      .map((entry) => entry.id)).toEqual(['remote', 'other-prefix'])
    expect(entries).toEqual(before)
  })
})

describe('dual ExpressRoute private peering', () => {
  const source = { kind: 'subnet', vnetId: 'azure', subnetId: 'workload' } as const
  const prefix = '172.31.100.0/24'
  const routes = (result: ReturnType<typeof simulateAzNet>) => result.gatewayRibs.gateway.filter((route) => route.prefix === prefix)
  const assertCircuit = (topology: AzNetTopology, circuit: string) => {
    const result = simulateAzNet(topology)
    expect(routes(result).filter((route) => route.preferred).map((route) => route.connectionId)).toEqual([`azure-${circuit}`])
    expect(lookupSubnetEffectiveRoute(result.subnetTables.workload, '172.31.100.1')?.connectionId).toBe(`azure-${circuit}`)
    const flow = traceAzNetFlow(topology, result, source, '172.31.100.1', { sourceAddress: '10.254.1.4' })
    expect(flow.status).toBe('delivered')
    expect(flow.traversedEdgeIds).toEqual(expect.arrayContaining([`azure-${circuit}`, `site-${circuit}`]))
    expect(flow.traversedEdgeIds).not.toContain(`azure-${circuit === 'a' ? 'b' : 'a'}`)
    return result
  }

  it('retains equal-cost circuit identities through subnet evidence, tracing and save/import', () => {
    const topology = parseAzNetJson(JSON.stringify(dualExpressRouteTopology()))
    expect(validateAzNetTopology(topology)).toEqual([])
    const result = simulateAzNet(topology)
    expect(routes(result)).toHaveLength(2)
    expect(new Set(routes(result).map((route) => route.id)).size).toBe(2)
    expect(routes(result).every((route) => route.preferred && route.nextHopId === 'site')).toBe(true)
    expect(routes(result).map((route) => route.connectionId)).toEqual(['azure-a', 'azure-b'])
    expect(result.subnetTables.workload.routes.filter((route) => route.prefix === prefix && route.active)
      .map((route) => route.connectionId)).toEqual(['azure-a', 'azure-b'])
    const flow = traceAzNetFlow(topology, result, source, '172.31.100.1', { sourceAddress: '10.254.1.4' })
    expect(flow.status).toBe('delivered')
    expect(flow.traversedEdgeIds).toEqual(expect.arrayContaining(['azure-a', 'site-a']))
    expect(flow.hops.some((hop) => hop.detail.includes('deterministic representative'))).toBe(true)
    expect(flow.hops.find((hop) => hop.nodeId === 'circuit-a' && hop.edgeId === 'azure-a')).toMatchObject({
      bgpTie: 'ecmp-eligible', expressRouteGateway: { gatewayId: 'gateway', dataPath: 'bypassed' },
    })
    expect(flow.summaryReason).toContain('real selected path and return-path symmetry are not assessed')
    const pair = traceAzNetPair(topology, result, source, '10.254.1.4', { kind: 'site', siteId: 'site' }, '172.31.100.1')
    expect(pair.representativePaths).toBe(true)
    expect(pair.reverse.hops.find((hop) => hop.nodeId === 'site' && hop.edgeId === 'site-a')?.bgpTie).toBe('unresolved')
    expect(result.siteRibs.site.filter((entry) => entry.preferred && entry.prefix === '10.254.0.0/16')
      .every((entry) => entry.tieSelection === 'unresolved' && !entry.explanation.includes('ECMP eligibility'))).toBe(true)
  })

  it.each([133937, 65010, 4200000010])('retains ASN %i prepends and applies Azure weight before path length', (asn) => {
    const topology = dualExpressRouteTopology(asn)
    topology.erLinks.find((link) => link.id === 'site-a')!.prepend = [asn, asn, asn]
    let result = assertCircuit(topology, 'b')
    expect(routes(result).find((route) => route.connectionId === 'azure-a')?.asPath).toEqual([12076, asn, asn, asn, asn])
    expect(routes(result).find((route) => route.connectionId === 'azure-b')?.asPath).toEqual([12076, asn])
    topology.erLinks.find((link) => link.id === 'azure-a')!.weight = 200
    result = assertCircuit(parseAzNetJson(JSON.stringify(topology)), 'a')
    expect(routes(result)).toHaveLength(2)
    expect(result.siteRibs.site.filter((route) => route.prefix === '10.254.0.0/16' && route.preferred)
      .map((route) => route.connectionId)).toEqual(['site-a', 'site-b'])
    topology.routeMaps = [{
      id: 'prefer-b', name: 'Site inbound preference', siteId: 'site',
      rules: [{ id: 'prefer', prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate', localPreference: 200 }],
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId: 'site-b', inboundMapId: 'prefer-b' }]
    result = assertCircuit(topology, 'a')
    expect(result.siteRibs.site.filter((route) => route.prefix === '10.254.0.0/16' && route.preferred)
      .map((route) => route.connectionId)).toEqual(['site-b'])
    const reverse = traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site' }, '10.254.1.4')
    expect(reverse.status).toBe('delivered')
    expect(reverse.traversedEdgeIds).toEqual(expect.arrayContaining(['site-b', 'azure-b']))
  })

  it.each(['azure', 'site', 'withdraw'])('falls back and restores after %s path removal', (kind) => {
    const topology = dualExpressRouteTopology()
    topology.erLinks.find((link) => link.id === 'azure-a')!.weight = 200
    topology.erLinks.find((link) => link.id === 'site-b')!.prepend = [65010, 65010, 65010]
    assertCircuit(topology, 'a')
    const link = topology.erLinks.find((link) => link.id === (kind === 'azure' ? 'azure-a' : 'site-a'))!
    if (kind === 'withdraw') link.advertisedPrefixes = []
    else link.enabled = false
    assertCircuit(topology, 'b')
    delete link.advertisedPrefixes
    link.enabled = true
    assertCircuit(topology, 'a')
  })

  it('retains a mixed public/private outbound policy path as well as the circuit prepend', () => {
    const topology = dualExpressRouteTopology()
    topology.erLinks.find((link) => link.id === 'site-a')!.prepend = [65020]
    topology.routeMaps = [{
      id: 'outbound', name: 'Customer outbound policy', siteId: 'site',
      rules: [{ id: 'prepend', prefixes: [], match: 'equals', action: 'prepend', summaryPrefixes: [], prepend: [64496], nextStep: 'terminate' }],
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId: 'site-a', outboundMapId: 'outbound' }]
    const result = assertCircuit(topology, 'b')
    expect(routes(result).find((route) => route.connectionId === 'azure-a')?.asPath).toEqual([12076, 65020, 64496, 65010])
  })

  it('uses the more-specific circuit despite aggregate weight (model regression, not live LPM qualification)', () => {
    const topology = dualExpressRouteTopology()
    topology.sites[0].prefixes.push('172.31.100.128/25')
    topology.erLinks.find((link) => link.id === 'azure-a')!.weight = 200
    topology.erLinks.find((link) => link.id === 'site-a')!.advertisedPrefixes = [prefix]
    const result = assertCircuit(topology, 'a')
    expect(lookupSubnetEffectiveRoute(result.subnetTables.workload, '172.31.100.129')).toMatchObject({
      prefix: '172.31.100.128/25', connectionId: 'azure-b',
    })
    const flow = traceAzNetFlow(topology, result, source, '172.31.100.129')
    expect(flow.status).toBe('delivered')
    expect(flow.traversedEdgeIds).toEqual(expect.arrayContaining(['azure-b', 'site-b']))
  })

  it.each([-1, 0.5, 32001])('rejects invalid connection weight %s', (weight) => {
    const topology = dualExpressRouteTopology()
    topology.erLinks[0].weight = weight
    expect(() => parseAzNetTopology(topology)).toThrow('ER routing weight must be an integer from 0 to 32000')
  })
})

describe('classic cross-hub ExpressRoute forwarding', () => {
  const source = { kind: 'subnet', vnetId: 'vnet-spoke-a', subnetId: 'sub-spoke-a-work' } as const
  const destination = { kind: 'subnet', vnetId: 'vnet-spoke-b', subnetId: 'sub-spoke-b-work' } as const
  function crossHubTopology(firewallPrefix?: 'exact' | 'summary'): AzNetTopology {
    const topology = JSON.parse(readFileSync(resolve('samples', 'azure-net', 'uc9-expressroute-hairpin-two-vnets.json'), 'utf8')) as AzNetTopology
    topology.name = 'Synthetic classic cross-hub ER forwarding regression'
    topology.sites = []
    topology.erLinks = topology.erLinks.filter((link) => link.targetKind !== 'site')
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings.push({
      id: 'peer-hubs', name: 'Global hub peering', vnetAId: 'vnet-hub-a', vnetBId: 'vnet-hub-b',
      enabled: true, aToB: { ...flags }, bToA: { ...flags },
    })
    for (const [side, local, remote] of [['a', 100, 201], ['b', 200, 101]] as const) {
      const hub = topology.vnets.find((vnet) => vnet.id === `vnet-hub-${side}`)!
      const spoke = topology.vnets.find((vnet) => vnet.id === `vnet-spoke-${side}`)!
      hub.subnets.push({ id: `fw-sub-${side}`, name: 'AzureFirewallSubnet', prefix: `10.${local}.2.0/26` })
      hub.appliances.push({
        id: `fw-${side}`, name: `Firewall ${side}`, kind: 'azure-firewall', subnetId: `fw-sub-${side}`,
        privateIp: `10.${local}.2.4`, enableIpForwarding: true, inspectsTraffic: true, advertisedPrefixes: [], staticRoutes: [],
      })
      spoke.subnets[0].routeTableId = `spoke-rt-${side}`
      hub.subnets[0].routeTableId = `gateway-rt-${side}`
      topology.udrTables.push({
        id: `spoke-rt-${side}`, name: `Spoke ${side} outbound`, disableBgpRoutePropagation: true,
        routes: [{ id: `spoke-udr-${side}`, name: 'Remote spoke via local firewall', prefix: `10.${remote}.0.0/16`,
          nextHopType: 'VirtualAppliance', nextHopIp: `10.${local}.2.4`, enabled: true }],
      }, {
        id: `gateway-rt-${side}`, name: `Gateway ${side} inspection`, disableBgpRoutePropagation: false,
        routes: [{ id: `gateway-udr-${side}`, name: 'Local spoke via local firewall', prefix: spoke.prefixes[0],
          nextHopType: 'VirtualAppliance', nextHopIp: `10.${local}.2.4`, enabled: true }],
      })
      if (firewallPrefix) {
        hub.subnets.find((subnet) => subnet.id === `fw-sub-${side}`)!.routeTableId = `fw-rt-${side}`
        topology.udrTables.push({
          id: `fw-rt-${side}`, name: `Firewall ${side} outbound`, disableBgpRoutePropagation: false,
          routes: [{ id: `fw-udr-${side}`, name: 'Remote spoke via remote firewall',
            prefix: firewallPrefix === 'exact' ? `10.${remote}.0.0/16` : '10.0.0.0/8',
            nextHopType: 'VirtualAppliance', nextHopIp: side === 'a' ? '10.200.2.4' : '10.100.2.4', enabled: true }],
        })
      }
    }
    expect(validateAzNetTopology(topology)).toEqual([])
    return topology
  }
  function trace(topology: AzNetTopology) {
    const simulation = simulateAzNet(topology)
    return { simulation, pair: traceAzNetPair(topology, simulation, source, '10.101.1.4', destination, '10.201.1.4') }
  }

  it.each([undefined, 'summary'] as const)('uses the MSEE in both directions with %s firewall UDRs', (prefix) => {
    const { simulation, pair } = trace(crossHubTopology(prefix))
    for (const [side, remote, flow, appliances] of [
      ['a', '10.201.1.4', pair.forward, ['fw-a', 'fw-b']],
      ['b', '10.101.1.4', pair.reverse, ['fw-b', 'fw-a']],
    ] as const) {
      expect(lookupSubnetEffectiveRoute(simulation.subnetTables[`fw-sub-${side}`], remote)).toMatchObject({
        prefix: side === 'a' ? '10.201.0.0/16' : '10.101.0.0/16', nextHopType: 'VirtualNetworkGateway',
      })
      expect(flow.status).toBe('delivered')
      expect(flow.traversedApplianceIds).toEqual(appliances)
      expect(flow.hops.filter((hop) => hop.nodeKind === 'vnet-gateway').map((hop) => hop.nodeId))
        .toEqual(side === 'a' ? ['ergw-hub-b'] : ['ergw-hub-a'])
      expect(flow.hops).toContainEqual(expect.objectContaining({
        nodeKind: 'er-location',
        expressRouteGateway: { gatewayId: `ergw-hub-${side}`, dataPath: 'bypassed' },
      }))
      expect(flow.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(true)
      expect(flow.traversedEdgeIds).not.toContain('peer-hubs')
    }
  })

  it('uses the UDR-selected remote firewall, not the first appliance in its hub', () => {
    const topology = crossHubTopology('exact')
    for (const hub of topology.vnets.filter((vnet) => vnet.appliances.length)) {
      hub.appliances.unshift({ ...hub.appliances[0], id: `unused-${hub.id}`, name: 'Unselected appliance',
        kind: 'nva-vm', privateIp: hub.id === 'vnet-hub-a' ? '10.100.2.5' : '10.200.2.5' })
    }
    const { pair } = trace(topology)
    for (const flow of [pair.forward, pair.reverse]) {
      expect(flow.status).toBe('delivered')
      expect(flow.traversedEdgeIds).toContain('peer-hubs')
      expect(flow.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(false)
    }
    expect(pair.forward.traversedApplianceIds).toEqual(['fw-a', 'fw-b'])
    expect(pair.reverse.traversedApplianceIds).toEqual(['fw-b', 'fw-a'])
  })

  it('drops at an unresolved firewall-subnet next hop without falling back to ER', () => {
    const topology = crossHubTopology('exact')
    topology.udrTables.find((table) => table.id === 'fw-rt-a')!.routes[0].nextHopIp = '10.200.2.69'
    const { simulation, pair } = trace(topology)
    expect(pair.forward.status).toBe('dropped-no-route')
    expect(pair.forward.summaryReason).toContain('10.200.2.69')
    expect(pair.forward.hops.at(-1)).toMatchObject({
      action: 'dropped', matchedRoute: { source: 'User', nextHopIp: '10.200.2.69' },
    })
    expect(pair.forward.traversedEdgeIds).not.toContain('peer-hubs')
    expect(pair.forward.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(false)
    expect(pair.reverse.status).toBe('delivered')
    expect(runAzNetStaticDiagnostics(topology, simulation)).toContainEqual(expect.objectContaining({
      category: 'udr-next-hop-unresolved', severity: 'error', subnetId: 'fw-sub-a',
      summary: expect.stringContaining('10.200.2.69'),
    }))
  })

  it('warns about a bad spoke default even when more-specific BGP bypasses it and the firewall', () => {
    const topology = crossHubTopology('exact')
    const table = topology.udrTables.find((table) => table.id === 'spoke-rt-b')!
    table.disableBgpRoutePropagation = false
    table.routes[0].prefix = '0.0.0.0/0'
    table.routes[0].nextHopIp = '10.200.2.69'
    let result = trace(topology)
    expect(result.pair.reverse.status).toBe('delivered')
    expect(result.pair.reverse.traversedApplianceIds).not.toContain('fw-b')
    expect(result.pair.reverse.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(true)
    expect(runAzNetStaticDiagnostics(topology, result.simulation)).toContainEqual(expect.objectContaining({
      category: 'udr-next-hop-unresolved', subnetId: 'sub-spoke-b-work',
    }))
    table.disableBgpRoutePropagation = true
    result = trace(topology)
    expect(result.pair.reverse.status).toBe('dropped-no-route')
    expect(result.pair.reverse.summaryReason).toContain('10.200.2.69')
    expect(result.pair.reverse.traversedEdgeIds).toEqual([])
    table.routes[0].enabled = false
    expect(runAzNetStaticDiagnostics(topology, simulateAzNet(topology))
      .some((finding) => finding.category === 'udr-next-hop-unresolved')).toBe(false)
  })

  it('groups a shared-table next-hop error while retaining each affected subnet', () => {
    const topology = crossHubTopology('exact')
    const spoke = topology.vnets.find((vnet) => vnet.id === 'vnet-spoke-a')!
    spoke.subnets.push({ id: 'second-work', name: 'Second workload', prefix: '10.101.2.0/24', routeTableId: 'spoke-rt-a' })
    const table = topology.udrTables.find((table) => table.id === 'spoke-rt-a')!
    table.routes[0].nextHopIp = '10.100.2.69'
    const findings = groupAzNetFindings(runAzNetStaticDiagnostics(topology, simulateAzNet(topology)))
      .filter((finding) => finding.category === 'udr-next-hop-unresolved')
    expect(findings).toHaveLength(1)
    expect(findings[0].occurrences?.map((entry) => entry.subnetId)).toEqual(['sub-spoke-a-work', 'second-work'])
    table.routes[0].nextHopIp = '10.100.2.4'
    expect(runAzNetStaticDiagnostics(topology, simulateAzNet(topology))
      .some((finding) => finding.category === 'udr-next-hop-unresolved')).toBe(false)
  })

  it('does not invent cross-hub transit when no remote-spoke route is learned', () => {
    const topology = crossHubTopology()
    topology.erLinks = []
    const { pair } = trace(topology)
    for (const flow of [pair.forward, pair.reverse]) {
      expect(flow.status).toBe('dropped-no-route')
      expect(flow.traversedEdgeIds).not.toContain('peer-hubs')
      expect(flow.traversedApplianceIds).toHaveLength(1)
    }
  })

  it('selects the return route independently when only one firewall has a peering UDR', () => {
    const topology = crossHubTopology('exact')
    topology.udrTables.find((table) => table.id === 'fw-rt-b')!.routes = []
    const { pair } = trace(topology)
    expect(pair.forward.status).toBe('delivered')
    expect(pair.forward.traversedEdgeIds).toContain('peer-hubs')
    expect(pair.forward.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(false)
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.reverse.traversedEdgeIds).not.toContain('peer-hubs')
    expect(pair.reverse.hops.some((hop) => hop.nodeKind === 'er-location')).toBe(true)
  })

  it.each(['allowVirtualNetworkAccess', 'allowForwardedTraffic'] as const)('enforces %s on an explicitly routed hub crossing', (flag) => {
    const topology = crossHubTopology('exact')
    topology.vnetPeerings.find((peering) => peering.id === 'peer-hubs')!.bToA[flag] = false
    const { pair } = trace(topology)
    expect(pair.forward.status).not.toBe('delivered')
    expect(pair.forward.traversedApplianceIds).toEqual(['fw-a'])
  })
})

describe('AzNetSim VNet Engine & Diagnostics', () => {
  function transitTopology(transport: 'ExpressRoute' | 'Vpn' = 'ExpressRoute'): AzNetTopology {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [
      {
        id: 'hub', name: 'Hub', role: 'hub', region: 'West Europe', prefixes: ['10.0.0.0/16'],
        subnets: [{ id: 'gateway', name: 'GatewaySubnet', prefix: '10.0.255.0/27' }],
        gateways: [{ id: 'gw', name: 'Gateway', kind: transport, asn: 65515, enabled: true, bgpEnabled: true }],
        appliances: [],
      },
      {
        id: 'spoke', name: 'Spoke', role: 'spoke', region: 'West Europe', prefixes: ['10.1.0.0/16'],
        subnets: [{ id: 'work', name: 'Workload', prefix: '10.1.1.0/24' }],
        gateways: [], appliances: [],
      },
    ]
    topology.vnetPeerings = [{
      id: 'peer', name: 'Hub-Spoke', enabled: true, vnetAId: 'hub', vnetBId: 'spoke',
      aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: true, useRemoteGateways: false },
      bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: true },
    }]
    topology.sites = [{ id: 'site', name: 'On-prem', asn: 65001, prefixes: ['172.16.0.0/24'] }]
    if (transport === 'ExpressRoute') {
      topology.erLocations = [{ id: 'er', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Standard' }]
      topology.erLinks = [
        { id: 'er-gw', name: 'Gateway circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'gw', enabled: true },
        { id: 'er-site', name: 'Site circuit', locationId: 'er', targetKind: 'site', targetId: 'site', enabled: true },
      ]
    } else {
      topology.vpnConnections = [{ id: 'vpn', name: 'S2S', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'gw', bgpEnabled: true, enabled: true }]
    }
    return topology
  }

  const expectedPair = { scope: 'pair', sourceKey: 'subnet:spoke:work', destinationKey: 'site:site:172.16.0.0/24' } as const

  it.each(['local', 'remote'] as const)('bypasses the ER gateway for %s Azure egress but retains inbound traversal and control-plane dependencies', (scope) => {
    const topology = transitTopology()
    topology.vnets[0].subnets.push({ id: 'local-work', name: 'Local workload', prefix: '10.0.1.0/24' })
    const source = scope === 'local'
      ? { kind: 'subnet', vnetId: 'hub', subnetId: 'local-work' } as const
      : { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' } as const
    const address = scope === 'local' ? '10.0.1.4' : '10.1.1.4'
    const simulation = simulateAzNet(topology)
    const pair = traceAzNetPair(topology, simulation, source, address, { kind: 'site', siteId: 'site' }, '172.16.0.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.forward.hops.some((hop) => hop.nodeKind === 'vnet-gateway')).toBe(false)
    expect(pair.forward.hops).toContainEqual(expect.objectContaining({
      nodeKind: 'er-location', nodeId: 'er', edgeId: 'er-gw',
      expressRouteGateway: { gatewayId: 'gw', dataPath: 'bypassed' },
      detail: expect.stringContaining('not inbound FastPath'),
    }))
    expect(pair.forward.traversedEdgeIds).toEqual(expect.arrayContaining(['er-gw', 'er-site']))
    expect(pair.reverse.hops).toContainEqual(expect.objectContaining({ nodeKind: 'vnet-gateway', nodeId: 'gw', action: 'gateway-transit' }))
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables[source.subnetId], '172.16.0.4'))
      .toMatchObject({ nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'gw' })
    if (scope === 'remote') {
      expect(pair.forward.traversedEdgeIds).toContain('peer')
      topology.vnetPeerings[0].aToB.allowGatewayTransit = false
      topology.vnetPeerings[0].bToA.useRemoteGateways = false
      expect(traceAzNetFlow(topology, simulateAzNet(topology), source, '172.16.0.4', { sourceAddress: address }).status).not.toBe('delivered')
    }
    topology.vnets[0].gateways[0].enabled = false
    expect(traceAzNetFlow(topology, simulateAzNet(topology), source, '172.16.0.4', { sourceAddress: address }).status).not.toBe('delivered')
  })

  it('distinguishes an original Private Endpoint return address from ordinary egress in the same subnet and unknown sources', () => {
    const topology = transitTopology()
    topology.vnets[1].subnets[0].privateEndpoints = [{ id: 'pe', name: 'Private service', ipAddress: '10.1.1.5', serviceName: 'Storage' }]
    const source = { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' } as const
    const simulation = simulateAzNet(topology)
    for (const [sourceAddress, dataPath] of [
      ['10.1.1.4', 'bypassed'], ['10.1.1.5', 'traversed'], [undefined, 'not-assessed'], ['10.9.1.4', 'not-assessed'],
    ] as const) {
      const trace = traceAzNetFlow(topology, simulation, source, '172.16.0.4', { sourceAddress })
      expect(trace.status).toBe('delivered')
      expect(trace.hops.find((hop) => hop.edgeId === 'er-gw')).toMatchObject({
        nodeKind: dataPath === 'bypassed' ? 'er-location' : 'vnet-gateway',
        expressRouteGateway: { gatewayId: 'gw', dataPath },
      })
    }
    const pair = traceAzNetPair(topology, simulation, { kind: 'site', siteId: 'site' }, '172.16.0.4', source, '10.1.1.5')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.forward.hops).toContainEqual(expect.objectContaining({ nodeKind: 'vnet-gateway', nodeId: 'gw' }))
    expect(pair.reverse.hops).toContainEqual(expect.objectContaining({
      nodeKind: 'vnet-gateway', nodeId: 'gw', action: 'gateway-transit',
      expressRouteGateway: { gatewayId: 'gw', dataPath: 'traversed' },
    }))
  })

  it('diagnoses imported multiple remote gateway peerings without choosing a provider', () => {
    const topology = transitTopology()
    topology.vnets.push({ ...structuredClone(topology.vnets[0]), id: 'second', name: 'Second hub',
      prefixes: ['10.2.0.0/16'], subnets: [], gateways: [] })
    topology.vnetPeerings.push({ ...structuredClone(topology.vnetPeerings[0]), id: 'second-peer',
      name: 'Second peering', vnetAId: 'spoke', vnetBId: 'second', enabled: false,
      aToB: { ...topology.vnetPeerings[0].bToA }, bToA: { ...topology.vnetPeerings[0].aToB } })
    const imported = parseAzNetJson(JSON.stringify(topology))
    expect(validateAzNetTopology(imported).join(' ')).toContain('Only one peering per VNet')
    const findings = runAzNetDiagnostics(imported, simulateAzNet(imported))
      .filter((finding) => finding.category === 'multiple-remote-gateway-peerings')
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ severity: 'error', vnetId: 'spoke' })
    expect(findings[0].summary).toContain('Second peering')
    expect(imported.vnetPeerings.map((peering) => [peering.aToB.useRemoteGateways, peering.bToA.useRemoteGateways]))
      .toEqual([[false, true], [true, false]])
  })

  it('keeps stable unique receiving ER identities through tie, withdrawal and restored tie', () => {
    const topology = transitTopology()
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
    const second = structuredClone(topology.vnets[0])
    Object.assign(second, { id: 'second', name: 'Second hub', prefixes: ['10.2.0.0/16'],
      subnets: [{ id: 'second-gateway', name: 'GatewaySubnet', prefix: '10.2.255.0/27' }] })
    second.gateways[0].id = 'second-gw'
    topology.vnets.push(second)
    topology.erLinks.push({ ...topology.erLinks[0], id: 'second-er', targetId: 'second-gw' })
    const received = () => simulateAzNet(topology).siteRibs.site.filter((route) => route.prefix === '10.0.0.0/8')
    const tied = received()
    expect(tied).toHaveLength(2)
    expect(new Set(tied.map((route) => route.id)).size).toBe(2)
    expect(tied.every((route) => route.preferred && route.connectionId === 'er-site')).toBe(true)
    topology.erLinks[2].enabled = false
    const single = received()
    expect(single).toHaveLength(1)
    expect(tied.map((route) => route.id)).toContain(single[0].id)
    topology.erLinks[2].enabled = true
    expect(received().map((route) => route.id)).toEqual(tied.map((route) => route.id))
  })

  it.each([
    ['ExpressRoute', true, false], ['ExpressRoute', false, false],
    ['Vpn', true, false], ['Vpn', false, false],
    ['ExpressRoute', true, true], ['ExpressRoute', false, true],
    ['Vpn', true, true], ['Vpn', false, true],
  ] as const)('rejects remote gateway transit with a local %s gateway (enabled=%s, reversed=%s)', (kind, enabled, reversed) => {
    const topology = transitTopology()
    const spoke = topology.vnets[1]
    spoke.subnets.push({ id: 'local-gateway-subnet', name: 'GatewaySubnet', prefix: '10.1.255.0/27' })
    spoke.gateways.push({ id: 'local-gateway', name: 'Local gateway', kind, asn: 65515, enabled, bgpEnabled: true })
    if (reversed) {
      const peer = topology.vnetPeerings[0]
      Object.assign(peer, { vnetAId: peer.vnetBId, vnetBId: peer.vnetAId, aToB: peer.bToA, bToA: peer.aToB })
    }
    const imported = parseAzNetJson(JSON.stringify(topology))
    expect(validateAzNetTopology(imported)).toContainEqual(expect.stringContaining('has its own Virtual Network Gateway'))
    const activeRemoteRoute = (value: AzNetTopology) => simulateAzNet(value).subnetTables.work.routes
      .some((route) => route.active && route.prefix === '172.16.0.0/24')
    expect(activeRemoteRoute(imported)).toBe(false)
    const simulation = simulateAzNet(imported)
    expect(traceAzNetFlow(imported, simulation, { kind: 'site', siteId: 'site' }, '10.1.1.4').status).not.toBe('delivered')
    imported.vnets[1].gateways = []
    expect(validateAzNetTopology(imported)).toEqual([])
    expect(activeRemoteRoute(imported)).toBe(true)
    expect(traceAzNetFlow(imported, simulateAzNet(imported), { kind: 'site', siteId: 'site' }, '10.1.1.4').status).toBe('delivered')
  })

  it('performs one prefix parse per active LPM row and does not cache mutable route-table state', () => {
    const table = simulateAzNet(transitTopology('Vpn')).subnetTables.work
    table.routes.reverse()
    const parse = vi.spyOn(addressPrimitives, 'cidr')
    try {
      const selected = lookupSubnetEffectiveRoute(table, '172.16.0.4')!
      expect(selected.source).toBe('VirtualNetworkGateway')
      expect(parse).toHaveBeenCalledTimes(table.routes.filter(route => route.active).length)
      selected.active = false
      expect(lookupSubnetEffectiveRoute(table, '172.16.0.4')?.id).not.toBe(selected.id)
    } finally {
      parse.mockRestore()
    }
  })

  it.each([false, true])('exports original per-VNet communities over classic ER and preserves alternatives and origin through site policy (ARS: %s)', (ars) => {
    const topology = transitTopology()
    if (ars) topology.vnets[0].routeServer = {
      id: 'ars', name: 'Route Server', enabled: true, branchToBranchTraffic: false, hubRoutingPreference: 'ExpressRoute', peerApplianceIds: [],
    }
    topology.vnets[0].bgpCommunities = { virtualNetworkCommunity: '12076:20001' }
    topology.vnets[1].bgpCommunities = { virtualNetworkCommunity: '12076:20002', regionalCommunity: '12076:50004' }
    topology.vnets[0].gateways.push({ ...topology.vnets[0].gateways[0], id: 'alternate' })
    topology.erLinks.push({ ...topology.erLinks[0], id: 'alternate-link', targetId: 'alternate', weight: 1 })
    let result = simulateAzNet(topology)
    const spokeRoutes = result.erLocationRibs.er.filter((route) => route.prefix === '10.1.0.0/16')
    expect(spokeRoutes).toHaveLength(2)
    expect(spokeRoutes.filter((route) => route.preferred)).toHaveLength(1)
    for (const route of spokeRoutes) {
      expect(route.communities).toEqual(['12076:20002', '12076:50004'])
      expect(route.vnetCommunityOrigin).toEqual({ vnetId: 'spoke', ...topology.vnets[1].bgpCommunities })
      expect(route.sourceVnetId).toBe('spoke')
    }
    expect(result.siteRibs.site.find((route) => route.prefix === '10.0.0.0/16')?.communities).toEqual(['12076:20001'])
    topology.routeMaps = [{
      id: 'community-policy', name: 'Community policy', siteId: 'site', rules: [{
        id: 'tag', prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate',
        matchConditions: [{ property: 'community', match: 'contains', values: ['12076:20002'] }],
        modifications: [
          { property: 'community', action: 'remove', values: ['12076:20002'] },
          { property: 'community', action: 'add', values: ['65001:281'] },
        ],
      }],
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId: 'er-site', inboundMapId: 'community-policy' }]
    result = simulateAzNet(topology)
    const received = result.siteRibs.site.find((route) => route.prefix === '10.1.0.0/16')!
    expect(received.communities).toEqual(['12076:50004', '65001:281'])
    expect(received.vnetCommunityOrigin).toEqual({ vnetId: 'spoke', ...topology.vnets[1].bgpCommunities })
    expect(received.routeMapTrace?.join(' ')).toContain('Community policy')
    expect(result.siteRibs.site.find((route) => route.prefix === '10.0.0.0/16')?.communities).toEqual(['12076:20001'])
  })

  it('does not inject VNet communities into VPN or gateway summaries', () => {
    const vpn = transitTopology('Vpn')
    vpn.vnets[0].bgpCommunities = vpn.vnets[1].bgpCommunities = { virtualNetworkCommunity: '12076:20001' }
    const result = simulateAzNet(vpn)
    expect(result.siteRibs.site.filter((route) => route.originProtocol === 'VPN').length).toBeGreaterThan(0)
    expect(result.siteRibs.site.every((route) => !route.communities?.length)).toBe(true)
    expect(result.warnings.join(' ')).toContain('not Virtual WAN')
    const er = transitTopology()
    er.vnets[0].bgpCommunities = { virtualNetworkCommunity: '12076:20001' }
    er.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/15']
    expect(simulateAzNet(er).siteRibs.site.find((route) => route.prefix === '10.0.0.0/15')?.communities?.length ?? 0).toBe(0)
  })

  it('keeps VNet configuration separate from explicit VWAN route-map tagging', () => {
    const topology = transitTopology()
    topology.vnets = [topology.vnets[1]]
    topology.vnetPeerings = []
    topology.vnets[0].bgpCommunities = { virtualNetworkCommunity: '12076:20002' }
    topology.vnets[0].vwanHubAttachment = { hubId: 'virtual-hub', enabled: true }
    topology.vwanHubs = [{ id: 'virtual-hub', name: 'Virtual Hub', region: 'West Europe', preference: 'ExpressRoute',
      routingIntent: { private: false, internet: false } }]
    topology.erLinks[0] = { ...topology.erLinks[0], targetKind: 'vwan-hub', targetId: 'virtual-hub' }
    let result = simulateAzNet(topology)
    const original = result.siteRibs.site.find((route) => route.prefix === '10.1.0.0/16')!
    expect(original).toBeDefined()
    expect(original.communities?.length ?? 0).toBe(0)
    topology.routeMaps = [{
      id: 'tag-map', name: 'Explicit hub tagging', hubId: 'virtual-hub', rules: [{
        id: 'tag', prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate',
        modifications: [{ property: 'community', action: 'add', values: ['65001:281'] }],
      }],
    }]
    topology.vwanHubs[0].routeMapAssignments = [{ connectionId: 'spoke', inboundMapId: 'tag-map' }]
    result = simulateAzNet(topology)
    const tagged = result.siteRibs.site.find((route) => route.prefix === '10.1.0.0/16')!
    expect(tagged.communities).toEqual(['65001:281'])
    expect(tagged.vnetCommunityOrigin).toBeUndefined()
    expect(tagged.routeMapTrace?.join(' ')).toContain('Explicit hub tagging')
  })

  it('totally admits bounded v2 shapes and rejects malformed, duplicate and dangling inputs', () => {
    const valid = transitTopology()
    const bad: unknown[] = [null, [], 42, { ...valid, vnets: [null] }, { ...valid, siteLinks: undefined },
      { ...valid, vnetPeerings: [{ ...valid.vnetPeerings[0], aToB: null }] },
      { ...valid, sites: [{ ...valid.sites[0], asn: '65001' }] },
      { ...valid, erLinks: [{ ...valid.erLinks[0], targetKind: 'mystery' }] },
      { ...valid, vnets: [...valid.vnets, valid.vnets[0]] },
      { ...valid, erLinks: [{ ...valid.erLinks[0], targetId: 'missing' }] },
      { ...valid, name: 'x'.repeat(4097) },
      { ...valid, sites: [{ ...valid.sites[0], prefixes: Array(4097).fill('10.0.0.0/24') }] },
      { ...valid, extension: Array(130).fill('x'.repeat(16_384)) },
      { ...valid, extension: Array.from({ length: 30 }, () => Array(4096).fill(null)) },
      { ...valid, vnets: [{ ...valid.vnets[0], x: Infinity }] },
      { ...valid, udrTables: [{ id: 'table', name: 'Table', disableBgpRoutePropagation: false }] },
      { ...valid, sites: [{ ...valid.sites[0], routeMapAssignments: [{ connectionId: 'missing' }] }] },
    ]
    for (const candidate of bad) {
      expect(() => parseAzNetTopology(candidate)).toThrow()
      expect(() => validateAzNetTopology(candidate)).not.toThrow()
      expect(validateAzNetTopology(candidate).length).toBeGreaterThan(0)
    }
    expect(() => parseAzNetJson(' '.repeat(AZNET_MAX_JSON_LENGTH + 1))).toThrow('8 MB')
    const incomplete = structuredClone(valid)
    incomplete.vnets[1].subnets[0].prefix = ''
    expect(parseAzNetTopology(incomplete)).toEqual(incomplete)
    expect(validateAzNetTopology(incomplete).join(' ')).toContain('invalid CIDR')
    const extended = { ...valid, futureObservation: { status: 'new-status', routes: [] } }
    expect(parseAzNetTopology(extended)).toEqual(extended)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })

  it('preserves unreadable workspace and snapshot originals without writing during admission', () => {
    const raw = '{ damaged workspace'
    const loaded = loadAzWorkspace({ getItem: () => raw }, '#s=not-valid-json')
    expect(loaded.topology).toEqual(createEmptyAzNetTopology())
    expect(loaded.recovery.map((r) => r.raw)).toEqual([raw, '#s=not-valid-json'])
    const inaccessible = loadAzWorkspace({ getItem: () => { throw new Error('Access denied') } }, '')
    expect(inaccessible.recovery[0].message).toContain('Access denied')
    const restored = loadAzWorkspace({ getItem: (key) => key === AZNET_STORAGE_KEY ? JSON.stringify({ topology: transitTopology() }) : null }, '')
    expect(restored.topology).toEqual(transitTopology())
    expect(restored.recovery).toEqual([])
  })

  it('keeps canonical routing output identical on small fixtures and rebinds duplicate and changed names', () => {
    const advanced = arsTopology()
    const ars = advanced.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    ars.routeMaps![0].rules[0] = { ...ars.routeMaps![0].rules[0], action: 'permit',
      matchConditions: [{ property: 'asPath', match: 'contains', values: ['65010'] }],
      modifications: [{ property: 'community', action: 'add', values: ['65001:9'] }] }
    advanced.vnets[0].appliances[0].advertisedRouteAttributes = [{ prefix: '192.168.10.0/24', asPath: [64501], communities: ['65001:1'] }]
    sitePolicy(advanced, 'vpn', 'inboundMapId', [{ action: 'prepend', prepend: [65001] }])
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(advanced)))).toEqual(advanced)
    for (const original of [transitTopology(), advanced, remoteArsTopology(), ...AZURE_NET_SAMPLES.map((s) => s.topology)]) {
      const { routing, names } = azRoutingInput(original)
      const rawSim = simulateAzNet(routing)
      const sim = simulateAzNet(original)
      expect(azDisplayResult(rawSim, names)).toEqual(sim)
      const request = { scope: 'landscape' as const }
      expect(azDisplayResult(analyzeAzNetConnectivity(routing, rawSim, request), names))
        .toEqual(analyzeAzNetConnectivity(original, sim, request))
      expect(azDisplayResult(runAzNetDiagnostics(routing, rawSim, { includePairAnalysis: false }), names))
        .toEqual(runAzNetDiagnostics(original, sim, { includePairAnalysis: false }))
    }
    const original = transitTopology()
    original.vnets[0].name = 'Duplicate name'
    original.vnets[1].name = 'Duplicate name'
    const before = azRoutingInput(original)
    const cachedSimulation = simulateAzNet(before.routing)
    const cachedPair = traceAzNetPair(before.routing, cachedSimulation,
      { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '10.1.1.4', { kind: 'site', siteId: 'site' }, '172.16.0.4')
    original.vnets[1].name = 'Renamed workload'
    original.vnets[1].x = 800
    original.vnets[1].label = 'Decoration'
    const after = azRoutingInput(original)
    expect(after.revision).toBe(before.revision)
    expect(azDisplayResult(cachedSimulation, after.names)).toEqual(simulateAzNet(original))
    expect(azDisplayResult(cachedPair, after.names)).toEqual(traceAzNetPair(original, simulateAzNet(original),
      { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '10.1.1.4', { kind: 'site', siteId: 'site' }, '172.16.0.4'))
    const budget = { maxMillis: 10_000 }
    const cachedFailure = analyzeAzResilience(before.routing, budget, validateAzNetTopology(original))
    expect(azDisplayResult(cachedFailure, after.names)).toEqual(analyzeAzResilience(original, budget))
  })

  it('invalidates every representative routing-sensitive edit, not just collection identity', () => {
    const base = transitTopology()
    const revision = azRoutingInput(base).revision
    const edits: ((t: AzNetTopology) => void)[] = [
      (t) => { t.vnets[0].region = 'eastus' },
      (t) => { t.vnetPeerings[0].enabled = false },
      (t) => { t.erLinks[0].targetId = 'another-gateway' },
      (t) => { t.vnets[0].subnets[0].name = 'renamed-infrastructure' },
      (t) => { t.vnets[1].subnets[0].name = 'AzureFirewallSubnet' },
      (t) => { delete t.erLocations[0].peeringLocation; t.erLocations[0].name = 'London' },
      (t) => { t.vpnConnections.push({ id: 'vpn', name: 'VPN', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'gw', enabled: true, bgpEnabled: false, staticPrefixes: ['10.0.0.0/8'] }) },
      (t) => { t.routeMaps = [{ id: 'policy', name: 'Policy', siteId: 'site', rules: [{ id: 'rule', prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate', modifications: [{ property: 'community', action: 'add', values: ['65001:9'] }] }] }] },
    ]
    for (const edit of edits) {
      const next = structuredClone(base); edit(next)
      expect(azRoutingInput(next).revision).not.toBe(revision)
    }
  })

  function coexistenceTopology() {
    const topology = transitTopology()
    topology.vnets[0].subnets.push({ id: 'firewall', name: 'AzureFirewallSubnet', prefix: '10.0.1.0/26' })
    topology.vnets[0].gateways.unshift({
      id: 'vpn-gw', name: 'VPN gateway', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true,
    })
    topology.vpnConnections = [{
      id: 'vpn', name: 'VPN backup', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'vpn-gw', enabled: true, bgpEnabled: true,
    }]
    topology.sites[0].asn = 65010
    topology.sites[0].prefixes = ['172.16.10.0/24']
    return topology
  }

  it('prefers coexisting ER over a shorter VPN path without ARS for local and gateway-transit subnets', () => {
    const topology = coexistenceTopology()
    const result = simulateAzNet(topology)
    for (const id of ['firewall', 'work']) {
      const routes = result.subnetTables[id].routes.filter((route) => route.prefix === '172.16.10.0/24')
      expect(routes.find((route) => route.nextHopResourceId === 'gw')).toMatchObject({ active: true, asPath: [12076, 65010] })
      expect(routes.find((route) => route.nextHopResourceId === 'vpn-gw')).toMatchObject({ active: false, asPath: [65010], controlPlaneAlternative: true })
      expect(routes.find((route) => route.nextHopResourceId === 'gw')?.controlPlaneAlternative).not.toBe(true)
    }
    const trace = traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'hub', subnetId: 'firewall' }, '172.16.10.4')
    expect(trace.status).toBe('delivered')
    expect(trace.traversedEdgeIds).toContain('er-gw')
    expect(trace.traversedEdgeIds).not.toContain('vpn')
  })

  it('keeps VPN failover, more-specific VPN routes and same-prefix UDR overrides with coexisting gateways', () => {
    const topology = coexistenceTopology()
    topology.vpnConnections[0].staticPrefixes = ['172.16.10.0/25']
    topology.vpnConnections[0].bgpEnabled = false
    let result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.nextHopResourceId).toBe('vpn-gw')
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.200')?.nextHopResourceId).toBe('gw')
    topology.vpnConnections[0].bgpEnabled = true
    topology.erLinks.find((link) => link.id === 'er-gw')!.enabled = false
    result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.nextHopResourceId).toBe('vpn-gw')
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.controlPlaneAlternative).not.toBe(true)
    topology.erLinks.find((link) => link.id === 'er-gw')!.enabled = true
    result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.nextHopResourceId).toBe('gw')
    topology.udrTables = [{
      id: 'override', name: 'Explicit override', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop', name: 'Drop site', prefix: '172.16.10.0/24', nextHopType: 'None', enabled: true }],
    }]
    topology.vnets[0].subnets.find((subnet) => subnet.id === 'firewall')!.routeTableId = 'override'
    result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')).toMatchObject({ source: 'User', nextHopType: 'None' })
    expect(result.subnetTables.firewall.routes.find(route => route.prefix === '172.16.10.0/24' && route.nextHopResourceId === 'gw'))
      .toMatchObject({ active: false, controlPlaneAlternative: undefined, suppressedReason: expect.stringContaining('User') })
    expect(result.subnetTables.firewall.routes.find(route => route.prefix === '172.16.10.0/24' && route.nextHopResourceId === 'vpn-gw'))
      .toMatchObject({ active: false, controlPlaneAlternative: true })
  })

  it('retains explicit ARS preference and restores ER coexistence preference when ARS is disabled', () => {
    const topology = coexistenceTopology()
    topology.vnets[0].gateways[0].activeActive = true
    topology.vnets[0].routeServer = {
      id: 'ars', name: 'ARS', enabled: true, branchToBranchTraffic: true, hubRoutingPreference: 'ASPath', peerApplianceIds: [],
    }
    let result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.nextHopResourceId).toBe('vpn-gw')
    topology.vnets[0].routeServer.enabled = false
    result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '172.16.10.4')?.nextHopResourceId).toBe('gw')
  })

  const coexistenceEvidence = JSON.parse(readFileSync(resolve('verification', 'issue-81-coexistence.json'), 'utf8')) as {
    cases: {
      name: string
      topology: AzNetTopology
      forwarding: Record<string, { transport: string }>
      native: Record<string, { prefix: string; asPath: number[]; origin?: string }[]>
    }[]
  }
  it.each(coexistenceEvidence.cases)('matches independent Azure coexistence forwarding and BGP evidence: $name', ({ topology, forwarding, native }) => {
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    const result = simulateAzNet(topology)
    for (const [address, observed] of Object.entries(forwarding)) {
      const route = lookupSubnetEffectiveRoute(result.subnetTables['dut-workload'], address)
      if (observed.transport === 'none') {
        expect(route?.nextHopType).toBe('None')
        expect(traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'dut', subnetId: 'dut-workload' }, address).status).toBe('dropped-blackhole')
      } else {
        expect(route?.nextHopResourceId).toBe(observed.transport === 'ER' ? 'dut-er' : 'dut-vpn')
      }
    }
    for (const [layer, gateway] of [['dut-er-learned', 'dut-er'], ['dut-vpn-learned', 'dut-vpn']] as const) {
      for (const observed of native[layer].filter((route) => route.origin === 'EBgp')) {
        expect(result.gatewayRibs[gateway].find((route) => route.prefix === observed.prefix)?.asPath).toEqual(observed.asPath)
      }
    }
    for (const observed of native['circuit-primary-routes']) {
      expect(result.erLocationRibs.circuit.find((route) => route.prefix === observed.prefix)?.asPath).toEqual(observed.asPath)
    }
  })

  it('discards withdrawn benchmark routes instead of sending them to Internet, while preserving explicit default steering', () => {
    const topology = coexistenceTopology()
    topology.sites[0].prefixes = ['198.18.81.0/24']
    let result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '198.18.81.1')?.nextHopResourceId).toBe('gw')
    topology.udrTables = [{ id: 'policy', name: 'Workload policy', disableBgpRoutePropagation: true, routes: [] }]
    topology.vnets[0].subnets.find((subnet) => subnet.id === 'firewall')!.routeTableId = 'policy'
    result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw.some((route) => route.prefix === '198.18.81.0/24')).toBe(true)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '198.18.81.1')).toMatchObject({
      prefix: '198.18.0.0/15', source: 'System', nextHopType: 'None',
    })
    expect(traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'hub', subnetId: 'firewall' }, '198.18.81.1').status).toBe('dropped-blackhole')
    topology.udrTables[0].routes = [{
      id: 'default', name: 'Explicit NVA default', prefix: '0.0.0.0/0',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.4', enabled: true,
    }]
    result = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(result.subnetTables.firewall, '198.18.81.1')).toMatchObject({
      prefix: '0.0.0.0/0', source: 'User', nextHopType: 'VirtualAppliance',
    })
  })

  function sitePolicy(topology: AzNetTopology, connectionId: string, direction: 'inboundMapId' | 'outboundMapId', rules: Partial<RouteMapRule>[]) {
    topology.routeMaps = [{
      id: 'site-map', name: 'Site policy', siteId: 'site',
      rules: rules.map((rule, index) => ({
        id: `policy-rule-${index}`, prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate', ...rule,
      })),
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId, [direction]: 'site-map' }]
  }

  function arsTopology(transport: 'ExpressRoute' | 'Vpn' = 'Vpn') {
    const topology = transitTopology(transport)
    const hub = topology.vnets[0]
    if (transport === 'Vpn') hub.gateways[0].activeActive = true
    hub.subnets.push({ id: 'nvas', name: 'NVAs', prefix: '10.0.2.0/24' })
    hub.appliances = ['one', 'two'].map((id, index) => ({
      id, name: `NVA ${id}`, kind: 'nva-vm', subnetId: 'nvas', privateIp: `10.0.2.${4 + index}`,
      asn: 65010 + index, bgpEnabled: true, enableIpForwarding: true, advertisedPrefixes: ['192.168.10.0/24'], staticRoutes: [],
    }))
    hub.routeServer = {
      id: 'ars', name: 'ARS', enabled: true, branchToBranchTraffic: true, hubRoutingPreference: 'ASPath', peerApplianceIds: ['one', 'two'],
      routeMaps: [{
        id: 'ars-map', name: 'ARS policy',
        rules: [{ id: 'ars-rule', prefixes: ['192.168.10.0/24'], match: 'equals', action: 'drop', summaryPrefixes: [], prepend: [], nextStep: 'terminate' }],
      }],
    }
    return topology
  }

  function protectedRouteTopology(source: 'ExpressRoute' | 'Vpn' | 'RouteServer') {
    const topology = source === 'RouteServer' ? arsTopology('ExpressRoute') : transitTopology(source)
    const prefixes = ['10.0.0.0/16', '10.0.128.0/17', '10.1.0.0/16', '10.1.128.0/17',
      '10.2.1.0/24', '10.2.2.0/24', '172.16.0.0/24']
    const hub = topology.vnets[0]
    // Summarization lets equal-prefix on-prem routes reach the ER RIB instead of matching its own exports.
    if (source === 'ExpressRoute') hub.summarizedGatewayPrefixes = ['10.0.0.0/8']
    hub.subnets.push({ id: 'firewall', name: 'AzureFirewallSubnet', prefix: '10.0.64.0/26' },
      { id: 'local-work', name: 'Local workload', prefix: '10.0.128.0/24' })
    topology.vnets[1].subnets[0].prefix = '10.1.128.0/24'
    if (source === 'RouteServer') {
      hub.appliances[0].advertisedPrefixes = prefixes
      hub.appliances[1].advertisedPrefixes = []
    } else {
      topology.sites[0].prefixes = prefixes
    }
    for (const [index, prefix] of ['10.2.1.0/24', '10.2.2.0/24'].entries()) {
      topology.vnets.push({ id: `remote-${index}`, name: `Non-peered remote ${index}`, role: 'spoke',
        region: 'West Europe', prefixes: [prefix], subnets: [], gateways: [], appliances: [] })
    }
    return topology
  }

  it.each(['local', 'remote'] as const)('preserves unresolved %s ARS ties without certifying representative symmetry', (scope) => {
    const topology = arsTopology()
    for (const app of topology.vnets[0].appliances) {
      app.advertisedPrefixes = ['172.16.0.0/25']
      app.inspectsTraffic = true
      topology.vpnConnections.push({
        id: `overlay-${app.id}`, name: `Overlay ${app.id}`, siteId: 'site',
        targetKind: 'appliance', targetId: app.id, enabled: true, bgpEnabled: false,
      })
    }
    const source = scope === 'local'
      ? { kind: 'subnet', vnetId: 'hub', subnetId: 'nvas' } as const
      : { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' } as const
    const sourceIp = scope === 'local' ? '10.0.2.10' : '10.1.1.4'
    const destination = { kind: 'site', siteId: 'site' } as const
    const simulation = simulateAzNet(topology)
    const routes = simulation.subnetTables[source.subnetId].routes
      .filter((route) => route.active && route.prefix === '172.16.0.0/25')
    expect(routes).toHaveLength(2)
    expect(routes.every((route) => route.bgpTie === 'unresolved')).toBe(true)
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables[source.subnetId], '172.16.0.4')?.bgpTie).toBe('unresolved')
    // A representative reply through the same NVA must not certify all tied selections.
    simulation.siteRibs.site = simulation.siteRibs.site.map((route) => route.preferred && route.prefix.startsWith('10.')
      ? { ...route, nextHopKind: 'appliance', nextHopId: 'one', nextHopName: 'NVA one', connectionId: 'overlay-one',
        tieSelection: undefined }
      : route)
    const pair = traceAzNetPair(topology, simulation, source, sourceIp, destination, '172.16.0.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.forward.traversedApplianceIds).toEqual(['one'])
    expect(pair.reverse.traversedApplianceIds).toEqual(['one'])
    expect(pair.forward.hops).toContainEqual(expect.objectContaining({ bgpTie: 'unresolved' }))
    expect(pair.forward.summaryReason).toContain('real selected path and return-path symmetry are not assessed')
    expect(pair.representativePaths).toBe(true)
    expect(pair.symmetricInspection).toBe(false)
    const reversed = traceAzNetPair(topology, simulation, destination, '172.16.0.4', source, sourceIp)
    expect(reversed.reverse.hops).toContainEqual(expect.objectContaining({ bgpTie: 'unresolved' }))
    expect(reversed.representativePaths).toBe(true)
    expect(reversed.symmetricInspection).toBe(false)
    expect(analyzeAzNetConnectivity(topology, simulation, {
      scope: 'pair', sourceKey: `subnet:${source.vnetId}:${source.subnetId}`, destinationKey: expectedPair.destinationKey,
    }).findings).toContainEqual(expect.objectContaining({
      category: 'routing-not-assessed', summary: expect.stringContaining('Equal-ranked BGP candidates'),
    }))

    topology.vnets[0].appliances[1].advertisedRouteAttributes = [{ prefix: '172.16.0.0/25', asPath: [65011] }]
    const preferred = simulateAzNet(topology)
    const selected = lookupSubnetEffectiveRoute(preferred.subnetTables[source.subnetId], '172.16.0.4')
    expect(selected).toMatchObject({ nextHopResourceId: 'one' })
    expect(selected?.bgpTie).toBeUndefined()
    expect(traceAzNetPair(topology, preferred, source, sourceIp, destination, '172.16.0.4').representativePaths).toBeUndefined()

    topology.udrTables.push({
      id: 'explicit', name: 'Explicit path', disableBgpRoutePropagation: false,
      routes: [{ id: 'route', name: 'Choose NVA', prefix: '172.16.0.0/25', enabled: true,
        nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4' }],
    })
    topology.vnets.find((vnet) => vnet.id === source.vnetId)!.subnets
      .find((subnet) => subnet.id === source.subnetId)!.routeTableId = 'explicit'
    topology.vnets[0].appliances[1].advertisedRouteAttributes = []
    const overridden = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(overridden.subnetTables[source.subnetId], '172.16.0.4')?.source).toBe('User')
    expect(traceAzNetPair(topology, overridden, source, sourceIp, destination, '172.16.0.4').representativePaths).toBeUndefined()
  })

  it.each(['ExpressRoute', 'Vpn', 'RouteServer'] as const)(
    'protects local and directly peered system routes from equal and more-specific %s BGP routes',
    (source) => {
      const topology = protectedRouteTopology(source)
      const simulation = simulateAzNet(topology)
      const table = simulation.subnetTables.firewall
      for (const [prefix, nextHopType, address] of [
        ['10.0.0.0/16', 'VnetLocal', '10.0.128.10'],
        ['10.1.0.0/16', 'VNetPeering', '10.1.128.10'],
      ]) {
        expect(table.routes).toContainEqual(expect.objectContaining({ prefix, source: 'System', nextHopType, active: true }))
        expect(lookupSubnetEffectiveRoute(table, address)).toMatchObject({ prefix, source: 'System', nextHopType })
        const flow = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'hub', subnetId: 'firewall' }, address)
        expect(flow.status).toBe('delivered')
        expect(flow.traversedApplianceIds).toEqual([])
        if (nextHopType === 'VNetPeering') expect(flow.hops.some((hop) => hop.edgeId === 'peer')).toBe(true)
      }
      for (const prefix of ['10.0.0.0/16', '10.0.128.0/17', '10.1.0.0/16', '10.1.128.0/17']) {
        expect(table.routes.filter((route) => route.prefix === prefix && route.source !== 'System')).toContainEqual(
          expect.objectContaining({ active: false, suppressedReason: expect.stringMatching(/protected.*System/i) }),
        )
      }
    },
  )

  it.each(['ExpressRoute', 'Vpn', 'RouteServer'] as const)(
    'preserves UDR overrides and non-peered BGP destinations with protected %s routes',
    (source) => {
      const topology = protectedRouteTopology(source)
      topology.udrTables = [{ id: 'policy', name: 'Explicit local/peered policy', disableBgpRoutePropagation: false,
        routes: ['10.0.0.0/16', '10.1.0.0/16', '0.0.0.0/0'].map((prefix, index) => ({
          id: `drop-${index}`, name: 'Explicit drop', prefix, nextHopType: 'None', enabled: true,
        })) }]
      topology.vnets[0].subnets.find((subnet) => subnet.id === 'firewall')!.routeTableId = 'policy'
      const simulation = simulateAzNet(topology)
      const table = simulation.subnetTables.firewall
      for (const address of ['10.0.128.10', '10.1.128.10']) {
        expect(lookupSubnetEffectiveRoute(table, address)).toMatchObject({ source: 'User', nextHopType: 'None' })
        expect(traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'hub', subnetId: 'firewall' }, address).status).toBe('dropped-blackhole')
      }
      for (const address of ['10.2.1.10', '10.2.2.10', '172.16.0.10']) {
        expect(lookupSubnetEffectiveRoute(table, address)).toMatchObject({
          source: source === 'RouteServer' ? 'RouteServer' : 'VirtualNetworkGateway', active: true,
        })
      }
    },
  )

  it.each(['ExpressRoute', 'Vpn', 'RouteServer'] as const)(
    'keeps a broader %s BGP summary eligible outside protected local and peered ranges',
    (source) => {
      const topology = protectedRouteTopology(source)
      if (source === 'RouteServer') topology.vnets[0].appliances[0].advertisedPrefixes!.push('10.0.0.0/14')
      else topology.sites[0].prefixes.push('10.0.0.0/14')
      const table = simulateAzNet(topology).subnetTables.firewall
      expect(table.routes).toContainEqual(expect.objectContaining({ prefix: '10.0.0.0/14', active: true }))
      for (const address of ['10.0.64.4', '10.1.64.4']) {
        expect(lookupSubnetEffectiveRoute(table, address)).toMatchObject({ source: 'System', active: true })
      }
      expect(lookupSubnetEffectiveRoute(table, '10.3.64.4')).toMatchObject({
        prefix: '10.0.0.0/14', source: source === 'RouteServer' ? 'RouteServer' : 'VirtualNetworkGateway', active: true,
      })
    },
  )

  it('does not let conflicting BGP routes bypass a connected peering with virtual-network access disabled', () => {
    const topology = protectedRouteTopology('ExpressRoute')
    topology.vnetPeerings[0].aToB.allowVirtualNetworkAccess = false
    const simulation = simulateAzNet(topology)
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables.firewall, '10.1.128.10')).toMatchObject({ source: 'System', nextHopType: 'VNetPeering' })
    expect(traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'hub', subnetId: 'firewall' }, '10.1.128.10').status).toBe('dropped-peering-access')
  })

  it('keeps the peering route active when a second hub advertises the same /24 over ExpressRoute', () => {
    const topology = transitTopology('ExpressRoute')
    const [gwc, weu] = topology.vnets
    gwc.prefixes = ['10.1.0.0/24']
    gwc.subnets = [{ id: 'gwc-gateway', name: 'GatewaySubnet', prefix: '10.1.0.0/27' },
      { id: 'gwc-firewall', name: 'AzureFirewallSubnet', prefix: '10.1.0.64/26' }]
    weu.prefixes = ['10.2.0.0/24']
    weu.subnets = [{ id: 'weu-gateway', name: 'GatewaySubnet', prefix: '10.2.0.0/27' },
      { id: 'weu-work', name: 'Workload', prefix: '10.2.0.64/26' }]
    weu.gateways = [{ id: 'weu-er', name: 'WEU ER Gateway', kind: 'ExpressRoute', asn: 65515, bgpEnabled: true, enabled: true }]
    topology.vnetPeerings[0].bToA.useRemoteGateways = false
    topology.erLinks = topology.erLinks.filter((link) => link.targetKind !== 'site')
    topology.erLinks.push({ id: 'er-weu', name: 'WEU circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'weu-er', enabled: true })
    topology.sites = []
    const simulation = simulateAzNet(topology)
    const table = simulation.subnetTables['gwc-firewall']
    expect(simulation.gatewayRibs.gw).toContainEqual(expect.objectContaining({ prefix: '10.2.0.0/24', preferred: true }))
    expect(table.routes).toContainEqual(expect.objectContaining({
      prefix: '10.2.0.0/24', source: 'VirtualNetworkGateway', active: false, asPath: [12076, 12076],
      suppressedReason: expect.stringMatching(/protected System VNetPeering route 10.2.0.0\/24/),
    }))
    expect(lookupSubnetEffectiveRoute(table, '10.2.0.68')).toMatchObject({
      prefix: '10.2.0.0/24', source: 'System', nextHopType: 'VNetPeering', active: true,
    })
    expect(traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'hub', subnetId: 'gwc-firewall' }, '10.2.0.68').status).toBe('delivered')
  })

  function arsPeerLimitTopology(count: number) {
    const topology = arsTopology()
    const hub = topology.vnets[0]
    hub.appliances = Array.from({ length: count }, (_, index) => ({
      ...hub.appliances[0], id: `peer-${index + 1}`, name: `NVA ${index + 1}`,
      privateIp: `10.0.2.${index + 4}`, asn: 65010 + index, advertisedPrefixes: [`198.19.${index}.0/24`],
    }))
    hub.routeServer!.peerApplianceIds = hub.appliances.map((app) => app.id)
    return topology
  }

  it.each([8, 9, 16])('processes all %s ARS peers and preserves late-peer inbound/outbound policies on round trip', (count) => {
    const topology = arsPeerLimitTopology(count)
    const hub = topology.vnets[0]
    const ars = hub.routeServer!
    const last = hub.appliances.at(-1)!
    ars.routeMaps![0].rules[0] = {
      ...ars.routeMaps![0].rules[0], prefixes: last.advertisedPrefixes!, action: 'prepend', prepend: [64501],
    }
    ars.routeMaps!.push({ id: 'out-map', name: 'Outbound filter', rules: [{
      ...ars.routeMaps![0].rules[0], id: 'out-rule', prefixes: hub.appliances[0].advertisedPrefixes!, action: 'drop', prepend: [],
    }] })
    ars.routeMapAssignments = [{ connectionId: `nva:${last.id}`, inboundMapId: 'ars-map', outboundMapId: 'out-map' }]
    const restored = parseAzNetJson(JSON.stringify(topology))
    expect(restored).toEqual(topology)
    expect(validateAzNetTopology(restored)).toEqual([])
    pruneAzArsRouteMaps(restored)
    expect(restored.vnets[0].routeServer!.routeMapAssignments).toEqual(ars.routeMapAssignments)
    const result = simulateAzNet(restored)
    expect(result.routeServerRibs.ars.filter((route) => route.originProtocol === 'BGP-NVA')).toHaveLength(count)
    expect(result.routeServerInbound!.ars[`nva:${last.id}`][0]).toMatchObject({
      prefix: last.advertisedPrefixes![0], asPath: [64501, last.asn!],
    })
    expect(result.routeServerOutbound!.ars[`nva:${last.id}`].some((route) => route.prefix === '198.19.0.0/24')).toBe(false)
    expect(result.routeServerRibs.ars.some((route) => route.prefix === '198.19.0.0/24')).toBe(true)
    expect(result.routeServerOutbound!.ars['nva:peer-2'].some((route) => route.prefix === '198.19.0.0/24')).toBe(true)
    expect(result.warnings.join(' ')).not.toContain('BGP peers configured')
  })

  it('diagnoses 17 ARS peers without silently dropping their configuration or advertisements', () => {
    const topology = arsPeerLimitTopology(17)
    delete topology.vnets[0].routeServer!.routeMaps
    expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
    expect(() => validateAzArsRouteMaps(topology)).toThrow('at most 16 BGP peers')
    expect(validateAzNetTopology(topology).join(' ')).toContain('at most 16 BGP peers')
    const result = simulateAzNet(topology)
    expect(result.warnings.join(' ')).toContain('17 BGP peers configured (maximum supported by Azure is 16)')
    expect(result.routeServerRibs.ars.find((route) => route.prefix === '198.19.16.0/24')?.nextHopId).toBe('peer-17')
  })

  it('resolves a sixteenth ARS peer in an eligible remote VNet without requiring gateway transit', () => {
    const topology = arsPeerLimitTopology(16)
    const [hub, spoke] = topology.vnets
    const last = hub.appliances.pop()!
    spoke.appliances.push({ ...last, subnetId: spoke.subnets[0].id, privateIp: '10.1.1.4' })
    topology.vnetPeerings[0].aToB.allowGatewayTransit = false
    topology.vnetPeerings[0].bToA.useRemoteGateways = false
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(azArsPeers(hub, topology).at(-1)).toMatchObject({ host: { id: spoke.id }, peer: { id: last.id }, connectionId: `vnet:${spoke.id}` })
    expect(simulateAzNet(topology).routeServerInbound!.ars[`vnet:${spoke.id}`].some((route) => route.prefix === '198.19.15.0/24')).toBe(true)
    topology.vnetPeerings[0].enabled = false
    expect(simulateAzNet(topology).routeServerRibs.ars.some((route) => route.prefix === '198.19.15.0/24')).toBe(false)
  })

  it('runs ARS inbound policies before selection without withdrawing the NVA origin', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    let result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars.filter((route) => route.prefix === '192.168.10.0/24').map((route) => route.nextHopId)).toEqual(['two'])
    expect(topology.vnets[0].appliances[0].advertisedPrefixes).toEqual(['192.168.10.0/24'])
    ars.routeMaps![0].rules[0].action = 'prepend'
    ars.routeMaps![0].rules[0].prepend = [64501]
    result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars.find((route) => route.nextHopId === 'one')?.asPath).toEqual([64501, 65010])
    expect(result.routeServerRibs.ars.find((route) => route.nextHopId === 'one')?.preferred).toBe(false)
    expect(result.routeServerRibs.ars.find((route) => route.nextHopId === 'two')?.preferred).toBe(true)
  })

  it('combines AS-path/community conditions with AND and applies multiple order-independent modifications before selection', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    const base = { ...ars.routeMaps![0].rules[0], action: 'permit' as const, nextStep: 'continue' as const }
    ars.routeMaps![0].rules = [
      { ...base, id: 'tag', matchConditions: [{ property: 'asPath', match: 'contains', values: ['64501', '65010'] }],
        modifications: [{ property: 'community', action: 'add', values: ['65001:100', '65001:200'] }] },
      { ...base, id: 'replace', nextStep: 'terminate', matchConditions: [
        { property: 'asPath', match: 'equals', values: ['65010'] },
        { property: 'community', match: 'equals', values: ['65001:100'] },
        { property: 'community', match: 'contains', values: ['65001:200', '65001:999'] },
      ], modifications: [
        { property: 'asPath', action: 'replace', values: ['64501', '64502'] },
        { property: 'community', action: 'add', values: ['65001:300'] },
        { property: 'community', action: 'remove', values: ['65001:200'] },
      ] },
    ]
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    expect(validateAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual([])
    const result = simulateAzNet(topology)
    const route = result.routeServerRibs.ars.find((route) => route.nextHopId === 'one')!
    expect(route.asPath).toEqual([64501, 64502])
    expect(route.communities).toEqual(['65001:100', '65001:300'])
    expect(route.preferred).toBe(false)
    expect(result.routeServerRibs.ars.find((route) => route.nextHopId === 'two')?.preferred).toBe(true)
    ars.routeMaps![0].rules[1].modifications!.reverse()
    expect(simulateAzNet(topology).routeServerRibs.ars).toEqual(result.routeServerRibs.ars)
    ars.routeMaps![0].rules[1].matchConditions![0].values = ['65010', '64501']
    const unmatched = simulateAzNet(topology).routeServerRibs.ars.find((route) => route.nextHopId === 'one')!
    expect(unmatched.asPath).toEqual([65010])
    expect(unmatched.communities).toEqual(['65001:100', '65001:200'])
  })

  it('clears replaceable attributes, protects Azure communities and strips same-rule attributes from summaries without changing inputs', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'permit'
    rule.modifications = [
      { property: 'asPath', action: 'replace', values: [] },
      { property: 'community', action: 'replace', values: [] },
    ]
    const input: RouteMapAdvertisement[] = [{ prefix: '192.168.10.0/24', asPath: [65010], communities: ['65001:100', '65517:12001'] }]
    const original = structuredClone(input)
    expect(applyAzArsRouteMap(ars, 'nva:one', 'inbound', input)[0]).toMatchObject({ asPath: [], communities: ['65517:12001'] })
    rule.action = 'summarize'; rule.summaryPrefixes = ['192.168.0.0/16']
    rule.modifications[0].values = ['64510']
    rule.modifications[1].values = ['65001:300']
    const summary = applyAzArsRouteMap(ars, 'nva:one', 'inbound', input)[0]
    expect(summary).toMatchObject({ prefix: '192.168.0.0/16', asPath: [], communities: [] })
    expect(summary.forwardingRoutes).toEqual(original)
    expect(input).toEqual(original)
    rule.modifications = [{ property: 'community', action: 'remove', values: ['65517:12001'] }]
    expect(validateAzNetTopology(topology).join(' ')).toContain('cannot remove Azure-reserved communities')
    rule.modifications = [{ property: 'asPath', action: 'replace', values: ['65515'] }]
    expect(validateAzNetTopology(topology).join(' ')).toContain('Azure-reserved')
  })

  it('uses peer source attributes before policy, preserves them in JSON and rejects AS loops before modifications', () => {
    const topology = arsTopology()
    const app = topology.vnets[0].appliances[0]
    app.advertisedRouteAttributes = [{ prefix: '192.168.10.0/24', asPath: [65020], communities: ['65001:100'] }]
    const ars = topology.vnets[0].routeServer!
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'permit'
    rule.matchConditions = [{ property: 'asPath', match: 'equals', values: ['65010', '65020'] },
      { property: 'community', match: 'equals', values: ['65001:100'] }]
    rule.modifications = [{ property: 'asPath', action: 'replace', values: [] }]
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    const roundTrip = JSON.parse(JSON.stringify(topology))
    expect(validateAzNetTopology(roundTrip)).toEqual([])
    expect(simulateAzNet(roundTrip).routeServerRibs.ars.find((route) => route.nextHopId === 'one')).toMatchObject({
      asPath: [], communities: ['65001:100'], preferred: true,
    })
    app.advertisedRouteAttributes[0].asPath = [65515]
    expect(simulateAzNet(topology).routeServerRibs.ars.some((route) => route.nextHopId === 'one')).toBe(false)
    app.advertisedRouteAttributes[0].asPath = [65020]
    topology.vnets[0].appliances[1].advertisedPrefixes = []
    ars.routeMapAssignments = []
    expect(simulateAzNet(topology).routeServerOutbound!.ars['nva:two'].some((route) => route.prefix === '192.168.10.0/24')).toBe(true)
    ars.routeMapAssignments = [{ connectionId: 'nva:two', outboundMapId: 'ars-map' }]
    rule.modifications = [{ property: 'asPath', action: 'replace', values: ['65011'] }]
    expect(simulateAzNet(topology).routeServerOutbound!.ars['nva:two'].some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
    app.advertisedRouteAttributes[0].communities = ['65001:100 65001:200']
    expect(validateAzNetTopology(topology).join(' ')).toContain('one community each')
  })

  it('does not let editor IDs or modification ordering change attribute results', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'permit'
    rule.modifications = [
      { id: 'a', property: 'asPath', action: 'add', values: ['64510'] },
      { id: 'z', property: 'asPath', action: 'add', values: ['64520'] },
    ]
    const before = simulateAzNet(topology).routeServerRibs.ars
    rule.modifications.reverse()
    rule.modifications[0].id = 'a'; rule.modifications[1].id = 'z'
    expect(simulateAzNet(topology).routeServerRibs.ars).toEqual(before)
    rule.modifications[0].id = 'z'
    expect(validateAzNetTopology(topology).join(' ')).toContain('Duplicate ARS')
  })

  function mixedTableTopology(transport: 'ExpressRoute' | 'Vpn' = 'Vpn') {
    const topology = transitTopology(transport)
    topology.vnetPeerings = []
    topology.vwanHubs = [{
      id: 'virtual-hub', name: 'Virtual hub', region: 'West Europe', preference: 'ASPath',
      routingIntent: { private: false, internet: false },
      routeTables: [
        { id: 'blue', name: 'Blue table', labels: ['blue'] },
        { id: 'red', name: 'Red table', labels: ['red'] },
      ],
    }]
    topology.vnets[1].vwanHubAttachment = {
      hubId: 'virtual-hub', enabled: true,
      hubRouting: { status: 'configured', associatedTableId: 'blue', propagatedTableIds: ['defaultRouteTable'], labels: ['default'] },
    }
    const link = transport === 'Vpn' ? topology.vpnConnections[0] : topology.erLinks[0]
    link.targetKind = 'vwan-hub'; link.targetId = 'virtual-hub'
    link.hubRouting = { status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['blue'], labels: ['blue'] }
    return topology
  }

  it.each(['Vpn', 'ExpressRoute'] as const)('uses associated tables for bidirectional %s ingress and return advertisements', (transport) => {
    const topology = mixedTableTopology(transport)
    const source = { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' } as const
    const target = { kind: 'site', siteId: 'site' } as const
    let result = simulateAzNet(topology)
    const pair = traceAzNetPair(topology, result, source, '10.1.1.4', target, '172.16.0.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.forward.hops.filter((hop) => hop.hubTableId).map((hop) => hop.hubTableId)).toEqual(['blue'])
    expect(pair.reverse.hops.filter((hop) => hop.hubTableId).map((hop) => hop.hubTableId)).toEqual(['defaultRouteTable'])
    expect(pair.forward.traversedEdgeIds).toEqual(transport === 'Vpn'
      ? ['vhub-attach:spoke:virtual-hub', 'vpn'] : ['vhub-attach:spoke:virtual-hub', 'er-gw', 'er-site'])
    expect(pair.reverse.traversedEdgeIds).toEqual(transport === 'Vpn'
      ? ['vpn', 'vhub-attach:spoke:virtual-hub'] : ['er-site', 'er-gw', 'vhub-attach:spoke:virtual-hub'])
    expect(result.vwanHubRibs['virtual-hub'].some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    expect(traceAzNetFlow(topology, result, { kind: 'vwanHub', hubId: 'virtual-hub' }, '172.16.0.4').status).not.toBe('delivered')
    topology.vnets[1].vwanHubAttachment!.hubRouting!.propagatedTableIds = ['noneRouteTable']
    result = simulateAzNet(topology)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.1.0.0/16')).toBe(false)
    expect(traceAzNetFlow(topology, result, target, '10.1.1.4').status).not.toBe('delivered')
  })

  it('does not certify unknown mixed table scope or report it as verified isolation', () => {
    const topology = mixedTableTopology()
    topology.vnets[1].vwanHubAttachment!.hubRouting!.status = 'unknown'
    const result = simulateAzNet(topology)
    expect(traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site' }, '10.1.1.4').status).toBe('not-assessed')
    const report = analyzeAzNetConnectivity(topology, result, expectedPair)
    expect(report.findings.map((finding) => finding.category)).toEqual(['routing-not-assessed'])
    expect(result.warnings.length).toBeGreaterThan(0)
  })

  it('propagates mixed hub labels across exact remote table and connection boundaries', () => {
    const topology = mixedTableTopology()
    topology.vwanHubs[0].routeTables!.push({ id: 'defaultRouteTable', name: 'Default', labels: ['red'] })
    topology.vwanHubs.push({
      ...structuredClone(topology.vwanHubs[0]), id: 'remote', name: 'Remote hub',
      routeTables: [{ id: 'different-id', name: 'Remote blue', labels: ['blue', 'red'] }],
    })
    topology.vnets[1].vwanHubAttachment = {
      hubId: 'remote', enabled: true,
      hubRouting: { status: 'configured', associatedTableId: 'different-id', propagatedTableIds: ['different-id'], labels: ['red'] },
    }
    const result = simulateAzNet(topology)
    const pair = traceAzNetPair(topology, result, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '10.1.1.4',
      { kind: 'site', siteId: 'site' }, '172.16.0.4')
    expect([pair.forward.status, pair.reverse.status]).toEqual(['delivered', 'delivered'])
    expect(pair.forward.hops.filter((hop) => hop.hubTableId).map((hop) => [hop.nodeId, hop.hubTableId]))
      .toEqual([['remote', 'different-id'], ['virtual-hub', 'blue']])
    expect(pair.reverse.hops.filter((hop) => hop.hubTableId).map((hop) => [hop.nodeId, hop.hubTableId]))
      .toEqual([['virtual-hub', 'defaultRouteTable'], ['remote', 'different-id']])
    topology.vnets[1].vwanHubAttachment.hubRouting!.labels = ['RED']
    expect(simulateAzNet(topology).vwanHubTables['virtual-hub'].defaultRouteTable.some((route) => route.prefix === '10.1.0.0/16')).toBe(false)
    topology.vpnConnections[0].enabled = false
    expect(simulateAzNet(topology).vwanHubTables.remote['different-id'].some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
  })

  it('admits owned mixed table references and rejects dangling or malformed configurations', () => {
    const topology = mixedTableTopology()
    expect(parseAzNetTopology(topology)).toEqual(topology)
    topology.vnets[1].vwanHubAttachment!.hubRouting!.associatedTableId = 'missing'
    expect(() => parseAzNetTopology(topology)).toThrow(/Associated hub table/)
    topology.vnets[1].vwanHubAttachment!.hubRouting!.associatedTableId = 'blue'
    topology.vwanHubs[0].routeTables!.push(topology.vwanHubs[0].routeTables![0])
    expect(() => parseAzNetTopology(topology)).toThrow(/duplicate ID/)
  })

  it.each([
    { property: 'community', values: ['65536:1'], expected: '2-byte ASN:value' },
    { property: 'community', values: ['65001:1,'], expected: 'one community each' },
    { property: 'asPath', values: ['4200000001'], expected: '2-byte ASNs' },
  ] as const)('rejects invalid $property match values $values', ({ property, values, expected }) => {
    const topology = arsTopology()
    topology.vnets[0].routeServer!.routeMaps![0].rules[0].matchConditions = [{ property, match: 'equals', values: [...values] }]
    expect(validateAzNetTopology(topology).join(' ')).toContain(expected)
  })

  function remoteArsTopology() {
    const topology = arsTopology()
    const [hub, spoke] = topology.vnets
    const remote = hub.appliances.shift()!
    spoke.appliances.push({ ...remote, subnetId: spoke.subnets[0].id, privateIp: '10.1.1.4' })
    hub.appliances[0].advertisedPrefixes = ['192.168.20.0/24']
    hub.routeServer!.routeMapAssignments = [{ connectionId: `vnet:${spoke.id}`, inboundMapId: 'ars-map' }]
    return topology
  }

  it('filters remote NVA/spoke propagation without removing local On-link routes or the source advertisements', () => {
    const topology = remoteArsTopology()
    const [hub, spoke] = topology.vnets
    const ars = hub.routeServer!
    ars.routeMaps![0].rules[0].prefixes.push(spoke.prefixes[0])
    expect(validateAzNetTopology(topology)).toEqual([])
    const result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars.some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
    expect(result.routeServerRibs.ars.find((route) => route.prefix === spoke.prefixes[0])?.nextHopName).toContain('On-link')
    expect(result.routeServerInbound!.ars[`vnet:${spoke.id}`]).toEqual([])
    expect(result.routeServerOutbound!.ars['nva:two'].some((route) => route.prefix === spoke.prefixes[0])).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === spoke.prefixes[0] || route.prefix === '192.168.10.0/24')).toBe(false)
    expect(spoke.appliances[0].advertisedPrefixes).toEqual(['192.168.10.0/24'])
    expect(result.subnetTables[spoke.subnets[0].id].routes.some((route) => route.prefix === spoke.prefixes[0] && route.nextHopType === 'VnetLocal')).toBe(true)
    ars.routeMaps![0].rules[0].action = 'permit'
    const restored = simulateAzNet(topology)
    expect(restored.routeServerRibs.ars.find((route) => route.prefix === '192.168.10.0/24')?.nextHopId).toBe('one')
    topology.vnetPeerings[0].enabled = false
    expect(simulateAzNet(topology).routeServerRibs.ars.some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
  })

  it('applies spoke outbound maps only to that spoke, retaining ARS best paths and branch-to-branch gates', () => {
    const topology = remoteArsTopology()
    const [hub, spoke] = topology.vnets
    const ars = hub.routeServer!
    ars.routeMaps![0].rules[0].prefixes = ['192.168.20.0/24']
    ars.routeMapAssignments = [{ connectionId: `vnet:${spoke.id}`, outboundMapId: 'ars-map' }]
    const result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars.find((route) => route.prefix === '192.168.20.0/24')?.preferred).toBe(true)
    expect(result.routeServerOutbound!.ars[`vnet:${spoke.id}`].some((route) => route.prefix === '192.168.20.0/24')).toBe(false)
    expect(result.subnetTables[spoke.subnets[0].id].routes.some((route) => route.prefix === '192.168.20.0/24')).toBe(false)
    expect(result.subnetTables[hub.subnets[0].id].routes.some((route) => route.prefix === '192.168.20.0/24')).toBe(true)
    expect(result.siteRibs.site.some((route) => route.prefix === '192.168.20.0/24')).toBe(true)
    ars.branchToBranchTraffic = false
    expect(simulateAzNet(topology).siteRibs.site.some((route) => route.prefix === '192.168.20.0/24')).toBe(false)
    topology.vnetPeerings[0].aToB.allowGatewayTransit = false
    expect(validateAzNetTopology(topology).join(' ')).toContain('eligible gateway-transit peered spoke')
  })

  it('does not reintroduce scoped outbound gateway routes through the remote-gateway fallback', () => {
    const topology = remoteArsTopology()
    const [hub, spoke] = topology.vnets
    const ars = hub.routeServer!
    ars.routeMapAssignments = []
    expect(simulateAzNet(topology).subnetTables[spoke.subnets[0].id].routes.some((route) => route.prefix === '172.16.0.0/24')).toBe(true)
    ars.routeMaps![0].rules[0].prefixes = ['172.16.0.0/24']
    ars.routeMapAssignments = [{ connectionId: `vnet:${spoke.id}`, outboundMapId: 'ars-map' }]
    const result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars.some((route) => route.prefix === '172.16.0.0/24' && route.preferred)).toBe(true)
    expect(result.subnetTables[spoke.subnets[0].id].routes.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    expect(result.subnetTables[hub.subnets[0].id].routes.some((route) => route.prefix === '172.16.0.0/24')).toBe(true)
  })

  it('traces remote NVA summary destinations across real peering without filling aggregate holes', () => {
    const topology = remoteArsTopology()
    const ars = topology.vnets[0].routeServer!
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'summarize'; rule.summaryPrefixes = ['192.168.0.0/16']
    rule.modifications = [{ property: 'asPath', action: 'replace', values: ['64510'] },
      { property: 'community', action: 'add', values: ['65001:100'] }]
    const result = simulateAzNet(topology)
    const summary = result.routeServerRibs.ars.find((route) => route.prefix === '192.168.0.0/16')!
    expect(summary).toMatchObject({ asPath: [], communities: [] })
    const source = { kind: 'subnet', vnetId: 'hub', subnetId: 'gateway' } as const
    const real = traceAzNetFlow(topology, result, source, '192.168.10.4')
    expect(real.status).toBe('delivered')
    expect(real.traversedEdgeIds).toContain('peer')
    expect(traceAzNetFlow(topology, result, source, '192.168.99.4').status).not.toBe('delivered')
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('matches original ARS outbound attributes before %s adds its transport ASNs', (transport) => {
    const topology = arsTopology(transport)
    const hub = topology.vnets[0]
    hub.appliances[1].advertisedPrefixes = []
    hub.appliances[0].advertisedRouteAttributes = [{ prefix: '192.168.10.0/24', communities: ['65001:100'] }]
    const ars = hub.routeServer!
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'permit'
    rule.matchConditions = [{ property: 'asPath', match: 'equals', values: ['65010'] },
      { property: 'community', match: 'equals', values: ['65001:100'] }]
    rule.modifications = [{ property: 'asPath', action: 'replace', values: ['64510'] },
      { property: 'community', action: 'replace', values: ['65001:300'] }]
    ars.routeMapAssignments = [{ connectionId: 'gateway:gw', outboundMapId: 'ars-map' }]
    const result = simulateAzNet(topology)
    expect(result.routeServerOutbound!.ars['gateway:gw'].find((route) => route.prefix === '192.168.10.0/24')).toMatchObject({
      asPath: [64510], communities: ['65001:300'],
    })
    expect(result.siteRibs.site.find((route) => route.prefix === '192.168.10.0/24')).toMatchObject({
      asPath: transport === 'Vpn' ? [65515, 64510] : [12076, 64510], communities: ['65001:300'],
    })
  })

  it('exports advanced ARS definitions, local and peered-spoke associations with explicit manual-gateway warnings', () => {
    const topology = remoteArsTopology()
    topology.vnets[0].subnets.push({ id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.0.254.0/27' })
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments!.push({ connectionId: 'nva:two', outboundMapId: 'ars-map' }, { connectionId: 'gateway:gw', inboundMapId: 'ars-map' })
    const rule = ars.routeMaps![0].rules[0]
    rule.action = 'permit'
    rule.matchConditions = [{ property: 'asPath', match: 'contains', values: ['65010'] }, { property: 'community', match: 'equals', values: ['65001:100'] }]
    rule.modifications = [{ property: 'asPath', action: 'replace', values: [] }, { property: 'community', action: 'replace', values: ['65001:300'] }]
    expect(validateAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual([])
    const exported = generateAzNetBicep(topology)
    expect(exported.text).toContain("matchCondition: 'Contains', asPath: [ '65010' ]")
    expect(exported.text).toContain("type: 'Replace', parameters: [ { asPath: [  ] } ]")
    expect(exported.text).toContain('hubVirtualNetworkConnection: { id: ars_spoke_ars_spoke.id }')
    expect(exported.text).toContain('outboundRouteMap: { id: ars_map_ars_ars_map.id }')
    expect(exported.warnings.join(' ')).toContain('requires manual configuration in the Azure portal')
    const directory = resolve('test-artifacts', 'azure-files', 'bicep')
    mkdirSync(directory, { recursive: true })
    writeFileSync(resolve(directory, 'ars-policies.bicep'), exported.text)
    expect(generateAzNetBicep(topology, { includeRouteServers: false }).warnings.join(' ')).toContain('omitted because Route Server deployment is disabled')
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('keeps ARS outbound gateway filtering separate from ARS selection over %s', (transport) => {
    const topology = arsTopology(transport)
    const ars = topology.vnets[0].routeServer!
    const before = simulateAzNet(topology).routeServerRibs.ars
    ars.routeMapAssignments = [{ connectionId: 'gateway:gw', outboundMapId: 'ars-map' }]
    const result = simulateAzNet(topology)
    expect(result.routeServerRibs.ars).toEqual(before)
    expect(result.gatewayRibs.gw.some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
    expect(result.routeServerOutbound?.ars['gateway:gw'].some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === '192.168.10.0/24')).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.0.0.0/16')).toBe(true)
    ars.routeMaps![0].rules[0].action = 'prepend'
    ars.routeMaps![0].rules[0].prepend = [64520]
    const prepended = simulateAzNet(topology)
    expect(prepended.routeServerRibs.ars).toEqual(before)
    expect(prepended.gatewayRibs.gw.find((route) => route.prefix === '192.168.10.0/24')?.asPath[0]).toBe(64520)
    ars.routeMapAssignments = [{ connectionId: 'gateway:gw', inboundMapId: 'ars-map' }]
    ars.routeMaps![0].rules[0].action = 'drop'
    ars.routeMaps![0].rules[0].prefixes = ['172.16.0.0/24']
    const inbound = simulateAzNet(topology)
    expect(inbound.gatewayRibs.gw.some((route) => route.prefix === '172.16.0.0/24')).toBe(true)
    expect(inbound.routeServerRibs.ars.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
  })

  it('keeps equal-prefix gateway alternatives distinct in ARS RIBs and policy previews', () => {
    const topology = arsTopology()
    topology.vpnConnections.push({ ...topology.vpnConnections[0], id: 'backup', name: 'Backup' })
    const result = simulateAzNet(topology)
    for (const routes of [
      result.routeServerRibs.ars,
      result.routeServerInbound!.ars['gateway:gw'],
      result.routeServerOutbound!.ars['nva:one'],
    ]) {
      const alternatives = routes.filter((route) => route.prefix === '172.16.0.0/24')
      expect(alternatives).toHaveLength(2)
      expect(new Set(alternatives.map((route) => route.id)).size).toBe(2)
      expect(new Set(alternatives.map((route) => route.connectionId))).toEqual(new Set(['vpn', 'backup']))
    }
  })

  it('does not advertise ARS policies toward inactive peer or gateway sessions', () => {
    const topology = arsTopology()
    topology.vnets[0].gateways[0].enabled = false
    topology.vnets[0].appliances[0].bgpEnabled = false
    const result = simulateAzNet(topology)
    expect(result.routeServerOutbound?.ars['gateway:gw']).toBeUndefined()
    expect(result.routeServerOutbound?.ars['nva:one']).toBeUndefined()
    expect(result.routeServerOutbound?.ars['nva:two'].some((route) => route.prefix === '10.0.0.0/16')).toBe(true)
    topology.vnets[0].gateways[0].enabled = true
    topology.vnets[0].routeServer!.branchToBranchTraffic = false
    expect(simulateAzNet(topology).routeServerOutbound?.ars['gateway:gw']).toBeUndefined()
  })

  it('protects the ARS own-VNet advertisement and preserves unmatched routes on a peer', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', outboundMapId: 'ars-map' }]
    ars.routeMaps![0].rules[0].prefixes = []
    let result = simulateAzNet(topology)
    expect(result.routeServerOutbound?.ars['nva:one'].map((route) => route.prefix)).toEqual(['10.0.0.0/16'])
    ars.routeMaps![0].rules[0].prefixes = ['172.16.0.0/24']
    result = simulateAzNet(topology)
    expect(result.routeServerOutbound?.ars['nva:one'].some((route) => route.prefix === '10.1.0.0/16')).toBe(true)
    expect(result.routeServerOutbound?.ars['nva:one'].some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    expect(result.routeServerRibs.ars.some((route) => route.prefix === '172.16.0.0/24')).toBe(true)
  })

  it('summarizes ARS peer inputs while clearing AS paths and retaining forwarding destinations', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    ars.routeMaps![0].rules[0] = {
      ...ars.routeMaps![0].rules[0], action: 'summarize', summaryPrefixes: ['192.168.0.0/16'],
    }
    const route = simulateAzNet(topology).routeServerRibs.ars.find((route) => route.prefix === '192.168.0.0/16')
    expect(route?.asPath).toEqual([])
    expect(route?.forwardingRoutes?.[0].prefix).toBe('192.168.10.0/24')
    expect(route?.explanation).toContain('ARS route map "ARS policy"')
  })

  it.each([65515, 8074, 65535, 70000])('rejects unsupported ARS prepend ASN %s without limiting site policies', (asn) => {
    const topology = arsTopology()
    topology.vnets[0].routeServer!.routeMaps![0].rules[0].prepend = [asn]
    expect(validateAzNetTopology(topology).join(' ')).toContain('2-byte ASNs')
    topology.vnets[0].routeServer!.routeMaps![0].rules[0].prepend = [65010]
    expect(validateAzNetTopology(topology)).toEqual([])
  })

  it('round-trips ARS maps, rejects unsupported associations and prunes deleted peers and maps', () => {
    const topology = arsTopology()
    const ars = topology.vnets[0].routeServer!
    ars.routeMapAssignments = [{ connectionId: 'nva:one', inboundMapId: 'ars-map' }]
    expect(validateAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual([])
    const advanced = structuredClone(topology)
    Object.assign(advanced.vnets[0].routeServer!.routeMaps![0].rules[0], { communityMatch: ['65001:100'] })
    expect(validateAzNetTopology(advanced).join(' ')).toContain('not modeled')
    ars.routeMapAssignments[0].connectionId = 'vnet:missing'
    expect(validateAzNetTopology(topology).join(' ')).toContain('local BGP peer or gateway')
    ars.routeMapAssignments[0].connectionId = 'nva:one'
    ars.peerApplianceIds = ['two']
    pruneAzArsRouteMaps(topology)
    expect(ars.routeMapAssignments).toEqual([])
    ars.routeMapAssignments = [{ connectionId: 'nva:two', outboundMapId: 'ars-map' }]
    ars.routeMaps = []
    pruneAzArsRouteMaps(topology)
    expect(ars.routeMapAssignments).toEqual([])
    expect(generateAzNetBicep(arsTopology()).warnings.join(' ')).toContain('skipped because no RouteServerSubnet')
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('applies site-owned outbound and inbound drop policies independently over %s', (transport) => {
    const topology = transitTopology(transport)
    const connection = transport === 'Vpn' ? 'vpn' : 'er-site'
    sitePolicy(topology, connection, 'outboundMapId', [{ action: 'drop', prefixes: ['172.16.0.0/24'] }])
    expect(validateAzNetTopology(topology)).toEqual([])
    let result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.1.0.0/16')).toBe(true)
    expect(result.warnings.join(' ')).toContain('filtered: 172.16.0.0/24')
    sitePolicy(topology, connection, 'inboundMapId', [{ action: 'drop', prefixes: ['10.1.0.0/16'] }])
    result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw.some((route) => route.prefix === '172.16.0.0/24')).toBe(true)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.1.0.0/16')).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.0.0.0/16')).toBe(true)
  })

  it('uses shared ordered continue/prepend rules before VPN path selection and retains locally added own-AS prepends', () => {
    const topology = transitTopology('Vpn')
    topology.vpnConnections.push({ ...topology.vpnConnections[0], id: 'backup', name: 'Backup' })
    sitePolicy(topology, 'vpn', 'outboundMapId', [
      { action: 'prepend', prefixes: ['172.16.0.0/16'], match: 'contains', prepend: [65001], nextStep: 'continue' },
      { action: 'prepend', prepend: [4200000000] },
    ])
    let result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw.find((route) => route.id.includes(':vpn:vpn:'))?.asPath).toEqual([4200000000, 65001, 65001])
    expect(result.gatewayRibs.gw.find((route) => route.id.includes(':vpn:backup:'))?.preferred).toBe(true)
    expect(result.gatewayRibs.gw.find((route) => route.id.includes(':vpn:vpn:'))?.explanation).toContain('Site route map "Site policy"')
    const flow = traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '172.16.0.4')
    expect(flow.status).toBe('delivered')
    expect(flow.traversedEdgeIds).toContain('backup')
    expect(flow.traversedEdgeIds).not.toContain('vpn')
    sitePolicy(topology, 'vpn', 'inboundMapId', [{ action: 'prepend', prepend: [65099] }])
    result = simulateAzNet(topology)
    expect(result.siteRibs.site.find((route) => route.prefix === '10.1.0.0/16' && route.preferred)?.connectionId).toBe('backup')
    const returning = traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site' }, '10.1.1.4')
    expect(returning.status).toBe('delivered')
    expect(returning.traversedEdgeIds).toContain('backup')
    expect(returning.traversedEdgeIds).not.toContain('vpn')
    topology.vpnConnections.pop()
    sitePolicy(topology, 'vpn', 'inboundMapId', [{ action: 'prepend', prepend: [65001] }])
    result = simulateAzNet(topology)
    expect(result.siteRibs.site.find((route) => route.prefix === '10.1.0.0/16')?.asPath).toEqual([65001, 65515])
  })

  it.each(['permit', 'summarize'] as const)('rejects received own-AS loops before inbound %s policy can transform them', (action) => {
    const topology = transitTopology('Vpn')
    sitePolicy(topology, 'vpn', 'inboundMapId', [{ action, summaryPrefixes: ['10.0.0.0/8'] }])
    const loop = { prefix: '10.1.0.0/16', asPath: [65515, 65001] }
    expect(applyAzSiteRouteMap(topology, 'site', 'vpn', 'inbound', [loop])).toEqual([])
    topology.sites[0].routeMapAssignments = []
    expect(applyAzSiteRouteMap(topology, 'site', 'vpn', 'inbound', [loop])).toEqual([])
  })

  it('retains a locally prepended VPN alternative alongside the preferred ER advertisement', () => {
    const topology = transitTopology()
    topology.vnets[0].gateways.push({ id: 'vpn-gw', name: 'VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true })
    topology.vpnConnections.push({ id: 'vpn', name: 'VPN', siteId: 'site', targetKind: 'vnet-gateway',
      targetId: 'vpn-gw', bgpEnabled: true, enabled: true })
    sitePolicy(topology, 'vpn', 'inboundMapId', [{ action: 'prepend', prepend: [65001, 65001, 65001] }])
    const routes = simulateAzNet(topology).siteRibs.site.filter((route) => route.prefix === '10.1.0.0/16')
    expect(routes).toHaveLength(2)
    expect(routes.find((route) => route.connectionId === 'vpn')).toMatchObject({
      preferred: false, asPath: [65001, 65001, 65001, 65515],
    })
    expect(routes.find((route) => route.connectionId === 'er-site')).toMatchObject({ preferred: true, asPath: [12076] })
  })

  it('summarizes site advertisements without changing local routes and leaves static VPN routes unfiltered', () => {
    const topology = transitTopology('Vpn')
    sitePolicy(topology, 'vpn', 'outboundMapId', [{
      action: 'summarize', prefixes: ['172.16.0.0/24'], summaryPrefixes: ['172.16.0.0/16'],
    }])
    let result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw.map((route) => route.prefix)).toEqual(['172.16.0.0/16'])
    expect(result.gatewayRibs.gw[0].asPath).toEqual([65001])
    expect(result.gatewayRibs.gw[0].forwardingRoutes?.[0].prefix).toBe('172.16.0.0/24')
    expect(traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '172.16.99.4').status).not.toBe('delivered')
    expect(result.siteRibs.site.some((route) => route.prefix === '172.16.0.0/24' && route.nextHopKind === 'local')).toBe(true)
    topology.vpnConnections[0].bgpEnabled = false
    topology.routeMaps![0].rules[0].action = 'drop'
    result = simulateAzNet(topology)
    expect(result.gatewayRibs.gw[0].prefix).toBe('172.16.0.0/24')
    expect(result.gatewayRibs.gw[0].asPath).toEqual([])
  })

  it('applies both site-link policy directions, validates ownership and cleans deleted connection references', () => {
    const topology = transitTopology('Vpn')
    topology.sites.push({ id: 'branch', name: 'Branch', asn: 65002, prefixes: ['192.168.0.0/24'] })
    topology.siteLinks.push({ id: 'backdoor', name: 'Backdoor', siteAId: 'site', siteBId: 'branch', enabled: true })
    sitePolicy(topology, 'backdoor', 'outboundMapId', [{ action: 'drop', prefixes: ['172.16.0.0/24'] }])
    expect(simulateAzNet(topology).siteRibs.branch.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    topology.routeMaps![0].rules[0].action = 'permit'
    topology.routeMaps!.push({ id: 'branch-map', name: 'Branch import', siteId: 'branch',
      rules: [{ ...topology.routeMaps![0].rules[0], id: 'branch-rule', action: 'drop' }] })
    topology.sites[1].routeMapAssignments = [{ connectionId: 'backdoor', inboundMapId: 'branch-map' }]
    expect(simulateAzNet(topology).siteRibs.branch.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
    expect(validateAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual([])
    topology.routeMaps![0].rules[0].prepend = [-1]
    expect(validateAzNetTopology(topology).join(' ')).toContain('Invalid ASN')
    topology.routeMaps![0].rules[0].prepend = []
    topology.sites[1].routeMapAssignments[0].inboundMapId = 'site-map'
    expect(validateAzNetTopology(topology).join(' ')).toContain('same site')
    topology.siteLinks = []
    pruneAzSiteRouteMaps(topology)
    expect(topology.sites.every((site) => !site.routeMapAssignments?.length)).toBe(true)
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(generateAzNetBicep(topology).warnings.join(' ')).toContain('not deployed')
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('coalesces site inbound summaries across all advertisements on %s', (transport) => {
    const topology = transitTopology(transport)
    sitePolicy(topology, transport === 'Vpn' ? 'vpn' : 'er-site', 'inboundMapId', [{
      action: 'summarize', match: 'contains', prefixes: ['10.0.0.0/8'], summaryPrefixes: ['10.0.0.0/8'],
    }])
    const summaries = simulateAzNet(topology).siteRibs.site.filter((route) => route.prefix === '10.0.0.0/8')
    expect(summaries).toHaveLength(1)
    expect(summaries[0].forwardingRoutes).toHaveLength(2)
    expect(summaries[0].asPath).toEqual([])
  })

  it.each(['appliance', 'vwan-hub'] as const)('applies site route maps and traces both directions on %s VPN attachments', (targetKind) => {
    const topology = transitTopology('Vpn')
    const connection = topology.vpnConnections[0]
    connection.targetKind = targetKind
    connection.targetId = 'target'
    if (targetKind === 'appliance') {
      topology.vnets[0].subnets.push({ id: 'nva-subnet', name: 'NVA', prefix: '10.0.2.0/24' })
      topology.vnets[0].appliances.push({
        id: 'target', name: 'BGP NVA', kind: 'nva-vm', subnetId: 'nva-subnet', privateIp: '10.0.2.4',
        asn: 65010, bgpEnabled: true, enableIpForwarding: true, staticRoutes: [],
      })
      topology.vnets[0].routeServer = {
        id: 'ars', name: 'ARS', enabled: true, branchToBranchTraffic: false,
        hubRoutingPreference: 'ASPath', peerApplianceIds: ['target'],
      }
    } else {
      topology.vwanHubs.push({
        id: 'target', name: 'Virtual hub', region: 'West Europe', preference: 'ASPath',
        routingIntent: { private: false, internet: false },
      })
      for (const vnet of topology.vnets) vnet.vwanHubAttachment = { hubId: 'target', enabled: true }
    }
    let result = simulateAzNet(topology)
    expect(traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site' }, '10.1.1.4').status).toBe('delivered')
    expect(traceAzNetFlow(topology, result, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '172.16.0.4').status).toBe('delivered')
    sitePolicy(topology, 'vpn', 'inboundMapId', [{ action: 'drop', prefixes: ['10.1.0.0/16'] }])
    result = simulateAzNet(topology)
    expect(result.siteRibs.site.some((route) => route.prefix === '10.1.0.0/16')).toBe(false)
    sitePolicy(topology, 'vpn', 'outboundMapId', [{ action: 'drop', prefixes: ['172.16.0.0/24'] }])
    result = simulateAzNet(topology)
    const rib = targetKind === 'appliance' ? result.routeServerRibs.ars : result.vwanHubRibs.target
    expect(rib.some((route) => route.prefix === '172.16.0.0/24')).toBe(false)
  })

  it.each([
    ['', true, false],
    ['10.0.0.0/8', false, false],
    ['192.168.0.0/16', true, false],
    ['10.1.1.0/24', true, false],
    ['10.0.0.0/8', true, true],
    ['10.1.0.0/16', true, true],
  ] as const)('suppresses peering routes only with a full active replacement (%s, enabled=%s)', (prefix, enabled, suppressed) => {
    const topology = transitTopology()
    topology.udrTables = [{
      id: 'return', name: 'Return table', disableBgpRoutePropagation: false, disablePeeringRoutePropagation: true,
      routes: prefix ? [{ id: 'replacement', name: 'Replacement', prefix, enabled, nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4' }] : [],
    }]
    topology.vnets[0].subnets[0].routeTableId = 'return'
    const table = simulateAzNet(topology).subnetTables.gateway
    expect(table.peeringPropagationDisabled).toBe(true)
    expect(table.suppressedPeeringRoutes.length > 0).toBe(suppressed)
    expect(table.routes.some((route) => route.active && route.nextHopType === 'VNetPeering')).toBe(!suppressed)
    expect(lookupSubnetEffectiveRoute(table, '10.1.2.4')?.nextHopType).toBe(suppressed ? 'VirtualAppliance' : 'VNetPeering')
  })

  function inspectedTransitTopology() {
    const topology = transitTopology('Vpn')
    topology.vnets[0].subnets.push({ id: 'fw-subnet', name: 'AzureFirewallSubnet', prefix: '10.0.2.0/24' })
    topology.vnets[0].appliances.push({
      id: 'fw', name: 'Inspection firewall', kind: 'azure-firewall', subnetId: 'fw-subnet',
      privateIp: '10.0.2.4', enableIpForwarding: true, inspectsTraffic: true, staticRoutes: [],
    })
    topology.udrTables = [
      { id: 'return', name: 'Return table', disableBgpRoutePropagation: false, disablePeeringRoutePropagation: true, routes: [] },
      { id: 'outbound', name: 'Outbound table', disableBgpRoutePropagation: true,
        routes: [{ id: 'fw-default', name: 'Inspect outbound', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true }] },
    ]
    topology.vnets[0].subnets[0].routeTableId = 'return'
    topology.vnets[1].subnets[0].routeTableId = 'outbound'
    return topology
  }

  it('reports the real return-path asymmetry when peering suppression is configured without a UDR', () => {
    const topology = inspectedTransitTopology()
    const simulation = simulateAzNet(topology)
    const finding = analyzeAzNetConnectivity(topology, simulation, expectedPair).findings[0]
    expect(finding).toMatchObject({ category: 'asymmetric-firewall-bypass', severity: 'warning' })
    expect(finding.summary).toContain('No active covering UDR to suppress VNet peering routes in Hub/GatewaySubnet')
    expect(finding.summary).not.toContain('matched only the 0.0.0.0/0 Internet')
    expect(finding.inspection?.forward).toMatchObject({
      sourceIp: '10.1.1.4', destinationIp: '172.16.0.4', inspected: ['Inspection firewall'], bypassed: [],
    })
    expect(finding.inspection?.reverse).toMatchObject({
      sourceIp: '172.16.0.4', destinationIp: '10.1.1.4', inspected: [], bypassed: ['Inspection firewall'],
    })
    expect(finding.inspection?.reverse.routes).toContainEqual(expect.objectContaining({
      vnetId: 'hub', subnetId: 'gateway', prefix: '10.1.0.0/16', source: 'System', routeTable: 'Return table',
    }))
    expect(finding.inspection?.repairs).toEqual([expect.objectContaining({
      direction: 'reverse', vnetId: 'hub', subnetId: 'gateway', tableName: 'Return table',
      prefix: '10.1.1.0/24', nextHopIp: '10.0.2.4', replacing: false,
    })])
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables.gateway, '10.1.1.4')?.nextHopType).toBe('VNetPeering')
    topology.udrTables[0].routes.push({
      id: 'return-fw', name: 'Inspect return', prefix: '10.0.0.0/8', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true,
    })
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings).toEqual([])
  })

  it('retains the correct direction when the site is the source and never mutates the topology to propose a repair', () => {
    const topology = inspectedTransitTopology()
    const before = structuredClone(topology)
    const finding = analyzeAzNetConnectivity(topology, simulateAzNet(topology), {
      scope: 'pair', sourceKey: expectedPair.destinationKey, destinationKey: expectedPair.sourceKey,
    }).findings[0]
    expect(finding.inspection?.forward.bypassed).toEqual(['Inspection firewall'])
    expect(finding.inspection?.reverse.inspected).toEqual(['Inspection firewall'])
    expect(finding.inspection?.repairs[0]).toMatchObject({ direction: 'forward', subnetId: 'gateway' })
    expect(topology).toEqual(before)
  })

  it('shows differing inspected appliances without proposing an unverified single-hop replacement for a service chain', () => {
    const topology = inspectedTransitTopology()
    topology.vnets[0].subnets.push({ id: 'nva-subnet', name: 'NVA', prefix: '10.0.3.0/24' })
    topology.vnets[0].appliances.push({
      id: 'other-inspection', name: 'Return NVA', kind: 'nva-vm', subnetId: 'nva-subnet',
      privateIp: '10.0.3.4', enableIpForwarding: true, inspectsTraffic: true, staticRoutes: [],
    })
    topology.udrTables[0].routes.push({ id: 'return-nva', name: 'Return NVA', prefix: '10.1.0.0/16',
      enabled: true, nextHopType: 'VirtualAppliance', nextHopIp: '10.0.3.4' })
    const finding = analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings[0]
    expect(finding.inspection?.forward.inspected).toEqual(['Inspection firewall'])
    expect(finding.inspection?.forward.bypassed).toEqual(['Return NVA'])
    expect(finding.inspection?.reverse.inspected).toEqual(['Return NVA'])
    expect(finding.inspection?.reverse.bypassed).toEqual(['Inspection firewall'])
    expect(finding.inspection?.repairs).toEqual([])
  })

  it('does not propose a route-table edit for an invalid regional association or describe unknown routing as a bypass', () => {
    const topology = inspectedTransitTopology()
    topology.udrTables[0].region = 'eastus'
    const finding = analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings[0]
    expect(finding.category).toBe('routing-not-assessed')
    expect(finding.inspection).toBeUndefined()
  })

  it('groups a shared return-UDR cause while retaining each flow and recomputing partial repairs', () => {
    const topology = inspectedTransitTopology()
    topology.vnets[1].subnets.push({ id: 'work2', name: 'Workload 2', prefix: '10.1.2.0/24', routeTableId: 'outbound' })
    topology.sites[0].prefixes.push('172.17.0.0/24')
    const analyze = () => {
      const simulation = simulateAzNet(topology)
      return groupAzNetFindings([
        ...runAzNetDiagnostics(topology, simulation, { includePairAnalysis: false }),
        ...analyzeAzNetConnectivity(topology, simulation, { scope: 'onprem' }).findings,
      ]).filter((entry) => entry.category === 'asymmetric-firewall-bypass')
    }
    const [root] = analyze()
    expect(analyze()).toHaveLength(1)
    expect(azFindingImpact([root], getAzNetEndpoints(topology))).toEqual({ pairs: 4, workloads: 2, sites: 1, prefixes: 4 })
    expect(azFindingFlows([root])).toHaveLength(4)
    expect(root.occurrences?.every((entry) => entry.sampleFlow)).toBe(true)
    topology.udrTables[0].routes.push({
      id: 'partial-return', name: 'Partial repair', prefix: '10.1.1.0/24',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true,
    })
    const [remaining] = analyze()
    expect(remaining.id).toBe(root.id)
    expect(azFindingImpact([remaining], getAzNetEndpoints(topology)).pairs).toBe(2)
    expect(azFindingFlows([remaining]).every((entry) => entry.sampleFlow?.source.kind === 'subnet' &&
      entry.sampleFlow.source.subnetId === 'work2')).toBe(true)
    topology.udrTables[0].routes[0].prefix = '10.1.0.0/16'
    expect(analyze()).toEqual([])
  })

  it('keeps independent return-route objects and connectivity faults separate despite equal messages', () => {
    const topology = inspectedTransitTopology()
    const first = analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings[0]
    topology.vnets[0].subnets[0].id = 'other-gateway-subnet'
    const second = analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings[0]
    expect(first.summary).toBe(second.summary)
    expect(groupAzNetFindings([first, second])).toHaveLength(2)
    const disconnected = transitTopology('Vpn')
    disconnected.vpnConnections[0].enabled = false
    const failed = analyzeAzNetConnectivity(disconnected, simulateAzNet(disconnected), expectedPair).findings[0]
    expect(groupAzNetFindings([first, failed]).map((entry) => entry.category))
      .toEqual(['asymmetric-firewall-bypass', 'connectivity-failure'])
  })

  it.each([
    ['Disabled', '10.1.1.20/32', true, 'InterfaceEndpoint'],
    ['NetworkSecurityGroupEnabled', '10.1.1.20/32', true, 'InterfaceEndpoint'],
    ['RouteTableEnabled', '', true, 'InterfaceEndpoint'],
    ['RouteTableEnabled', '0.0.0.0/0', true, 'InterfaceEndpoint'],
    ['RouteTableEnabled', '10.1.0.0/16', true, 'InterfaceEndpoint'],
    ['RouteTableEnabled', '10.9.0.0/24', true, 'InterfaceEndpoint'],
    ['RouteTableEnabled', '10.1.0.0/20', false, 'InterfaceEndpoint'],
    ['Enabled', '10.1.0.0/20', true, 'VirtualAppliance'],
    ['RouteTableEnabled', '10.1.1.20/32', true, 'VirtualAppliance'],
  ] as const)('requires PE route policies and a qualifying active UDR (%s, %s, enabled=%s)', (policy, prefix, enabled, nextHopType) => {
    const topology = transitTopology()
    topology.vnets[1].prefixes = ['10.1.0.0/20', '10.9.0.0/16']
    Object.assign(topology.vnets[1].subnets[0], {
      privateEndpointNetworkPolicies: policy,
      privateEndpoints: [{ id: 'pe', name: 'Private endpoint', ipAddress: '10.1.1.20', serviceName: 'Storage' }],
    })
    topology.udrTables = [{
      id: 'pe-table', name: 'PE inspection', disableBgpRoutePropagation: false,
      routes: prefix ? [{ id: 'pe-udr', name: 'PE next hop', prefix, enabled, nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4' }] : [],
    }]
    topology.vnets[0].subnets[0].routeTableId = 'pe-table'
    const table = simulateAzNet(topology).subnetTables.gateway
    expect(lookupSubnetEffectiveRoute(table, '10.1.1.20')?.nextHopType).toBe(nextHopType)
    expect(table.routes.find((route) => route.nextHopType === 'InterfaceEndpoint')?.active).toBe(nextHopType === 'InterfaceEndpoint')
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('summarizes covered VNet advertisements over %s and retains uncovered spaces', (transport) => {
    const topology = transitTopology(transport)
    topology.vnets[0].prefixes.push('192.168.0.0/16')
    topology.vnets[1].prefixes.push('10.32.0.0/16')
    const advertised = () => simulateAzNet(topology).siteRibs.site.filter((r) => r.preferred && r.nextHopKind !== 'local')
    const original = advertised()
    topology.vnets[0].summarizedGatewayPrefixes = []
    expect(advertised()).toEqual(original)
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/15', '198.18.0.0/15']
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(advertised().map((r) => r.prefix).sort()).toEqual(['10.0.0.0/15', '10.32.0.0/16', '192.168.0.0/16', '198.18.0.0/15'].sort())
    expect(advertised().find((r) => r.prefix === '10.0.0.0/15')?.explanation).toContain('Advertised gateway summary')
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings).toEqual([])
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/17']
    expect(advertised().map((r) => r.prefix)).toContain('10.0.0.0/16')
    topology.vnets[0].summarizedGatewayPrefixes = []
    expect(advertised()).toEqual(original)
  })

  it.each([
    ['ExpressRoute', 'inboundMapId'], ['ExpressRoute', 'outboundMapId'],
    ['Vpn', 'inboundMapId'], ['Vpn', 'outboundMapId'],
  ] as const)('lets an ARS %s %s association override gateway summaries only on that connection', (transport, direction) => {
    const topology = arsTopology(transport)
    const hub = topology.vnets[0]
    const ars = hub.routeServer!
    hub.summarizedGatewayPrefixes = ['10.0.0.0/15', '198.18.0.0/15']
    hub.gateways.push({ ...hub.gateways[0], id: 'control-gw' })
    topology.sites.push({ ...topology.sites[0], id: 'control-site', prefixes: ['172.17.0.0/24'] })
    if (transport === 'ExpressRoute') {
      topology.erLocations.push({ ...topology.erLocations[0], id: 'control-er' })
      topology.erLinks.push(
        { id: 'control-gateway-link', name: 'Control gateway', locationId: 'control-er', targetKind: 'vnet-gateway', targetId: 'control-gw', enabled: true },
        { id: 'control-site-link', name: 'Control site', locationId: 'control-er', targetKind: 'site', targetId: 'control-site', enabled: true },
      )
    } else {
      topology.vpnConnections.push({ ...topology.vpnConnections[0], id: 'control-vpn', targetId: 'control-gw', siteId: 'control-site' })
    }
    const advertised = (siteId: string) => simulateAzNet(topology).siteRibs[siteId]
      .filter((route) => route.preferred && route.advertisedSummaryFrom).map((route) => route.prefix).sort()
    const summaries = ['10.0.0.0/15', '198.18.0.0/15']
    expect(advertised('site')).toEqual(summaries)
    ars.routeMapAssignments = [{ connectionId: 'nva:one', [direction]: 'ars-map' }]
    expect(advertised('site')).toEqual(summaries)
    ars.routeMapAssignments.push({ connectionId: 'gateway:gw', [direction]: 'ars-map' })
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(advertised('site')).toEqual([])
    expect(advertised('control-site')).toEqual(summaries)
    const routes = simulateAzNet(topology).siteRibs.site.filter((route) => route.preferred).map((route) => route.prefix)
    expect(routes).toEqual(expect.arrayContaining(['10.0.0.0/16', '10.1.0.0/16']))
    ars.routeMapAssignments.pop()
    expect(advertised('site')).toEqual(summaries)
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('ignores remote-spoke summaries and requires GatewaySubnet for %s summaries', (transport) => {
    const topology = transitTopology(transport)
    topology.vnets[1].summarizedGatewayPrefixes = ['198.18.0.0/15']
    const advertised = () => simulateAzNet(topology).siteRibs.site.filter((r) => r.preferred && r.nextHopKind !== 'local').map((r) => r.prefix)
    expect(advertised().sort()).toEqual(['10.0.0.0/16', '10.1.0.0/16'])
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/15']
    topology.vnets[0].subnets = []
    expect(advertised().sort()).toEqual(['10.0.0.0/16', '10.1.0.0/16'])
    expect(runAzNetDiagnostics(topology, simulateAzNet(topology))).toContainEqual(expect.objectContaining({
      category: 'gateway-prefix-summary', vnetId: 'hub', summary: expect.stringContaining('Stored only'),
    }))
    topology.vnets[0].gateways[0].enabled = false
    expect(advertised()).toEqual([])
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('does not turn a %s advertised summary into forwarding or gateway transit', (transport) => {
    const topology = transitTopology(transport)
    topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
    let simulation = simulateAzNet(topology)
    expect(simulation.subnetTables.gateway.routes.some((r) => r.prefix === '10.0.0.0/8' && r.nextHopType !== 'None')).toBe(false)
    const hole = traceAzNetFlow(topology, simulation, { kind: 'site', siteId: 'site' }, '10.99.1.4')
    expect(hole.status).toBe('dropped-blackhole')
    expect(hole.hops.some((h) => h.nodeKind === 'vnet-gateway')).toBe(true)
    topology.vnets[0].summarizedGatewayPrefixes.push('198.18.0.0/15')
    simulation = simulateAzNet(topology)
    expect(traceAzNetFlow(topology, simulation, { kind: 'site', siteId: 'site' }, '198.18.1.4').status).toBe('dropped-blackhole')
    topology.vnetPeerings[0].aToB.allowGatewayTransit = false
    topology.vnetPeerings[0].bToA.useRemoteGateways = false
    simulation = simulateAzNet(topology)
    expect(traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '172.16.0.4').status).not.toBe('delivered')
  })

  it('keeps NVA prefixes learned through ARS while summarizing only VNet address spaces', () => {
    const topology = transitTopology()
    const hub = topology.vnets[0]
    hub.summarizedGatewayPrefixes = ['10.0.0.0/8']
    hub.subnets.push({ id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.0.3.0/27' },
      { id: 'nva-subnet', name: 'NVA', prefix: '10.0.2.0/24' })
    hub.routeServer = { id: 'ars', name: 'Route Server', enabled: true, branchToBranchTraffic: true,
      hubRoutingPreference: 'ExpressRoute', peerApplianceIds: ['nva'], subnetId: 'ars-subnet' }
    hub.appliances.push({ id: 'nva', name: 'Router', kind: 'nva-vm', subnetId: 'nva-subnet', privateIp: '10.0.2.4',
      enableIpForwarding: true, bgpEnabled: true, asn: 65020, advertisedPrefixes: ['10.50.0.0/16'], staticRoutes: [] })
    const routes = simulateAzNet(topology).siteRibs.site.filter((r) => r.preferred).map((r) => r.prefix)
    expect(routes).toContain('10.0.0.0/8')
    expect(routes).toContain('10.50.0.0/16')
  })

  it.each([
    [['10.0.0.0/8', '10.1.0.0/16'], 'overlap'],
    [['10.0.0.0/8', '10.0.0.0/8'], 'overlap'],
    [['fd00::/48'], 'IPv4'],
    [['10.1.1.4/24'], 'invalid advertised gateway prefix'],
    ['10.0.0.0/8', 'must be an array'],
    [[42], 'invalid advertised gateway prefix'],
  ])('rejects invalid advertised gateway prefix lists %j', (prefixes, error) => {
    const topology = transitTopology()
    topology.vnets[0].summarizedGatewayPrefixes = prefixes as unknown as string[]
    expect(validateAzNetTopology(topology).join(' ')).toContain(error)
  })

  it('imports ARM and flattened SDK gateway summaries, round-trips JSON, and exports the supported ARM shape', () => {
    const properties = {
      addressSpace: { addressPrefixes: ['10.0.0.0/16'] },
      summarizedGatewayPrefixes: { addressPrefixes: ['10.0.0.0/8', '198.18.0.0/15'] },
      subnets: [],
    }
    for (const format of [{ properties }, properties]) {
      const capture = { kind: 'azure-network-capture', version: 2, resourceGroup: 'rg',
        vnets: [{ id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/hub', name: 'Hub', location: 'westeurope', ...format }] }
      const imported = importAzNetCapture(capture).topology
      expect(imported.vnets[0].summarizedGatewayPrefixes).toEqual(['10.0.0.0/8', '198.18.0.0/15'])
      expect(validateAzNetTopology(JSON.parse(JSON.stringify(imported)))).toEqual([])
      const exported = generateAzNetBicep(imported).text
      expect(exported).toContain('Microsoft.Network/virtualNetworks@2025-07-01')
      expect(exported).toContain("summarizedGatewayPrefixes: {\n      addressPrefixes: [\n        '10.0.0.0/8'\n        '198.18.0.0/15'")
      imported.vnets[0].summarizedGatewayPrefixes = []
      expect(generateAzNetBicep(imported).text).toContain('summarizedGatewayPrefixes: {\n      addressPrefixes: [\n      ]')
    }
    const bad = { ...properties, summarizedGatewayPrefixes: { addressPrefixes: ['10.0.0.0/8', '10.1.0.0/16'] } }
    expect(() => importAzNetCapture({ kind: 'azure-network-capture', version: 2, resourceGroup: 'rg', vnets: [{ name: 'Hub', ...bad }] })).toThrow(/overlap/)
  })

  it('checks distinct on-premises sites across their prefixes in landscape scope and clears repaired failures', () => {
    const topology = createEmptyAzNetTopology()
    topology.sites = [
      { id: 'a', name: 'A', asn: 65001, prefixes: ['10.10.0.0/24', '10.11.0.0/24', '10.10.0.0/24'] },
      { id: 'b', name: 'B', asn: 65002, prefixes: ['10.20.0.0/24'] },
      { id: 'c', name: 'C', asn: 65003, prefixes: ['10.30.0.0/24'] },
    ]
    const scope = { scope: 'landscape' } as const
    const disconnected = analyzeAzNetConnectivity(topology, simulateAzNet(topology), scope)
    expect(disconnected).toMatchObject({ checked: 5, total: 5, complete: true })
    expect(disconnected.findings).toHaveLength(5)
    expect(new Set(disconnected.findings.map((finding) => finding.id)).size).toBe(5)
    for (const finding of disconnected.findings) {
      expect(finding).toMatchObject({ category: 'connectivity-failure', severity: 'error' })
      expect(finding.sampleFlow!.source).not.toEqual(finding.sampleFlow!.destination)
      expect(finding.summary).toContain('Forward')
      expect(finding.summary).toContain('Return')
    }
    topology.siteLinks = [
      { id: 'ab', name: 'A-B', siteAId: 'a', siteBId: 'b', enabled: true },
      { id: 'bc', name: 'B-C', siteAId: 'b', siteBId: 'c', enabled: true },
    ]
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), scope).findings).toEqual([])
  })

  it('includes workload and distinct-site pairs without treating infrastructure or self pairs as workloads', () => {
    const topology = transitTopology()
    topology.vnets[0].subnets.push({ id: 'hub-work', name: 'Hub workload', prefix: '10.0.1.0/24' })
    topology.sites.push({ id: 'other', name: 'Other site', asn: 65002, prefixes: ['172.18.0.0/24'] })
    const report = analyzeAzNetConnectivity(topology, simulateAzNet(topology), { scope: 'landscape' })
    expect(report).toMatchObject({ checked: 6, total: 6, complete: true })
    expect(report.findings.some((finding) => finding.sourceKey?.startsWith('site:') &&
      finding.destinationKey?.startsWith('site:'))).toBe(true)
    expect(report.findings.some((finding) => finding.sourceKey?.endsWith(':gateway') ||
      finding.destinationKey?.endsWith(':gateway'))).toBe(false)
  })

  it('exposes incomplete landscape coverage when the shared pair budget is exhausted', () => {
    const topology = createEmptyAzNetTopology()
    topology.sites = Array.from({ length: 22 }, (_, i) => ({
      id: `site-${i}`, name: `Site ${i}`, asn: 65000 + i, prefixes: [`10.${i}.0.0/24`],
    }))
    const report = analyzeAzNetConnectivity(topology, simulateAzNet(topology), { scope: 'landscape' })
    expect(report).toMatchObject({ checked: 200, total: 231, complete: false })
    expect(report.findings).toHaveLength(200)
  })

  it('continues the exact landscape beyond the pair cap without repeating or omitting flow evidence', () => {
    const topology = createEmptyAzNetTopology()
    topology.sites = Array.from({ length: 22 }, (_, i) => ({
      id: `site-${i}`, name: `Site ${i}`, asn: 65000 + i, prefixes: [`10.${i}.0.0/24`],
    }))
    const simulation = simulateAzNet(topology)
    const endpoints = getAzNetEndpoints(topology).filter((endpoint) => endpoint.group === 'site')
    const pairs = endpoints.flatMap((a, i) => endpoints.slice(i + 1).map((b) => [a, b]))
    const expected = [
      ...analyzeAzNetConnectivity(topology, simulation, { scope: 'landscape' }).findings,
      ...pairs.slice(200).flatMap(([a, b]) => analyzeAzNetConnectivity(topology, simulation, {
        scope: 'pair', sourceKey: a.key, destinationKey: b.key,
      }).findings),
    ]
    const run = createAzNetConnectivityAnalysis(topology, simulation, { scope: 'landscape' })
    topology.sites[0].prefixes.push('192.0.2.0/24')
    let report = run.advance({ maxPairs: 17 })
    expect(report).toMatchObject({
      checked: 17, total: 231, complete: false, limitsReached: ['maxPairs'],
      continuation: { status: 'paused', remainingPairs: 214 },
    })
    while (report.continuation.status === 'paused' && report.checked < 231) {
      const previous = report.checked
      report = run.advance({ maxPairs: 17 })
      expect(report.checked - previous).toBeLessThanOrEqual(17)
      expect(report.continuation.remainingPairs).toBe(231 - report.checked)
    }
    expect(report).toMatchObject({ checked: 231, total: 231, complete: true, limitsReached: [], continuation: { status: 'complete', remainingPairs: 0 } })
    expect(report.findings).toEqual(expected)
    expect(new Set(report.findings.map((finding) => finding.id)).size).toBe(231)
  })

  it('supports zero-time pauses, bounded continuation and cancellation without treating unassessed pairs as healthy', () => {
    const topology = transitTopology()
    const run = createAzNetConnectivityAnalysis(topology, simulateAzNet(topology), expectedPair)
    expect(run.advance({ maxMillis: 0 })).toMatchObject({
      checked: 0, total: 1, complete: false, limitsReached: ['maxMillis'], continuation: { status: 'paused', remainingPairs: 1 },
    })
    const cancelled = run.cancel()
    expect(cancelled).toMatchObject({ checked: 0, complete: false, continuation: { status: 'cancelled', remainingPairs: 1 } })
    expect(run.advance()).toEqual(cancelled)
    expect(() => run.advance({ maxPairs: NaN })).toThrow('Invalid connectivity analysis budget.')
    const completed = createAzNetConnectivityAnalysis(topology, simulateAzNet(topology), expectedPair).advance({ maxPairs: 1 })
    expect(completed).toMatchObject({ checked: 1, complete: true, continuation: { status: 'complete', remainingPairs: 0 } })
  })

  it('does not expose missing selected endpoints as healthy or resumable pairs', () => {
    const topology = transitTopology()
    const run = createAzNetConnectivityAnalysis(topology, simulateAzNet(topology), {
      scope: 'pair', sourceKey: 'removed-source', destinationKey: 'removed-destination',
    })
    const report = run.advance()
    expect(report).toMatchObject({
      checked: 0, total: 1, complete: false, continuation: { status: 'unavailable', remainingPairs: 1 },
    })
    expect(run.advance()).toEqual(report)
  })

  it.each(['ExpressRoute', 'Vpn'] as const)('analyzes %s transit loss in both directions and clears findings after repair', (transport) => {
    const topology = transitTopology(transport)
    const analyze = () => analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair)
    expect(analyze()).toMatchObject({ checked: 1, total: 1, complete: true, findings: [] })
    for (const disabled of ['remote', 'transit', 'both']) {
      topology.vnetPeerings[0].bToA.useRemoteGateways = disabled === 'transit'
      topology.vnetPeerings[0].aToB.allowGatewayTransit = disabled === 'remote'
      const finding = analyze().findings[0]
      expect(finding).toMatchObject({ category: 'connectivity-failure', severity: 'error', peeringId: 'peer' })
      expect(finding.summary).toContain('Return')
      expect(finding.summary).toContain('useRemoteGateways / allowGatewayTransit')
      topology.vnetPeerings[0].bToA.useRemoteGateways = true
      topology.vnetPeerings[0].aToB.allowGatewayTransit = true
      expect(analyze().findings).toEqual([])
    }
  })

  it('distinguishes intentional suppression from a failed expected flow and honors alternate UDR paths', () => {
    const topology = JSON.parse(readFileSync(resolve(process.cwd(), 'samples', 'azure-net', 'uc1-hub-spoke-nva-ars-baseline.json'), 'utf8')) as AzNetTopology
    const table = topology.udrTables.find((t) => t.id === 'rt-spoke1')!
    table.disableBgpRoutePropagation = true
    const scope = { scope: 'pair', sourceKey: 'subnet:vnet-spoke1:sub-spoke1-work', destinationKey: 'site:site-branch1:10.250.0.0/16' } as const
    const simulation = simulateAzNet(topology)
    expect(simulation.subnetTables['sub-spoke1-work'].suppressedBgpRoutes.length).toBeGreaterThan(0)
    expect(analyzeAzNetConnectivity(topology, simulation, scope).findings).toEqual([])
    table.routes = table.routes.filter((r) => r.id !== 'udr-spoke1-to-branch')
    const isolatedSimulation = simulateAzNet(topology)
    expect(runAzNetDiagnostics(topology, isolatedSimulation)).toContainEqual(expect.objectContaining({
      category: 'bgp-routes-suppressed', subnetId: 'sub-spoke1-work', severity: 'info',
    }))
    expect(analyzeAzNetConnectivity(topology, isolatedSimulation, scope).findings[0]?.category).toBe('connectivity-failure')
  })

  it('reports a missing ER return advertisement even when a UDR preserves the outbound path', () => {
    const topology = transitTopology()
    topology.udrTables = [{
      id: 'rt', name: 'Explicit next hop', disableBgpRoutePropagation: false,
      routes: [{ id: 'onprem', name: 'On-prem', prefix: '172.16.0.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.2.4', enabled: true }],
    }]
    topology.vnets[0].subnets.push({ id: 'nva-sub', name: 'NVA', prefix: '10.0.2.0/24' })
    topology.vnets[0].appliances.push({
      id: 'nva', name: 'Router', kind: 'nva-vm', subnetId: 'nva-sub', privateIp: '10.0.2.4',
      enableIpForwarding: true, staticRoutes: [],
    })
    topology.vnets[1].subnets[0].routeTableId = 'rt'
    topology.vnetPeerings[0].bToA.useRemoteGateways = false
    const simulation = simulateAzNet(topology)
    const pair = traceAzNetPair(topology, simulation,
      { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '10.1.1.4',
      { kind: 'site', siteId: 'site' }, '172.16.0.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).not.toBe('delivered')
    expect(analyzeAzNetConnectivity(topology, simulation, expectedPair).findings[0].summary).toContain('Return')
  })

  it('does not report lost gateway transit when an alternate local ER path still delivers both ways', () => {
    const topology = transitTopology()
    topology.vnetPeerings[0].aToB.allowGatewayTransit = false
    topology.vnetPeerings[0].bToA.useRemoteGateways = false
    topology.vnets[1].gateways.push({
      id: 'spoke-gw', name: 'Alternate gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true,
    })
    topology.vnets[1].subnets.push({ id: 'spoke-gateway', name: 'GatewaySubnet', prefix: '10.1.255.0/27' })
    topology.erLinks.push({
      id: 'alternate', name: 'Alternate circuit connection', locationId: 'er',
      targetKind: 'vnet-gateway', targetId: 'spoke-gw', enabled: true,
    })
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings).toEqual([])
  })

  it.each(['blackhole', 'unreachable', 'loop'] as const)('reports an actual %s in the expected forwarding path', (failure) => {
    const topology = transitTopology()
    topology.udrTables.push({
      id: 'bad-path', name: 'Broken route', disableBgpRoutePropagation: false,
      routes: [{
        id: 'broken', name: 'Broken', prefix: '172.16.0.0/24', enabled: true,
        nextHopType: failure === 'blackhole' ? 'None' : 'VirtualAppliance',
        nextHopIp: failure === 'loop' ? '10.0.2.4' : '10.0.99.4',
      }],
    })
    topology.vnets[1].subnets[0].routeTableId = 'bad-path'
    if (failure === 'loop') {
      topology.vnets[0].subnets.push({ id: 'nva-sub', name: 'NVA', prefix: '10.0.2.0/24', routeTableId: 'bad-path' })
      topology.vnets[0].appliances.push({
        id: 'nva', name: 'Looping router', kind: 'nva-vm', subnetId: 'nva-sub', privateIp: '10.0.2.4',
        enableIpForwarding: true,
        staticRoutes: [{ id: 'to-second', prefix: '172.16.0.0/24', nextHopKind: 'appliance', nextHopIp: '10.0.2.5', enabled: true }],
      }, {
        id: 'second-nva', name: 'Second router', kind: 'nva-vm', subnetId: 'nva-sub', privateIp: '10.0.2.5',
        enableIpForwarding: true,
        staticRoutes: [{ id: 'to-first', prefix: '172.16.0.0/24', nextHopKind: 'appliance', nextHopIp: '10.0.2.4', enabled: true }],
      })
    }
    const simulation = simulateAzNet(topology)
    const trace = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '172.16.0.4')
    expect(trace.status).toBe(failure === 'loop' ? 'loop' : failure === 'blackhole' ? 'dropped-blackhole' : 'dropped-no-route')
    const finding = analyzeAzNetConnectivity(topology, simulation, expectedPair).findings[0]
    expect(finding).toMatchObject({ category: 'connectivity-failure', severity: 'error' })
    expect(finding.summary).toContain(trace.summaryReason)
  })

  it('still flags invalid GatewaySubnet propagation while leaving informational findings non-actionable', () => {
    const topology = transitTopology()
    topology.udrTables.push({ id: 'gateway-table', name: 'Gateway', disableBgpRoutePropagation: true, routes: [] })
    topology.vnets[0].subnets[0].routeTableId = 'gateway-table'
    expect(runAzNetDiagnostics(topology, simulateAzNet(topology)))
      .toContainEqual(expect.objectContaining({ category: 'gateway-subnet-bgp-disabled', severity: 'error' }))
  })

  it('keeps intentional isolation outside the expected scope and exposes limits and removed endpoints', () => {
    const topology = transitTopology()
    topology.vnets.push({
      id: 'isolated', name: 'Isolated', role: 'spoke', region: 'West Europe', prefixes: ['10.9.0.0/16'],
      subnets: [{ id: 'isolated-work', name: 'Work', prefix: '10.9.1.0/24' }], gateways: [], appliances: [],
    })
    topology.sites[0].prefixes.push('172.17.0.0/24')
    const simulation = simulateAzNet(topology)
    expect(analyzeAzNetConnectivity(topology, simulation, expectedPair).findings).toEqual([])
    const all = analyzeAzNetConnectivity(topology, simulation, { scope: 'all' })
    expect(all.findings.some((f) => f.vnetId === 'isolated')).toBe(true)
    expect(all).toMatchObject({ total: 5, checked: 5, complete: true })
    expect(analyzeAzNetConnectivity(topology, simulation, { scope: 'all' }, 1))
      .toMatchObject({ total: 5, checked: 1, complete: false })
    topology.sites[0].prefixes.reverse()
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair).findings).toEqual([])
    topology.sites[0].prefixes = ['172.17.0.0/24']
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair))
      .toMatchObject({ total: 1, checked: 0, complete: false })
    topology.vnets[1].subnets = []
    expect(analyzeAzNetConnectivity(topology, simulateAzNet(topology), expectedPair))
      .toMatchObject({ total: 1, checked: 0, complete: false })
    expect(getAzNetEndpoints(topology).filter((e) => e.group === 'site').map((e) => e.prefix))
      .toEqual(['172.17.0.0/24'])
  })

  it('finds stateful asymmetry in the scoped pair without treating harmless path differences as faults', () => {
    const topology = AZURE_NET_SAMPLES[0].topology
    const analysis = analyzeAzNetConnectivity(topology, simulateAzNet(topology), {
      scope: 'pair', sourceKey: 'subnet:vnet-spoke-data:sub-data-db', destinationKey: 'site:site-munich-hq:172.16.10.0/24',
    })
    expect(analysis.findings[0]).toMatchObject({ category: 'asymmetric-firewall-bypass', severity: 'warning' })
    expect(analysis.findings[0].summary).toContain('AzFW-Hub-WEU')
    const harmless = transitTopology()
    harmless.vnets[0].gateways.push({
      id: 'vpn-gw', name: 'VPN return gateway', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true,
    })
    harmless.vpnConnections.push({
      id: 'vpn-return', name: 'VPN return path', siteId: 'site', targetKind: 'vnet-gateway',
      targetId: 'vpn-gw', bgpEnabled: true, enabled: true, inboundPrepend: [65002, 65002, 65002],
    })
    const simulation = simulateAzNet(harmless)
    // Model an independent on-premises preference for the VPN return route.
    simulation.siteRibs.site = simulation.siteRibs.site.map((route) => ({
      ...route, preferred: route.originProtocol === 'VPN' || route.originProtocol === 'VNet', tieSelection: undefined,
    }))
    const pair = traceAzNetPair(harmless, simulation,
      { kind: 'subnet', vnetId: 'spoke', subnetId: 'work' }, '10.1.1.4',
      { kind: 'site', siteId: 'site' }, '172.16.0.4')
    expect(pair.forward.traversedEdgeIds).toContain('er-gw')
    expect(pair.reverse.traversedEdgeIds).toContain('vpn-return')
    expect(pair.symmetricInspection).toBe(true)
    expect(analyzeAzNetConnectivity(harmless, simulation, expectedPair).findings).toEqual([])
  })

  it('validates all 5 canonical Azure Networking sample topologies and keeps samples/azure-net + public/docs/samples/azure-net in sync', () => {
    const samplesDir = resolve(process.cwd(), 'samples', 'azure-net')
    const publicDir = resolve(process.cwd(), 'public', 'docs', 'samples', 'azure-net')

    for (const sample of AZURE_NET_SAMPLES) {
      const errors = validateAzNetTopology(sample.topology)
      expect(errors, `Sample ${sample.id} had validation errors`).toEqual([])
      const sim = simulateAzNet(sample.topology)
      expect(Object.keys(sim.subnetTables).length).toBeGreaterThan(0)
      const bicep = generateAzNetBicep(sample.topology)
      expect(bicep.resourceCount).toBeGreaterThan(0)

      const samplePath = resolve(samplesDir, `${sample.id}.json`)
      const onDisk = JSON.parse(readFileSync(samplePath, 'utf-8')) as AzNetTopology
      expect(onDisk).toEqual(sample.topology)
    }

    const sampleFiles = readdirSync(samplesDir).filter((f) => f.endsWith('.json'))
    expect(sampleFiles.length).toBeGreaterThanOrEqual(14)
    for (const file of sampleFiles) {
      const srcPath = resolve(samplesDir, file)
      const pubPath = resolve(publicDir, file)
      const srcTopo = JSON.parse(readFileSync(srcPath, 'utf-8')) as AzNetTopology
      const pubTopo = JSON.parse(readFileSync(pubPath, 'utf-8')) as AzNetTopology
      expect(validateAzNetTopology(srcTopo), `${file} validation`).toEqual([])
      expect(pubTopo, `${file} public mirror`).toEqual(srcTopo)
    }
  })

  it('evaluates Private Endpoint /32 LPM override and GatewaySubnet asymmetric firewall bypass in Sample 1', () => {
    const topo = AZURE_NET_SAMPLES[0].topology
    const sim = simulateAzNet(topo)
    const spokeDataDbTable = sim.subnetTables['sub-data-db']
    expect(spokeDataDbTable).toBeDefined()

    // 10.2.2.15 is the Private Endpoint in VNet-Spoke-Data -> /32 InterfaceEndpoint beats 10.0.0.0/8 UDR in sub-data-db and peered VNet-Hub-WEU
    const peWinner = lookupSubnetEffectiveRoute(spokeDataDbTable, '10.2.2.15')
    expect(peWinner?.nextHopType).toBe('InterfaceEndpoint')
    expect(peWinner?.prefix).toBe('10.2.2.15/32')

    // 10.1.1.10 is a VM in VNet-Spoke-App -> matches 10.0.0.0/8 UDR to Azure Firewall (10.0.1.4)
    const vmWinner = lookupSubnetEffectiveRoute(spokeDataDbTable, '10.1.1.10')
    expect(vmWinner?.nextHopType).toBe('VirtualAppliance')
    expect(vmWinner?.nextHopIp).toBe('10.0.1.4')

    // VNet-Spoke-Data (10.2.1.4) <-> Munich Core DC (172.16.10.4) has an asymmetric firewall bypass on GatewaySubnet
    const pair = traceAzNetPair(
      topo,
      sim,
      { kind: 'subnet', vnetId: 'vnet-spoke-data', subnetId: 'sub-data-db' },
      '10.2.1.4',
      { kind: 'site', siteId: 'site-munich-hq' },
      '172.16.10.4',
    )
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.symmetricInspection).toBe(false)
    expect(pair.asymmetricBypassApplianceNames[0]).toContain('AzFW-Hub-WEU')

    const findings = runAzNetDiagnostics(topo, sim)
    expect(findings.some((f) => f.category === 'gateway-subnet-missing-udr')).toBe(true)
    expect(findings.some((f) => f.category === 'private-endpoint-udr-bypass')).toBe(true)
  })

  it('propagates Azure Route Server (ASN 65515) BGP routes and detects disableBgpRoutePropagation blackholes in Sample 2', () => {
    const topo = AZURE_NET_SAMPLES[1].topology
    const sim = simulateAzNet(topo)

    // VNet-Spoke-SAP (sub-sap-app) learns 192.168.100.0/24 from ARS via SDWAN-Edge-NVA (10.100.2.10)
    const sapAppTable = sim.subnetTables['sub-sap-app']
    const sdwanRoute = lookupSubnetEffectiveRoute(sapAppTable, '192.168.100.10')
    expect(sdwanRoute?.source).toBe('RouteServer')
    expect(sdwanRoute?.nextHopType).toBe('VirtualAppliance')
    expect(sdwanRoute?.nextHopIp).toBe('10.100.2.10')

    // sub-sap-db has disableBgpRoutePropagation=true -> BGP routes suppressed -> drops private flow
    const brokenTable = sim.subnetTables['sub-sap-db']
    expect(brokenTable.bgpPropagationDisabled).toBe(true)
    expect(brokenTable.suppressedBgpRoutes.length).toBeGreaterThan(0)

    const brokenTrace = traceAzNetFlow(
      topo,
      sim,
      { kind: 'subnet', vnetId: 'vnet-spoke-erp', subnetId: 'sub-sap-db' },
      '192.168.100.10',
    )
    expect(brokenTrace.status).toBe('dropped-blackhole')

    const findings = runAzNetDiagnostics(topo, sim)
    expect(findings).toContainEqual(expect.objectContaining({ category: 'bgp-routes-suppressed', severity: 'info' }))
  })

  it('traces multi-region Managed VNRA 100 Gbps transit and catches allowVirtualNetworkAccess=false in Sample 3', () => {
    const topo = AZURE_NET_SAMPLES[2].topology
    const sim = simulateAzNet(topo)

    // VNet-Spoke-WEU-A -> VNet-Spoke-NEU-B succeeds across both regional VNRAs
    const okPair = traceAzNetPair(
      topo,
      sim,
      { kind: 'subnet', vnetId: 'vnet-spoke-r1-a', subnetId: 'sub-r1a-work' },
      '10.11.1.4',
      { kind: 'subnet', vnetId: 'vnet-spoke-r2-b', subnetId: 'sub-r2b-work' },
      '10.21.1.4',
    )
    expect(okPair.forward.status).toBe('delivered')
    expect(okPair.reverse.status).toBe('delivered')
    expect(okPair.forward.traversedApplianceIds).toEqual(['app-vnra-r1', 'app-vnra-r2'])

    // VNet-Spoke-NEU-C has allowVirtualNetworkAccess=false on its peering with VNet-Hub-Region2-NEU
    const blockedTrace = traceAzNetFlow(
      topo,
      sim,
      { kind: 'subnet', vnetId: 'vnet-spoke-r2-c', subnetId: 'sub-r2c-work' },
      '10.11.1.4',
    )
    expect(blockedTrace.status).toBe('dropped-peering-access')

    const findings = runAzNetDiagnostics(topo, sim)
    expect(findings.some((f) => f.category === 'vnra-peering-access-disabled')).toBe(true)
  })

  const vnraArchive = JSON.parse(readFileSync(resolve('verification', 'issue-98-vnra-archive.json'), 'utf8')) as {
    nicRoutes: { subnetId: string; prefix: string; nativeSource: string; nativeState: string; nextHopType: string; nextHopIp: string | null }[]
    nextHops: { subnetId: string; destinationIp: string; nextHopType: string; nextHopIp: string }[]
    cases: {
      id: string
      topology: AzNetTopology
      probes: {
        sourceVnetId: string; sourceSubnetId: string; sourceIp: string
        destinationVnetId: string; destinationSubnetId: string; destinationIp: string; received: number
      }[]
    }[]
  }

  it('matches recorded VNRA pre-fix NIC routes and next hops even while peering access blocks forwarding', () => {
    const result = simulateAzNet(vnraArchive.cases[0].topology)
    for (const observed of vnraArchive.nicRoutes) {
      expect(result.subnetTables[observed.subnetId].routes).toContainEqual(expect.objectContaining({
        prefix: observed.prefix, source: observed.nativeSource === 'Default' ? 'System' : observed.nativeSource,
        nextHopType: observed.nextHopType, active: observed.nativeState === 'Active',
        ...(observed.nextHopIp ? { nextHopIp: observed.nextHopIp } : {}),
      }))
    }
    for (const observed of vnraArchive.nextHops) {
      expect(lookupSubnetEffectiveRoute(result.subnetTables[observed.subnetId], observed.destinationIp)).toMatchObject({
        nextHopType: observed.nextHopType, nextHopIp: observed.nextHopIp,
      })
    }
    const disconnected = structuredClone(vnraArchive.cases[0].topology)
    disconnected.vnetPeerings.forEach((peering) => { peering.enabled = false })
    expect(simulateAzNet(disconnected).subnetTables['spoke1-vnet-vm-subnet'].routes.some((route) => route.nextHopType === 'VNetPeering')).toBe(false)
  })

  it.each(vnraArchive.cases)('replays recorded VNRA bidirectional reachability: $id', ({ topology, probes }) => {
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(validateAzNetTopology(topology)).toEqual([])
    const result = simulateAzNet(topology)
    for (const observed of probes) {
      const pair = traceAzNetPair(topology, result,
        { kind: 'subnet', vnetId: observed.sourceVnetId, subnetId: observed.sourceSubnetId }, observed.sourceIp,
        { kind: 'subnet', vnetId: observed.destinationVnetId, subnetId: observed.destinationSubnetId }, observed.destinationIp)
      expect(pair.forward.status).toBe(observed.received ? 'delivered' : 'dropped-peering-access')
      expect(pair.reverse.status).toBe(observed.received ? 'delivered' : 'dropped-peering-access')
      if (observed.received) {
        const order = observed.sourceVnetId === 'spoke1-vnet' ? ['vnra1', 'vnra2'] : ['vnra2', 'vnra1']
        expect(pair.forward.traversedApplianceIds).toEqual(order)
        expect(pair.reverse.traversedApplianceIds).toEqual([...order].reverse())
      }
    }
  })

  const udrArchive = JSON.parse(readFileSync(resolve('verification', 'issue-98-udr-archive.json'), 'utf8')) as {
    spokeRoutes: { prefix: string; nativeSource: string; nativeState: string; nextHopType: string; nextHopIp: string | null }[]
    cases: {
      id: string; topology: AzNetTopology
      routes: { prefix: string; nativeSource: string; nativeState: string; nextHopType: string; nextHopIp: string | null }[]
    }[]
  }

  it.each(udrArchive.cases)('matches recorded summary/explicit UDR selection without enabling the blocked preview feature: $id', ({ topology, routes }) => {
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(validateAzNetTopology(topology)).toEqual([])
    const result = simulateAzNet(topology)
    for (const [subnetId, observedRoutes] of [['probe', routes], ['work1', udrArchive.spokeRoutes]] as const) {
      for (const observed of observedRoutes) {
        expect(result.subnetTables[subnetId].routes).toContainEqual(expect.objectContaining({
          prefix: observed.prefix, source: observed.nativeSource === 'Default' ? 'System' : observed.nativeSource,
          active: observed.nativeState === 'Active', nextHopType: observed.nextHopType,
          ...(observed.nextHopIp ? { nextHopIp: observed.nextHopIp } : {}),
        }))
      }
    }
    for (let n = 1; n <= 10; n++) {
      const observedWinner = routes.find((r) => r.prefix === `10.${n}.0.0/16` && r.nativeState === 'Active')!
      expect(lookupSubnetEffectiveRoute(result.subnetTables.probe, `10.${n}.1.4`)).toMatchObject({
        prefix: observedWinner.prefix, source: observedWinner.nativeSource === 'Default' ? 'System' : 'User',
        nextHopType: observedWinner.nextHopType,
      })
    }
  })

  const s4Archive = JSON.parse(readFileSync(resolve('verification', 'issue-98-udr-s4-archive.json'), 'utf8')) as {
    hub: AzNetTopology['vnets'][number]; overlay: Partial<AzNetTopology>; baseCase: string
    azurePrefixes: string[]; sdwanAsPath: number[]; mseeAsPath: number[]
    erGatewayRoutes: { prefix: string; asPath: number[] }[]
    probes: { site: string; sourceIp: string; destinationIp: string; received: number; forwardPackets: number; returnPackets: number }[]
  }
  const s4Topology = () => {
    const topology = structuredClone(udrArchive.cases.find((entry) => entry.id === s4Archive.baseCase)!.topology)
    topology.vnets[0] = structuredClone(s4Archive.hub)
    return Object.assign(topology, structuredClone(s4Archive.overlay))
  }
  it('matches recorded S4 SD-WAN local-origin, MSEE and ER gateway BGP paths', () => {
    const topology = s4Topology()
    expect(validateAzNetTopology(topology)).toEqual([])
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    const result = simulateAzNet(topology)
    for (const prefix of s4Archive.azurePrefixes) {
      expect(result.siteRibs.sdwan.filter((route) => route.prefix === prefix && route.preferred))
        .toEqual([expect.objectContaining({ prefix, asPath: s4Archive.sdwanAsPath })])
      expect(result.erLocationRibs.er).toContainEqual(expect.objectContaining({ prefix, asPath: s4Archive.mseeAsPath, preferred: true }))
    }
    for (const observed of s4Archive.erGatewayRoutes) {
      expect(result.gatewayRibs['ergw-hub']).toContainEqual(expect.objectContaining({ ...observed, preferred: true }))
    }
  })
  it('matches recorded S4 NIC routes and retains summary-bypass LPM without preview suppression', () => {
    const result = simulateAzNet(s4Topology())
    for (const observed of udrArchive.cases[0].routes) {
      expect(result.subnetTables.probe.routes).toContainEqual(expect.objectContaining({
        prefix: observed.prefix, source: observed.nativeSource === 'Default' ? 'System' : observed.nativeSource,
        active: observed.nativeState === 'Active', nextHopType: observed.nextHopType,
        ...(observed.nextHopIp ? { nextHopIp: observed.nextHopIp } : {}),
      }))
    }
    for (const prefix of ['172.16.0.0/16', ...s4Archive.erGatewayRoutes.map((route) => route.prefix)]) {
      expect(result.subnetTables.probe.routes).toContainEqual(expect.objectContaining({ prefix, source: 'VirtualNetworkGateway', active: true, nextHopType: 'VirtualNetworkGateway' }))
    }
    expect(result.subnetTables.probe.routes).toContainEqual(expect.objectContaining({ prefix: '10.0.0.0/16', source: 'System', active: true, nextHopType: 'VnetLocal' }))
    for (const route of [
      { prefix: '10.1.0.0/16', source: 'System', nextHopType: 'VnetLocal' },
      { prefix: '10.0.0.0/16', source: 'System', nextHopType: 'VNetPeering' },
      { prefix: '10.0.0.0/8', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.4' },
    ]) expect(result.subnetTables.work1.routes).toContainEqual(expect.objectContaining({ ...route, active: true }))
    for (const prefix of ['172.16.0.0/16', '172.17.0.0/16', '172.18.0.0/16']) {
      expect(lookupSubnetEffectiveRoute(result.subnetTables.work1, prefix.replace('0.0/16', '1.4'))).toMatchObject({ prefix, source: 'User', nextHopIp: '10.0.1.4' })
    }
    expect(lookupSubnetEffectiveRoute(result.subnetTables.probe, '10.1.1.4')).toMatchObject({ prefix: '10.1.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
    expect(lookupSubnetEffectiveRoute(result.subnetTables.nva, '172.17.1.4')).toMatchObject({ prefix: '172.17.0.0/16', source: 'User', nextHopIp: '10.0.2.4' })
  })
  it.each(s4Archive.probes)('detects recorded S4 asymmetric inspection without emulating conntrack: $site', (probe) => {
    const topology = s4Topology()
    const pair = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'site', siteId: probe.site }, probe.sourceIp,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'work1' }, probe.destinationIp)
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.forward.traversedApplianceIds).not.toContain('vm-hub-nva')
    expect(pair.reverse.traversedApplianceIds).toContain('vm-hub-nva')
    expect(pair.symmetricInspection).toBe(false)
    expect(pair.asymmetricBypassApplianceNames).toContain('vm-hub-nva (vnet-hub)')
    if (probe.site === 'sdwan') {
      topology.vpnConnections.find((connection) => connection.id === 'sdwan-overlay')!.enabled = false
      const disabled = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'site', siteId: probe.site }, probe.sourceIp,
        { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'work1' }, probe.destinationIp)
      expect(disabled.reverse.status).toBe('dropped-no-route')
    }
  })

  const hublessArchive = JSON.parse(readFileSync(resolve('verification', 'issue-98-ars-hubless-archive.json'), 'utf8')) as {
    topology: AzNetTopology
    learned: { peerId: string; prefix: string; asPath: number[] }[]
    cases: { id: string; nva2DefaultSuffix: number[]; nva2DefaultAsPath: number[]; defaultNextHops: string[] }[]
  }

  it.each(hublessArchive.cases)('matches recorded hubless ARS remote-peer paths and NIC default selection: $id', (entry) => {
    const topology = structuredClone(hublessArchive.topology)
    topology.vnets[1].appliances[0].advertisedRouteAttributes![0].asPath = entry.nva2DefaultSuffix
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    const result = simulateAzNet(topology)
    for (const observed of hublessArchive.learned) {
      const asPath = observed.peerId === 'nva2' && observed.prefix === '0.0.0.0/0' ? entry.nva2DefaultAsPath : observed.asPath
      expect(result.routeServerRibs['ars-poland']).toContainEqual(expect.objectContaining({
        prefix: observed.prefix, nextHopId: observed.peerId, asPath,
      }))
    }
    expect(result.subnetTables['c1-work'].routes.filter((route) => route.active && route.prefix === '0.0.0.0/0')
      .map((route) => route.nextHopIp).sort()).toEqual(entry.defaultNextHops)
  })

  it('keeps remote BGP reachability separate from spoke route injection and rejects disabled or one-way-access peerings', () => {
    for (const fault of ['disabled', 'access-denied'] as const) {
      const topology = structuredClone(hublessArchive.topology)
      if (fault === 'disabled') topology.vnetPeerings[0].enabled = false
      else topology.vnetPeerings[0].bToA.allowVirtualNetworkAccess = false
      const result = simulateAzNet(topology)
      expect(result.routeServerRibs['ars-poland'].some((route) => route.nextHopId === 'nva1')).toBe(false)
      expect(result.subnetTables['c1-work'].routes.filter((route) => route.active && route.prefix === '0.0.0.0/0')
        .map((route) => route.nextHopIp)).toEqual(['10.20.1.4'])
    }
    const topology = structuredClone(hublessArchive.topology)
    topology.vnetPeerings[2].bToA.useRemoteGateways = false
    const result = simulateAzNet(topology)
    expect(result.routeServerRibs['ars-poland'].filter((route) => route.prefix === '0.0.0.0/0')).toHaveLength(2)
    expect(result.subnetTables['c1-work'].routes.some((route) => route.source === 'RouteServer')).toBe(false)
  })

  it('models Hybrid Secured vWAN Hub and Classic Hub-and-Spoke coexistence in Sample 4', () => {
    const topo = AZURE_NET_SAMPLES[3].topology
    const sim = simulateAzNet(topo)

    const pair = traceAzNetPair(
      topo,
      sim,
      { kind: 'subnet', vnetId: 'vnet-vwan-spoke-1', subnetId: 'sub-vwan-ai' },
      '10.50.1.4',
      { kind: 'subnet', vnetId: 'vnet-legacy-spoke', subnetId: 'sub-leg-core' },
      '10.61.1.4',
    )
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(pair.symmetricInspection).toBe(true)
  })

  it('validates UC1–UC5 JSON topologies, GatewaySubnet proxy parity, and Bicep generation', () => {
    const ucFiles = [
      'uc1-hub-spoke-nva-ars-baseline.json',
      'uc2-gateway-subnet-missing-udr-asymmetry.json',
      'uc3-bgp-propagation-and-peering-gates.json',
      'uc4-private-endpoint-udr-override.json',
      'uc5-ars-branch-to-branch-and-bgp-selection.json',
    ]

    const loaded: Record<string, AzNetTopology> = {}
    for (const file of ucFiles) {
      const raw = readFileSync(resolve(process.cwd(), 'samples', 'azure-net', file), 'utf-8')
      const topo = JSON.parse(raw) as AzNetTopology
      expect(validateAzNetTopology(topo), `${file} schema validation`).toEqual([])
      const bicep = generateAzNetBicep(topo)
      expect(bicep.resourceCount, `${file} bicep resourceCount`).toBeGreaterThan(0)
      expect(bicep.text).toContain("resource vnet_vnet_hub 'Microsoft.Network/virtualNetworks@")
      expect(bicep.text).toContain("name: 'snet-gw-proxy'")
      expect(bicep.text).toContain('id: rt_rt_gw_subnet.id')
      loaded[file] = topo
    }

    // UC1: snet-gw-proxy and GatewaySubnet have identical effective routes and symmetric inspection
    const uc1 = loaded['uc1-hub-spoke-nva-ars-baseline.json']
    const sim1 = simulateAzNet(uc1)
    const gwSubRoutes = sim1.subnetTables['sub-hub-gw'].routes
    const proxyRoutes = sim1.subnetTables['sub-hub-gw-proxy'].routes
    expect(proxyRoutes.map((r) => `${r.prefix}:${r.source}:${r.nextHopType}:${r.active}`)).toEqual(
      gwSubRoutes.map((r) => `${r.prefix}:${r.source}:${r.nextHopType}:${r.active}`),
    )
    const branchIp = '10.250.0.100'
    expect(uc1.sites.find((site) => site.id === 'site-branch1')!.prefixes
      .some((prefix) => addressPrimitives.contains(prefix, addressPrimitives.ipv4(branchIp)!))).toBe(true)
    for (const [vnetId, subnetId, sourceIp] of [
      ['vnet-spoke1', 'sub-spoke1-work', '10.101.1.4'],
      ['vnet-spoke2', 'sub-spoke2-work', '10.102.1.4'],
    ]) {
      const subnet = uc1.vnets.find((vnet) => vnet.id === vnetId)!.subnets.find((entry) => entry.id === subnetId)!
      expect(addressPrimitives.contains(subnet.prefix, addressPrimitives.ipv4(sourceIp)!)).toBe(true)
      expect(lookupSubnetEffectiveRoute(sim1.subnetTables[subnetId], branchIp)).toMatchObject({
        prefix: '10.250.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4',
      })
      const pair = traceAzNetPair(uc1, sim1,
        { kind: 'subnet', vnetId, subnetId }, sourceIp,
        { kind: 'site', siteId: 'site-branch1' }, branchIp)
      expect(pair.forward.status).toBe('delivered')
      expect(pair.reverse.status).toBe('delivered')
      expect(pair.forward.traversedApplianceIds).toEqual(['app-hub-nva'])
      expect(pair.reverse.traversedApplianceIds).toEqual(['app-hub-nva'])
      expect(pair.symmetricInspection).toBe(true)
    }

    // UC2: Missing UDR on rt-gw-subnet causes asymmetric bypass on return path
    const uc2 = loaded['uc2-gateway-subnet-missing-udr-asymmetry.json']
    const sim2 = simulateAzNet(uc2)
    const uc2Pair = traceAzNetPair(
      uc2,
      sim2,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '10.101.1.4',
      { kind: 'site', siteId: 'site-branch1' },
      branchIp,
    )
    expect(uc2Pair.forward.status).toBe('delivered')
    expect(uc2Pair.reverse.status).toBe('delivered')
    expect(uc2Pair.forward.traversedApplianceIds).toEqual(['app-hub-nva'])
    expect(uc2Pair.reverse.traversedApplianceIds).toEqual([])
    expect(uc2Pair.symmetricInspection).toBe(false)
    expect(lookupSubnetEffectiveRoute(sim2.subnetTables['sub-hub-gw'], '10.101.1.4')?.source).not.toBe('User')
    expect(runAzNetDiagnostics(uc2, sim2).some((f) => f.category === 'gateway-subnet-missing-udr')).toBe(true)
    const unaffectedPair = traceAzNetPair(uc2, sim2,
      { kind: 'subnet', vnetId: 'vnet-spoke2', subnetId: 'sub-spoke2-work' }, '10.102.1.4',
      { kind: 'site', siteId: 'site-branch1' }, branchIp)
    expect(unaffectedPair.forward.status).toBe('delivered')
    expect(unaffectedPair.reverse.status).toBe('delivered')
    expect(unaffectedPair.forward.traversedApplianceIds).toEqual(['app-hub-nva'])
    expect(unaffectedPair.reverse.traversedApplianceIds).toEqual(['app-hub-nva'])

    const repairedUc2 = structuredClone(uc2)
    repairedUc2.udrTables.find((table) => table.id === 'rt-gw-subnet')!.routes
      .find((route) => route.id === 'udr-gw-to-spoke1')!.enabled = true
    expect({ ...repairedUc2, name: uc1.name, subtitle: uc1.subtitle }).toEqual(uc1)
    const repairedSim = simulateAzNet(repairedUc2)
    expect(lookupSubnetEffectiveRoute(repairedSim.subnetTables['sub-hub-gw'], '10.101.1.4')).toMatchObject({
      prefix: '10.101.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4',
    })
    const repairedPair = traceAzNetPair(repairedUc2, repairedSim,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' }, '10.101.1.4',
      { kind: 'site', siteId: 'site-branch1' }, branchIp)
    expect(repairedPair.forward.status).toBe('delivered')
    expect(repairedPair.reverse.status).toBe('delivered')
    expect(repairedPair.forward.traversedApplianceIds).toEqual(['app-hub-nva'])
    expect(repairedPair.reverse.traversedApplianceIds).toEqual(['app-hub-nva'])
    expect(repairedPair.symmetricInspection).toBe(true)
    expect(runAzNetDiagnostics(repairedUc2, repairedSim).some((f) => f.category === 'gateway-subnet-missing-udr')).toBe(false)

    // UC3: disableBgpRoutePropagation on rt-spoke2 + allowForwardedTraffic=false on vnet-spoke1
    const uc3 = loaded['uc3-bgp-propagation-and-peering-gates.json']
    const sim3 = simulateAzNet(uc3)
    expect(sim3.subnetTables['sub-spoke2-work'].bgpPropagationDisabled).toBe(true)
    const spoke2ToSpoke1Flow = traceAzNetFlow(
      uc3,
      sim3,
      { kind: 'subnet', vnetId: 'vnet-spoke2', subnetId: 'sub-spoke2-work' },
      '10.101.1.4',
    )
    expect(spoke2ToSpoke1Flow.status).toBe('dropped-peering-forwarded-traffic')

    // UC4: RouteTableEnabled allows /32 UDR to override Private Endpoint InterfaceEndpoint
    const uc4 = loaded['uc4-private-endpoint-udr-override.json']
    const sim4 = simulateAzNet(uc4)
    const peWinner4 = lookupSubnetEffectiveRoute(sim4.subnetTables['sub-spoke2-work'], '10.101.2.4')
    expect(peWinner4?.source).toBe('User')
    expect(peWinner4?.nextHopType).toBe('VirtualAppliance')
    expect(peWinner4?.nextHopIp).toBe('10.100.2.4')

    // UC5: ARS branchToBranchTraffic=false suppresses NVA<->VNG transit
    const uc5 = loaded['uc5-ars-branch-to-branch-and-bgp-selection.json']
    const sim5 = simulateAzNet(uc5)
    const arsRib5 = sim5.routeServerRibs['ars-hub']
    expect(arsRib5.some((r) => r.prefix === '192.168.100.0/24' && r.preferred)).toBe(true)
    expect(sim1.gatewayRibs['vng-hub-vpn'].some((r) => r.prefix === '192.168.100.0/24')).toBe(true)
    const vngRib5 = sim5.gatewayRibs['vng-hub-vpn']
    expect(vngRib5.some((r) => r.prefix === '192.168.100.0/24')).toBe(false)
    const enabledUc5 = structuredClone(uc5)
    enabledUc5.vnets.find((vnet) => vnet.routeServer?.id === 'ars-hub')!.routeServer!.branchToBranchTraffic = true
    const enabledSim5 = simulateAzNet(enabledUc5)
    expect(enabledSim5.gatewayRibs['vng-hub-vpn']).toContainEqual(expect.objectContaining({
      prefix: '192.168.100.0/24', nextHopId: 'app-hub-nva',
    }))
  })

  it('preserves unknown capture addressing without inventing subnet, VNet, endpoint, site or UDR ownership', () => {
    const imported = importAzNetCapture({
      kind: 'azure-network-capture', version: 2, resourceGroup: 'rg',
      vnets: [
        { id: 'missing', name: 'Unknown VNet' },
        { id: 'known', name: 'Known VNet', addressSpace: { addressPrefixes: ['10.42.0.0/16'] },
          subnets: [{ id: 'missing-sub', name: 'Unknown subnet' }, { id: 'work', name: 'Workload', addressPrefix: '10.42.1.0/24' }] },
      ],
      privateEndpoints: [{ id: 'pe', name: 'Unknown endpoint', subnetId: 'work' }],
      localNetworkGateways: [{ id: 'branch', name: 'Unknown branch' }],
      routeTables: [{ id: 'rt', name: 'Routes', routes: [{ name: 'Unknown UDR', nextHopType: 'Internet' }] }],
    })
    expect(imported.topology.vnets.map((vnet) => vnet.name)).toEqual(['Known VNet'])
    expect(imported.topology.vnets[0].subnets.map((subnet) => subnet.name)).toEqual(['Workload'])
    expect(imported.topology.vnets[0].subnets[0].privateEndpoints).toBeUndefined()
    expect(imported.topology.sites[0].prefixes).toEqual([])
    expect(imported.topology.udrTables[0].routes).toEqual([])
    expect(imported.unknownAddressing.map((item) => item.resourceName).sort()).toEqual(['Unknown UDR', 'Unknown VNet', 'Unknown branch', 'Unknown endpoint', 'Unknown subnet'])
    expect(validateAzNetTopology(imported.topology)).toEqual([])
    expect(imported.warnings.join(' ')).toContain('no address ownership was invented')
  })

  it('requires complete observations for absence comparisons and never calls denied or legacy empty observations a match', () => {
    const topology = transitTopology()
    const simulation = simulateAzNet(topology)
    const observations = {
      resourceGroup: 'rg', capturedAt: '2026-11-14T00:00:00Z', collectorVersion: 'test',
      nicEffectiveRoutes: [{ nicName: 'probe', nicId: 'nic', vnetName: 'Spoke', subnetName: 'Workload', effectiveRoutes: [] }],
    }
    const legacy = compareAzNetWithObservations(topology, simulation, observations)
    expect(legacy.subnetComparisons[0].coverage).toBe('unknown')
    expect(legacy.totalMismatchedRoutes).toBe(0)
    const complete = {
      ...observations, observationVersion: 1 as const, configurationComplete: true,
      nicEffectiveRoutes: [{ ...observations.nicEffectiveRoutes[0],
        vnetPrefixes: ['10.1.0.0/16'], subnetPrefix: '10.1.1.0/24',
        observation: { state: 'empty' as const, complete: true } }],
    }
    const noAddressing = compareAzNetWithObservations(topology, simulation, {
      ...complete, nicEffectiveRoutes: [{ ...observations.nicEffectiveRoutes[0], observation: { state: 'empty', complete: true } }],
    })
    expect(noAddressing.totalMismatchedRoutes).toBe(0)
    expect(noAddressing.subnetComparisons[0].coverage).toBe('unknown')
    expect(noAddressing.subnetComparisons[0].mappingNote).toContain('No unique')
    expect(compareAzNetWithObservations(topology, simulation, complete).totalMismatchedRoutes).toBeGreaterThan(0)
    const denied = { ...complete, nicEffectiveRoutes: [{ ...complete.nicEffectiveRoutes[0], observation: { state: 'denied' as const, complete: false } }] }
    const partial = compareAzNetWithObservations(topology, simulation, denied)
    expect(partial.subnetComparisons[0].coverage).toBe('partial')
    expect(partial.totalMatchedRoutes).toBe(0)
    expect(partial.totalMismatchedRoutes).toBe(0)
    const presentUnknown = {
      ...observations,
      nicEffectiveRoutes: [{ ...observations.nicEffectiveRoutes[0], effectiveRoutes: [
        { addressPrefix: ['192.0.2.0/24'], source: 'Default', state: 'Active', nextHopType: 'VnetLocal' },
      ] }],
    }
    const unknown = compareAzNetWithObservations(topology, simulation, presentUnknown)
    expect(unknown.totalMismatchedRoutes).toBe(0)
    expect(unknown.totalUnknownRoutes).toBe(1)
  })

  it('compares renamed Azure VNets and subnets by captured CIDRs rather than misleading names', () => {
    const topology = transitTopology()
    const simulation = simulateAzNet(topology)
    const routes = simulation.subnetTables.work.routes.map((route) => ({
      addressPrefix: [route.prefix], source: route.source === 'System' ? 'Default' : route.source,
      state: route.active ? 'Active' : 'Invalid', nextHopType: route.nextHopType,
      nextHopIpAddress: route.nextHopIp ? [route.nextHopIp] : [],
    }))
    const imported = importAzNetCapture({
      kind: 'azure-network-capture', version: 2, resourceGroup: 'rg',
      vnets: [{ name: 'Hub', location: 'centralus', addressSpace: { addressPrefixes: ['10.1.0.0/16'] },
        subnets: [{ name: 'renamed-work', addressPrefix: '10.1.1.0/24' }] }],
      nicEffectiveRoutes: [{ nicName: 'probe', vnetName: 'Hub', subnetName: 'renamed-work', effectiveRoutes: routes }],
    })
    const original = JSON.stringify(topology)
    const observations = imported.observations!
    expect(observations.nicEffectiveRoutes[0]).toMatchObject({ vnetPrefixes: ['10.1.0.0/16'], subnetPrefix: '10.1.1.0/24' })
    observations.observationVersion = 1
    observations.configurationComplete = true
    observations.nicEffectiveRoutes[0].observation = { state: 'succeeded', complete: true }
    const originalObservations = JSON.stringify(observations)
    const report = compareAzNetWithObservations(topology, simulation, observations)
    expect(report.totalMatchedRoutes).toBeGreaterThan(0)
    expect(report.totalMismatchedRoutes).toBe(0)
    expect(report.totalUnknownRoutes).toBe(0)
    expect(report.subnetComparisons[0].mappingNote).toContain('Spoke/Workload')
    expect(JSON.stringify(topology)).toBe(original)
    expect(JSON.stringify(observations)).toBe(originalObservations)
    const missingRoute = structuredClone(observations)
    missingRoute.nicEffectiveRoutes[0].effectiveRoutes = missingRoute.nicEffectiveRoutes[0].effectiveRoutes
      .filter((route) => !route.addressPrefix.includes('10.1.0.0/16'))
    const drift = compareAzNetWithObservations(topology, simulation, missingRoute)
    expect(drift.subnetComparisons[0].rows).toContainEqual(expect.objectContaining({
      prefix: '10.1.0.0/16', azureSource: 'Missing', matched: false,
    }))
    expect(drift.totalMismatchedRoutes).toBeGreaterThan(0)
  })

  it('uses the NIC address within its VNet context when legacy captures lack subnet CIDRs', () => {
    const topology = transitTopology()
    topology.vnets[1].subnets.push({ id: 'other', name: 'Other', prefix: '10.1.2.0/24' })
    const observations = {
      capturedAt: '', collectorVersion: 'test', resourceGroup: 'rg',
      nicEffectiveRoutes: [{ nicName: 'probe', nicId: '', vnetName: 'renamed', subnetName: 'renamed',
        privateIp: '10.1.1.4', effectiveRoutes: [
          { addressPrefix: ['10.1.0.0/16'], source: 'Default', state: 'Active', nextHopType: 'VnetLocal' },
        ] }],
    }
    const report = compareAzNetWithObservations(topology, simulateAzNet(topology), observations)
    expect(report.totalMatchedRoutes).toBe(1)
    expect(report.subnetComparisons[0].mappingNote).toContain('Spoke/Workload')
  })

  it.each(['ambiguous', 'missing', 'conflicting-address'])('keeps %s identities unassessed even with complete route evidence and matching names', (scenario) => {
    const topology = transitTopology()
    if (scenario === 'ambiguous') topology.vnets.push({
      ...structuredClone(topology.vnets[1]), id: 'overlapping',
      subnets: [{ id: 'overlapping-work', name: 'Other', prefix: '10.1.1.0/24' }],
    })
    const observations = {
      capturedAt: '', collectorVersion: 'test', resourceGroup: 'rg', observationVersion: 1 as const, configurationComplete: true,
      nicEffectiveRoutes: [{ nicName: 'probe', nicId: '', vnetName: 'Spoke', subnetName: 'Workload',
        vnetPrefixes: [scenario === 'missing' ? '192.0.2.0/24' : '10.1.0.0/16'], subnetPrefix: '10.1.1.0/24',
        privateIp: scenario === 'conflicting-address' ? '10.1.2.4' : '10.1.1.4',
        observation: { state: 'succeeded' as const, complete: true },
        effectiveRoutes: [{ addressPrefix: ['10.1.0.0/16'], source: 'Default', state: 'Active', nextHopType: 'VnetLocal' }] }],
    }
    const report = compareAzNetWithObservations(topology, simulateAzNet(topology), observations)
    expect(report.totalMatchedRoutes).toBe(0)
    expect(report.totalMismatchedRoutes).toBe(0)
    expect(report.totalUnknownRoutes).toBe(1)
    expect(report.subnetComparisons[0].coverage).toBe('unknown')
    expect(report.subnetComparisons[0].rows[0].simSource).toBe('Not assessed')
    expect(report.subnetComparisons[0].mappingNote).toContain(scenario === 'ambiguous' ? 'Ambiguous' : 'No unique')
  })

  it('does not use subnet names to break overlapping VNet ties, but accepts unique subnet context', () => {
    const topology = transitTopology()
    topology.vnets.push({
      ...structuredClone(topology.vnets[1]), id: 'overlapping',
      subnets: [{ id: 'other-work', name: 'Other', prefix: '10.1.2.0/24' }],
    })
    const nic: AzCapturedNicObservation = {
      nicName: 'probe', nicId: '', vnetName: 'Spoke', subnetName: 'Workload',
      vnetPrefixes: ['10.1.0.0/16'],
      effectiveRoutes: [{ addressPrefix: ['10.1.0.0/16'], source: 'Default', state: 'Active', nextHopType: 'VnetLocal' }],
    }
    const observations = { capturedAt: '', collectorVersion: 'test', resourceGroup: 'rg', nicEffectiveRoutes: [nic] }
    const simulation = simulateAzNet(topology)
    const ambiguous = compareAzNetWithObservations(topology, simulation, observations)
    expect(ambiguous.totalUnknownRoutes).toBe(1)
    expect(ambiguous.totalMatchedRoutes).toBe(0)
    nic.privateIp = '10.1.2.4'
    const resolved = compareAzNetWithObservations(topology, simulation, observations)
    expect(resolved.totalMatchedRoutes).toBe(1)
    expect(resolved.subnetComparisons[0].mappingNote).toContain('Spoke/Other')
  })

  it('validates versioned section provenance and does not trust global completeness over denied configuration', () => {
    const keys = ['account', 'vnets', 'routeTables', 'vnetGateways', 'localNetworkGateways', 'vpnConnections', 'routeServers', 'privateEndpoints', 'networkInterfaces']
    const capture = {
      kind: 'azure-network-capture', version: 2, observationVersion: 1, resourceGroup: 'rg',
      configurationComplete: true, context: { cloud: 'AzureCloud' },
      sections: Object.fromEntries(keys.map((key) => [key, { state: 'succeeded', complete: true }])),
      nicEffectiveRoutes: [],
    }
    expect(importAzNetCapture(capture).observations?.configurationComplete).toBe(true)
    capture.sections.routeTables = { state: 'denied', complete: false }
    expect(importAzNetCapture(capture).observations?.configurationComplete).toBe(false)
    capture.sections.routeTables.complete = true
    expect(() => importAzNetCapture(capture)).toThrow(/state\/completeness/)
    expect(() => importAzNetCapture({ ...capture, observationVersion: 2 })).toThrow(/observationVersion/)
  })

  it('imports azure-network-capture v2 JSON and compares NIC effective routes including GatewaySubnet proxy', () => {
    const rawUc1 = readFileSync(
      resolve(process.cwd(), 'samples', 'azure-net', 'uc1-hub-spoke-nva-ars-baseline.json'),
      'utf-8',
    )
    const uc1 = JSON.parse(rawUc1) as AzNetTopology
    const sim1 = simulateAzNet(uc1)
    const proxySimulated = sim1.subnetTables['sub-hub-gw-proxy'].routes

    const capture = {
      kind: 'azure-network-capture',
      version: 2,
      resourceGroup: 'rg-aznet-sim-lab',
      vnets: [
        {
          id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet-aznet-hub',
          name: 'vnet-aznet-hub',
          location: 'swedencentral',
          addressSpace: { addressPrefixes: ['10.100.0.0/16'] },
          subnets: [
            {
              id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet-aznet-hub/subnets/GatewaySubnet',
              name: 'GatewaySubnet',
              addressPrefix: '10.100.0.0/26',
              routeTable: {
                id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/routeTables/rt-gw-subnet',
              },
            },
            {
              id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet-aznet-hub/subnets/snet-gw-proxy',
              name: 'snet-gw-proxy',
              addressPrefix: '10.100.4.0/24',
              routeTable: {
                id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/routeTables/rt-gw-subnet',
              },
            },
          ],
        },
      ],
      routeTables: [
        {
          id: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/routeTables/rt-gw-subnet',
          name: 'rt-gw-subnet',
          disableBgpRoutePropagation: false,
          routes: [
            {
              name: 'udr-gw-to-spoke1-via-nva',
              addressPrefix: '10.101.0.0/16',
              nextHopType: 'VirtualAppliance',
              nextHopIpAddress: '10.100.2.4',
            },
          ],
        },
      ],
      nicEffectiveRoutes: [
        {
          nicName: 'nic-vm-gw-proxy',
          nicId: '/subscriptions/000/resourceGroups/rg/providers/Microsoft.Network/networkInterfaces/nic-vm-gw-proxy',
          vnetName: 'vnet-aznet-hub',
          subnetName: 'snet-gw-proxy',
          effectiveRoutes: proxySimulated.map((r) => ({
            addressPrefix: [r.prefix],
            nextHopType: r.nextHopType,
            nextHopIpAddress: r.nextHopIp ? [r.nextHopIp] : [],
            source: r.source === 'RouteServer' ? 'VirtualNetworkGateway' : r.source,
            state: r.active ? 'Active' : 'Invalid',
          })),
        },
      ],
    }

    const imported = importAzNetCapture(capture)
    expect(imported.topology.vnets).toHaveLength(1)
    expect(imported.observations).toBeDefined()
    expect(imported.unknownAddressing).toEqual([])

    const observations = {
      ...imported.observations!,
      observationVersion: 1 as const,
      configurationComplete: true,
      nicEffectiveRoutes: imported.observations!.nicEffectiveRoutes.map((nic) => ({
        ...nic,
        observation: { state: 'succeeded' as const, complete: true },
      })),
    }
    const directCompare = compareAzNetWithObservations(uc1, sim1, observations)
    expect(directCompare.subnetComparisons).toHaveLength(1)
    expect(directCompare.subnetComparisons[0].proxyForGatewaySubnet).toBe(true)
    expect(directCompare.subnetComparisons[0].mismatchCount).toBe(0)
    expect(directCompare.totalUnknownRoutes).toBe(0)
    expect(directCompare.totalMatchedRoutes).toBeGreaterThan(0)
  })

  it('reproduces all 8 Azure captures and isolates the corrected UC1/UC2 gallery routes', () => {
    const pairs: Array<[string, string]> = [
      ['uc1-capture.json', 'uc1-hub-spoke-nva-ars-baseline.json'],
      ['uc2-capture.json', 'uc2-gateway-subnet-missing-udr-asymmetry.json'],
      ['uc3-capture.json', 'uc3-bgp-propagation-and-peering-gates.json'],
      ['uc4-capture.json', 'uc4-private-endpoint-udr-override.json'],
      ['uc5-capture.json', 'uc5-ars-branch-to-branch-and-bgp-selection.json'],
      ['uc6-capture.json', 'uc6-ars-default-route-self-blackhole.json'],
      ['uc7-capture.json', 'uc7-bgp-lpm-bypasses-summary-udr.json'],
      ['uc8-capture.json', 'uc8-udr-next-hop-types-and-vng-transit-trap.json'],
    ]

    for (const [capFile, sampleFile] of pairs) {
      const capRaw = readFileSync(
        resolve(process.cwd(), 'verification', 'azure-net-2026-11-03', capFile),
        'utf-8',
      )
      const cap = JSON.parse(capRaw)
      const imp = importAzNetCapture(cap)
      expect(imp.observations, `${capFile} observations`).toBeDefined()
      expect(imp.unknownAddressing, `${capFile} addressing`).toEqual([])

      // These pinned archives have established full-table coverage; generic legacy imports do not.
      const observations = {
        ...imp.observations!,
        observationVersion: 1 as const,
        configurationComplete: true,
        nicEffectiveRoutes: imp.observations!.nicEffectiveRoutes.map((nic) => ({
          ...nic,
          observation: { state: 'succeeded' as const, complete: true },
        })),
      }

      const impSim = simulateAzNet(imp.topology)
      const impCmp = compareAzNetWithObservations(imp.topology, impSim, observations)
      const mismatched = impCmp.subnetComparisons.flatMap((sc) =>
        sc.rows.filter((r) => !r.matched).map((r) => ({ vnet: sc.vnetName, subnet: sc.subnetName, ...r })),
      )
      expect(mismatched, `${capFile} imported mismatches`).toEqual([])
      expect(impCmp.totalMismatchedRoutes, `${capFile} imported mismatches`).toBe(0)
      expect(impCmp.totalUnknownRoutes, `${capFile} imported unknown routes`).toBe(0)
      expect(impCmp.totalMatchedRoutes, `${capFile} imported matches`).toBeGreaterThanOrEqual(27)

      const sampleRaw = readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', sampleFile),
        'utf-8',
      )
      const sample = JSON.parse(sampleRaw) as AzNetTopology
      const sampleSim = simulateAzNet(sample)
      const sampleCmp = compareAzNetWithObservations(sample, sampleSim, observations)
      const sampleMismatches = sampleCmp.subnetComparisons.flatMap((comparison) =>
        comparison.rows.filter((row) => !row.matched).map((row) => ({ subnet: comparison.subnetName, ...row })))
      // The corrected gallery inspects the actual branch; the immutable captures used the gateway directly.
      const expectedMismatches = ['uc1-capture.json', 'uc2-capture.json'].includes(capFile)
        ? ['snet-spoke1-work', 'snet-spoke2-work'].flatMap((subnet) => [
          expect.objectContaining({
            subnet, prefix: '10.250.0.0/16', azureSource: 'VirtualNetworkGateway', simSource: 'VirtualNetworkGateway',
            azureNextHopType: 'VirtualNetworkGateway', simNextHopType: 'VirtualNetworkGateway',
            azureNextHopIp: '10.100.0.4', azureState: 'Active', simState: 'Invalid',
          }),
          expect.objectContaining({
            subnet, prefix: '10.250.0.0/16', azureSource: 'Missing', simSource: 'User',
            azureNextHopType: 'Missing', simNextHopType: 'VirtualAppliance', simNextHopIp: '10.100.2.4',
            azureState: 'Invalid', simState: 'Active',
          }),
        ]) : []
      expect(sampleMismatches, `${capFile} vs ${sampleFile} intentional differences`).toEqual(expectedMismatches)
      expect(sampleCmp.totalMismatchedRoutes).toBe(expectedMismatches.length)
      expect(sampleCmp.totalUnknownRoutes, `${capFile} vs ${sampleFile} unknown routes`).toBe(0)
      expect(sampleCmp.totalMatchedRoutes, `${capFile} vs ${sampleFile} matches`).toBeGreaterThanOrEqual(25)
    }
  })

  it('validates Phase 2 unusual scenarios (UC6..UC9) and reserved ASN / static route edge cases', () => {
    // UC6: NVA advertises 0.0.0.0/0 to ARS -> ARS injects 0.0.0.0/0 -> 10.100.2.4 into snet-nva, causing self-loop
    const uc6 = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', 'uc6-ars-default-route-self-blackhole.json'),
        'utf-8',
      ),
    ) as AzNetTopology
    expect(validateAzNetTopology(uc6)).toEqual([])
    expect(generateAzNetBicep(uc6).resourceCount).toBeGreaterThan(0)
    const sim6 = simulateAzNet(uc6)
    const nvaDefaultWinner = lookupSubnetEffectiveRoute(sim6.subnetTables['sub-hub-nva'], '8.8.8.8')
    expect(nvaDefaultWinner?.source).toBe('RouteServer')
    expect(nvaDefaultWinner?.nextHopIp).toBe('10.100.2.4')
    const spokeToInternet6 = traceAzNetFlow(
      uc6,
      sim6,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '8.8.8.8',
    )
    expect(spokeToInternet6.status).toBe('loop')
    const diag6 = runAzNetDiagnostics(uc6, sim6)
    expect(diag6.some((f) => f.category === 'ars-default-route-self-loop')).toBe(true)

    // Remediating UC6 by adding UDR 0.0.0.0/0 -> Internet on rt-hub-nva breaks the self-loop
    const uc6Fixed = JSON.parse(JSON.stringify(uc6)) as AzNetTopology
    uc6Fixed.udrTables.find((t) => t.id === 'rt-hub-nva')!.routes.push({
      id: 'udr-nva-internet',
      name: 'default-to-internet',
      prefix: '0.0.0.0/0',
      nextHopType: 'Internet',
      enabled: true,
    })
    const sim6Fixed = simulateAzNet(uc6Fixed)
    const nvaDefaultFixed = lookupSubnetEffectiveRoute(sim6Fixed.subnetTables['sub-hub-nva'], '8.8.8.8')
    expect(nvaDefaultFixed?.source).toBe('User')
    expect(nvaDefaultFixed?.nextHopType).toBe('Internet')
    const spokeToInternet6Fixed = traceAzNetFlow(
      uc6Fixed,
      sim6Fixed,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '8.8.8.8',
    )
    expect(spokeToInternet6Fixed.status).toBe('delivered')
    expect(spokeToInternet6Fixed.traversedApplianceIds).toContain('app-hub-nva')

    // UC7: More-specific /16 BGP route (10.250.0.0/16) wins by LPM over summary /8 UDR (10.0.0.0/8 -> NVA)
    const uc7 = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', 'uc7-bgp-lpm-bypasses-summary-udr.json'),
        'utf-8',
      ),
    ) as AzNetTopology
    expect(validateAzNetTopology(uc7)).toEqual([])
    const sim7 = simulateAzNet(uc7)
    const lpm16Winner = lookupSubnetEffectiveRoute(sim7.subnetTables['sub-spoke1-work'], '10.250.0.100')
    expect(lpm16Winner?.prefix).toBe('10.250.0.0/16')
    expect(lpm16Winner?.source).toBe('VirtualNetworkGateway')
    const lpm8Winner = lookupSubnetEffectiveRoute(sim7.subnetTables['sub-spoke1-work'], '10.200.1.4')
    expect(lpm8Winner?.prefix).toBe('10.0.0.0/8')
    expect(lpm8Winner?.source).toBe('User')
    const pair7 = traceAzNetPair(
      uc7,
      sim7,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '10.101.1.4',
      { kind: 'site', siteId: 'site-branch1' },
      '10.250.0.100',
    )
    expect(pair7.forward.status).toBe('delivered')
    expect(pair7.reverse.status).toBe('delivered')
    expect(pair7.symmetricInspection).toBe(false)
    const diag7 = runAzNetDiagnostics(uc7, sim7)
    expect(diag7.some((f) => f.category === 'bgp-lpm-bypasses-udr')).toBe(true)
    expect(diag7.some((f) => f.category === 'asymmetric-firewall-bypass')).toBe(true)

    // UC8: NextHopType=None blackhole, NextHopType=Internet override, and invalid NextHopType=VirtualNetworkGateway for Spoke2
    const uc8 = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', 'uc8-udr-next-hop-types-and-vng-transit-trap.json'),
        'utf-8',
      ),
    ) as AzNetTopology
    expect(validateAzNetTopology(uc8)).toEqual([])
    const sim8 = simulateAzNet(uc8)
    const carveoutFlow = traceAzNetFlow(
      uc8,
      sim8,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '10.101.128.10',
    )
    expect(carveoutFlow.status).toBe('dropped-blackhole')
    const spoke1ToSpoke2InvalidVng = traceAzNetFlow(
      uc8,
      sim8,
      { kind: 'subnet', vnetId: 'vnet-spoke1', subnetId: 'sub-spoke1-work' },
      '10.102.1.4',
    )
    expect(spoke1ToSpoke2InvalidVng.status).toBe('dropped-no-route')
    const diag8 = runAzNetDiagnostics(uc8, sim8)
    expect(diag8.some((f) => f.category === 'udr-vng-vnet-transit')).toBe(true)

    // UC9: VNet-to-VNet transit hairpin via shared ExpressRoute MSEE (ASN 12076)
    const uc9 = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', 'uc9-expressroute-hairpin-two-vnets.json'),
        'utf-8',
      ),
    ) as AzNetTopology
    expect(validateAzNetTopology(uc9)).toEqual([])
    const sim9 = simulateAzNet(uc9)
    const spokeAToSpokeB = traceAzNetFlow(
      uc9,
      sim9,
      { kind: 'subnet', vnetId: 'vnet-spoke-a', subnetId: 'sub-spoke-a-work' },
      '10.201.1.4',
    )
    expect(spokeAToSpokeB.status).toBe('delivered')
    expect(spokeAToSpokeB.hops.some((h) => h.nodeKind === 'er-location')).toBe(true)

    // Reserved ASN (65515 / 12076) on NVA peering with ARS is rejected
    const ucReservedAsn = JSON.parse(JSON.stringify(uc6Fixed)) as AzNetTopology
    ucReservedAsn.vnets[0].appliances[0].asn = 65515
    const simReserved = simulateAzNet(ucReservedAsn)
    expect(
      simReserved.routeServerRibs['ars-hub'].some((r) => r.prefix === '192.168.100.0/24'),
    ).toBe(false)
  })

  it('validates disablePeeringRoutePropagation (Preview), PeerBypass diagnostics, defaultOutboundAccess, and ExpressRoute MSEE Hairpin diagnostics', () => {
    // 1. ExpressRoute MSEE Hairpin diagnostic on UC9
    const uc9 = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'samples', 'azure-net', 'uc9-expressroute-hairpin-two-vnets.json'),
        'utf-8',
      ),
    ) as AzNetTopology
    const sim9 = simulateAzNet(uc9)
    const diag9 = runAzNetDiagnostics(uc9, sim9)
    expect(diag9.some((f) => f.category === 'expressroute-msee-hairpin')).toBe(true)

    // 2. Peering LPM bypasses summary UDR + disablePeeringRoutePropagation suppression
    const peerTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    // Add a direct spoke-to-spoke peering between VNet-Spoke-App (10.1.0.0/16) and VNet-Spoke-Data (10.2.0.0/16)
    peerTopo.vnetPeerings.push({
      id: 'peer-app-data-direct',
      name: 'Spoke-App ↔ Spoke-Data Direct',
      vnetAId: 'vnet-spoke-app',
      vnetBId: 'vnet-spoke-data',
      enabled: true,
      aToB: {
        allowVirtualNetworkAccess: true,
        allowForwardedTraffic: true,
        allowGatewayTransit: false,
        useRemoteGateways: false,
      },
      bToA: {
        allowVirtualNetworkAccess: true,
        allowForwardedTraffic: true,
        allowGatewayTransit: false,
        useRemoteGateways: false,
      },
    })
    const rtSpokeApp = peerTopo.udrTables.find((t) => t.id === 'rt-spoke-to-fw')!
    rtSpokeApp.routes = [
      {
        id: 'udr-summary-rfc1918',
        name: 'summary-10-8-to-fw',
        prefix: '10.0.0.0/8',
        nextHopType: 'VirtualAppliance',
        nextHopIp: '10.0.1.4',
        enabled: true,
      },
    ]
    const simPeerBefore = simulateAzNet(peerTopo)
    const diagPeerBefore = runAzNetDiagnostics(peerTopo, simPeerBefore)
    expect(diagPeerBefore.some((f) => f.category === 'peering-lpm-bypasses-udr')).toBe(true)
    const winnerBefore = lookupSubnetEffectiveRoute(
      simPeerBefore.subnetTables['sub-app-web'],
      '10.2.1.10',
    )
    expect(winnerBefore?.source).toBe('System')
    expect(winnerBefore?.nextHopType).toBe('VNetPeering')

    // Enable disablePeeringRoutePropagation on rt-spoke-to-fw -> VNetPeering route is suppressed and 10.0.0.0/8 UDR wins
    rtSpokeApp.disablePeeringRoutePropagation = true
    const simPeerAfter = simulateAzNet(peerTopo)
    const appWebTableAfter = simPeerAfter.subnetTables['sub-app-web']
    expect(appWebTableAfter.peeringPropagationDisabled).toBe(true)
    expect(appWebTableAfter.suppressedPeeringRoutes.length).toBeGreaterThan(0)
    const winnerAfter = lookupSubnetEffectiveRoute(appWebTableAfter, '10.2.1.10')
    expect(winnerAfter?.source).toBe('User')
    expect(winnerAfter?.nextHopType).toBe('VirtualAppliance')
    const diagPeerAfter = runAzNetDiagnostics(peerTopo, simPeerAfter)
    expect(diagPeerAfter.some((f) => f.category === 'peering-lpm-bypasses-udr')).toBe(false)

    // 3. Subnet defaultOutboundAccess=false and Internet egress tracing
    const egressTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    const spokeWebSub = egressTopo.vnets
      .find((v) => v.id === 'vnet-spoke-app')!
      .subnets.find((s) => s.id === 'sub-app-web')!
    // Remove 0.0.0.0/0 UDR from rt-spoke-to-fw so sub-app-web relies on System 0.0.0.0/0 -> Internet
    const rtApp = egressTopo.udrTables.find((t) => t.id === 'rt-spoke-to-fw')!
    rtApp.routes = rtApp.routes.filter((r) => r.prefix !== '0.0.0.0/0')

    // With defaultOutboundAccess undefined/true, spoke bypasses Hub Firewall directly to Internet
    const simEgressOpen = simulateAzNet(egressTopo)
    const openInternetTrace = traceAzNetFlow(
      egressTopo,
      simEgressOpen,
      { kind: 'subnet', vnetId: 'vnet-spoke-app', subnetId: 'sub-app-web' },
      '20.50.60.70',
    )
    expect(openInternetTrace.status).toBe('delivered')
    const diagEgressOpen = runAzNetDiagnostics(egressTopo, simEgressOpen)
    expect(diagEgressOpen.some((f) => f.category === 'subnet-internet-bypasses-firewall')).toBe(true)

    // With defaultOutboundAccess=false and no explicit egress, outbound Internet flow is dropped
    spokeWebSub.defaultOutboundAccess = false
    const simEgressBlocked = simulateAzNet(egressTopo)
    const blockedInternetTrace = traceAzNetFlow(
      egressTopo,
      simEgressBlocked,
      { kind: 'subnet', vnetId: 'vnet-spoke-app', subnetId: 'sub-app-web' },
      '20.50.60.70',
    )
    expect(blockedInternetTrace.status).toBe('dropped-no-outbound-access')
    const diagEgressBlocked = runAzNetDiagnostics(egressTopo, simEgressBlocked)
    expect(diagEgressBlocked.some((f) => f.category === 'subnet-default-outbound-disabled')).toBe(
      true,
    )

    // 4. Optional diagram node labels validate cleanly up to 120 chars and reject overly long strings
    const labeledTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    labeledTopo.vnets[0].label = 'Core Security Hub'
    labeledTopo.sites[0].label = 'Primary On-Prem DC'
    expect(validateAzNetTopology(labeledTopo)).toEqual([])
    labeledTopo.vnets[0].label = 'x'.repeat(121)
    expect(validateAzNetTopology(labeledTopo).some((e) => e.includes('120 characters'))).toBe(true)
  })

  it('applies Metro-specific ER Local regions without falling back to individual city sites', () => {
    for (const region of ['southcentralindia', 'India South Central']) {
      expect(evaluateErSkuRegionalCompatibility('Local', 'Hyderabad Metro', region).allowed).toBe(true)
    }
    expect(evaluateErSkuRegionalCompatibility('Local', 'Hyderabad Metro', 'centralindia').allowed).toBe(false)
    expect(evaluateErSkuRegionalCompatibility('Standard', 'Hyderabad Metro', 'eastus').allowed).toBe(false)
    expect(evaluateErSkuRegionalCompatibility('Local', 'Dammam Metro', 'Saudi Arabia East').allowed).toBe(false)
    expect(evaluateErSkuRegionalCompatibility('Local', 'Hong Kong Metro', 'eastasia').peeringEntry?.name).toBe('Hong Kong Metro')
  })

  it('validates #43-#49: ER peering locations catalog, ER SKU regional restrictions, ER Global Reach, peering/gateway transit diagnostics, and empty default topology', () => {
    // #43: Internal catalog of 149 ExpressRoute peering locations & providers
    expect(ER_PEERING_LOCATIONS_CATALOG.length).toBeGreaterThanOrEqual(140)
    const frankfurt = findErPeeringLocationEntry('Frankfurt')
    expect(frankfurt).toBeDefined()
    expect(frankfurt?.geopoliticalRegion).toBe('Europe')
    expect(frankfurt?.localAzureRegions).toContain('Germany West Central')

    // #44: ExpressRoute SKU regional compatibility evaluator (Local / Standard / Premium)
    expect(evaluateErSkuRegionalCompatibility('Local', 'Frankfurt', 'germanywestcentral').allowed).toBe(true)
    expect(evaluateErSkuRegionalCompatibility('Local', 'Frankfurt', 'westeurope').allowed).toBe(false)
    expect(evaluateErSkuRegionalCompatibility('Standard', 'Frankfurt', 'westeurope').allowed).toBe(true)
    expect(evaluateErSkuRegionalCompatibility('Standard', 'Frankfurt', 'eastus').allowed).toBe(false)
    expect(evaluateErSkuRegionalCompatibility('Premium', 'Frankfurt', 'eastus').allowed).toBe(true)

    // #44 in AzNet engine & diagnostics: ER Local at Frankfurt connected to Hub VNet in westeurope is blocked
    const erLocalTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    erLocalTopo.erLocations[0].peeringLocation = 'Frankfurt'
    erLocalTopo.erLocations[0].sku = 'Local'
    const simErLocal = simulateAzNet(erLocalTopo)
    const diagErLocal = runAzNetDiagnostics(erLocalTopo, simErLocal)
    expect(diagErLocal.some((f) => f.category === 'er-sku-regional-mismatch')).toBe(true)
    // Upgrade to Standard (both Frankfurt and westeurope are in Europe) -> allowed
    erLocalTopo.erLocations[0].sku = 'Standard'
    const simErStd = simulateAzNet(erLocalTopo)
    const diagErStd = runAzNetDiagnostics(erLocalTopo, simErStd)
    expect(diagErStd.some((f) => f.category === 'er-sku-regional-mismatch')).toBe(false)

    // #45: ExpressRoute Global Reach circuit-to-circuit connectivity between two on-premises sites
    const grTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    grTopo.erLocations.push({
      id: 'er-loc-amsterdam',
      name: 'ER-Amsterdam-Primary',
      peeringLocation: 'Amsterdam',
      sku: 'Standard',
      x: 110,
      y: 440,
    })
    grTopo.sites.push({
      id: 'site-amsterdam-dc',
      name: 'Amsterdam Branch DC',
      asn: 65020,
      prefixes: ['172.20.0.0/16'],
      x: 30,
      y: 440,
    })
    grTopo.erLinks.push({
      id: 'erlink-ams-site',
      name: 'Amsterdam-to-MSEE',
      locationId: 'er-loc-amsterdam',
      targetKind: 'site',
      targetId: 'site-amsterdam-dc',
      enabled: true,
      weight: 0,
      prepend: [],
    })
    grTopo.erGlobalReachLinks = [
      {
        id: 'gr-fra-ams',
        name: 'GlobalReach-FRA-AMS',
        locationAId: grTopo.erLocations[0].id,
        locationBId: 'er-loc-amsterdam',
        enabled: false,
      },
    ]
    const withoutGr = simulateAzNet(grTopo)
    expect(withoutGr.siteRibs['site-munich-hq'].some((route) => route.prefix === '172.20.0.0/16' && route.preferred)).toBe(false)
    grTopo.erGlobalReachLinks[0].enabled = true
    expect(validateAzNetTopology(grTopo)).toEqual([])
    const simGr = simulateAzNet(grTopo)
    const grTrace = traceAzNetFlow(
      grTopo,
      simGr,
      { kind: 'site', siteId: 'site-munich-hq' },
      '172.20.1.10',
    )
    expect(grTrace.status).toBe('delivered')
    expect(grTrace.hops.some((h) => h.detail.includes('Global Reach'))).toBe(true)

    // #48: Disabling useRemoteGateways or allowGatewayTransit flags broken spoke-to-onprem connectivity
    const brokenTransitTopo = JSON.parse(JSON.stringify(AZURE_NET_SAMPLES[0].topology)) as AzNetTopology
    const hubAppPeering = brokenTransitTopo.vnetPeerings.find((p) => p.id === 'peer-hub-app')!
    hubAppPeering.bToA.useRemoteGateways = false
    const simBrokenTransit = simulateAzNet(brokenTransitTopo)
    const diagBrokenTransit = runAzNetDiagnostics(brokenTransitTopo, simBrokenTransit)
    expect(diagBrokenTransit.some((f) => f.category === 'spoke-onprem-gateway-transit-disabled')).toBe(true)

    // Empty default topology helper
    const emptyTopo = createEmptyAzNetTopology()
    expect(emptyTopo.vnets).toEqual([])
    expect(emptyTopo.sites).toEqual([])
    expect(emptyTopo.erLocations).toEqual([])
  })
})

