import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { aggregateApplicationDecisions, evaluateApplication } from './application'
import type { ApplicationRequest } from './application'
import { ApplicationFlowPanel } from './ApplicationFlowPanel'
import { parseAzNetTopology } from './azure-net/admission'
import { lookupSubnetEffectiveRoute, simulateAzNet } from './azure-net/engine'
import { resolveFirewallPolicy } from './firewall-policy'
import { attachFirewallPolicy, cloneFirewallPolicy } from './firewall-policy-edit'
import { pruneDeletedInventory } from './inventory'
import { applicationHttpRequest } from '../tests/fixtures/application-http'
import { applicationHttpFirewallRequest, applicationHttpFirewallTopology, applicationInspectedFrontendTopology } from '../tests/fixtures/application-http-firewall'

describe('bounded AppGW / Firewall compositions', () => {
  it('qualifies the inspected gallery design without converting declared TLS into executed inspection', () => {
    const raw = readFileSync(resolve('samples', 'azure-net', 'appgw-behind-firewall.json'), 'utf8')
    expect(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', 'appgw-behind-firewall.json'), 'utf8')).toBe(raw)
    const topology = parseAzNetTopology(JSON.parse(raw))
    const request: Extract<ApplicationRequest, { kind: 'http' }> = {
      version: 1, kind: 'http', serviceId: 'appgw', frontendId: 'private', sourcePort: 49152,
      client: { kind: 'workload', workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
      scheme: 'https', host: 'app.example.test', port: 443, path: '/',
    }
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result.connections!.map(connection => connection.id)).toEqual(['client-to-proxy', 'firewall-to-gateway', 'proxy-to-backend'])
    const [client, intermediate, backend] = result.connections!
    expect(client.forward.tuple).toMatchObject({ sourceAddress: '192.168.10.4', destinationAddress: '192.168.200.4', sourcePort: 49152, destinationPort: 443 })
    expect(client.forward.native).toMatchObject({ status: 'proxy-intercepted' })
    expect(intermediate.forward.tuple).toMatchObject({ sourceAddress: '192.168.100.4', destinationAddress: '192.168.200.4', destinationPort: 443 })
    expect(intermediate.returnVariants).toHaveLength(59)
    expect(new Set(intermediate.returnVariants!.map(leg => leg.tuple!.destinationAddress)).size).toBe(59)
    expect(intermediate.returnVariants!.every(leg => leg.routing === 'reachable')).toBe(true)
    expect(backend.forward.tuple).toMatchObject({ sourceAddress: '192.168.200.7', destinationAddress: '192.168.1.4', destinationPort: 443 })
    for (const connection of result.connections!) {
      expect(connection.forward.routing).toBe('reachable')
      expect(connection.reply.routing).toBe('reachable')
      expect(connection.nsg.reply).toMatchObject({ outcome: 'allowed', conditionalResponse: true })
    }
    expect(result.http).toMatchObject({ backendScheme: 'https', backendPort: 443,
      appendedXForwardedFor: '192.168.100.4', transportPeerUncertainty: ['192.168.100.0/26'] })
    expect(result.decisions.find(decision => decision.id === 'frontend-firewall')).toMatchObject({
      outcome: 'satisfied', evidence: { policyId: 'web-policy', ruleId: 'client-to-appgw', dnsBindingId: 'appgw-frontend-binding',
        ruleType: 'application', sourceTranslation: 'instance', tlsInspection: 'declared-not-executed',
        certificateTrust: 'not-assessed', handshake: 'not-assessed', inspectionOutcome: 'not-assessed' },
    })
    const policy = resolveFirewallPolicy(topology, 'firewall')!
    expect(policy).toMatchObject({ sku: 'Premium', tlsInspection: 'enabled', dnat: 'none',
      dnsBindings: [{ backend: { kind: 'application-frontend', serviceId: 'appgw', frontendId: 'private' } }] })
    policy.collections[0].action = 'deny'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    policy.collections[0].action = 'allow'
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')

    topology.udrTables.push({ id: 'partial-instance-return', name: 'Partial Firewall instance return', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop-upper-instances', name: 'Drop upper half of Firewall subnet', prefix: '192.168.100.32/27', nextHopType: 'None', enabled: true }] })
    topology.vnets[0].subnets.find(subnet => subnet.id === 'appgw-subnet')!.routeTableId = 'partial-instance-return'
    const partial = evaluateApplication(topology, request)
    expect(partial.configuration).toBe('not-assessed')
    const replies = partial.connections!.find(connection => connection.id === 'firewall-to-gateway')!
    expect(replies.returnVariants!.find(leg => leg.tuple!.destinationAddress === '192.168.100.4')!.routing).toBe('reachable')
    expect(replies.returnVariants!.find(leg => leg.tuple!.destinationAddress === '192.168.100.32')!.routing).toBe('unreachable')
    expect(replies.reply.routing).toBe('not-assessed')
  })

  it('composes declared inspected HTTPS through three original independent connections without trust imports', () => {
    const topology = applicationInspectedFrontendTopology()
    const result = evaluateApplication(topology, { ...applicationHttpRequest(), sourcePort: 55000 })
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result).not.toHaveProperty('firewallControls')
    expect(result.connections!.map(connection => connection.id)).toEqual(['client-to-proxy', 'firewall-to-gateway', 'proxy-to-backend'])
    const [client, intermediate, backend] = result.connections!
    expect(client.forward.native).toMatchObject({ status: 'proxy-intercepted' })
    expect(client.forward.tuple).toMatchObject({ sourceAddress: '100.64.1.4', sourcePort: 55000, destinationAddress: '10.92.1.10', destinationPort: 443 })
    expect(intermediate.forward.tuple).toMatchObject({ sourceAddress: '10.92.2.4', sourcePort: 49152, destinationAddress: '10.92.1.10', destinationPort: 443 })
    expect(intermediate.forward.steps.at(-1)).toMatchObject({ entity: { kind: 'application-frontend', id: 'appgw/private' },
      uncertainty: { sourceAddressPrefixes: ['10.92.2.0/26'], sourcePorts: [1024, 65535] } })
    expect(intermediate.returnVariants).toHaveLength(59)
    expect(new Set(intermediate.returnVariants!.map(leg => leg.tuple!.destinationAddress)).size).toBe(59)
    expect(intermediate.returnVariants!.every(leg => leg.routing === 'reachable')).toBe(true)
    expect(backend.forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: '10.93.1.4', destinationPort: 443 })
    for (const connection of result.connections!) {
      expect(connection.forward.routing).toBe('reachable')
      expect(connection.reply.routing).toBe('reachable')
      expect(connection.nsg.reply).toMatchObject({ outcome: 'allowed', conditionalResponse: true })
    }
    expect(result.decisions.find(decision => decision.kind === 'firewall-stage')).toMatchObject({
      outcome: 'satisfied', evidence: { applianceId: 'firewall', policyId: 'original-policy', ruleId: 'inspected-rule',
        dnsBindingId: 'frontend-dns', ruleType: 'application', sourceTranslation: 'instance', tlsInspection: 'declared-not-executed',
        certificateTrust: 'not-assessed', handshake: 'not-assessed', inspectionOutcome: 'not-assessed' },
    })
    expect(result.http).toMatchObject({ appendedXForwardedFor: '10.92.2.4', transportPeerUncertainty: ['10.92.2.0/26'], backendScheme: 'https' })
    expect(aggregateApplicationDecisions('http', result.decisions.filter(decision => decision.id !== 'firewall-to-gateway'))).toBe('not-assessed')
    expect(aggregateApplicationDecisions('http', result.decisions, result.connections!.filter(connection => connection.id !== 'firewall-to-gateway'))).toBe('not-assessed')
  })

  it('preserves ordered path-selected HTTPS identity and rejects independent wire-SNI inputs', () => {
    const topology = applicationInspectedFrontendTopology(), gateway = topology.application!.services[0].httpProxy!
    gateway.pathMap = { id: 'original-path-map', backends: [{ poolId: 'original-path-pool', backend: { ...gateway.backend },
      backendScheme: 'https', backendPort: 443, declaredHealth: 'healthy' }],
    rules: [{ id: 'original-path-rule', paths: ['/Images/*'], poolId: 'original-path-pool' }] }
    const request = { ...applicationHttpRequest(), path: '/IMAGES/unchanged' }
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.http!.path).toBe('/IMAGES/unchanged')
    expect(result.decisions.find(decision => decision.kind === 'request-route')).toMatchObject({
      evidence: { poolId: 'original-path-pool', pathRuleId: 'original-path-rule', selection: 'path-rule' },
    })
    Object.assign(request, { sni: 'different.example.test' })
    expect(() => evaluateApplication(topology, request)).toThrow()
  })

  it.each(['standard', 'unknown-tls', 'off-tls', 'unknown-rule', 'false-rule', 'nonselected-rule', 'wildcard', 'idps', 'ti',
    'parent', 'incomplete', 'dns-unknown', 'dnat', 'no-host', 'wrong-host', 'no-source-port', 'no-frontend', 'unknown-allocation', 'http-backend'] as const)(
    'does not qualify inspected frontend composition with %s', field => {
      const topology = applicationInspectedFrontendTopology(), request = applicationHttpRequest()
      const policy = resolveFirewallPolicy(topology, 'firewall')!, collection = policy.collections[0]
      const gateway = topology.application!.services[0].httpProxy!
      if (collection.type !== 'application') throw new Error('Expected application fixture')
      if (field === 'standard') policy.sku = 'Standard'
      if (field === 'unknown-tls') policy.tlsInspection = 'unknown'
      if (field === 'off-tls') policy.tlsInspection = 'off'
      if (field === 'unknown-rule') collection.rules[0].terminateTls = 'unknown'
      if (field === 'false-rule') collection.rules[0].terminateTls = false
      if (field === 'nonselected-rule') collection.rules.unshift({ ...collection.rules[0], id: 'first-uninspected', terminateTls: false })
      if (field === 'wildcard') collection.rules[0].targetFqdns = ['*']
      if (field === 'idps') policy.idps = 'alert'
      if (field === 'ti') policy.threatIntelligence = 'deny'
      if (field === 'parent') policy.parentPolicy = 'unknown'
      if (field === 'incomplete') policy.configuration = 'unknown'
      if (field === 'dns-unknown') policy.dnsProxy.enabled = 'unknown'
      if (field === 'dnat') policy.dnat = 'declared'
      if (field === 'no-host') delete gateway.listener.host
      if (field === 'wrong-host') gateway.listener.host = 'other.example.test'
      if (field === 'no-source-port') delete request.sourcePort
      if (field === 'no-frontend') delete request.frontendId
      if (field === 'unknown-allocation') delete gateway.frontends.find(frontend => frontend.kind === 'private')!.address
      if (field === 'http-backend') gateway.backendScheme = 'http'
      const result = evaluateApplication(topology, request)
      expect(result.configuration).not.toBe('satisfied')
      expect(result.connections?.some(connection => connection.id === 'firewall-to-gateway')).not.toBe(true)
    })

  it('keeps network precedence, native interception and original DNS/frontend identity independent', () => {
    const topology = applicationInspectedFrontendTopology(), policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.collections.push({ id: 'network-first', groupId: 'original-group', groupPriority: 100, priority: 200, action: 'allow', type: 'network',
      rules: [{ id: 'network-first-rule', sourcePrefixes: ['100.64.1.0/24'], destinationPrefixes: ['10.92.1.0/24'], destinationPorts: [443], protocol: 'tcp' }] })
    expect(evaluateApplication(topology, applicationHttpRequest()).configuration).toBe('not-assessed')
    policy.collections.pop()
    const foreign = structuredClone(topology.application!.services[0])
    foreign.id = 'foreign-appgw'; foreign.owner = { kind: 'vnet', id: 'foreign' }; foreign.references = []
    foreign.httpProxy!.subnetId = 'foreign-subnet'
    const network = structuredClone(topology.vnets.find(vnet => vnet.id === 'proxy')!)
    network.id = 'foreign'; network.appliances = []; network.subnets = [{ ...network.subnets[0], id: 'foreign-subnet' }]
    topology.vnets.push(network); topology.application!.services.push(foreign)
    policy.dnsBindings[0].backend = { kind: 'application-frontend', serviceId: foreign.id, frontendId: 'private' }
    expect(evaluateApplication(topology, applicationHttpRequest()).configuration).toBe('not-assessed')
    policy.dnsBindings[0].backend = { kind: 'application-frontend', serviceId: 'appgw', frontendId: 'private' }
    topology.udrTables.find(table => table.id === 'client-interception')!.routes[0].enabled = false
    const direct = evaluateApplication(topology, applicationHttpRequest())
    expect(direct.decisions.some(decision => decision.kind === 'firewall-stage')).toBe(false)
    expect(direct.connections?.map(connection => connection.id)).not.toContain('firewall-to-gateway')
  })

  it.each(['client-reply', 'instance-reply', 'backend-reply', 'filtering', 'second-stage'] as const)(
    'requires the independent %s witness rather than reversing another connection', failure => {
      const topology = applicationInspectedFrontendTopology()
      if (failure === 'filtering') topology.inventory!.networkSecurityGroups![0].rules[0].action = 'deny'
      if (failure === 'second-stage') {
        topology.udrTables.push({ id: 'backend-interception', name: 'Unsupported second stage', disableBgpRoutePropagation: false,
          routes: [{ id: 'second', name: 'Second Firewall stage', prefix: '10.93.1.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.2.4', enabled: true }] })
        topology.vnets.find(vnet => vnet.id === 'proxy')!.subnets[0].routeTableId = 'backend-interception'
      }
      if (failure === 'client-reply' || failure === 'instance-reply' || failure === 'backend-reply') {
        const [ownerId, subnetId, prefix] = failure === 'client-reply' ? ['proxy', 'firewall-subnet', '100.64.1.4/32']
          : failure === 'instance-reply' ? ['proxy', 'proxy-subnet', '10.92.2.32/27'] : ['backend', 'backend-subnet', '10.92.1.4/32']
        topology.udrTables.push({ id: 'failed-reply', name: 'Independent reply failure', disableBgpRoutePropagation: false,
          routes: [{ id: 'drop-reply', name: 'Drop independent response', prefix, nextHopType: 'None', enabled: true }] })
        topology.vnets.find(vnet => vnet.id === ownerId)!.subnets.find(subnet => subnet.id === subnetId)!.routeTableId = 'failed-reply'
      }
      const result = evaluateApplication(topology, applicationHttpRequest())
      expect(result.configuration).not.toBe('satisfied')
      if (failure === 'instance-reply') {
        const connection = result.connections!.find(connection => connection.id === 'firewall-to-gateway')!
        expect(connection.returnVariants!.find(leg => leg.tuple!.destinationAddress === '10.92.2.4')!.routing).toBe('reachable')
        expect(connection.returnVariants!.find(leg => leg.tuple!.destinationAddress === '10.92.2.32')!.routing).toBe('unreachable')
        expect(connection.reply.routing).toBe('not-assessed')
      }
      if (failure === 'second-stage') expect(result.connections!.map(connection => connection.id)).not.toContain('proxy-to-backend')
    })

  it('retains exact frontend bindings through copied-policy attachment and JSON while pruning removed originals', () => {
    const topology = applicationInspectedFrontendTopology()
    const copied = cloneFirewallPolicy(topology, 'original-policy', 'copied', 'Copied frontend policy')
    expect(resolveFirewallPolicy(copied, 'firewall')!.id).toBe('original-policy')
    const attached = attachFirewallPolicy(copied, 'firewall', 'copied')
    expect(evaluateApplication(parseAzNetTopology(JSON.parse(JSON.stringify(attached))), applicationHttpRequest()).configuration).toBe('satisfied')
    const deleted = structuredClone(attached)
    deleted.application!.services[0].httpProxy!.frontends[0].id = 'replacement'
    deleted.application!.services[0].httpProxy!.listener.frontendId = 'replacement'
    expect(() => parseAzNetTopology(JSON.parse(JSON.stringify(deleted)))).toThrow('original private HTTP')
    pruneDeletedInventory(deleted, attached)
    expect(deleted.inventory!.firewallPolicies!.every(policy => policy.dnsBindings.length === 0)).toBe(true)
    expect(evaluateApplication(parseAzNetTopology(JSON.parse(JSON.stringify(deleted))), { ...applicationHttpRequest(), frontendId: 'replacement' }).configuration).toBe('not-assessed')
    const invalid = structuredClone(attached)
    Object.assign(resolveFirewallPolicy(invalid, 'firewall')!.dnsBindings[0].backend, { address: '10.92.1.10' })
    expect(() => parseAzNetTopology(invalid)).toThrow()
  })

  it('does not silently attach a copied frontend policy or widen standalone frontend forwarding', () => {
    const topology = applicationInspectedFrontendTopology(), second = structuredClone(topology.vnets.find(vnet => vnet.id === 'proxy')!)
    second.id = 'second-vnet'; second.prefixes = ['10.97.0.0/16']
    second.subnets = [{ id: 'second-subnet', name: 'AzureFirewallSubnet', prefix: '10.97.1.0/26' }]
    second.appliances = [{ ...second.appliances[0], id: 'second-firewall', subnetId: 'second-subnet', privateIp: '10.97.1.4' }]
    topology.vnets.push(second)
    expect(() => attachFirewallPolicy(topology, 'second-firewall', 'original-policy')).toThrow('appliance-specific')
    const copied = cloneFirewallPolicy(topology, 'original-policy', 'copied', 'Copied')
    copied.inventory!.firewallPolicyAttachments = []
    const foreign = attachFirewallPolicy(copied, 'second-firewall', 'copied')
    expect(evaluateApplication(foreign, applicationHttpRequest()).configuration).not.toBe('satisfied')
    const policy = resolveFirewallPolicy(topology, 'firewall')!
    policy.tlsInspection = 'off'
    const collection = policy.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application fixture')
    collection.rules[0].terminateTls = false
    const result = evaluateApplication(topology, { version: 1, kind: 'firewall-proxy', client: applicationHttpRequest().client,
      scheme: 'https', host: 'app.example.test', port: 443, serviceId: 'firewall-service', mode: 'transparent', destinationAddress: '10.92.1.10', sourcePort: 49152 })
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections).toEqual([])
  })

  it.each(['application', 'network', 'dnat'] as const)('does not widen %s composition from enabled inspection declarations', mode => {
    for (const field of ['tlsInspection', 'idps', 'threatIntelligence'] as const) {
      const topology = applicationHttpFirewallTopology(mode), config = topology.application!.services.find(service => service.firewallProxy)!.firewallProxy!
      config.sku = 'Premium'
      if (field === 'tlsInspection') config.tlsInspection = 'enabled'
      else config[field] = 'deny'
      const result = evaluateApplication(topology, mode === 'dnat' ? applicationHttpFirewallRequest() : applicationHttpRequest())
      expect(result.configuration).not.toBe('satisfied')
      expect(result).not.toHaveProperty('firewallControls')
      expect(result.decisions.filter(decision => decision.kind === 'firewall-stage').every(decision => decision.outcome !== 'satisfied')).toBe(true)
    }
  })

  it.each([true, 'unknown'] as const)('keeps per-rule TLS %s out of successful application-rule composition under an off policy', terminateTls => {
    const topology = applicationHttpFirewallTopology('application'), config = topology.application!.services.find(service => service.firewallProxy)!.firewallProxy!
    config.sku = 'Premium'
    const collection = config.collections.find(collection => collection.type === 'application')!
    if (collection.type !== 'application') throw new Error('Expected application rules')
    collection.rules[0].terminateTls = terminateTls
    const result = evaluateApplication(topology, applicationHttpRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.decisions.find(decision => decision.kind === 'firewall-stage')!.outcome).toBe('not-assessed')
    expect(result.connections!.some(connection => connection.id === 'firewall-to-backend')).toBe(false)
  })
  it.each(['appgw-only', 'appgw-firewall-parallel', 'appgw-before-firewall'])(
    'qualifies the gallery %s example and its isolated failure experiment', (id) => {
      const read = (root: string) => JSON.parse(readFileSync(resolve(root, 'azure-net', `${id}.json`), 'utf8'))
      const raw = read('samples')
      expect(read(resolve('public', 'docs', 'samples'))).toEqual(raw)
      const topology = parseAzNetTopology(raw)
      const request: Extract<ApplicationRequest, { kind: 'http' }> = {
        version: 1, kind: 'http', serviceId: 'appgw', client: { kind: 'external', address: '198.51.100.10' },
        frontendId: 'public', sourcePort: 49152, scheme: 'https', host: 'app.example.test', port: 443, path: '/',
      }
      const result = evaluateApplication(topology, request)
      expect(result.configuration).toBe('satisfied')
      expect(result.availability).toBe('not-assessed')
      expect(result.connections).toHaveLength(2)
      expect(result.http).toMatchObject({ backendScheme: 'https', backendPort: 443, appendedXForwardedFor: '198.51.100.10' })
      const [client, backend] = result.connections!
      for (const [connection, firewall] of [[client, false], [backend, id === 'appgw-before-firewall']] as const) {
        for (const leg of [connection.forward, connection.reply]) {
          expect(leg.routing).toBe('reachable')
          expect(leg.steps.some((step) => step.entity.id === 'firewall')).toBe(firewall)
        }
        expect(connection.reply.session).toBe('conditional-response')
      }
      expect(backend.forward.tuple).toMatchObject({ sourceAddress: '192.168.200.7', destinationAddress: '192.168.1.4', destinationPort: 443 })
      if (id !== 'appgw-only') expect(resolveFirewallPolicy(topology, 'firewall')?.configuration).toBe('complete')
      const egress = lookupSubnetEffectiveRoute(simulateAzNet(topology).subnetTables['web-subnet'], '8.8.8.8')
      expect(egress).toMatchObject(id === 'appgw-only'
        ? { prefix: '0.0.0.0/0', source: 'System', nextHopType: 'Internet' }
        : { prefix: '0.0.0.0/0', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '192.168.100.4' })
      if (id === 'appgw-before-firewall') {
        topology.udrTables.find((table) => table.id === 'web-routes')!.routes.find((route) => route.id === 'appgw-return')!.enabled = false
      } else {
        topology.inventory!.networkSecurityGroups![0].rules[0].action = 'deny'
      }
      expect(evaluateApplication(topology, request).configuration).toBe('violated')
    },
  )

  it('presents separate proxy Path lanes with range-first evidence instead of an invented end-to-end tuple', () => {
    const topology = applicationHttpFirewallTopology('application')
    const result = evaluateApplication(topology, applicationHttpRequest())
    const html = renderToStaticMarkup(createElement(ApplicationFlowPanel, {
      topology, owner: { kind: 'vnet', id: 'proxy' }, result, onResult: () => {},
      serviceId: 'appgw', onServiceChange: () => {}, kind: 'http', onKindChange: () => {},
    }))
    expect(html.match(/class="flow-path"/g)).toHaveLength(1)
    expect(html.match(/class="packet-flow-lane flow-path-lane"/g)).toHaveLength(6)
    expect(html).toContain('data-testid="application-connection-firewall-to-backend"')
    expect(html).toContain('10.92.1.4:1024-65535 -&gt; 10.93.1.4:15433')
    expect(html).toContain('10.92.2.0/26:1024-65535 -&gt; 10.93.1.4:15433')
    expect(html).toContain('Model / representative values; not observed')
    expect(html).toContain('Conditional response path')
    expect(html).toContain('Before')
    expect(html).toContain('After')
    const stages = html.match(/<div class="packet-translation flow-path-tuples">.*?<\/div>/g) ?? []
    expect(stages).toHaveLength(result.connections!.reduce((count, connection) => count + connection.forward.steps.length + connection.reply.steps.length, 0))
    expect(stages.some((stage) => stage.includes('10.92.1.4:1024-65535') && stage.includes('10.93.1.4:15433'))).toBe(true)
  })

  it('keeps stopped proxy hops and null after-tuples visible without claiming translation or delivery', () => {
    const topology = applicationHttpFirewallTopology()
    topology.inventory!.networkSecurityGroups![0].rules[0].action = 'deny'
    const result = evaluateApplication(topology, applicationHttpRequest())
    const html = renderToStaticMarkup(createElement(ApplicationFlowPanel, {
      topology, owner: { kind: 'vnet', id: 'proxy' }, result, onResult: () => {},
      serviceId: 'appgw', onServiceChange: () => {}, kind: 'http', onKindChange: () => {},
    }))
    expect(result.connections!.some((connection) => connection.forward.steps.some((step) => step.after === null))).toBe(true)
    expect(html).toContain('Unknown (null)')
    expect(html).toContain('Application availability')
    expect(html).toContain('not-assessed')
    expect(html).toContain('NSG checks')
  })

  it('does not apply post-DNAT source uncertainty to the original connection input', () => {
    const topology = applicationHttpFirewallTopology('dnat')
    const result = evaluateApplication(topology, applicationHttpFirewallRequest())
    const html = renderToStaticMarkup(createElement(ApplicationFlowPanel, {
      topology, owner: { kind: 'vnet', id: 'proxy' }, result, onResult: () => {},
      serviceId: 'appgw', onServiceChange: () => {}, kind: 'http', onKindChange: () => {},
    }))
    expect(html).toContain('data-testid="application-connection-tuple">198.51.100.10:49152 -&gt; 203.0.113.20:8443')
    expect(html).toContain('10.92.2.0/26')
    expect(html).toContain('Before')
    expect(html).toContain('After')
    expect(html).toContain('<strong>Before (TCP)</strong><code>198.51.100.10:49152 -&gt; 203.0.113.20:8443</code>')
  })

  it.each(['forward', 'reply'] as const)('preserves consecutive %s handoff uncertainty independently for each proxy connection', (direction) => {
    const topology = applicationHttpFirewallTopology('application')
    const result = evaluateApplication(topology, applicationHttpRequest())
    for (const [index, connection] of result.connections!.entries()) {
      const before = { sourceAddress: `10.10.${index}.4`, destinationAddress: '10.93.1.4',
        protocol: 'tcp' as const, sourcePort: 12345, destinationPort: 15433 }
      const handoff = { ...before, sourceAddress: `172.20.${index}.4`, sourcePort: 22222 }
      const after = { ...before, sourceAddress: `172.21.${index}.4`, sourcePort: 33333 }
      connection[direction].steps = [
        { entity: { kind: 'appliance', id: 'first' }, before, after: handoff, evidence: 'First mapping',
          uncertainty: { sourceAddressPrefixes: [`172.20.${index}.0/24`], sourcePorts: [0, 65535] } },
        { entity: { kind: 'nat-gateway', id: 'second' }, before: handoff, after, evidence: 'Second mapping',
          uncertainty: { sourceAddressPrefixes: [`172.21.${index}.0/24`], sourcePorts: [1024, 65535] } },
      ]
      connection[direction === 'forward' ? 'reply' : 'forward'].steps = [
        { ...connection[direction].steps[1], entity: { kind: 'appliance', id: 'independent' } },
      ]
    }
    const html = renderToStaticMarkup(createElement(ApplicationFlowPanel, {
      topology, owner: { kind: 'vnet', id: 'proxy' }, result, onResult: () => {},
      serviceId: 'appgw', onServiceChange: () => {}, kind: 'http', onKindChange: () => {},
    }))
    const inputs = html.match(/<strong>Before \(TCP\)<\/strong><code>.*?<\/code>/g) ?? []
    for (const index of result.connections!.keys()) {
      const offset = index * 3 + (direction === 'forward' ? 0 : 1)
      expect(inputs[offset]).toContain(`10.10.${index}.4:12345`)
      expect(inputs[offset + 1]).toContain(`172.20.${index}.0/24:0-65535`)
      expect(inputs[index * 3 + (direction === 'forward' ? 2 : 0)]).toContain(`172.20.${index}.4:22222`)
    }
  })

  it('keeps parallel backend default-route egress out of the more-specific inbound HTTP connection', () => {
    const topology = applicationHttpFirewallTopology('parallel'), request = applicationHttpRequest()
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections).toHaveLength(2)
    expect(result.connections!.every((connection) => !connection.forward.steps.some((step) => step.entity.id === 'firewall'))).toBe(true)
    expect(result.connections![1].forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(result.http?.appendedXForwardedFor).toBe('100.64.1.4')
    topology.inventory!.publicIps.push({ id: 'gateway-public', name: 'Gateway ingress', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
    const config = topology.application!.services[0].httpProxy!
    config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'gateway-public' }); config.listener.frontendId = 'public'
    const external = evaluateApplication(topology, { ...request, frontendId: 'public', client: { kind: 'external', address: '198.51.100.10' } })
    expect(external.configuration).toBe('satisfied')
    expect(external.connections).toHaveLength(2)
    expect(external.connections!.every((connection) => !connection.forward.steps.some((step) => step.entity.id === 'firewall'))).toBe(true)
  })

  it('qualifies network-rule forwarding only with explicit policy, SNAT configuration and independent symmetric returns', () => {
    const topology = applicationHttpFirewallTopology(), request = applicationHttpRequest(), original = structuredClone(topology)
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result.decisions).toContainEqual(expect.objectContaining({ kind: 'firewall-stage', outcome: 'satisfied',
      evidence: expect.objectContaining({ ruleId: 'network-rule', ruleType: 'network', sourceTranslation: 'preserve' }) }))
    const connection = result.connections![1]
    expect(connection.forward.steps.some((step) => step.entity.id === 'firewall')).toBe(true)
    expect(connection.reply.steps.some((step) => step.entity.id === 'firewall')).toBe(true)
    expect(connection.forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(connection.forward.steps.at(-1)!.after?.sourceAddress).toBe('10.92.1.4')
    expect(connection.reply.tuple?.destinationAddress).toBe('10.92.1.4')
    expect(topology).toEqual(original)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).application).toEqual(topology.application)
    topology.udrTables.find((entry) => entry.id === 'backend-return')!.routes = topology.udrTables.find((entry) => entry.id === 'backend-return')!.routes.slice(0, 1)
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
  })

  it('does not turn a routed Firewall or unknown policy into an allow and preserves explicit network deny', () => {
    const topology = applicationHttpFirewallTopology(), request = applicationHttpRequest(), policy = topology.application!.services[1].firewallProxy!
    policy.collections[0].action = 'deny'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    policy.collections[0].action = 'allow'; policy.idps = 'unknown'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    policy.idps = 'off'; delete topology.inventory!.routerSnatPolicies
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('does not insert Firewall when only a less-specific default route remains on the AppGW forward leg', () => {
    const topology = applicationHttpFirewallTopology(), request = applicationHttpRequest()
    topology.udrTables.find((entry) => entry.id === 'gateway-forward')!.routes[0].prefix = '0.0.0.0/0'
    // The backend return still uses Firewall, so this is not a qualified symmetric network-rule stage.
    const asymmetric = evaluateApplication(topology, request)
    expect(asymmetric.configuration).toBe('not-assessed')
    expect(asymmetric.decisions.some((entry) => entry.kind === 'firewall-stage')).toBe(false)
    expect(asymmetric.connections![1].forward.steps.some((step) => step.entity.id === 'firewall')).toBe(false)
    delete topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
  })

  it('uses nondefault private SNAT ranges and independently checks every possible Firewall instance return', () => {
    const topology = applicationHttpFirewallTopology(), request = applicationHttpRequest()
    const snat = topology.inventory!.routerSnatPolicies![0]
    if (snat.kind !== 'firewall-network-rules') throw new Error('Expected Firewall SNAT configuration')
    snat.privateRanges = ['192.168.0.0/16']
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.2.0/26']
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![1].forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(result.connections![1].forward.steps.at(-1)!.after?.sourceAddress).toBe('10.92.2.4')
    expect(result.connections![1].returnVariants).toHaveLength(59)
    expect(result.connections![1].reply.steps.some((step) => step.after?.destinationAddress === '10.92.1.4')).toBe(true)
    topology.udrTables.find((entry) => entry.id === 'backend-return')!.routes.push({ id: 'one-instance-drop', name: 'One return split',
      prefix: '10.92.2.8/32', nextHopType: 'None', enabled: true })
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('retains a third, Firewall-sourced connection for application-rule interception, not network-rule SNAT', () => {
    const topology = applicationHttpFirewallTopology('application'), request = applicationHttpRequest()
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections!.map((connection) => connection.id)).toEqual(['client-to-proxy', 'proxy-to-backend', 'firewall-to-backend'])
    expect(result.connections![1].forward.native).toMatchObject({ status: 'proxy-intercepted' })
    expect(result.connections![1].forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(result.connections![2].forward.tuple?.sourceAddress).toBe('10.92.2.4')
    expect(result.connections![2].returnVariants).toHaveLength(59)
    expect(result.http?.appendedXForwardedFor).toBe('100.64.1.4')
    topology.application!.services[1].firewallProxy!.dnsBindings = []
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('keeps network-rule precedence and HTTP(S) backend protocol distinct for the intercepted connection', () => {
    const topology = applicationHttpFirewallTopology('application'), request = applicationHttpRequest(), config = topology.application!.services[1].firewallProxy!
    topology.application!.services[0].httpProxy!.backendScheme = 'https'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    const collection = config.collections[0]
    if (collection.type !== 'application') throw new Error('Expected application rule')
    collection.rules[0].protocol = 'https'
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
    config.collections.push({ id: 'later-network', groupId: 'later-group', groupPriority: 60000, priority: 60000, action: 'deny', type: 'network',
      rules: [{ id: 'deny-before-application', sourcePrefixes: ['10.92.1.0/24'], destinationPrefixes: ['10.93.1.0/24'], destinationPorts: [15433], protocol: 'tcp' }] })
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
  })

  it.each(['enhanced', 'traditional'] as const)('uses public Firewall DNAT to the explicit %s private frontend and the frontend-owned reply mapping', (deployment) => {
    const topology = applicationHttpFirewallTopology('dnat'), request = applicationHttpFirewallRequest(), config = topology.application!.services[0].httpProxy!
    config.deployment = deployment
    if (deployment === 'traditional') {
      topology.inventory!.publicIps.push({ id: 'gateway-public', name: 'Gateway public', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
      config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'gateway-public' })
    }
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.connections).toHaveLength(2)
    const client = result.connections![0], backend = result.connections![1]
    expect(client.forward.tuple).toMatchObject({ sourceAddress: '198.51.100.10', destinationAddress: '203.0.113.20', destinationPort: 8443 })
    expect(client.forward.steps.at(-1)!.after).toMatchObject({ sourceAddress: '10.92.2.4', destinationAddress: '10.92.1.10', destinationPort: 443 })
    expect(client.reply.tuple).toMatchObject({ sourceAddress: '10.92.1.10', destinationAddress: '10.92.2.4', sourcePort: 443 })
    expect(client.reply.steps.some((step) => step.after?.sourceAddress === '203.0.113.20' && step.after.destinationAddress === '198.51.100.10')).toBe(true)
    expect(backend.forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(result.http?.appendedXForwardedFor).toBe('10.92.2.4')
    expect(result.http?.transportPeerUncertainty).toEqual(['10.92.2.0/26'])
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).inventory?.routerDnatPolicies).toEqual(topology.inventory!.routerDnatPolicies)
  })

  it('keeps incorrect DNAT frontend/port, instance-return ambiguity and failed backend response explicit', () => {
    const topology = applicationHttpFirewallTopology('dnat'), request = applicationHttpFirewallRequest()
    expect(evaluateApplication(topology, { ...request, port: 8444 }).configuration).not.toBe('satisfied')
    expect(evaluateApplication(topology, { ...request, frontendId: 'invented' }).configuration).toBe('not-assessed')
    topology.inventory!.routerDnatPolicies![0].rules[0].translatedPort = 444
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    topology.inventory!.routerDnatPolicies![0].rules[0].translatedPort = 443
    topology.udrTables.push({ id: 'ambiguous-ingress-return', name: 'Split Firewall instance return', disableBgpRoutePropagation: false,
      routes: [{ id: 'instance-drop', name: 'Instance drop', prefix: '10.92.2.8/32', nextHopType: 'None', enabled: true }] })
    topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].routeTableId = 'ambiguous-ingress-return'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    topology.udrTables.find((entry) => entry.id === 'backend-return')!.routes.push({ id: 'backend-response-drop', name: 'Backend return drop',
      prefix: '10.92.1.0/24', nextHopType: 'None', enabled: true })
    delete topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].routeTableId
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
  })

  it('filters Firewall peer identity on the frontend and AppGW identity on the backend, never X-Forwarded-For', () => {
    const topology = applicationHttpFirewallTopology('dnat'), request = applicationHttpFirewallRequest()
    topology.inventory!.networkSecurityGroups!.push({ id: 'frontend-nsg', name: 'Frontend source filter', rules: [
      { id: 'allow-firewall', name: 'Allow Firewall instances', priority: 100, direction: 'inbound', action: 'allow', protocol: 'tcp',
        sources: ['10.92.2.0/26'], destinations: ['10.92.1.10'], sourcePorts: ['*'], destinationPorts: ['443'] },
      { id: 'deny-other', name: 'Deny others', priority: 200, direction: 'inbound', action: 'deny', protocol: 'any',
        sources: ['*'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['*'] },
    ] })
    topology.inventory!.nsgAssociations!.push({ owner: { kind: 'vnet', id: 'proxy' }, target: { kind: 'subnet', id: 'proxy-subnet' }, nsgId: 'frontend-nsg' })
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
    const rule = topology.inventory!.networkSecurityGroups!.at(-1)!.rules[0]
    rule.sources = ['10.92.2.4']
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    rule.sources = ['198.51.100.10']
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    rule.sources = ['10.92.2.0/26']
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.2.0/26']
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
  })

  it('requires the original DNAT policy and inverse return and refuses Firewall stages on both proxy legs', () => {
    const topology = applicationHttpFirewallTopology('dnat'), request = applicationHttpFirewallRequest()
    topology.application!.services[1].firewallProxy!.dnat = 'unknown'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    topology.application!.services[1].firewallProxy!.dnat = 'declared'
    topology.udrTables.push({ id: 'firewall-response', name: 'Broken inverse return', disableBgpRoutePropagation: false,
      routes: [{ id: 'external-drop', name: 'No external response', prefix: '198.51.100.10/32', nextHopType: 'None', enabled: true }] })
    topology.vnets.find((entry) => entry.id === 'proxy')!.subnets.find((entry) => entry.id === 'firewall-subnet')!.routeTableId = 'firewall-response'
    const broken = evaluateApplication(topology, request)
    expect(broken.configuration).toBe('violated')
    expect(broken.connections![0].reply.session).toBeUndefined()
    delete topology.vnets.find((entry) => entry.id === 'proxy')!.subnets.find((entry) => entry.id === 'firewall-subnet')!.routeTableId
    topology.udrTables.push({ id: 'second-stage', name: 'Unsupported second stage', disableBgpRoutePropagation: false,
      routes: [{ id: 'backend-stage', name: 'Backend via Firewall', prefix: '10.93.1.0/24', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.2.4', enabled: true }] })
    topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].routeTableId = 'second-stage'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    const target = topology.inventory!.routerDnatPolicies![0].rules[0].target
    if (!('kind' in target)) throw new Error('Expected original service frontend')
    target.serviceId = 'invented'
    expect(() => parseAzNetTopology(topology)).toThrow()
  })

  it('does not substitute an ordinary DNAT workload target for the selected original gateway frontend', () => {
    const topology = applicationHttpFirewallTopology('dnat')
    topology.inventory!.routerDnatPolicies![0].rules[0].target = {
      workloadId: 'backend-vm', nicId: 'backend-nic', ipConfigurationId: 'backend-ip',
    }
    topology.inventory!.networkSecurityGroups![0].rules[0].sources = ['10.92.0.0/16']
    topology.inventory!.networkSecurityGroups![0].rules[0].destinationPorts = ['*']
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    const result = evaluateApplication(topology, applicationHttpFirewallRequest())
    expect(result.configuration).toBe('not-assessed')
    expect(result.connections!.some((connection) => connection.id === 'proxy-to-backend')).toBe(false)
  })
})
