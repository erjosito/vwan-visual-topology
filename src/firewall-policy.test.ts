import { describe, expect, it } from 'vitest'
import { applicationFirewallRequest, applicationFirewallTopology, applicationFirewallTransparentRequest, applicationFirewallTransparentTopology } from '../tests/fixtures/application-firewall'
import { applicationHttpFirewallRequest, applicationHttpFirewallTopology } from '../tests/fixtures/application-http-firewall'
import { evaluateApplication } from './application'
import { parseAzNetTopology } from './azure-net/admission'
import { tracePacket, type FiveTuple } from './packet-flow'
import { matchFirewallNetworkRule, resolveFirewallPolicy, resolveFirewallPolicyTopology, type FirewallPolicy } from './firewall-policy'
import { attachFirewallPolicy, cloneFirewallPolicy, createFirewallPolicy, detachFirewallPolicy, migrateFirewallPolicy } from './firewall-policy-edit'
import { discoverSchema } from '../platform/schemas'

function declared(topology = applicationFirewallTopology()) {
  const next = migrateFirewallPolicy(topology, 'firewall')
  const policy = resolveFirewallPolicy(next, 'firewall')!
  policy.dnsProxy = { enabled: true, servers: ['10.93.1.4'], configuration: 'complete' }
  return { topology: next, policy }
}
const tuple: FiveTuple = { protocol: 'tcp', sourceAddress: '100.64.1.4', destinationAddress: '10.93.1.4', sourcePort: 49152, destinationPort: 443 }
const network = (id: string, priority: number, action: 'allow' | 'deny' = 'allow'): FirewallPolicy['collections'][number] => ({
  id, groupId: `group-${id}`, groupPriority: priority, priority, type: 'network', action,
  rules: [{ id: `${id}-rule`, sourcePrefixes: ['0.0.0.0/0'], destinationPrefixes: ['10.93.1.0/24'], destinationPorts: [443], protocol: 'tcp' }],
})

describe('canonical Azure Firewall Policies', () => {
  it('preserves new control declarations, rule TLS and explicit exclusions through migration, clone and JSON', () => {
    const legacy = applicationFirewallTopology(), controls = legacy.application!.services[0].firewallProxy!
    controls.sku = 'Premium'; controls.tlsInspection = 'enabled'; controls.idps = 'alert'; controls.threatIntelligence = 'deny'
    controls.assessment = { threatIntelligenceAllowlist: 'none', idpsBypass: 'unknown' }
    const collection = controls.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application rules')
    collection.rules[0].terminateTls = true
    const { topology, policy } = declared(legacy)
    expect(policy).toMatchObject({ tlsInspection: 'enabled', idps: 'alert', threatIntelligence: 'deny', assessment: controls.assessment })
    const copy = cloneFirewallPolicy(topology, policy.id, 'copy', 'Copy')
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(copy)))).toEqual(copy)
    expect(resolveFirewallPolicyTopology(copy).application!.services[0].firewallProxy).toMatchObject({
      assessment: controls.assessment, collections: controls.collections, tlsInspection: 'enabled',
    })
    expect(copy.inventory!.firewallPolicies![1]).toEqual({ ...policy, id: 'copy', name: 'Copy' })
  })

  it.each(['tlsInspection', 'idps', 'threatIntelligence'] as const)('keeps projected DNAT rules unknown for non-off %s', field => {
    const { topology, policy } = declared(applicationHttpFirewallTopology('dnat'))
    policy.sku = 'Premium'
    if (field === 'tlsInspection') policy.tlsInspection = 'enabled'
    else policy[field] = 'deny'
    expect(resolveFirewallPolicyTopology(topology).inventory!.routerDnatPolicies![0].rulesStatus).toBe('unknown')
    const result = evaluateApplication(topology, applicationHttpFirewallRequest())
    expect(result.configuration).not.toBe('satisfied')
    expect(result.decisions.find(decision => decision.kind === 'firewall-stage')!.outcome).not.toBe('satisfied')
  })

  it('clones all saved policy controls and scoped rule identities independently without copying attachments or resources', () => {
    const { topology, policy } = declared(applicationHttpFirewallTopology('dnat'))
    const application = applicationFirewallTopology().application!.services[0].firewallProxy!.collections[0]
    policy.collections.push({ ...application, groupId: 'application-group', groupPriority: 300 })
    policy.snat.privateRanges = ['IANAPrivateRanges', '192.0.2.0/24']
    const original = structuredClone(topology)
    const cloned = cloneFirewallPolicy(topology, policy.id, 'independent-copy', 'Independent copy')
    const copy = cloned.inventory!.firewallPolicies![1]
    expect(copy).toEqual({ ...policy, id: 'independent-copy', name: 'Independent copy' })
    expect(cloned).toEqual({ ...original, inventory: { ...original.inventory, firewallPolicies: [policy, copy] } })
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(cloned)))).toEqual(cloned)
    expect(resolveFirewallPolicy(cloned, 'firewall')!.id).toBe(policy.id)
    copy.collections[0].rules[0].sourcePrefixes.push('192.0.2.0/24')
    copy.dnsBindings[0].host = 'copy.example.test'
    copy.dnsProxy.servers.push('10.93.1.5')
    copy.snat.privateRanges!.push('198.51.100.0/24')
    expect(cloned.inventory!.firewallPolicies![0]).toEqual(policy)
    cloned.inventory!.firewallPolicies![0].explicitProxy.httpPort = 9999
    expect(copy.explicitProxy.httpPort).toBe(policy.explicitProxy.httpPort)
    expect(topology).toEqual(original)
  })

  it('retains unknown controls when cloning and only uses the copy after explicit attachment', () => {
    const { topology, policy } = declared()
    policy.parentPolicy = 'unknown'; policy.configuration = 'unknown'; policy.idps = 'unknown'
    policy.dnsProxy = { enabled: 'unknown', configuration: 'unknown', servers: [] }
    policy.snat.configuration = 'unknown'
    const cloned = cloneFirewallPolicy(topology, policy.id, 'unknown-copy', 'Unknown copy')
    expect(cloned.inventory!.firewallPolicies![1]).toEqual({ ...policy, id: 'unknown-copy', name: 'Unknown copy' })
    expect(cloned.inventory!.firewallPolicyAttachments).toEqual(topology.inventory!.firewallPolicyAttachments)
    const attached = attachFirewallPolicy(cloned, 'firewall', 'unknown-copy')
    expect(resolveFirewallPolicy(attached, 'firewall')!.id).toBe('unknown-copy')
    expect(evaluateApplication(attached, applicationFirewallRequest()).configuration).toBe('not-assessed')
    expect(resolveFirewallPolicy(cloned, 'firewall')!.id).toBe(policy.id)
  })

  it('rejects missing sources, duplicate identities, invalid names and policy limits without changing input', () => {
    const { topology, policy } = declared(), original = structuredClone(topology)
    expect(() => cloneFirewallPolicy(topology, 'missing', 'copy', 'Copy')).toThrow('does not exist')
    expect(() => cloneFirewallPolicy(topology, policy.id, policy.id, 'Copy')).toThrow('duplicate policy ID')
    expect(() => cloneFirewallPolicy(topology, policy.id, 'copy', '')).toThrow('bounded nonempty text')
    expect(topology).toEqual(original)
    topology.inventory!.firewallPolicies!.push(...Array.from({ length: 63 }, (_, index) => createFirewallPolicy(`other-${index}`, `Other ${index}`)))
    const full = structuredClone(topology)
    expect(() => cloneFirewallPolicy(topology, policy.id, 'copy', 'Copy')).toThrow('at most 64')
    expect(topology).toEqual(full)
  })

  it('does not grant copied public IP bindings to another Firewall or silently remap them', () => {
    const { topology, policy } = declared(applicationHttpFirewallTopology('dnat'))
    const second = structuredClone(topology.vnets.find(entry => entry.id === 'proxy')!)
    second.id = 'second-vnet'; second.prefixes = ['10.97.0.0/16']
    second.subnets = [{ id: 'second-subnet', name: 'AzureFirewallSubnet', prefix: '10.97.1.0/26' }]
    second.appliances = [{ ...second.appliances[0], id: 'second-firewall', subnetId: 'second-subnet', privateIp: '10.97.1.4' }]
    topology.vnets.push(second)
    const cloned = cloneFirewallPolicy(topology, policy.id, 'bound-copy', 'Bound copy')
    const original = structuredClone(cloned)
    expect(() => parseAzNetTopology(attachFirewallPolicy(cloned, 'second-firewall', 'bound-copy'))).toThrow('uniquely associated')
    expect(cloned).toEqual(original)
    expect(parseAzNetTopology(attachFirewallPolicy(cloned, 'firewall', 'bound-copy')).inventory!.firewallPolicyAttachments)
      .toEqual([{ applianceId: 'firewall', policyId: 'bound-copy' }])
    expect(cloned.inventory!.firewallPolicies![1].snat.publicIpIds).toEqual(policy.snat.publicIpIds)
  })

  it('roundtrips DNS proxy servers, unknown controls, SNAT ranges and public IPs without mutating input', () => {
    const original = applicationFirewallTopology(), { topology, policy } = declared(original)
    topology.inventory!.publicIps.push({ id: 'public', name: 'Firewall public IP', sku: 'Standard', allocation: 'Static', address: '203.0.113.20' })
    policy.snat = { configuration: 'complete', publicIpIds: ['public'], privateRanges: ['IANAPrivateRanges', '192.0.2.0/24'], zoneRedundant: false }
    const parsed = parseAzNetTopology(JSON.parse(JSON.stringify(topology)))
    expect(parsed.inventory!.firewallPolicies).toEqual([policy])
    expect(parsed.inventory!.firewallPolicyAttachments).toEqual([{ applianceId: 'firewall', policyId: policy.id }])
    expect(topology.application!.services[0].firewallProxy).toBeUndefined()
    const resolved = resolveFirewallPolicyTopology(parsed)
    expect(resolved.inventory!.routerSnatPolicies).toEqual([{ kind: 'firewall-network-rules', owner: { kind: 'appliance', id: 'firewall' },
      publicIpIds: ['public'], privateRanges: ['IANAPrivateRanges', '192.0.2.0/24'], zoneRedundant: false }])
    expect(original.inventory!.firewallPolicies).toBeUndefined()
    policy.dnsProxy.configuration = 'unknown'; policy.snat.configuration = 'unknown'
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).inventory!.firewallPolicies![0]).toEqual(policy)
    expect(resolveFirewallPolicyTopology(topology).inventory!.routerSnatPolicies).toEqual([])
  })

  it('migrates legacy controls, rule order and original service identity losslessly with DNS uncertainty intact', () => {
    const original = applicationFirewallTopology()
    original.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules',
      publicIpIds: [], privateRanges: ['0.0.0.0/0'] }]
    original.application!.services[0].firewallProxy!.idps = 'unknown'
    const copy = structuredClone(original), migrated = migrateFirewallPolicy(original, 'firewall'), policy = resolveFirewallPolicy(migrated, 'firewall')!
    expect(original).toEqual(copy)
    expect(policy.collections).toEqual(original.application!.services[0].firewallProxy!.collections)
    expect(policy.idps).toBe('unknown')
    expect(policy.dnsProxy).toEqual({ enabled: 'unknown', servers: [], configuration: 'unknown' })
    expect(policy.snat.privateRanges).toEqual(['0.0.0.0/0'])
    expect(migrated.inventory!.routerSnatPolicies).toEqual([])
    expect(migrated.application!.services[0].firewallProxy).toBeUndefined()
    expect(resolveFirewallPolicyTopology(migrated).application!.services[0].id).toBe('firewall-service')
    expect(migrateFirewallPolicy(migrated, 'firewall')).toEqual(migrated)
  })

  it('detaches without evaluating a stale proxy policy and preserves the reusable policy resource and its rules', () => {
    const { topology, policy } = declared()
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('satisfied')
    const detached = detachFirewallPolicy(topology, 'firewall')
    expect(detached.inventory!.firewallPolicyAttachments).toEqual([])
    expect(detached.inventory!.firewallPolicies).toEqual([policy])
    expect(evaluateApplication(detached, applicationFirewallRequest()).configuration).toBe('not-assessed')
    expect(attachFirewallPolicy(detached, 'firewall', policy.id).inventory!.firewallPolicies).toEqual([policy])
    expect(topology.inventory!.firewallPolicyAttachments).toHaveLength(1)
  })

  it('does not silently replace legacy rules when attaching a different policy', () => {
    const topology = applicationFirewallTopology()
    topology.inventory!.firewallPolicies = [createFirewallPolicy('new-policy', 'New policy')]
    expect(() => attachFirewallPolicy(topology, 'firewall', 'new-policy')).toThrow('Migrate legacy')
    expect(topology.application!.services[0].firewallProxy!.collections).toHaveLength(1)
  })

  it('does not collide with an unrelated saved service when projecting a new Firewall binding', () => {
    const topology = applicationFirewallTopology()
    topology.application!.services = [{ id: 'fw-service-firewall', name: 'Unrelated service',
      kind: 'front-door', references: [], unsupportedFeatures: [] }]
    topology.inventory!.firewallPolicies = [createFirewallPolicy('new-policy', 'New policy')]
    const attached = attachFirewallPolicy(topology, 'firewall', 'new-policy')
    const projected = resolveFirewallPolicyTopology(attached)
    expect(new Set(projected.application!.services.map(service => service.id)).size).toBe(2)
    expect(projected.application!.services[0]).toEqual(topology.application!.services[0])
    expect(resolveFirewallPolicyTopology(projected)).toEqual(projected)
    expect(attached.application!.services).toHaveLength(1)
  })

  it('resolves an attached policy canonically once rather than executing duplicated legacy declarations', () => {
    const { topology, policy } = declared()
    policy.snat = { publicIpIds: [], configuration: 'complete', privateRanges: ['192.168.0.0/16'] }
    topology.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules',
      publicIpIds: [], privateRanges: ['0.0.0.0/0'] }]
    const resolved = resolveFirewallPolicyTopology(topology)
    expect(resolved.inventory!.routerSnatPolicies).toHaveLength(1)
    expect(resolved.inventory!.routerSnatPolicies![0]).toHaveProperty('privateRanges', ['192.168.0.0/16'])
    expect(resolveFirewallPolicyTopology(resolved)).toEqual(resolved)
    expect(resolved.application!.services.filter((entry) => entry.firewallProxy?.applianceId === 'firewall')).toHaveLength(1)
    expect(() => detachFirewallPolicy(topology, 'firewall')).toThrow('No saved rules were removed')
    expect(topology.inventory!.routerSnatPolicies![0]).toHaveProperty('privateRanges', ['0.0.0.0/0'])
  })

  it('admits an empty authored DNAT collection but rejects active rules declared absent', () => {
    const { topology, policy } = declared()
    policy.collections.push({ id: 'new-dnat', groupId: 'original-group', groupPriority: 100, priority: 200,
      type: 'dnat', action: 'dnat', rules: [] })
    expect(parseAzNetTopology(topology).inventory!.firewallPolicies![0].dnat).toBe('none')
    const original = applicationHttpFirewallTopology('dnat')
    const migrated = declared(original)
    migrated.policy.dnat = 'none'
    expect(() => parseAzNetTopology(migrated.topology)).toThrow('DNAT rules require')
  })

  it.each(['enabled', 'configuration'] as const)('fails closed for unknown DNS proxy %s without claiming a live DNS answer', (field) => {
    const { topology, policy } = declared()
    policy.dnsProxy[field] = 'unknown'
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections).toEqual([])
    policy.dnsProxy = { enabled: false, configuration: 'complete', servers: [] }
    const configured = evaluateApplication(topology, applicationFirewallRequest())
    expect(configured.configuration).toBe('satisfied')
    expect(configured.decisions[0].reasons.join(' ')).toContain('explicit policy hostname-to-endpoint binding')
  })

  it('keeps application proxy source independent of network SNAT private exclusions', () => {
    const { topology, policy } = declared(applicationFirewallTransparentTopology())
    policy.snat = { configuration: 'complete', publicIpIds: [], privateRanges: ['0.0.0.0/0'] }
    const result = evaluateApplication(topology, applicationFirewallTransparentRequest())
    expect(result.configuration).toBe('satisfied')
    expect(result.connections).toHaveLength(2)
    expect(result.connections![0].forward.tuple!.sourceAddress).toBe('100.64.1.4')
    expect(result.connections![1].forward.tuple!.sourceAddress).toBe('10.92.1.4')
    expect(result.connections![1].returnVariants).toHaveLength(59)
    policy.snat.configuration = 'unknown'
    expect(evaluateApplication(topology, applicationFirewallTransparentRequest()).configuration).toBe('satisfied')
  })

  it('applies network type precedence, group priorities, collection priorities and original rule order', () => {
    const { policy } = declared()
    policy.collections.push(network('late', 300), network('early', 200, 'deny'))
    expect(matchFirewallNetworkRule(policy, tuple)).toMatchObject({ policyId: policy.id, groupId: 'group-early',
      collectionId: 'early', ruleId: 'early-rule', ruleType: 'network', action: 'deny' })
    const collection = policy.collections.find((entry) => entry.id === 'early')!
    if (collection.type !== 'network') throw new Error('Expected network collection')
    collection.rules.unshift({ ...collection.rules[0], id: 'first-rule' })
    expect(matchFirewallNetworkRule(policy, tuple)!.ruleId).toBe('first-rule')
  })

  it('executes a policy network deny with precise match evidence, not network SNAT or application interception', () => {
    const { topology, policy } = declared(applicationFirewallTransparentTopology())
    policy.collections.push(network('deny', 200, 'deny'))
    const request = applicationFirewallTransparentRequest()
    const packet = tracePacket(topology, { source: request.client, target: { kind: 'workload', workloadId: 'backend-vm',
      nicId: 'backend-nic', ipConfigurationId: 'backend-ip' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 })
    expect(packet.forward.routing).toBe('unreachable')
    expect(packet.security).toBe('denied')
    expect(packet.forward.steps.at(-1)).toMatchObject({ after: null, firewallPolicy: { policyId: policy.id,
      groupId: 'group-deny', collectionId: 'deny', ruleId: 'deny-rule', ruleType: 'network', action: 'deny' } })
    expect(packet.translation).toBe('not-assessed')
  })

  it('executes policy DNAT with policy/group/collection/rule metadata and preserves the ordered original rule', () => {
    const original = applicationHttpFirewallTopology('dnat')
    const originalRules = structuredClone(original.inventory!.routerDnatPolicies![0].rules)
    const { topology, policy } = declared(original)
    expect(policy.dnat).toBe('declared')
    expect(policy.collections.find((entry) => entry.type === 'dnat')!.rules).toEqual(originalRules)
    const result = evaluateApplication(topology, applicationHttpFirewallRequest())
    expect(result.configuration).toBe('satisfied')
    expect(result.decisions).toContainEqual(expect.objectContaining({ kind: 'firewall-stage', outcome: 'satisfied',
      evidence: expect.objectContaining({ policyId: policy.id, collectionId: `${policy.id}-dnat`, ruleType: 'dnat', ruleId: originalRules[0].id }) }))
    const step = result.connections![0].forward.steps.find((entry) => entry.firewallPolicy?.ruleType === 'dnat')!
    expect(step.firewallPolicy).toMatchObject({ policyId: policy.id, ruleId: originalRules[0].id })
    expect(step.before.destinationAddress).not.toBe(step.after!.destinationAddress)
    expect(step.before.sourceAddress).not.toBe(step.after!.sourceAddress)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).inventory!.firewallPolicies![0]).toEqual(policy)
  })

  it('reuses address-independent policies but rejects blindly copied public IPs, DNAT and DNS workload bindings', () => {
    const { topology, policy } = declared()
    const second = structuredClone(topology.vnets.find((entry) => entry.id === 'proxy')!)
    second.id = 'second-vnet'; second.prefixes = ['10.97.0.0/16']
    second.subnets = [{ id: 'second-subnet', name: 'AzureFirewallSubnet', prefix: '10.97.1.0/26' }]
    second.appliances = [{ ...second.appliances[0], id: 'second-firewall', subnetId: 'second-subnet', privateIp: '10.97.1.4' }]
    topology.vnets.push(second)
    expect(() => attachFirewallPolicy(topology, 'second-firewall', policy.id)).toThrow('appliance-specific')
    policy.dnsBindings = []; policy.collections = [network('shared-network', 100)]
    const shared = attachFirewallPolicy(topology, 'second-firewall', policy.id)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(shared))).inventory!.firewallPolicyAttachments).toHaveLength(2)
    expect(resolveFirewallPolicyTopology(shared).application!.services.filter((entry) => entry.firewallProxy?.policyId === policy.id)).toHaveLength(2)
    shared.inventory!.publicIps.push({ id: 'public', name: 'Public', sku: 'Standard', allocation: 'Static' })
    shared.inventory!.firewallPolicies![0].snat.publicIpIds = ['public']
    expect(() => parseAzNetTopology(shared)).toThrow('shared policies')
  })

  it.each([
    (policy: FirewallPolicy) => { policy.dnsProxy.servers = ['not-an-ip'] },
    (policy: FirewallPolicy) => { policy.snat.privateRanges = [] },
    (policy: FirewallPolicy) => { policy.collections.push(network('duplicate-group', 100)) },
    (policy: FirewallPolicy) => { policy.configuration = 'invalid' as 'complete' },
  ])('rejects invalid policy controls and ambiguous priorities', (mutate) => {
    const { topology, policy } = declared()
    mutate(policy)
    expect(() => parseAzNetTopology(topology)).toThrow()
  })

  it('preserves legacy topology shape and advertises the complete policy resource schema', () => {
    const original = applicationFirewallTopology()
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(original)))).toEqual(original)
    const schema = discoverSchema('full', 'firewall-policy')
    expect(schema.schema.properties).toHaveProperty('dnsProxy')
    expect(schema.schema.properties).toHaveProperty('snat')
    expect(schema.schema.properties).toHaveProperty('collections')
  })
})
