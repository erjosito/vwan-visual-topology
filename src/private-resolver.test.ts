import { describe, expect, it } from 'vitest'
import { applicationFixture } from '../tests/fixtures/application'
import { evaluatePrivateResolver, type PrivateResolverRequest } from './private-resolver'
import { executePlatform, validateRequest } from './platform/service'
import { validatePlatformResult } from './platform/result'

const hub = { kind: 'vnet' as const, id: 'original-network' }
const spoke = { kind: 'vnet' as const, id: 'spoke' }
function fixture() {
  const topology = applicationFixture()
  topology.vnets[0].subnets.push({ id: 'inbound', name: 'Inbound', prefix: '10.1.3.0/28' },
    { id: 'outbound', name: 'Outbound', prefix: '10.1.4.0/28' })
  topology.vnets.push({ id: 'spoke', name: 'Spoke', region: 'westeurope', role: 'standalone', prefixes: ['10.2.0.0/16'],
    subnets: [{ id: 'spoke-subnet', name: 'Spoke', prefix: '10.2.1.0/24' }], gateways: [], appliances: [], x: 400, y: 200 })
  topology.sites.push({ id: 'site', name: 'Site', asn: 65001, prefixes: ['10.3.0.0/16'] })
  const request: PrivateResolverRequest = {
    version: 1, name: 'APP.Example.test.', type: 'A', cache: 'fresh',
    source: { kind: 'vnet', owner: spoke, dnsServers: 'azure-provided' },
    configuration: { version: 1, coverage: 'complete',
      zones: [{ id: 'zone', name: 'example.test', recordSetCoverage: 'complete',
        recordSets: [{ id: 'app', name: 'app', type: 'A', ttl: 300, addresses: ['10.1.1.4'] }] }],
      links: [{ id: 'zone-link', zoneId: 'zone', owner: hub, state: 'completed', resolutionPolicy: 'Default' }] },
    forwarding: { coverage: 'complete', inboundEndpoints: [{ id: 'inbound-id', owner: hub, subnetId: 'inbound',
      address: '10.1.3.4', state: 'succeeded' }],
    rulesets: [{ id: 'ruleset', outboundEndpoint: { id: 'outbound-id', owner: hub, subnetId: 'outbound', state: 'succeeded' },
      links: [{ owner: spoke, state: 'completed' }],
      rules: [{ id: 'private-zone', domain: 'example.test', state: 'enabled', target: { kind: 'inbound', endpointId: 'inbound-id' } }] }] },
  }
  return { topology, request }
}

describe('Private Resolver configuration', () => {
  it('resolves through an explicit ruleset link without peering, conditional on unassessed transport', () => {
    const { topology, request } = fixture(), before = structuredClone({ topology, request })
    const result = evaluatePrivateResolver(topology, request)
    expect(result).toMatchObject({ status: 'answered', name: 'app.example.test', transport: 'not-assessed', availability: 'not-assessed',
      answers: [{ address: '10.1.1.4', zoneId: 'zone', recordSetId: 'app' }],
      steps: [{ kind: 'forward', owner: spoke, rulesetId: 'ruleset', ruleId: 'private-zone', endpointId: 'inbound-id' },
        { kind: 'inbound', endpointId: 'inbound-id', owner: hub },
        { kind: 'zone', owner: hub, evidence: { code: 'a-answer', linkId: 'zone-link' } }] })
    expect({ topology, request }).toEqual(before)
  })

  it('uses the inbound endpoint VNet for explicitly directed site queries and preserves authoritative negatives', () => {
    const { topology, request } = fixture()
    request.source = { kind: 'site', siteId: 'site', inboundEndpointId: 'inbound-id' }
    request.name = 'missing.example.test'
    expect(evaluatePrivateResolver(topology, request)).toMatchObject({ status: 'negative', rcode: 'NXDOMAIN', negative: 'nxdomain',
      transport: 'not-assessed', steps: [{ kind: 'inbound', endpointId: 'inbound-id' },
        { kind: 'zone', owner: hub, evidence: { code: 'authoritative-nxdomain' } }] })
    request.configuration.zones[0].recordSetCoverage = 'partial'
    expect(evaluatePrivateResolver(topology, request).status).toBe('not-assessed')
  })

  it('detects inbound forwarding loops and never uses an unavailable zone link as an answer', () => {
    const { topology, request } = fixture()
    request.forwarding.rulesets[0].links.push({ owner: hub, state: 'completed' })
    expect(evaluatePrivateResolver(topology, request)).toMatchObject({ status: 'not-assessed', answers: [],
      steps: [{ kind: 'forward' }, { kind: 'inbound' }, { kind: 'forward' }, { kind: 'inbound' },
        { kind: 'unknown', reason: expect.stringContaining('loop') }] })
    request.forwarding.rulesets[0].links.pop()
    request.configuration.links = []
    expect(evaluatePrivateResolver(topology, request)).toMatchObject({ status: 'not-assessed', answers: [],
      steps: [{ kind: 'forward' }, { kind: 'inbound' }, { kind: 'zone', evidence: { code: 'no-linked-zone' } }] })
  })

  it('uses the most specific rule and follows forwarding again after a CNAME', () => {
    const { topology, request } = fixture()
    request.name = 'alias.example.test'
    request.configuration.zones[0].recordSets.push({ id: 'alias', name: 'alias', type: 'CNAME', ttl: 60, target: 'external.other.test' })
    request.forwarding.rulesets[0].rules.push({ id: 'other', domain: 'other.test', state: 'enabled', target: { kind: 'external', address: '10.9.0.4' } })
    request.forwarding.rulesets[0].links.push({ owner: hub, state: 'completed' })
    request.forwarding.rulesets[0].rules[0].state = 'disabled'
    request.configuration.links.push({ ...request.configuration.links[0], id: 'spoke-link', owner: spoke })
    const result = evaluatePrivateResolver(topology, request)
    expect(result).toMatchObject({ status: 'not-assessed', answers: [],
      steps: [{ kind: 'zone', evidence: { code: 'cname-followed' } }, { kind: 'forward', ruleId: 'other' },
        { kind: 'unknown', reason: expect.stringContaining('External') }] })
    request.name = 'app.example.test'
    request.forwarding.rulesets[0].rules.push({ id: 'specific', domain: 'app.example.test', state: 'enabled',
      target: { kind: 'external', address: '10.9.0.5' } })
    expect(evaluatePrivateResolver(topology, request).steps[0]).toMatchObject({ kind: 'forward', ruleId: 'specific' })
  })

  it('fails closed for unknown settings and missing original endpoint ownership', () => {
    const { topology, request } = fixture()
    request.forwarding.rulesets[0].rules[0].state = 'unknown'
    expect(evaluatePrivateResolver(topology, request).status).toBe('not-assessed')
    request.forwarding.rulesets[0].rules[0].state = 'enabled'
    request.forwarding.coverage = 'partial'
    expect(evaluatePrivateResolver(topology, request).steps[0]).toMatchObject({ kind: 'unknown' })
    request.forwarding.coverage = 'complete'
    request.forwarding.inboundEndpoints[0].address = '10.9.0.4'
    expect(() => evaluatePrivateResolver(topology, request)).toThrow('owned subnet')
  })

  it('does not infer a cross-region ruleset link or wildcard forwarding', () => {
    const { topology, request } = fixture()
    topology.vnets[1].region = 'eastus'
    expect(evaluatePrivateResolver(topology, request)).toMatchObject({ status: 'not-assessed',
      steps: [{ kind: 'unknown', reason: expect.stringContaining('region') }] })
    topology.vnets[1].region = 'westeurope'
    request.forwarding.rulesets[0].rules[0].domain = '.'
    expect(evaluatePrivateResolver(topology, request)).toMatchObject({ status: 'not-assessed',
      steps: [{ kind: 'unknown', reason: expect.stringContaining('Wildcard') }] })
  })

  it('exposes bounded evidence in a separate platform request', () => {
    const { topology, request } = fixture()
    const input = { contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology }, privateResolver: request }
    const admitted = validateRequest(input), result = executePlatform(input)
    expect(result).toMatchObject({ status: 'not assessed', privateResolver: { status: 'answered', transport: 'not-assessed' } })
    expect(validatePlatformResult(result, admitted)).toEqual(result)
    expect(executePlatform({ ...input, packet: {} }).status).toBe('invalid')
  })
})
