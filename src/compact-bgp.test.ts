import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { BgpRouteTable } from './azure-net/BgpRouteTable'
import type { AzBgpRibEntry } from './azure-net/engine'
import { simulateAzNet } from './azure-net/engine'
import NvaBgpPanel from './azure-net/NvaBgpPanel'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import SubnetRouteTable from './azure-net/SubnetRouteTable'

it('retains the original named next hop for a single gateway route without inventing a Why disclosure', () => {
  const topology = dualExpressRouteTopology()
  const original = simulateAzNet(topology).subnetTables.workload
  const gateway = original.routes.find(route => route.source === 'VirtualNetworkGateway' && route.active)!
  const table = { ...original, suppressedBgpRoutes: [], suppressedPeeringRoutes: [],
    routes: [{ ...gateway, nextHopIp: undefined, nextHopName: 'Managed regional virtual hub', nextHopResourceId: 'wan-hub' }] }
  const html = renderToStaticMarkup(createElement(SubnetRouteTable, { table, topology, onInspectRoutes() {} }))
  expect(html).toContain('Managed regional virtual hub</code>')
  expect(html).not.toContain('<details')
  expect(html).not.toContain('class="as-path"')
})

it('omits route disclosures for ordinary single-candidate routes but retains a standalone invalidation reason', () => {
  const topology = dualExpressRouteTopology()
  const original = simulateAzNet(topology).subnetTables.workload
  const gateway = original.routes.find(route => route.source === 'VirtualNetworkGateway' && route.active)!
  for (const source of ['System', 'User', 'VirtualNetworkGateway'] as const) {
    const route = { ...gateway, source }
    const table = { ...original, routes: [route], suppressedBgpRoutes: [], suppressedPeeringRoutes: [] }
    const render = () => renderToStaticMarkup(createElement(SubnetRouteTable, { table, topology, onInspectRoutes() {} }))
    expect(render()).not.toContain('<details')
    table.routes = [{ ...route, active: false, suppressedReason: 'Overridden by protected covering system route' }]
    expect(render()).toContain('<details')
    expect(render()).toContain('Overridden by protected covering system route')
  }
})

it('keeps transport alternatives in collapsed subnet evidence, groups identical next hops, and preserves UDR-invalid effective routes', () => {
  const topology = dualExpressRouteTopology()
  topology.sites[0].prefixes.push('172.31.101.0/24')
  topology.vnets[0].gateways.push({ id: 'vpn', name: 'VPN gateway', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true })
  topology.vpnConnections.push({ id: 'backup', name: 'VPN backup', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'vpn', bgpEnabled: true, enabled: true })
  topology.udrTables.push({ id: 'override', name: 'Override', disableBgpRoutePropagation: false,
    routes: [{ id: 'drop', name: 'Drop', prefix: '172.31.101.0/24', nextHopType: 'None', enabled: true }] })
  topology.vnets[0].subnets[1].routeTableId = 'override'
  const simulation = simulateAzNet(topology)
  const table = simulation.subnetTables.workload
  const overridden = table.routes.filter(route => route.prefix === '172.31.101.0/24')
  expect(overridden.filter(route => route.source === 'VirtualNetworkGateway' && !route.controlPlaneAlternative))
    .toEqual(['azure-a', 'azure-b'].map(connectionId => expect.objectContaining({ connectionId, active: false })))
  expect(overridden.find(route => route.nextHopResourceId === 'vpn'))
    .toMatchObject({ active: false, controlPlaneAlternative: true })
  for (const [gatewayId, count] of [['gateway', 2], ['vpn', 1]] as const) {
    expect(simulation.gatewayRibs[gatewayId].filter(route => route.prefix === '172.31.101.0/24')).toHaveLength(count)
  }
  const equalRoutes = table.routes.filter(route => route.prefix === '172.31.100.0/24' && route.active)
  expect(equalRoutes).toHaveLength(2)
  const before = structuredClone({ topology, table })
  const html = renderToStaticMarkup(createElement(SubnetRouteTable, {
    table, topology, onInspectRoutes() {}, lpmMatchedRouteId: equalRoutes[1].id,
  }))
  expect(html.match(/data-testid="aznet-route-row-172\.31\.100\.0\/24-VirtualNetworkGateway"/g)).toHaveLength(1)
  expect(html.match(/data-testid="aznet-route-row-172\.31\.101\.0\/24-VirtualNetworkGateway"/g)).toHaveLength(1)
  expect(html).toContain('Invalid')
  expect(html).toContain('LPM Winner')
  expect(html).toContain('Overridden by User route')
  expect(html).toContain('VPN gateway')
  expect(html).toContain('View ER gateway BGP table')
  expect(html).toContain('View VPN gateway BGP table')
  expect(html).toContain('<caption>Model evidence</caption>')
  expect(html).not.toContain('NIC visibility of alternatives is not qualified')
  expect(html).toContain('Not selected')
  expect(html).not.toMatch(/<details[^>]*\bopen(?:=|\s|>)/)
  expect(html.slice(0, html.indexOf('<tbody>'))).not.toContain('AS path')
  expect(html.slice(0, html.indexOf('<tbody>'))).not.toContain('Model evidence')
  expect(html).toContain('<div class="subnet-route-next-hop">')
  expect({ topology, table }).toEqual(before)
})

it('retains overridden system routes alongside UDRs without adding routine evidence warnings', () => {
  const topology = dualExpressRouteTopology()
  topology.udrTables.push({ id: 'override', name: 'Override local system route', disableBgpRoutePropagation: false,
    routes: [{ id: 'drop', name: 'Drop local traffic', prefix: '10.254.0.0/16', nextHopType: 'None', enabled: true }] })
  topology.vnets[0].subnets[1].routeTableId = 'override'
  const table = simulateAzNet(topology).subnetTables.workload
  expect(table.routes.filter(route => route.prefix === '10.254.0.0/16')).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'System', active: false }),
    expect.objectContaining({ source: 'User', active: true }),
  ]))
  const html = renderToStaticMarkup(createElement(SubnetRouteTable, { table, topology, onInspectRoutes() {} }))
  expect(html).toContain('data-testid="aznet-route-row-10.254.0.0/16-System"')
  expect(html).toContain('data-testid="aznet-route-row-10.254.0.0/16-User"')
  expect(html).toContain('Invalid')
  expect(html).toContain('Overridden by User route')
  expect(html).not.toContain('NIC visibility')
})

it('renders compact rows in numeric prefix/selection/ID order without discarding equal-cost or alternate evidence', () => {
  const base: AzBgpRibEntry = {
    id: 'alternate', prefix: '10.20.0.0/16', asPath: [65002], preferred: false,
    nextHopName: 'Forwarding NVA', nextHopId: 'original-nva', nextHopIp: '10.0.0.4',
    nextHopKind: 'appliance', originProtocol: 'BGP-NVA', connectionId: 'original-connection',
    communities: ['65002:42'], explanation: 'Azure selection reason.',
    natOriginalPrefix: '192.168.0.0/16', natRuleId: 'original-nat', routeMapTrace: ['Original policy trace.'],
  }
  const entries = [
    base, { ...base, id: 'selected-b', asPath: [65515], preferred: true },
    { ...base, id: 'selected-a', asPath: [12076], preferred: true },
    { ...base, id: 'unique-prefix', prefix: '10.3.0.0/16', preferred: true },
    { ...base, id: 'earlier-prefix', prefix: '10.2.0.0/16' },
  ]
  const before = structuredClone(entries)
  const html = renderToStaticMarkup(createElement(BgpRouteTable, { entries, available: true }))
  const ids = [...html.matchAll(/data-route-id="([^"]+)"/g)].map((match) => match[1])
  expect(ids).toEqual(['earlier-prefix', 'unique-prefix', 'selected-a', 'selected-b', 'alternate'])
  expect(html.match(/data-preferred="true"/g)).toHaveLength(3)
  expect(html.match(/aria-label="Best path unresolved"/g)).toHaveLength(2)
  expect(html.match(/class="tied-route"/g)).toHaveLength(2)
  expect(html.match(/class="preferred-route"/g)).toHaveLength(1)
  expect(html).toContain('<strong class="bgp-tie-label" aria-hidden="true">Best path unresolved</strong>')
  expect(html).toContain('Equal-ranked candidates are not installed ECMP proof.')
  expect(html).toContain('Best path unresolved. Equal-ranked candidates')
  expect(html.match(/aria-label="Preferred"/g)).toHaveLength(1)
  expect(html.match(/aria-label="Alternative"/g)).toHaveLength(2)
  expect(html).toContain('=\t10.20.0.0/16\tForwarding NVA (10.0.0.4)\t12076')
  expect(html).toContain('=\t10.20.0.0/16\tForwarding NVA (10.0.0.4)\t65515')
  expect(html).toContain('*\t10.3.0.0/16\t')
  expect(html).toContain('Ties do not confirm a unique BGP best path or real-router ECMP.')
  expect(html).toContain('<th scope="col">Network</th>')
  expect(html).not.toContain('route-prefix-heading')
  expect(html).toContain('Forwarding NVA (10.0.0.4)')
  for (const evidence of ['original-connection', 'original-nva', 'original-nat', '65002:42', 'Original policy trace.', '192.168.0.0/16']) {
    expect(html).toContain(evidence)
  }
  expect(html).toContain('<details><summary aria-label="Evidence')
  expect(html).toContain('<textarea readOnly=""')
  expect(entries).toEqual(before)
})

it('distinguishes qualified ECMP from unresolved candidates without marking either as a unique preferred row', () => {
  const entries: AzBgpRibEntry[] = ['a', 'b'].map((id) => ({
    id, prefix: '172.22.0.0/24', asPath: [12076, 65022], preferred: true,
    tieSelection: 'ecmp-eligible', nextHopName: id, nextHopId: id,
    nextHopKind: 'site', originProtocol: 'ExpressRoute', explanation: 'Qualified standalone ER egress.',
  }))
  const html = renderToStaticMarkup(createElement(BgpRouteTable, { entries, available: true }))
  expect(html.match(/aria-label="ECMP eligible \(model\)"/g)).toHaveLength(2)
  expect(html.match(/<strong class="bgp-tie-label" aria-hidden="true">ECMP eligible \(model\)<\/strong>/g)).toHaveLength(2)
  expect(html).not.toContain('class="preferred-route"')
  expect(html).toContain('Qualified ECMP uses one path per flow')
})

it('keeps NVA duplicates scoped to original ARS and leaves per-peer unassessed warnings outside route disclosures', () => {
  const topology = nvaBgpTopology()
  topology.vnets[0].summarizedGatewayPrefixes = ['203.0.113.0/24']
  const simulation = simulateAzNet(topology)
  const before = structuredClone({ topology, simulation })
  const host = topology.vnets.find((vnet) => vnet.appliances.some((app) => app.id === 'reader'))!
  const hostedHtml = renderToStaticMarkup(createElement(NvaBgpPanel, {
    topology, simulation, vnetId: host.id, applianceId: 'reader', onPeerChange() {}, onClose() {},
  }))
  expect(hostedHtml.match(/data-prefix="198.18.0.0\/24"/g)).toHaveLength(2)
  expect(hostedHtml).toContain('data-ars-id="west-ars"')
  expect(hostedHtml).toContain('data-ars-id="east-ars"')
  expect(hostedHtml).toContain('NVA best-path selection is not modeled')
  expect(hostedHtml).not.toContain('data-preferred=')
  expect(hostedHtml).toContain('<p role="status" data-testid="nva-gateway-summary-boundary">')
  expect(hostedHtml).not.toContain('data-prefix="203.0.113.0/24"')
  expect({ topology, simulation }).toEqual(before)
})

it('renders unqualified same-VNet wire attributes as not assessed, preserving learned-source evidence separately', () => {
  const topology = nvaBgpTopology()
  const west = topology.vnets[0]
  west.appliances.push({
    ...topology.vnets[2].appliances[0], id: 'local-reader', name: 'Local reader',
    subnetId: 'west-nvas', privateIp: '10.10.1.5', advertisedPrefixes: [],
  })
  west.routeServer!.peerApplianceIds.push('local-reader')
  west.routeServer!.branchToBranchTraffic = false
  const simulation = simulateAzNet(topology)
  const html = renderToStaticMarkup(createElement(NvaBgpPanel, {
    topology, simulation, vnetId: 'west', applianceId: 'local-reader', onPeerChange() {}, onClose() {},
  }))
  expect(html).toContain('<td>Wire next-hop IP not assessed</td><td class="as-path">Not assessed</td>')
  expect(html).toContain('ARS-learned source route (not receiver wire attributes)')
  expect(html).toContain('10.10.1.4')
  expect(html).toContain('Same-VNet flag behavior and wire attributes are not assessed')
})
