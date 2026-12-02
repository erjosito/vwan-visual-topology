import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { example, type Topology } from './model'
import { simulate, type Decision, type Simulation } from './routing'
import { azureRoutesAtSites, traceNodePath, type PathNode } from './paths'
import { cidr, contains, ipv4, validateTopology } from './validation'
import { vwanGalleryUpdates } from './gallery-vwan-evidence'
import { vwanEvidenceJa } from './gallery-vwan-evidence-ja'

const load = (id: string) => validateTopology(id === 'default-example' ? structuredClone(example)
  : JSON.parse(readFileSync(resolve('public', 'docs', 'samples', `${id}.json`), 'utf8')))
const spoke = (id: string): PathNode => ({ kind: 'spoke', id })
const site = (id: string): PathNode => ({ kind: 'site', id })
function owned(t: Topology, node: PathNode, address: string) {
  const owner = (node.kind === 'spoke' ? t.spokes : t.sites).find(v => v.id === node.id)!
  expect(owner.prefixes.some(p => contains(p, ipv4(address)!)), `${node.id} owns ${address}`).toBe(true)
}
function winner(rows: Decision[], address: string, prefix: string, expected: object) {
  const row = rows.filter(r => contains(r.prefix, ipv4(address)!))
    .sort((a, b) => cidr(b.prefix)!.length - cidr(a.prefix)!.length)[0]
  expect(row?.prefix).toBe(prefix)
  expect(row.selected).toHaveLength(1)
  expect(row.selected[0]).toMatchObject(expected)
}
function paths(t: Topology, s: Simulation, node: PathNode, address: string,
  status: 'delivered' | 'unreachable', firewalls: string[], contexts?: string[]) {
  const result = traceNodePath(t, s, node, address)
  expect(result.length).toBeGreaterThan(0)
  for (const p of result) {
    expect(p.status).toBe(status)
    expect(p.traceComplete).toBe(true)
    expect(p.firewalls ?? []).toEqual(firewalls)
    if (contexts) expect(p.hubContexts).toEqual(contexts.map(hubId => ({ hubId, tableId: 'defaultRouteTable' })))
  }
  return result
}
function pair(t: Topology, s: Simulation, a: PathNode, aip: string, b: PathNode, bip: string,
  firewalls: string[] = []) {
  owned(t, a, aip); owned(t, b, bip)
  return {
    forward: paths(t, s, a, bip, 'delivered', firewalls),
    reverse: paths(t, s, b, aip, 'delivered', firewalls),
  }
}
function run(t: Topology) {
  const s = simulate(t)
  expect(s.converged).toBe(true)
  return s
}

describe('existing VWAN gallery executable evidence contracts', () => {
  it('changes only WEU HRP, without asserting branch return symmetry', () => {
    const t = load('hub-routing-preferences')
    for (const changed of [false, true, false]) {
      t.hubs.find(h => h.id === 'hub-weu')!.preference = changed ? 'ASPath' : 'ExpressRoute'
      const s = run(t)
      const connectionId = changed ? 'conn-vpn-dublin-weu' : 'er-hub-weu'
      const selected = { kind: 'bgp', transport: changed ? 'VPN' : 'ExpressRoute', connectionId,
        asPath: changed ? [65050] : [12076, 65050, 65050, 65050] }
      winner(s.tables['hub-weu'], '10.50.1.4', '10.50.0.0/16', selected)
      winner(s.bgpTables['hub-weu'], '10.50.1.4', '10.50.0.0/16', selected)
      winner(s.tables['hub-neu'], '10.50.1.4', '10.50.0.0/16',
        { kind: 'bgp', transport: 'VPN', connectionId: 'conn-vpn-dublin-neu' })
      const p = pair(t, s, spoke('spoke-weu-app'), '10.10.1.4', site('site-dublin'), '10.50.1.4')
      expect(p.forward).toHaveLength(1)
      expect(p.forward[0].connectionId).toBe(connectionId)
      expect(p.reverse.map(r => [r.sourceConnectionId, r.sourceErLinkIds ?? []])).toEqual([
        ['conn-vpn-dublin-weu', []],
        ['er-site-dublin', ['er-site-dublin', 'er-hub-neu']],
        ['er-site-dublin', ['er-site-dublin', 'er-hub-weu']],
      ])
      winner(s.tables['hub-weu'], '10.10.1.4', '10.10.0.0/16',
        { kind: 'system', transport: 'VNet', connectionId: 'spoke-weu-app' })
      pair(t, s, spoke('spoke-neu-analytics'), '10.20.1.4', site('site-dublin'), '10.50.1.4')
      paths(t, s, spoke('spoke-weu-app'), '192.0.2.4', 'unreachable', [])
    }
  })

  it('removes private inspection in both directions, preserving Internet inspection', () => {
    const t = load('secured-hub-routing-intent')
    const hub = t.hubs[0]
    for (const privateIntent of [true, false, true]) {
      hub.routingIntent.private = privateIntent
      const s = run(t)
      const onward = [
        ['172.16.10.4', '172.16.10.0/24', 'bgp', 'VPN', 'conn-vpn-ashburn'],
        ['10.10.1.4', '10.10.0.0/16', 'system', 'VNet', 'spoke-eus-web'],
      ]
      for (const [ip, prefix, kind, transport, connectionId] of onward) {
        winner(s.firewallTables[hub.id], ip, prefix, { kind, transport, connectionId })
        winner(s.tables[hub.id], ip, privateIntent ? (ip.startsWith('172') ? '172.16.0.0/12' : '10.0.0.0/8') : prefix,
          privateIntent ? { kind: 'policy', transport: 'Firewall', connectionId: `firewall:${hub.id}` }
            : { kind, transport, connectionId })
      }
      pair(t, s, spoke('spoke-eus-web'), '10.10.1.4', site('site-ashburn-dc'), '172.16.10.4',
        privateIntent ? [hub.id] : [])
      winner(s.tables[hub.id], '8.8.8.8', '0.0.0.0/0', { kind: 'policy', transport: 'Firewall' })
      winner(s.firewallTables[hub.id], '8.8.8.8', '0.0.0.0/0', { kind: 'policy', transport: 'Internet' })
      paths(t, s, spoke('spoke-eus-web'), '8.8.8.8', 'delivered', [hub.id], [hub.id])
      owned(t, spoke('spoke-eus-web'), '10.10.2.4')
      paths(t, s, spoke('spoke-eus-web'), '10.10.2.4', 'delivered', [])
    }
  })

  it('withdraws the NVA BGP connection, not the directly attached hosting VNet', () => {
    const t = load('spoke-bgp-nva-transit')
    const conn = t.connections.find(c => c.id === 'conn-nva-cus')!
    owned(t, spoke('spoke-cus-workloads'), '10.1.1.4')
    owned(t, spoke('spoke-ai-standalone'), '10.99.1.4')
    for (const enabled of [true, false, true]) {
      conn.enabled = enabled
      const s = run(t)
      const forward = paths(t, s, spoke('spoke-cus-workloads'), '10.99.1.4', enabled ? 'delivered' : 'unreachable', [])
      const reverse = paths(t, s, spoke('spoke-ai-standalone'), '10.1.1.4', enabled ? 'delivered' : 'unreachable', [])
      if (enabled) {
        winner(s.tables['hub-cus'], '10.99.1.4', '10.99.0.0/16',
          { kind: 'bgp', transport: 'SpokeNVA', connectionId: conn.id, nvaSpokeId: 'spoke-cus-nva' })
        expect(forward.every(p => p.nvaSpokeId === 'spoke-cus-nva')).toBe(true)
        expect(reverse.every(p => p.sourceNvaSpokeId === 'spoke-cus-nva' && p.sourceConnectionId === conn.id)).toBe(true)
        const ads = azureRoutesAtSites(t, s)
        expect(ads.tables[conn.siteId].some(r => r.prefix === '10.1.0.0/16' && r.connectionId === conn.id)).toBe(true)
      } else {
        expect(s.tables['hub-cus'].some(r => r.prefix === '10.99.0.0/16')).toBe(false)
        expect(reverse[0].termination).toBe('no-route')
      }
      winner(s.tables['hub-cus'], '10.1.1.4', '10.1.0.0/16',
        { kind: 'system', transport: 'VNet', connectionId: 'spoke-cus-workloads' })
      winner(s.tables['hub-cus'], '10.10.1.4', '10.10.0.0/16',
        { kind: 'system', transport: 'VNet', connectionId: 'spoke-cus-nva' })
      const control = pair(t, s, spoke('spoke-cus-workloads'), '10.1.1.4', spoke('spoke-cus-nva'), '10.10.1.4')
      expect([...control.forward, ...control.reverse].every(p => !p.nvaSpokeId && !p.sourceNvaSpokeId)).toBe(true)
      paths(t, s, spoke('spoke-cus-workloads'), '192.0.2.4', 'unreachable', [])
    }
  })

  it('applies exactly one prepared inbound map assignment and preserves the independent return', () => {
    const t = load('default-example')
    const hub = t.hubs.find(h => h.id === 'us')!
    t.routeMaps = [{ id: 'ny-filter', name: 'New York prefix filter', hubId: hub.id, rules: [{
      id: 'drop-ny', prefixes: ['10.30.0.0/16'], match: 'equals', action: 'drop',
      summaryPrefixes: [], prepend: [], nextStep: 'terminate',
    }] }]
    owned(t, spoke('eu-apps'), '10.1.1.4'); owned(t, site('ny'), '10.30.1.4')
    for (const assigned of [false, true, false]) {
      hub.routeMapAssignments = assigned ? [{ connectionId: 'vpn-us', inboundMapId: 'ny-filter' }] : []
      const s = run(t)
      for (const hubId of ['eu', 'us']) for (const table of [s.tables[hubId], s.bgpTables[hubId]]) {
        if (assigned) expect(table.some(r => r.prefix === '10.30.0.0/16')).toBe(false)
        else winner(table, '10.30.1.4', '10.30.0.0/16',
          { kind: 'bgp', transport: 'VPN', connectionId: 'vpn-us', remote: hubId === 'eu', originHubId: 'us' })
      }
      paths(t, s, spoke('eu-apps'), '10.30.1.4', assigned ? 'unreachable' : 'delivered', [], assigned ? ['eu'] : ['eu', 'us'])
      paths(t, s, site('ny'), '10.1.1.4', 'delivered', [], ['us', 'eu'])
      winner(s.tables.us, '10.1.1.4', '10.1.0.0/16',
        { kind: 'system', transport: 'VNet', connectionId: 'eu-apps', remote: true })
      winner(s.tables.eu, '10.20.1.4', '10.20.0.0/16',
        { kind: 'bgp', transport: 'ExpressRoute', connectionId: 'er-eu' })
      pair(t, s, spoke('eu-apps'), '10.1.1.4', site('dc'), '10.20.1.4')
      paths(t, s, spoke('eu-apps'), '192.0.2.4', 'unreachable', [])
    }
  })

  it('bounds stress F1 to transport asymmetry and restores an ECMP option, not clean architecture', () => {
    const t = load('three-hub-all-features-asymmetric')
    const rule = t.routeMaps!.find(m => m.id === 'rm-weu-er-out-prepend')!.rules[0]
    expect(t.routeMaps!.find(m => m.id === 'rm-eus-vpn-in-prepend')!.rules[0]).toMatchObject({
      action: 'permit', summaryPrefixes: [], prepend: [],
    })
    for (const prepended of [true, false, true]) {
      rule.prepend = prepended ? [64496, 64496] : []
      const s = run(t)
      const p = pair(t, s, spoke('spoke-weu-erp'), '10.10.1.4', site('site-ams-dc'), '10.110.1.4', ['hub-weu'])
      expect(p.forward).toHaveLength(1)
      expect(p.forward[0].connectionId).toBe('er-hub-weu')
      expect(p.reverse.map(r => r.sourceConnectionId)).toEqual(prepended ? ['conn-vpn-ams-weu'] : ['conn-vpn-ams-weu', 'er-site-ams'])
      if (!prepended) expect(p.reverse[1].sourceErLinkIds).toEqual(['er-site-ams', 'er-hub-weu'])
      winner(s.tables['hub-weu'], '10.110.1.4', '10.0.0.0/8',
        { kind: 'policy', transport: 'Firewall', connectionId: 'firewall:hub-weu' })
      winner(s.firewallTables['hub-weu'], '10.110.1.4', '10.110.0.0/16',
        { kind: 'bgp', transport: 'ExpressRoute', connectionId: 'er-hub-weu' })
      const control = pair(t, s, spoke('spoke-jpe-manufacturing'), '10.30.1.4', site('site-tokyo-sdwan'), '10.140.1.4', ['hub-jpe'])
      expect(control.forward[0].connectionId).toBe('conn-sdwan-tokyo-jpe')
      winner(s.firewallTables['hub-jpe'], '10.140.1.4', '10.140.0.0/16',
        { kind: 'bgp', transport: 'SDWAN', connectionId: 'conn-sdwan-tokyo-jpe' })
      paths(t, s, spoke('spoke-jpe-manufacturing'), '192.0.2.4', 'unreachable', [])
    }
  })

  it('provides Japanese text for every authored learner-facing metadata string', () => {
    for (const entry of Object.values(vwanGalleryUpdates)) {
      const q = entry.qualification
      const strings = [entry.suggestedExperiment, ...q.status === 'model-qualified'
        ? [q.adaptation, ...q.witnesses, ...q.sources.map(s => s.title)] : [q.note]]
      for (const text of strings) expect(vwanEvidenceJa[text], text).toBeTruthy()
    }
  })
})
