import { describe, expect, it } from 'vitest'
import { applicationFixture } from '../tests/fixtures/application'
import { blobPrivateZone, emptyPrivateDnsWorkspace, materializePrivateDns, resolvePrivateDnsTarget } from './private-dns-workspace'
import { savePrivateEndpoint } from './private-endpoint-authoring'
import type { PrivateEndpointInput } from './private-endpoint-authoring'

function fixture() {
  const topology = applicationFixture('full')
  if (topology.version !== 2) throw new Error('native v2 required')
  return topology
}
const input: PrivateEndpointInput = {
  vnetId: 'original-network', subnetId: 'original-subnet', name: 'Storage endpoint', ipAddress: '10.1.1.8',
  service: { kind: 'blob', accountName: 'mystorage123', state: 'completed', createZone: true },
}

describe('shared private endpoint authoring', () => {
  it('creates a generic endpoint without inferring Blob DNS from its label or changing existing saves', () => {
    const topology = fixture(), before = structuredClone(topology)
    const next = savePrivateEndpoint(topology, { ...input, service: { kind: 'generic', serviceName: 'storage.blob.core.windows.net' } })
    expect(topology).toEqual(before)
    expect(next.application).toEqual(before.application)
    expect(next.vnets[0].subnets[0].privateEndpoints).toEqual([{
      id: expect.any(String), name: input.name, ipAddress: input.ipAddress, serviceName: 'storage.blob.core.windows.net',
    }])
    expect(next.application?.privateDns).toBeUndefined()
  })

  it('creates PE and Blob identity together, using the same original PE ID and no implicit VNet links or client settings', () => {
    const topology = fixture(), next = savePrivateEndpoint(topology, input)
    const endpoint = next.vnets[0].subnets[0].privateEndpoints![0], workspace = next.application!.privateDns!
    expect(topology.vnets[0].subnets[0].privateEndpoints).toBeUndefined()
    expect(workspace.resources).toEqual([{ id: expect.any(String), kind: 'blob', accountName: 'mystorage123',
      privateEndpointId: endpoint.id, zoneId: workspace.configuration.zones[0].id, state: 'completed' }])
    expect(workspace.configuration.zones[0]).toMatchObject({ name: blobPrivateZone, recordSets: [] })
    expect(workspace.configuration.links).toEqual([])
    expect(workspace.clients).toEqual([])
    expect(materializePrivateDns(next, workspace).zones[0].recordSets).toMatchObject([
      { name: 'mystorage123', addresses: ['10.1.1.8'] },
    ])
    const key = JSON.stringify(['resource', workspace.resources[0].id]), owner = { kind: 'vnet' as const, id: input.vnetId }
    expect(resolvePrivateDnsTarget(next, workspace, key, owner).result?.status).toBe('not-assessed')
    workspace.configuration.links.push({ id: 'link', zoneId: workspace.configuration.zones[0].id, owner, state: 'completed', resolutionPolicy: 'Default' })
    workspace.clients.push({ owner, dnsServers: 'azure-provided' })
    expect(resolvePrivateDnsTarget(next, workspace, key, owner).result).toMatchObject({ status: 'answered', answers: [{ address: '10.1.1.8' }] })
  })

  it('allows Blob identity without a zone group and reuses an explicitly selected existing zone', () => {
    const noGroup = savePrivateEndpoint(fixture(), { ...input, service: { kind: 'blob', accountName: 'mystorage123', state: 'unknown' } })
    const workspace = noGroup.application!.privateDns!, endpoint = noGroup.vnets[0].subnets[0].privateEndpoints![0]
    expect(workspace.configuration.zones).toEqual([])
    expect(workspace.resources[0]).not.toHaveProperty('zoneId')
    workspace.configuration.zones.push({ id: 'existing-zone', name: blobPrivateZone, recordSetCoverage: 'partial', recordSets: [] })
    const next = savePrivateEndpoint(noGroup, { ...input, privateEndpointId: endpoint.id,
      service: { kind: 'blob', accountName: 'mystorage123', state: 'unknown', zoneId: 'existing-zone' } })
    expect(next.application!.privateDns!.configuration.zones).toEqual(workspace.configuration.zones)
    expect(next.application!.privateDns!.resources).toHaveLength(1)
    expect(next.application!.privateDns!.resources[0]).toMatchObject({ id: workspace.resources[0].id, zoneId: 'existing-zone', state: 'unknown' })
    expect(materializePrivateDns(next, next.application!.privateDns!).zones[0].recordSets).toEqual([])
  })

  it('updates the same endpoint and DNS identity without duplicating them, retaining unrelated topology and DNS settings', () => {
    const topology = savePrivateEndpoint(fixture(), input), workspace = topology.application!.privateDns!
    const endpoint = topology.vnets[0].subnets[0].privateEndpoints![0], resourceId = workspace.resources[0].id
    workspace.configuration.coverage = 'partial'
    const next = savePrivateEndpoint(topology, { ...input, privateEndpointId: endpoint.id, name: 'Renamed', ipAddress: '10.1.1.9',
      service: { kind: 'blob', accountName: 'renamedstorage', state: 'completed', zoneId: workspace.configuration.zones[0].id } })
    expect(next.vnets[0].subnets[0].privateEndpoints).toHaveLength(1)
    expect(next.vnets[0].subnets[0].privateEndpoints![0]).toMatchObject({ id: endpoint.id, name: 'Renamed', ipAddress: '10.1.1.9' })
    expect(next.application!.privateDns!.resources).toEqual([{ id: resourceId, kind: 'blob', privateEndpointId: endpoint.id,
      accountName: 'renamedstorage', state: 'completed', zoneId: workspace.configuration.zones[0].id }])
    expect(next.application!.privateDns!.configuration.coverage).toBe('partial')
    expect(next.inventory).toEqual(topology.inventory)
    expect(next.application!.services).toEqual(topology.application!.services)
    expect(materializePrivateDns(next, next.application!.privateDns!).zones[0].recordSets).toMatchObject([
      { name: 'renamedstorage', addresses: ['10.1.1.9'] },
    ])
  })

  it('removes only the explicit Blob binding when deliberately changed to generic', () => {
    const topology = savePrivateEndpoint(fixture(), input), endpoint = topology.vnets[0].subnets[0].privateEndpoints![0]
    const next = savePrivateEndpoint(topology, { ...input, privateEndpointId: endpoint.id, service: { kind: 'generic', serviceName: 'Other service' } })
    expect(next.application!.privateDns!.resources).toEqual([])
    expect(next.application!.privateDns!.configuration).toEqual(topology.application!.privateDns!.configuration)
    expect(next.vnets[0].subnets[0].privateEndpoints![0].id).toBe(endpoint.id)
  })

  it('rejects invalid addresses, missing targets and invalid Blob settings without partially modifying the source', () => {
    const topology = fixture(), before = structuredClone(topology)
    const rejects = (change: Partial<PrivateEndpointInput>, reason: string | RegExp) => {
      expect(() => savePrivateEndpoint(topology, { ...input, ...change })).toThrow(reason)
      expect(topology).toEqual(before)
    }
    rejects({ ipAddress: '10.1.2.8' }, 'selected subnet')
    rejects({ ipAddress: 'invalid' }, 'selected subnet')
    rejects({ name: ' ' }, 'name')
    rejects({ subnetId: 'missing' }, 'existing VNet and subnet')
    rejects({ privateEndpointId: 'deleted' }, 'no longer exists')
    rejects({ service: { kind: 'blob', accountName: 'Invalid Account', state: 'completed' } }, 'storage account')
    rejects({ service: { kind: 'blob', accountName: 'validstorage', state: 'completed', zoneId: 'missing' } }, 'Blob zone group')
  })

  it('uses DNS admission to reject managed-record collisions atomically and prevents duplicate PE addresses', () => {
    const topology = fixture(), workspace = emptyPrivateDnsWorkspace()
    topology.application!.privateDns = workspace
    workspace.configuration.zones.push({ id: 'zone', name: blobPrivateZone, recordSetCoverage: 'complete',
      recordSets: [{ id: 'manual', name: 'mystorage123', type: 'A', ttl: 300, addresses: ['10.1.1.6'] }] })
    const before = structuredClone(topology)
    expect(() => savePrivateEndpoint(topology, input)).toThrow('manual and managed')
    expect(topology).toEqual(before)
    const next = savePrivateEndpoint(fixture(), input)
    expect(() => savePrivateEndpoint(next, { ...input, name: 'Duplicate' })).toThrow('already uses')
  })

  it('adds only deliberately selected VNet links, reuses zones and preserves existing link policy and unknown state on editing', () => {
    const topology = fixture()
    topology.vnets.push({ ...structuredClone(topology.vnets[0]), id: 'other-network', name: 'Other network', prefixes: ['10.2.0.0/16'],
      subnets: [{ id: 'other-subnet', name: 'Other subnet', prefix: '10.2.1.0/24' }] })
    const next = savePrivateEndpoint(topology, { ...input,
      service: { kind: 'blob', accountName: 'mystorage123', state: 'completed', createZone: true, linkVnetIds: ['original-network', 'original-network'] } })
    const workspace = next.application!.privateDns!, endpoint = next.vnets[0].subnets[0].privateEndpoints![0]
    expect(workspace.configuration.links).toEqual([{ id: expect.any(String), zoneId: workspace.configuration.zones[0].id,
      owner: { kind: 'vnet', id: 'original-network' }, state: 'completed', resolutionPolicy: 'Default' }])
    expect(workspace.clients).toEqual([])
    expect(workspace.registrationLinkIds).toEqual([])
    workspace.configuration.links[0].state = 'unknown'
    workspace.configuration.links[0].resolutionPolicy = 'NxDomainRedirect'
    const edited = savePrivateEndpoint(next, { ...input, privateEndpointId: endpoint.id,
      service: { kind: 'blob', accountName: 'mystorage123', state: 'completed', createZone: true, linkVnetIds: ['original-network', 'other-network'] } })
    expect(edited.application!.privateDns!.configuration.zones).toHaveLength(1)
    expect(edited.application!.privateDns!.configuration.links).toHaveLength(2)
    expect(edited.application!.privateDns!.configuration.links[0]).toEqual(workspace.configuration.links[0])
    expect(edited.application!.privateDns!.resources).toHaveLength(1)
  })

  it('rejects link choices without a zone group or with missing VNet ownership without any partial save', () => {
    const topology = fixture(), before = structuredClone(topology)
    expect(() => savePrivateEndpoint(topology, { ...input,
      service: { kind: 'blob', accountName: 'mystorage123', state: 'completed', linkVnetIds: ['original-network'] } })).toThrow('zone group')
    expect(() => savePrivateEndpoint(topology, { ...input,
      service: { kind: 'blob', accountName: 'mystorage123', state: 'completed', createZone: true, linkVnetIds: ['missing'] } })).toThrow('existing VNet')
    expect(topology).toEqual(before)
  })
})
