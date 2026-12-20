import { armKey } from '../azure-identity'
import { ipv4, cidr } from '../validation'
import type { AzNetTopology } from './model'

const invalid = (): never => { throw new Error('Invalid independent static inter-WAN configuration evidence.') }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return invalid()
  return value
}
function list(value: unknown, max = 128): unknown[] {
  if (!Array.isArray(value) || value.length > max) return invalid()
  return value
}
function strings(value: unknown): string[] { return list(value).map(text) }
function keys(value: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(value).some(key => !allowed.includes(key))) return invalid()
}
const same = (a: string[], b: string[]) =>
  JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort())

/** Configuration provenance only. Selected effective-route rows are never input. */
export function importStaticInterWanEvidence(topology: AzNetTopology, input: unknown) {
  const root = object(input)
  if (root.kind !== 'azure-vwan-federation' || !topology.interWanVpns?.some(vpn => vpn.enabled)) return
  const captures = list(root.captures).map(object)
  if (root.staticInterWanEvidence !== undefined && captures.some(capture => capture.staticVpnConfiguration !== undefined)) return invalid()
  const supplements = root.staticInterWanEvidence === undefined
    ? captures.flatMap(capture => capture.staticVpnConfiguration === undefined ? [] : [capture.staticVpnConfiguration])
    : [root.staticInterWanEvidence]
  if (!supplements.length) return
  const gateways = new Map<string, {
    id: string; hubId: string; publicIps: string[]; connection: Record<string, unknown>;
    source: string; capturedAt: string; complete: boolean;
  }>()
  for (const raw of supplements) {
    const supplement = object(raw)
    keys(supplement, ['version', 'kind', 'complete', 'source', 'capturedAt', 'independentOfAzureSelectedRoutes', 'gateways'])
    if (supplement.version !== 1 || supplement.kind !== 'azure-resource-config' || typeof supplement.complete !== 'boolean'
      || supplement.independentOfAzureSelectedRoutes !== true) return invalid()
    const source = text(supplement.source), capturedAt = text(supplement.capturedAt)
    if (!Number.isFinite(Date.parse(capturedAt))) return invalid()
    for (const value of list(supplement.gateways, 2)) {
      const gateway = object(value), id = text(gateway.id), hubId = text(gateway.hubId)
      keys(gateway, ['id', 'hubId', 'publicIps', 'connections'])
      const hub = topology.azureImport!.hubs.find(hub => armKey(hub.resourceId) === armKey(hubId))
      const publicIps = strings(gateway.publicIps)
      const connections = list(gateway.connections)
      if (!hub || !/^\/subscriptions\/[a-f0-9-]{36}\/resourceGroups\/[^/]+\/providers\/Microsoft\.Network\/vpnGateways\/[^/?#\r\n]+$/i.test(id)
        || id.split('/')[2].toLowerCase() !== hubId.split('/')[2].toLowerCase()
        || publicIps.length < 1 || publicIps.length > 2 || new Set(publicIps).size !== publicIps.length
        || publicIps.some(ip => ipv4(ip) === undefined) || connections.length !== 1 || gateways.has(armKey(id))) return invalid()
      gateways.set(armKey(id), { id, hubId: hub.hubId, publicIps, connection: object(connections[0]),
        source, capturedAt, complete: supplement.complete })
    }
  }
  if (gateways.size !== 2) return
  const proven = []
  for (const gateway of gateways.values()) {
    const connection = gateway.connection
    keys(connection, ['id', 'siteId', 'sitePrefixes', 'supported', 'siteLinks', 'links', 'routingConfiguration'])
    const id = text(connection.id), siteId = text(connection.siteId)
    const branch = topology.azureImport!.branches?.find(branch =>
      armKey(branch.resourceId) === armKey(id) && armKey(branch.gatewayResourceId) === armKey(gateway.id)
      && armKey(branch.externalResourceId) === armKey(siteId) && branch.hubId === gateway.hubId && branch.protocol === 'VPN')
    if (!branch || !armKey(id).startsWith(armKey(gateway.id) + '/vpnconnections/')
      || !/^\/subscriptions\/[a-f0-9-]{36}\/resourceGroups\/[^/]+\/providers\/Microsoft\.Network\/vpnSites\/[^/?#\r\n]+$/i.test(siteId)) return invalid()
    const siteLinks = list(connection.siteLinks, 2).map(object)
    const peer = [...gateways.values()].filter(peer => peer.hubId !== gateway.hubId
      && same(siteLinks.map(link => text(link.ipAddress)), peer.publicIps))
    if (peer.length !== 1) return invalid()
    const vpn = topology.interWanVpns?.find(vpn => vpn.enabled && vpn.status !== 'unknown'
      && ((vpn.aHubId === gateway.hubId && vpn.bHubId === peer[0].hubId)
        || (vpn.bHubId === gateway.hubId && vpn.aHubId === peer[0].hubId)))
    if (!vpn) return invalid()
    const prefixes = strings(connection.sitePrefixes)
    if (prefixes.some(prefix => !cidr(prefix))) return invalid()
    const exports = vpn.aHubId === gateway.hubId ? vpn.bToA : vpn.aToB
    if (!same(prefixes, exports)) return invalid()
    const links = list(connection.links, 2).map(object)
    if (siteLinks.length !== peer[0].publicIps.length || links.length !== siteLinks.length
      || new Set(siteLinks.map(link => armKey(text(link.id)))).size !== siteLinks.length
      || !same(siteLinks.map(link => text(link.ipAddress)), peer[0].publicIps)) return invalid()
    for (const link of siteLinks) {
      keys(link, ['id', 'ipAddress'])
      const linkId = text(link.id)
      if (!armKey(linkId).startsWith(armKey(siteId) + '/vpnsitelinks/')
        || links.filter(connection => armKey(text(connection.siteLinkId)) === armKey(linkId)).length !== 1) return invalid()
    }
    const routing = object(connection.routingConfiguration)
    keys(routing, ['status', 'associatedTableId', 'propagatedTableIds', 'labels'])
    links.forEach(link => keys(link, ['siteLinkId', 'enableBgp', 'status', 'supported']))
    const hubResource = topology.azureImport!.hubs.find(hub => hub.hubId === gateway.hubId)!.resourceId
    const defaultTable = armKey(hubResource) + '/hubroutetables/defaultroutetable'
    const routingKnown = routing.status === 'captured'
      && armKey(text(routing.associatedTableId)) === defaultTable
      && same(strings(routing.propagatedTableIds).map(armKey), [defaultTable])
      && same(strings(routing.labels), ['default'])
    const capture = captures.find(capture => list(capture.hubs, 20).some(value =>
      armKey(text(object(value).id)) === armKey(hubResource)))!
    const capturedHub = list(capture.hubs, 20).map(object).find(hub => armKey(text(hub.id)) === armKey(hubResource))!
    const captureBranches = object(capturedHub.branchConnections)
    const capturedBranches = list(captureBranches.connections).map(object)
    const matching = capturedBranches.find(branch => armKey(text(branch.id)) === armKey(id))
    const allowedLegacyWarnings = new Set(['Only a single BGP VPN site link is supported.',
      'VPN link BGP, NAT, selectors or weight are unsupported.'])
    const currentSource = Math.abs(Date.parse(gateway.capturedAt) - Date.parse(text(capture.capturedAt))) <= 86400000
    if (gateway.complete && capture.complete === true && currentSource && matching && capturedBranches.length === 1
      && strings(matching.unsupportedControls).every(warning => allowedLegacyWarnings.has(warning))
      && connection.supported === true && routingKnown && links.every(link =>
        link.enableBgp === false && link.supported === true && link.status === 'Succeeded')) {
      proven.push({
        resourceId: id, gatewayResourceId: gateway.id, hubId: gateway.hubId, peerHubId: peer[0].hubId,
        interWanVpnId: vpn.id, prefixes, source: gateway.source, capturedAt: gateway.capturedAt,
      })
    }
  }
  // Both ends must be independently configured and owned; a one-sided assertion is insufficient.
  if (proven.length !== gateways.size || proven.length !== 2) return
  topology.azureImport!.staticInterWanConnections = proven
  for (const evidence of proven) {
    const info = topology.azureImport!.hubs.find(hub => hub.hubId === evidence.hubId)!
    const hub = topology.vwanHubs.find(hub => hub.id === info.hubId)!
    const capture = captures.find(capture => list(capture.hubs, 20).some(value =>
      armKey(text(object(value).id)) === armKey(info.resourceId)))!
    const capturedHub = list(capture.hubs, 20).map(object).find(value => armKey(text(value.id)) === armKey(info.resourceId))!
    const gatewayTypes = strings(capturedHub.gatewayTypes)
    info.routingScopeComplete = capture.complete === true && hub.routeTablesStatus === 'captured'
      && info.limitations.length === 0 && gatewayTypes.includes('VPN') && gatewayTypes.every(type => type === 'VPN'
        || type === 'P2S' && topology.p2sGateways?.some(gateway => gateway.hubId === hub.id && gateway.status === 'captured'))
  }
  topology.azureImport!.warnings.push('Static inter-WAN identities and directional exports use independent configuration evidence, not selected routes. Provenance is declared, not authenticated; instance failover and packet delivery are not certified.')
}
