import { expect, it } from 'vitest'
import { coexistenceTopology, erRouteLearningTopology } from '../../tests/fixtures/coexistence'
import { inspectAzBgp } from '../bgp-neighbors'
import { parseAzNetTopology } from './admission'
import { importAzNetCapture } from './azure-import'
import { generateAzNetBicep } from './bicep-export'
import { coexistenceFindings } from './coexistence'
import { basicGatewayFix } from './basic-gateway-fix'
import { lookupSubnetEffectiveRoute, simulateAzNet, traceAzNetPair } from './engine'
import { runAzNetStaticDiagnostics } from './diagnostics'
import { validateAzNetTopology } from './model'

it.each([false, true])('validates ErGwScale GatewaySubnet and explicit public IP without requiring VPN coexistence=%s', (coexisting) => {
  const topology = coexistenceTopology()
  const vnet = topology.vnets[0]
  const gateway = vnet.gateways[1]
  gateway.sku = 'ErGwScale'
  if (!coexisting) {
    vnet.gateways[0].enabled = false
    topology.vpnConnections[0].enabled = false
  }
  const original = JSON.stringify(topology)
  expect(parseAzNetTopology(JSON.parse(original))).toEqual(topology)
  expect(validateAzNetTopology(topology).some((error) => error.includes('ErGwScale') && error.includes('/26'))).toBe(true)
  expect(coexistenceFindings(topology)).toContainEqual(expect.objectContaining({
    category: 'gateway-configuration', severity: 'error', subnetId: vnet.subnets[0].id,
    title: expect.stringContaining('requires IPv4 GatewaySubnet /26'),
  }))
  expect(() => generateAzNetBicep(topology)).toThrow('ErGwScale')
  expect(JSON.stringify(topology)).toBe(original)
  for (const prefix of ['10.0.255.0/26', '10.0.255.0/25']) {
    vnet.subnets[0].prefix = prefix
    expect(validateAzNetTopology(topology)).toEqual([])
  }
  expect(gateway.publicIpSku).toBeUndefined()
  gateway.publicIpSku = 'Basic'
  expect(validateAzNetTopology(topology).some((error) => error.includes('Basic public IP'))).toBe(true)
  expect(() => generateAzNetBicep(topology)).toThrow('Basic public IP')
  gateway.publicIpSku = 'Standard'
  expect(validateAzNetTopology(topology)).toEqual([])
  expect(coexistenceFindings(topology).filter((finding) => finding.category === 'gateway-configuration')).toEqual([])
  gateway.publicIpSku = 'Basic'
  vnet.subnets[0].prefix = '10.0.255.0/27'
  gateway.enabled = false
  expect(validateAzNetTopology(topology)).toEqual([])
})

it.each([true, false])('retains captured ErGwScale SKU without inventing public-IP evidence (ARM=%s)', (nested) => {
  const properties = { gatewayType: 'ExpressRoute', sku: { name: 'ErGwScale' }, allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false }
  const topology = importAzNetCapture({
    kind: 'azure-network-capture', version: 2, resourceGroup: 'synthetic',
    vnets: [{ name: 'hub', addressSpace: { addressPrefixes: ['10.0.0.0/16'] }, subnets: [] }],
    vnetGateways: [{ name: 'scalable', vnetName: 'hub', ...(nested ? { properties } : properties) }],
  }).topology
  expect(topology.vnets[0].gateways[0].sku).toBe('ErGwScale')
  expect(topology.vnets[0].gateways[0].publicIpSku).toBeUndefined()
  expect(validateAzNetTopology(topology)).toContainEqual(expect.stringContaining('a missing subnet'))
})

it.each([false, undefined])('learns same-circuit VWAN and standalone routes with independent receivers and Global Reach=%s', (globalReach) => {
  const topology = erRouteLearningTopology()
  if (globalReach === undefined) delete topology.erLocations[0].globalReachEnabled
  else topology.erLocations[0].globalReachEnabled = globalReach
  const gateway = topology.vnets[0].gateways[0]
  const hub = topology.vwanHubs[0]
  Object.assign(gateway, { allowRemoteVnetTraffic: true, allowVirtualWanTraffic: true })
  Object.assign(topology.vnets[1].gateways[0], { allowRemoteVnetTraffic: true, allowVirtualWanTraffic: false })
  hub.allowNonVirtualWanTraffic = true
  const check = (standaloneReceives: boolean, hubReceives: boolean) => {
    const result = simulateAzNet(topology)
    expect(result.controlPlaneComplete).toBe(true)
    expect(result.gatewayRibs['a-gw'].some((route) => route.preferred && route.prefix === '10.3.0.0/16')).toBe(standaloneReceives)
    expect(result.gatewayRibs['b-gw'].some((route) => route.prefix === '10.3.0.0/16')).toBe(false)
    for (const prefix of ['10.1.0.0/16', '10.2.0.0/16']) {
      expect(result.vwanHubRibs.hub.some((route) => route.preferred && route.prefix === prefix)).toBe(hubReceives)
    }
    expect(lookupSubnetEffectiveRoute(result.subnetTables['a-subnet'], '10.3.1.4')?.source === 'VirtualNetworkGateway').toBe(standaloneReceives)
    expect(lookupSubnetEffectiveRoute(result.subnetTables['wan-subnet'], '10.1.1.4')?.source === 'VirtualNetworkGateway').toBe(hubReceives)
    expect(result.erLocationRibs.msee).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '10.1.0.0/16', preferred: true, erOrigin: { kind: 'standalone-vnet' } }),
      expect.objectContaining({ prefix: '10.2.0.0/16', preferred: true, erOrigin: { kind: 'standalone-vnet' } }),
      expect.objectContaining({ prefix: '10.3.0.0/16', preferred: true, erOrigin: { kind: 'vwan-vnet', hubId: 'hub' } }),
    ]))
    for (const [source, destination, sourceIp, destinationIp] of [
      ['a', 'wan', '10.1.1.4', '10.3.1.4'], ['wan', 'a', '10.3.1.4', '10.1.1.4'],
    ]) {
      const pair = traceAzNetPair(topology, result, { kind: 'subnet', vnetId: source, subnetId: `${source}-subnet` },
        sourceIp, { kind: 'subnet', vnetId: destination, subnetId: `${destination}-subnet` }, destinationIp)
      const outbound = source === 'a' ? standaloneReceives : hubReceives
      const inbound = source === 'a' ? hubReceives : standaloneReceives
      expect(pair.forward.status).toBe(outbound ? 'delivered' : 'dropped-blackhole')
      expect(pair.reverse.status).toBe(inbound ? 'delivered' : 'dropped-blackhole')
    }
    const standalone = traceAzNetPair(topology, result, { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
      '10.1.1.4', { kind: 'subnet', vnetId: 'b', subnetId: 'b-subnet' }, '10.2.1.4')
    expect([standalone.forward.status, standalone.reverse.status]).toEqual(['delivered', 'delivered'])
    expect(result.gatewayRibs['a-gw']).toContainEqual(expect.objectContaining({ prefix: '10.90.0.0/16', preferred: true }))
    expect(result.vwanHubRibs.hub).toContainEqual(expect.objectContaining({ prefix: '10.90.0.0/16', preferred: true }))
  }
  check(true, true)
  gateway.allowVirtualWanTraffic = false
  check(false, true)
  gateway.allowVirtualWanTraffic = true
  check(true, true)
  hub.allowNonVirtualWanTraffic = false
  check(true, false)
  hub.allowNonVirtualWanTraffic = true
  check(true, true)
})

it.each([false, undefined, true])('keeps customer site transit dependent on Global Reach=%s', (globalReach) => {
  const topology = erRouteLearningTopology()
  if (globalReach === undefined) delete topology.erLocations[0].globalReachEnabled
  else topology.erLocations[0].globalReachEnabled = globalReach
  topology.sites.push({ id: 'other-site', name: 'Other customer', asn: 65002, prefixes: ['10.91.0.0/16'] })
  topology.erLinks.push({ id: 'other-site-er', name: 'Other customer circuit', locationId: 'msee',
    targetKind: 'site', targetId: 'other-site', enabled: true })
  const result = simulateAzNet(topology)
  expect(result.siteRibs.site.some((route) => route.prefix === '10.91.0.0/16' && route.preferred)).toBe(globalReach === true)
  expect(result.siteRibs['other-site'].some((route) => route.prefix === '10.90.0.0/16' && route.preferred)).toBe(globalReach === true)
})

it.each([
  [false, false], [true, false], [false, true], [true, true],
])('independently filters remote VNet=%s and VWAN=%s routes on the receiving ER gateway', (remote, wan) => {
  const topology = erRouteLearningTopology()
  Object.assign(topology.vnets[0].gateways[0], { allowRemoteVnetTraffic: remote, allowVirtualWanTraffic: wan })
  expect(parseAzNetTopology(topology)).toMatchObject(topology)
  const result = simulateAzNet(topology)
  const learned = result.gatewayRibs['a-gw'].filter((route) => route.preferred).map((route) => route.prefix)
  expect(learned.includes('10.2.0.0/16')).toBe(remote)
  expect(learned.includes('10.3.0.0/16')).toBe(wan)
  expect(learned).toContain('10.90.0.0/16')
  expect(result.gatewayRibs['b-gw'].some((route) => route.prefix === '10.1.0.0/16' && route.preferred)).toBe(true)
  expect(result.siteRibs.site.some((route) => route.prefix === '10.1.0.0/16' && route.preferred)).toBe(true)
  expect(lookupSubnetEffectiveRoute(result.subnetTables['a-subnet'], '10.2.1.4')?.source === 'VirtualNetworkGateway').toBe(remote)
  const text = generateAzNetBicep(topology).text
  expect(text).toContain(`allowRemoteVnetTraffic: ${remote}`)
  expect(text).toContain(`allowVirtualWanTraffic: ${wan}`)
})

it.each([false, true])('filters non-VWAN prefixes at a receiving hub only, enabled=%s', (enabled) => {
  const topology = erRouteLearningTopology()
  topology.vwanHubs[0].allowNonVirtualWanTraffic = enabled
  const result = simulateAzNet(topology)
  const learned = result.vwanHubRibs.hub.filter((route) => route.preferred).map((route) => route.prefix)
  expect(learned.includes('10.1.0.0/16')).toBe(enabled)
  expect(learned.includes('10.2.0.0/16')).toBe(enabled)
  expect(learned).toContain('10.90.0.0/16')
  expect(result.gatewayRibs['a-gw'].some((route) => route.prefix === '10.3.0.0/16' && route.preferred)).toBe(true)
  const pair = traceAzNetPair(topology, result, { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
    '10.1.1.4', { kind: 'subnet', vnetId: 'wan', subnetId: 'wan-subnet' }, '10.3.1.4')
  expect(pair.forward.status).toBe('delivered')
  expect(pair.reverse.status).toBe(enabled ? 'delivered' : 'dropped-blackhole')
  expect(() => generateAzNetBicep(topology)).toThrow('not deployed')
})

it('retains the independent return path when only the standalone receiving direction is filtered', () => {
  const topology = erRouteLearningTopology()
  topology.vnets[0].gateways[0].allowVirtualWanTraffic = false
  const pair = traceAzNetPair(topology, simulateAzNet(topology), { kind: 'subnet', vnetId: 'wan', subnetId: 'wan-subnet' },
    '10.3.1.4', { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' }, '10.1.1.4')
  expect(pair.forward.status).toBe('delivered')
  expect(pair.reverse.status).toBe('dropped-blackhole')
})

it.each(['upgraded', 'unknown'] as const)('discloses source VWAN route-map tagging=%s rather than promising isolation', (tagging) => {
  const topology = erRouteLearningTopology()
  topology.vnets[0].gateways[0].allowVirtualWanTraffic = false
  topology.vwanHubs[0].erVnetRouteTagging = tagging
  const result = simulateAzNet(topology)
  expect(result.gatewayRibs['a-gw'].some((route) => route.prefix === '10.3.0.0/16' && route.preferred)).toBe(tagging === 'upgraded')
  expect(result.routingLimitations).toEqual(expect.arrayContaining([expect.objectContaining({
    code: tagging === 'upgraded' ? 'ER_ROUTE_LEARNING_FILTER' : 'ER_ROUTE_LEARNING_UNKNOWN',
    completeness: tagging === 'upgraded' ? 'complete' : 'not-assessed',
  })]))
  const pair = traceAzNetPair(topology, result, { kind: 'subnet', vnetId: 'a', subnetId: 'a-subnet' },
    '10.1.1.4', { kind: 'subnet', vnetId: 'wan', subnetId: 'wan-subnet' }, '10.3.1.4')
  expect(pair.forward.status).toBe(tagging === 'upgraded' ? 'delivered' : 'not-assessed')
})

it('preserves legacy enabled behavior while distinguishing uncaptured settings and validating known fields', () => {
  const topology = erRouteLearningTopology()
  const legacyExport = generateAzNetBicep(topology).text
  expect(legacyExport).toContain('allowRemoteVnetTraffic: true')
  expect(legacyExport).toContain('allowVirtualWanTraffic: true')
  expect(simulateAzNet(topology).gatewayRibs['a-gw'].filter((route) => route.preferred).map((route) => route.prefix))
    .toEqual(expect.arrayContaining(['10.2.0.0/16', '10.3.0.0/16', '10.90.0.0/16']))
  topology.vnets[0].gateways[0].erRouteLearningStatus = 'unknown'
  expect(simulateAzNet(topology).routingLimitations).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'ER_ROUTE_LEARNING_UNKNOWN', completeness: 'not-assessed' }),
  ]))
  expect(() => generateAzNetBicep(topology)).toThrow('uncaptured route-learning controls')
  for (const [field, value] of [['allowRemoteVnetTraffic', 'false'], ['allowVirtualWanTraffic', 0]] as const) {
    const invalid = structuredClone(topology)
    Object.assign(invalid.vnets[0].gateways[0], { [field]: value })
    expect(() => parseAzNetTopology(invalid)).toThrow(field)
  }
  Object.assign(topology.vwanHubs[0], { allowNonVirtualWanTraffic: 'false' })
  expect(() => parseAzNetTopology(topology)).toThrow('allowNonVirtualWanTraffic')
})

it('retains existing cross-WAN ER candidates when the receiving non-VWAN control is disabled', () => {
  const topology = erRouteLearningTopology()
  topology.wans = [{ id: 'one', name: 'WAN one' }, { id: 'two', name: 'WAN two' }]
  topology.vwanHubs[0].wanId = 'one'
  topology.vwanHubs.push({ id: 'other', name: 'Other WAN hub', wanId: 'two', region: 'West Europe', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, allowNonVirtualWanTraffic: false })
  topology.vnets.push({ id: 'other-vnet', name: 'Other WAN VNet', role: 'standalone', region: 'West Europe',
    prefixes: ['10.4.0.0/16'], subnets: [], gateways: [], appliances: [], vwanHubAttachment: { hubId: 'other', enabled: true } })
  topology.erLinks.push({ id: 'other-er', name: 'Other WAN circuit', locationId: 'msee', targetKind: 'vwan-hub', targetId: 'other', enabled: true })
  const before = simulateAzNet(topology)
  topology.vwanHubs[0].allowNonVirtualWanTraffic = false
  const after = simulateAzNet(topology)
  expect(after.vwanHubRibs.hub.filter((route) => route.prefix === '10.4.0.0/16'))
    .toEqual(before.vwanHubRibs.hub.filter((route) => route.prefix === '10.4.0.0/16'))
  expect(after.vwanHubRibs.hub).toContainEqual(expect.objectContaining({
    prefix: '10.4.0.0/16', preferred: true, originProtocol: 'ExpressRoute',
  }))
})

it('applies gateway-scoped controls on every circuit without disabling unrelated gateway or customer imports', () => {
  const topology = erRouteLearningTopology()
  topology.erLocations.push({ id: 'msee-two', name: 'London second circuit', peeringLocation: 'London', sku: 'Standard' })
  topology.erLinks.find((link) => link.id === 'b-er')!.locationId = 'msee-two'
  topology.erLinks.push({ id: 'a-er-two', name: 'Second circuit to a', locationId: 'msee-two', targetKind: 'vnet-gateway', targetId: 'a-gw', enabled: true })
  topology.vnets[0].gateways[0].allowRemoteVnetTraffic = false
  const result = simulateAzNet(topology)
  expect(result.gatewayRibs['a-gw'].some((route) => route.prefix === '10.2.0.0/16')).toBe(false)
  expect(result.gatewayRibs['a-gw'].some((route) => route.prefix === '10.90.0.0/16' && route.preferred)).toBe(true)
  expect(result.gatewayRibs['b-gw'].some((route) => route.prefix === '10.1.0.0/16' && route.preferred)).toBe(true)
  expect(runAzNetStaticDiagnostics(topology, result)).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'ExpressRoute route learning', severity: 'info', summary: expect.stringContaining('allowRemoteVnetTraffic=false') }),
  ]))
})

it.each(['ExpressRoute', 'ASPath'] as const)('does not apply the non-VWAN control to same-WAN backbone or reflected VWAN prefixes, HRP=%s', (preference) => {
  const topology = erRouteLearningTopology()
  topology.vwanHubs[0].preference = preference
  topology.vwanHubs.push({ id: 'remote', name: 'Remote hub', region: 'West Europe', preference,
    routingIntent: { private: false, internet: false }, allowNonVirtualWanTraffic: false })
  topology.vnets.push({ id: 'remote-vnet', name: 'Remote VNet', role: 'standalone', region: 'West Europe',
    prefixes: ['10.4.0.0/16'], subnets: [], gateways: [], appliances: [], vwanHubAttachment: { hubId: 'remote', enabled: true } })
  topology.erLinks.push({ id: 'remote-er', name: 'Remote hub circuit', locationId: 'msee', targetKind: 'vwan-hub', targetId: 'remote', enabled: true })
  topology.vwanHubs.push({ id: 'transit', name: 'Backbone-only hub', region: 'West Europe', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false } })
  topology.vnets.push({ id: 'transit-vnet', name: 'Backbone-only VNet', role: 'standalone', region: 'West Europe',
    prefixes: ['10.5.0.0/16'], subnets: [{ id: 'transit-subnet', name: 'Workloads', prefix: '10.5.1.0/24' }],
    gateways: [], appliances: [], vwanHubAttachment: { hubId: 'transit', enabled: true } })
  const before = simulateAzNet(topology)
  const beforePair = traceAzNetPair(topology, before, { kind: 'subnet', vnetId: 'wan', subnetId: 'wan-subnet' }, '10.3.1.4',
    { kind: 'subnet', vnetId: 'transit-vnet', subnetId: 'transit-subnet' }, '10.5.1.4')
  topology.vwanHubs[0].allowNonVirtualWanTraffic = false
  const after = simulateAzNet(topology)
  expect(after.vwanHubRibs.hub.filter((route) => route.prefix === '10.4.0.0/16'))
    .toEqual(before.vwanHubRibs.hub.filter((route) => route.prefix === '10.4.0.0/16'))
  expect(after.vwanHubRibs.hub.some((route) => route.prefix === '10.4.0.0/16' && route.preferred)).toBe(true)
  const pair = traceAzNetPair(topology, after, { kind: 'subnet', vnetId: 'wan', subnetId: 'wan-subnet' }, '10.3.1.4',
    { kind: 'subnet', vnetId: 'transit-vnet', subnetId: 'transit-subnet' }, '10.5.1.4')
  expect([pair.forward.status, pair.reverse.status]).toEqual([beforePair.forward.status, beforePair.reverse.status])
  if (preference === 'ASPath') expect([pair.forward.status, pair.reverse.status]).toEqual(['delivered', 'delivered'])
})

it('does not relabel an inter-hub transit export as a directly attached VWAN VNet', () => {
  const topology = erRouteLearningTopology()
  topology.erLocations[0].globalReachEnabled = true
  topology.vwanHubs.push({ id: 'remote', name: 'Remote hub', region: 'West Europe', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, erVnetRouteTagging: 'legacy' })
  topology.vnets.push({ id: 'remote-vnet', name: 'Remote VNet', role: 'standalone', region: 'West Europe',
    prefixes: ['10.4.0.0/16'], subnets: [], gateways: [], appliances: [], vwanHubAttachment: { hubId: 'remote', enabled: true } })
  topology.vnets[0].gateways[0].allowVirtualWanTraffic = false
  const result = simulateAzNet(topology)
  expect(result.gatewayRibs['a-gw'].some((route) => route.prefix === '10.3.0.0/16')).toBe(false)
  expect(result.gatewayRibs['a-gw'].find((route) => route.prefix === '10.4.0.0/16')?.erOrigin?.kind).toBe('transit')
  expect(result.erRouteLearningDecisions).toContainEqual(expect.objectContaining({
    owner: { kind: 'gateway', id: 'a-gw' }, prefix: '10.4.0.0/16', complete: false,
  }))
  topology.erLocations[0].globalReachEnabled = false
  expect(simulateAzNet(topology).gatewayRibs['a-gw'].some((route) => route.prefix === '10.4.0.0/16')).toBe(false)
})

it('imports actual ER controls from ARM and CLI shapes and keeps omissions unknown', () => {
  for (const nested of [true, false]) for (const captured of [true, false]) {
    const settings = { gatewayType: 'ExpressRoute', ...(captured ? { allowRemoteVnetTraffic: false, allowVirtualWanTraffic: true } : {}) }
    const input = {
      kind: 'azure-network-capture', version: 2, resourceGroup: 'synthetic',
      vnets: [{ name: 'hub', addressSpace: { addressPrefixes: ['10.0.0.0/16'] }, subnets: [] }],
      vnetGateways: [{ name: 'er', vnetName: 'hub', ...(nested ? { properties: settings } : settings) }],
    }
    const imported = importAzNetCapture(input)
    expect(imported.topology.vnets[0].gateways[0]).toMatchObject({
      erRouteLearningStatus: captured ? 'captured' : 'unknown',
    })
    expect(imported.topology.vnets[0].gateways[0].allowRemoteVnetTraffic).toBe(captured ? false : undefined)
    expect(imported.topology.vnets[0].gateways[0].allowVirtualWanTraffic).toBe(captured ? true : undefined)
    if (!captured) expect(imported.warnings.join(' ')).toContain('uncaptured route-learning')
    Object.assign(nested ? settings : input.vnetGateways[0], { allowRemoteVnetTraffic: 'false' })
    expect(() => importAzNetCapture(input)).toThrow('allowRemoteVnetTraffic')
  }
})

it.each([true, false])('exchanges ER and VPN site routes through same-VNet ARS with VPN BGP=%s', (bgpEnabled) => {
  const topology = coexistenceTopology()
  topology.vnets[0].gateways[0].bgpEnabled = bgpEnabled
  topology.vpnConnections[0].bgpEnabled = bgpEnabled
  const result = simulateAzNet(topology)
  expect(result.controlPlaneComplete).toBe(true)
  expect(result.routeServerInbound!.ars['gateway:vpn']).toEqual(expect.arrayContaining([
    expect.objectContaining({ prefix: '192.0.2.0/24' }),
  ]))
  expect(result.gatewayRibs['er-gw']).toEqual(expect.arrayContaining([
    expect.objectContaining({ prefix: '192.0.2.0/24', nextHopKind: 'vnet-gateway', nextHopId: 'vpn', preferred: true }),
  ]))
  expect(result.siteRibs['er-site']).toEqual(expect.arrayContaining([
    expect.objectContaining({ prefix: '192.0.2.0/24', preferred: true }),
  ]))
  expect(result.siteRibs.site).toEqual(expect.arrayContaining([
    expect.objectContaining({ prefix: '198.51.100.0/24', preferred: true }),
  ]))
  const forward = traceAzNetPair(topology, result, { kind: 'site', siteId: 'er-site' },
    '198.51.100.4', { kind: 'site', siteId: 'site' }, '192.0.2.4')
  expect(forward.forward.status).toBe('delivered')
  expect(forward.reverse.status).toBe('delivered')
  expect(inspectAzBgp(topology, result).managedRelationships.find((relationship) => relationship.connectionId === 'gateway:vpn'))
    .toMatchObject({ enabled: true })
})

it.each(['absent', 'disabled', 'b2b-off', 'standby', 'mode-unknown', 'asn', 'remote'] as const)(
  'does not grant ER-to-VPN branch transit with ARS boundary %s', (boundary) => {
    const topology = coexistenceTopology()
    const vnet = topology.vnets[0]
    if (boundary === 'absent') delete vnet.routeServer
    if (boundary === 'disabled') vnet.routeServer!.enabled = false
    if (boundary === 'b2b-off') vnet.routeServer!.branchToBranchTraffic = false
    if (boundary === 'standby') vnet.gateways[0].activeActive = false
    if (boundary === 'mode-unknown') delete vnet.gateways[0].activeActive
    if (boundary === 'asn') vnet.gateways[0].asn = 65020
    if (boundary === 'remote') {
      topology.vnets.push({ id: 'other', name: 'Other VNet', role: 'standalone', region: 'West Europe',
        prefixes: ['10.1.0.0/16'], subnets: [], gateways: [], appliances: [], routeServer: vnet.routeServer })
      delete vnet.routeServer
    }
    const result = simulateAzNet(topology)
    expect(result.siteRibs['er-site'].some((route) => route.prefix === '192.0.2.0/24')).toBe(false)
    expect(result.siteRibs.site.some((route) => route.prefix === '198.51.100.0/24')).toBe(false)
    if (['standby', 'mode-unknown', 'asn'].includes(boundary)) {
      expect(result.controlPlaneComplete).toBe(false)
      expect(traceAzNetPair(topology, result, { kind: 'site', siteId: 'er-site' }, '198.51.100.4',
        { kind: 'site', siteId: 'site' }, '192.0.2.4').forward.status).toBe('not-assessed')
    }
  })

it('keeps Azure connectivity to ER-only and VPN-only sites separate from branch transit without ARS', () => {
  const topology = coexistenceTopology()
  delete topology.vnets[0].routeServer
  const result = simulateAzNet(topology)
  expect(lookupSubnetEffectiveRoute(result.subnetTables.app, '192.0.2.4')?.nextHopResourceId).toBe('vpn')
  expect(lookupSubnetEffectiveRoute(result.subnetTables.app, '198.51.100.4')?.nextHopResourceId).toBe('er-gw')
})

it('exchanges static VPN site prefixes with an NVA without inventing external VPN BGP neighbors', () => {
  const topology = coexistenceTopology()
  topology.vnets[0].gateways[0].bgpEnabled = false
  topology.vpnConnections[0].bgpEnabled = false
  topology.vnets[0].appliances = [{
    id: 'nva', name: 'NVA', kind: 'nva-vm', subnetId: 'app', privateIp: '10.0.1.4',
    asn: 65050, bgpEnabled: true, enableIpForwarding: true, staticRoutes: [], advertisedPrefixes: ['198.18.0.0/24'],
  }]
  topology.vnets[0].routeServer!.peerApplianceIds = ['nva']
  const result = simulateAzNet(topology)
  expect(result.nvaBgpPeers!.nva[0].routes.some((route) => route.prefix === '192.0.2.0/24')).toBe(true)
  expect(result.gatewayRibs.vpn.some((route) => route.prefix === '198.18.0.0/24')).toBe(true)
  const inspection = inspectAzBgp(topology, result)
  expect(inspection.neighbors.filter((neighbor) => neighbor.connectionId === 's2s').every((neighbor) => neighbor.availability === 'unavailable')).toBe(true)
})

it('applies gateway outbound policy once to original ARS attributes before adding transport ASNs', () => {
  const topology = coexistenceTopology()
  const ars = topology.vnets[0].routeServer!
  ars.routeMaps = [{
    id: 'export', name: 'ER export', rules: [{
      id: 'prepend', prefixes: ['192.0.2.0/24'], match: 'equals', action: 'prepend', prepend: [64510],
      summaryPrefixes: [], nextStep: 'terminate',
      matchConditions: [{ property: 'asPath', match: 'equals', values: ['65001'] }],
    }],
  }]
  ars.routeMapAssignments = [{ connectionId: 'gateway:er-gw', outboundMapId: 'export' }]
  const result = simulateAzNet(topology)
  expect(result.routeServerOutbound!.ars['gateway:er-gw'].find((route) => route.prefix === '192.0.2.0/24')?.asPath).toEqual([64510, 65001])
  expect(result.siteRibs['er-site'].find((route) => route.prefix === '192.0.2.0/24')?.asPath).toEqual([12076, 64510])
  ars.routeMaps[0].rules[0].action = 'drop'
  expect(simulateAzNet(topology).siteRibs['er-site'].some((route) => route.prefix === '192.0.2.0/24')).toBe(false)
})

it('does not turn ARS into ER circuit-to-circuit branch transit', () => {
  const topology = coexistenceTopology()
  Object.assign(topology.vnets[0].gateways[0], { kind: 'ExpressRoute', sku: 'ErGw1AZ' })
  topology.vpnConnections = []
  topology.erLocations.push({ id: 'msee-other', name: 'London', peeringLocation: 'London', sku: 'Standard' })
  topology.erLinks.push(
    { id: 'other-azure', name: 'Other circuit Azure', locationId: 'msee-other', targetKind: 'vnet-gateway', targetId: 'vpn', enabled: true },
    { id: 'other-site', name: 'Other circuit branch', locationId: 'msee-other', targetKind: 'site', targetId: 'site', enabled: true },
  )
  const result = simulateAzNet(topology)
  expect(result.siteRibs['er-site'].some((route) => route.prefix === '192.0.2.0/24')).toBe(false)
  expect(result.siteRibs.site.some((route) => route.prefix === '198.51.100.0/24')).toBe(false)
})

it('retains semantic-invalid coexistence settings for diagnosis and leaves unknown metadata unspecified', () => {
  const topology = coexistenceTopology()
  const gateway = topology.vnets[0].gateways[0]
  gateway.vpnType = 'PolicyBased'
  gateway.sku = 'Basic'
  topology.vnets[0].subnets[0].prefix = '10.0.255.0/28'
  const admitted = parseAzNetTopology(JSON.parse(JSON.stringify(topology)))
  expect(admitted.vnets[0].gateways[0]).toMatchObject({ vpnType: 'PolicyBased', sku: 'Basic' })
  const errors = coexistenceFindings(admitted).filter((finding) => finding.severity === 'error')
  expect(errors).toHaveLength(3)
  expect(errors.find((finding) => finding.id.endsWith(':sku:vpn'))?.title).toContain('uses Basic')
  expect(errors.find((finding) => finding.id.endsWith(':type:vpn'))?.title).toContain('is PolicyBased')
  expect(errors.find((finding) => finding.id.endsWith(':subnet'))?.title).toContain('requires GatewaySubnet /27 or shorter')
  delete gateway.sku
  delete gateway.vpnType
  const warnings = coexistenceFindings(topology).filter((finding) => finding.severity === 'warning')
  expect(warnings).toHaveLength(2)
  expect(warnings.find((finding) => finding.id.endsWith(':sku:vpn'))?.title).toContain(`Gateway "${gateway.name}" SKU is unknown`)
  expect(warnings.find((finding) => finding.id.endsWith(':type:vpn'))?.title).toContain(`VPN gateway "${gateway.name}" routing type is unknown`)
  expect(gateway.sku).toBeUndefined()
  expect(gateway.vpnType).toBeUndefined()
})

it('identifies the unassessed SKU and gateway directly in the finding title', () => {
  const topology = coexistenceTopology()
  const gateway = topology.vnets[0].gateways[0]
  gateway.sku = 'FutureVpnSku'
  expect(coexistenceFindings(topology).find((finding) => finding.id.endsWith(':sku:vpn'))).toMatchObject({
    severity: 'warning',
    title: `Gateway "${gateway.name}" SKU "FutureVpnSku" has unassessed coexistence support.`,
  })
})

it('targets the actual Basic gateway, preserves NAT capability and refuses stale or unknown-SKU fixes', () => {
  const topology = coexistenceTopology()
  const gateway = topology.vnets[0].gateways[0]
  gateway.sku = ' basic '
  const finding = coexistenceFindings(topology).find((finding) => finding.id.endsWith(':sku:vpn'))!
  expect(basicGatewayFix(topology, finding)).toEqual({ gateway, sku: 'VpnGw1AZ' })
  gateway.vpnNat = { sku: 'VpnGw2AZ', bgpRouteTranslation: false }
  expect(basicGatewayFix(topology, finding)).toEqual({ gateway, sku: 'VpnGw2AZ' })
  gateway.sku = 'VpnGw2'
  expect(basicGatewayFix(topology, finding)).toBeUndefined()
  delete gateway.sku
  const unknown = coexistenceFindings(topology).find((candidate) => candidate.id === finding.id)!
  expect(basicGatewayFix(topology, unknown)).toBeUndefined()
  gateway.sku = 'Basic'
  topology.vnets[0].gateways[1].enabled = false
  expect(basicGatewayFix(topology, finding)).toBeUndefined()
})

it.each(['VpnGw1', 'VpnGw1AZ', 'VpnGw2', 'VpnGw2AZ'])('does not misdiagnose supported %s as Basic', (sku) => {
  const topology = coexistenceTopology()
  Object.assign(topology.vnets[0].gateways[0], { sku, vpnGatewayGeneration: 'Generation1' })
  expect(coexistenceFindings(topology).filter((finding) => finding.severity !== 'info')).toEqual([])
})

it('identifies enabled overlapping GatewaySubnet UDRs without confusing valid return routes or disabled rows', () => {
  const topology = coexistenceTopology()
  topology.vnets[0].subnets[0].routeTableId = 'gateway-udr'
  topology.udrTables = [{
    id: 'gateway-udr', name: 'Gateway UDR', disableBgpRoutePropagation: false,
    routes: [
      { id: 'self', name: 'Gateway range', prefix: '10.0.255.0/27', nextHopType: 'None', enabled: true },
      { id: 'default', name: 'Default', prefix: '0.0.0.0/0', nextHopType: 'Internet', enabled: true },
      { id: 'endpoint', name: 'Possible BGP endpoint', prefix: '10.0.255.4/32', nextHopType: 'None', enabled: true },
      { id: 'return', name: 'Workload return', prefix: '10.0.1.0/24', nextHopType: 'VnetLocal', enabled: true },
      { id: 'disabled', name: 'Inactive', prefix: '10.0.255.0/27', nextHopType: 'None', enabled: false },
      { id: 'summary', name: 'Less-specific summary', prefix: '10.0.0.0/8', nextHopType: 'None', enabled: true },
    ],
  }]
  const findings = coexistenceFindings(topology).filter((finding) => finding.id.includes(':udr:'))
  expect(findings.map((finding) => [finding.id.split(':').at(-1), finding.severity])).toEqual([
    ['self', 'error'], ['default', 'error'], ['endpoint', 'warning'],
  ])
  expect(findings[0]).toMatchObject({ vnetId: 'hub', subnetId: 'gateway' })
  expect(findings[0].summary).toContain('Gateway UDR/Gateway range')
})

it('imports actual routing type and gateway SKU from both ARM and CLI shapes, without substituting defaults', () => {
  for (const nested of [true, false]) for (const captured of [true, false]) {
    const settings = { gatewayType: 'Vpn', ...(captured ? { vpnType: 'PolicyBased', sku: { name: 'Basic' }, vpnGatewayGeneration: 'Generation2' } : {}) }
    const result = importAzNetCapture({
      kind: 'azure-network-capture', version: 2, resourceGroup: 'synthetic',
      vnets: [{ name: 'hub', addressSpace: { addressPrefixes: ['10.0.0.0/16'] }, subnets: [] }],
      vnetGateways: [{ name: 'vpn', vnetName: 'hub', ...(nested ? { properties: settings } : settings) }],
    }).topology.vnets[0].gateways[0]
    expect(result.vpnType).toBe(captured ? 'PolicyBased' : undefined)
    expect(result.sku).toBe(captured ? 'Basic' : undefined)
    expect(result.vpnGatewayGeneration).toBe(captured ? 'Generation2' : undefined)
  }
})

it.each(['VpnGw4AZ', 'VpnGw5AZ'])('retains current %s support without a tutorial-derived SKU allowlist', (sku) => {
  const topology = coexistenceTopology()
  Object.assign(topology.vnets[0].gateways[0], { sku, vpnGatewayGeneration: 'Generation2' })
  expect(coexistenceFindings(topology).filter((finding) => finding.severity !== 'info')).toEqual([])
  const output = generateAzNetBicep(topology)
  expect(output.text).toContain(`name: '${sku}'`)
  expect(output.text).toContain("vpnGatewayGeneration: 'Generation2'")
  topology.vnets[0].gateways[0].vpnGatewayGeneration = 'Generation1'
  expect(coexistenceFindings(topology).some((finding) => finding.id.endsWith(':generation:vpn') && finding.severity === 'error')).toBe(true)
})

it('preserves explicit settings in the Bicep starter and warns rather than silently repairing invalid coexistence', () => {
  const topology = coexistenceTopology()
  topology.vnets[0].gateways[0].vpnType = 'PolicyBased'
  topology.vnets[0].gateways[0].sku = 'Basic'
  const result = generateAzNetBicep(topology)
  expect(result.text).toContain("vpnType: 'PolicyBased'")
  expect(result.text).toContain("name: 'Basic'")
  expect(result.warnings.join(' ')).toContain('does not support ER/VPN coexistence')
})
