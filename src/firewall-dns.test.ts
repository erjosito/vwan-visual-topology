import { describe, expect, it } from 'vitest'
import { evaluateFirewallDns } from './firewall-dns'
import { parseAzNetTopology } from './azure-net/admission'
import { pruneDeletedPrivateDns, validatePrivateDnsWorkspace } from './dns-workspace-admission'
import { firewallDnsRequest, firewallDnsTopology } from '../tests/fixtures/firewall-dns'

describe('declared Firewall DNS paths', () => {
  it.each(['udp', 'tcp'] as const)('keeps %s answer provenance, original owners and independent route/filter/return witnesses', (protocol) => {
    const topology = parseAzNetTopology(firewallDnsTopology()), before = structuredClone(topology)
    const result = evaluateFirewallDns(topology, { ...firewallDnsRequest(), protocol })
    expect(result.status).toBe('configured')
    expect(result).toMatchObject({ answers: ['10.93.1.8'], ttl: 300, rcode: 'NOERROR', provenance: 'declared-configuration', availability: 'not-assessed' })
    expect(result.clientConnection?.outcome).toBe('satisfied')
    expect(result.upstreams[0]).toMatchObject({ resolverId: 'original-resolver', owner: { kind: 'vnet', id: 'backend' },
      responseId: 'original-answer', connection: { outcome: 'satisfied' } })
    expect(result.upstreams[0].connection?.returnVariants).toHaveLength(59)
    expect(result.upstreams[0].connection?.forward.tuple?.protocol).toBe(protocol)
    expect(result.upstreams[0].connection?.nsg.forward.checks.some((entry) => entry.uncertainty?.sourceAddressPrefixes?.[0] === '10.92.1.0/26')).toBe(true)
    expect(topology).toEqual(before)
  })
  it('retains independently traceable upstream evidence when proxy or client configuration fails', () => {
    const topology = firewallDnsTopology(), policy = topology.inventory!.firewallPolicies![0]
    policy.dnsProxy.enabled = false
    let result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.status).toBe('blocked')
    expect(result.codes).toContain('proxy-disabled')
    expect(result.upstreams[0].connection?.outcome).toBe('satisfied')
    expect(result.rcode).toBeNull()
    policy.dnsProxy.enabled = true
    topology.application!.privateDns!.clients[0].servers = ['10.93.1.4']
    result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.codes).toContain('wrong-client-dns')
    expect(result.status).toBe('blocked')
  })
  it('does not infer applied guest DNS, custom server addresses or migrated policy defaults', () => {
    const topology = firewallDnsTopology()
    expect(evaluateFirewallDns(topology, { ...firewallDnsRequest(), clientUsesVnetDns: 'unknown' }).status).toBe('not-assessed')
    delete topology.application!.privateDns!.clients[0].servers
    expect(evaluateFirewallDns(topology, firewallDnsRequest()).codes).toContain('client-dns-unknown')
    topology.inventory!.firewallPolicies![0].dnsProxy = { enabled: 'unknown', configuration: 'unknown', servers: [] }
    expect(evaluateFirewallDns(topology, firewallDnsRequest()).codes).toContain('settings-unknown')
  })
  it.each(['nxdomain', 'nodata'] as const)('preserves authoritative %s without asserting a positive answer', (kind) => {
    const topology = firewallDnsTopology()
    topology.application!.privateDns!.resolvers![0].responses[0].response = { kind, authoritative: true, ttl: 60 }
    expect(evaluateFirewallDns(topology, firewallDnsRequest())).toMatchObject({
      status: 'negative', rcode: kind === 'nxdomain' ? 'NXDOMAIN' : 'NOERROR', answers: [], ttl: 60,
    })
  })
  it('distinguishes missing and unknown response evidence from authoritative negatives', () => {
    const topology = firewallDnsTopology()
    topology.application!.privateDns!.resolvers![0].responses[0].response = { kind: 'unknown' }
    expect(evaluateFirewallDns(topology, firewallDnsRequest())).toMatchObject({ status: 'not-assessed', rcode: null, codes: ['unknown-answer'] })
    topology.application!.privateDns!.resolvers![0].responses = []
    expect(evaluateFirewallDns(topology, firewallDnsRequest()).codes).toContain('missing-answer')
  })
  it('retains declared positive evidence when filtering blocks the upstream and never calls it delivered', () => {
    const topology = firewallDnsTopology()
    topology.inventory!.networkSecurityGroups![0].rules[0].action = 'deny'
    const result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.status).toBe('blocked')
    expect(result.answers).toEqual([])
    expect(result.rcode).toBeNull()
    expect(result.upstreams[0].response?.kind).toBe('answered')
    expect(result.upstreams[0].connection?.reply.session).toBeUndefined()
    expect(result.clientConnection?.outcome).toBe('satisfied')
  })
  it('evaluates UDP and TCP separately without fallback', () => {
    const topology = firewallDnsTopology()
    topology.inventory!.networkSecurityGroups![0].rules[0].protocol = 'tcp'
    expect(evaluateFirewallDns(topology, firewallDnsRequest()).status).toBe('blocked')
    expect(evaluateFirewallDns(topology, { ...firewallDnsRequest(), protocol: 'tcp' }).status).toBe('configured')
  })
  it('keeps upstream diagnosis independent of a client-route failure', () => {
    const topology = firewallDnsTopology()
    topology.vnetPeerings = topology.vnetPeerings.filter((entry) => entry.id !== 'proxy-client')
    const result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.status).toBe('blocked')
    expect(result.clientConnection?.outcome).toBe('violated')
    expect(result.upstreams[0].connection?.outcome).toBe('satisfied')
    expect(result.rcode).toBeNull()
  })
  it('does not infer an upstream from a zone link or an application backend binding', () => {
    const topology = firewallDnsTopology()
    delete topology.application!.privateDns!.resolvers
    topology.application!.privateDns!.configuration = { version: 1, coverage: 'complete',
      zones: [{ id: 'zone', name: 'example.test', recordSetCoverage: 'complete',
        recordSets: [{ id: 'a', name: 'app', type: 'A', addresses: ['10.93.1.8'], ttl: 300 }] }],
      links: [{ id: 'link', zoneId: 'zone', owner: { kind: 'vnet', id: 'proxy' }, state: 'completed', resolutionPolicy: 'Default' }] }
    const result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(topology.inventory!.firewallPolicies![0].dnsBindings).toHaveLength(1)
    expect(result.status).toBe('not-assessed')
    expect(result.upstreams[0]).toMatchObject({ resolverId: null, response: null, code: 'unsupported-upstream' })
  })
  it('recognizes self and explicit back-to-Firewall loops without inventing SERVFAIL', () => {
    const topology = firewallDnsTopology(), request = firewallDnsRequest()
    topology.application!.privateDns!.resolvers![0].responses[0].response = { kind: 'forward', applianceId: 'firewall' }
    expect(evaluateFirewallDns(topology, request)).toMatchObject({ status: 'loop', rcode: null,
      upstreams: [{ loop: ['firewall', 'original-resolver', 'firewall'] }] })
    topology.inventory!.firewallPolicies![0].dnsProxy.servers = ['10.92.1.4']
    expect(evaluateFirewallDns(topology, request)).toMatchObject({ status: 'loop', upstreams: [{ loop: ['firewall', 'firewall'] }] })
  })
  it('keeps all multiple-server evidence without selecting a resolver or aggregate answer', () => {
    const topology = firewallDnsTopology()
    topology.inventory!.firewallPolicies![0].dnsProxy.servers.push('10.93.1.9')
    const result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.status).toBe('not-assessed')
    expect(result.rcode).toBeNull()
    expect(result.answers).toEqual([])
    expect(result.upstreams.map((entry) => entry.code)).toEqual(['declared-answer', 'unsupported-upstream'])
    expect(result.codes).toContain('multiple-upstreams')
  })
  it.each([[], ['8.8.8.8'], ['168.63.129.16'], ['192.168.10.4']].map((servers) => ({ servers })))('leaves unowned or platform upstream $servers unassessed', ({ servers }) => {
    const topology = firewallDnsTopology()
    topology.inventory!.firewallPolicies![0].dnsProxy.servers = servers
    expect(evaluateFirewallDns(topology, firewallDnsRequest()).status).toBe('not-assessed')
  })
  it('compares only explicitly supplied client/Firewall answers and does not change application bindings', () => {
    const topology = firewallDnsTopology(), before = structuredClone(topology)
    const result = evaluateFirewallDns(topology, { ...firewallDnsRequest(), comparison: { client: ['10.93.1.8'], firewall: ['10.93.1.9'] } })
    expect(result.comparison?.outcome).toBe('different')
    expect(result.answers).toEqual(['10.93.1.8'])
    expect(topology).toEqual(before)
  })
  it('requires independently reachable instance returns rather than a VIP-only witness', () => {
    const topology = firewallDnsTopology()
    topology.udrTables.push({ id: 'return-blackhole', name: 'Instance return drop', disableBgpRoutePropagation: false,
      routes: [{ id: 'bad-instance', name: 'One unreachable instance', prefix: '10.92.1.5/32', nextHopType: 'None', enabled: true }] })
    topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId = 'return-blackhole'
    const result = evaluateFirewallDns(topology, firewallDnsRequest())
    expect(result.status).toBe('not-assessed')
    expect(result.upstreams[0].connection?.reply.routing).toBe('not-assessed')
    expect(result.upstreams[0].connection?.returnVariants.some((entry) => entry.routing === 'unreachable')).toBe(true)
  })
  it('prunes deleted original resolver allocations and retains legacy documents without migration', () => {
    const previous = firewallDnsTopology(), next = structuredClone(previous)
    next.inventory!.nics = next.inventory!.nics.filter((entry) => entry.id !== 'backend-nic')
    pruneDeletedPrivateDns(next, previous)
    expect(next.application!.privateDns!.resolvers).toEqual([])
    const legacy = { ...previous.application!.privateDns! }
    delete legacy.resolvers
    expect(validatePrivateDnsWorkspace(previous, legacy).resolvers).toBeUndefined()
  })
  it('prunes forwarding evidence when the original Firewall is replaced by another appliance kind', () => {
    const previous = firewallDnsTopology()
    previous.application!.privateDns!.resolvers![0].responses[0].response = { kind: 'forward', applianceId: 'firewall' }
    const next = structuredClone(previous)
    next.vnets.find((entry) => entry.id === 'proxy')!.appliances[0].kind = 'nva-vm'
    pruneDeletedPrivateDns(next, previous)
    expect(next.application!.privateDns!.resolvers![0].responses).toEqual([])
  })
  it('rejects duplicate names, dangling original endpoints, nonauthoritative negatives and invalid IP evidence', () => {
    const topology = firewallDnsTopology(), saved = topology.application!.privateDns!
    const duplicate = structuredClone(saved)
    duplicate.resolvers![0].responses.push({ ...duplicate.resolvers![0].responses[0], id: 'other' })
    expect(() => validatePrivateDnsWorkspace(topology, duplicate)).toThrow(/duplicate/)
    const dangling = structuredClone(saved); dangling.resolvers![0].endpoint.nicId = 'invented'
    expect(() => validatePrivateDnsWorkspace(topology, dangling)).toThrow(/original resolver/)
    const bad = JSON.parse(JSON.stringify(saved))
    bad.resolvers[0].responses[0].response = { kind: 'nxdomain', authoritative: false, ttl: 300 }
    expect(() => validatePrivateDnsWorkspace(topology, bad)).toThrow(/authoritative/)
    bad.resolvers[0].responses[0].response = { kind: 'answered', addresses: ['not-an-ip'], ttl: 300 }
    expect(() => validatePrivateDnsWorkspace(topology, bad)).toThrow(/IPv4/)
  })
})
