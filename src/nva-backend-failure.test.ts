import { describe, expect, it } from 'vitest'
import { haLessonTopology } from './learning/ha-scenario'
import { pruneDeletedInventory, validateInventory } from './inventory'
import { nvaBackendFailureScopes, setNvaBackendFailure, setNvaVmFailure } from './nva-backend-failure'
import { networkDetailProjection } from './network-detail-projection'
import { haPacket, haPortsTopology } from '../tests/fixtures/ha-ports'
import { tracePacket } from './packet-flow'
import { simulateAzNet, traceAzNetFlow, traceAzNetPair } from './azure-net/engine'
import { parseAzNetJson } from './azure-net/admission'
import { nvaBgpTopology } from '../tests/fixtures/nva-bgp'
import { bgpResourceKey, inspectAzBgp } from './bgp-neighbors'
import { arsNvaHaPacket, arsNvaHaTopology } from '../tests/fixtures/ars-nva-ha'

const owner = { kind: 'vnet' as const, id: 'hub' }

describe('whole NVA VM failure', () => {
  it('keeps equal-ranked active/active ARS paths unresolved even when representatives use the same NVA', () => {
    const topology = parseAzNetJson(JSON.stringify(arsNvaHaTopology()))
    const simulation = simulateAzNet(topology)
    for (const [table, prefix] of [['work', '10.82.0.0/16'], ['remote-work', '10.81.0.0/16']]) {
      const rows = simulation.subnetTables[table].routes.filter(route => route.prefix === prefix && route.active)
      expect(rows).toHaveLength(2)
      expect(rows.every(route => route.bgpTie === 'unresolved')).toBe(true)
    }
    const pair = traceAzNetPair(topology, simulation, { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, '10.81.1.10',
      { kind: 'subnet', vnetId: 'remote', subnetId: 'remote-work' }, '10.82.1.10')
    expect(pair.forward.traversedApplianceIds).toEqual(pair.reverse.traversedApplianceIds)
    expect(pair.representativePaths).toBe(true)
    expect(pair.symmetricInspection).toBe(false)
  })

  it('qualifies explicit interface SNAT and inverse conditional reply for the preferred-path draft, not ECMP or existing sessions', () => {
    const topology = parseAzNetJson(JSON.stringify(arsNvaHaTopology('active-standby', true)))
    for (const failed of [false, true]) {
      setNvaVmFailure(topology, owner, 'primary', failed)
      const id = failed ? 'standby' : 'primary', address = failed ? '10.80.2.4' : '10.80.1.4'
      const result = tracePacket(topology, arsNvaHaPacket)
      expect(result.translation).toBe('snat')
      expect(result.forward.routing).toBe('reachable')
      expect(result.reply.routing).toBe('reachable')
      expect(result.forward.steps).toEqual(expect.arrayContaining([expect.objectContaining({
        entity: { kind: 'appliance', id },
        before: expect.objectContaining({ sourceAddress: '10.81.1.10' }),
        after: expect.objectContaining({ sourceAddress: address, destinationAddress: '10.82.1.10' }),
      })]))
      expect(result.reply.steps).toEqual(expect.arrayContaining([expect.objectContaining({
        entity: { kind: 'appliance', id },
        before: expect.objectContaining({ destinationAddress: address }),
        after: expect.objectContaining({ destinationAddress: '10.81.1.10' }),
      })]))
    }
  })

  it('supports the ARS draft original conversation across preferred, failed and restored snapshots without LB health', () => {
    const topology = parseAzNetJson(JSON.stringify(arsNvaHaTopology('active-standby')))
    const original = structuredClone(topology)
    const check = (id: string) => {
      const result = tracePacket(topology, arsNvaHaPacket)
      expect(result.forward.routing).toBe('reachable')
      expect(result.reply.routing).toBe('reachable')
      expect(result.forward.steps.filter(step => step.entity.kind === 'appliance').map(step => step.entity.id)).toContain(id)
      expect(result.reply.steps.filter(step => step.entity.kind === 'appliance').map(step => step.entity.id)).toContain(id)
    }
    check('primary')
    setNvaVmFailure(topology, owner, 'primary', true)
    check('standby')
    expect(topology.inventory!.loadBalancers).toEqual([])
    expect(simulateAzNet(topology).routeServerRibs.ars.some(route => route.nextHopId === 'primary')).toBe(false)
    const remoteSubnet = topology.vnets.find(vnet => vnet.id === 'remote')!.subnets[0]
    remoteSubnet.routeTableId = 'direct-pin'
    topology.udrTables.push({ id: 'direct-pin', name: 'Residual direct primary pin', disableBgpRoutePropagation: false,
      routes: [{ id: 'pinned-return', name: 'Application return', prefix: '10.81.0.0/16',
        nextHopType: 'VirtualAppliance', nextHopIp: '10.80.1.4', enabled: true }] })
    const pinned = tracePacket(topology, arsNvaHaPacket)
    expect(pinned.forward.routing).toBe('reachable')
    expect(pinned.reply.routing).toBe('unreachable')
    expect(pinned.reply.reasons.join(' ')).toContain('simulated VM failure')
    expect(topology.udrTables[0].routes[0].nextHopIp).toBe('10.80.1.4')
    delete remoteSubnet.routeTableId
    topology.udrTables = []
    check('standby')
    setNvaVmFailure(topology, owner, 'primary', false)
    expect(topology).toEqual(original)
    check('primary')
  })

  it('excludes HA-ports backends without changing probes and blocks an independent direct NVA pin', () => {
    const topology = haPortsTopology()
    topology.inventory!.loadBalancers![0].probes[0].health[1].status = 'healthy'
    topology.udrTables[1].routes[0].nextHopIp = topology.vnets[0].appliances[0].privateIp
    const original = structuredClone(topology)
    setNvaVmFailure(topology, owner, 'primary', true)
    const trace = tracePacket(topology, haPacket)
    expect(trace.haPorts?.forward[0].applianceId).toBe('standby')
    expect(trace.reply.routing).toBe('unreachable')
    expect(trace.reply.reasons.join(' ')).toContain('simulated VM failure')
    expect(topology.inventory).toEqual(original.inventory)
    expect(topology.udrTables).toEqual(original.udrTables)
    setNvaVmFailure(topology, owner, 'primary', false)
    expect(topology).toEqual(original)
    topology.inventory!.loadBalancers![0].probes[0].health[0].status = 'unhealthy'
    setNvaVmFailure(topology, owner, 'primary', true)
    setNvaVmFailure(topology, owner, 'primary', false)
    expect(topology.inventory!.loadBalancers![0].probes[0].health[0].status).toBe('unhealthy')
  })

  it('fails every NIC/IP without requiring an LB and preserves other failed VMs through save/restore', () => {
    const topology = haLessonTopology(true)
    topology.inventory!.loadBalancers = []
    topology.inventory!.workloads[0].nicIds.push('secondary-nic')
    topology.inventory!.nics.push({ id: 'secondary-nic', name: 'Other NIC', owner,
      ipConfigurations: [{ id: 'secondary-ip', name: 'Secondary IP', subnetId: 'nva-subnet', privateIp: '10.80.1.6' }] })
    const original = structuredClone(topology)
    setNvaVmFailure(topology, owner, 'primary', true)
    setNvaVmFailure(topology, owner, 'standby', true)
    const failed = parseAzNetJson(JSON.stringify(topology))
    const state = structuredClone(failed)
    setNvaVmFailure(failed, owner, 'primary', true)
    expect(failed).toEqual(state)
    for (const [nicId, ipConfigurationId, address] of [['primary-nic', 'primary-ip', '10.80.1.4'], ['secondary-nic', 'secondary-ip', '10.80.1.6']]) {
      const endpoint = { kind: 'workload' as const, workloadId: 'primary-vm', nicId, ipConfigurationId }
      expect(tracePacket(failed, { ...haPacket, source: endpoint }).forward.routing).toBe('unreachable')
      expect(tracePacket(failed, { ...haPacket, target: endpoint }).forward.routing).toBe('unreachable')
      const simulation = simulateAzNet(failed)
      expect(traceAzNetFlow(failed, simulation, { kind: 'subnet', vnetId: 'hub', subnetId: 'nva-subnet' },
        '8.8.8.8', { sourceAddress: address }).status).toBe('dropped-vm-failed')
      expect(traceAzNetFlow(failed, simulation, { kind: 'subnet', vnetId: 'application', subnetId: 'work' }, address).status).toBe('dropped-vm-failed')
    }
    expect(networkDetailProjection(failed, owner).filter(entity => entity.id === 'primary' || entity.id === 'secondary-nic')
      .every(entity => entity.simulatedVmFailure)).toBe(true)
    setNvaVmFailure(failed, owner, 'primary', false)
    expect(failed.vnets[0].appliances[1].simulatedVmFailure).toBe(true)
    setNvaVmFailure(failed, owner, 'standby', false)
    expect(failed).toEqual(original)
  })

  it('withdraws preferred ARS advertisements, selects backup and keeps original peer identities', () => {
    const topology = nvaBgpTopology(), west = topology.vnets[0]
    west.appliances.push({ ...structuredClone(west.appliances[0]), id: 'west-backup', name: 'Backup',
      privateIp: '10.10.1.5', asn: 65022,
      advertisedRouteAttributes: [{ prefix: '198.18.0.0/24', asPath: [65022, 65022] }] })
    west.routeServer!.peerApplianceIds.push('west-backup')
    const scope = { kind: 'vnet' as const, id: 'west' }, original = structuredClone(topology)
    const baseline = simulateAzNet(topology)
    const neighbors = inspectAzBgp(topology, baseline).neighbors.map(neighbor => neighbor.id)
    expect(baseline.routeServerRibs['west-ars'].find(route => route.prefix === '198.18.0.0/24' && route.preferred)?.nextHopId).toBe('west-source')
    setNvaVmFailure(topology, scope, 'west-source', true)
    const failed = parseAzNetJson(JSON.stringify(topology)), result = simulateAzNet(failed)
    expect(result.routeServerRibs['west-ars'].some(route => route.nextHopId === 'west-source')).toBe(false)
    expect(result.routeServerInboundPrePolicy!['west-ars']['nva:west-source']).toEqual([])
    expect(result.routeServerInbound!['west-ars']['nva:west-source']).toEqual([])
    expect(result.routeServerRibs['west-ars'].find(route => route.prefix === '198.18.0.0/24' && route.preferred)?.nextHopId).toBe('west-backup')
    expect(result.subnetTables['west-nvas'].routes.find(route => route.prefix === '198.18.0.0/24' && route.active)?.nextHopIp).toBe('10.10.1.5')
    expect(result.nvaBgpPeers!['west-source'][0]).toMatchObject({ state: 'vm-failed', routes: [] })
    expect(result.nvaBgpPeers!.reader[1]).toEqual(baseline.nvaBgpPeers!.reader[1])
    const inspection = inspectAzBgp(failed, result)
    expect(inspection.neighbors.map(neighbor => neighbor.id)).toEqual(neighbors)
    expect(inspection.neighbors.filter(neighbor => neighbor.localResourceKey === bgpResourceKey({ kind: 'appliance', id: 'west-source' }))
      .every(neighbor => neighbor.availability !== 'available')).toBe(true)
    setNvaVmFailure(failed, scope, 'west-source', false)
    expect(failed).toEqual(original)
    expect(simulateAzNet(failed)).toEqual(baseline)
  })

  it('rejects invalid ownership, appliance kind and fault values rather than inventing a VM', () => {
    const topology = haLessonTopology(true), original = structuredClone(topology)
    expect(() => setNvaVmFailure(topology, { kind: 'vnet', id: 'remote' }, 'primary', true)).toThrow(/original NVA VM/)
    expect(topology).toEqual(original)
    expect(() => parseAzNetJson(JSON.stringify({ ...topology, vnets: [{ ...topology.vnets[0], appliances: [
      { ...topology.vnets[0].appliances[0], simulatedVmFailure: 'failed' },
    ] }, ...topology.vnets.slice(1)] }))).toThrow()
    topology.vnets[0].appliances[0].kind = 'azure-firewall'
    topology.vnets[0].appliances[0].simulatedVmFailure = true
    expect(() => parseAzNetJson(JSON.stringify(topology))).toThrow(/NVA VM/)
  })
})

describe('scoped, reversible NVA backend failure', () => {
  it('withdraws the original HA-ports backend without rewriting forwarding or the independent return path', () => {
    const topology = haPortsTopology()
    topology.inventory!.loadBalancers![0].probes[0].health[1].status = 'healthy'
    topology.udrTables[1].routes[0].nextHopIp = topology.vnets[0].appliances[0].privateIp
    const scope = { kind: 'vnet' as const, id: topology.vnets[0].id }
    const before = structuredClone(topology)
    expect(tracePacket(topology, haPacket).haPorts?.forward[0].applianceId).toBe('primary')
    setNvaBackendFailure(topology, scope, 'primary', true)
    const result = tracePacket(topology, haPacket)
    expect(result.haPorts?.forward[0].applianceId).toBe('standby')
    expect(result.haPorts?.symmetry).toBe('asymmetric')
    expect(topology.vnets).toEqual(before.vnets)
    expect(topology.udrTables).toEqual(before.udrTables)
    setNvaBackendFailure(topology, scope, 'primary', false)
    expect(topology).toEqual(before)
  })

  it('updates all original memberships once and round-trips exact mixed prior declarations', () => {
    const topology = haLessonTopology(true), lb = topology.inventory!.loadBalancers![0]
    topology.inventory!.nics[0].ipConfigurations.push({
      id: 'primary-secondary-ip', name: 'Secondary', subnetId: 'nva-subnet', privateIp: '10.80.1.6', primary: false,
    })
    lb.pools[0].members.push({ workloadId: 'primary-vm', nicId: 'primary-nic', ipConfigurationId: 'primary-secondary-ip' })
    lb.pools.push({ id: 'duplicate-membership', name: 'Same original backend', members: [structuredClone(lb.pools[0].members[0])] })
    lb.probes.push({ ...structuredClone(lb.probes[0]), id: 'second-probe', name: 'Second probe' })
    lb.probes[1].health[0].status = 'unknown'
    const second = structuredClone(lb)
    second.id = 'second-lb'
    second.name = lb.name
    second.frontends = [{ id: 'other-vip', name: 'Other VIP', kind: 'private', subnetId: 'nva-subnet', privateIp: '10.80.1.11' }]
    second.pools = [{ ...second.pools[0], id: 'other-pool' }]
    second.probes = [{ ...second.probes[0], id: 'absent-probe', health: [] },
      { ...second.probes[1], id: 'already-unhealthy-probe', health: [{ ...second.probes[1].health[0], status: 'unhealthy' }] }]
    second.rules = []
    topology.inventory!.loadBalancers!.push(second)
    topology.vnets[0].appliances[1].name = topology.vnets[0].appliances[0].name
    validateInventory(topology)
    const before = structuredClone(topology)
    expect(nvaBackendFailureScopes(topology, owner, 'primary')).toHaveLength(8)
    setNvaBackendFailure(topology, owner, 'primary', true)
    validateInventory(topology)
    expect(lb.probes[0].health).toMatchObject([
      { status: 'unhealthy', simulatedNvaFailure: { applianceId: 'primary', previousStatus: 'healthy' } },
      { status: 'healthy' },
      { status: 'unhealthy', simulatedNvaFailure: { previousStatus: 'absent' } },
    ])
    expect(second.probes[0].health[0]).toMatchObject({ simulatedNvaFailure: { previousStatus: 'absent' } })
    expect(nvaBackendFailureScopes(topology, owner, 'standby').some(scope => scope.simulated)).toBe(false)
    const failed = structuredClone(topology)
    setNvaBackendFailure(topology, owner, 'primary', true)
    expect(topology).toEqual(failed)
    const saved = JSON.parse(JSON.stringify(topology))
    validateInventory(saved)
    setNvaBackendFailure(saved, owner, 'primary', false)
    expect(saved).toEqual(before)
  })

  it('restores only its own declarations while preserving another instance and explicit manual overrides', () => {
    const topology = haLessonTopology(true), lb = topology.inventory!.loadBalancers![0]
    setNvaBackendFailure(topology, owner, 'primary', true)
    setNvaBackendFailure(topology, owner, 'standby', true)
    expect(networkDetailProjection(topology, owner).find(entity => entity.id === 'primary')!.backendHealth).toMatchObject([{ simulated: true }])
    lb.probes[0].health[0] = { target: lb.probes[0].health[0].target, status: 'unknown' }
    setNvaBackendFailure(topology, owner, 'primary', false)
    expect(lb.probes[0].health).toMatchObject([
      { status: 'unknown' }, { status: 'unhealthy', simulatedNvaFailure: { applianceId: 'standby' } },
    ])
    setNvaBackendFailure(topology, owner, 'standby', false)
    expect(lb.probes[0].health.map(state => state.status)).toEqual(['unknown', 'healthy'])
    expect(lb.probes[0].health.every(state => !state.simulatedNvaFailure)).toBe(true)
    validateInventory(topology)
  })

  it('does not infer LB identity from address/name or silently simulate VM shutdown without an original backend', () => {
    const topology = haLessonTopology(true)
    const before = structuredClone(topology)
    expect(nvaBackendFailureScopes(topology, { kind: 'vnet', id: 'remote' }, 'primary')).toEqual([])
    topology.inventory!.workloads[0].backingDeviceId = undefined
    expect(nvaBackendFailureScopes(topology, owner, 'primary')).toEqual([])
    expect(() => setNvaBackendFailure(topology, owner, 'primary', true)).toThrow(/original LB backend/)
    expect(topology.inventory!.loadBalancers).toEqual(before.inventory!.loadBalancers)
    expect(topology.vnets).toEqual(before.vnets)
  })

  it('rejects forged restoration metadata and releases it when an original NVA is deleted', () => {
    const topology = haLessonTopology(true), before = structuredClone(topology)
    setNvaBackendFailure(topology, owner, 'primary', true)
    const failed = structuredClone(topology)
    const state = topology.inventory!.loadBalancers![0].probes[0].health[0]
    state.simulatedNvaFailure!.applianceId = 'standby'
    expect(() => validateInventory(topology)).toThrow(/original NVA backend/)
    state.simulatedNvaFailure!.applianceId = 'primary'
    Object.assign(state.simulatedNvaFailure!, { previousStatus: 'invented' })
    expect(() => validateInventory(topology)).toThrow(/prior declared health/)
    failed.vnets[0].appliances = failed.vnets[0].appliances.filter(device => device.id !== 'primary')
    pruneDeletedInventory(failed, before)
    validateInventory(failed)
    expect(failed.inventory!.loadBalancers![0].probes[0].health).toEqual(before.inventory!.loadBalancers![0].probes[0].health)
  })
})
