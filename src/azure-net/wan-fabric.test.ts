import { describe, expect, it, vi } from 'vitest'
import { parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetFlow } from './engine'
import { azHubTableCoverage, azInterHubId, azInterHubLinks } from './hub-routing'
import { createEmptyAzNetTopology, type AzNetTopology } from './model'
import { applyAzWanAction, assignAzHubWan, azWanBranchTransit, createAzWan, deleteAzWan, normalizeAzWans } from './wan-fabric'
import { connectedGroupEdgeId } from './connected-groups'
import { traceAzNetPair } from './engine'
import { generateAzNetBicep } from './bicep-export'
import { projectAzFailures } from '../failures'
import { connectedGroupTopology as mesh } from '../../tests/fixtures/connected-groups'
import { azDisplayResult, azRoutingInput } from './routing-input'
import { example as vwanExample } from '../model'
import { validateTopology } from '../validation'

describe('applied connected VNet groups', () => {
  const endpoint = (id: string) => ({ kind: 'subnet' as const, vnetId: id, subnetId: `${id}-subnet` })
  const trace = (topology: AzNetTopology, to = 'b', address = '10.2.1.4') =>
    traceAzNetFlow(topology, simulateAzNet(topology), endpoint('a'), address, { destinationEndpoint: endpoint(to) })

  it('uses direct native routes and traces, retaining group provenance without peering or fabric hops', () => {
    const topology = parseAzNetTopology(mesh())
    topology.connectedGroups!.push({ id: 'second', name: 'Second mesh', scope: 'global', memberVnetIds: ['a', 'b'] })
    const result = simulateAzNet(topology)
    const routes = result.subnetTables['a-subnet'].routes.filter((route) => route.nextHopType === 'ConnectedGroup')
    expect(routes).toHaveLength(1)
    expect(routes[0]).toMatchObject({ nextHopResourceId: 'b', connectedGroupIds: ['group', 'second'], active: true })
    const pair = traceAzNetPair(topology, result, endpoint('a'), '10.1.1.4', endpoint('b'), '10.2.1.4')
    expect([pair.forward.status, pair.reverse.status]).toEqual(['delivered', 'delivered'])
    expect(pair.forward.traversedEdgeIds).toEqual([connectedGroupEdgeId('a', 'b')])
    expect(pair.forward.hops.every((hop) => hop.nodeKind === 'subnet')).toBe(true)
    expect(topology.vnetPeerings).toEqual([])
  })

  it.each(['North Europe', ''])('does not infer regional eligibility for region %j, but supports explicit global scope', (region) => {
    const topology = mesh()
    topology.vnets[1].region = region
    expect(trace(topology).status).not.toBe('delivered')
    topology.connectedGroups![0].scope = 'global'
    expect(trace(topology).status).toBe('delivered')
  })

  it('normalizes documented region display spellings without granting unknown-region access', () => {
    const topology = mesh()
    topology.vnets[1].region = 'westeurope'
    expect(trace(topology).status).toBe('delivered')
    topology.vnets[0].region = topology.vnets[1].region = ''
    expect(trace(topology).status).toBe('not-assessed')
  })

  it('does not bridge through a common VNet or leak another member gateway routes', () => {
    const topology = mesh()
    topology.connectedGroups!.push({ id: 'other', name: 'Other mesh', memberVnetIds: ['b', 'c'] })
    topology.vnets[1].gateways.push({ id: 'gw', name: 'VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true })
    topology.sites = [{ id: 'site', name: 'Branch', asn: 65001, prefixes: ['172.20.0.0/16'] }]
    topology.vpnConnections = [{ id: 'vpn', name: 'VPN', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'gw', enabled: true, bgpEnabled: true }]
    expect(trace(topology, 'c', '10.3.1.4').status).not.toBe('delivered')
    const routes = simulateAzNet(topology).subnetTables['a-subnet'].routes
    expect(routes.some((route) => route.prefix === '10.3.0.0/16')).toBe(false)
    expect(routes.some((route) => route.prefix === '172.20.0.0/16')).toBe(false)
  })

  it('retains existing WAN attachments while direct mesh wins over hub-propagated VNet routes', () => {
    const topology = mesh()
    topology.vwanHubs = [{ id: 'hub', name: 'Hub', preference: 'ExpressRoute', routingIntent: { private: false, internet: false } }]
    for (const vnet of topology.vnets) vnet.vwanHubAttachment = { hubId: 'hub', enabled: true }
    const flow = trace(topology)
    expect(flow.status).toBe('delivered')
    expect(flow.traversedEdgeIds).toEqual([connectedGroupEdgeId('a', 'b')])
    expect(flow.hops.some((hop) => hop.nodeKind === 'vwan-hub')).toBe(false)
  })

  it('honors directional UDRs and membership withdrawal independently', () => {
    const topology = mesh()
    topology.udrTables = [{ id: 'rt', name: 'Block reply', region: 'West Europe', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop', name: 'Drop', prefix: '10.1.0.0/16', nextHopType: 'None', enabled: true }] }]
    topology.vnets[1].subnets[0].routeTableId = 'rt'
    const pair = traceAzNetPair(topology, simulateAzNet(topology), endpoint('a'), '10.1.1.4', endpoint('b'), '10.2.1.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('dropped-blackhole')
    topology.connectedGroups![0].memberVnetIds = ['a']
    expect(trace(topology).status).not.toBe('delivered')
  })

  it('admits overlapping membership but drops overlapping subnet destinations, never first-match delivery', () => {
    const topology = mesh()
    topology.vnets[1].prefixes = ['10.1.0.0/16']
    topology.vnets[1].subnets[0].prefix = '10.1.1.0/24'
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    expect(trace(topology, 'b', '10.1.1.5').status).toBe('dropped-blackhole')
    topology.vnets[1].prefixes.push('10.2.0.0/16')
    topology.vnets[1].subnets = [{ id: 'b-subnet', name: 'Unique', prefix: '10.2.1.0/24' }]
    expect(trace(topology, 'b', '10.2.1.5').status).toBe('delivered')
  })

  it('withdraws conflicting address spaces even when the member subnets do not overlap', () => {
    const topology = mesh()
    topology.connectedGroups![0].memberVnetIds.push('c')
    topology.vnets[2].prefixes = ['10.2.0.0/16']
    topology.vnets[2].subnets[0].prefix = '10.2.1.0/24'
    expect(trace(topology).status).toBe('dropped-blackhole')
    topology.vnets[2].subnets[0].prefix = '10.2.2.0/24'
    expect(trace(topology, 'c', '10.2.2.4').status).toBe('dropped-blackhole')
    expect(simulateAzNet(topology).subnetTables['a-subnet'].routes.some((route) => route.nextHopType === 'ConnectedGroup')).toBe(false)
    topology.vnets[2].prefixes = ['10.4.0.0/16']
    topology.vnets[2].subnets[0].prefix = '10.4.2.0/24'
    expect(trace(topology, 'c', '10.4.2.4').status).toBe('delivered')
  })

  it('does not certify unqualified partial address-space overlap as isolation', () => {
    const topology = mesh()
    topology.vnets[1].prefixes = ['10.1.1.0/24']
    topology.vnets[1].subnets[0].prefix = '10.1.1.0/24'
    expect(trace(topology, 'b', '10.1.1.5').status).toBe('not-assessed')
    expect(simulateAzNet(topology).routingLimitations).toContainEqual(expect.objectContaining({ code: 'CONNECTED_GROUP_PARTIAL_OVERLAP' }))
  })

  it('does not disambiguate overlapping address-space routes across separate groups by hosted subnets', () => {
    const topology = mesh()
    topology.connectedGroups!.push({ id: 'other', name: 'Other mesh', memberVnetIds: ['a', 'c'] })
    topology.vnets[2].prefixes = ['10.2.0.0/16']
    topology.vnets[2].subnets[0].prefix = '10.2.2.0/24'
    expect(trace(topology).status).toBe('not-assessed')
    expect(trace(topology, 'c', '10.2.2.4').status).toBe('not-assessed')
    expect(simulateAzNet(topology).routingLimitations).toContainEqual(expect.objectContaining({ code: 'CONNECTED_GROUP_CROSS_GROUP_OVERLAP' }))
  })

  it('keeps unqualified Private Endpoint paths explicitly not assessed', () => {
    const topology = mesh()
    topology.vnets[1].subnets[0].privateEndpoints = [{ id: 'pe', name: 'PE', serviceName: 'Storage', ipAddress: '10.2.1.10' }]
    expect(trace(topology, 'b', '10.2.1.10').status).toBe('not-assessed')
    expect(simulateAzNet(topology).subnetTables['a-subnet'].routes.some((route) => route.nextHopType === 'InterfaceEndpoint')).toBe(false)
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings = [{ id: 'peer', name: 'Independent peering', vnetAId: 'a', vnetBId: 'b', enabled: true, aToB: flags, bToA: flags }]
    expect(simulateAzNet(topology).subnetTables['a-subnet'].routes.some((route) => route.nextHopType === 'InterfaceEndpoint')).toBe(true)
    expect(trace(topology, 'b', '10.2.1.10').status).toBe('not-assessed')
  })

  it('does not certify more-specific BGP precedence, while unrelated mesh addresses remain assessed', () => {
    const topology = mesh()
    topology.vnets[0].gateways = [{ id: 'gw', name: 'Gateway', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true }]
    topology.sites = [{ id: 'site', name: 'Branch', asn: 65001, prefixes: ['10.2.1.0/25'] }]
    topology.vpnConnections = [{ id: 'vpn', name: 'VPN', siteId: 'site', targetKind: 'vnet-gateway', targetId: 'gw', enabled: true, bgpEnabled: true }]
    expect(trace(topology).status).toBe('not-assessed')
    expect(trace(topology, 'b', '10.2.1.200').status).toBe('delivered')
    expect(simulateAzNet(topology).routingLimitations).toContainEqual(expect.objectContaining({ code: 'CONNECTED_GROUP_BGP_PRIORITY' }))
  })

  it.each(['duplicate', 'dangling', 'third', 'scope', 'identity', 'budget'])('rejects invalid %s group declarations', (invalid) => {
    const topology = mesh()
    if (invalid === 'duplicate') topology.connectedGroups![0].memberVnetIds.push('a')
    if (invalid === 'dangling') topology.connectedGroups![0].memberVnetIds.push('missing')
    if (invalid === 'third') for (const id of ['second', 'third']) topology.connectedGroups!.push({ id, name: id, memberVnetIds: ['a'] })
    if (invalid === 'scope') Object.assign(topology.connectedGroups![0], { scope: 'inferred' })
    if (invalid === 'identity') topology.connectedGroups![0].id = 'a'
    if (invalid === 'budget') topology.connectedGroups = Array.from({ length: 33 }, (_, index) => ({ id: `g-${index}`, name: 'Group', memberVnetIds: [] }))
    expect(() => parseAzNetTopology(topology)).toThrow()
    if (['duplicate', 'dangling', 'third', 'budget'].includes(invalid)) expect(() => simulateAzNet(topology)).toThrow()
  })

  it('admits 64 original members but rejects the next member before routing expansion', () => {
    const topology = mesh()
    topology.vnets = Array.from({ length: 65 }, (_, index) => ({
      ...topology.vnets[0], id: `v-${index}`, name: `Member ${index}`,
      prefixes: [`10.${index}.0.0/16`], subnets: [],
    }))
    topology.connectedGroups![0].memberVnetIds = topology.vnets.slice(0, 64).map((vnet) => vnet.id)
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    topology.connectedGroups![0].memberVnetIds.push('v-64')
    expect(() => parseAzNetTopology(topology)).toThrow('64 members')
    expect(() => simulateAzNet(topology)).toThrow('64 members')
  })

  it('enforces the exact 16384 derived-route admission bound without raising normal budgets', () => {
    const topology = mesh()
    topology.vnets[0].subnets = Array.from({ length: 4 }, (_, index) => ({
      id: `a-${index}`, name: 'Workload', prefix: `10.1.${index}.0/24`,
    }))
    topology.vnets[1].subnets = []
    topology.vnets[1].prefixes = Array.from({ length: 4096 }, (_, index) => `10.${Math.floor(index / 256)}.${index % 256}.0/24`)
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    topology.vnets[0].subnets.push({ id: 'a-extra', name: 'Extra', prefix: '10.1.4.0/24' })
    expect(() => parseAzNetTopology(topology)).toThrow('16384')
    expect(() => simulateAzNet(topology)).toThrow('16384')
  })

  it('preserves groups in JSON and failures without mutating baseline, and rejects lossy Bicep', () => {
    const topology = mesh()
    topology.vnets[1].region = 'North Europe'
    const saved = JSON.stringify(topology)
    expect(parseAzNetTopology(JSON.parse(saved)).connectedGroups).toEqual(topology.connectedGroups)
    expect(() => generateAzNetBicep(topology)).toThrow('cannot be flattened')
    const projected = projectAzFailures(topology, [{ kind: 'region', id: 'northeurope', name: 'North Europe' }]).active
    expect(projected.connectedGroups![0].memberVnetIds).toEqual(['a'])
    expect(JSON.stringify(topology)).toBe(saved)
    expect(() => validateTopology({ ...vwanExample, connectedGroups: topology.connectedGroups })).toThrow('standalone VWAN cannot preserve')
  })

  it('rebinds renamed group provenance without rerouting or stale trace details', () => {
    const topology = mesh(), before = azRoutingInput(topology)
    const cached = simulateAzNet(before.routing)
    const flow = traceAzNetFlow(before.routing, cached, endpoint('a'), '10.2.1.4')
    topology.connectedGroups![0].name = 'Renamed mesh'
    const after = azRoutingInput(topology)
    expect(after.revision).toBe(before.revision)
    expect(azDisplayResult(cached, after.names)).toEqual(simulateAzNet(topology))
    expect(azDisplayResult(flow, after.names)).toEqual(traceAzNetFlow(topology, simulateAzNet(topology), endpoint('a'), '10.2.1.4'))
  })
})

function fixture(scoped = false): AzNetTopology {
  const topology = createEmptyAzNetTopology()
  topology.vwanHubs = ['a', 'b', 'c'].map((id) => ({
    id, name: id, preference: 'ExpressRoute', routingIntent: { private: false, internet: false },
    ...(scoped ? { wanId: id === 'c' ? 'wan-b' : 'wan-a' } : {}),
  }))
  topology.sites = ['a', 'b', 'c'].map((id, index) => ({ id: `site-${id}`, name: id, asn: 65001 + index, prefixes: [`10.${index + 1}.0.0/16`] }))
  topology.vpnConnections = topology.sites.map((site, index) => ({
    id: `vpn-${index}`, name: `vpn-${index}`, siteId: site.id, targetKind: 'vwan-hub',
    targetId: topology.vwanHubs[index].id, enabled: true, bgpEnabled: true,
  }))
  if (scoped) topology.wans = [{ id: 'wan-a', name: 'WAN A' }, { id: 'wan-b', name: 'WAN B' }]
  return topology
}

describe('Full Hybrid Virtual WAN fabrics', () => {
  it.each([1, 2])('rejects lossy Bicep for %i explicit WAN scopes without changing native ownership', (count) => {
    const topology = fixture(true)
    if (count === 1) {
      topology.wans = [topology.wans![0]]
      topology.wans[0].allowBranchToBranchTraffic = false
      for (const hub of topology.vwanHubs) hub.wanId = topology.wans[0].id
    }
    const saved = JSON.stringify(topology)
    expect(() => generateAzNetBicep(topology)).toThrow('Explicit Virtual WAN ownership and isolation')
    expect(JSON.stringify(topology)).toBe(saved)
    expect(parseAzNetTopology(JSON.parse(saved))).toMatchObject({
      wans: topology.wans, vwanHubs: topology.vwanHubs,
    })
  })

  it('keeps legacy Bicep behavior but refuses an explicit empty fabric or dangling owner', () => {
    const topology = fixture()
    const legacy = generateAzNetBicep(topology)
    topology.wans = []
    expect(generateAzNetBicep(topology)).toEqual(legacy)
    topology.wans.push({ id: 'empty-wan', name: 'Empty WAN', allowBranchToBranchTraffic: false })
    expect(() => generateAzNetBicep(topology)).toThrow('Preserve native JSON')
    topology.wans = undefined
    topology.vwanHubs[0].wanId = 'missing-wan'
    expect(() => generateAzNetBicep(topology)).toThrow('Explicit Virtual WAN ownership')
  })

  it('defers ownership materialization until moving the fabric, not its member hubs', () => {
    const topology = fixture()
    const commit = (mutate: (draft: AzNetTopology) => void) => { mutate(topology); return true }
    const onCreated = vi.fn(), onChoose = vi.fn()
    applyAzWanAction({ kind: 'move-node', nodeKind: 'vwan-hub', nodeId: 'a', x: 30, y: 40 },
      topology, commit, onCreated, onChoose)
    expect(topology.vwanHubs[0]).toMatchObject({ x: 30, y: 40 })
    expect(topology.wans).toBeUndefined()
    applyAzWanAction({ kind: 'move-node', nodeKind: 'wan', nodeId: 'default-wan', x: 80, y: 90 },
      topology, commit, onCreated, onChoose)
    expect(topology.layout?.positions.layered?.['default-wan']).toEqual({ x: 80, y: 90 })
    expect(topology.vwanHubs[0]).toMatchObject({ x: 30, y: 40, wanId: 'default-wan' })
    expect(onCreated).not.toHaveBeenCalled()
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('requests membership before committing a multi-WAN hub and respects rejected commits', () => {
    const topology = fixture(true)
    const commit = vi.fn(() => false), onCreated = vi.fn(), onChoose = vi.fn()
    const snapshot = JSON.stringify(topology)
    applyAzWanAction({ kind: 'add-hub', x: 25, y: 35 }, topology, commit, onCreated, onChoose)
    expect(onChoose).toHaveBeenCalledWith({ x: 25, y: 35 })
    expect(commit).not.toHaveBeenCalled()
    expect(JSON.stringify(topology)).toBe(snapshot)
    applyAzWanAction({ kind: 'add-hub', wanId: 'wan-a' }, topology, commit, onCreated, onChoose)
    expect(commit).toHaveBeenCalledOnce()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('preserves implicit legacy mesh and routes directly between hubs', () => {
    const topology = fixture()
    const snapshot = JSON.stringify(topology)
    const result = simulateAzNet(topology)
    const trace = traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site-a' }, '10.2.0.1')
    expect(trace.status).toBe('delivered')
    expect(trace.traversedEdgeIds).toContain(azInterHubId('a', 'b'))
    expect(trace.hops.some((hop) => (hop.nodeKind as string) === 'wan')).toBe(false)
    expect(azInterHubLinks(topology)).toHaveLength(3)
    expect(JSON.stringify(topology)).toBe(snapshot)
  })

  it('isolates automatic routes and direct forwarding between WANs', () => {
    const topology = parseAzNetTopology(fixture(true))
    const result = simulateAzNet(topology)
    expect(azInterHubLinks(topology).map((link) => link.id)).toEqual([azInterHubId('a', 'b')])
    expect(result.vwanHubRibs.a.some((route) => route.prefix === '10.2.0.0/16')).toBe(true)
    expect(result.vwanHubRibs.a.some((route) => route.prefix === '10.3.0.0/16')).toBe(false)
    expect(traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site-a' }, '10.3.0.1').status).not.toBe('delivered')
  })

  it('keeps unknown remote table coverage inside its own WAN', () => {
    const topology = fixture(true)
    topology.vwanHubs[2].routeTablesStatus = 'unknown'
    const coverage = azHubTableCoverage(topology)
    expect(coverage.a.defaultRouteTable.complete).toBe(true)
    expect(coverage.c.defaultRouteTable.complete).toBe(false)
  })

  it('validates explicit ownership, limits and global ID uniqueness', () => {
    const topology = fixture(true)
    delete topology.vwanHubs[0].wanId
    expect(() => parseAzNetTopology(topology)).toThrow(/Every hub/)
    topology.vwanHubs[0].wanId = 'missing'
    expect(() => parseAzNetTopology(topology)).toThrow(/dangling/)
    topology.vwanHubs[0].wanId = 'wan-a'
    topology.wans!.push({ id: 'wan-c', name: 'C' })
    expect(() => parseAzNetTopology(topology)).toThrow(/maximum/)
    topology.wans = [{ id: 'a', name: 'duplicate' }]
    expect(() => parseAzNetTopology(topology)).toThrow(/duplicate/)
    expect(() => parseAzNetTopology({ ...fixture(), wans: [] })).toThrow(/Every hub/)
    const unowned = fixture()
    unowned.vwanHubs[0].wanId = 'wan-a'
    expect(() => parseAzNetTopology(unowned)).toThrow(/explicit wans/)
  })

  it('avoids collisions while materializing a legacy WAN and creating scopes', () => {
    const topology = fixture()
    topology.sites[0].id = 'default-wan'
    topology.vpnConnections[0].siteId = 'default-wan'
    topology.layout = { mode: 'layered', positions: { layered: { 'default-wan': { x: 25, y: 30 } } } }
    const wans = normalizeAzWans(topology)
    expect(wans[0].id).toBe('default-wan-wan')
    expect(topology.layout.positions.layered?.['default-wan']).toEqual({ x: 25, y: 30 })
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    topology.vpnConnections[0].id = 'wan-1'
    expect(createAzWan(topology).id).toBe('wan-2')
  })

  it('preserves explicit ExpressRoute advertisements between separate WANs', () => {
    const topology = fixture(true)
    topology.erLocations = [{ id: 'er', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Premium' }]
    topology.vwanHubs.forEach((hub) => { hub.region = 'westeurope' })
    topology.erLinks = ['a', 'c'].map((id) => ({
      id: `er-${id}`, name: `er-${id}`, locationId: 'er', targetKind: 'vwan-hub', targetId: id, enabled: true,
    }))
    const result = simulateAzNet(topology)
    expect(result.erLocationRibs.er.some((route) => route.prefix === '10.3.0.0/16')).toBe(true)
    expect(result.vwanHubRibs.a.some((route) => route.prefix === '10.3.0.0/16' && route.connectionId === 'er-a')).toBe(true)
    expect(azInterHubLinks(topology).map((link) => link.id)).not.toContain(azInterHubId('a', 'c'))
    const trace = traceAzNetFlow(topology, result, { kind: 'site', siteId: 'site-a' }, '10.3.0.1')
    expect(trace, JSON.stringify(trace)).toHaveProperty('status', 'delivered')
    expect(trace.traversedEdgeIds).toEqual(expect.arrayContaining(['er-a', 'er-c']))
    expect(trace.traversedEdgeIds).not.toContain(azInterHubId('a', 'c'))
  })

  it('normalizes on edit, moves membership, blocks nonempty deletion and removes empty WANs', () => {
    const topology = fixture()
    const wans = normalizeAzWans(topology)
    expect(wans).toHaveLength(1)
    expect(topology.vwanHubs.every((hub) => hub.wanId === wans[0].id)).toBe(true)
    const second = createAzWan(topology)
    expect(() => createAzWan(topology)).toThrow(/maximum/)
    assignAzHubWan(topology, 'c', second.id)
    expect(() => deleteAzWan(topology, second.id)).toThrow(/Move all hubs/)
    assignAzHubWan(topology, 'c', wans[0].id)
    deleteAzWan(topology, second.id)
    expect(topology.wans).toHaveLength(1)
    expect(() => parseAzNetTopology(topology)).not.toThrow()
  })

  it('applies branch transit per WAN with legacy fallback', () => {
    const topology = fixture(true)
    topology.allowBranchToBranchTraffic = false
    topology.wans![0].allowBranchToBranchTraffic = true
    expect(azWanBranchTransit(topology, 'a')).toBe(true)
    expect(azWanBranchTransit(topology, 'c')).toBe(false)
    expect(traceAzNetFlow(topology, simulateAzNet(topology), { kind: 'site', siteId: 'site-a' }, '10.2.0.1').status).toBe('delivered')
    topology.wans![0].allowBranchToBranchTraffic = false
    expect(traceAzNetFlow(topology, simulateAzNet(topology), { kind: 'site', siteId: 'site-a' }, '10.2.0.1').status).not.toBe('delivered')
  })
})
