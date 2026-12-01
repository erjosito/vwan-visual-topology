import { describe, expect, it, vi } from 'vitest'
import { parseAzNetTopology } from './admission'
import { simulateAzNet, traceAzNetFlow } from './engine'
import { azHubTableCoverage, azInterHubId, azInterHubLinks } from './hub-routing'
import { createEmptyAzNetTopology, type AzNetTopology } from './model'
import { applyAzWanAction, assignAzHubWan, azWanBranchTransit, createAzWan, deleteAzWan, normalizeAzWans } from './wan-fabric'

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
