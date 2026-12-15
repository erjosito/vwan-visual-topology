import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { parseAzNetJson } from './admission'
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

it('does not award the selected-subnet gateway-transit experiment a pass from partial route evidence', () => {
  const topology = fixture()
  expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
  const requirements = spokeRequirements().filter(item => !item.id.endsWith('-hub'))
  for (const table of ['subnetA', 'subnetB']) {
    requirements.push(route(`${table}-selected-hub`, table, '10.1.0.0/27', 'present'),
      route(`${table}-whole-hub-withdrawn`, table, '10.1.0.0/24', 'absent'))
  }
  const result = run('selected-subnet', topology, requirements)
  expect(result.simulation!.controlPlaneComplete).toBe(false)
  expect(result.limitations.join(' ')).toContain('gateway/ARS/VWAN/appliance transit')
  expect(result.assessments.every(item => item.outcome === 'not assessed')).toBe(true)
})

it('keeps the proposed disable-BGP-propagation mitigation unassessed in the unsupported composition', () => {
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
  expect(result.assessments.every(item => item.outcome === 'not assessed')).toBe(true)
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
