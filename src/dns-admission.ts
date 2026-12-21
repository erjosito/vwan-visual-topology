import { object, list, text, normalizeApplicationHost } from './application-admission'
import { inventoryOwners, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology } from './inventory'
import { ipv4 } from './ipv4'

export const privateDnsLimits = {
  maxZones: 32, maxLinks: 256, maxRecordSetsPerZone: 256, maxTotalRecordSets: 1024,
  maxAddressesPerSet: 20, maxCnameHops: 16,
} as const

export type PrivateDnsRecordSet = {
  id: string; name: string; ttl: number
} & ({ type: 'A'; addresses: string[] } | { type: 'CNAME'; target: string })
export interface PrivateDnsZone {
  id: string
  name: string
  recordSetCoverage: 'complete' | 'partial'
  recordSets: PrivateDnsRecordSet[]
}
export interface PrivateDnsLink {
  id: string
  zoneId: string
  owner: InventoryOwner
  state: 'completed' | 'unknown'
  resolutionPolicy: 'Default' | 'NxDomainRedirect' | 'unknown'
}
export interface PrivateDnsConfiguration {
  version: 1
  coverage: 'complete' | 'partial'
  zones: PrivateDnsZone[]
  links: PrivateDnsLink[]
}
export interface PrivateDnsRequest {
  version: 1
  name: string
  type: 'A'
  cache: 'fresh'
  resolver: { owner: InventoryOwner; dnsServers: 'azure-provided' | 'custom' | 'unknown' }
  configuration: PrivateDnsConfiguration
}

export const privateDnsFail = (reason: string): never => { throw new Error(`Private DNS: ${reason}`) }
const fail = privateDnsFail
export function privateDnsChoice<T extends string>(value: unknown, choices: readonly T[]): T {
  for (const option of choices) if (value === option) return option
  return fail(`expected ${choices.join(', ')}`)
}
export function privateDnsName(value: unknown): string {
  const name = normalizeApplicationHost(value)
  if (!name.includes('.')) return fail('absolute multi-label DNS name required; search suffixes are not modeled')
  return name
}
export function privateDnsAddresses(value: unknown): string[] {
  const addresses = list(value, privateDnsLimits.maxAddressesPerSet).map((value) => {
    if (typeof value !== 'string' || ipv4(value) === undefined) return fail('IPv4 DNS addresses required')
    return value
  })
  if (!addresses.length || new Set(addresses).size !== addresses.length) fail('nonempty unique DNS addresses required')
  return addresses
}
export function privateDnsTtl(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2_147_483_647) return fail('DNS TTL 1-2147483647 required')
  return value
}
const choice = privateDnsChoice, fqdn = privateDnsName

export function validatePrivateDnsOwner(topology: InventoryTopology, value: unknown): InventoryOwner {
  const entry = object(value, ['kind', 'id'])
  const scope = { kind: choice(entry.kind, ['vnet', 'spoke'] as const), id: text(entry.id) }
  if (!inventoryOwners(topology).some((candidate) => sameInventoryOwner(candidate, scope))) fail('missing original VNet/spoke owner')
  return scope
}

export function validatePrivateDnsConfiguration(topology: InventoryTopology, value: unknown): PrivateDnsConfiguration {
  const configuration = object(value, ['version', 'coverage', 'zones', 'links'])
  if (configuration.version !== 1) fail('unsupported configuration version')
  const zoneIds = new Set<string>()
  let totalRecordSets = 0
  const zones = list(configuration.zones, privateDnsLimits.maxZones).map((value): PrivateDnsZone => {
    const zone = object(value, ['id', 'name', 'recordSetCoverage', 'recordSets'])
    const id = text(zone.id), name = fqdn(zone.name)
    if (zoneIds.has(id)) fail('duplicate zone ID')
    zoneIds.add(id)
    if (name.split('.').length > 34) fail('private zone names support at most 34 labels')
    const recordIds = new Set<string>(), recordNames = new Set<string>()
    const recordSets = list(zone.recordSets, privateDnsLimits.maxRecordSetsPerZone).map((value): PrivateDnsRecordSet => {
      if (++totalRecordSets > privateDnsLimits.maxTotalRecordSets) fail('total record-set limit exceeded')
      const record = object(value, ['id', 'name', 'type', 'ttl', 'addresses', 'target'])
      const id = text(record.id), relativeName = record.name === '@' ? '@' : normalizeApplicationHost(record.name)
      const absoluteName = relativeName === '@' ? name : fqdn(`${relativeName}.${name}`)
      if (recordIds.has(id) || recordNames.has(absoluteName)) fail('duplicate record-set ID or conflicting A/CNAME name')
      recordIds.add(id); recordNames.add(absoluteName)
      const ttl = privateDnsTtl(record.ttl)
      if (record.type === 'A') {
        object(record, ['id', 'name', 'type', 'ttl', 'addresses'])
        return { id, name: relativeName, type: 'A', ttl, addresses: privateDnsAddresses(record.addresses) }
      }
      if (record.type !== 'CNAME') return fail('only exact A and CNAME record sets are supported')
      object(record, ['id', 'name', 'type', 'ttl', 'target'])
      if (relativeName === '@') fail('CNAME cannot coexist with the implicit SOA at the zone apex')
      return { id, name: relativeName, type: 'CNAME', ttl, target: fqdn(record.target) }
    })
    return { id, name, recordSetCoverage: choice(zone.recordSetCoverage, ['complete', 'partial'] as const), recordSets }
  })
  const linkIds = new Set<string>(), bindings = new Set<string>()
  const links = list(configuration.links, privateDnsLimits.maxLinks).map((value): PrivateDnsLink => {
    const link = object(value, ['id', 'zoneId', 'owner', 'state', 'resolutionPolicy'])
    const id = text(link.id), zoneId = text(link.zoneId), scope = validatePrivateDnsOwner(topology, link.owner)
    const binding = JSON.stringify([zoneId, scope.kind, scope.id])
    if (!zoneIds.has(zoneId)) fail('link references a missing private zone')
    if (linkIds.has(id) || bindings.has(binding)) fail('duplicate link ID or zone/VNet binding')
    linkIds.add(id); bindings.add(binding)
    return { id, zoneId, owner: scope, state: choice(link.state, ['completed', 'unknown'] as const),
      resolutionPolicy: choice(link.resolutionPolicy, ['Default', 'NxDomainRedirect', 'unknown'] as const) }
  })
  return { version: 1, coverage: choice(configuration.coverage, ['complete', 'partial'] as const), zones, links }
}
