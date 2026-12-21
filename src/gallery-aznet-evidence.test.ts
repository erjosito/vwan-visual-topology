import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type AzNetTopology } from './azure-net/model'
import { AZURE_NET_SAMPLES } from './azure-net/samples'
import { parseAzNetTopology } from './azure-net/admission'
import { lookupSubnetEffectiveRoute, simulateAzNet, traceAzNetFlow, traceAzNetPair, type AzEndpointRef } from './azure-net/engine'
import { contains, ipv4 } from './validation'
import { aznetGalleryUpdates } from './gallery-aznet-evidence'
import { aznetEvidenceJa } from './gallery-aznet-evidence-ja'
import { runAzNetStaticDiagnostics } from './azure-net/diagnostics'
import { validateAzNetTopology } from './azure-net/model'

// Match AzureNetApp's loader: an embedded sample wins over its downloadable mirror.
const load = (id: string) => parseAzNetTopology(structuredClone(
  AZURE_NET_SAMPLES.find((sample) => sample.id === id)?.topology
    ?? JSON.parse(readFileSync(resolve('public', 'docs', 'samples', 'azure-net', `${id}.json`), 'utf8')),
))
const uc = (n: number) => load(Object.keys(aznetGalleryUpdates).find((id) => id.startsWith(`uc${n}-`))!)
type OwnedEndpoint = Extract<AzEndpointRef, { kind: 'subnet' | 'site' }>
const subnet = (vnetId: string, subnetId: string): OwnedEndpoint => ({ kind: 'subnet', vnetId, subnetId })
const site = (siteId: string): OwnedEndpoint => ({ kind: 'site', siteId })
const s1 = subnet('vnet-spoke1', 'sub-spoke1-work')
const s2 = subnet('vnet-spoke2', 'sub-spoke2-work')
const branch = site('site-branch1')
const table = (t: AzNetTopology, id: string) => t.udrTables.find((table) => table.id === id)!
const owner = (t: AzNetTopology, selection: OwnedEndpoint, ip: string) => {
  const prefixes = selection.kind === 'site'
    ? t.sites.find((site) => site.id === selection.siteId)!.prefixes
    : [t.vnets.find((vnet) => vnet.id === selection.vnetId)!.subnets.find((subnet) => subnet.id === selection.subnetId)!.prefix]
  expect(prefixes.some((prefix) => contains(prefix, ipv4(ip)!)), `owned ${ip}`).toBe(true)
}
const pair = (t: AzNetTopology, a: OwnedEndpoint, ai: string, b: OwnedEndpoint, bi: string,
  statuses: readonly [string, string], appliances: readonly [readonly string[], readonly string[]]) => {
  owner(t, a, ai)
  owner(t, b, bi)
  const p = traceAzNetPair(t, simulateAzNet(t), a, ai, b, bi)
  expect([p.forward.status, p.reverse.status]).toEqual(statuses)
  expect(p.forward.traversedApplianceIds).toEqual(appliances[0])
  expect(p.reverse.traversedApplianceIds).toEqual(appliances[1])
  return p
}
const winner = (t: AzNetTopology, subnetId: string, ip: string, route: object) =>
  expect(lookupSubnetEffectiveRoute(simulateAzNet(t).subnetTables[subnetId], ip)).toMatchObject(route)
const delivered = ['delivered', 'delivered'] as const
const inspected = [['app-hub-nva'], ['app-hub-nva']] as const

describe('routing risk gallery experiments', () => {
  const findings = (t: AzNetTopology) => runAzNetStaticDiagnostics(t, simulateAzNet(t))
  const returnRisks = (t: AzNetTopology) => findings(t).filter((f) => f.category === 'firewall-return-asymmetry-risk')

  it('flags possible Firewall instance asymmetry, then narrows only the workload inspection prefix', () => {
    const t = load('firewall-return-asymmetry-risk')
    expect(validateAzNetTopology(t)).toEqual([])
    expect(returnRisks(t)).toEqual([expect.objectContaining({
      severity: 'warning', subnetId: 'risk-app', applianceId: 'risk-fw',
      summary: expect.stringContaining('Application inspection routes/Inspect hub'),
    })])
    expect(returnRisks(t)[0].summary).toContain('not proof of connection failure')
    for (const prefix of ['10.90.0.0/16', '10.90.2.0/24', '10.90.0.0/16']) {
      table(t, 'risk-app-routes').routes[0].prefix = prefix
      expect(returnRisks(t)).toHaveLength(prefix.endsWith('/16') ? 1 : 0)
      pair(t, subnet('risk-spoke', 'risk-app'), '10.91.1.4', subnet('risk-hub', 'risk-services'), '10.90.2.4',
        delivered, [['risk-fw'], ['risk-fw']])
      winner(t, 'risk-app', '10.90.1.5', prefix.endsWith('/16')
        ? { source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.90.1.4' }
        : { source: 'System', nextHopType: 'VNetPeering' })
    }
  })

  it('uses winning routes over the whole possible return domain, including partial exceptions', () => {
    const t = load('firewall-return-asymmetry-risk')
    const rt = table(t, 'risk-app-routes')
    const exception = { id: 'direct-firewall', name: 'Direct Firewall subnet', prefix: '10.90.1.0/26', nextHopType: 'VnetLocal' as const, enabled: true }
    rt.routes.push(exception)
    expect(returnRisks(t)).toHaveLength(0)
    exception.prefix = '10.90.1.0/27'
    expect(returnRisks(t)).toHaveLength(1)
    exception.prefix = '10.90.1.5/32'
    expect(returnRisks(t)).toHaveLength(1)
    exception.prefix = '10.90.1.0/26'
    exception.enabled = false
    expect(returnRisks(t)).toHaveLength(1)
    rt.routes[0].enabled = false
    expect(returnRisks(t)).toHaveLength(0)
    rt.routes[0].enabled = true
    rt.routes[0].prefix = '10.90.1.4/32'
    expect(returnRisks(t)).toHaveLength(0)
    rt.routes[0].prefix = '10.90.1.0/30'
    expect(returnRisks(t)).toHaveLength(0)
    rt.routes[0].prefix = '10.90.1.5/32'
    expect(returnRisks(t)).toHaveLength(1)
    t.vnets[0].appliances.push({
      id: 'other-appliance', name: 'Other NVA', kind: 'nva-vm', subnetId: 'risk-services',
      privateIp: '10.90.2.5', enableIpForwarding: true, inspectsTraffic: false, staticRoutes: [],
    })
    rt.routes[0].nextHopIp = '10.90.2.5'
    expect(returnRisks(t)).toHaveLength(0)
    rt.routes[0].nextHopIp = '10.90.1.5'
    expect(returnRisks(t)).toHaveLength(0)
    expect(findings(t).some((f) => f.category === 'udr-next-hop-unresolved')).toBe(true)
  })

  it('diagnoses unsupported GatewaySubnet overlap without inventing a BGP outage and qualifies the repair', () => {
    const t = load('gateway-subnet-hub-udr-risk')
    expect(findings(t)).toContainEqual(expect.objectContaining({
      category: 'gateway-coexistence', severity: 'error',
      summary: expect.stringContaining('Inspect hub services'),
    }))
    table(t, 'coexist-gateway-routes').routes[0].prefix = '10.92.2.0/24'
    expect(validateAzNetTopology(t)).toEqual([])
    expect(findings(t).filter((f) => (f.category === 'gateway-coexistence' && f.severity !== 'info')
      || f.category === 'firewall-return-asymmetry-risk')).toEqual([])
    for (const [destination, ip] of [
      [subnet('coexist-spoke', 'coexist-app'), '10.93.1.4'],
      [subnet('coexist-hub', 'coexist-services'), '10.92.2.4'],
    ] as const) {
      pair(t, site('coexist-branch'), '172.20.1.4', destination, ip, delivered, [['coexist-fw'], ['coexist-fw']])
    }
    winner(t, 'coexist-gateway', '10.92.0.5', { source: 'System', nextHopType: 'VnetLocal' })
    winner(t, 'coexist-gateway', '10.93.1.4', { source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.92.1.4' })
  })
})

describe('existing Azure gallery exact experiments', () => {
  it('qualifies the indirect return UDR withdrawal and preserves the unsupported propagation guard', () => {
    const baseline = load('azure-vnet-indirect-firewall')
    const direct = subnet('direct', 'direct-work'), indirect = subnet('indirect', 'indirect-work')
    pair(baseline, direct, '10.1.1.4', indirect, '10.2.1.4', delivered, [['fw'], ['fw']])
    winner(baseline, 'direct-work', '10.2.1.4', { prefix: '10.2.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway' })
    winner(baseline, 'indirect-work', '10.1.1.4', { prefix: '10.0.0.0/8', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.0.4' })
    winner(baseline, 'fw-subnet', '10.2.1.4', { prefix: '10.2.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
    const noReturn = structuredClone(baseline)
    table(noReturn, 'return-routes').routes.find((route) => route.id === 'return')!.enabled = false
    winner(noReturn, 'indirect-work', '10.1.1.4', { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' })
    pair(noReturn, direct, '10.1.1.4', indirect, '10.2.1.4', ['delivered', 'dropped-blackhole'], [['fw'], []])
    const noPropagation = structuredClone(baseline)
    noPropagation.vnets.find((vnet) => vnet.id === 'security')!.vwanHubAttachment!.propagateStaticRoutes = false
    winner(noPropagation, 'direct-work', '10.2.1.4', { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' })
    pair(noPropagation, direct, '10.1.1.4', indirect, '10.2.1.4', ['not-assessed', 'not-assessed'], [[], []])
    for (const t of [baseline, noReturn]) {
      pair(t, direct, '10.1.1.4', direct, '10.1.1.5', delivered, [[], []])
    }
  })

  it('removes only Applications membership while preserving the global mesh and non-transitivity', () => {
    const t = load('connected-vnet-groups')
    const apps = subnet('apps', 'apps-workload'), services = subnet('services', 'services-workload')
    const analytics = subnet('analytics', 'analytics-workload')
    for (const removed of [false, true, false]) {
      t.connectedGroups!.find((group) => group.id === 'regional-mesh')!.memberVnetIds = removed ? ['services'] : ['apps', 'services']
      winner(t, 'apps-workload', '10.81.1.4', removed
        ? { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' }
        : { prefix: '10.81.0.0/16', source: 'System', nextHopType: 'ConnectedGroup', nextHopResourceId: 'services' })
      winner(t, 'services-workload', '10.80.1.4', removed
        ? { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' }
        : { prefix: '10.80.0.0/16', source: 'System', nextHopType: 'ConnectedGroup', nextHopResourceId: 'apps' })
      pair(t, apps, '10.80.1.4', services, '10.81.1.4',
        removed ? ['dropped-blackhole', 'dropped-blackhole'] : delivered, [[], []])
      pair(t, services, '10.81.1.4', analytics, '10.82.1.4', delivered, [[], []])
      pair(t, apps, '10.80.1.4', analytics, '10.82.1.4', ['dropped-blackhole', 'dropped-blackhole'], [[], []])
      winner(t, 'services-workload', '10.82.1.4', { prefix: '10.82.0.0/16', source: 'System', nextHopType: 'ConnectedGroup', nextHopResourceId: 'analytics' })
    }
  })

  it('enables only the data spoke GatewaySubnet return route, with the application spoke as control', () => {
    const t = load('hub-spoke-firewall-udr')
    const data = subnet('vnet-spoke-data', 'sub-data-db'), app = subnet('vnet-spoke-app', 'sub-app-web')
    for (const enabled of [false, true, false]) {
      table(t, 'rt-gw-subnet').routes.find((route) => route.id === 'udr-gw-to-data')!.enabled = enabled
      winner(t, 'sub-hub-gw', '10.2.1.4', enabled
        ? { prefix: '10.2.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.4' }
        : { prefix: '10.2.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
      winner(t, 'sub-data-db', '172.16.50.4', { prefix: '172.16.0.0/12', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.4' })
      winner(t, 'sub-hub-fw', '10.2.1.4', { prefix: '10.2.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
      pair(t, data, '10.2.1.4', site('site-zurich-br'), '172.16.50.4', delivered,
        [['app-hub-azfw'], enabled ? ['app-hub-azfw'] : []])
      pair(t, app, '10.1.1.4', site('site-zurich-br'), '172.16.50.4', delivered, [['app-hub-azfw'], ['app-hub-azfw']])
    }
  })

  it('isolates ARS gateway exchange without calling its missing reverse SD-WAN route a success', () => {
    const t = load('ars-sdwan-nva-coexistence')
    for (const enabled of [true, false, true]) {
      t.vnets.find((vnet) => vnet.routeServer?.id === 'ars-hub-neu')!.routeServer!.branchToBranchTraffic = enabled
      const sim = simulateAzNet(t)
      expect(sim.routeServerRibs['ars-hub-neu']).toContainEqual(expect.objectContaining({ prefix: '192.168.100.0/24', nextHopId: 'app-sdwan-nva', preferred: true }))
      const exchanged = sim.gatewayRibs['vng-ars-er'].filter((route) => route.prefix === '192.168.100.0/24')
      if (enabled) expect(exchanged).toContainEqual(expect.objectContaining({ nextHopId: 'app-sdwan-nva', preferred: true }))
      else expect(exchanged).toEqual([])
      winner(t, 'sub-sap-app', '192.168.100.4', { prefix: '192.168.100.0/24', source: 'RouteServer', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.10' })
      pair(t, site('site-dublin-dc'), '172.20.1.4', site('site-sdwan-branch'), '192.168.100.4',
        [enabled ? 'delivered' : 'dropped-no-route', 'dropped-no-route'], [enabled ? ['app-sdwan-nva'] : [], []])
      pair(t, subnet('vnet-spoke-erp', 'sub-sap-app'), '10.101.1.4',
        subnet('vnet-spoke-erp', 'sub-sap-db'), '10.101.2.4', delivered, [[], []])
    }
  })

  it('removes only the western VNRA onward UDR and checks every hop in each direction', () => {
    const t = load('dual-hub-vnra-global-peering')
    const a = subnet('vnet-spoke-r1-a', 'sub-r1a-work'), b = subnet('vnet-spoke-r2-b', 'sub-r2b-work')
    for (const enabled of [true, false, true]) {
      table(t, 'rt-r1-vnra').routes.find((route) => route.id === 'udr-vnra-r1-to-r2')!.enabled = enabled
      winner(t, 'sub-r1a-work', '10.21.1.4', { prefix: '10.20.0.0/14', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.10.2.4' })
      winner(t, 'sub-r1-vnra', '10.21.1.4', enabled
        ? { prefix: '10.20.0.0/14', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.2.4' }
        : { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' })
      winner(t, 'sub-r2-vnra', '10.21.1.4', { prefix: '10.21.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
      winner(t, 'sub-r2b-work', '10.11.1.4', { prefix: '10.8.0.0/14', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.2.4' })
      winner(t, 'sub-r2-vnra', '10.11.1.4', { prefix: '10.8.0.0/14', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.10.2.4' })
      winner(t, 'sub-r1-vnra', '10.11.1.4', { prefix: '10.11.0.0/16', source: 'System', nextHopType: 'VNetPeering' })
      pair(t, a, '10.11.1.4', b, '10.21.1.4', [enabled ? 'delivered' : 'dropped-no-route', 'delivered'],
        [enabled ? ['app-vnra-r1', 'app-vnra-r2'] : ['app-vnra-r1'], ['app-vnra-r2', 'app-vnra-r1']])
      owner(t, subnet('vnet-spoke-r2-c', 'sub-r2c-work'), '10.22.1.4')
      expect(traceAzNetFlow(t, simulateAzNet(t), subnet('vnet-spoke-r2-c', 'sub-r2c-work'), '10.11.1.4').status).toBe('dropped-peering-access')
    }
  })

  it('stages UC3 propagation separately from its independent forwarded-traffic gate', () => {
    const baseline = uc(3)
    for (const disabled of [true, false, true]) {
      const t = structuredClone(baseline)
      table(t, 'rt-spoke2').disableBgpRoutePropagation = disabled
      winner(t, 'sub-spoke2-work', '10.250.0.100', disabled
        ? { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' }
        : { prefix: '10.250.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'vng-hub-vpn' })
      pair(t, s2, '10.102.1.4', branch, '10.250.0.100',
        [disabled ? 'dropped-blackhole' : 'delivered', 'delivered'], [[], ['app-hub-nva']])
      winner(t, 'sub-hub-gw', '10.102.1.4', { prefix: '10.102.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      winner(t, 'sub-spoke2-work', '10.101.1.4', { prefix: '10.101.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      winner(t, 'sub-spoke1-work', '10.102.1.4', { prefix: '10.102.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      pair(t, s2, '10.102.1.4', s1, '10.101.1.4', ['dropped-peering-forwarded-traffic', 'delivered'], inspected)
      pair(t, s1, '10.101.1.4', s1, '10.101.1.5', delivered, [[], []])
    }
    const forwarding = structuredClone(baseline)
    forwarding.vnetPeerings.find((peering) => peering.id === 'peer-hub-spoke1')!.bToA.allowForwardedTraffic = true
    pair(forwarding, s2, '10.102.1.4', s1, '10.101.1.4', delivered, inspected)
    pair(forwarding, s2, '10.102.1.4', branch, '10.250.0.100', ['dropped-blackhole', 'delivered'], [[], ['app-hub-nva']])
  })

  it('toggles UC4 hosting-subnet policy using a source that actually sees the endpoint system route', () => {
    const t = uc(4)
    const pe = t.vnets.find((vnet) => vnet.id === 'vnet-spoke1')!.subnets.find((subnet) => subnet.id === 'sub-spoke1-pe')!
    expect(pe.privateEndpoints).toContainEqual(expect.objectContaining({ id: 'pe-spoke1-blob', ipAddress: '10.101.2.4' }))
    for (const enabled of [true, false, true]) {
      pe.privateEndpointNetworkPolicies = enabled ? 'RouteTableEnabled' : 'Disabled'
      winner(t, 'sub-spoke1-work', '10.101.2.4', enabled
        ? { prefix: '10.101.2.4/32', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' }
        : { prefix: '10.101.2.4/32', source: 'System', nextHopType: 'InterfaceEndpoint', nextHopResourceId: 'pe-spoke1-blob' })
      winner(t, 'sub-spoke1-pe', '10.101.1.4', { prefix: '10.101.0.0/16', source: 'System', nextHopType: 'VnetLocal' })
      pair(t, s1, '10.101.1.4', subnet('vnet-spoke1', 'sub-spoke1-pe'), '10.101.2.4', delivered,
        [enabled ? ['app-hub-nva'] : [], []])
      pair(t, s1, '10.101.1.4', s2, '10.102.1.4', delivered, inspected)
    }
  })

  it('qualifies UC5 route exchange while explicitly refusing ownership of the advertised-only destination', () => {
    const t = uc(5)
    expect([...t.sites.flatMap((site) => site.prefixes), ...t.vnets.flatMap((vnet) => vnet.subnets.map((subnet) => subnet.prefix))]
      .some((prefix) => contains(prefix, ipv4('192.168.100.4')!))).toBe(false)
    for (const enabled of [false, true, false]) {
      t.vnets.find((vnet) => vnet.routeServer?.id === 'ars-hub')!.routeServer!.branchToBranchTraffic = enabled
      const sim = simulateAzNet(t)
      expect(sim.routeServerRibs['ars-hub']).toContainEqual(expect.objectContaining({ prefix: '192.168.100.0/24', nextHopId: 'app-hub-nva', preferred: true }))
      const routes = sim.gatewayRibs['vng-hub-vpn'].filter((route) => route.prefix === '192.168.100.0/24')
      if (enabled) expect(routes).toContainEqual(expect.objectContaining({ nextHopId: 'app-hub-nva', preferred: true }))
      else expect(routes).toEqual([])
      winner(t, 'sub-spoke1-work', '192.168.100.4', { prefix: '192.168.100.0/24', source: 'RouteServer', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      winner(t, 'sub-spoke1-work', '10.250.0.100', { prefix: '10.250.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway' })
      winner(t, 'sub-hub-gw', '10.101.1.4', { prefix: '10.101.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      pair(t, s1, '10.101.1.4', branch, '10.250.0.100', delivered, [[], ['app-hub-nva']])
      pair(t, s1, '10.101.1.4', s2, '10.102.1.4', delivered, inspected)
    }
  })

  it('executes UC6 advertised propagation-disable repair without inventing an Internet return endpoint', () => {
    const t = uc(6)
    owner(t, s1, '10.101.1.4')
    for (const disabled of [false, true, false]) {
      table(t, 'rt-hub-nva').disableBgpRoutePropagation = disabled
      winner(t, 'sub-hub-nva', '8.8.8.8', disabled
        ? { prefix: '0.0.0.0/0', source: 'System', nextHopType: 'Internet' }
        : { prefix: '0.0.0.0/0', source: 'RouteServer', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
      const flow = traceAzNetFlow(t, simulateAzNet(t), s1, '8.8.8.8')
      expect(flow.status).toBe(disabled ? 'delivered' : 'loop')
      expect(flow.traversedApplianceIds).toEqual(['app-hub-nva'])
      pair(t, s1, '10.101.1.4', s2, '10.102.1.4', delivered, inspected)
    }
  })

  it('adds exactly the UC7 matching inspection UDR and exposes its independently missing onward route', () => {
    const t = uc(7)
    winner(t, 'sub-spoke1-work', '10.250.0.100', { prefix: '10.250.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway' })
    pair(t, s1, '10.101.1.4', branch, '10.250.0.100', delivered, [[], ['app-hub-nva']])
    table(t, 'rt-spoke1').routes.push({ id: 'inspect-branch', name: 'inspect-branch', prefix: '10.250.0.0/16',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4', enabled: true })
    winner(t, 'sub-spoke1-work', '10.250.0.100', { prefix: '10.250.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
    winner(t, 'sub-hub-nva', '10.250.0.100', { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' })
    winner(t, 'sub-hub-gw', '10.101.1.4', { prefix: '10.101.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
    pair(t, s1, '10.101.1.4', branch, '10.250.0.100', ['dropped-no-route', 'delivered'], inspected)
    pair(t, s2, '10.102.1.4', branch, '10.250.0.100', delivered, [[], ['app-hub-nva']])
    winner(t, 'sub-spoke1-work', '10.200.1.4', { prefix: '10.0.0.0/8', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4' })
  })
})

describe('bounded specialist manifests, not architecture qualification', () => {
  it('distinguishes selected-subnet route visibility from actual forwarding eligibility', () => {
    const t = load('subnet-peering')
    const a = subnet('vnet-a', 'a1'), excluded = subnet('vnet-a', 'a2'), b = subnet('vnet-b', 'b1')
    winner(t, 'a2', '10.81.1.4', { prefix: '10.81.1.0/24', source: 'System', nextHopType: 'VNetPeering' })
    pair(t, a, '10.80.1.4', b, '10.81.1.4', delivered, [[], []])
    pair(t, excluded, '10.80.2.4', b, '10.81.1.4',
      ['dropped-peering-access', 'dropped-blackhole'], [[], []])
  })

  it('bounds UC8 to its four UDR types and its separately invalid gateway transit', () => {
    const t = uc(8)
    winner(t, 'sub-spoke1-work', '10.101.128.10', { prefix: '10.101.128.0/24', source: 'User', nextHopType: 'None' })
    winner(t, 'sub-spoke1-work', '8.8.8.8', { prefix: '0.0.0.0/0', source: 'User', nextHopType: 'Internet' })
    winner(t, 'sub-spoke1-work', '10.102.1.4', { prefix: '10.102.0.0/16', source: 'User', nextHopType: 'VirtualNetworkGateway' })
    pair(t, s1, '10.101.1.4', s2, '10.102.1.4', ['dropped-no-route', 'delivered'], [[], ['app-hub-nva']])
    expect(traceAzNetFlow(t, simulateAzNet(t), s1, '10.101.128.10').status).toBe('dropped-blackhole')
  })

  it('records UC9 owned two-way location hairpin without claiming circuit equivalence', () => {
    const t = uc(9)
    winner(t, 'sub-spoke-a-work', '10.201.1.4', { prefix: '10.201.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'ergw-hub-a' })
    winner(t, 'sub-spoke-b-work', '10.101.1.4', { prefix: '10.101.0.0/16', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'ergw-hub-b' })
    const p = pair(t, subnet('vnet-spoke-a', 'sub-spoke-a-work'), '10.101.1.4',
      subnet('vnet-spoke-b', 'sub-spoke-b-work'), '10.201.1.4', delivered, [[], []])
    for (const path of [p.forward, p.reverse]) expect(path.hops.some((hop) => hop.nodeId === 'er-loc-stockholm')).toBe(true)
    t.erLinks.find((link) => link.id === 'erlink-hub-b')!.enabled = false
    pair(t, subnet('vnet-spoke-a', 'sub-spoke-a-work'), '10.101.1.4',
      subnet('vnet-spoke-b', 'sub-spoke-b-work'), '10.201.1.4',
      ['dropped-blackhole', 'dropped-blackhole'], [[], []])
    winner(t, 'sub-spoke-a-work', '10.201.1.4', { prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None' })
  })

  it('records the hybrid coexistence location and firewall identities in each direction', () => {
    const t = load('hybrid-vwan-and-hub-spoke')
    winner(t, 'sub-leg-core', '10.50.1.4', { prefix: '0.0.0.0/0', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.60.1.4' })
    winner(t, 'sub-leg-gw', '10.61.1.4', { prefix: '10.61.0.0/16', source: 'User', nextHopType: 'VirtualAppliance', nextHopIp: '10.60.1.4' })
    winner(t, 'sub-vwan-ai', '10.61.1.4', { prefix: '10.0.0.0/8', source: 'VirtualNetworkGateway', nextHopType: 'VirtualNetworkGateway', nextHopResourceId: 'vhub-weu-sec' })
    const p = pair(t, subnet('vnet-legacy-spoke', 'sub-leg-core'), '10.61.1.4',
      subnet('vnet-vwan-spoke-1', 'sub-vwan-ai'), '10.50.1.4', delivered,
      [['app-leg-fw', 'vhub-fw:vhub-weu-sec'], ['vhub-fw:vhub-weu-sec', 'app-leg-fw']])
    for (const path of [p.forward, p.reverse]) expect(path.hops.some((hop) => hop.nodeId === 'erloc-fra')).toBe(true)
    t.erLinks.find((link) => link.id === 'erlink-leghub-fra')!.enabled = false
    pair(t, subnet('vnet-legacy-spoke', 'sub-leg-core'), '10.61.1.4',
      subnet('vnet-vwan-spoke-1', 'sub-vwan-ai'), '10.50.1.4',
      ['dropped-no-route', 'dropped-no-route'], [['app-leg-fw'], ['vhub-fw:vhub-weu-sec']])
  })

  it('bounds the enterprise fault manifest to LPM bypass, explicit blackhole and endpoint policy', () => {
    const t = load('enterprise-vnet-all-features-showcase')
    winner(t, 'sub-ana-spark', '10.250.0.100', { prefix: '10.250.0.0/16', source: 'RouteServer', nextHopType: 'VirtualAppliance', nextHopIp: '10.10.2.10' })
    winner(t, 'sub-ana-spark', '10.99.1.4', { prefix: '10.99.0.0/16', source: 'User', nextHopType: 'None' })
    winner(t, 'sub-ana-spark', '10.12.2.25', { prefix: '10.12.2.25/32', source: 'System', nextHopType: 'InterfaceEndpoint' })
    pair(t, subnet('vnet-spoke-analytics', 'sub-ana-spark'), '10.12.1.4',
      site('site-zurich-sdwan'), '10.250.0.100', delivered, [['app-weu-sdwan'], ['app-weu-sdwan']])
    expect(traceAzNetFlow(t, simulateAzNet(t), subnet('vnet-spoke-analytics', 'sub-ana-spark'), '10.99.1.4').status).toBe('dropped-blackhole')
    pair(t, subnet('vnet-spoke-analytics', 'sub-ana-spark'), '10.12.1.4',
      subnet('vnet-spoke-analytics', 'sub-ana-pe'), '10.12.2.25', delivered, [[], []])
  })

  it('provides Japanese text for every authored qualification, source title and experiment', () => {
    const strings = Object.values(aznetGalleryUpdates).flatMap(({ qualification: q, suggestedExperiment }) =>
      [suggestedExperiment, ...q.status === 'pending' ? [q.note] : [q.adaptation, ...q.witnesses, ...q.sources.map((s) => s.title)]])
    expect(strings.filter((text) => !aznetEvidenceJa[text])).toEqual([])
  })
})
