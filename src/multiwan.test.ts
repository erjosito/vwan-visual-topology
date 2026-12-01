import { beforeAll, describe, expect, it } from 'vitest'
import { largeVwanCapture } from '../tests/large-vwan-fixture'
import { federationFixture } from '../tests/federation-fixture'
import { importAzureCapture } from './azure-import'
import { validateTopology } from './validation'
import { simulate, traceFlow } from './routing'
import { bicepDefaults, generateBicep } from './bicep-export'
import { executePlatform } from './platform/service'
import { diagramLayout } from './diagram-layout'
import { projectVwanFailures } from './failures'
import type { Topology } from './model'
import { example, topologyObject } from './model'
import { nativeWans } from './wan-scopes'
import { materializeWans, moveHubToWan } from './wan-mutations'
import { deleteTopologyObject } from './topology-mutations'

function native() {
  return importAzureCapture(federationFixture())
}
function forward(topology: Topology, hub = topology.hubs[1].id) {
  return traceFlow(topology, simulate(topology), hub, '10.102.0.4')
}

describe('explicit bounded two-WAN S2S composition', () => {
  it('preserves ownership, both provenance inventories and gateway hops on forward and return paths', () => {
    const topology = native()
    expect(topology.wans).toHaveLength(2)
    expect(topology.azureImport?.wanIds).toHaveLength(2)
    expect(topology.azureImport?.tables).toHaveLength(4)
    expect(JSON.stringify(validateTopology(JSON.parse(JSON.stringify(topology))))).toBe(JSON.stringify(topology))
    const simulation = simulate(topology)
    expect(simulation.converged).toBe(true)
    expect(forward(topology)).toMatchObject([{ status: 'delivered', hubs: [topology.hubs[1].id, topology.hubs[0].id, topology.hubs[2].id, topology.hubs[3].id] }])
    expect(traceFlow(topology, simulation, topology.hubs[3].id, '10.2.0.4')).toMatchObject([
      { status: 'delivered', hubs: [topology.hubs[3].id, topology.hubs[2].id, topology.hubs[0].id, topology.hubs[1].id] },
    ])
    expect(simulation.warnings.join(' ')).toContain('P2S')
  })

  it('has no implicit inter-WAN mesh and respects disabled tunnels and directional exports', () => {
    const topology = native()
    topology.interWanVpns = []
    expect(forward(topology)[0].status).toBe('unreachable')
    topology.interWanVpns = native().interWanVpns
    topology.interWanVpns![0].enabled = false
    expect(forward(topology)[0].status).toBe('unreachable')
    topology.interWanVpns![0].enabled = true
    topology.interWanVpns![0].bToA = []
    expect(forward(topology)[0].status).toBe('unreachable')
    expect(traceFlow(topology, simulate(topology), topology.hubs[3].id, '10.2.0.4')[0].status).toBe('delivered')
  })

  it('withdraws the tunnel when a gateway endpoint region fails', () => {
    const topology = native()
    topology.hubs.forEach((hub) => { hub.region = 'eastus' })
    topology.spokes.forEach((spoke) => { spoke.region = 'eastus' })
    topology.hubs[0].region = 'westeurope'
    const fault = { kind: 'region' as const, id: 'westeurope', name: 'West Europe' }
    const projection = projectVwanFailures(topology, [fault])
    expect(projection.affected[topology.interWanVpns![0].id]).toEqual([fault])
    expect(projection.active.interWanVpns).toEqual([])
    expect(forward(projection.active, topology.hubs[1].id)[0].status).toBe('unreachable')
    expect(topology.interWanVpns).toHaveLength(1)
  })

  it('does not re-export VPN routes or invent P2S/unknown capture reachability', () => {
    const p2s = federationFixture()
    p2s.captures[1].hubs[0].gatewayTypes = ['P2S']
    const importedP2s = importAzureCapture(p2s)
    expect(forward(importedP2s)[0].status).toBe('unknown')
    expect(importedP2s.azureImport?.warnings.join(' ')).toContain('P2S gateway connectivity is not reconstructed')
    const topology = native()
    topology.interWanVpns![0].status = 'unknown'
    expect(forward(topology)[0]).toMatchObject({ status: 'unknown', traceComplete: false })
    topology.interWanVpns![0].status = 'configured'
    topology.azureImport!.hubs[2].routingScopeComplete = false
    expect(forward(topology)[0].status).toBe('unknown')
    expect(simulate(native()).tables[native().hubs[0].id].find((row) => row.prefix === '10.2.0.0/24')?.selected[0].interWanVpnId).toBeUndefined()
  })

  it('scopes branch transit independently without suppressing VNet-to-VPN traffic', () => {
    const topology = native()
    topology.sites.push({ id: 'branch', name: 'Declared branch', asn: 65001, prefixes: ['192.0.2.0/24'] })
    topology.connections.push({ id: 'branch-vpn', name: 'Branch VPN', hubId: topology.hubs[0].id,
      siteId: 'branch', transport: 'VPN', enabled: true, learnSiteRoutes: true, inbound: [], outbound: [] })
    topology.interWanVpns![0].aToB.push('192.0.2.0/24')
    const branch = () => traceFlow(topology, simulate(topology), topology.hubs[3].id, '192.0.2.4')[0].status
    expect(branch()).toBe('delivered')
    topology.wans![0].allowBranchToBranchTraffic = false
    expect(branch()).toBe('unreachable')
    expect(forward(topology)[0].status).toBe('delivered')
    topology.wans![0].allowBranchToBranchTraffic = true
    topology.wans![1].allowBranchToBranchTraffic = false
    expect(branch()).toBe('delivered')
  })

  it('rejects invalid ownership, peer bindings, ambiguous duplicate captures and unsupported default export', () => {
    const topology = native()
    expect(() => validateTopology({ ...topology, hubs: topology.hubs.map((hub, i) => i ? hub : { ...hub, wanId: undefined }) })).toThrow(/scoped hub/)
    expect(() => validateTopology({ ...topology, interWanVpns: [{ ...topology.interWanVpns![0], bHubId: topology.hubs[1].id }] })).toThrow(/different explicit WAN/)
    expect(() => validateTopology({ ...topology, interWanVpns: [{ ...topology.interWanVpns![0], aToB: ['0.0.0.0/0'] }] })).toThrow(/default-route/)
    const fixture = federationFixture()
    fixture.captures[1] = fixture.captures[0]
    expect(() => importAzureCapture(fixture)).toThrow(/different WANs/)
    expect(() => generateBicep(topology, bicepDefaults(topology))).toThrow(/Federated WAN/)
  })

  it('preserves future scope/hub/VPN fields through native reload', () => {
    const topology = native()
    Object.assign(topology.wans![0], { futureScope: { value: 1 } })
    Object.assign(topology.hubs[0], { futureHub: 'retained' })
    Object.assign(topology.interWanVpns![0], { futureTunnel: ['retained'] })
    const reloaded = validateTopology(JSON.parse(JSON.stringify(topology)))
    expect(reloaded.wans![0]).toHaveProperty('futureScope.value', 1)
    expect(reloaded.hubs[0]).toHaveProperty('futureHub', 'retained')
    expect(reloaded.interWanVpns![0]).toHaveProperty('futureTunnel', ['retained'])
  })
})

describe.each([501, 1000])('greater than 500 VNet envelope (%i references)', (count) => {
  let topology: Topology
  beforeAll(() => { topology = importAzureCapture(largeVwanCapture(count, 4, 1)) })
  it('retains the complete inventory and bounded layouts on native reload', () => {
    expect(topology.spokes).toHaveLength(count)
    for (const mode of ['layered', 'constellation'] as const) {
      const layout = diagramLayout(topology, mode)
      expect(layout.positions.size).toBe(count + 5)
      expect(Math.max(layout.width, layout.height)).toBeLessThan(20000)
      topology.layout = { mode, positions: { [mode]: Object.fromEntries(layout.positions) } }
      expect(validateTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    }
  })

  it('respects the independent unchanged headless node admission', () => {
    const validation = executePlatform({ contractVersion: 1, operation: 'validate', document: { mode: 'vwan', topology } })
    if (count === 501) {
      expect(validation.errors).toEqual([])
      expect(validation.status).toBe('complete')
    } else {
      expect(validation.status).toBe('invalid')
      expect(validation.errors[0].message).toContain('Topology node limit')
    }
  })
  it('forwards a representative cross-hub route without dropping the additional VNets', () => {
    const simulation = simulate(topology)
    expect(simulation.converged).toBe(true)
    expect(traceFlow(topology, simulation, topology.hubs[0].id, '172.20.1.4')[0].status).toBe('delivered')
  })
})

describe('editable VWAN ownership', () => {
    it('resolves a legacy fabric without mutation and materializes equivalent routing', () => {
      const topology = structuredClone(example)
      const before = structuredClone(topology)
      const previous = simulate(topology)
      expect(nativeWans(topology)).toMatchObject([{ id: 'default-wan' }])
      expect(topologyObject(topology, { kind: 'wan', id: 'default-wan' })?.name).toBe('Virtual WAN')
      expect(topology).toEqual(before)
      materializeWans(topology)
      expect(validateTopology(topology).hubs.every(hub => hub.wanId === 'default-wan')).toBe(true)
      expect(simulate(topology).tables).toEqual(previous.tables)
    })

    it('admits empty/single fabrics and rejects missing, mixed and duplicate ownership', () => {
      const empty = { ...structuredClone(example), hubs: [], spokes: [], sites: [], connections: [], wans: [] }
      expect(validateTopology(empty).wans).toEqual([])
      expect(validateTopology({ ...empty, wans: [{ id: 'empty-wan', name: 'Empty' }] }).wans).toHaveLength(1)
      expect(() => validateTopology({ ...example, wans: [] })).toThrow(/scoped hub/)
      const topology = structuredClone(example)
      materializeWans(topology)
      expect(() => validateTopology({ ...topology, hubs: topology.hubs.map((hub, i) => i ? hub : { ...hub, wanId: undefined }) })).toThrow(/scoped hub/)
      expect(() => validateTopology({ ...topology, wans: [{ id: 'eu', name: 'Collision' }], hubs: topology.hubs.map(hub => ({ ...hub, wanId: 'eu' })) })).toThrow(/Duplicate ID/)
      expect(() => validateTopology({ ...empty, wans: ['a', 'b', 'c'].map(id => ({ id, name: id })) })).toThrow(/at most 2/)
      expect(executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'vwan', topology }, requirements: [{
        id: 'invalid-fabric-endpoint', kind: 'flow', source: { kind: 'wan', id: 'default-wan' }, target: { kind: 'spoke', id: 'us-apps' },
        sourceAddress: '10.1.0.4', destinationAddress: '10.2.0.4', expectation: 'allow',
      }] }).status).toBe('invalid')
    })

    it('isolates moved hubs and refuses invalid explicit VPN moves without mutation', () => {
      const topology = structuredClone(example)
      materializeWans(topology)
      topology.wans!.push({ id: 'other-wan', name: 'Other' })
      expect(traceFlow(topology, simulate(topology), 'eu', '10.2.0.4')[0].status).toBe('delivered')
      moveHubToWan(topology, 'us', 'other-wan')
      expect(traceFlow(topology, simulate(topology), 'eu', '10.2.0.4')[0].status).toBe('unreachable')
      const federation = native()
      const before = structuredClone(federation)
      expect(() => moveHubToWan(federation, federation.interWanVpns![0].aHubId, federation.wans![1].id)).toThrow(/endpoints/)
      expect(federation).toEqual(before)
    })

    it('keeps members when deletion is rejected and removes only an empty WAN and its layout', () => {
      const topology = structuredClone(example)
      materializeWans(topology)
      expect(() => deleteTopologyObject(topology, { kind: 'wan', id: 'default-wan' })).toThrow(/Move all hubs/)
      topology.wans!.push({ id: 'empty-wan', name: 'Empty' })
      topology.layout = { mode: 'layered', positions: { layered: { 'empty-wan': { x: 250, y: 700 } } } }
      const next = deleteTopologyObject(topology, { kind: 'wan', id: 'empty-wan' })
      expect(next.hubs).toEqual(topology.hubs)
      expect(next.wans).toHaveLength(1)
      expect(next.layout!.positions.layered).toEqual({})
    })

    it('keeps implicit layouts stable when a legacy owner already uses the default fabric ID', () => {
      const topology = structuredClone(example)
      topology.sites[0].id = 'default-wan'
      topology.connections.filter(connection => connection.siteId === 'dc').forEach(connection => { connection.siteId = 'default-wan' })
      const id = nativeWans(topology)[0].id
      expect(id).not.toBe('default-wan')
      const positions = diagramLayout(topology, 'layered').positions
      expect(positions.get(id)).not.toEqual(positions.get('default-wan'))
      topology.layout = { mode: 'layered', positions: { layered: Object.fromEntries(positions) } }
      expect(validateTopology(topology).layout).toEqual(topology.layout)
      materializeWans(topology)
      expect(validateTopology(topology).wans![0].id).toBe(id)
    })

    it('exports a single explicit WAN with its branch-transit setting', () => {
      const topology = structuredClone(example)
      materializeWans(topology)
      topology.wans![0].allowBranchToBranchTraffic = false
      const settings = bicepDefaults(topology)
      settings.hubs.forEach((hub, index) => { hub.addressPrefix = `10.25${index}.0.0/23` })
      expect(generateBicep(topology, settings).text).toContain('allowBranchToBranchTraffic: false')
    })
  })
