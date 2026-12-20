import { describe, expect, it } from 'vitest'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import { createEmptyAzNetTopology } from './azure-net/model'
import { bestPracticeRules, groupBestPracticeFindings, reviewBestPractices } from './best-practice-review'
import { parseBestPracticeAcknowledgements, setBestPracticeAcknowledgement } from './best-practice-acknowledgements'
import { parseAzNetTopology } from './azure-net/admission'
import { parseCloudTopology } from './cloud/contracts'
import { azRoutingInput } from './azure-net/routing-input'
import { runAzNetStaticDiagnostics } from './azure-net/diagnostics'
import { simulateAzNet } from './azure-net/engine'

function configured() {
  const topology = dualExpressRouteTopology()
  Object.assign(topology.vnets[0].gateways[0], {
    allowRemoteVnetTraffic: true, allowVirtualWanTraffic: false, erRouteLearningStatus: 'captured',
  })
  return topology
}
function finding(topology: ReturnType<typeof configured>, rule = 'er-transit') {
  return reviewBestPractices(topology).find(entry => entry.rule.id === rule)!
}

describe('curated best-practice review', () => {
  it('never labels enabled intentional transit a deviation, or omitted capture as compliant', () => {
    const topology = configured()
    expect(finding(topology).outcome).toBe('review')
    expect(finding(topology).context[0]).toContain('intent')
    topology.vnets[0].gateways[0].erRouteLearningStatus = 'unknown'
    expect(finding(topology).outcome).toBe('not-assessed')
    delete topology.vnets[0].gateways[0].erRouteLearningStatus
    delete topology.vnets[0].gateways[0].allowRemoteVnetTraffic
    expect(finding(topology).outcome).toBe('not-assessed')
    topology.vnets[0].gateways[0].enabled = false
    expect(finding(topology).outcome).toBe('not-applicable')
  })

  it('does not infer a source upgrade from route maps or declare a disabled filter isolation', () => {
    const topology = configured()
    topology.vnets[0].gateways[0].allowRemoteVnetTraffic = false
    topology.vwanHubs.push({ id: 'hub', name: 'Source hub', preference: 'ExpressRoute',
      routingIntent: { private: false, internet: false }, allowNonVirtualWanTraffic: true, erRouteLearningStatus: 'captured' })
    topology.erLinks.push({ id: 'hub-link', name: 'Hub connection', locationId: 'circuit-a', targetKind: 'vwan-hub', targetId: 'hub', enabled: true })
    topology.routeMaps = [{ id: 'map', name: 'Route map', rules: [] }]
    expect(finding(topology).outcome).toBe('not-assessed')
    topology.vwanHubs[0].erVnetRouteTagging = 'upgraded'
    expect(finding(topology).outcome).toBe('review')
    topology.vwanHubs[0].erVnetRouteTagging = 'legacy'
    expect(finding(topology).outcome).toBe('reviewed')
    const hubFinding = reviewBestPractices(topology).find(entry => entry.id === 'er-transit:hub')!
    expect(hubFinding.outcome).toBe('review')
    topology.vwanHubs[0].allowNonVirtualWanTraffic = false
    expect(reviewBestPractices(topology).find(entry => entry.id === hubFinding.id)!.context[0]).toContain('does not prove isolation')
  })

  it('checks exact subnet recommendations and associated BGP control, not routing success', () => {
    const topology = configured()
    const subnet = topology.vnets[0].subnets[0]
    subnet.prefix = '10.254.255.0/28'
    expect(finding(topology, 'er-gateway-subnet-size').outcome).toBe('deviation')
    subnet.prefix = '10.254.255.0/27'
    expect(finding(topology, 'er-gateway-subnet-size').outcome).toBe('reviewed')
    for (let index = 2; index < 16; index++) topology.erLinks.push({
      id: `additional-${index}`, name: 'Additional circuit', locationId: `additional-${index}`,
      targetId: 'gateway', targetKind: 'vnet-gateway', enabled: true,
    })
    expect(finding(topology, 'er-gateway-subnet-size').outcome).toBe('deviation')
    subnet.prefix = '10.254.255.0/26'
    expect(finding(topology, 'er-gateway-subnet-size').outcome).toBe('reviewed')
    subnet.routeTableId = 'missing'
    expect(finding(topology, 'er-gateway-bgp-propagation').outcome).toBe('not-assessed')
    topology.udrTables.push({ id: 'missing', name: 'Gateway routes', disableBgpRoutePropagation: true, routes: [] })
    expect(finding(topology, 'er-gateway-bgp-propagation').outcome).toBe('deviation')
    topology.udrTables[0].disableBgpRoutePropagation = false
    expect(finding(topology, 'er-gateway-bgp-propagation').outcome).toBe('reviewed')
    topology.vnets[0].subnets.shift()
    expect(finding(topology, 'er-gateway-subnet-size').outcome).toBe('not-assessed')
  })

  it('groups repeated configuration with bounded topics and explicit manual/empty states', () => {
    const topology = configured()
    for (let index = 1; index < 100; index++) {
      const gateway = { ...topology.vnets[0].gateways[0], id: `gateway-${index}` }
      topology.vnets[0].gateways.push(gateway)
      topology.erLinks.push({ ...topology.erLinks[0], id: `link-${index}`, targetId: gateway.id })
    }
    const groups = groupBestPracticeFindings(reviewBestPractices(topology), [])
    expect(groups).toHaveLength(4)
    expect(groups.find(group => group.rule.id === 'er-transit')!.findings).toHaveLength(100)
    expect(groups.find(group => group.rule.id === 'er-operational-validation')!.outcome).toBe('not-assessed')
    expect(reviewBestPractices(createEmptyAzNetTopology()).every(entry => entry.outcome === 'not-applicable')).toBe(true)
    expect(bestPracticeRules.every(rule => rule.version === 1 && rule.pinnedSource.includes('/blob/c940df'))).toBe(true)
  })
})

describe('review decisions', () => {
  it('round trips native/cloud saves without changing topology, routing diagnostics or routing input', () => {
    const topology = configured()
    const before = structuredClone(topology)
    const input = azRoutingInput(topology)
    const simulation = simulateAzNet(topology)
    const diagnostics = runAzNetStaticDiagnostics(topology, simulation)
    const entry = finding(topology)
    expect(topology).toEqual(before)
    setBestPracticeAcknowledgement(topology, entry.token, { kind: 'exception', rationale: 'Intentional transit' })
    const reopened = parseAzNetTopology(JSON.parse(JSON.stringify(topology)))
    expect(reopened.bestPracticeAcknowledgements).toEqual(topology.bestPracticeAcknowledgements)
    expect(parseCloudTopology({ version: 1, name: 'Review', topology }).topology).toEqual(reopened)
    expect(azRoutingInput(topology)).toEqual(input)
    expect(simulateAzNet(topology)).toEqual(simulation)
    expect(runAzNetStaticDiagnostics(topology, simulation)).toEqual(diagnostics)
    expect(groupBestPracticeFindings(reviewBestPractices(reopened), reopened.bestPracticeAcknowledgements!)
      .find(group => group.rule.id === 'er-transit')!.outcome).toBe('acknowledged')
  })

  it('retains decisions across layout/names/order and unrelated config, invalidates relevant config and rule versions', () => {
    const topology = configured()
    const token = finding(topology).token
    setBestPracticeAcknowledgement(topology, token, { kind: 'acknowledged' })
    topology.vnets[0].x = 123
    topology.vnets[0].name = 'Renamed'
    topology.vnets[0].gateways[0].name = '表示名'
    topology.erLinks.reverse()
    topology.vnets[0].subnets[1].defaultOutboundAccess = false
    expect(finding(topology).token).toBe(token)
    const rule = bestPracticeRules[0]
    const version = rule.version
    try { rule.version++; expect(finding(topology).token).not.toBe(token) } finally { rule.version = version }
    topology.vnets[0].gateways[0].allowVirtualWanTraffic = true
    expect(finding(topology).token).not.toBe(token)
    expect(groupBestPracticeFindings(reviewBestPractices(topology), topology.bestPracticeAcknowledgements!)
      .some(group => group.outcome === 'acknowledged')).toBe(false)
    expect(topology.bestPracticeAcknowledgements).toHaveLength(1)
    setBestPracticeAcknowledgement(topology, token)
    expect(topology.bestPracticeAcknowledgements).toBeUndefined()
  })

  it.each([{}, ['bad'], [{ token: 'invalid', kind: 'exception' }], Array(4097).fill({}),
    [{ token: `best-practice:v1:aznet:${'0'.repeat(32)}`, kind: 'acknowledged', rationale: 'x'.repeat(1001) }]])(
    'rejects malformed and oversized metadata (%j)', value => {
      expect(() => parseBestPracticeAcknowledgements(value)).toThrow()
      expect(() => parseAzNetTopology({ ...createEmptyAzNetTopology(), bestPracticeAcknowledgements: value })).toThrow()
    })
  it('rejects duplicates and invalid decisions rather than silently losing them', () => {
    const token = finding(configured()).token
    expect(() => parseBestPracticeAcknowledgements([{ token, kind: 'exception' }, { token, kind: 'exception' }])).toThrow()
    expect(() => parseBestPracticeAcknowledgements([{ token, kind: 'compliant' }])).toThrow()
    const topology = configured()
    setBestPracticeAcknowledgement(topology, token, { kind: 'exception' })
    setBestPracticeAcknowledgement(topology, token, { kind: 'acknowledged' })
    expect(topology.bestPracticeAcknowledgements).toEqual([{ token, kind: 'acknowledged' }])
  })
})
