import { describe, expect, it } from 'vitest'
import { evaluateApplication, validateApplicationRequest } from './application'
import { parseAzNetTopology } from './azure-net/admission'
import { applicationHttpRequest, applicationHttpTopology } from '../tests/fixtures/application-http'
import { executePlatform } from './platform/service'
import { applicationTcpRequest, applicationTcpTopology } from '../tests/fixtures/application-tcp'
import { generateAzNetBicep } from './azure-net/bicep-export'

describe('original basic Application Gateway HTTP(S)', () => {
  it.each(['Standard_v2', 'WAF_v2'] as const)('qualifies %s separate connections without claiming HTTP, TLS or WAF availability', (sku) => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest()
    topology.application!.services[0].httpProxy!.sku = sku
    const original = structuredClone(topology), result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('satisfied')
    expect(result.availability).toBe('not-assessed')
    expect(result.connections).toHaveLength(2)
    expect(result.connections![0].forward.tuple).toMatchObject({ sourceAddress: '100.64.1.4', destinationAddress: '10.92.1.10', destinationPort: 443 })
    expect(result.connections![1].forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: '10.93.1.4', destinationPort: 15433 })
    expect(result.connections![1].reply.tuple).toMatchObject({ sourceAddress: '10.93.1.4', destinationAddress: '10.92.1.4', sourcePort: 15433 })
    expect(result.connections!.every((connection) => connection.reply.session === 'conditional-response')).toBe(true)
    expect(result.http).toEqual({ path: '/unchanged/path', backendScheme: 'http', backendPort: 15433, appendedXForwardedFor: '100.64.1.4' })
    expect(topology).toEqual(original)
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).application).toEqual(topology.application)
    expect(executePlatform({ contractVersion: 2, operation: 'application', application: request, document: { mode: 'full', topology } }).application).toEqual(result)
  })

  it.each(['traditional', 'enhanced'] as const)('selects original public ingress and independently returns in %s deployments', (deployment) => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest(), config = topology.application!.services[0].httpProxy!
    config.deployment = deployment
    topology.inventory!.publicIps.push({ id: 'gateway-public', name: 'Gateway frontend', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
    config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'gateway-public' }); config.listener.frontendId = 'public'
    const result = evaluateApplication(topology, { ...request, frontendId: 'public', client: { kind: 'external', address: '198.51.100.10' } })
    expect(result.configuration).toBe('satisfied')
    expect(result.connections![0].forward.tuple).toMatchObject({ sourceAddress: '198.51.100.10', destinationAddress: '203.0.113.10' })
    expect(result.connections![0].reply.tuple).toMatchObject({ sourceAddress: '203.0.113.10', destinationAddress: '198.51.100.10' })
    expect(result.connections![1].forward.tuple?.sourceAddress).toBe('10.92.1.4')
    expect(evaluateApplication(topology, { ...request, frontendId: 'public' }).configuration).toBe('not-assessed')
    expect(evaluateApplication(topology, { ...request, frontendId: undefined }).configuration).toBe('not-assessed')
    config.frontends = config.frontends.filter((frontend) => frontend.kind === 'public')
    expect(evaluateApplication(topology, { ...request, frontendId: undefined, client: { kind: 'external', address: '198.51.100.10' } }).configuration).toBe('satisfied')
  })

  it('distinguishes frontend, exact host, port and protocol mismatches from unknown allocation and health', () => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest(), config = topology.application!.services[0].httpProxy!
    config.listener.host = 'app.example.test'
    for (const change of [{ scheme: 'http' as const }, { port: 80 }, { host: 'other.example.test' }]) {
      expect(evaluateApplication(topology, { ...request, ...change }).configuration).toBe('violated')
    }
    expect(evaluateApplication(topology, { ...request, frontendId: 'invented' }).configuration).toBe('not-assessed')
    expect(evaluateApplication(topology, { ...request, client: { kind: 'external', address: '198.51.100.10' } }).configuration).toBe('not-assessed')
    config.declaredHealth = 'unknown'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    config.declaredHealth = 'unhealthy'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    config.declaredHealth = 'healthy'; delete config.instanceAddress
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('gates unknown deployment/WAF evidence separately from application routes and preserves TCP-only fallback', () => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest(), config = topology.application!.services[0].httpProxy!
    config.deployment = 'unknown'
    const unknown = evaluateApplication(topology, request)
    expect(unknown.configuration).toBe('not-assessed')
    expect(unknown.connections).toHaveLength(2)
    config.deployment = 'enhanced'; config.sku = 'WAF_v2'; config.waf = 'unknown'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    config.waf = 'disabled'
    delete topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].delegations
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    delete topology.application!.services[0].httpProxy
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it.each(['client', 'backend'] as const)('fails independent %s return routing without granting direct transit', (network) => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest()
    const source = network === 'client' ? 'proxy' : 'backend', destination = network === 'client' ? '100.64.1.0/24' : '10.92.1.0/24'
    topology.udrTables.push({ id: 'broken-return', name: 'Broken return', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop-response', name: 'Drop response', enabled: true, prefix: destination, nextHopType: 'None' }] })
    topology.vnets.find((entry) => entry.id === source)!.subnets[0].routeTableId = 'broken-return'
    const result = evaluateApplication(topology, request)
    expect(result.configuration).toBe('violated')
    expect(result.connections!.at(-1)!.reply.routing).toBe('unreachable')
    expect(result.connections!.at(-1)!.reply.session).toBeUndefined()
    expect(result.decisions.at(-1)!.outcome).toBe('not-assessed')
  })

  it('does not equate illustrative backend source ports with an allowed ephemeral-port range', () => {
    const topology = applicationHttpTopology()
    topology.inventory!.networkSecurityGroups![0].rules[0].sourcePorts = ['49152']
    expect(evaluateApplication(topology, applicationHttpRequest()).configuration).toBe('not-assessed')
  })

  it('keeps independently declared HTTP frontend/backend protocols, health and provisioning separate', () => {
    const topology = applicationHttpTopology(), request = { ...applicationHttpRequest(), scheme: 'http' as const, port: 80 }
    const config = topology.application!.services[0].httpProxy!
    config.listener.scheme = 'http'; config.listener.port = 80; config.backendScheme = 'https'
    expect(evaluateApplication(topology, request)).toMatchObject({ configuration: 'satisfied', availability: 'not-assessed', http: { backendScheme: 'https' } })
    config.provisioningState = 'unknown'
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
    config.provisioningState = 'succeeded'
    topology.inventory!.capture = { version: 1, configurationComplete: false, resourceIds: {} }
    expect(evaluateApplication(topology, request).configuration).toBe('not-assessed')
  })

  it('shares original physical allocations with an unchanged TCP provider without relabeling TCP as HTTP', () => {
    const topology = applicationTcpTopology(), request = applicationTcpRequest()
    const before = evaluateApplication(topology, request)
    topology.application!.services[0].httpProxy = applicationHttpTopology().application!.services[0].httpProxy
    topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].delegations = ['Microsoft.Network/applicationGateways']
    expect(evaluateApplication(topology, request)).toEqual(before)
    expect(evaluateApplication(topology, applicationHttpRequest()).configuration).toBe('satisfied')
    expect(generateAzNetBicep(topology).warnings.join()).toContain('not an equivalent HTTP deployment')
  })

  it('separates traditional management NSG constraints from enhanced data-path permission', () => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest(), config = topology.application!.services[0].httpProxy!
    topology.inventory!.publicIps.push({ id: 'public', name: 'Public', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
    config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'public' }); config.deployment = 'traditional'
    topology.inventory!.networkSecurityGroups!.push({ id: 'gateway-nsg', name: 'Gateway controls', rules: [
      { id: 'manager', name: 'Manager TCP', priority: 100, direction: 'inbound', action: 'allow', protocol: 'tcp',
        sources: ['GatewayManager'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['65200-65535'] },
      { id: 'data', name: 'Data TCP', priority: 200, direction: 'inbound', action: 'allow', protocol: 'tcp',
        sources: ['100.64.1.4'], destinations: ['10.92.1.10'], sourcePorts: ['*'], destinationPorts: ['443'] },
      { id: 'internet', name: 'Required management egress', priority: 100, direction: 'outbound', action: 'allow', protocol: 'any',
        sources: ['*'], destinations: ['Internet'], sourcePorts: ['*'], destinationPorts: ['*'] },
      { id: 'backend', name: 'Backend egress', priority: 200, direction: 'outbound', action: 'allow', protocol: 'tcp',
        sources: ['*'], destinations: ['10.93.1.4'], sourcePorts: ['*'], destinationPorts: ['15433'] },
      { id: 'deny-out', name: 'Deny outbound', priority: 300, direction: 'outbound', action: 'deny', protocol: 'any',
        sources: ['*'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['*'] },
    ] })
    topology.inventory!.nsgAssociations!.push({ owner: { kind: 'vnet', id: 'proxy' }, target: { kind: 'subnet', id: 'proxy-subnet' }, nsgId: 'gateway-nsg' })
    const group = topology.inventory!.networkSecurityGroups!.at(-1)!
    const full = evaluateApplication(topology, request)
    expect(full.decisions.find((entry) => entry.kind === 'gateway-readiness')).toMatchObject({ outcome: 'satisfied' })
    expect(full.configuration).toBe('satisfied')
    group.rules = group.rules.filter((rule) => rule.id !== 'internet')
    expect(evaluateApplication(topology, request).decisions.find((entry) => entry.kind === 'gateway-readiness')).toMatchObject({ outcome: 'violated' })
    config.deployment = 'enhanced'
    expect(evaluateApplication(topology, request).decisions.find((entry) => entry.kind === 'gateway-readiness')).toMatchObject({ outcome: 'satisfied' })
  })

  it('does not grant traditional network isolation from a private frontend or an inactive default route', () => {
    const topology = applicationHttpTopology(), request = applicationHttpRequest(), config = topology.application!.services[0].httpProxy!
    config.deployment = 'traditional'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    config.deployment = 'enhanced'
    topology.udrTables.push({ id: 'management-drop', name: 'Management drop', disableBgpRoutePropagation: false,
      routes: [{ id: 'default-drop', name: 'No default', prefix: '0.0.0.0/0', nextHopType: 'None', enabled: true }] })
    topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].routeTableId = 'management-drop'
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
    topology.inventory!.publicIps.push({ id: 'public', name: 'Public', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
    config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'public' }); config.deployment = 'traditional'
    expect(evaluateApplication(topology, request).configuration).toBe('violated')
    topology.udrTables[0].routes[0].nextHopType = 'Internet'
    expect(evaluateApplication(topology, request).configuration).toBe('satisfied')
  })

  it('rejects original-address collisions, reserved IPs, dangling listener bindings and ignored controls', () => {
    const edits: ((topology: ReturnType<typeof applicationHttpTopology>) => void)[] = [
      (topology) => { topology.application!.services[0].httpProxy!.instanceAddress = '10.92.1.10' },
      (topology) => { topology.application!.services[0].httpProxy!.instanceAddress = '10.92.1.3' },
      (topology) => { topology.application!.services[0].httpProxy!.listener.frontendId = 'invented' },
      (topology) => { Object.assign(topology.application!.services[0].httpProxy!, { rewrite: true }) },
      (topology) => { topology.application!.services[0].httpProxy!.backend.nicId = 'invented' },
    ]
    for (const edit of edits) {
      const topology = applicationHttpTopology(); edit(topology)
      expect(() => parseAzNetTopology(topology)).toThrow()
    }
    expect(() => validateApplicationRequest({ ...applicationHttpRequest(), sourcePort: 0 })).toThrow()
  })

  it('rejects mismatched, dynamically allocated and multiply owned public frontend bindings', () => {
    const topology = applicationHttpTopology(), config = topology.application!.services[0].httpProxy!
    topology.inventory!.publicIps.push({ id: 'public', name: 'Public', address: '203.0.113.10', sku: 'Standard', allocation: 'Static' })
    config.frontends.push({ id: 'public', kind: 'public', publicIpId: 'public' })
    expect(() => parseAzNetTopology(topology)).not.toThrow()
    const missing = structuredClone(topology)
    missing.inventory!.publicIps = []
    expect(() => parseAzNetTopology(missing)).toThrow()
    const dynamic = structuredClone(topology)
    dynamic.inventory!.publicIps[0].allocation = 'Dynamic'
    expect(() => parseAzNetTopology(dynamic)).toThrow()
    const duplicate = structuredClone(topology)
    duplicate.application!.services.push({ ...structuredClone(duplicate.application!.services[0]), id: 'another-gateway' })
    delete duplicate.application!.services[1].httpProxy!.instanceAddress
    duplicate.application!.services[1].httpProxy!.frontends = [{ id: 'public', kind: 'public', publicIpId: 'public' }]
    duplicate.application!.services[1].httpProxy!.listener.frontendId = 'public'
    expect(() => parseAzNetTopology(duplicate)).toThrow()
    const vmOwned = structuredClone(topology)
    vmOwned.inventory!.nics[0].ipConfigurations[0].publicIpId = 'public'
    expect(() => parseAzNetTopology(vmOwned)).toThrow()
  })
})
