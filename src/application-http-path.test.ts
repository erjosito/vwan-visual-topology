import { describe, expect, it } from 'vitest'
import { evaluateApplication, type HttpProxyConfiguration } from './application'
import { parseAzNetTopology } from './azure-net/admission'
import { applicationHttpPathRequest, applicationHttpPathTopology } from '../tests/fixtures/application-http-path'
import { applicationHttpRequest, applicationHttpTopology } from '../tests/fixtures/application-http'
import { applicationHttpFirewallRequest, applicationHttpFirewallTopology } from '../tests/fixtures/application-http-firewall'

describe('ordered original Application Gateway URL paths', () => {
  it('uses first listed match, not specificity or outer request priority, without mutating original IDs or input', () => {
    const topology = applicationHttpPathTopology(), config = topology.application!.services[0].httpProxy!
    config.pathMap!.rules.reverse()
    const before = structuredClone(topology)
    const first = evaluateApplication(topology, applicationHttpPathRequest())
    expect(first.configuration).toBe('satisfied')
    expect(first.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({
      evidence: { pathMapId: 'url-path-map', pathRuleId: 'catch-all', matchedPattern: '/*', poolId: 'http-pool', selection: 'path-rule' },
    })
    expect(first.connections![1].forward.tuple).toMatchObject({ destinationAddress: '10.93.1.4', destinationPort: 15433 })
    expect(topology).toEqual(before)
    config.rulePriority = 1
    expect(evaluateApplication(topology, applicationHttpPathRequest()).decisions.find((entry) => entry.kind === 'request-route')).toEqual(
      first.decisions.find((entry) => entry.kind === 'request-route'))
    config.pathMap!.rules.reverse()
    const specific = evaluateApplication(topology, applicationHttpPathRequest())
    expect(specific.configuration).toBe('satisfied')
    expect(specific.connections![0]).toEqual(first.connections![0])
    expect(specific.connections![1].forward.tuple).toMatchObject({ sourceAddress: '10.92.1.4', destinationAddress: '10.93.1.5', destinationPort: 8443 })
    expect(specific.connections![1].reply.tuple).toMatchObject({ sourceAddress: '10.93.1.5', destinationAddress: '10.92.1.4', sourcePort: 8443 })
    expect(specific.http).toMatchObject({ backendScheme: 'https', backendPort: 8443 })
    expect(specific.availability).toBe('not-assessed')
    expect(parseAzNetTopology(JSON.parse(JSON.stringify(topology))).application).toEqual(topology.application)
  })

  it.each(['/IMAGES/logo.PNG', '/images', '/images/'])('matches %s case-insensitively and forwards the full original path', (path) => {
    const result = evaluateApplication(applicationHttpPathTopology(), applicationHttpPathRequest(path))
    expect(result.configuration).toBe('satisfied')
    expect(result.http?.path).toBe(path)
    expect(result.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({
      evidence: { path, pathRuleId: 'images', poolId: 'image-pool', matchPath: path.split(/[?#]/, 1)[0] },
    })
  })

  it('distinguishes /images/*, /images* and exact paths and selects default only when no rule matches', () => {
    const topology = applicationHttpPathTopology(), config = topology.application!.services[0].httpProxy!
    config.pathMap!.rules = [{ id: 'images', paths: ['/images/*'], poolId: 'image-pool' }]
    for (const path of ['/images', '/images-other', '/other']) {
      const result = evaluateApplication(topology, applicationHttpPathRequest(path))
      expect(result.configuration).toBe('satisfied')
      expect(result.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({
        evidence: { pathRuleId: null, matchedPattern: null, poolId: 'http-pool', selection: 'default' },
      })
    }
    config.pathMap!.rules[0].paths = ['/images*']
    expect(evaluateApplication(topology, applicationHttpPathRequest('/images-other')).http?.backendPort).toBe(8443)
    config.pathMap!.rules[0].paths = ['/images']
    expect(evaluateApplication(topology, applicationHttpPathRequest('/images/')).http?.backendPort).toBe(15433)
  })

  it.each(['unknown', 'unhealthy'] as const)('does not fall through from selected %s health to a later rule or default', (health) => {
    const topology = applicationHttpPathTopology(), config = topology.application!.services[0].httpProxy!
    config.pathMap!.backends[0].declaredHealth = health
    const result = evaluateApplication(topology, applicationHttpPathRequest())
    expect(result.configuration).toBe(health === 'unknown' ? 'not-assessed' : 'violated')
    expect(result.connections).toEqual([])
    expect(result.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({ evidence: { pathRuleId: 'images', poolId: 'image-pool' } })
    expect(evaluateApplication(topology, applicationHttpPathRequest('/other')).configuration).toBe('satisfied')
    config.pathMap!.backends[0].declaredHealth = 'healthy'; config.declaredHealth = health
    config.pathMap!.rules.pop()
    expect(evaluateApplication(topology, applicationHttpPathRequest('/other')).configuration).toBe(health === 'unknown' ? 'not-assessed' : 'violated')
    expect(evaluateApplication(topology, applicationHttpPathRequest()).configuration).toBe('satisfied')
  })

  it('checks selected-backend filtering and independent return without substituting a healthy default', () => {
    const topology = applicationHttpPathTopology()
    topology.inventory!.nsgAssociations!.push({ owner: { kind: 'vnet', id: 'backend' }, target: { kind: 'nic', id: 'image-nic' }, nsgId: 'backend-nsg' })
    expect(evaluateApplication(topology, applicationHttpPathRequest()).configuration).toBe('violated')
    topology.inventory!.nsgAssociations!.pop()
    topology.udrTables.push({ id: 'image-return', name: 'Broken selected return', disableBgpRoutePropagation: false,
      routes: [{ id: 'drop', name: 'Drop gateway', enabled: true, prefix: '10.92.1.0/24', nextHopType: 'None' }] })
    topology.vnets.find((entry) => entry.id === 'backend')!.subnets[0].routeTableId = 'image-return'
    const result = evaluateApplication(topology, applicationHttpPathRequest())
    expect(result.configuration).toBe('violated')
    expect(result.connections![0].reply.routing).toBe('reachable')
    expect(result.connections![1].reply.routing).toBe('unreachable')
    expect(result.connections![1].reply.session).toBeUndefined()
  })

  it.each(['/images/%61', '/images//a', '/images/日本語'])('keeps normalization-dependent matching unassessed for %s, never choosing default', (path) => {
    const result = evaluateApplication(applicationHttpPathTopology(), applicationHttpPathRequest(path))
    expect(result.configuration).toBe('not-assessed')
    expect(result.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({ evidence: { poolId: null, candidates: [] } })
    expect(result.connections).toEqual([])
    expect(result.decisions.find((entry) => entry.kind === 'request-route')?.evidence).not.toHaveProperty('selection')
    const unmatched = evaluateApplication(applicationHttpPathTopology(), { ...applicationHttpPathRequest(path), frontendId: 'missing' })
    expect(unmatched.decisions.find((entry) => entry.kind === 'request-route')?.evidence).not.toHaveProperty('selection')
  })

  it.each(['/images/a?x=1', '/images/a#fragment', '/images/../a', '/images/./a', '/images\\a'])('preserves existing path-only admission guards for %s', (path) => {
    expect(() => evaluateApplication(applicationHttpPathTopology(), applicationHttpPathRequest(path))).toThrow()
    expect(() => evaluateApplication(applicationHttpTopology(), applicationHttpPathRequest(path))).toThrow()
  })

  it('does not change existing basic evaluation when no path map is present', () => {
    const topology = applicationHttpTopology()
    const result = evaluateApplication(topology, applicationHttpRequest())
    expect(result.configuration).toBe('satisfied')
    expect(result.decisions.find((entry) => entry.kind === 'request-route')?.evidence).not.toHaveProperty('pathMapId')
    expect(result.connections![1].forward.tuple?.destinationPort).toBe(15433)
  })

  it('rejects dangling pools/backends, duplicate IDs, unknown controls, unsupported patterns and oversized maps', () => {
    const changes: ((config: HttpProxyConfiguration) => void)[] = [
      (config) => { config!.pathMap!.rules[0].poolId = 'missing' },
      (config) => { config!.pathMap!.backends[0].backend.nicId = 'missing' },
      (config) => { config!.pathMap!.id = config!.poolId },
      (config) => { config!.pathMap!.rules[1].id = config!.pathMap!.rules[0].id },
      (config) => { config!.pathMap!.backends.push(structuredClone(config!.pathMap!.backends[0])) },
      (config) => { Object.assign(config!.pathMap!.rules[0], { priority: 1 }) },
      (config) => { config!.pathMap!.rules = [] },
      (config) => { config!.pathMap!.rules = Array.from({ length: 33 }, (_, i) => ({ id: `rule-${i}`, paths: ['/a'], poolId: config!.poolId })) },
    ]
    for (const change of changes) {
      const topology = applicationHttpPathTopology(); change(topology.application!.services[0].httpProxy!)
      expect(() => parseAzNetTopology(topology)).toThrow()
    }
    for (const pattern of ['images', '/a/*.jpg', '/*.jpg', '/a/*/b/*', '/a?x', '/a#x', '/a%20b', '/a/../b', '/a/**', '']) {
      const topology = applicationHttpPathTopology()
      topology.application!.services[0].httpProxy!.pathMap!.rules[0].paths = [pattern]
      expect(() => parseAzNetTopology(topology)).toThrow()
    }
  })

  it.each(['network', 'application', 'dnat'] as const)('retains the original %s Firewall composition after path selection', (mode) => {
    const topology = applicationHttpFirewallTopology(mode), config = topology.application!.services[0].httpProxy!
    config.pathMap = { id: 'map', backends: [{ poolId: 'selected', backend: config.backend, backendPort: config.backendPort,
      backendScheme: config.backendScheme, declaredHealth: 'healthy' }], rules: [{ id: 'selected-path', paths: ['/images/*'], poolId: 'selected' }] }
    config.declaredHealth = 'unknown'
    const request = mode === 'dnat' ? applicationHttpFirewallRequest() : applicationHttpRequest()
    const result = evaluateApplication(topology, { ...request, path: '/images/logo.png' })
    expect(result.configuration).toBe('satisfied')
    expect(result.connections).toHaveLength(mode === 'application' ? 3 : 2)
    expect(result.decisions.find((entry) => entry.kind === 'request-route')).toMatchObject({ evidence: { poolId: 'selected', pathRuleId: 'selected-path' } })
    expect(result.connections!.at(-1)!.forward.tuple?.sourceAddress).toBe(mode === 'application' ? '10.92.2.4' : '10.92.1.4')
  })
})
