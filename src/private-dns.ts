import { object } from './application-admission'
import { sameInventoryOwner } from './inventory'
import type { InventoryTopology } from './inventory'
import { privateDnsLimits, privateDnsChoice as choice, privateDnsFail as fail, privateDnsName as fqdn,
  validatePrivateDnsConfiguration, validatePrivateDnsOwner } from './dns-admission'
import type { PrivateDnsLink, PrivateDnsRecordSet, PrivateDnsRequest, PrivateDnsZone } from './dns-admission'
export { privateDnsLimits, privateDnsChoice, privateDnsFail, privateDnsName,
  validatePrivateDnsConfiguration, validatePrivateDnsOwner } from './dns-admission'
export type { PrivateDnsConfiguration, PrivateDnsLink, PrivateDnsRecordSet, PrivateDnsRequest, PrivateDnsZone } from './dns-admission'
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

const recordName = (zone: PrivateDnsZone, record: PrivateDnsRecordSet) => record.name === '@' ? zone.name : `${record.name}.${zone.name}`
const inZone = (name: string, zone: string) => name === zone || name.endsWith(`.${zone}`)

/** Accept explicit DNS facts against an already-admitted native document, without modifying that document. */
export function validatePrivateDnsRequest(topology: InventoryTopology, value: unknown): PrivateDnsRequest {
  const request = object(value, ['version', 'name', 'type', 'cache', 'resolver', 'configuration'])
  if (request.version !== 1 || request.type !== 'A' || request.cache !== 'fresh') fail('version 1 fresh A queries required')
  const resolver = object(request.resolver, ['owner', 'dnsServers'])
  return { version: 1, name: fqdn(request.name), type: 'A', cache: 'fresh',
    resolver: { owner: validatePrivateDnsOwner(topology, resolver.owner), dnsServers: choice(resolver.dnsServers, ['azure-provided', 'custom', 'unknown'] as const) },
    configuration: validatePrivateDnsConfiguration(topology, request.configuration) }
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
