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
const reasons = {
  'a-answer': 'The linked private zone contains this A record set.',
  'cname-followed': 'Follow the declared CNAME target using the same resolver context.',
  'authoritative-nxdomain': 'The name does not exist in the declared complete private zone, with internet fallback disabled.',
  'authoritative-nodata': 'The name exists in the declared complete private zone, but has no A record set.',
  'resolver-not-supported': 'Automatic private-zone lookup requires explicitly declared Azure-provided DNS. Custom or unknown DNS settings are not assessed.',
  'configuration-incomplete': 'The private-zone/link inventory is incomplete; omitted configuration could change resolution.',
  'link-state-unknown': 'A matching zone link has unknown completion state.',
  'zone-selection-not-supported': 'Multiple linked zones match this name. Overlapping-zone selection is outside this slice.',
  'no-linked-zone': 'No declared private zone is linked for this name. Public DNS and forwarding are not assessed.',
  'recordsets-incomplete': 'The record-set inventory is incomplete; an omitted record could change the answer.',
  'fallback-not-assessed': 'A private-zone NXDOMAIN may trigger internet fallback, or its policy is unknown. The final answer is not assessed.',
  'cname-loop': 'The declared CNAME chain revisits a name. No resolver response code is inferred.',
  'cname-limit': 'The CNAME chain exceeds the simulator hop limit. The remaining resolution is not assessed.',
} as const
export interface PrivateDnsStep {
  name: string
  code: keyof typeof reasons
  reason: string
  zoneId: string | null
  linkId: string | null
  recordSetId: string | null
  target: string | null
  ttl: number | null
}
type PrivateDnsOutcome =
  | { status: 'answered'; rcode: 'NOERROR'; negative: null }
  | { status: 'negative'; rcode: 'NXDOMAIN'; negative: 'nxdomain' }
  | { status: 'negative'; rcode: 'NOERROR'; negative: 'nodata' }
  | { status: 'not-assessed'; rcode: null; negative: null }
export type PrivateDnsResult = PrivateDnsOutcome & {
  version: 1
  name: string
  type: 'A'
  cache: 'fresh'
  resolver: PrivateDnsRequest['resolver']
  answers: { address: string; ttl: number; zoneId: string; recordSetId: string }[]
  steps: PrivateDnsStep[]
  limitations: string[]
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
const recordName = (zone: PrivateDnsZone, record: PrivateDnsRecordSet) => record.name === '@' ? zone.name : `${record.name}.${zone.name}`
const inZone = (name: string, zone: string) => name === zone || name.endsWith(`.${zone}`)
const choice = privateDnsChoice, fqdn = privateDnsName

export function validatePrivateDnsOwner(topology: InventoryTopology, value: unknown): InventoryOwner {
  const entry = object(value, ['kind', 'id'])
  const scope = { kind: choice(entry.kind, ['vnet', 'spoke'] as const), id: text(entry.id) }
  if (!inventoryOwners(topology).some((candidate) => sameInventoryOwner(candidate, scope))) fail('missing original VNet/spoke owner')
  return scope
}

/** Accept explicit DNS facts against an already-admitted native document, without modifying that document. */
export function validatePrivateDnsRequest(topology: InventoryTopology, value: unknown): PrivateDnsRequest {
  const request = object(value, ['version', 'name', 'type', 'cache', 'resolver', 'configuration'])
  if (request.version !== 1 || request.type !== 'A' || request.cache !== 'fresh') fail('version 1 fresh A queries required')
  const resolver = object(request.resolver, ['owner', 'dnsServers'])
  return { version: 1, name: fqdn(request.name), type: 'A', cache: 'fresh',
    resolver: { owner: validatePrivateDnsOwner(topology, resolver.owner), dnsServers: choice(resolver.dnsServers, ['azure-provided', 'custom', 'unknown'] as const) },
    configuration: validatePrivateDnsConfiguration(topology, request.configuration) }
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
      const ttl = record.ttl
      if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 1 || ttl > 2_147_483_647) return fail('record-set TTL 1-2147483647 required')
      if (record.type === 'A') {
        object(record, ['id', 'name', 'type', 'ttl', 'addresses'])
        const addresses = list(record.addresses, privateDnsLimits.maxAddressesPerSet).map((value) => {
          if (typeof value !== 'string' || ipv4(value) === undefined) return fail('A records require IPv4 addresses')
          return value
        })
        if (!addresses.length || new Set(addresses).size !== addresses.length) fail('nonempty unique A addresses required')
        return { id, name: relativeName, type: 'A', ttl, addresses }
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

export function evaluatePrivateDns(topology: InventoryTopology, input: unknown): PrivateDnsResult {
  const request = validatePrivateDnsRequest(topology, input)
  const steps: PrivateDnsStep[] = []
  let name = request.name, hops = 0
  const step = (code: PrivateDnsStep['code'], zone?: PrivateDnsZone, link?: PrivateDnsLink, record?: PrivateDnsRecordSet) => {
    steps.push({ name, code, reason: reasons[code], zoneId: zone?.id ?? null, linkId: link?.id ?? null,
      recordSetId: record?.id ?? null, target: record?.type === 'CNAME' ? record.target : null, ttl: record?.ttl ?? null })
  }
  const finish = (outcome: PrivateDnsOutcome, answers: PrivateDnsResult['answers'] = []): PrivateDnsResult => ({
    ...outcome, version: 1, name: request.name, type: 'A', cache: 'fresh', resolver: request.resolver, answers, steps,
    limitations: ['Declared fresh private DNS lookup only. No public recursion, forwarding, cache history, autoregistration, DNS transport or application availability is assessed.'],
  })
  const unknown = (): PrivateDnsResult => finish({ status: 'not-assessed', rcode: null, negative: null })
  if (request.resolver.dnsServers !== 'azure-provided') {
    step('resolver-not-supported')
    return unknown()
  }
  if (request.configuration.coverage !== 'complete') {
    step('configuration-incomplete')
    return unknown()
  }
  const zones = new Map(request.configuration.zones.map((zone) => [zone.id, zone]))
  const visible = request.configuration.links.filter((link) => sameInventoryOwner(link.owner, request.resolver.owner))
  const visited = new Set<string>()
  for (;;) {
    if (visited.has(name)) {
      step('cname-loop')
      return unknown()
    }
    visited.add(name)
    const matching = visible.filter((link) => inZone(name, zones.get(link.zoneId)!.name))
    if (!matching.length) {
      step('no-linked-zone')
      return unknown()
    }
    if (matching.some((link) => link.state === 'unknown')) {
      const link = matching.find((link) => link.state === 'unknown')!
      step('link-state-unknown', zones.get(link.zoneId), link)
      return unknown()
    }
    if (matching.length !== 1) {
      step('zone-selection-not-supported')
      return unknown()
    }
    const link = matching[0], zone = zones.get(link.zoneId)!
    const record = zone.recordSets.find((record) => recordName(zone, record) === name)
    if (record?.type === 'A') {
      step('a-answer', zone, link, record)
      return finish({ status: 'answered', rcode: 'NOERROR', negative: null },
        record.addresses.map((address) => ({ address, ttl: record.ttl, zoneId: zone.id, recordSetId: record.id })))
    }
    if (record?.type === 'CNAME') {
      if (hops >= privateDnsLimits.maxCnameHops) {
        step('cname-limit', zone, link, record)
        return unknown()
      }
      step('cname-followed', zone, link, record)
      hops++
      name = record.target
      continue
    }
    if (zone.recordSetCoverage !== 'complete') {
      step('recordsets-incomplete', zone, link)
      return unknown()
    }
    // The apex SOA and empty non-terminals exist even without a declared A/CNAME set.
    if (name === zone.name || zone.recordSets.some((record) => recordName(zone, record).endsWith(`.${name}`))) {
      step('authoritative-nodata', zone, link)
      return finish({ status: 'negative', rcode: 'NOERROR', negative: 'nodata' })
    }
    if (link.resolutionPolicy !== 'Default') {
      step('fallback-not-assessed', zone, link)
      return unknown()
    }
    step('authoritative-nxdomain', zone, link)
    return finish({ status: 'negative', rcode: 'NXDOMAIN', negative: 'nxdomain' })
  }
}
