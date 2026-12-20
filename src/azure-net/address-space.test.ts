import { describe, expect, it } from 'vitest'
import { addressSpaceParity } from '../../tests/fixtures/address-space-parity'
import { simulate } from '../routing'
import { traceNodePath } from '../paths'
import { azContextEndpointKey, azEndpointContext } from '../flow-explorer'
import { createFlowExportScene } from '../flow-export'
import { executePlatform } from '../platform/service'
import type { PlatformRequest } from '../platform/contract'
import { parseAzNetTopology } from './admission'
import { getAzNetEndpoints } from './endpoints'
import { locateDestinationIp, simulateAzNet, traceAzNetFlow, traceAzNetPair } from './engine'
import { analyzeAzNetConnectivity } from './diagnostics'
import { applyAzRoutingIntentEdit } from './routing-intent'
import { applyRoutingIntentEdit } from '../native-routing-intent'
import { analyzeAzResilience } from '../failure-analysis'
import { validateAzNetTopology } from './model'
import { parseAzNetJson } from './admission'
import { vnetAddressError } from './addressing'
import { groupAzNetSpokes } from '../spoke-groups'
import { generateAzNetBicep } from './bicep-export'
import { bicepDefaults, generateBicep } from '../bicep-export'
import { wanFileProjection } from './wan-files'

describe('subnet-free VNet address-space parity', () => {
  it('retains explicit unknown inventory without certifying addresses, routes, flows or deployment', () => {
    const { native } = addressSpaceParity()
    const placeholder = native.vnets[1]
    placeholder.prefixes = []
    placeholder.addressSpaceStatus = 'unknown'
    const input = { ...native, syntheticProvenance: { source: 'Reviewed synthetic inventory' } }
    const before = structuredClone(input)
    const admitted = parseAzNetJson(JSON.stringify(input))
    expect(admitted).toEqual(before)
    expect(parseAzNetTopology(admitted)).toEqual(before)
    expect(vnetAddressError(placeholder)).toBe('Enter valid IPv4 network CIDRs.')
    expect(validateAzNetTopology(admitted)).toContain(`VNet "${placeholder.name}" must have at least one CIDR prefix.`)
    expect(validateAzNetTopology(admitted, { allowUnknownAddressInventory: true })).toEqual([])
    expect(groupAzNetSpokes(admitted).flatMap(group => group.members.map(vnet => vnet.id))).not.toContain(placeholder.id)
    const simulation = simulateAzNet(admitted)
    expect(simulation.controlPlaneComplete).toBe(false)
    expect(simulation.routingLimitations).toContainEqual(expect.objectContaining({
      code: 'VNET_ADDRESS_SPACE_UNKNOWN', completeness: 'not-assessed',
    }))
    expect(simulation.vwanHubTableCoverage.regional.defaultRouteTable.complete).toBe(false)
    expect(traceAzNetFlow(admitted, simulation, { kind: 'vnet', vnetId: 'local' }, '10.3.0.4').status).toBe('not-assessed')
    expect(getAzNetEndpoints(admitted).some(endpoint => endpoint.ref.kind === 'vnet' && endpoint.ref.vnetId === placeholder.id)).toBe(false)
    expect(analyzeAzNetConnectivity(admitted, simulation, { scope: 'all' })).toMatchObject({
      complete: false, limitsReached: ['VNet address space is unknown; routing coverage is incomplete.'],
    })
    const request: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: admitted },
      requirements: [
        { id: 'route', kind: 'route', table: 'regional', hubTableId: 'defaultRouteTable', prefix: '192.0.2.0/24', expectation: 'absent' },
        { id: 'allow', kind: 'flow', source: { kind: 'vnet', vnetId: 'local' }, target: { kind: 'vnet', vnetId: 'remote-work' },
          sourceAddress: '10.1.0.4', destinationAddress: '10.3.0.4', expectation: 'allow' },
        { id: 'isolate', kind: 'flow', source: { kind: 'vnet', vnetId: 'local' }, target: { kind: 'vnet', vnetId: 'regional-work' },
          sourceAddress: '10.1.0.4', destinationAddress: '192.0.2.4', expectation: 'deny' },
      ] }
    const result = executePlatform(request)
    expect(result.errors).toEqual([])
    expect(result.status).toBe('not assessed')
    expect(result.assessments.map(assessment => assessment.outcome)).toEqual(['not assessed', 'not assessed', 'not assessed'])
    expect(result.document?.topology).toEqual(before)
    expect(executePlatform({ ...request, operation: 'validate' }).errors).toContainEqual(expect.objectContaining({
      message: `VNet "${placeholder.name}" must have at least one CIDR prefix.`,
    }))
    const settings = bicepDefaults(wanFileProjection(admitted))
    expect(() => generateAzNetBicep(admitted)).toThrow(/address spaces are unknown/)
    expect(() => generateAzNetBicep(admitted, { vwan: settings })).toThrow(/address spaces are unknown/)
    expect(() => generateBicep(admitted, settings)).toThrow(/address spaces are unknown/)
    expect(input).toEqual(before)
  })

  it('keeps unknown inventory admission narrow and resumes modeled coverage after addresses are supplied', () => {
    const { native } = addressSpaceParity()
    native.vnets[1].prefixes = []
    expect(validateAzNetTopology(native, { allowUnknownAddressInventory: true })).toContain(
      `VNet "${native.vnets[1].name}" must have at least one CIDR prefix.`)
    expect(executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: native } }).status).toBe('invalid')
    expect(() => parseAzNetTopology({ ...native, vnets: [{ ...native.vnets[1], addressSpaceStatus: 'unreviewed' }] })).toThrow(/expected unknown/)
    native.vnets[1].addressSpaceStatus = 'unknown'
    native.vnets[1].prefixes = ['not-a-cidr']
    expect(validateAzNetTopology(native, { allowUnknownAddressInventory: true })).toContain(
      `VNet "${native.vnets[1].name}" has invalid CIDR "not-a-cidr".`)
    expect(simulateAzNet(native).controlPlaneComplete).toBe(false)
    expect(() => generateAzNetBicep(native)).toThrow(/address spaces are unknown/)
    const grouped = structuredClone(native)
    delete grouped.p2sGateways
    delete grouped.p2sClients
    delete grouped.interWanVpns
    grouped.vnets = [structuredClone(native.vnets[1]), { ...structuredClone(native.vnets[1]), id: 'other-unknown', name: 'Other unknown' }]
    grouped.vnets.forEach(vnet => { vnet.prefixes = ['10.2.0.0/24'] })
    expect(groupAzNetSpokes(grouped)).toEqual([])
    grouped.vnets.forEach(vnet => { delete vnet.addressSpaceStatus })
    expect(groupAzNetSpokes(grouped)).toHaveLength(1)
    native.vnets[1].prefixes = ['10.2.0.0/24']
    delete native.vnets[1].addressSpaceStatus
    expect(validateAzNetTopology(native)).toEqual([])
    const simulation = simulateAzNet(native)
    expect(simulation.controlPlaneComplete).toBe(true)
    expect(traceAzNetFlow(native, simulation, { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).toBe('delivered')
  })

  it('qualifies legacy local, intra-WAN, inter-WAN and P2S flows with original identities and independent replies', () => {
    const { native, legacy } = addressSpaceParity()
    const before = structuredClone(native)
    const simulation = simulateAzNet(parseAzNetTopology(native)), old = simulate(legacy)
    for (const [from, sourceIp, to, destinationIp] of [
      ['local', '10.1.0.4', 'local', '10.11.0.4'],
      ['local', '10.1.0.4', 'regional-work', '10.2.0.4'],
      ['local', '10.11.0.4', 'remote-work', '10.3.0.4'],
    ]) {
      const pair = traceAzNetPair(native, simulation, { kind: 'vnet', vnetId: from }, sourceIp,
        { kind: 'vnet', vnetId: to }, destinationIp)
      const prior = traceNodePath(legacy, old, { kind: 'spoke', id: from }, destinationIp)[0]
      const reply = traceNodePath(legacy, old, { kind: 'spoke', id: to }, sourceIp)[0]
      expect(pair.forward.status).toBe(prior.status)
      expect(pair.reverse.status).toBe(reply.status)
      expect(pair.forward.status, pair.forward.summaryReason).toBe('delivered')
      expect(pair.reverse.status, pair.reverse.summaryReason).toBe('delivered')
      expect(pair.forward.hops.filter(hop => hop.nodeKind === 'vwan-hub').map(hop => hop.nodeId)).toEqual(prior.hubs)
      expect(pair.reverse.hops.filter(hop => hop.nodeKind === 'vwan-hub').map(hop => hop.nodeId)).toEqual(reply.hubs)
      expect(pair.forward.hops.at(-1)).toMatchObject({ nodeKind: 'vnet', nodeId: to })
      expect([...pair.forward.hops, ...pair.reverse.hops].every(hop => hop.subnetId === undefined)).toBe(true)
    }
    const p2s = traceAzNetPair(native, simulation, { kind: 'p2sClient', clientId: 'client' }, '172.30.240.4',
      { kind: 'vnet', vnetId: 'remote-work' }, '10.3.0.4')
    expect(p2s.forward.status).toBe('delivered')
    expect(p2s.reverse.status).toBe('delivered')
    expect(simulation.subnetTables).toEqual({})
    expect(native).toEqual(before)
  })

  it('preserves table isolation, disabled attachments, unknown coverage and directional exports rather than certifying parity', () => {
    const { native, legacy } = addressSpaceParity()
    native.interWanVpns![0].bToA = []
    legacy.interWanVpns![0].bToA = []
    const pair = traceAzNetPair(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.1.0.4',
      { kind: 'vnet', vnetId: 'remote-work' }, '10.3.0.4')
    expect(pair.forward.status).not.toBe('delivered')
    expect(traceNodePath(legacy, simulate(legacy), { kind: 'spoke', id: 'local' }, '10.3.0.4')[0].status).not.toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    native.vnets[0].vwanHubAttachment!.enabled = false
    expect(traceAzNetFlow(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).not.toBe('delivered')
    const unknown = addressSpaceParity().native
    unknown.vwanHubs[0].routeTablesStatus = 'unknown'
    expect(traceAzNetFlow(unknown, simulateAzNet(unknown), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).toBe('not-assessed')
    const isolated = addressSpaceParity().native
    isolated.vwanHubs[0].routeTables = [{ id: 'isolated', name: 'Isolated', labels: ['isolated'] }]
    isolated.vnets[0].vwanHubAttachment!.hubRouting = {
      status: 'configured', associatedTableId: 'isolated', propagatedTableIds: ['isolated'], labels: ['isolated'],
    }
    expect(traceAzNetFlow(isolated, simulateAzNet(isolated), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).not.toBe('delivered')
    const secured = addressSpaceParity()
    const previous = structuredClone(secured)
    secured.native.vwanHubs[0].routingIntent.private = true
    secured.legacy.hubs[0].routingIntent.private = true
    applyAzRoutingIntentEdit(previous.native, secured.native)
    applyRoutingIntentEdit(previous.legacy, secured.legacy)
    const inspected = traceAzNetFlow(secured.native, simulateAzNet(secured.native), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4')
    expect(inspected.status).toBe('delivered')
    expect(inspected.traversedApplianceIds).toContain('vhub-fw:access')
    expect(traceNodePath(secured.legacy, simulate(secured.legacy), { kind: 'spoke', id: 'local' }, '10.2.0.4')[0].firewalls).toContain('access')
  })

  it('qualifies static branch advertisements and both site directions without creating a subnet', () => {
    const { native, legacy } = addressSpaceParity()
    const site = { id: 'branch', name: 'Static branch', asn: 65010, prefixes: ['172.20.0.0/24'] }
    native.sites.push(structuredClone(site)); legacy.sites.push(site)
    native.vpnConnections.push({ id: 'branch-vpn', name: 'Static VPN', siteId: 'branch', targetKind: 'vwan-hub',
      targetId: 'regional', enabled: true, bgpEnabled: false, staticPrefixes: ['172.20.0.0/24'] })
    legacy.connections.push({ id: 'branch-vpn', hubId: 'regional', siteId: 'branch', transport: 'VPN',
      name: 'Static VPN', enabled: true, learnSiteRoutes: true, inbound: [], outbound: [] })
    legacy.sites[0].vpnStaticRoutes = [{ id: 'branch-static', prefix: '172.20.0.0/24', connectionId: 'branch-vpn' }]
    const pair = traceAzNetPair(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.11.0.4',
      { kind: 'site', siteId: 'branch' }, '172.20.0.4')
    expect(pair.forward.status, pair.forward.summaryReason).toBe('delivered')
    expect(pair.reverse.status, pair.reverse.summaryReason).toBe('delivered')
    expect(traceNodePath(legacy, simulate(legacy), { kind: 'spoke', id: 'local' }, '172.20.0.4')[0].status).toBe('delivered')
    expect(traceNodePath(legacy, simulate(legacy), { kind: 'site', id: 'branch' }, '10.11.0.4')[0].status).toBe('delivered')
    expect(native.vnets.every(vnet => !vnet.subnets.length)).toBe(true)
  })

  it('enumerates all known spaces without synthetic inventory and never replaces known subnet endpoints', () => {
    const { native } = addressSpaceParity()
    const options = getAzNetEndpoints(native).filter(option => option.ref.kind === 'vnet')
    expect(options.map(option => [option.key, option.prefix])).toEqual([
      ['vnet:local:10.1.0.0/24', '10.1.0.0/24'], ['vnet:local:10.11.0.0/24', '10.11.0.0/24'],
      ['vnet:regional-work:10.2.0.0/24', '10.2.0.0/24'], ['vnet:remote-work:10.3.0.0/24', '10.3.0.0/24'],
    ])
    const context = azEndpointContext(native, options[1])
    expect(context).toEqual({
      owner: { kind: 'vnet', id: 'local' }, routeKey: options[1].key, prefix: options[1].prefix,
      address: '10.11.0.4', addressIsRepresentative: true,
    })
    expect(azContextEndpointKey(native, options, context)).toBe(options[1].key)
    expect(locateDestinationIp(native, '10.11.0.4').endpoint).toEqual({ kind: 'vnet', vnetId: 'local' })
    const report = analyzeAzNetConnectivity(native, simulateAzNet(native), { scope: 'all' })
    expect(report).toMatchObject({ complete: true, checked: 6, findings: [] })
    native.vnets[0].subnets.push({ id: 'actual-subnet', name: 'Actual subnet', prefix: '10.1.0.0/24' })
    expect(getAzNetEndpoints(native).filter(option => option.ref.kind === 'vnet' && option.ref.vnetId === 'local')).toEqual([])
    expect(traceAzNetFlow(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).toBe('not-assessed')
  })

  it('traces ordinary peering to known subnets and subnet-free peers, enforcing access and original ownership', () => {
    const { native } = addressSpaceParity()
    native.vnets.forEach(vnet => { delete vnet.vwanHubAttachment })
    native.vnets[1].subnets.push({ id: 'known', name: 'Known', prefix: '10.2.0.0/24' })
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    native.vnetPeerings.push({ id: 'peer', name: 'Direct peering', vnetAId: 'local', vnetBId: 'regional-work',
      enabled: true, aToB: { ...flags }, bToA: { ...flags } })
    const pair = traceAzNetPair(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.1.0.4',
      { kind: 'subnet', vnetId: 'regional-work', subnetId: 'known' }, '10.2.0.4')
    expect(pair.forward.status).toBe('delivered')
    expect(pair.reverse.status).toBe('delivered')
    expect(traceAzNetFlow(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4',
      { destinationEndpoint: { kind: 'vnet', vnetId: 'regional-work' } }).status).toBe('not-assessed')
    native.vnetPeerings[0].bToA.allowVirtualNetworkAccess = false
    expect(traceAzNetFlow(native, simulateAzNet(native), { kind: 'vnet', vnetId: 'local' }, '10.2.0.4').status).toBe('dropped-peering-access')
    const original = addressSpaceParity().native, simulation = simulateAzNet(original)
    expect(traceAzNetPair(original, simulation, { kind: 'vnet', vnetId: 'local' }, '192.0.2.1',
      { kind: 'vnet', vnetId: 'remote-work' }, '10.3.0.4').forward.status).toBe('not-assessed')
    expect(traceAzNetPair(original, simulation, { kind: 'vnet', vnetId: 'local' }, '10.1.0.4',
      { kind: 'vnet', vnetId: 'absent' }, '10.3.0.4').forward.status).toBe('not-assessed')
    expect(traceAzNetFlow(original, simulation, { kind: 'vnet', vnetId: 'local' }, '8.8.8.8').status).toBe('not-assessed')
  })

  it('preserves public witnesses and canonical scenes while refusing mismatched and ambiguous owners', () => {
    const { native } = addressSpaceParity()
    const input: PlatformRequest = { contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: native },
      requirements: [{ id: 'address-space', kind: 'flow', source: { kind: 'vnet', vnetId: 'local' },
        target: { kind: 'vnet', vnetId: 'remote-work' }, sourceAddress: '10.11.0.4', destinationAddress: '10.3.0.4', expectation: 'allow' }] }
    const result = executePlatform(input)
    expect(result.errors).toEqual([])
    expect(result.assessments[0].outcome).toBe('satisfied')
    const scene = createFlowExportScene(result, 'address-space')
    for (const lane of scene.lanes) expect(lane.nodes.map(node => node.id)).toEqual(expect.arrayContaining(['vnet:local', 'vnet:remote-work']))
    native.vnets[1].prefixes = ['10.3.0.0/24']
    expect(executePlatform(input).assessments[0].outcome).toBe('not assessed')
  })

  it('keeps original address-space owners when excluding endpoints in a failed region', () => {
    const { native } = addressSpaceParity()
    native.vnets[0].region = 'eastus'
    const report = analyzeAzResilience(native, { maxMillis: 20000 })
    expect(report.baselineWorking).toBe(6)
    expect(report.baselineUnknown).toBe(0)
    expect(report.endpointExclusions).toContainEqual(expect.objectContaining({
      fault: expect.objectContaining({ kind: 'region', id: 'eastus' }),
      failedEndpointIds: ['local'], survivingEndpointIds: ['remote-work'],
    }))
  })
})
