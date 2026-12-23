import type { ApplicationResult } from './application'
import type { FirewallProxyBackend } from './firewall-proxy-endpoint'
import type { AzNetTopology } from './azure-net/model'
import { traceAzNetFlow, type AzFlowTrace, type AzSimulationResult } from './azure-net/engine'
import { resolveFirewallPolicy } from './firewall-policy'
import { natGatewayForSubnet } from './inventory'
import { assessNsgPoint, nsgScope, type TupleUncertainty } from './packet-security'
import type { FiveTuple, PacketLeg } from './packet-flow'
import { cidr, formatIpv4 } from './ipv4'
import type { ProxyConnectionPoint } from './application-firewall'

type Connection = NonNullable<ApplicationResult['connections']>[number]
type RemoteBackend = Extract<FirewallProxyBackend, { kind: 'external' | 'site' }>
const reverse = (tuple: FiveTuple): FiveTuple => ({ ...tuple, sourceAddress: tuple.destinationAddress, destinationAddress: tuple.sourceAddress,
  sourcePort: tuple.destinationPort, destinationPort: tuple.sourcePort })
const scopeMessage = 'Only direct single-public-IP Firewall egress or one original classical VPN/ExpressRoute corridor is qualified; other egress, transit and translation compositions remain not assessed.'

function hybridCorridor(topology: AzNetTopology, native: AzFlowTrace, firewallId: string, siteId: string): boolean {
  if (native.hops.some(hop => hop.bgpTie === 'unresolved' || hop.nodeKind === 'appliance' && hop.nodeId !== firewallId
    || hop.nodeKind === 'site' && hop.nodeId !== siteId
    || !['subnet', 'vnet', 'appliance', 'site', 'vnet-gateway', 'er-location'].includes(hop.nodeKind))) return false
  const gateways = [...new Set(native.hops.flatMap(hop => hop.expressRouteGateway ? [hop.expressRouteGateway.gatewayId]
    : hop.nodeKind === 'vnet-gateway' ? [hop.nodeId] : []))]
  const locations = [...new Set(native.hops.filter(hop => hop.nodeKind === 'er-location').map(hop => hop.nodeId))]
  if (gateways.length > 1 || locations.length > 1) return false
  if (topology.vnets.some(vnet => vnet.gateways.some(gateway => gateways.includes(gateway.id) && gateway.vpnNat))) return false
  if (topology.vpnConnections.some(connection => native.traversedEdgeIds.includes(connection.id)
    && (connection.targetKind !== 'vnet-gateway' || connection.siteId !== siteId || connection.nat || connection.underlay || connection.transport === 'SDWAN'))) return false
  return !topology.erLinks.some(link => native.traversedEdgeIds.includes(link.id)
    && (link.targetKind === 'vwan-hub' || link.targetKind === 'site' && link.targetId !== siteId))
}

function leg(native: AzFlowTrace, tuple: FiveTuple, direction: PacketLeg['direction'], owned: boolean, supported: boolean,
  uncertainty: TupleUncertainty): PacketLeg {
  return { direction, tuple, native, routing: !supported || native.status === 'not-assessed' ? 'not-assessed'
    : native.status === 'delivered' && owned ? 'reachable' : 'unreachable',
  reasons: [native.summaryReason, ...(!supported ? [scopeMessage] : [])],
  steps: native.hops.map(hop => ({ entity: { kind: hop.nodeKind, id: hop.nodeId, vnetId: hop.vnetId }, before: tuple, after: tuple,
    evidence: hop.detail, uncertainty, ...(hop.edgeId ? { edgeId: hop.edgeId } : {}),
    ...(hop.matchedRoute ? { routeId: hop.matchedRoute.id } : {}), ...(hop.hubTableId ? { tableId: hop.hubTableId } : {}) })) }
}

export function traceFirewallRemoteUpstream(topology: AzNetTopology, simulation: AzSimulationResult, from: ProxyConnectionPoint,
  prefix: string, backend: RemoteBackend, tuple: FiveTuple): Connection {
  const firewall = from.appliance!
  const source = { kind: 'subnet' as const, vnetId: from.owner.id, subnetId: from.subnetId }
  const uncertainty: TupleUncertainty = { sourceAddressPrefixes: [prefix], sourcePorts: [1024, 65535] }
  const returnUncertainty: TupleUncertainty = { destinationAddressPrefixes: [prefix], destinationPorts: [1024, 65535] }
  const native = traceAzNetFlow(topology, simulation, source, backend.address,
    { sourceAddress: firewall.privateIp, sourceApplianceId: firewall.id,
      ...(backend.kind === 'site' ? { destinationEndpoint: { kind: 'site', siteId: backend.siteId } as const } : {}) })
  const publicRoute = native.hops.at(-1)?.matchedRoute?.nextHopType === 'Internet'
  const supported = backend.kind === 'site' ? hybridCorridor(topology, native, firewall.id, backend.siteId)
    : native.hops.every(hop => hop.nodeKind === 'appliance' && hop.nodeId === firewall.id || hop.nodeKind === 'subnet' || hop.nodeKind === 'vnet')
  const forward = leg(native, tuple, 'forward', backend.kind === 'site'
    ? native.hops.some(hop => hop.action === 'delivered' && hop.nodeKind === 'site' && hop.nodeId === backend.siteId)
    : publicRoute, supported, uncertainty)
  let reply: PacketLeg = { direction: 'reply', routing: 'not-assessed', steps: [], reasons: [scopeMessage] }
  const returnVariants: PacketLeg[] = []
  if (backend.kind === 'site') {
    const range = cidr(prefix)!
    for (let ip = range.network + 4; ip < range.network + 2 ** (32 - range.length) - 1; ip++) {
      const response = { ...reverse(tuple), destinationAddress: formatIpv4(ip) }
      const trace = traceAzNetFlow(topology, simulation, { kind: 'site', siteId: backend.siteId }, response.destinationAddress,
        { sourceAddress: backend.address, destinationEndpoint: source })
      returnVariants.push(leg(trace, response, 'reply', trace.hops.some(hop => hop.action === 'delivered'
        && hop.vnetId === from.owner.id && hop.subnetId === from.subnetId),
      hybridCorridor(topology, trace, firewall.id, backend.siteId), returnUncertainty))
    }
    reply = { ...(returnVariants.find(value => value.tuple?.destinationAddress === firewall.privateIp) ?? returnVariants[0]),
      routing: returnVariants.every(value => value.routing === 'reachable') ? 'reachable'
        : returnVariants.every(value => value.routing === 'unreachable') ? 'unreachable' : 'not-assessed',
      reasons: ['Independent replies from the original site address check every usable Firewall subnet address. VIP is representative; remote service and guest filtering are unverified.'] }
  } else {
    const policy = resolveFirewallPolicy(topology, firewall.id)
    const publicIp = policy?.snat.publicIpIds.length === 1
      ? topology.inventory?.publicIps.find(ip => ip.id === policy.snat.publicIpIds[0] && ip.sku === 'Standard' && ip.allocation === 'Static') : undefined
    const subnet = topology.vnets.find(vnet => vnet.id === from.owner.id)!.subnets.find(subnet => subnet.id === from.subnetId)!
    const configured = policy?.snat.configuration === 'complete' && publicIp?.address
      && !natGatewayForSubnet(topology, from.owner, from.subnetId) && subnet.internetEgressStatus !== 'unknown'
    if (!configured) {
      forward.routing = forward.routing === 'unreachable' ? 'unreachable' : 'not-assessed'
      forward.reasons.push('Direct public proxy egress requires one known original Standard static data-path public IP in the attached canonical policy. NAT Gateway, unknown associations and missing or multiple public allocations cannot use this mapping.')
    } else if (forward.routing === 'reachable') {
      const translated = { ...tuple, sourceAddress: publicIp.address! }
      forward.steps.push({ entity: { kind: 'public-ip', id: publicIp.id }, before: tuple, after: translated,
        uncertainty: { sourcePorts: [1024, 65535] },
        evidence: 'The new Firewall upstream connection uses its declared data-path public IP. Port and private instance are illustrative; network-rule private SNAT exclusions do not suppress application-proxy translation.' })
      reply = { direction: 'reply', tuple: reverse(translated), routing: 'reachable',
        reasons: ['Conditional response mapping to this exact public tuple and original Firewall owner only. No Internet return route, remote response, listener, TLS or live session is verified.'],
        steps: [{ entity: { kind: 'public-ip', id: publicIp.id }, before: reverse(translated), after: reverse(tuple),
          uncertainty: returnUncertainty, evidence: 'Reverse only this upstream public mapping at its original Firewall termination. This is separate from the independently routed Firewall-to-client response.' },
        { entity: { kind: 'appliance', id: firewall.id, vnetId: from.owner.id }, before: reverse(tuple), after: reverse(tuple),
          uncertainty: returnUncertainty, evidence: 'Conditional upstream response terminates at the original Firewall, not at the client workload.' }] }
    }
  }
  const check = assessNsgPoint(topology, from.owner, { kind: 'subnet', id: from.subnetId }, 'outbound', tuple,
    { ...nsgScope(topology, from.owner, from.subnetId, simulation), uncertainty })
  const established = forward.routing === 'reachable' && reply.routing === 'reachable' && check.outcome === 'allowed'
  if (established) reply.session = 'conditional-response'
  if (check.outcome === 'denied') {
    forward.steps = [{ entity: { kind: 'subnet', id: from.subnetId }, before: tuple, after: null, uncertainty, evidence: check.reason }]
    reply.steps = []
  }
  return { id: 'proxy-to-backend', forward, reply, ...(returnVariants.length ? { returnVariants } : {}),
    nsg: { forward: { outcome: check.outcome, checks: [check] }, reply: established
      ? { outcome: 'allowed', conditionalResponse: true, checks: [{ ...check, tuple: reverse(tuple), direction: 'inbound',
        uncertainty: returnUncertainty, ruleId: undefined, priority: undefined,
        reason: 'Conditional response permission at the original Azure Firewall subnet only. Remote filtering and real sessions remain unverified.' }] }
      : { outcome: 'not-assessed', checks: [] } } }
}
