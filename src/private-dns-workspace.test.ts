import { describe, expect, it } from 'vitest'
import { applicationFixture } from '../tests/fixtures/application'
import { validateApplicationInventory } from './application-inventory'
import { inventoryOwners, pruneDeletedInventory } from './inventory'
import type { InventoryTopology } from './inventory'
import { executePlatform } from './platform/service'
import { assessPrivateDnsTarget, blobPrivateZone, emptyPrivateDnsWorkspace, materializePrivateDns, privateDnsTargets,
  pruneDeletedPrivateDns, resolvePrivateDnsTarget, validatePrivateDnsWorkspace } from './private-dns-workspace'
import type { PrivateDnsWorkspace } from './private-dns-workspace'
import { deleteTopologyObject } from './topology-mutations'

function fixture(mode: 'full' | 'hub-spoke' | 'vwan' = 'full') {
  const topology = applicationFixture(mode), workspace = emptyPrivateDnsWorkspace()
  topology.application = { version: 1, services: [], dnsProfiles: [], privateDns: workspace }
  const { kind, id } = inventoryOwners(topology)[0], owner = { kind, id }
  workspace.configuration.zones = [{ id: 'zone', name: 'example.internal', recordSetCoverage: 'complete', recordSets: [] }]
  workspace.configuration.links = [{ id: 'link', zoneId: 'zone', owner, state: 'completed', resolutionPolicy: 'Default' }]
  workspace.clients = [{ owner, dnsServers: 'azure-provided' }]
  workspace.registrationLinkIds = ['link']
  workspace.resources = [{ id: 'vm-dns', kind: 'vm', workloadId: 'original-vm', hostLabel: 'web', powerState: 'running' }]
  return { topology, workspace, owner, mode }
}
const vmKey = JSON.stringify(['resource', 'vm-dns'])
function addBlob(topology: InventoryTopology, workspace: PrivateDnsWorkspace) {
  if (topology.version !== 2) throw new Error('native v2 required')
  topology.vnets[0].subnets[0].privateEndpoints = [{ id: 'blob-pe', name: 'Original blob endpoint', ipAddress: '10.1.1.8', serviceName: 'Not an account name' }]
  workspace.configuration.zones.push({ id: 'blob-zone', name: blobPrivateZone, recordSetCoverage: 'complete', recordSets: [] })
  workspace.configuration.links.push({ ...workspace.configuration.links[0], id: 'blob-link', zoneId: 'blob-zone' })
  workspace.resources.push({ id: 'blob-dns', kind: 'blob', privateEndpointId: 'blob-pe', accountName: 'mystorage123', zoneId: 'blob-zone', state: 'completed' })
}

describe('persisted resource-first DNS', () => {
  it.each([
    ['azure-provided', 'complete', 'completed', 'passed'],
    ['azure-provided', 'complete', 'missing', 'failed'],
    ['azure-provided', 'complete', 'unknown', 'not-assessed'],
    ['azure-provided', 'partial', 'missing', 'not-assessed'],
    ['unknown', 'complete', 'missing', 'not-assessed'],
    ['custom', 'complete', 'missing', 'not-assessed'],
  ] as const)('assesses private authority with %s DNS, %s inventory and %s link as %s without inventing public answers', (dnsServers, coverage, linkState, verdict) => {
    const { topology, workspace, owner } = fixture()
    workspace.resources = []
    workspace.registrationLinkIds = []
    workspace.clients = [{ owner, dnsServers }]
    workspace.configuration.coverage = coverage
    workspace.configuration.zones[0].recordSets = [{ id: 'record', name: 'app', type: 'A', ttl: 300, addresses: ['10.1.1.9'] }]
    if (linkState === 'missing') workspace.configuration.links = []
    else workspace.configuration.links[0].state = linkState
    const before = structuredClone(workspace)
    const assessment = assessPrivateDnsTarget(topology, workspace, JSON.stringify(['record', 'zone', 'record']), owner)
    expect(assessment.verdict).toBe(verdict)
    if (linkState === 'missing') expect(assessment.result).toMatchObject({ status: 'not-assessed', rcode: null, answers: [] })
    expect(assessment.publicResolution).toBeNull()
    expect(workspace).toEqual(before)
  })

  it('keeps a CNAME handoff outside modeled private DNS unassessed rather than claiming the full resolution failed', () => {
    const { topology, workspace, owner } = fixture()
    workspace.configuration.zones[0].recordSets = [{ id: 'alias', name: 'alias', type: 'CNAME', ttl: 300, target: 'public.example.com' }]
    expect(assessPrivateDnsTarget(topology, workspace, JSON.stringify(['record', 'zone', 'alias']), owner))
      .toMatchObject({ verdict: 'not-assessed', result: { status: 'not-assessed', rcode: null } })
  })

  it.each(['unlinked', 'custom', 'unknown-dns', 'partial', 'unknown-link', 'unknown-endpoint', 'overlap',
    'negative', 'fallback', 'unknown-fallback', 'public-override'] as const)('limits symbolic public Blob resolution to explicit complete unlinked Azure DNS: %s', (scenario) => {
    const { topology, workspace, owner } = fixture()
    addBlob(topology, workspace)
    if (['unlinked', 'custom', 'unknown-dns', 'partial'].includes(scenario)) {
      workspace.configuration.links = workspace.configuration.links.filter((link) => link.id !== 'blob-link')
    }
    if (scenario === 'custom') workspace.clients[0].dnsServers = 'custom'
    if (scenario === 'unknown-dns') workspace.clients = []
    if (scenario === 'partial') workspace.configuration.coverage = 'partial'
    if (scenario === 'unknown-link') workspace.configuration.links[1].state = 'unknown'
    const resource = workspace.resources.find((entry) => entry.kind === 'blob')!
    if (resource.kind !== 'blob') throw new Error('Blob required')
    if (scenario === 'unknown-endpoint') resource.state = 'unknown'
    if (scenario === 'overlap') {
      workspace.configuration.zones.push({ id: 'overlapping-zone', name: blobPrivateZone, recordSetCoverage: 'complete', recordSets: [] })
      workspace.configuration.links.push({ ...workspace.configuration.links[1], id: 'overlapping-link', zoneId: 'overlapping-zone' })
    }
    if (['negative', 'fallback', 'unknown-fallback'].includes(scenario)) delete resource.zoneId
    if (scenario === 'fallback') workspace.configuration.links[1].resolutionPolicy = 'NxDomainRedirect'
    if (scenario === 'unknown-fallback') workspace.configuration.links[1].resolutionPolicy = 'unknown'
    if (scenario === 'public-override') {
      workspace.configuration.zones.push({ id: 'public-override', name: 'blob.core.windows.net', recordSetCoverage: 'complete', recordSets: [] })
      workspace.configuration.links.push({ ...workspace.configuration.links[0], id: 'public-override-link', zoneId: 'public-override' })
    }
    const before = structuredClone(workspace)
    const resolution = assessPrivateDnsTarget(topology, workspace, JSON.stringify(['resource', resource.id]), owner)
    if (scenario === 'unlinked') {
      expect(resolution).toMatchObject({ verdict: 'failed',
        publicResolution: { status: 'expected', endpoint: 'mystorage123.blob.core.windows.net', address: null },
        result: { status: 'not-assessed', rcode: null, answers: [] } })
    } else {
      expect(resolution.publicResolution).toBeNull()
      if (scenario === 'negative' || scenario === 'public-override') {
        expect(resolution).toMatchObject({ verdict: 'failed', result: { status: 'negative', rcode: 'NXDOMAIN' } })
      } else expect(resolution.verdict).toBe('not-assessed')
    }
    expect(workspace).toEqual(before)
  })

  it.each(['vwan', 'hub-spoke', 'full'] as const)('round-trips %s and derives VM names and current primary addresses without mutating saved DNS', (mode) => {
    const { topology, workspace, owner } = fixture(mode), before = JSON.stringify(topology)
    validateApplicationInventory(topology)
    const result = executePlatform({ contractVersion: 2, operation: 'simulate', document: { mode, topology } })
    expect(result.status).toBe('complete')
    expect(JSON.stringify(topology)).toBe(before)
    expect(validatePrivateDnsWorkspace(topology, JSON.parse(JSON.stringify(workspace)))).toEqual(workspace)
    expect(privateDnsTargets(topology, workspace)[0]).toMatchObject({ name: 'web.example.internal', key: vmKey })
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result).toMatchObject({ status: 'answered', answers: [{ address: '10.1.1.4' }] })
    topology.inventory!.nics[0].ipConfigurations[0].privateIp = '10.1.1.5'
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result?.answers[0].address).toBe('10.1.1.5')
    expect(workspace.configuration.zones[0].recordSets).toEqual([])
    expect(executePlatform({ contractVersion: 1, operation: 'validate', document: { mode, topology } }).status).toBe('invalid')
  })

  it('derives public Blob endpoint choices and private-zone managed records only from explicit account and endpoint bindings', () => {
    const { topology, workspace, owner } = fixture()
    addBlob(topology, workspace)
    const target = privateDnsTargets(topology, workspace).find((target) => target.resourceId === 'blob-dns')!
    expect(target).toMatchObject({ name: 'mystorage123.blob.core.windows.net', lookupName: 'mystorage123.privatelink.blob.core.windows.net' })
    expect(resolvePrivateDnsTarget(topology, workspace, target.key, owner).result).toMatchObject({ status: 'answered', answers: [{ address: '10.1.1.8', zoneId: 'blob-zone' }] })
    const resource = workspace.resources.find((resource) => resource.kind === 'blob')!
    if (resource.kind !== 'blob') throw new Error('blob required')
    delete resource.zoneId
    expect(resolvePrivateDnsTarget(topology, workspace, target.key, owner).result).toMatchObject({ status: 'negative', negative: 'nxdomain' })
    expect(assessPrivateDnsTarget(topology, workspace, target.key, owner).verdict).toBe('failed')
    workspace.configuration.links = workspace.configuration.links.filter((link) => link.id !== 'blob-link')
    expect(resolvePrivateDnsTarget(topology, workspace, target.key, owner).result?.status).toBe('not-assessed')
    resource.state = 'unknown'
    expect(resolvePrivateDnsTarget(topology, workspace, target.key, owner)).toMatchObject({ result: null, reason: expect.stringContaining('unknown') })
  })

  it('catalogs on-premises hosted names without mistaking private zones or routes for forwarding evidence', () => {
    const { topology, workspace, owner } = fixture()
    if (topology.version !== 2) throw new Error('native v2 required')
    topology.sites.push({ id: 'branch', name: 'Branch', asn: 65001, prefixes: ['192.168.0.0/24'] })
    workspace.resources.push({ id: 'branch-dns', kind: 'onprem', siteId: 'branch', serverName: 'Branch DNS', serverAddress: '192.168.0.4',
      zoneName: 'corp.example', hostLabel: 'app' })
    const target = privateDnsTargets(topology, workspace).find((target) => target.resourceId === 'branch-dns')!
    expect(target.name).toBe('app.corp.example')
    expect(resolvePrivateDnsTarget(topology, workspace, target.key, owner)).toMatchObject({ result: null, reason: expect.stringContaining('Forwarding') })
  })

  it('requires explicit Azure-provided client DNS and completed links; preserves partial and fallback settings', () => {
    const { topology, workspace, owner } = fixture()
    workspace.clients = []
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result?.status).toBe('not-assessed')
    workspace.clients = [{ owner, dnsServers: 'custom' }]
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result?.status).toBe('not-assessed')
    workspace.clients[0].dnsServers = 'azure-provided'
    workspace.configuration.links[0].state = 'unknown'
    workspace.configuration.links[0].resolutionPolicy = 'NxDomainRedirect'
    workspace.configuration.zones[0].recordSetCoverage = 'partial'
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result?.status).toBe('not-assessed')
    expect(validatePrivateDnsWorkspace(topology, workspace)).toEqual(workspace)
  })

  it('does not register stopped VMs or guess the primary NIC, address, power state or registration zone', () => {
    const { topology, workspace, owner } = fixture()
    const vm = workspace.resources[0]
    if (vm.kind !== 'vm') throw new Error('VM required')
    vm.powerState = 'stopped'
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result).toMatchObject({ status: 'negative', negative: 'nxdomain' })
    vm.powerState = 'unknown'
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result).toBeNull()
    expect(materializePrivateDns(topology, workspace).zones[0].recordSetCoverage).toBe('partial')
    vm.powerState = 'running'
    delete topology.inventory!.nics[0].ipConfigurations[0].privateIp
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result).toBeNull()
    topology.inventory!.nics.push({ ...structuredClone(topology.inventory!.nics[0]), id: 'another-nic' })
    topology.inventory!.workloads[0].nicIds.push('another-nic')
    expect(resolvePrivateDnsTarget(topology, workspace, vmKey, owner).result).toBeNull()
    workspace.registrationLinkIds = []
    expect(privateDnsTargets(topology, workspace)[0]).toMatchObject({ name: null, unavailable: expect.stringContaining('autoregistration') })
  })

  it('rejects duplicate registration zones, unmanaged references, record collisions and unknown semantic fields', () => {
    const { topology, workspace } = fixture()
    const rejects = (mutate: (next: PrivateDnsWorkspace) => void) => {
      const next = structuredClone(workspace); mutate(next)
      expect(() => validatePrivateDnsWorkspace(topology, next)).toThrow()
    }
    rejects((next) => next.registrationLinkIds.push('link'))
    rejects((next) => { if (next.resources[0].kind === 'vm') next.resources[0].workloadId = 'missing' })
    rejects((next) => next.configuration.zones[0].recordSets.push({ id: 'collision', name: 'web', type: 'A', ttl: 300, addresses: ['10.1.1.6'] }))
    rejects((next) => {
      if (next.resources[0].kind === 'vm') next.resources[0].powerState = 'unknown'
      next.configuration.zones[0].recordSets.push({ id: 'uncertain-collision', name: 'web', type: 'A', ttl: 300, addresses: ['10.1.1.6'] })
    })
    rejects((next) => Object.assign(next, { futureResolver: true }))
    rejects((next) => Object.assign(next.resources[0], { futureHostname: 'ignored.example' }))
    expect(() => resolvePrivateDnsTarget(topology, workspace, 'web.example.internal', inventoryOwners(topology)[0])).toThrow('select an existing')
    const empty = applicationFixture('vwan')
    if (empty.version !== 1) throw new Error('v1 required')
    empty.spokes = []
    expect(validatePrivateDnsWorkspace(empty, emptyPrivateDnsWorkspace())).toEqual(emptyPrivateDnsWorkspace())
  })

  it.each(['vwan', 'full'] as const)('cleans only deleted original owners and resources in %s, retaining zones and unrelated entries', (mode) => {
    const { topology, workspace } = fixture(mode)
    if (topology.version === 2) addBlob(topology, workspace)
    const next = structuredClone(topology)
    if (next.version === 1) next.spokes = []
    else next.vnets = []
    pruneDeletedInventory(next, topology); pruneDeletedPrivateDns(next, topology)
    expect(next.application!.privateDns).toMatchObject({ clients: [], resources: [], registrationLinkIds: [], configuration: { links: [] } })
    expect(next.application!.privateDns!.configuration.zones).toEqual(workspace.configuration.zones)
    validateApplicationInventory(next)
    const invalid = structuredClone(topology)
    invalid.application!.privateDns!.clients[0].owner.id = 'never-existed'
    pruneDeletedPrivateDns(invalid, topology)
    expect(() => validateApplicationInventory(invalid)).toThrow('missing original')
    if (topology.version === 1) {
      const deleted = deleteTopologyObject(topology, { kind: 'spoke', id: 'original-network' })
      expect(deleted.application!.privateDns!.resources).toEqual([])
      validateApplicationInventory(deleted)
    }
  })

  it('cleans DNS links without packet inventory and removes deleted PE bindings without deleting zones', () => {
    const { topology, workspace } = fixture()
    addBlob(topology, workspace)
    const next = structuredClone(topology)
    if (next.version !== 2) throw new Error('v2 required')
    next.vnets[0].subnets[0].privateEndpoints = []
    pruneDeletedPrivateDns(next, topology)
    expect(next.application!.privateDns!.resources.map((resource) => resource.kind)).toEqual(['vm'])
    expect(next.application!.privateDns!.configuration.zones).toHaveLength(2)
    workspace.resources = []
    delete topology.inventory
    const removed = structuredClone(topology)
    if (removed.version !== 2) throw new Error('v2 required')
    removed.vnets = []
    pruneDeletedInventory(removed, topology); pruneDeletedPrivateDns(removed, topology)
    expect(removed.application!.privateDns!.configuration.links).toEqual([])
  })

  it('honors linked private authorities for a Blob public hostname before applying the public service alias', () => {
    const { topology, workspace, owner } = fixture()
    addBlob(topology, workspace)
    workspace.configuration.zones.push({ id: 'public-override', name: 'blob.core.windows.net', recordSetCoverage: 'complete',
      recordSets: [{ id: 'override-a', name: 'mystorage123', type: 'A', ttl: 30, addresses: ['10.1.1.20'] }] })
    workspace.configuration.links.push({ ...workspace.configuration.links[0], id: 'override-link', zoneId: 'public-override' })
    const resolved = resolvePrivateDnsTarget(topology, workspace, JSON.stringify(['resource', 'blob-dns']), owner)
    expect(resolved.target).toMatchObject({ name: 'mystorage123.blob.core.windows.net', lookupName: 'mystorage123.blob.core.windows.net' })
    expect(resolved.result).toMatchObject({ status: 'answered', answers: [{ address: '10.1.1.20', ttl: 30 }] })
  })

  it('counts saved DNS resources and zones in the existing platform node budget', () => {
    const { topology, workspace } = fixture()
    topology.inventory!.networkSecurityGroups = Array.from({ length: 507 }, (_, index) => ({ id: `nsg-${index}`, name: `NSG ${index}`, rules: [] }))
    const request = { contractVersion: 2 as const, operation: 'validate' as const, document: { mode: 'full' as const, topology } }
    expect(executePlatform(request).status).toBe('complete')
    workspace.configuration.zones.push({ id: 'over-budget', name: 'another.internal', recordSetCoverage: 'complete', recordSets: [] })
    expect(executePlatform(request)).toMatchObject({ status: 'invalid', errors: [{ message: 'Topology node limit exceeded.' }] })
  })
})
