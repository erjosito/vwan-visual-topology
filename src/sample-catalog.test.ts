import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AZURE_NET_SAMPLE_GALLERY, QUALIFICATION_LABELS, SAMPLE_ROLE_LABELS, SAMPLE_TRACKS, resolveSampleIdAlias } from './sample-catalog'
import { contains, ipv4, validateTopology } from './validation'
import { simulate, traceFlow } from './routing'
import { AZURE_NET_SAMPLES } from './azure-net/samples'
import { parseAzNetTopology } from './azure-net/admission'
import { lookupSubnetEffectiveRoute, simulateAzNet, traceAzNetPair } from './azure-net/engine'
import { exampleCourse } from './learning/course-examples'
import { ja } from './i18n-ja'
import { AZURE_NET_SAMPLE_OPTIONS, SAMPLE_COLLECTIONS } from './sample-aliases'

const entries = AZURE_NET_SAMPLE_GALLERY
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

describe('curated sample catalog integration', () => {
  it('covers the runnable sample inventory without dropping a stable ID', () => {
    const files = (directory: string) => readdirSync(directory).filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -5))
    expect(AZURE_NET_SAMPLE_GALLERY.map((entry) => entry.id).sort())
      .toEqual(files(resolve('public', 'docs', 'samples', 'azure-net')).sort())
    expect(AZURE_NET_SAMPLE_OPTIONS).toEqual(AZURE_NET_SAMPLE_GALLERY.map(({ id, title, category }) => ({
      id, title, category,
    })))
    const identifiers = entries.flatMap((entry) => [entry.id, ...entry.aliases ?? []])
    expect(new Set(identifiers).size).toBe(identifiers.length)
    for (const entry of entries) {
      expect(SAMPLE_COLLECTIONS.some(({ id }) => id === entry.category), entry.id).toBe(true)
      expect(SAMPLE_TRACKS.some((track) => track.id === entry.track), entry.id).toBe(true)
      for (const track of entry.secondaryTracks ?? []) {
        expect(SAMPLE_TRACKS.some(({ id }) => id === track), entry.id).toBe(true)
        expect(track, entry.id).not.toBe(entry.track)
      }
      for (const alias of [entry.id, ...entry.aliases ?? []]) expect(resolveSampleIdAlias(alias)).toBe(entry.id)
      if (entry.curriculum) {
        expect(exampleCourse.lessons.find((lesson) => lesson.id === entry.curriculum!.lessonId)?.title.en)
          .toBe(entry.curriculum.title)
      }
    }
    expect(resolveSampleIdAlias('  future-sample  ')).toBe('future-sample')
  })

  it('cross-lists four qualified diagnostics without duplicating or redirecting their native designs', () => {
    const diagnostics = entries.filter((entry) => entry.secondaryTracks?.includes('routing-traps-diagnostics'))
    expect(diagnostics.map(({ id }) => id)).toEqual([
      'minimal-peering-route-override', 'minimal-bgp-lpm',
      'uc2-gateway-subnet-missing-udr-asymmetry', 'uc4-private-endpoint-udr-override',
    ])
    for (const entry of diagnostics) {
      expect(entry.enabled, entry.id).toBe(true)
      expect(entry.qualification.status, entry.id).toBe('model-qualified')
      expect(resolveSampleIdAlias(entry.id)).toBe(entry.id)
    }
    expect(entries.find(({ id }) => id === 'uc1-hub-spoke-nva-ars-baseline')!.role).toBe('control')
  })


  it('only leaves explicit specialist fixtures outside model-qualified learner experiments', () => {
    for (const entry of entries) {
      if (entry.role !== 'specialist') expect(entry.qualification.status, entry.id).toBe('model-qualified')
    }
  })

  it.each(AZURE_NET_SAMPLE_GALLERY)('admits and computes subnet routes for $id', (entry) => {
    const embedded = AZURE_NET_SAMPLES.find((sample) => sample.id === entry.id)
    const topology = parseAzNetTopology(embedded ? structuredClone(embedded.topology)
      : json(resolve('public', 'docs', 'samples', 'azure-net', `${entry.id}.json`)))
    const result = simulateAzNet(topology)
    for (const vnet of topology.vnets) for (const subnet of vnet.subnets) {
      expect(result.subnetTables[subnet.id], `${entry.id}: ${subnet.id}`).toBeDefined()
    }
  })

  it('switches the advertised Dublin route from ExpressRoute to VPN when West Europe uses ASPath', () => {
    const topology = validateTopology(json(resolve('public', 'docs', 'samples', 'hub-routing-preferences.json')))
    const transports = (hubId: string) => simulate(topology).bgpTables[hubId]
      .find((route) => route.prefix === '10.50.0.0/16')!.selected.map((route) => route.transport)
    expect(transports('hub-weu')).toEqual(['ExpressRoute'])
    expect(transports('hub-neu')).toEqual(['VPN'])
    topology.hubs.find((hub) => hub.id === 'hub-weu')!.preference = 'ASPath'
    expect(transports('hub-weu')).toEqual(['VPN'])
    expect(transports('hub-neu')).toEqual(['VPN'])
  })

  it('inspects the secured East US sample private pair and Internet route through its firewall', () => {
    const topology = validateTopology(json(resolve('public', 'docs', 'samples', 'secured-hub-routing-intent.json')))
    const result = simulate(topology)
    for (const address of ['172.16.10.4', '10.10.1.4', '8.8.8.8']) {
      const paths = traceFlow(topology, result, 'hub-eus-sec', address)
      expect(paths.length).toBeGreaterThan(0)
      for (const path of paths) {
        expect(path.status).toBe('delivered')
        expect(path.firewalls).toEqual(['hub-eus-sec'])
      }
    }
  })

  it.each(['uc1-hub-spoke-nva-ars-baseline', 'uc2-gateway-subnet-missing-udr-asymmetry'])(
    'keeps the downloadable and gallery-loaded %s definitions identical', (id) => {
      expect(parseAzNetTopology(json(resolve('public', 'docs', 'samples', 'azure-net', `${id}.json`))))
        .toEqual(parseAzNetTopology(json(resolve('samples', 'azure-net', `${id}.json`))))
    },
  )

  it.each([
    { id: 'uc1-hub-spoke-nva-ars-baseline', initiallyEnabled: true },
    { id: 'uc2-gateway-subnet-missing-udr-asymmetry', initiallyEnabled: false },
  ])('qualifies the advertised isolated return-route experiment for $id', ({ id, initiallyEnabled }) => {
    const topology = parseAzNetTopology(json(resolve('public', 'docs', 'samples', 'azure-net', `${id}.json`)))
    const entry = AZURE_NET_SAMPLE_GALLERY.find((sample) => sample.id === id)!
    const table = topology.udrTables.find((table) => table.id === 'rt-gw-subnet')!
    const route = table.routes.find((route) => route.id === 'udr-gw-to-spoke1')!
    expect(entry.suggestedExperiment).toContain(table.name)
    expect(entry.suggestedExperiment).toContain(route.name)
    expect(route.enabled).toBe(initiallyEnabled)
    expect(topology.sites.find((site) => site.id === 'site-branch1')!.prefixes
      .some((prefix) => contains(prefix, ipv4('10.250.0.100')!))).toBe(true)
    const original = structuredClone(topology)

    for (const enabled of [initiallyEnabled, !initiallyEnabled, initiallyEnabled]) {
      route.enabled = enabled
      const simulation = simulateAzNet(topology)
      expect(lookupSubnetEffectiveRoute(simulation.subnetTables['sub-hub-gw'], '10.101.1.4')).toMatchObject(
        enabled
          ? { prefix: '10.101.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' }
          : { prefix: '10.101.0.0/16', source: 'System', nextHopType: 'VNetPeering' },
      )
      expect(lookupSubnetEffectiveRoute(simulation.subnetTables['sub-hub-nva'], '10.250.0.100')).toMatchObject({
        prefix: '10.250.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'vng-hub-vpn',
      })
      for (const [vnetId, subnetId, ip, prefix] of [
        ['vnet-spoke1', 'sub-spoke1-work', '10.101.1.4', '10.101.0.0/16'],
        ['vnet-spoke2', 'sub-spoke2-work', '10.102.1.4', '10.102.0.0/16'],
      ]) {
        expect(contains(topology.vnets.find((vnet) => vnet.id === vnetId)!.subnets
          .find((subnet) => subnet.id === subnetId)!.prefix, ipv4(ip)!)).toBe(true)
        expect(lookupSubnetEffectiveRoute(simulation.subnetTables[subnetId], '10.250.0.100')).toMatchObject({
          prefix: '10.250.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4',
        })
        expect(lookupSubnetEffectiveRoute(simulation.subnetTables['sub-hub-nva'], ip)).toMatchObject({
          prefix, source: 'System', nextHopType: 'VNetPeering',
        })
        if (vnetId === 'vnet-spoke2') {
          expect(lookupSubnetEffectiveRoute(simulation.subnetTables['sub-hub-gw'], ip)).toMatchObject({
            prefix, source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4',
          })
        }
        const pair = traceAzNetPair(topology, simulation, { kind: 'subnet', vnetId, subnetId }, ip,
          { kind: 'site', siteId: 'site-branch1' }, '10.250.0.100')
        expect(pair.forward.status).toBe('delivered')
        expect(pair.reverse.status).toBe('delivered')
        expect(pair.forward.traversedApplianceIds).toEqual(['app-hub-nva'])
        expect(pair.reverse.traversedApplianceIds).toEqual(enabled || vnetId === 'vnet-spoke2' ? ['app-hub-nva'] : [])
      }
    }
    expect(topology).toEqual(original)
  })

  it('localizes every curated description and study guide, not only the filter controls', () => {
    const messages = [...SAMPLE_TRACKS.flatMap((track) => [track.label, track.description]),
      ...Object.values(SAMPLE_ROLE_LABELS), ...Object.values(QUALIFICATION_LABELS),
      ...entries.flatMap((entry) => [entry.title, entry.summary, entry.purpose, entry.prerequisites,
        ...entry.concepts, ...entry.capabilities, ...entry.limitations, entry.suggestedExperiment,
        ...entry.qualification.status === 'pending' ? [entry.qualification.note]
          : [entry.qualification.adaptation, ...entry.qualification.witnesses, ...entry.qualification.sources.map((source) => source.title)],
        ...entry.curriculum ? [entry.curriculum.title] : []])]
    expect(messages.filter((message) => !ja[message])).toEqual([])
  })
})
