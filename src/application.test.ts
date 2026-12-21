import { describe, expect, it, vi } from 'vitest'
import { aggregateApplicationDecisions, applicationProjection, evaluateApplication, normalizeApplicationHost, normalizeApplicationPath, validateApplicationInventory, validateApplicationRequest } from './application'
import { applicationFixture, applicationPlatformRequest, dnsRequest, httpRequest } from '../tests/fixtures/application'
import { validateTopology } from './validation'
import { parseAzNetTopology } from './azure-net/admission'
import { executePlatform, validateRequest } from './platform/service'
import { capabilities } from './platform/contract'
import { simulateAzNet } from './azure-net/engine'
import { applicationTcpTopology, applicationTcpRequest } from '../tests/fixtures/application-tcp'
import { tracePacket } from './packet-flow'
import { generateAzNetBicep } from './azure-net/bicep-export'
import { applicationFirewallTopology, applicationFirewallRequest, applicationFirewallTransparentTopology, applicationFirewallTransparentRequest, applicationFirewallRemoteTopology, applicationFirewallControlScenario } from '../tests/fixtures/application-firewall'
import { resolveFirewallPolicy } from './firewall-policy'
import { migrateFirewallPolicy } from './firewall-policy-edit'

describe('standalone conditional Firewall control integration', () => {
  it('retains the exact off-only result, including explicitly disabled rule TLS, without a new sidecar', () => {
    const topology = applicationFirewallTopology(), request = applicationFirewallRequest()
    const original = evaluateApplication(topology, request)
    const collection = topology.application!.services[0].firewallProxy!.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application rules')
    collection.rules[0].terminateTls = false
    expect(evaluateApplication(topology, request)).toEqual(original)
    expect(original).not.toHaveProperty('firewallControls')
  })

  it('admits canonical declarations and exact scenario actions without changing aggregate decisions or creating connections', () => {
    const { topology, application } = applicationFirewallControlScenario(), before = structuredClone(topology)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
    expect(validateApplicationRequest(JSON.parse(JSON.stringify(application)))).toEqual(application)
    const response = executePlatform({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology }, application })
    expect(response.errors).toEqual([])
    expect(response.application).toMatchObject({ configuration: 'not-assessed', availability: 'not-assessed', connections: [],
      firewallControls: { provenance: 'scenario-assumption', controls: [
        { conditionalAction: 'disabled', securityVerdict: 'not-assessed' },
        { conditionalAction: 'deny', evidenceIds: ['idps-scenario'], references: { ruleId: 'original-https-rule' } },
        { conditionalAction: 'deny', evidenceIds: ['ti-scenario'] },
      ] } })
    expect(response.application!.decisions.every(decision => decision.outcome === 'not-assessed')).toBe(true)
    expect(topology).toEqual(before)
  })

  it('supports Standard TI independently of incompatible enabled IDPS and TLS', () => {
    const { topology, application } = applicationFirewallControlScenario(), policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.sku = 'Standard'; policy.tlsInspection = 'enabled'
    const result = evaluateApplication(topology, application)
    expect(result.firewallControls!.controls.map(control => [control.configuration, control.conditionalAction]))
      .toEqual([['violated', 'not-assessed'], ['violated', 'not-assessed'], ['satisfied', 'deny']])
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections).toEqual([])
  })

  it('reports modeled Premium rule TLS without imports but leaves HTTPS inspection and forwarding unknown', () => {
    const { topology } = applicationFirewallControlScenario(), policy = resolveFirewallPolicy(topology, 'firewall')!
    const collection = policy.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application rules')
    collection.rules[0].protocol = 'https'; collection.rules[0].port = 443; collection.rules[0].terminateTls = true
    policy.tlsInspection = 'enabled'
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.firewallControls!.controls[0]).toMatchObject({ configuration: 'satisfied', conditionalAction: 'not-assessed',
      certificateTrust: 'not-assessed', handshake: 'not-assessed', inspectionOutcome: 'not-assessed', securityVerdict: 'not-assessed' })
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections).toEqual([])
    policy.collections.push({ id: 'precedence', groupId: 'last-group', groupPriority: 65000, priority: 65000,
      type: 'network', action: 'allow', rules: [{ id: 'network-first', protocol: 'tcp', sourcePrefixes: ['0.0.0.0/0'],
        destinationPrefixes: ['10.93.1.4/32'], destinationPorts: [443] }] })
    expect(evaluateApplication(topology, applicationFirewallRequest()).firewallControls!.controls[0])
      .toMatchObject({ configuration: 'not-assessed', references: { ruleId: 'network-first' } })
  })

  it.each([true, 'unknown'] as const)('does not forward a selected rule TLS declaration %s under an off policy', terminateTls => {
    const topology = migrateFirewallPolicy(applicationFirewallTopology(), 'firewall'), policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.sku = 'Premium'; policy.dnsProxy = { enabled: false, configuration: 'complete', servers: [] }
    const collection = policy.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application rules')
    collection.rules[0].terminateTls = terminateTls
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections).toEqual([])
    expect(result.firewallControls!.controls[0]).toMatchObject({ configuration: terminateTls === true ? 'violated' : 'not-assessed',
      conditionalAction: 'not-assessed' })
  })

  it.each(['sourcePort', 'dnsBinding', 'backend', 'no-match', 'exclusions', 'effective-action', 'parent'] as const)(
    'keeps %s evidence unresolved instead of rebinding or producing clean results', field => {
      const { topology, application } = applicationFirewallControlScenario(), policy = resolveFirewallPolicy(topology, 'firewall')!
      if (field === 'sourcePort') application.sourcePort++
      if (field === 'dnsBinding') policy.dnsBindings[0].id = 'replacement-binding'
      if (field === 'backend') {
        policy.dnsBindings[0].backend = { workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' }
      }
      if (field === 'no-match') {
        application.controlEvidence!.threatIntelligence!.match = 'not-matched'
        application.controlEvidence!.idps!.match = 'not-matched'
      }
      if (field === 'exclusions') delete policy.assessment
      if (field === 'effective-action') application.controlEvidence!.idps!.effectiveAction = 'unknown'
      if (field === 'parent') policy.parentPolicy = 'unknown'
      const controls = evaluateApplication(topology, application).firewallControls!.controls
      expect(controls[1].conditionalAction).toBe('not-assessed')
      if (field !== 'effective-action') expect(controls[2].conditionalAction).toBe('not-assessed')
      expect(controls.every(control => control.securityVerdict === 'not-assessed')).toBe(true)
    })

  it.each(['external', 'vpn', 'er'] as const)('binds TI to the original %s destination, never the explicit proxy VIP', kind => {
    const topology = applicationFirewallRemoteTopology(kind), policy = resolveFirewallPolicy(topology, 'firewall')!
    const application = applicationFirewallRequest(), original = applicationFirewallControlScenario().application.controlEvidence!
    policy.threatIntelligence = 'alert'; policy.assessment = { threatIntelligenceAllowlist: 'none' }
    const address = kind === 'external' ? '203.0.113.80' : '10.250.0.10'
    const backend = policy.dnsBindings[0].backend
    if ('kind' in backend && backend.kind === 'application-frontend') throw new Error('Expected remote backend fixture')
    application.controlEvidence = { provenance: 'scenario-assumption',
      subject: { ...original.subject, backend, scheme: 'https',
        tuple: { ...original.subject.tuple, destinationAddress: address, destinationPort: 443 } },
      threatIntelligence: { id: 'remote-scenario', match: 'matched', indicator: { kind: 'ipv4', role: 'destination', value: address } } }
    expect(evaluateApplication(topology, application).firewallControls!.controls[2].conditionalAction).toBe('alert')
    application.controlEvidence.subject.tuple.destinationAddress = '10.92.1.4'
    expect(evaluateApplication(topology, application).firewallControls!.controls[2].conditionalAction).toBe('not-assessed')
  })

  it('rejects new control evidence on other request kinds and unsupported declaration fields explicitly', () => {
    const scenario = applicationFirewallControlScenario()
    expect(() => validateApplicationRequest({ ...scenario.application, kind: 'tcp' })).toThrow()
    const policy = resolveFirewallPolicy(scenario.topology, 'firewall')!
    Object.assign(policy.assessment!, { caCertificate: 'unsupported' })
    expect(() => parseAzNetTopology(scenario.topology)).toThrow()
  })
})

describe('original Firewall public and hybrid upstreams', () => {
  it.each(['external', 'vpn', 'er'] as const)('retains independent %s connections, original ownership and conditional replies', kind => {
    const topology = parseAzNetTopology(applicationFirewallRemoteTopology(kind))
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result.connections).toHaveLength(2)
    const [client, upstream] = result.connections!
    expect(client.forward.tuple?.destinationAddress).toBe('10.92.1.4')
    expect(client.reply.tuple?.destinationAddress).toBe('100.64.1.4')
    expect(upstream.forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: kind === 'external' ? '203.0.113.80' : '10.250.0.10' })
    expect(upstream.reply.session).toBe('conditional-response')
    if (kind === 'external') {
      expect(upstream.forward.steps.at(-1)).toMatchObject({ entity: { kind: 'public-ip', id: 'firewall-data-public' },
        after: { sourceAddress: '198.51.100.20' }, uncertainty: { sourcePorts: [1024, 65535] } })
      expect(upstream.reply.tuple).toMatchObject({ sourceAddress: '203.0.113.80', destinationAddress: '198.51.100.20' })
      expect(upstream.reply.native).toBeUndefined()
      expect(upstream.reply.reasons.join()).toContain('No Internet return route')
    } else {
      expect(upstream.returnVariants).toHaveLength(59)
      expect(upstream.returnVariants!.every(leg => leg.routing === 'reachable')).toBe(true)
      expect(upstream.forward.native).toMatchObject({ status: 'delivered' })
      expect(upstream.reply.native).toMatchObject({ source: { kind: 'site', siteId: 'branch-original' } })
      expect(result.decisions[0]).toMatchObject({ evidence: { backend: { kind: 'site', id: 'branch-original', address: '10.250.0.10' } } })
    }
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology)))).toEqual(topology)
  })

  it.each(['external', 'vpn', 'er'] as const)('preserves %s HTTP Host retargeting, HTTPS SNI destination and original network precedence', kind => {
    const topology = applicationFirewallRemoteTopology(kind, true), config = resolveFirewallPolicy(topology, 'firewall')!
    const address = kind === 'external' ? '203.0.113.80' : '10.250.0.10'
    const request = { ...applicationFirewallTransparentRequest(), destinationAddress: address }
    const https = evaluateApplication(topology, request)
    expect(https.configuration).toBe('satisfied')
    expect(https.connections![0].forward.native).toMatchObject({ status: 'proxy-intercepted' })
    expect(evaluateApplication(topology, { ...request, destinationAddress: '198.51.100.99' }).configuration).toBe('not-assessed')
    const application = config.collections[0]
    if (application.type !== 'application') throw new Error('Expected application collection')
    application.rules[0].protocol = 'http'; application.rules[0].port = 80
    const http = { ...request, scheme: 'http' as const, port: 80, destinationAddress: '198.51.100.99' }
    expect(evaluateApplication(topology, http).configuration).toBe('satisfied')
    config.collections.push({ id: 'network-first', groupId: 'network-group', groupPriority: 60000, priority: 60000, type: 'network', action: 'deny',
      rules: [{ id: 'original-destination', protocol: 'tcp', sourcePrefixes: ['100.64.0.0/16'], destinationPrefixes: ['198.51.100.99/32'], destinationPorts: [80] }] })
    expect(evaluateApplication(topology, http).configuration).toBe('violated')
    config.collections.at(-1)!.action = 'allow'
    expect(evaluateApplication(topology, http).configuration).toBe('not-assessed')
  })

  it.each(['external', 'vpn', 'er'] as const)('uses the single explicit listener for %s HTTP as well as HTTPS CONNECT', kind => {
    const topology = applicationFirewallRemoteTopology(kind), policy = resolveFirewallPolicy(topology, 'firewall')!
    const collection = policy.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application collection')
    collection.rules[0].protocol = 'http'; collection.rules[0].port = 80
    const request = { ...applicationFirewallRequest(), scheme: 'http' as const, port: 80 }
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![0].forward.tuple?.destinationPort).toBe(3128)
    expect(result.connections![1].forward.tuple?.destinationPort).toBe(80)
    expect(evaluateApplication(topology, { ...request, proxyPort: 3129 }).configuration).toBe('violated')
  })

  it('does not replace missing, unknown or ambiguous public allocations and ignores network-rule no-SNAT exclusions', () => {
    const topology = applicationFirewallRemoteTopology('external'), policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.snat.privateRanges = ['0.0.0.0/0']
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('satisfied')
    for (const edit of [
      () => { delete topology.inventory!.publicIps[0].address },
      () => { topology.inventory!.publicIps[0].address = '198.51.100.20'; policy.snat.configuration = 'unknown' },
      () => { policy.snat.configuration = 'complete'; policy.snat.publicIpIds = [] },
      () => {
        topology.inventory!.publicIps.push({ id: 'other-public', name: 'Other allocation', address: '198.51.100.21', sku: 'Standard', allocation: 'Static' })
        policy.snat.publicIpIds = ['firewall-data-public', 'other-public']
      },
    ]) {
      edit()
      const result = evaluateApplication(topology, applicationFirewallRequest())
      expect(result.configuration).toBe('not-assessed')
      expect(result.connections![1].reply.session).toBeUndefined()
      expect(result.connections![1].forward.steps.some(step => step.entity.kind === 'public-ip')).toBe(false)
    }
    policy.snat.publicIpIds = ['firewall-data-public']
    topology.inventory!.natGateways = [{ id: 'firewall-nat', name: 'Other egress', sku: 'Standard', owner: { kind: 'vnet', id: 'proxy' },
      subnetIds: ['proxy-subnet'], publicIpIds: ['other-public'] }]
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
    topology.inventory!.natGateways = []
    topology.vnets.find(vnet => vnet.id === 'proxy')!.subnets[0].internetEgressStatus = 'unknown'
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
  })

  it.each(['vpn', 'er'] as const)('independently rejects missing and mixed %s instance returns, not just the VIP', kind => {
    const topology = applicationFirewallRemoteTopology(kind)
    topology.sites[0].vpnRouting = { contextId: 'branch-fib', localAddresses: [], peerRoutes: [{
      id: 'instance-drop', prefix: '10.92.1.8/32', enabled: true, nextHop: { kind: 'drop' },
    }] }
    const mixed = evaluateApplication(topology, applicationFirewallRequest())
    expect(mixed.configuration).toBe('not-assessed')
    expect(mixed.connections![1].forward.routing).toBe('reachable')
    expect(mixed.connections![1].returnVariants!.find(leg => leg.tuple?.destinationAddress === '10.92.1.8')?.routing).toBe('unreachable')
    topology.sites[0].vpnRouting.peerRoutes[0].prefix = '10.92.1.0/26'
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('violated')
  })

  it.each(['external', 'vpn', 'er'] as const)('keeps %s upstream blockers independent of a permitted client connection', kind => {
    const topology = applicationFirewallRemoteTopology(kind)
    topology.udrTables.push({ id: 'upstream-drop', name: 'Upstream drop', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop-upstream', name: 'Drop upstream', prefix: kind === 'external' ? '203.0.113.80/32' : '10.250.0.0/24', nextHopType: 'None', enabled: true }] })
    topology.vnets.find(vnet => vnet.id === 'proxy')!.subnets[0].routeTableId = 'upstream-drop'
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.connections![0].forward.routing).toBe('reachable')
    expect(result.configuration).toBe('violated')
    expect(result.connections![1].reply.session).toBeUndefined()
  })

  it('rejects malformed, foreign and ambiguously owned endpoint declarations at admission', () => {
    const backends = [{ kind: 'site', siteId: 'missing', address: '10.250.0.10' },
      { kind: 'site', siteId: 'branch-original', address: '10.251.0.10' },
      { kind: 'external', address: '10.250.0.10' }, { kind: 'external', address: '10.92.1.4' },
      { kind: 'external', address: '198.51.100.20' }, { kind: 'external', address: '203.000.113.80' },
      { kind: 'site', siteId: 'branch-original', address: '10.250.0.10', ignored: true }]
    for (const backend of backends) {
      const topology = applicationFirewallRemoteTopology('vpn')
      topology.inventory!.publicIps.push({ id: 'foreign-public', name: 'Original other public allocation', address: '198.51.100.20', sku: 'Standard', allocation: 'Static' })
      expect(() => parseAzNetTopology(topology)).not.toThrow()
      Object.assign(resolveFirewallPolicy(topology, 'firewall')!.dnsBindings[0], { backend })
      expect(() => parseAzNetTopology(topology)).toThrow(/Firewall|unknown or unsafe field ignored/)
    }
    const topology = applicationFirewallRemoteTopology('vpn')
    topology.sites.push({ ...topology.sites[0], id: 'overlapping-original-site' })
    expect(() => parseAzNetTopology(topology)).toThrow()
  })

  it('rejects a public source allocation already owned by another original NIC', () => {
    const topology = applicationFirewallRemoteTopology('external')
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    topology.inventory!.nics.find(nic => nic.id === 'client-nic')!.ipConfigurations[0].publicIpId = 'firewall-data-public'
    expect(() => parseAzNetTopology(topology)).toThrow(/uniquely associated Standard static public IPs/)
  })

  it.each(['external', 'vpn', 'er'] as const)('does not open %s upstreams through another appliance', kind => {
    const topology = applicationFirewallRemoteTopology(kind), network = topology.vnets.find(vnet => vnet.id === 'proxy')!
    network.subnets.push({ id: 'extra-router-subnet', name: 'Other router', prefix: '10.92.2.0/24' })
    network.appliances.push({ id: 'other-router', name: 'Other router', kind: 'nva-vm', subnetId: 'extra-router-subnet',
      privateIp: '10.92.2.4', enableIpForwarding: true, staticRoutes: [] })
    topology.udrTables.push({ id: 'extra-router-route', name: 'Another router', disableBgpRoutePropagation: false, routes: [{
      id: 'extra-router-next-hop', name: 'Another router', prefix: kind === 'external' ? '203.0.113.80/32' : '10.250.0.0/24',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.92.2.4', enabled: true,
    }] })
    network.subnets[0].routeTableId = 'extra-router-route'
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections![1].forward.routing).toBe('not-assessed')
    expect(result.connections![1].reply.session).toBeUndefined()
  })

  it('does not substitute Firewall public egress for a gateway-directed upstream with no native next hop', () => {
    const topology = applicationFirewallRemoteTopology('vpn'), policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.dnsBindings[0].backend = { kind: 'external', address: '203.0.113.80' }
    topology.inventory!.publicIps.push({ id: 'firewall-data-public', name: 'Firewall data-path public IP',
      sku: 'Standard', allocation: 'Static', address: '198.51.100.20' })
    policy.snat.publicIpIds = ['firewall-data-public']
    topology.udrTables.push({ id: 'forced-upstream', name: 'Forced upstream', disableBgpRoutePropagation: false, routes: [{
      id: 'gateway-default', name: 'Gateway default', prefix: '0.0.0.0/0', nextHopType: 'VirtualNetworkGateway', enabled: true,
    }] })
    topology.vnets.find(vnet => vnet.id === 'proxy')!.subnets[0].routeTableId = 'forced-upstream'
    const result = evaluateApplication(parseAzNetTopology(topology), applicationFirewallRequest())
    expect(result.configuration).toBe('violated')
    expect(result.connections![1].forward.native).toMatchObject({ status: 'dropped-no-route' })
    expect(result.connections![1].forward.steps.some(step => step.entity.kind === 'public-ip')).toBe(false)
    expect(result.connections![1].reply.session).toBeUndefined()
  })

  it('keeps VPN NAT-capable hybrid corridors outside the application upstream qualification', () => {
    const topology = applicationFirewallRemoteTopology('vpn')
    topology.vnets.find(vnet => vnet.id === 'proxy')!.gateways[0].vpnNat = { sku: 'VpnGw2', bgpRouteTranslation: true }
    const result = evaluateApplication(parseAzNetTopology(topology), applicationFirewallRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections![1].forward.routing).toBe('not-assessed')
    expect(result.connections![1].reply.session).toBeUndefined()
  })

  it.each(['vpn', 'er'] as const)('checks %s source range and ephemeral filtering rather than only the representative tuple', kind => {
    const topology = applicationFirewallRemoteTopology(kind)
    topology.inventory!.networkSecurityGroups!.push({ id: 'firewall-filter', name: 'Firewall source filter', rules: [{
      id: 'allow-source', name: 'Allow source', priority: 100, direction: 'outbound', action: 'allow', protocol: 'tcp',
      sources: ['10.92.1.4'], destinations: ['10.250.0.10'], sourcePorts: ['*'], destinationPorts: ['443'],
    }, { id: 'deny-remaining', name: 'Deny remaining', priority: 200, direction: 'outbound', action: 'deny', protocol: 'any',
      sources: ['*'], destinations: ['10.250.0.10'], sourcePorts: ['*'], destinationPorts: ['*'] }] })
    topology.inventory!.nsgAssociations!.push({ owner: { kind: 'vnet', id: 'proxy' }, target: { kind: 'subnet', id: 'proxy-subnet' }, nsgId: 'firewall-filter' })
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
    const allow = topology.inventory!.networkSecurityGroups!.at(-1)!.rules[0]
    allow.sources = ['10.92.1.0/26']
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('satisfied')
    allow.sourcePorts = ['49152']
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
  })

  it.each(['vpn', 'er'] as const)('keeps disabled %s transport and unknown DNS controls explicit', kind => {
    const topology = applicationFirewallRemoteTopology(kind)
    topology.vnets.find(vnet => vnet.id === 'proxy')!.gateways[0].enabled = false
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('violated')
    topology.vnets.find(vnet => vnet.id === 'proxy')!.gateways[0].enabled = true
    resolveFirewallPolicy(topology, 'firewall')!.dnsProxy.configuration = 'unknown'
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
  })

  it('bounds exhaustive hybrid instance coverage to /24 through /26', () => {
    const topology = applicationFirewallRemoteTopology('vpn'), subnet = topology.vnets.find(vnet => vnet.id === 'proxy')!.subnets[0]
    subnet.prefix = '10.92.1.0/24'
    const result = evaluateApplication(topology, applicationFirewallRequest())
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![1].returnVariants).toHaveLength(251)
    subnet.prefix = '10.92.1.0/27'
    expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
  })
})

describe('original Firewall transparent application rules', () => {
  it.each(['http', 'https'] as const)('proves native interception for %s without claiming native backend delivery', (scheme) => {
    const topology = applicationFirewallTransparentTopology()
    const request = { ...applicationFirewallTransparentRequest(), scheme, port: scheme === 'http' ? 80 : 443,
      destinationAddress: scheme === 'http' ? '198.51.100.40' : '10.93.1.4' }
    const collection = topology.application!.services[0].firewallProxy!.collections[0]
    if (collection.type !== 'application') throw new Error('Expected the original application collection')
    collection.rules[0].protocol = scheme; collection.rules[0].port = request.port
    topology.inventory!.networkSecurityGroups![0].rules[0].destinationPorts = [String(request.port)]
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![0].forward.native).toMatchObject({ status: 'proxy-intercepted', destinationIp: request.destinationAddress,
      traversedApplianceIds: ['firewall'] })
    expect(result.connections![0].forward.steps.at(-1)).toMatchObject({ entity: { kind: 'appliance', id: 'firewall' } })
    expect(result.connections![0].reply.tuple).toMatchObject({ sourceAddress: request.destinationAddress, sourcePort: request.port, destinationAddress: '100.64.1.4' })
    expect(result.connections![1].forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: '10.93.1.4', destinationPort: request.port })
    expect(result.connections![1].returnVariants).toHaveLength(59)
    expect(result.availability).toBe('not-assessed')
  })

  it('does not relabel direct native backend delivery as Firewall interception', () => {
    const topology = applicationFirewallTransparentTopology()
    delete topology.vnets.find((entry) => entry.id === 'client')!.subnets[0].routeTableId
    topology.vnetPeerings.push({ ...structuredClone(topology.vnetPeerings[0]), id: 'direct-backend', vnetAId: 'client', vnetBId: 'backend' })
    const result = evaluateApplication(topology, applicationFirewallTransparentRequest())
    expect(result.configuration).toBe('violated')
    expect(result.connections![0].forward.native).toMatchObject({ status: 'delivered', traversedApplianceIds: [] })
    expect(result.connections![0].forward.routing).toBe('unreachable')
    expect(result.connections).toHaveLength(1)
  })

  it('requires an enabled original Firewall and native client access before creating an upstream connection', () => {
    const topology = applicationFirewallTransparentTopology(), request = applicationFirewallTransparentRequest()
    const firewall = topology.vnets.find((entry) => entry.id === 'proxy')!.appliances[0]
    firewall.enableIpForwarding = false
    const disabled = evaluateApplication(topology, request)
    expect(disabled.configuration).toBe('violated')
    expect(disabled.connections).toHaveLength(1)
    expect(disabled.connections![0].forward.routing).toBe('unreachable')
    firewall.enableIpForwarding = true
    topology.vnetPeerings[0].enabled = false
    const blocked = evaluateApplication(topology, request)
    expect(blocked.configuration).toBe('violated')
    expect(blocked.connections).toHaveLength(1)
    expect(blocked.connections![0].forward.routing).toBe('unreachable')
  })

  it('filters the original client destination and keeps application SNAT despite network-rule private exclusions', () => {
    const topology = applicationFirewallTransparentTopology(), request = applicationFirewallTransparentRequest()
    topology.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules', publicIpIds: [], privateRanges: ['0.0.0.0/0'] }]
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
    topology.inventory!.networkSecurityGroups!.push({ id: 'client-nsg', name: 'Original client destination filter', rules: [{
      id: 'deny-original-destination', name: 'Deny original destination', priority: 100, direction: 'outbound', action: 'deny', protocol: 'tcp',
      sources: ['100.64.1.4'], destinations: ['10.93.1.4'], sourcePorts: ['*'], destinationPorts: ['443'],
    }] })
    topology.inventory!.nsgAssociations!.push({ owner: { kind: 'vnet', id: 'client' }, target: { kind: 'nic', id: 'client-nic' }, nsgId: 'client-nsg' })
    const denied = evaluateApplication(topology, request)
    expect(denied.configuration).toBe('violated')
    expect(denied.connections).toHaveLength(1)
    expect(denied.connections![0].nsg.forward.outcome).toBe('denied')
  })

  it('does not substitute Firewall DNS resolution for the original non-inspected HTTPS destination', () => {
    const result = evaluateApplication(applicationFirewallTransparentTopology(),
      { ...applicationFirewallTransparentRequest(), destinationAddress: '198.51.100.40' })
    expect(result.configuration).toBe('not-assessed')
    expect(result.decisions[0].reasons.join()).toContain('retains the original destination')
    expect(result.connections).toEqual([])
  })

  it('applies network precedence to the original destination before HTTP DNS retargeting', () => {
    const topology = applicationFirewallTransparentTopology(), config = topology.application!.services[0].firewallProxy!
    const application = config.collections[0]
    if (application.type !== 'application') throw new Error('Expected the original application collection')
    application.rules[0].protocol = 'http'; application.rules[0].port = 80
    config.collections.push({ id: 'later-network', groupId: 'later-group', groupPriority: 60000, priority: 60000, action: 'deny',
      type: 'network', rules: [{ id: 'original-network-deny', sourcePrefixes: ['100.64.1.0/24'], destinationPrefixes: ['198.51.100.40/32'], destinationPorts: [80], protocol: 'tcp' }] })
    const request = { ...applicationFirewallTransparentRequest(), scheme: 'http' as const, port: 80, destinationAddress: '198.51.100.40' }
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('violated')
    expect(result.decisions[0]).toMatchObject({ evidence: { ruleType: 'network', ruleId: 'original-network-deny', action: 'deny' } })
    expect(result.connections).toEqual([])
    config.collections.at(-1)!.action = 'allow'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    expect(() => validateApplicationRequest({ ...request, proxyPort: 3128 })).toThrow()
  })
})

describe('original Firewall explicit proxy', () => {
  it('uses separate policy-backed connections and proves every possible private-instance return address', () => {
    const topology = applicationFirewallTopology(), request = applicationFirewallRequest()
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result.decisions[0]).toMatchObject({ kind: 'firewall-policy', evidence: { policyId: 'original-policy', groupId: 'original-group',
      collectionId: 'original-collection', ruleId: 'original-https-rule', action: 'allow', dnsBindingId: 'original-dns-binding' } })
    expect(result.connections).toHaveLength(2)
    expect(result.connections![0].forward.tuple).toMatchObject({ sourceAddress: '100.64.1.4', destinationAddress: '10.92.1.4', destinationPort: 3128 })
    const upstream = result.connections![1]
    expect(upstream.forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: '10.93.1.4', destinationPort: 443 })
    expect(upstream.nsg.forward.checks.at(-1)?.uncertainty).toEqual({ sourceAddressPrefixes: ['10.92.1.0/26'], sourcePorts: [1024, 65535] })
    expect(upstream.returnVariants).toHaveLength(59)
    expect(upstream.returnVariants!.every((leg) => leg.routing === 'reachable')).toBe(true)
    expect(upstream.reply.session).toBe('conditional-response')
    expect(generateAzNetBicep(topology).warnings.join()).toContain('not an equivalent Firewall policy deployment')
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).application).toEqual(topology.application)
    expect(evaluateApplication(topology, { ...request, client: { kind: 'workload', workloadId: 'isolated-vm', nicId: 'isolated-nic', ipConfigurationId: 'isolated-ip' } }).configuration).not.toBe('satisfied')
  })

  it('does not equate the representative VIP return route or VIP-only NSG allowance with all serving instances', () => {
    const topology = applicationFirewallTopology(), request = applicationFirewallRequest()
    topology.udrTables.push({ id: 'split-return', name: 'Split return', disableBgpRoutePropagation: false, routes: [
      { id: 'one-instance-drop', name: 'One possible instance', prefix: '10.92.1.8/32', nextHopType: 'None', enabled: true },
    ] })
    topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId = 'split-return'
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections![1].reply.routing).toBe('not-assessed')
    expect(result.connections![1].returnVariants!.some((leg) => leg.routing === 'unreachable')).toBe(true)
    topology.udrTables = []
    delete topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.1.4']
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.1.0/26']
    topology.inventory!.networkSecurityGroups![0].rules[0].sourcePorts = ['49152']
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('uses the same explicit listener for HTTP and HTTPS CONNECT but separately matches the original upstream protocol and port', () => {
    const topology = applicationFirewallTopology(), request = { ...applicationFirewallRequest(), scheme: 'http' as const, port: 80 }
    const collection = topology.application!.services[0].firewallProxy!.collections[0]
    if (collection.type !== 'application') throw new Error('Expected the original application collection')
    collection.rules[0].protocol = 'http'; collection.rules[0].port = 80
    topology.inventory!.networkSecurityGroups![0].rules[0].destinationPorts = ['80']
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![0].forward.tuple?.destinationPort).toBe(3128)
    expect(result.connections![1].forward.tuple?.destinationPort).toBe(80)
    expect(evaluateApplication(topology, { ...request, scheme: 'https' }).configuration).toBe('not-assessed')
  })

  it('requires an application allow, preserves explicit deny and never treats network precedence as application SNAT', () => {
    const topology = applicationFirewallTopology(), request = applicationFirewallRequest(), config = topology.application!.services[0].firewallProxy!
    config.collections[0].action = 'deny'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    config.collections[0].action = 'allow'
    config.collections.unshift({ id: 'later-network', groupId: 'later-group', groupPriority: 60000, priority: 60000, action: 'allow',
      type: 'network', rules: [{ id: 'network-first', protocol: 'tcp', sourcePrefixes: ['100.64.1.0/24'], destinationPrefixes: ['10.93.1.0/24'], destinationPorts: [443] }] })
    const network = evaluateApplication(topology, request)
    expect(network.configuration).toBe('not-assessed')
    expect(network.decisions[0]).toMatchObject({ evidence: { ruleType: 'network', collectionId: 'later-network', ruleId: 'network-first' } })
    expect(network.connections).toEqual([])
    config.collections = []
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it.each(['configuration', 'parentPolicy', 'dnat', 'threatIntelligence', 'idps', 'tlsInspection', 'provisioningState'] as const)(
    'does not pass unknown %s evidence', (field) => {
      const topology = applicationFirewallTopology()
      topology.application!.services[0].firewallProxy![field] = 'unknown'
      expect(evaluateApplication(topology, applicationFirewallRequest()).configuration).toBe('not-assessed')
    })

  it('keeps listener mismatch, filtering and route failures separate from unavailable configuration', () => {
    const topology = applicationFirewallTopology(), request = applicationFirewallRequest()
    expect(evaluateApplication(topology, { ...request, proxyPort: 3129 }).configuration).toBe('violated')
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['192.0.2.0/24']
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.1.0/26']
    topology.inventory!.routerSnatPolicies = [{ owner: { kind: 'appliance', id: 'firewall' }, kind: 'firewall-network-rules', publicIpIds: [], privateRanges: ['0.0.0.0/0'] }]
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
    topology.vnetPeerings.push({ ...structuredClone(topology.vnetPeerings[0]), id: 'competing-client', vnetBId: 'isolated' })
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    topology.vnetPeerings.pop()
    topology.vnetPeerings[1].enabled = false
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
  })

  it('rejects malformed, ambiguous or dangling original policy declarations without weakening native admission', () => {
    const edits: ((topology: ReturnType<typeof applicationFirewallTopology>) => void)[] = [
      (topology) => { topology.application!.services[0].firewallProxy!.dnsBindings[0].backend = { workloadId: 'backend-vm', nicId: 'invented-nic', ipConfigurationId: 'backend-ip' } },
      (topology) => { topology.application!.services[0].firewallProxy!.collections.push(structuredClone(topology.application!.services[0].firewallProxy!.collections[0])) },
      (topology) => { topology.application!.services[0].firewallProxy!.collections[0].rules[0].sourcePrefixes = ['100.64.1.4/24'] },
      (topology) => { Object.assign(topology.application!.services[0].firewallProxy!, { ignored: true }) },
      (topology) => { topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].name = 'NotFirewallSubnet' },
    ]
    for (const edit of edits) {
      const topology = applicationFirewallTopology()
      edit(topology)
      expect(() => parseAzNetTopology(topology)).toThrow()
    }
    expect(() => validateApplicationRequest({ ...applicationFirewallRequest(), destinationAddress: '10.93.1.4' })).toThrow()
  })
})

describe('optional application inventory admission', () => {
  it.each(['full'] as const)('round trips original %s identities without changing native simulation or legacy saves', (mode) => {
    const topology = applicationFixture(mode), original = structuredClone(topology)
    const parsed = parseAzNetTopology(topology)
    expect(parsed.application).toEqual(topology.application)
    const legacy = structuredClone(topology)
    delete legacy.application
    const native = (value: typeof topology) => simulateAzNet(value)
    expect(native(parsed)).toEqual(native(legacy))
    const legacyParsed = parseAzNetTopology(legacy)
    expect(Object.hasOwn(legacyParsed, 'application')).toBe(false)
    expect(executePlatform({ contractVersion: 1, operation: 'validate', document: { mode, topology: legacy } }).status).toBe('complete')
    expect(topology).toEqual(original)
    const exported = JSON.parse(JSON.stringify(parsed))
    expect((exported.version === 1 ? validateTopology(exported) : parseAzNetTopology(exported)).application).toEqual(original.application)
  })

  it.each([
    ['future inventory version', (topology: ReturnType<typeof applicationFixture>) => { Object.assign(topology.application!, { version: 2 }) }],
    ['unknown root property', (topology: ReturnType<typeof applicationFixture>) => { Object.assign(topology.application!, { ignored: true }) }],
    ['provider settings before provider implementation', (topology: ReturnType<typeof applicationFixture>) => { Object.assign(topology.application!.services[0], { listeners: [] }) }],
    ['duplicate service/profile IDs', (topology: ReturnType<typeof applicationFixture>) => { topology.application!.dnsProfiles[0].id = 'original-gateway' }],
    ['missing workload reference', (topology: ReturnType<typeof applicationFixture>) => { topology.application!.services[0].references.push({ kind: 'workload', workloadId: 'missing', nicId: 'original-nic', ipConfigurationId: 'original-ip' }) }],
    ['missing subnet owner', (topology: ReturnType<typeof applicationFixture>) => { topology.application!.services[0].references.push({ kind: 'subnet', owner: { kind: 'vnet', id: 'missing' }, id: 'original-subnet' }) }],
    ['missing service owner', (topology: ReturnType<typeof applicationFixture>) => { topology.application!.services[0].owner = { kind: 'vnet', id: 'missing' } }],
    ['oversized services', (topology: ReturnType<typeof applicationFixture>) => {
      topology.application!.services = Array.from({ length: 33 }, (_, index) => ({ ...topology.application!.services[0], id: `service-${index}` }))
    }],
    ['oversized references', (topology: ReturnType<typeof applicationFixture>) => {
      topology.application!.services[0].references = Array.from({ length: 65 }, () => ({ kind: 'service', id: 'original-gateway' }))
    }],
    ['unbounded strings', (topology: ReturnType<typeof applicationFixture>) => { topology.application!.services[0].name = 'x'.repeat(121) }],
    ['unknown service kind', (topology: ReturnType<typeof applicationFixture>) => { Object.assign(topology.application!.services[0], { kind: 'arbitrary-provider' }) }],
    ['unknown reference field', (topology: ReturnType<typeof applicationFixture>) => { Object.assign(topology.application!.services[0].references[0], { extra: 'silently ignored' }) }],
  ])('rejects %s explicitly', (_label, mutate) => {
    const topology = applicationFixture()
    mutate(topology)
    expect(() => validateApplicationInventory(topology)).toThrow('Application:')
    expect(() => parseAzNetTopology(topology)).toThrow('Application:')
  })

  it('keeps reference types scoped to the original public IP and LB frontend/pool owners', () => {
    const topology = applicationFixture()
    const owner = { kind: 'vnet' as const, id: 'original-network' }
    topology.inventory!.publicIps.push({ id: 'pip', name: 'Frontend' })
    topology.inventory!.loadBalancers = [{ id: 'lb', name: 'Original LB', sku: 'Standard', owner,
      frontends: [{ id: 'frontend', name: 'Public', kind: 'public', publicIpId: 'pip' }], pools: [{ id: 'pool', name: 'Original pool', members: [] }],
      probes: [], rules: [], inboundNatRules: [], outboundRules: [] }]
    topology.application!.services[0].references.push({ kind: 'public-ip', id: 'pip' },
      { kind: 'load-balancer-frontend', loadBalancerId: 'lb', id: 'frontend' }, { kind: 'load-balancer-pool', loadBalancerId: 'lb', id: 'pool' })
    expect(() => validateApplicationInventory(topology)).not.toThrow()
    topology.application!.services[0].references.push({ kind: 'load-balancer-frontend', loadBalancerId: 'another-lb', id: 'frontend' })
    expect(() => validateApplicationInventory(topology)).toThrow('reference')
  })
  it('retains independently owned backend references without asserting cross-network reachability', () => {
    const topology = applicationFixture()
    if (topology.version !== 2) throw new Error('Azure topology required')
    topology.vnets.push({ ...structuredClone(topology.vnets[0]), id: 'other-network', prefixes: ['10.2.0.0/16'], subnets: [] })
    topology.application!.services[0].owner = { kind: 'vnet', id: 'other-network' }
    expect(() => validateApplicationInventory(topology)).not.toThrow()
    const result = evaluateApplication(topology, httpRequest())
    expect(result.configuration).toBe('not-assessed')
    expect([...applicationProjection(topology, { kind: 'vnet', id: 'original-network' }, result).workloadIds]).toEqual(['original-vm'])
    expect(applicationProjection(topology, { kind: 'vnet', id: 'other-network' }, result).workloadIds.size).toBe(0)
  })
  it('includes application entities in the existing aggregate node bound', () => {
    const input = applicationPlatformRequest()
    input.operation = 'validate'
    delete input.application
    input.document.topology.inventory!.networkSecurityGroups = Array.from({ length: 507 }, (_, index) => ({ id: `nsg-${index}`, name: `NSG ${index}`, rules: [] }))
    expect(executePlatform(input).status).toBe('complete')
    input.document.topology.application!.dnsProfiles.push({ ...input.document.topology.application!.dnsProfiles[0], id: 'over-budget' })
    expect(executePlatform(input)).toMatchObject({ status: 'invalid', errors: [{ message: 'Topology node limit exceeded.' }] })
  })
})

describe('application negotiation and safe requests', () => {
  it('requires explicit v2 negotiation and advertises only the qualified proxy providers', () => {
    const input = applicationPlatformRequest()
    expect(capabilities).toMatchObject({ contractVersion: 2, supportedContractVersions: [1, 2], application: { providers: ['application-gateway-tcp', 'azure-firewall-explicit-proxy', 'azure-firewall-application-proxy', 'application-gateway-http', 'application-gateway-firewall-composition'], minimumContractVersion: 2 } })
    expect(() => validateRequest({ ...input, contractVersion: 1 })).toThrow('contractVersion 2')
    expect(() => validateRequest({ ...input, contractVersion: 3 })).toThrow('version')
    const legacyEnvelope = { ...input, contractVersion: 1, operation: 'validate' }
    delete legacyEnvelope.application
    expect(() => validateRequest(legacyEnvelope)).toThrow('contractVersion 2')
    expect(() => validateRequest({ ...input, operation: 'simulate' })).toThrow('application operation')
    expect(() => validateRequest({ ...input, requirements: [] })).toThrow('separate')
    expect(() => validateApplicationRequest({ ...httpRequest(), version: 2 })).toThrow('version')
    expect(() => validateApplicationRequest({ ...httpRequest(), headers: { 'X-Forwarded-For': '10.1.1.4' } })).toThrow('field')
  })

  describe('original private Application Gateway TCP connections', () => {
    it('starts a separately routed backend connection at the instance address without granting client transit', () => {
      const topology = parseAzNetTopology(applicationTcpTopology()), original = structuredClone(topology)
      const result = evaluateApplication(topology, applicationTcpRequest())
      expect(result.configuration).toBe('satisfied')
      expect(result).toMatchObject({ kind: 'tcp', availability: 'not-assessed' })
      expect(result.connections?.map((connection) => [connection.id, connection.forward.tuple?.sourceAddress, connection.forward.tuple?.destinationAddress]))
        .toEqual([['client-to-proxy', '100.64.1.4', '10.92.1.10'], ['proxy-to-backend', '10.92.1.4', '10.93.1.4']])
      expect(result.connections?.every((connection) => connection.reply.session === 'conditional-response')).toBe(true)
      expect(result.connections?.[1].nsg.forward.checks).toEqual(expect.arrayContaining([expect.objectContaining({
        target: { kind: 'nic', id: 'backend-nic' }, tuple: expect.objectContaining({ sourceAddress: '10.92.1.4', destinationPort: 15433 }),
        uncertainty: { sourcePorts: [1024, 65535] },
      })]))
      expect(evaluateApplication(topology, applicationTcpRequest('isolated')).configuration).toBe('violated')
      expect(tracePacket(topology, { source: applicationTcpRequest().client,
        target: { kind: 'workload', workloadId: 'backend-vm', nicId: 'backend-nic', ipConfigurationId: 'backend-ip' },
        protocol: 'tcp', sourcePort: 49152, destinationPort: 15433 }).forward.routing).not.toBe('reachable')
      expect(topology).toEqual(original)
      expect(generateAzNetBicep(topology).warnings.join()).toContain('not an equivalent proxy deployment')
    })

    it('requires original listener, provisioning, allocation, health and supported payload configuration', () => {
      for (const [edit, expected] of [
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.frontendPort++ }, 'violated'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.declaredHealth = 'unknown' }, 'not-assessed'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.declaredHealth = 'unhealthy' }, 'violated'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.provisioningState = 'unknown' }, 'not-assessed'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { delete topology.application!.services[0].tcpProxy!.instanceAddress }, 'not-assessed'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.proxyProtocol = true }, 'not-assessed'],
        [(topology: ReturnType<typeof applicationTcpTopology>) => { topology.inventory!.capture = { version: 1, configurationComplete: false, resourceIds: {} } }, 'not-assessed'],
      ] as const) {
        const topology = applicationTcpTopology(); edit(topology)
        const result = evaluateApplication(parseAzNetTopology(topology), applicationTcpRequest())
        expect(result.configuration).toBe(expected)
        expect(result.connections).toEqual([])
        expect(result.availability).toBe('not-assessed')
      }
      expect(() => validateApplicationRequest({ ...applicationTcpRequest(), scheme: 'tls' })).toThrow('field')
    })

    it('checks both independent return paths and does not mistake an allowed client leg for an upstream response', () => {
      for (const [subnetId, prefix, connectionId] of [
        ['proxy-subnet', '100.64.1.0/24', 'client-to-proxy'],
        ['backend-subnet', '10.92.1.0/24', 'proxy-to-backend'],
      ]) {
        const topology = applicationTcpTopology()
        topology.vnets.find((vnet) => vnet.subnets.some((subnet) => subnet.id === subnetId))!.subnets[0].routeTableId = 'discard-return'
        topology.udrTables.push({ id: 'discard-return', name: 'Discard proxy response', disableBgpRoutePropagation: false,
          routes: [{ id: 'discard-proxy', name: 'DiscardProxy', prefix, nextHopType: 'None', enabled: true }] })
        const result = evaluateApplication(parseAzNetTopology(topology), applicationTcpRequest())
        expect(result.configuration).toBe('violated')
        expect(result.connections?.find((connection) => connection.id === connectionId)).toMatchObject({
          forward: { routing: 'reachable' }, reply: { routing: 'unreachable' },
        })
        expect(result.decisions.at(-1)?.outcome).not.toBe('satisfied')
      }
      const topology = applicationTcpTopology()
      topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['100.64.1.4']
      const denied = evaluateApplication(topology, applicationTcpRequest())
      expect(denied.configuration).toBe('violated')
      expect(denied.connections?.[1].nsg.forward.outcome).toBe('denied')
      expect(denied.connections?.[1].reply.session).toBeUndefined()
      topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.1.4']
      topology.inventory!.networkSecurityGroups![0].rules[0].sourcePorts = ['49152']
      expect(evaluateApplication(topology, applicationTcpRequest()).configuration).toBe('not-assessed')
    })

    it('rejects fabricated original bindings, shared instance/frontend addresses and mixed-service gateway subnets', () => {
      for (const edit of [
        (topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.backend.nicId = 'missing' },
        (topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.instanceAddress = '10.92.1.10' },
        (topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.subnetId = 'backend-subnet' },
        (topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].tcpProxy!.rulePriority = 0 },
        (topology: ReturnType<typeof applicationTcpTopology>) => { Object.assign(topology.application!.services[0].tcpProxy!, { sku: ['Standard_v2'] }) },
        (topology: ReturnType<typeof applicationTcpTopology>) => { Object.assign(topology.application!.services[0].tcpProxy!, { provisioningState: ['succeeded'] }) },
        (topology: ReturnType<typeof applicationTcpTopology>) => { topology.application!.services[0].kind = 'front-door' },
      ]) {
        const topology = applicationTcpTopology(); edit(topology)
        expect(() => parseAzNetTopology(topology)).toThrow('Application:')
      }
    })
  })
  it('normalizes only explicit safe hostname and absolute-path syntax without URL resolution', () => {
    expect(normalizeApplicationHost('APP.Example.test.')).toBe('app.example.test')
    expect(normalizeApplicationPath('/catalog/%aa')).toBe('/catalog/%AA')
    for (const host of ['https://app.test/', 'a.test:443', '*.test', '127.0.0.1', 'a..test', 'a_test', 'x'.repeat(64) + '.test', 'a.test/']) expect(() => normalizeApplicationHost(host)).toThrow()
    for (const path of ['relative', '//remote.test/', '/a?query=secret', '/a#fragment', '/a\\b', '/a/../b', '/a/%2e%2e/b', '/a%2fb', '/%252e/', '/%', '/%00', '/a b']) expect(() => normalizeApplicationPath(path)).toThrow()
    for (const override of [{ port: 0 }, { scheme: 'ftp' }, { client: { kind: 'external', address: '10.0.0.1' } }, { client: { kind: 'workload', workloadId: 'only-one-id' } }]) expect(() => validateApplicationRequest({ ...httpRequest(), ...override })).toThrow()
    for (const override of [{ cache: 'cached' }, { evaluatedAt: 'now' }, { evaluatedAt: '2026-02-31T00:00:00.000Z' }, { evaluatedAt: '2026-11-16' }]) expect(() => validateApplicationRequest({ ...dnsRequest(), ...override })).toThrow()
  })
})

describe('separate bounded offline evidence', () => {
  it('keeps all HTTP stages and unknown prerequisites unassessed without inventing packets or TLS availability', () => {
    const topology = applicationFixture(), result = evaluateApplication(topology, httpRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.availability).toBe('not-assessed')
    expect(result.decisions.map((entry) => entry.kind)).toEqual(['listener-match', 'request-route', 'network-leg', 'network-leg', 'response-assumption'])
    expect(result.decisions.every((entry) => entry.outcome === 'not-assessed' && entry.provenance === 'unsupported-provider')).toBe(true)
    expect(result.uncertainties).toHaveLength(5)
    expect(result.decisions.filter((entry) => entry.kind === 'network-leg').map((entry) => entry.evidence)).toEqual([
      { leg: 'client-to-proxy', source: httpRequest().client, target: { kind: 'service', id: 'original-gateway' }, before: null, after: null, packetEvidence: null },
      { leg: 'proxy-to-backend', source: { kind: 'service', id: 'original-gateway' }, target: null, before: null, after: null, packetEvidence: null },
    ])
    const projection = applicationProjection(topology, { kind: 'vnet', id: 'original-network' }, result)
    expect([...projection.subnetIds]).toEqual(['original-subnet'])
    expect([...projection.workloadIds]).toEqual(['original-vm'])
    expect(applicationProjection(topology, { kind: 'vnet', id: 'other' }, result).subnetIds.size).toBe(0)
    topology.inventory!.workloads = []
    topology.application!.services[0].references = []
    expect(applicationProjection(topology, { kind: 'vnet', id: 'original-network' }, result).workloadIds.size).toBe(0)
  })
  it('aggregates unknown prerequisites conservatively while preserving independent definite failures', () => {
    const decision = evaluateApplication(applicationFixture(), httpRequest()).decisions[0]
    expect(aggregateApplicationDecisions('http', [])).toBe('not-assessed')
    expect(aggregateApplicationDecisions('http', [{ ...decision, outcome: 'satisfied' }, decision])).toBe('not-assessed')
    expect(aggregateApplicationDecisions('http', [decision, { ...decision, outcome: 'violated' }])).toBe('violated')
    expect(aggregateApplicationDecisions('http', [{ ...decision, outcome: 'satisfied' }])).toBe('not-assessed')
    const complete = evaluateApplication(applicationFixture(), httpRequest()).decisions.map((entry) => ({ ...entry, outcome: 'satisfied' as const }))
    expect(aggregateApplicationDecisions('http', complete)).toBe('not-assessed')
    expect(aggregateApplicationDecisions('dns', complete)).toBe('not-assessed')
    const dns = evaluateApplication(applicationFixture(), dnsRequest()).decisions[0]
    if (dns.kind !== 'dns-selection') throw new Error('DNS decision required')
    const known = { ...dns, outcome: 'satisfied' as const, evidence: { ...dns.evidence, method: 'Priority', ttl: 30,
      candidates: [{ endpointId: 'original-endpoint', name: 'origin.example.test', enabled: true as const, health: 'healthy' as const }] } }
    expect(aggregateApplicationDecisions('dns', [known])).toBe('satisfied')
    expect(aggregateApplicationDecisions('dns', [{ ...known, evidence: { ...known.evidence, candidates: [{ ...known.evidence.candidates[0], health: 'unknown' }] } }])).toBe('not-assessed')
  })
  it('never invokes fetch or folds DNS selection into an HTTP hop; missing references fail admission', () => {
    const fetch = vi.fn(() => { throw new Error('network forbidden') })
    vi.stubGlobal('fetch', fetch)
    try {
      const input = applicationPlatformRequest('full', 'dns'), result = executePlatform(input)
      expect(result.status).toBe('not assessed')
      expect(result.simulation).toBeUndefined()
      expect(result.packet).toBeUndefined()
      expect(result.application?.decisions).toMatchObject([{ kind: 'dns-selection', outcome: 'not-assessed', evidence: { method: null, candidates: [], ttl: null, cache: 'fresh' } }])
      expect(fetch).not.toHaveBeenCalled()
      input.application = { ...httpRequest(), serviceId: 'missing' }
      expect(executePlatform(input)).toMatchObject({ status: 'invalid', errors: [{ code: 'INVALID_REQUEST_OR_TOPOLOGY' }] })
      input.application = { ...httpRequest(), client: { kind: 'workload', workloadId: 'missing', nicId: 'original-nic', ipConfigurationId: 'original-ip' } }
      expect(executePlatform(input).status).toBe('invalid')
    } finally { vi.unstubAllGlobals() }
  })
})
