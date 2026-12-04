import { describe, expect, it } from 'vitest'
import { applicationFixture, dnsRequest } from '../tests/fixtures/application'
import { evaluateApplication, validateApplicationRequest } from './application'
import { defaultPeeringFlags } from './azure-net/model'
import { simulateAzNet } from './azure-net/engine'
import { simulate } from './routing'
import { evaluatePrivateDns, privateDnsLimits, validatePrivateDnsRequest } from './private-dns'
import type { PrivateDnsRequest } from './private-dns'
import type { InventoryOwner } from './inventory'
import type { PlatformMode } from './platform/contract'

function request(mode: PlatformMode = 'full'): PrivateDnsRequest {
  const owner: InventoryOwner = { kind: mode === 'vwan' ? 'spoke' : 'vnet', id: 'original-network' }
  return {
    version: 1, name: 'APP.Example.test.', type: 'A', cache: 'fresh',
    resolver: { owner, dnsServers: 'azure-provided' },
    configuration: { version: 1, coverage: 'complete',
      zones: [{ id: 'original-zone', name: 'EXAMPLE.test.', recordSetCoverage: 'complete', recordSets: [
        { id: 'original-a', name: 'app', type: 'A', ttl: 300, addresses: ['10.2.1.4', '203.0.113.8'] },
      ] }],
      links: [{ id: 'original-link', zoneId: 'original-zone', owner, state: 'completed', resolutionPolicy: 'Default' }],
    },
  }
}

describe('bounded private DNS model contracts', () => {
  it.each(['vwan', 'hub-spoke', 'full'] as const)('resolves declared A sets in %s without changing native or legacy application results', (mode) => {
    const topology = applicationFixture(mode), input = request(mode)
    const before = structuredClone({ topology, input })
    const native = () => topology.version === 1 ? simulate(topology) : simulateAzNet(topology)
    const simulation = JSON.stringify(native()), legacyDns = evaluateApplication(topology, dnsRequest())
    const result = evaluatePrivateDns(topology, input)
    expect(result).toMatchObject({ version: 1, status: 'answered', name: 'app.example.test', type: 'A', cache: 'fresh',
      rcode: 'NOERROR', negative: null, resolver: input.resolver,
      answers: [
        { address: '10.2.1.4', ttl: 300, zoneId: 'original-zone', recordSetId: 'original-a' },
        { address: '203.0.113.8', ttl: 300, zoneId: 'original-zone', recordSetId: 'original-a' },
      ],
      steps: [{ name: 'app.example.test', code: 'a-answer', zoneId: 'original-zone', linkId: 'original-link', recordSetId: 'original-a' }],
    })
    expect({ topology, input }).toEqual(before)
    expect(JSON.stringify(native())).toBe(simulation)
    expect(evaluateApplication(topology, dnsRequest())).toEqual(legacyDns)
    expect(legacyDns.configuration).toBe('not-assessed')
    expect(() => validateApplicationRequest({ ...dnsRequest(), configuration: input.configuration })).toThrow()
  })

  it('follows CNAMEs across explicitly linked zones, retaining each record TTL and original identity', () => {
    const input = request()
    input.configuration.zones[0].recordSets.push({ id: 'alias', name: 'alias', type: 'CNAME', ttl: 60, target: 'Bridge.Other.test.' })
    input.configuration.zones.push({ id: 'other-zone', name: 'other.test', recordSetCoverage: 'complete',
      recordSets: [{ id: 'bridge', name: 'bridge', type: 'CNAME', ttl: 120, target: 'APP.Example.test.' }] })
    input.configuration.links.push({ ...input.configuration.links[0], id: 'other-link', zoneId: 'other-zone' })
    input.name = 'ALIAS.example.test.'
    const result = evaluatePrivateDns(applicationFixture(), input)
    expect(result.status).toBe('answered')
    expect(result.answers.map((answer) => [answer.address, answer.ttl])).toEqual([['10.2.1.4', 300], ['203.0.113.8', 300]])
    expect(result.steps.map((step) => [step.code, step.name, step.target, step.ttl, step.zoneId, step.recordSetId])).toEqual([
      ['cname-followed', 'alias.example.test', 'bridge.other.test', 60, 'original-zone', 'alias'],
      ['cname-followed', 'bridge.other.test', 'app.example.test', 120, 'other-zone', 'bridge'],
      ['a-answer', 'app.example.test', null, 300, 'original-zone', 'original-a'],
    ])
    input.configuration.links.pop()
    const unlinked = evaluatePrivateDns(applicationFixture(), input)
    expect(unlinked).toMatchObject({ status: 'not-assessed', rcode: null, answers: [] })
    expect(unlinked.steps.map((step) => step.code)).toEqual(['cname-followed', 'no-linked-zone'])
  })

  it('returns authoritative NXDOMAIN only for a complete linked zone with default fallback policy', () => {
    const input = request()
    input.name = 'missing.example.test'
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({
      status: 'negative', rcode: 'NXDOMAIN', negative: 'nxdomain', answers: [],
      steps: [{ code: 'authoritative-nxdomain', zoneId: 'original-zone', linkId: 'original-link' }],
    })
    input.configuration.zones[0].recordSetCoverage = 'partial'
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({ status: 'not-assessed', rcode: null,
      steps: [{ code: 'recordsets-incomplete' }] })
    input.name = 'app.example.test'
    expect(evaluatePrivateDns(applicationFixture(), input).status).toBe('answered')
    input.configuration.coverage = 'partial'
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({ status: 'not-assessed',
      steps: [{ code: 'configuration-incomplete' }] })
  })

  it.each(['example.test', 'branch.example.test'])('does not confuse existing apex/empty non-terminal %s with NXDOMAIN', (name) => {
    const input = request()
    input.name = name
    input.configuration.zones[0].recordSets.push({ id: 'descendant', name: 'leaf.branch', type: 'A', ttl: 60, addresses: ['10.5.0.4'] })
    input.configuration.links[0].resolutionPolicy = 'NxDomainRedirect'
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({
      status: 'negative', rcode: 'NOERROR', negative: 'nodata', answers: [], steps: [{ code: 'authoritative-nodata' }],
    })
  })

  it.each(['NxDomainRedirect', 'unknown'] as const)('does not turn unresolved %s internet fallback into a final negative answer', (resolutionPolicy) => {
    const input = request()
    input.configuration.links[0].resolutionPolicy = resolutionPolicy
    expect(evaluatePrivateDns(applicationFixture(), input).status).toBe('answered')
    input.name = 'missing.example.test'
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({
      status: 'not-assessed', rcode: null, negative: null, answers: [], steps: [{ code: 'fallback-not-assessed' }],
    })
  })

  it.each(['custom', 'unknown'] as const)('does not bypass %s client DNS settings using a known private-zone link', (dnsServers) => {
    const input = request()
    input.resolver.dnsServers = dnsServers
    expect(evaluatePrivateDns(applicationFixture(), input)).toMatchObject({
      status: 'not-assessed', rcode: null, answers: [], steps: [{ code: 'resolver-not-supported' }],
    })
  })

  it('does not infer zone visibility from an ordinary VNet peering or from the existence of an A address', () => {
    const topology = applicationFixture()
    if (topology.version !== 2) throw new Error('Expected native v2')
    const original = topology.vnets[0]
    const remote = { ...structuredClone(original), id: 'remote-network', prefixes: ['10.2.0.0/16'],
      subnets: [{ id: 'remote-subnet', name: 'Remote subnet', prefix: '10.2.1.0/24' }] }
    topology.vnets.push(remote)
    topology.vnetPeerings.push({ id: 'original-peering', name: 'Declared peering', enabled: true,
      vnetAId: original.id, vnetBId: remote.id,
      aToB: defaultPeeringFlags(original, remote), bToA: defaultPeeringFlags(remote, original) })
    const input = request()
    input.resolver.owner = { kind: 'vnet', id: remote.id }
    expect(evaluatePrivateDns(topology, input)).toMatchObject({ status: 'not-assessed', rcode: null, answers: [],
      steps: [{ code: 'no-linked-zone' }] })
    input.configuration.links.push({ ...input.configuration.links[0], id: 'remote-link', owner: input.resolver.owner })
    expect(evaluatePrivateDns(topology, input).status).toBe('answered')
    input.configuration.links.pop()
    input.configuration.zones.push({ id: 'separate-zone', name: 'example.test', recordSetCoverage: 'complete',
      recordSets: [{ id: 'separate-a', name: 'app', type: 'A', ttl: 30, addresses: ['10.99.1.4'] }] })
    input.configuration.links.push({ ...input.configuration.links[0], id: 'separate-link', zoneId: 'separate-zone', owner: input.resolver.owner })
    expect(evaluatePrivateDns(topology, input).answers).toEqual([
      { address: '10.99.1.4', ttl: 30, zoneId: 'separate-zone', recordSetId: 'separate-a' },
    ])
    input.name = 'notexample.test'
    expect(evaluatePrivateDns(topology, input).steps[0].code).toBe('no-linked-zone')
  })

  it('fails closed for relevant unknown links and overlapping matching zones, not unrelated links', () => {
    const input = request(), topology = applicationFixture()
    input.configuration.zones.push({ id: 'other-zone', name: 'other.test', recordSetCoverage: 'partial', recordSets: [] })
    input.configuration.links.push({ ...input.configuration.links[0], id: 'other-link', zoneId: 'other-zone', state: 'unknown' })
    expect(evaluatePrivateDns(topology, input).status).toBe('answered')
    input.configuration.zones[1].name = 'app.example.test'
    expect(evaluatePrivateDns(topology, input).steps[0].code).toBe('link-state-unknown')
    input.configuration.links[1].state = 'completed'
    expect(evaluatePrivateDns(topology, input)).toMatchObject({ status: 'not-assessed', rcode: null,
      steps: [{ code: 'zone-selection-not-supported' }] })
  })

  it('preserves an alias chain when the terminal name is authoritatively absent or outside declared private zones', () => {
    const input = request()
    input.name = 'alias.example.test'
    input.configuration.zones[0].recordSets.push({ id: 'alias', name: 'alias', type: 'CNAME', ttl: 60, target: 'absent.example.test' })
    const absent = evaluatePrivateDns(applicationFixture(), input)
    expect(absent).toMatchObject({ status: 'negative', rcode: 'NXDOMAIN', negative: 'nxdomain', answers: [] })
    expect(absent.steps.map((step) => step.code)).toEqual(['cname-followed', 'authoritative-nxdomain'])
    input.configuration.zones[0].recordSets = [{ id: 'alias', name: 'alias', type: 'CNAME', ttl: 60, target: 'public.other.test' }]
    const external = evaluatePrivateDns(applicationFixture(), input)
    expect(external).toMatchObject({ status: 'not-assessed', rcode: null, answers: [] })
    expect(external.steps.map((step) => step.code)).toEqual(['cname-followed', 'no-linked-zone'])
  })

  it('detects canonicalized alias loops without inventing SERVFAIL or a successful partial answer', () => {
    const input = request()
    input.configuration.zones[0].recordSets = [
      { id: 'first', name: 'app', type: 'CNAME', ttl: 60, target: 'NEXT.example.test.' },
      { id: 'second', name: 'next', type: 'CNAME', ttl: 60, target: 'APP.example.test.' },
    ]
    const result = evaluatePrivateDns(applicationFixture(), input)
    expect(result).toMatchObject({ status: 'not-assessed', rcode: null, answers: [] })
    expect(result.steps.map((step) => step.code)).toEqual(['cname-followed', 'cname-followed', 'cname-loop'])
  })

  it('allows exactly the bounded number of CNAME transitions and leaves longer chains unassessed', () => {
    for (const hops of [privateDnsLimits.maxCnameHops, privateDnsLimits.maxCnameHops + 1]) {
      const input = request()
      input.name = 'hop0.example.test'
      input.configuration.zones[0].recordSets = [
        ...Array.from({ length: hops }, (_, index) => ({ id: `alias-${index}`, name: `hop${index}`,
          type: 'CNAME' as const, ttl: 60, target: `hop${index + 1}.example.test` })),
        { id: 'terminal', name: `hop${hops}`, type: 'A', ttl: 300, addresses: ['10.2.1.4'] },
      ]
      const result = evaluatePrivateDns(applicationFixture(), input)
      expect(result.status).toBe(hops === privateDnsLimits.maxCnameHops ? 'answered' : 'not-assessed')
      expect(result.steps.at(-1)?.code).toBe(hops === privateDnsLimits.maxCnameHops ? 'a-answer' : 'cname-limit')
    }
  })
})

describe('private DNS admission', () => {
  it.each([
    { version: 2 }, { type: 'AAAA' }, { cache: 'cached' }, { name: '*.example.test' },
    { name: 'app' }, { forwardingRules: [] },
    { resolver: { owner: { kind: 'vnet', id: 'missing' }, dnsServers: 'azure-provided' } },
    { resolver: { owner: { kind: 'spoke', id: 'original-network' }, dnsServers: 'azure-provided' } },
  ])('rejects unsupported, ambiguous or non-original request data %j', (fields) => {
    expect(() => validatePrivateDnsRequest(applicationFixture(), { ...request(), ...fields })).toThrow()
  })

  it('rejects dangling and duplicate link ownership rather than guessing a zone or network', () => {
    const input = request()
    input.configuration.links[0].zoneId = 'missing'
    expect(() => evaluatePrivateDns(applicationFixture(), input)).toThrow('missing private zone')
    input.configuration.links[0].zoneId = 'original-zone'
    input.configuration.links.push({ ...input.configuration.links[0], id: 'duplicate-binding' })
    expect(() => evaluatePrivateDns(applicationFixture(), input)).toThrow('duplicate link')
  })

  it('rejects conflicting canonical names, apex CNAMEs, unsupported types and unsafe record data', () => {
    const input = request(), original = input.configuration.zones[0].recordSets[0]
    const invalid = [
      [original, { id: 'conflict', name: 'APP.', type: 'CNAME', ttl: 60, target: 'target.example.test' }],
      [{ id: 'apex', name: '@', type: 'CNAME', ttl: 60, target: 'target.example.test' }],
      [{ ...original, type: 'AAAA' }],
      [{ ...original, addresses: ['2001:db8::1'] }],
      [{ ...original, addresses: ['10.02.1.4'] }],
      [{ ...original, addresses: [] }],
      [{ ...original, addresses: ['10.2.1.4', '10.2.1.4'] }],
      [{ ...original, target: 'ignored.example.test' }],
      [{ ...original, ttl: 0 }],
      [{ ...original, name: '*' }],
    ]
    for (const recordSets of invalid) {
      expect(() => evaluatePrivateDns(applicationFixture(), { ...input, configuration: { ...input.configuration,
        zones: [{ ...input.configuration.zones[0], recordSets }] } })).toThrow()
    }
    const unsafe = Object.defineProperty({ ...original }, 'addresses', { enumerable: true, get() { throw new Error('Getter must not run') } })
    expect(() => evaluatePrivateDns(applicationFixture(), { ...input, configuration: { ...input.configuration,
      zones: [{ ...input.configuration.zones[0], recordSets: [unsafe] }] } })).toThrow('unsafe field')
  })

  it('enforces aggregate work bounds even when each zone remains within its own limit', () => {
    const input = request()
    const recordSets = Array.from({ length: privateDnsLimits.maxRecordSetsPerZone }, (_, index) => ({
      id: `record-${index}`, name: `record${index}`, type: 'A' as const, ttl: 60, addresses: ['10.2.1.4'],
    }))
    const zones = Array.from({ length: privateDnsLimits.maxTotalRecordSets / recordSets.length + 1 }, (_, index) => ({
      id: `zone-${index}`, name: `zone${index}.test`, recordSetCoverage: 'complete' as const, recordSets,
    }))
    expect(() => evaluatePrivateDns(applicationFixture(), { ...input, configuration: { ...input.configuration, zones, links: [] } }))
      .toThrow('total record-set limit')
  })
})
