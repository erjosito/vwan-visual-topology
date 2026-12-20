import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { afterAll, expect, it } from 'vitest'
import { parseAzNetJson } from './admission'
import { generateAzNetBicep } from './bicep-export'
import { wanFileProjection } from './wan-files'
import { bicepDefaults } from '../bicep-export'
import { executePlatform } from '../platform/service'
import { engineVersion, type RouteRequirement } from '../platform/contract'
import type { AzNetTopology } from './model'

const directory = new URL('../../verification/blog-qualification/', import.meta.url)
const results: unknown[] = []
const load = (name: string) => parseAzNetJson(readFileSync(new URL(name, directory), 'utf8'))
const route = (id: string, table: string, prefix: string, expectation: 'present' | 'absent'): RouteRequirement =>
  ({ id, kind: 'route', table, hubTableId: 'defaultRouteTable', prefix, expectation })

function preferred(evidence: unknown) {
  if (!Array.isArray(evidence)) throw new Error('Expected route evidence array')
  return evidence.filter((item: unknown) =>
    typeof item === 'object' && item !== null && 'preferred' in item && item.preferred === true)
}

function evaluate(id: string, topology: AzNetTopology, requirements: RouteRequirement[], outcome = 'satisfied') {
  const document = { mode: 'full' as const, topology }
  const validated = executePlatform({ contractVersion: 1, operation: 'validate', document })
  expect(validated.errors, id).toEqual([])
  const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document, requirements })
  expect(result.errors, id).toEqual([])
  expect(result.assessments, id).toHaveLength(requirements.length)
  expect(result.assessments.every(item => item.outcome === outcome), JSON.stringify(result.assessments)).toBe(true)
  results.push({ id, status: result.status, revision: result.revision, requirements,
    assessments: result.assessments, limitations: result.limitations })
  return result
}

function settings(topology: AzNetTopology) {
  const deployment = bicepDefaults(wanFileProjection(topology))
  deployment.hubs.forEach(hub => {
    hub.addressPrefix = topology.vwanHubs.find(item => item.id === hub.hubId)!.prefix!
  })
  deployment.spokes!.forEach(spoke => {
    spoke.selected = true
    spoke.existingVnetId = `/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/reviewed-targets/providers/Microsoft.Network/virtualNetworks/${spoke.spokeId}`
  })
  return deployment
}

function hubPolicy(connectionId: string) {
  const topology = load('hrp.native.json')
  topology.routeMaps = [{ id: 'filter', name: 'Filter', hubId: 'hub1', rules: [{
    id: 'drop', prefixes: ['10.225.0.0/24'], match: 'equals', action: 'drop',
    summaryPrefixes: [], prepend: [], nextStep: 'terminate',
  }] }]
  topology.vwanHubs[0].routeMapAssignments = [{ connectionId, inboundMapId: 'filter' }]
  return topology
}

it.each([
  ['ExpressRoute', 'er-hub', [12076, 65001, 16550]],
  ['VPN', 'vpn', [65501]],
  ['ASPath', 'vpn', [65501]],
] as const)('matches the 2022 HRP route slice for %s without asserting packet delivery', (preference, connectionId, asPath) => {
  const topology = load('hrp.native.json')
  topology.vwanHubs[0].preference = preference
  const result = evaluate(`hrp-${preference}`, topology, [
    route('advertisement-present', 'hub1', '10.225.0.0/24', 'present'),
    route('unadvertised-prefix-forbidden', 'hub1', '10.226.0.0/24', 'absent'),
  ])
  expect(preferred(result.assessments[0].evidence)).toEqual([
    expect.objectContaining({ connectionId, asPath }),
  ])
})

it('matches 2023 ASPath withdrawal/restoration snapshots, not the historical failback timing defect', () => {
  const topology = load('hrp.native.json')
  topology.vwanHubs[0].preference = 'ASPath'
  topology.vwanHubs[0].region = topology.vnets[0].region = 'westcentralus'
  topology.sites.forEach(site => { site.prefixes = ['172.16.0.0/24'] })
  topology.erLinks[0].prepend = [133937]
  topology.vpnConnections[0].inboundPrepend = [65501, 65501]
  for (const [phase, enabled] of [['initial', true], ['withdrawn', false], ['restored', true]] as const) {
    topology.erLinks[1].enabled = enabled
    const result = evaluate(`aspath-2023-${phase}`, topology, [
      route('branch-present', 'hub1', '172.16.0.0/24', 'present'),
      route('unadvertised-prefix-forbidden', 'hub1', '172.17.0.0/24', 'absent'),
    ])
    expect(preferred(result.assessments[0].evidence)).toEqual([
      expect.objectContaining({ connectionId: enabled ? 'er-hub' : 'vpn',
        asPath: enabled ? [12076, 133937, 16550] : [65501, 65501, 65501] }),
    ])
  }
})

it('matches the 2025 initial absence and redistributed two-hub route tables with exact next hops', () => {
  const topology = load('connection-statics.native.json')
  const initial = structuredClone(topology)
  initial.vnets.forEach(vnet => {
    delete vnet.vwanHubAttachment!.staticRoutes
    delete vnet.vwanHubAttachment!.propagateStaticRoutes
  })
  evaluate('statics-initial', initial, ['hub1', 'hub2'].flatMap(hub => [
    route(`${hub}-direct-local`, hub, hub === 'hub1' ? '10.1.1.0/24' : '10.2.1.0/24', 'present'),
    route(`${hub}-indirect-local-absent`, hub, hub === 'hub1' ? '10.1.8.0/21' : '10.2.8.0/21', 'absent'),
    route(`${hub}-indirect-remote-absent`, hub, hub === 'hub1' ? '10.2.8.0/21' : '10.1.8.0/21', 'absent'),
  ]))
  const requirements = ['hub1', 'hub2'].flatMap(hub => [
    route(`${hub}-local-static`, hub, hub === 'hub1' ? '10.1.8.0/21' : '10.2.8.0/21', 'present'),
    route(`${hub}-remote-static`, hub, hub === 'hub1' ? '10.2.8.0/21' : '10.1.8.0/21', 'present'),
    route(`${hub}-unadvertised-forbidden`, hub, '10.3.8.0/21', 'absent'),
  ])
  const result = evaluate('statics-redistributed', topology, requirements)
  for (const [index, nextHopId] of ['nva1', 'hub2', undefined, 'nva2', 'hub1', undefined].entries()) {
    if (nextHopId) expect(preferred(result.assessments[index].evidence))
      .toEqual([expect.objectContaining({ nextHopId })])
  }
  const incomplete = structuredClone(topology)
  incomplete.vnets.forEach(vnet => { vnet.vwanHubAttachment!.propagateStaticRoutes = false })
  evaluate('statics-not-propagated-is-unknown', incomplete, [
    route('do-not-award-absence', 'hub1', '10.2.8.0/21', 'absent'),
  ], 'not assessed')
})

it('matches the 2022 VRF local-only route slice and detects forbidden cross-hub advertisements', () => {
  const topology = load('vrf-local.native.json')
  const prefixes = [['10.1.1.0/24', '10.1.2.0/24', '10.4.1.0/24'],
    ['10.2.1.0/24', '10.2.2.0/24', '10.5.1.0/24']]
  const requirements = ['hub1', 'hub2'].flatMap((hub, index) => prefixes.flatMap((group, owner) =>
    group.map(prefix => route(`${hub}-${prefix}`, hub, prefix, index === owner ? 'present' : 'absent'))))
  const result = evaluate('vrf-local-only', topology, requirements)
  expect(result.assessments[2].evidence).toEqual([
    expect.objectContaining({ prefix: '10.4.1.0/24', asPath: [65501], connectionId: 'vpn1', preferred: true }),
  ])
  const leaking = structuredClone(topology)
  leaking.vnets.forEach(vnet => { vnet.vwanHubAttachment!.hubRouting!.labels = ['default'] })
  leaking.vpnConnections.forEach(connection => { connection.hubRouting!.labels = ['default'] })
  const probe = executePlatform({ contractVersion: 1, operation: 'evaluate',
    document: { mode: 'full', topology: leaking },
    requirements: [route('forbidden-remote-prefix', 'hub1', '10.2.1.0/24', 'absent')] })
  expect(probe.assessments[0].outcome).toBe('violated')
  results.push({ id: 'vrf-negative-control', assessments: probe.assessments,
    meaning: 'Intentional bad configuration must violate the forbidden assertion; not a product failure' })
})

it('retains native route configuration but blocks unsupported WAN Bicep configurations', () => {
  for (const filename of ['hrp.native.json', 'connection-statics.native.json', 'vrf-local.native.json']) {
    const topology = load(filename)
    expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
  }
  const staticTopology = load('connection-statics.native.json')
  expect(() => generateAzNetBicep(staticTopology, { vwan: settings(staticTopology) }))
    .toThrow('VNet-connection static routes')
  const custom = load('hrp.native.json')
  custom.vwanHubs[0].routeTables = [{ id: 'red', name: 'red', labels: ['red'] }]
  custom.vnets[0].vwanHubAttachment!.hubRouting = {
    status: 'configured', associatedTableId: 'red', propagatedTableIds: ['red'], labels: ['red'],
  }
  expect(parseAzNetJson(JSON.stringify(custom))).toEqual(custom)
  expect(() => generateAzNetBicep(custom, { vwan: settings(custom) })).toThrow('Custom or unknown hub route-table')
  const maps = hubPolicy('er-hub')
  expect(parseAzNetJson(JSON.stringify(maps))).toEqual(maps)
  expect(executePlatform({ contractVersion: 1, operation: 'validate',
    document: { mode: 'full', topology: maps } }).errors).toEqual([])
  expect(() => generateAzNetBicep(maps, { vwan: settings(maps) }))
    .toThrow('Assigned hub route maps are not exportable; exclude this hub.')
  results.push({ id: 'native-and-bicep-blockers', nativeRoundTrip: 'pass',
    blockers: ['connection statics', 'custom hub tables', 'assigned hub route maps'],
    routeMapExportError: 'Assigned hub route maps are not exportable; exclude this hub.',
    routeMapCase: 'synthetic export boundary probe, not a blog route-map reproduction' })
})

it.each(['er-hub', 'vpn', 'spoke11'])('rejects supported native %s policy ownership at the export boundary without mutation', connectionId => {
  const topology = hubPolicy(connectionId)
  expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
  const deployment = settings(topology)
  const before = structuredClone({ topology, deployment })
  expect(() => generateAzNetBicep(topology, { vwan: deployment }))
    .toThrow('Assigned hub route maps are not exportable; exclude this hub.')
  expect({ topology, deployment }).toEqual(before)
})

it.each([
  ['missing', 'hub1', 'Policy connection'],
  ['er-site', 'hub1', 'Policy connection'],
  ['er-hub', 'missing', 'Route-map hub'],
  ['er-hub', undefined, 'Inbound map must belong to the same hub'],
] as const)('preserves original ownership validation for %s / %s', (connectionId, hubId, error) => {
  const topology = hubPolicy(connectionId)
  topology.routeMaps![0].hubId = hubId
  const before = structuredClone(topology)
  expect(() => generateAzNetBicep(topology, { vwan: settings(topology) })).toThrow(error)
  expect(topology).toEqual(before)
})

it('allows explicitly excluding a policy-bearing hub while disclosing its original route maps', () => {
  const topology = hubPolicy('er-hub')
  topology.vwanHubs.push({ ...topology.vwanHubs[0], id: 'hub2', name: 'hub2',
    prefix: '192.168.2.0/23', routeMapAssignments: undefined })
  const deployment = settings(topology)
  deployment.hubs[0].selected = false
  deployment.spokes![0].selected = false
  const before = structuredClone({ topology, deployment })
  const exported = generateAzNetBicep(topology, { vwan: deployment })
  expect(exported.warnings).toContain('Excluded hubs: hub1.')
  expect(exported.warnings).toContain('Omitted simulator objects: 1 VNets not attached by this starter, 2 sites, 1 VPN/SD-WAN connections, 0 site links, 1 ER locations, 2 ER links, 1 route maps.')
  expect(exported.resourceCount).toBe(2)
  expect(exported.text).not.toContain('Microsoft.Network/virtualHubs/routeMaps@')
  expect({ topology, deployment }).toEqual(before)
  topology.vwanHubs[0].routeMapAssignments![0].connectionId = 'er-site'
  expect(() => generateAzNetBicep(topology, { vwan: deployment })).toThrow('Policy connection')
})

it('counts disabled hybrid inventory and site-owned policies without validating their lossy projection', () => {
  const topology = hubPolicy('er-hub')
  delete topology.vwanHubs[0].routeMapAssignments
  delete topology.routeMaps![0].hubId
  topology.routeMaps![0].siteId = 'er-origin'
  topology.sites[0].routeMapAssignments = [{ connectionId: 'er-site', inboundMapId: 'filter' }]
  topology.erLinks.forEach(link => { link.enabled = false })
  topology.vpnConnections[0].enabled = false
  topology.siteLinks.push({ id: 'backdoor', name: 'Backdoor', siteAId: 'er-origin', siteBId: 'vpn-origin', enabled: false })
  const before = structuredClone(topology)
  const exported = generateAzNetBicep(topology, { vwan: settings(topology) })
  expect(exported.warnings).toContain('Omitted simulator objects: 0 VNets not attached by this starter, 2 sites, 1 VPN/SD-WAN connections, 1 site links, 1 ER locations, 2 ER links, 1 route maps.')
  expect(exported.resourceCount).toBe(3)
  expect(topology).toEqual(before)
})

it('exposes hybrid omissions in an otherwise exportable WAN starter', () => {
  const topology = load('hrp.native.json')
  const exported = generateAzNetBicep(topology, { vwan: settings(topology) })
  expect(exported.text).toContain('routingPreference: \'ExpressRoute\'')
  expect(exported.text).toContain('hubRoutingPreference: hub.routingPreference')
  expect(exported.text).toContain('Microsoft.Network/virtualHubs/hubVirtualNetworkConnections')
  expect(exported.resourceCount).toBe(3)
  for (const type of ['virtualNetworkGateways', 'expressRouteGateways', 'vpnGateways', 'vpnSites', 'expressRouteCircuits', 'routeMaps']) {
    expect(exported.text).not.toMatch(new RegExp(`'Microsoft\\.Network/(?:[^'\\r\\n]+/)?${type}@`))
  }
  expect(exported.warnings.join('\n')).toMatch(/gateways/i)
  expect(exported.warnings.join('\n')).toMatch(/sites/i)
  expect(exported.warnings).toContain('Omitted simulator objects: 0 VNets not attached by this starter, 2 sites, 1 VPN/SD-WAN connections, 0 site links, 1 ER locations, 2 ER links, 0 route maps.')
  results.push({ id: 'wan-starter-not-lossless', resourceCount: exported.resourceCount,
    actualNativeInventory: { sites: topology.sites.length, vpnConnections: topology.vpnConnections.length,
      erLocations: topology.erLocations.length, erLinks: topology.erLinks.length },
    warnings: exported.warnings, deployed: false, compiled: false })
})

afterAll(() => {
  if (!process.env.BLOG_QUALIFICATION_REPORT) return
  const fixtures = ['hrp.native.json', 'connection-statics.native.json', 'vrf-local.native.json'].map(name => ({
    name, normalizedLfSha256: createHash('sha256')
      .update(readFileSync(new URL(name, directory), 'utf8').replace(/\r\n/g, '\n')).digest('hex'),
  }))
  writeFileSync(process.env.BLOG_QUALIFICATION_REPORT, JSON.stringify({
    baseRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    appVersion: JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version,
    engineVersion, contractVersion: 1, host: 'checkout executePlatform (Node/Vitest)',
    connectedMcpUsed: false, azureAccess: false, fixtures, results,
  }, null, 2) + '\n')
})
