import { list, object, text } from './application-admission'
import { privateDnsChoice as choice, privateDnsFail as fail, privateDnsName, validatePrivateDnsConfiguration, validatePrivateDnsOwner } from './dns-admission'
import type { PrivateDnsConfiguration } from './dns-admission'
import { evaluatePrivateDns } from './private-dns'
import type { PrivateDnsResult, PrivateDnsStep } from './private-dns'
import { ownsInventoryAddress, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology } from './inventory'

export interface PrivateResolverRequest {
  version: 1
  name: string
  type: 'A'
  cache: 'fresh'
  source: { kind: 'vnet'; owner: InventoryOwner; dnsServers: 'azure-provided' | 'custom' | 'unknown' }
    | { kind: 'site'; siteId: string; inboundEndpointId: string }
  configuration: PrivateDnsConfiguration
  forwarding: {
    coverage: 'complete' | 'partial'
    inboundEndpoints: { id: string; owner: InventoryOwner; subnetId: string; address: string; state: 'succeeded' | 'unknown' }[]
    rulesets: { id: string; outboundEndpoint: { id: string; owner: InventoryOwner; subnetId: string; state: 'succeeded' | 'unknown' }
      links: { owner: InventoryOwner; state: 'completed' | 'unknown' }[]
      rules: { id: string; domain: string; state: 'enabled' | 'disabled' | 'unknown'; target: { kind: 'inbound'; endpointId: string } | { kind: 'external'; address: string } }[] }[]
  }
}

export interface PrivateResolverResult {
  version: 1
  name: string
  source: PrivateResolverRequest['source']
  status: 'answered' | 'negative' | 'not-assessed'
  rcode: 'NOERROR' | 'NXDOMAIN' | null
  negative: 'nxdomain' | 'nodata' | null
  answers: PrivateDnsResult['answers']
  steps: ({ kind: 'forward'; owner: InventoryOwner; rulesetId: string; ruleId: string; endpointId: string | null;
    target: PrivateResolverRequest['forwarding']['rulesets'][number]['rules'][number]['target']; name: string }
    | { kind: 'inbound'; owner: InventoryOwner; endpointId: string; name: string }
    | { kind: 'zone'; owner: InventoryOwner; evidence: PrivateDnsStep }
    | { kind: 'unknown'; reason: string; name: string })[]
  transport: 'not-assessed'
  availability: 'not-assessed'
  limitations: string[]
}

export function validatePrivateResolverRequest(topology: InventoryTopology, value: unknown): PrivateResolverRequest {
  const input = object(value, ['version', 'name', 'type', 'cache', 'source', 'configuration', 'forwarding'])
  if (input.version !== 1 || input.type !== 'A' || input.cache !== 'fresh' || topology.version !== 2) return fail('Private Resolver requires a native v2 fresh A query')
  const sourceValue = object(input.source, ['kind', 'owner', 'dnsServers', 'siteId', 'inboundEndpointId'])
  let source: PrivateResolverRequest['source']
  if (sourceValue.kind === 'vnet') {
    object(sourceValue, ['kind', 'owner', 'dnsServers'])
    source = { kind: 'vnet', owner: validatePrivateDnsOwner(topology, sourceValue.owner),
      dnsServers: choice(sourceValue.dnsServers, ['azure-provided', 'custom', 'unknown'] as const) }
  } else if (sourceValue.kind === 'site') {
    object(sourceValue, ['kind', 'siteId', 'inboundEndpointId'])
    const siteId = text(sourceValue.siteId), inboundEndpointId = text(sourceValue.inboundEndpointId)
    if (!topology.sites.some((site) => site.id === siteId)) fail('missing original DNS source site')
    source = { kind: 'site', siteId, inboundEndpointId }
  } else return fail('Private Resolver source must be an original VNet or site')
  const forwarding = object(input.forwarding, ['coverage', 'inboundEndpoints', 'rulesets'])
  const endpointIds = new Set<string>()
  const inboundEndpoints = list(forwarding.inboundEndpoints, 32).map((value) => {
    const entry = object(value, ['id', 'owner', 'subnetId', 'address', 'state'])
    const id = text(entry.id), owner = validatePrivateDnsOwner(topology, entry.owner), subnetId = text(entry.subnetId), address = text(entry.address)
    if (endpointIds.has(id) || !ownsInventoryAddress(topology, owner, subnetId, address)) fail('inbound endpoint requires a unique ID and an owned subnet IPv4 address')
    endpointIds.add(id)
    return { id, owner, subnetId, address, state: choice(entry.state, ['succeeded', 'unknown'] as const) }
  })
  if (source.kind === 'site' && !endpointIds.has(source.inboundEndpointId)) fail('site query requires an original inbound endpoint')
  const rulesetIds = new Set<string>(), outboundIds = new Set<string>()
  const rulesets = list(forwarding.rulesets, 32).map((value) => {
    const entry = object(value, ['id', 'outboundEndpoint', 'links', 'rules']), id = text(entry.id)
    if (rulesetIds.has(id)) fail('duplicate forwarding ruleset ID')
    rulesetIds.add(id)
    const outbound = object(entry.outboundEndpoint, ['id', 'owner', 'subnetId', 'state'])
    const outboundEndpoint = { id: text(outbound.id), owner: validatePrivateDnsOwner(topology, outbound.owner),
      subnetId: text(outbound.subnetId), state: choice(outbound.state, ['succeeded', 'unknown'] as const) }
    if (outboundIds.has(outboundEndpoint.id) || !topology.vnets.some((vnet) => vnet.id === outboundEndpoint.owner.id
      && vnet.subnets.some((subnet) => subnet.id === outboundEndpoint.subnetId))) fail('outbound endpoint requires a unique ID and owned subnet')
    outboundIds.add(outboundEndpoint.id)
    const linkIds = new Set<string>()
    const links = list(entry.links, 128).map((value) => {
      const link = object(value, ['owner', 'state']), owner = validatePrivateDnsOwner(topology, link.owner), key = JSON.stringify(owner)
      if (linkIds.has(key)) fail('duplicate forwarding ruleset VNet link')
      linkIds.add(key)
      return { owner, state: choice(link.state, ['completed', 'unknown'] as const) }
    })
    const ruleIds = new Set<string>(), domains = new Set<string>()
    const rules = list(entry.rules, 128).map((value): PrivateResolverRequest['forwarding']['rulesets'][number]['rules'][number] => {
      const rule = object(value, ['id', 'domain', 'state', 'target']), id = text(rule.id)
      const domain = rule.domain === '.' ? '.' : privateDnsName(rule.domain)
      if (ruleIds.has(id) || domains.has(domain)) fail('duplicate forwarding rule ID or domain')
      ruleIds.add(id); domains.add(domain)
      const target = object(rule.target, ['kind', 'endpointId', 'address'])
      let destination: PrivateResolverRequest['forwarding']['rulesets'][number]['rules'][number]['target']
      if (target.kind === 'inbound') {
        object(target, ['kind', 'endpointId'])
        const endpointId = text(target.endpointId)
        if (!endpointIds.has(endpointId)) fail('forwarding rule references missing inbound endpoint')
        destination = { kind: 'inbound', endpointId }
      } else if (target.kind === 'external') {
        object(target, ['kind', 'address'])
        const address = text(target.address)
        const octets = address.split('.')
        if (octets.length !== 4 || octets.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) || address === '168.63.129.16') fail('forwarding target requires a supported IPv4 address')
        destination = { kind: 'external', address }
      } else return fail('unsupported forwarding destination')
      return { id, domain, state: choice(rule.state, ['enabled', 'disabled', 'unknown'] as const), target: destination }
    })
    return { id, outboundEndpoint, links, rules }
  })
  return { version: 1, name: privateDnsName(input.name), type: 'A', cache: 'fresh', source,
    configuration: validatePrivateDnsConfiguration(topology, input.configuration),
    forwarding: { coverage: choice(forwarding.coverage, ['complete', 'partial'] as const), inboundEndpoints, rulesets } }
}

export function evaluatePrivateResolver(topology: InventoryTopology, input: unknown): PrivateResolverResult {
  const request = validatePrivateResolverRequest(topology, input)
  const result: PrivateResolverResult = { version: 1, name: request.name, source: request.source, status: 'not-assessed', rcode: null, negative: null, answers: [], steps: [],
    transport: 'not-assessed', availability: 'not-assessed',
    limitations: ['Conditional DNS configuration only: endpoint delegation, IP allocation, DNS transport, routing, filtering, retries, public recursion, cache and live delivery are not assessed.'] }
  const unknown = (name: string, reason: string) => { result.steps.push({ kind: 'unknown', name, reason }) }
  if (request.forwarding.coverage !== 'complete') { unknown(request.name, 'Forwarding inventory is incomplete.'); return result }
  const endpoints = request.forwarding.inboundEndpoints
  const sourceEndpointId = request.source.kind === 'site' ? request.source.inboundEndpointId : undefined
  const sourceEndpoint = sourceEndpointId ? endpoints.find((entry) => entry.id === sourceEndpointId) : undefined
  if (request.source.kind === 'vnet' && request.source.dnsServers !== 'azure-provided') {
    unknown(request.name, 'Custom or unknown VNet DNS is not automatically directed to Azure DNS.'); return result
  }
  if (sourceEndpoint?.state === 'unknown') { unknown(request.name, 'Inbound endpoint provisioning is unknown.'); return result }
  if (sourceEndpoint) result.steps.push({ kind: 'inbound', endpointId: sourceEndpoint.id, owner: sourceEndpoint.owner, name: request.name })
  const initialOwner = request.source.kind === 'vnet' ? request.source.owner : sourceEndpoint!.owner
  const seen = new Set<string>()
  const resolve = (owner: InventoryOwner, name: string, depth: number): void => {
    const key = JSON.stringify([owner.kind, owner.id, name])
    if (seen.has(key)) { unknown(name, 'Forwarding or CNAME loop detected; no response code is inferred.'); return }
    if (depth > 32) { unknown(name, 'Forwarding hop limit exceeded.'); return }
    seen.add(key)
    const linked = request.forwarding.rulesets.filter((ruleset) => ruleset.links.some((link) => sameInventoryOwner(link.owner, owner)))
    if (linked.some((ruleset) => ruleset.links.some((link) => sameInventoryOwner(link.owner, owner) && link.state === 'unknown'))) {
      unknown(name, 'Forwarding ruleset link state is unknown.'); return
    }
    if (linked.length > 1) { unknown(name, 'Multiple linked forwarding rulesets are outside this slice.'); return }
    const ruleset = linked[0]
    const matching = ruleset?.rules.filter((rule) => rule.state !== 'disabled' && (rule.domain === '.' || name === rule.domain || name.endsWith(`.${rule.domain}`)))
      .sort((a, b) => b.domain.length - a.domain.length) ?? []
    const rule = matching[0]
    if (rule) {
      if (rule.state === 'unknown' || ruleset.outboundEndpoint.state === 'unknown') { unknown(name, 'Forwarding rule or outbound endpoint state is unknown.'); return }
      if (topology.version !== 2) { unknown(name, 'Native VNet region is unavailable.'); return }
      const sourceRegion = topology.vnets.find((vnet) => vnet.id === owner.id)?.region
      const outboundRegion = topology.vnets.find((vnet) => vnet.id === ruleset.outboundEndpoint.owner.id)?.region
      if (!sourceRegion || !outboundRegion || [sourceRegion, outboundRegion].some((region) => region.toLowerCase() === 'unknown')
        || sourceRegion.toLowerCase() !== outboundRegion.toLowerCase()) {
        unknown(name, 'Forwarding ruleset link region is missing or differs from its outbound endpoint.'); return
      }
      if (rule.domain === '.') { unknown(name, 'Wildcard forwarding has Azure-reserved namespace exceptions outside this slice.'); return }
      const targetId = rule.target.kind === 'inbound' ? rule.target.endpointId : undefined
      const target = targetId ? endpoints.find((endpoint) => endpoint.id === targetId) : undefined
      result.steps.push({ kind: 'forward', owner, rulesetId: ruleset.id, ruleId: rule.id, endpointId: target?.id ?? null, target: rule.target, name })
      if (!target) { unknown(name, 'External DNS server response and transport are not assessed.'); return }
      if (target.state === 'unknown') { unknown(name, 'Inbound endpoint provisioning is unknown.'); return }
      result.steps.push({ kind: 'inbound', endpointId: target.id, owner: target.owner, name })
      resolve(target.owner, name, depth + 1)
      return
    }
    const local = evaluatePrivateDns(topology, { version: 1, name, type: 'A', cache: 'fresh', resolver: { owner, dnsServers: 'azure-provided' }, configuration: request.configuration })
    for (const [index, step] of local.steps.entries()) {
      if (index && step.name !== name && ruleset?.rules.some((candidate) => candidate.state !== 'disabled'
        && (candidate.domain === '.' || step.name === candidate.domain || step.name.endsWith(`.${candidate.domain}`)))) {
        resolve(owner, step.name, depth + 1)
        return
      }
      result.steps.push({ kind: 'zone', owner, evidence: step })
    }
    result.status = local.status
    result.rcode = local.rcode
    result.negative = local.negative
    result.answers = local.answers
  }
  resolve(initialOwner, request.name, 0)
  return result
}
