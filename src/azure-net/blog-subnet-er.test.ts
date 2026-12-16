import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { parseAzNetJson } from './admission'
import { traceAzNetFlow } from './engine'
import { executePlatform } from '../platform/service'
import { engineVersion, type RouteRequirement } from '../platform/contract'
import type { AzNetTopology } from './model'

const directory = new URL('../../verification/blog-qualification/', import.meta.url)
const filename = new URL('subnet-er.native.json', directory)
const fixture = () => parseAzNetJson(readFileSync(filename, 'utf8'))
const observations: unknown[] = []
const route = (id: string, table: string, prefix: string, expectation: 'present' | 'absent'): RouteRequirement =>
  ({ id, kind: 'route', table, prefix, expectation })

function run(id: string, topology: AzNetTopology, requirements: RouteRequirement[]) {
  const document = { mode: 'full' as const, topology }
  const validated = executePlatform({ contractVersion: 1, operation: 'validate', document })
  expect(validated.errors).toEqual([])
  const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document, requirements })
  expect(result.errors).toEqual([])
  expect(result.assessments).toHaveLength(requirements.length)
  observations.push({ id, revision: result.revision, status: result.status, requirements,
    assessments: result.assessments, limitations: result.limitations,
    routingLimitations: result.routingLimitations,
    controlPlaneComplete: result.simulation?.controlPlaneComplete,
    siteRib: result.simulation?.siteRibs.megaport })
  return result
}

function spokeRequirements() {
  return ['subnetA', 'subnetB'].flatMap(table => [
    route(`${table}-local`, table, '10.1.2.0/24', 'present'),
    route(`${table}-onprem-one`, table, '1.1.1.1/32', 'present'),
    route(`${table}-onprem-two`, table, '2.2.2.0/24', 'present'),
    route(`${table}-hub`, table, '10.1.0.0/24', 'present'),
    route(`${table}-internet`, table, '0.0.0.0/0', 'present'),
    route(`${table}-unadvertised-control`, table, '3.3.3.0/24', 'absent'),
  ])
}

it('reproduces both printed whole-VNet NIC route sets and hub/spoke advertisements at the ER boundary', () => {
  const topology = fixture()
  topology.vnetPeerings[0].scope = { type: 'whole-vnet' }
  const result = run('whole-vnet', topology, spokeRequirements())
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  expect(result.simulation!.controlPlaneComplete).toBe(true)
  for (const table of ['subnetA', 'subnetB']) {
    const active = result.simulation!.subnetTables[table].routes.filter(item => item.active)
    expect(active.find(item => item.prefix === '10.1.0.0/24')).toMatchObject({
      nextHopType: 'VNetPeering', nextHopResourceId: 'hub',
    })
    for (const prefix of ['1.1.1.1/32', '2.2.2.0/24']) {
      expect(active.find(item => item.prefix === prefix)).toMatchObject({
        source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'ergw',
      })
    }
  }
  const exported = result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')
  expect(exported.map(item => item.prefix).sort()).toEqual(['10.1.0.0/24', '10.1.2.0/24'])
})

it('matches selected-subnet NIC route visibility and exports only the participating spoke prefix', () => {
  const topology = fixture()
  expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
  const requirements = spokeRequirements().filter(item => !item.id.endsWith('-hub'))
  for (const table of ['subnetA', 'subnetB']) {
    requirements.push(route(`${table}-selected-hub`, table, '10.1.0.0/27', 'present'),
      route(`${table}-whole-hub-withdrawn`, table, '10.1.0.0/24', 'absent'))
  }
  const result = run('selected-subnet', topology, requirements)
  expect(result.simulation!.controlPlaneComplete).toBe(true)
  expect(result.limitations).toEqual([])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  const exported = result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')
  expect(exported.map(item => item.prefix).sort()).toEqual(['10.1.0.0/24', '10.1.2.0/28'])
  for (const table of ['subnetA', 'subnetB']) {
    expect(result.simulation!.subnetTables[table].routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '1.1.1.1/32', active: true, nextHopResourceId: 'ergw' }),
      expect.objectContaining({ prefix: '10.1.0.0/27', active: true, nextHopType: 'VNetPeering' }),
    ]))
  }
})

it('suppresses gateway propagation only on the subnet with the explicit mitigation', () => {
  const topology = fixture()
  topology.udrTables.push({
    id: 'no-bgp', name: 'Disable gateway route propagation', region: 'northeurope',
    disableBgpRoutePropagation: true, routes: [],
  })
  topology.vnets[1].subnets[1].routeTableId = 'no-bgp'
  const result = run('nonpeered-no-bgp', topology, [
    route('nonpeered-first-withdrawn', 'subnetB', '1.1.1.1/32', 'absent'),
    route('nonpeered-second-withdrawn', 'subnetB', '2.2.2.0/24', 'absent'),
    route('peered-still-learns', 'subnetA', '1.1.1.1/32', 'present'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  expect(result.simulation!.subnetTables.subnetB.suppressedBgpRoutes).toEqual(expect.arrayContaining([
    expect.objectContaining({ prefix: '1.1.1.1/32', active: false }),
    expect.objectContaining({ prefix: '2.2.2.0/24', active: false }),
  ]))
  expect(result.simulation!.subnetTables.subnetA.suppressedBgpRoutes).toEqual([])
})

it('separates visible BGP routes from selected-source forwarding and independently checked ER ingress', () => {
  const topology = fixture()
  const result = run('selected-forwarding', topology, [
    route('selected-source-sees-site', 'subnetA', '1.1.1.1/32', 'present'),
    route('unselected-source-also-sees-site', 'subnetB', '1.1.1.1/32', 'present'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  const simulation = result.simulation!
  const forward = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetA' }, '1.1.1.1')
  const reverse = traceAzNetFlow(topology, simulation, { kind: 'site', siteId: 'megaport' }, '10.1.2.4')
  const nonparticipatingForward = traceAzNetFlow(topology, simulation, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetB' }, '1.1.1.1')
  const nonparticipatingReverse = traceAzNetFlow(topology, simulation, { kind: 'site', siteId: 'megaport' }, '10.1.2.20')
  expect(forward.status, forward.summaryReason).toBe('delivered')
  expect(reverse.status, reverse.summaryReason).toBe('delivered')
  expect(forward.traversedEdgeIds).toEqual(expect.arrayContaining(['hub-spoke2', 'er-gateway', 'er-origin']))
  expect(reverse.traversedEdgeIds).toEqual(expect.arrayContaining(['hub-spoke2', 'er-gateway', 'er-origin']))
  expect(nonparticipatingForward.status).toBe('dropped-peering-access')
  expect(nonparticipatingReverse.status).toBe('dropped-no-route')
  observations.push({ id: 'forwarding-witnesses', forward, reverse, nonparticipatingForward, nonparticipatingReverse,
    oracle: 'Model-only forwarding controls; the blog records route tables, not these packet tests.' })
})

it('refreshes selected exports and forwarding after membership changes without changing the source topology', () => {
  const topology = fixture()
  topology.vnetPeerings[0].scope = { type: 'subnets', subnetAIds: ['gateway'], subnetBIds: ['subnetB'] }
  const result = run('membership-changed', topology, [
    route('gateway-new-member', 'gateway', '10.1.2.16/28', 'present'),
    route('gateway-old-member-withdrawn', 'gateway', '10.1.2.0/28', 'absent'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  const exported = result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')
  expect(exported.map(item => item.prefix).sort()).toEqual(['10.1.0.0/24', '10.1.2.16/28'])
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetB' }, '1.1.1.1').status).toBe('delivered')
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetA' }, '1.1.1.1').status).toBe('dropped-peering-access')
  expect(fixture().vnetPeerings[0].scope).toEqual({ type: 'subnets', subnetAIds: ['gateway'], subnetBIds: ['subnetA'] })
})

it('does not turn a gateway summary into a route to an unselected destination', () => {
  const topology = fixture()
  topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
  const result = run('summary-forwarding-control', topology, [
    route('summary-does-not-widen-gateway-table', 'gateway', '10.1.2.0/28', 'present'),
    route('summary-does-not-invent-unselected-route', 'gateway', '10.1.2.16/28', 'absent'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  const exported = result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')
  expect(exported.map(item => item.prefix)).toEqual(['10.0.0.0/8'])
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'site', siteId: 'megaport' }, '10.1.2.4').status).toBe('delivered')
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'site', siteId: 'megaport' }, '10.1.2.20').status).not.toBe('delivered')
})

it.each(['allowGatewayTransit', 'useRemoteGateways'] as const)('withdraws remote learning and spoke exports when %s is disabled', flag => {
  const topology = fixture()
  const peering = topology.vnetPeerings[0]
  if (flag === 'allowGatewayTransit') peering.aToB.allowGatewayTransit = false
  else peering.bToA.useRemoteGateways = false
  topology.vnets[0].summarizedGatewayPrefixes = ['10.0.0.0/8']
  const result = run(`disabled-${flag}`, topology, [
    route('selected-no-remote-gateway', 'subnetA', '1.1.1.1/32', 'absent'),
    route('unselected-no-remote-gateway', 'subnetB', '1.1.1.1/32', 'absent'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'site', siteId: 'megaport' }, '10.1.2.4').status).toBe('dropped-peering-access')
  delete topology.vnets[0].summarizedGatewayPrefixes
  const unsummarized = executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology } })
  expect(unsummarized.errors).toEqual([])
  expect(unsummarized.simulation!.siteRibs.megaport.some(item => item.prefix === '10.1.2.0/28')).toBe(false)
})

it('withdraws gateway routes and exports when the ER gateway is disabled', () => {
  const topology = fixture()
  topology.vnets[0].gateways[0].enabled = false
  const result = run('gateway-disabled', topology, [
    route('no-selected-bgp', 'subnetA', '1.1.1.1/32', 'absent'),
    route('no-unselected-bgp', 'subnetB', '2.2.2.0/24', 'absent'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  expect(result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')).toEqual([])
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'site', siteId: 'megaport' }, '10.1.2.4').status).toBe('dropped-no-route')
})

it('keeps gateway roles and selected prefixes correct when peering endpoint order is reversed', () => {
  const topology = fixture()
  const peering = topology.vnetPeerings[0]
  Object.assign(peering, { vnetAId: peering.vnetBId, vnetBId: peering.vnetAId,
    aToB: peering.bToA, bToA: peering.aToB,
    scope: { type: 'subnets', subnetAIds: ['subnetA'], subnetBIds: ['gateway'] } })
  const result = run('reversed-peering', topology, [
    route('reversed-selected-bgp', 'subnetA', '1.1.1.1/32', 'present'),
    route('reversed-unselected-bgp', 'subnetB', '2.2.2.0/24', 'present'),
  ])
  expect(result.assessments.every(item => item.outcome === 'satisfied')).toBe(true)
  const exported = result.simulation!.siteRibs.megaport.filter(item => item.preferred && item.nextHopKind !== 'local')
  expect(exported.map(item => item.prefix).sort()).toEqual(['10.1.0.0/24', '10.1.2.0/28'])
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetA' }, '1.1.1.1').status).toBe('delivered')
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'site', siteId: 'megaport' }, '10.1.2.4').status).toBe('delivered')
})

it.each(['vpn', 'gateway-not-selected'] as const)('retains the unsupported-composition guard for %s', kind => {
  const topology = fixture()
  if (kind === 'vpn') topology.vnets[0].gateways[0].kind = 'Vpn'
  else {
    topology.vnets[0].subnets.push({ id: 'hub-work', name: 'Work', prefix: '10.1.0.32/27' })
    topology.vnetPeerings[0].scope = { type: 'subnets', subnetAIds: ['hub-work'], subnetBIds: ['subnetA'] }
  }
  const result = run(`unsupported-${kind}`, topology, [
    route('do-not-certify-absence', 'subnetB', '3.3.3.0/24', 'absent'),
  ])
  expect(result.simulation!.controlPlaneComplete).toBe(false)
  expect(result.assessments[0].outcome).toBe('not assessed')
  expect(traceAzNetFlow(topology, result.simulation!, { kind: 'subnet', vnetId: 'spoke2', subnetId: 'subnetA' }, '1.1.1.1').status).toBe('not-assessed')
})

it('rejects a second remote gateway peering rather than assigning separate hubs by subnet', () => {
  const topology = fixture()
  topology.vnets.push({
    id: 'hub2', name: 'Second hub (negative control)', role: 'hub', region: 'northeurope',
    prefixes: ['10.2.0.0/24'],
    subnets: [{ id: 'gateway2', name: 'GatewaySubnet', prefix: '10.2.0.0/27' }],
    gateways: [{ id: 'ergw2', name: 'Second ER gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true }],
    appliances: [],
  })
  topology.vnetPeerings.push({
    ...structuredClone(topology.vnetPeerings[0]), id: 'hub2-spoke2', name: 'hub2-spoke2', vnetAId: 'hub2',
    scope: { type: 'subnets', subnetAIds: ['gateway2'], subnetBIds: ['subnetB'] },
  })
  const result = executePlatform({ contractVersion: 1, operation: 'validate', document: { mode: 'full', topology } })
  expect(result.status).toBe('invalid')
  expect(result.errors.map(item => item.message).join(' ')).toContain('Only one peering per VNet may use remote gateways')
  observations.push({ id: 'second-remote-gateway', status: result.status, errors: result.errors })
})

afterAll(() => {
  if (!process.env.BLOG_SUBNET_ER_REPORT) return
  writeFileSync(process.env.BLOG_SUBNET_ER_REPORT, `${JSON.stringify({
    source: 'https://blog.cloudtrooper.net/2025/12/05/subnet-peering-and-expressroute/',
    sourceRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    engineVersion, contractVersion: 1, nativeVersion: 2,
    fixtureSha256: createHash('sha256').update(readFileSync(filename, 'utf8').replace(/\r\n/g, '\n')).digest('hex'),
    observations,
  }, null, 2)}\n`)
})
