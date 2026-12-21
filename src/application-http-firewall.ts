import type { ApplicationDecision, ApplicationReference, ApplicationResult, ApplicationService } from './application'
import type { AzNetTopology } from './azure-net/model'
import type { AzSimulationResult } from './azure-net/engine'
import { traceProxyConnection, type ProxyConnectionPoint } from './application-firewall'
import { selectFirewallRule } from './application-firewall-controls'
import { traceInventoryPacketLeg, tracePublicIngress } from './packet-ingress'
import { firewallNetworkSnatExcluded } from './packet-snat'
import { assessNsgPoint, nsgScope, type NsgCheck, type TupleUncertainty } from './packet-security'
import { cidr } from './validation'
import type { FiveTuple, PacketLeg } from './packet-flow'
import { resolveServiceConnectionPoint, type ApplicationFrontendReference } from './packet-service-point'
import { isFirewallWorkloadBackend } from './firewall-proxy-endpoint'
import { firewallPolicyDnatMatch, resolveFirewallPolicy } from './firewall-policy'

type Connection = NonNullable<ApplicationResult['connections']>[number]
type Stage = Extract<ApplicationDecision, { kind: 'firewall-stage' }>
type TcpTuple = FiveTuple & { protocol: 'tcp' }
const reverse = (tuple: FiveTuple): FiveTuple => ({ ...tuple, sourceAddress: tuple.destinationAddress, destinationAddress: tuple.sourceAddress,
  sourcePort: tuple.destinationPort, destinationPort: tuple.sourcePort })
const routerIds = (leg: PacketLeg) => !Array.isArray(leg.native) ? [...new Set(leg.native?.hops.filter((hop) => hop.nodeKind === 'appliance').map((hop) => hop.nodeId))] : []
const noOtherRouter = (leg: PacketLeg, id: string) => !Array.isArray(leg.native) && !leg.native?.hops.some((hop) =>
  hop.nodeKind === 'appliance' && hop.nodeId !== id || ['vnet-gateway', 'vwan-hub', 'site', 'er-location'].includes(hop.nodeKind))
export const httpFirewallMessages = {
  scope: 'At most one original Azure Firewall stage is qualified on one selected Application Gateway leg. Routing alone is not a Firewall policy allow; arbitrary chains and unknown transformations remain not assessed.',
  policy: 'Complete original Firewall policy, provisioning and disabled threat intelligence, IDPS and TLS inspection are required. No security inspection or live session is certified.',
  match: 'Original network rules precede application rules. The first matching declared rule, not a routable hop, determines the bounded Firewall stage.',
  snat: 'Network-rule private SNAT uses the actual declared private ranges. Application-rule interception always starts a separate Firewall-instance-sourced connection.',
  symmetric: 'A preserved-source network connection must independently return through the same original Firewall. A default route cannot replace a more-specific native route.',
  dns: 'Application-rule interception requires the original declared hostname-to-backend binding. HTTP Host and non-inspected HTTPS SNI do not grant arbitrary destination substitution.',
  inverse: 'This conditional response reverses the original Firewall mapping before independently routing to the original Application Gateway instance.',
  ingress: 'The original public Firewall DNAT rule selects the private Application Gateway frontend. Its response uses that frontend mapping, not the backend-origin instance address.',
  inspected: 'Premium and TLS mode are policy-derived declared configuration. The selected HTTPS application rule declares inspection, but no decryption, certificate trust, handshake or inspection is executed. No certificate or trust import is required by this model.',
  inspectedScope: 'Inspected frontend composition requires one native intercepted Firewall, its original canonical Premium policy and exact private AppGW frontend DNS binding, an explicit HTTPS 443 workload request, matching declared Host/SNI/listener hostname and HTTPS backend. Other chains remain not assessed.',
  headers: 'Host and SNI share the declared request hostname; the supported path is forwarded unchanged. X-Forwarded-For describes only the AppGW-added Firewall-origin peer with subnet uncertainty, not an observed full header chain or original client transport.',
} as const

function firewall(topology: AzNetTopology, id: string) {
  const vnet = topology.vnets.find((entry) => entry.appliances.some((entry) => entry.id === id && entry.kind === 'azure-firewall'))
  const appliance = vnet?.appliances.find((entry) => entry.id === id)
  const subnet = vnet?.subnets.find((entry) => entry.id === appliance?.subnetId && entry.name === 'AzureFirewallSubnet')
  const services = topology.application?.services.filter((entry) => entry.kind === 'azure-firewall' && entry.firewallProxy?.applianceId === id) ?? []
  if (!vnet || !appliance || !subnet || services.length !== 1) return
  const service = services[0], config = service.firewallProxy!, range = cidr(subnet.prefix)!
  const configured = !service.unsupportedFeatures.length && config.configuration === 'complete' && config.parentPolicy === 'none'
    && config.provisioningState === 'succeeded' && config.threatIntelligence === 'off' && config.idps === 'off'
    && range.length >= 24 && range.length <= 26
  const supported = configured && config.tlsInspection === 'off'
  const point: ProxyConnectionPoint = { owner: { kind: 'vnet', id: vnet.id }, subnetId: subnet.id, appliance }
  return { service, config, subnet, point, appliance, supported, configured }
}

export function qualifyHttpFirewallFrontend(topology: AzNetTopology, simulation: AzSimulationResult, from: ProxyConnectionPoint,
  frontend: ApplicationFrontendReference, tuple: TcpTuple, host: string, supportedRequest: boolean, references: ApplicationReference[]) {
  const target = resolveServiceConnectionPoint(topology, frontend)
  if (!target) return
  const native = traceInventoryPacketLeg(topology, simulation, from.owner, from.subnetId, tuple, 'forward', target)
  const ids = routerIds(native)
  if (!ids.length) return
  const fw = ids.length === 1 && noOtherRouter(native, ids[0]) ? firewall(topology, ids[0]) : undefined
  const policy = stage('frontend-firewall', fw?.service, references)
  policy.reasons = [httpFirewallMessages.inspectedScope]
  const connections: Connection[] = []
  const result = { policy, connections, instancePrefix: fw?.subnet.prefix, peerAddress: fw?.appliance.privateIp }
  const attached = fw && resolveFirewallPolicy(topology, fw.appliance.id)
  if (!supportedRequest || !fw?.configured || !attached || fw.config.sku !== 'Premium' || fw.config.tlsInspection !== 'enabled'
    || fw.config.dnat !== 'none' || attached.dnsProxy.configuration !== 'complete' || attached.dnsProxy.enabled === 'unknown'
    || tuple.destinationAddress !== target.address) return result
  policy.references = [...references, { kind: 'service', id: fw.service.id }, { kind: 'appliance', owner: fw.point.owner, id: fw.appliance.id }]
  const match = selectFirewallRule(fw.config, tuple, 'https', host)
  if (!match) return result
  const { collection, rule } = match
  Object.assign(policy.evidence, { groupId: collection.groupId, collectionId: collection.id, ruleId: rule.id,
    ruleType: collection.type, action: collection.action })
  if (collection.action === 'deny') { policy.outcome = 'violated'; return result }
  if (collection.type !== 'application' || !('terminateTls' in rule) || rule.terminateTls !== true
    || !('targetFqdns' in rule) || rule.targetFqdns.length !== 1 || rule.targetFqdns[0] !== host) return result
  const binding = fw.config.dnsBindings.find(entry => entry.host === host && 'kind' in entry.backend
    && entry.backend.kind === 'application-frontend' && entry.backend.serviceId === frontend.serviceId && entry.backend.frontendId === frontend.frontendId)
  if (!binding) return result
  Object.assign(policy.evidence, { dnsBindingId: binding.id, sourceTranslation: 'instance', tlsInspection: 'declared-not-executed',
    certificateTrust: 'not-assessed', handshake: 'not-assessed', inspectionOutcome: 'not-assessed' })
  policy.reasons = [httpFirewallMessages.inspected, httpFirewallMessages.headers]
  const first = traceProxyConnection(topology, simulation, 'client-to-proxy', tuple, from, fw.point, fw.appliance.id, undefined, fw.appliance.id)
  connections.push(first)
  if (Array.isArray(first.forward.native) || first.forward.native?.status !== 'proxy-intercepted') return result
  policy.outcome = 'satisfied'
  if (first.forward.routing !== 'reachable' || first.reply.routing !== 'reachable' || first.nsg.forward.outcome !== 'allowed') return result
  const upstream = traceProxyConnection(topology, simulation, 'firewall-to-gateway',
    { ...tuple, sourceAddress: fw.appliance.privateIp, sourcePort: 49152 }, fw.point, target, fw.appliance.id,
    { sourceAddressPrefixes: [fw.subnet.prefix], sourcePorts: [1024, 65535] })
  if (upstream.forward.routing === 'reachable' && upstream.nsg.forward.outcome === 'allowed') upstream.forward.steps.push({ entity: { kind: 'application-frontend', id: `${frontend.serviceId}/${frontend.frontendId}` },
    before: upstream.forward.tuple!, after: upstream.forward.tuple!,
    uncertainty: { sourceAddressPrefixes: [fw.subnet.prefix], sourcePorts: [1024, 65535] },
    evidence: 'Original declared AppGW private frontend, not a workload NIC. TLS inspection is declared, not executed.' })
  connections.push(upstream)
  return result
}

function stage(id: string, service: ApplicationService | undefined, references: ApplicationReference[]): Stage {
  return { id, kind: 'firewall-stage', outcome: 'not-assessed', reasons: [httpFirewallMessages.policy], provenance: 'declared-configuration', references,
    evidence: { applianceId: service?.firewallProxy?.applianceId ?? '', policyId: service?.firewallProxy?.policyId ?? '', groupId: null,
      collectionId: null, ruleId: null, ruleType: null, action: null, sourceTranslation: 'unknown' } }
}

function seal(connection: Connection, checks = connection.nsg.forward.checks) {
  const outcome = checks.some((check) => check.outcome === 'denied') ? 'denied' : checks.some((check) => check.outcome === 'not-assessed') ? 'not-assessed' : 'allowed'
  connection.nsg.forward = { outcome, checks }
  const established = outcome === 'allowed' && connection.forward.routing === 'reachable' && connection.reply.routing === 'reachable'
  connection.nsg.reply = established ? { outcome: 'allowed', conditionalResponse: true, checks: checks.toReversed().map((check) => ({
    ...check, tuple: reverse(check.tuple), direction: check.direction === 'outbound' ? 'inbound' : 'outbound', ruleId: undefined, priority: undefined,
    uncertainty: check.uncertainty ? { sourceAddressPrefixes: check.uncertainty.destinationAddressPrefixes,
      destinationAddressPrefixes: check.uncertainty.sourceAddressPrefixes, sourcePorts: check.uncertainty.destinationPorts,
      destinationPorts: check.uncertainty.sourcePorts } : undefined,
    reason: httpFirewallMessages.inverse,
  })) } : { outcome: 'not-assessed', checks: [] }
  if (established) connection.reply.session = 'conditional-response'
  else delete connection.reply.session
  if (outcome === 'denied') {
    const denied = checks.find((check) => check.outcome === 'denied')!
    connection.forward.steps = [{ entity: { kind: denied.target.kind, id: denied.target.id }, before: denied.tuple, after: null, evidence: denied.reason }]
    connection.reply.steps = []
  }
  return connection
}

export function qualifyHttpFirewallBackend(topology: AzNetTopology, simulation: AzSimulationResult, from: ProxyConnectionPoint, to: ProxyConnectionPoint,
  tuple: TcpTuple, scheme: 'http' | 'https', host: string, backend: ApplicationReference, references: ApplicationReference[]): { connections: Connection[]; decisions: ApplicationDecision[] } {
  const native = traceInventoryPacketLeg(topology, simulation, from.owner, from.subnetId, tuple, 'forward', to)
  const ids = routerIds(native)
  if (!ids.length) return { connections: [traceProxyConnection(topology, simulation, 'proxy-to-backend', tuple, from, to, '', { sourcePorts: [1024, 65535] })], decisions: [] }
  const fw = ids.length === 1 && noOtherRouter(native, ids[0]) ? firewall(topology, ids[0]) : undefined
  const policy = stage('backend-firewall', fw?.service, references)
  const finish = (connections: Connection[] = []) => ({ connections, decisions: [policy] })
  const attached = fw && resolveFirewallPolicy(topology, fw.appliance.id)
  if (!fw?.supported || fw.config.dnat === 'unknown' || fw.config.dnat !== 'none' && !attached
    || !attached && topology.inventory?.routerDnatPolicies?.some((entry) => entry.owner.kind === 'appliance' && entry.owner.id === ids[0])) return finish()
  policy.references = [...references, { kind: 'service', id: fw.service.id }, { kind: 'appliance', owner: fw.point.owner, id: fw.appliance.id }]
  const match = selectFirewallRule(fw.config, tuple, scheme, host)
  if (!match) return finish()
  const { collection, rule } = match
  Object.assign(policy.evidence, { groupId: collection.groupId, collectionId: collection.id, ruleId: rule.id, ruleType: collection.type, action: collection.action })
  policy.reasons = [httpFirewallMessages.match, httpFirewallMessages.snat]
  if (collection.action === 'deny') { policy.outcome = 'violated'; return finish() }
  if (collection.type === 'application') {
    if ('terminateTls' in rule && rule.terminateTls !== undefined && rule.terminateTls !== false) {
      policy.outcome = 'not-assessed'
      return finish()
    }
    if (attached && (attached.dnsProxy.enabled === 'unknown' || attached.dnsProxy.configuration === 'unknown')) {
      policy.reasons.push('Unknown Firewall DNS proxy settings cannot establish application proxy selection from a declared binding alone.')
      return finish()
    }
    const binding = fw.config.dnsBindings.find((entry) => entry.host === host && backend.kind === 'workload' && isFirewallWorkloadBackend(entry.backend)
      && entry.backend.workloadId === backend.workloadId && entry.backend.nicId === backend.nicId && entry.backend.ipConfigurationId === backend.ipConfigurationId)
    if (!binding) { policy.reasons.push(httpFirewallMessages.dns); return finish() }
    Object.assign(policy.evidence, { dnsBindingId: binding.id, sourceTranslation: 'instance' })
    policy.outcome = 'satisfied'
    const first = traceProxyConnection(topology, simulation, 'proxy-to-backend', tuple, from, fw.point, fw.appliance.id, { sourcePorts: [1024, 65535] }, fw.appliance.id)
    if (first.forward.routing !== 'reachable' || first.reply.routing !== 'reachable' || first.nsg.forward.outcome !== 'allowed') return finish([first])
    const upstream = traceProxyConnection(topology, simulation, 'firewall-to-backend', { ...tuple, sourceAddress: fw.appliance.privateIp, sourcePort: 49152 },
      fw.point, to, fw.appliance.id, { sourceAddressPrefixes: [fw.subnet.prefix], sourcePorts: [1024, 65535] })
    return finish([first, upstream])
  }
  const snat = topology.inventory?.routerSnatPolicies?.find((entry) => entry.owner.kind === 'appliance' && entry.owner.id === fw.appliance.id)
  if (snat?.kind !== 'firewall-network-rules') return finish()
  policy.outcome = 'satisfied'
  const preserved = firewallNetworkSnatExcluded(snat.privateRanges, tuple.destinationAddress)
  policy.evidence.sourceTranslation = preserved ? 'preserve' : 'instance'
  const check = (point: ProxyConnectionPoint, direction: NsgCheck['direction'], value: FiveTuple, uncertainty?: TupleUncertainty) =>
    assessNsgPoint(topology, point.owner, { kind: 'subnet', id: point.subnetId }, direction, value,
      { ...nsgScope(topology, point.owner, point.subnetId, simulation), uncertainty })
  if (preserved) {
    const connection = traceProxyConnection(topology, simulation, 'proxy-to-backend', tuple, from, to, fw.appliance.id, { sourcePorts: [1024, 65535] })
    if (!routerIds(connection.reply).includes(fw.appliance.id) && connection.reply.routing === 'reachable') {
      connection.reply.routing = 'unreachable'; connection.reply.reasons.push(httpFirewallMessages.symmetric)
    }
    return finish([seal(connection, [connection.nsg.forward.checks[0],
      check(fw.point, 'inbound', tuple, { sourcePorts: [1024, 65535] }), check(fw.point, 'outbound', tuple, { sourcePorts: [1024, 65535] }),
      ...connection.nsg.forward.checks.slice(1)])])
  }
  const mapped: TcpTuple = { ...tuple, sourceAddress: fw.appliance.privateIp, sourcePort: 49152 }
  const uncertainty: TupleUncertainty = { sourceAddressPrefixes: [fw.subnet.prefix], sourcePorts: [0, 65535] }
  const downstream = traceProxyConnection(topology, simulation, 'proxy-to-backend', mapped, fw.point, to, fw.appliance.id, uncertainty)
  const index = native.steps.findIndex((step) => step.entity.kind === 'appliance' && step.entity.id === fw.appliance.id)
  if (index < 0 || !noOtherRouter(native, fw.appliance.id)) { policy.outcome = 'not-assessed'; return finish() }
  native.steps = native.steps.map((step, position) => position > index ? { ...step, before: mapped, after: mapped, uncertainty }
    : { ...step, uncertainty: { sourcePorts: [1024, 65535] } })
  native.steps.splice(index + 1, 0, { entity: { kind: 'appliance', id: fw.appliance.id }, before: tuple, after: mapped, uncertainty, evidence: httpFirewallMessages.snat })
  downstream.forward = native
  const back = traceInventoryPacketLeg(topology, simulation, fw.point.owner, fw.point.subnetId, reverse(tuple), 'reply', from, fw.appliance.id, fw.appliance.privateIp)
  if (!noOtherRouter(back, fw.appliance.id)) back.routing = 'not-assessed'
  for (const reply of [downstream.reply, ...(downstream.returnVariants ?? [])]) {
    if (reply.routing === 'reachable') {
      reply.steps.push({ entity: { kind: 'appliance', id: fw.appliance.id }, before: reply.tuple ?? reverse(mapped), after: reverse(tuple), evidence: httpFirewallMessages.inverse }, ...back.steps)
      reply.routing = back.routing
    }
  }
  return finish([seal(downstream, [check(from, 'outbound', tuple, { sourcePorts: [1024, 65535] }),
    check(fw.point, 'inbound', tuple, { sourcePorts: [1024, 65535] }), ...downstream.nsg.forward.checks])])
}

export function qualifyHttpFirewallIngress(topology: AzNetTopology, simulation: AzSimulationResult, source: string, sourcePort: number,
  publicIpId: string, port: number, frontend: ApplicationFrontendReference, references: ApplicationReference[]) {
  const policies = topology.inventory?.routerDnatPolicies?.filter((entry) => entry.publicIpIds.includes(publicIpId)) ?? []
  const original = policies.length === 1 && policies[0].kind === 'firewall-dnat' ? policies[0] : undefined
  const fw = original?.owner.kind === 'appliance' ? firewall(topology, original.owner.id) : undefined
  const policy = stage('ingress-firewall', fw?.service, references)
  const packet = tracePublicIngress(topology, { source: { kind: 'external', address: source }, target: { kind: 'public-ip', publicIpId },
    protocol: 'tcp', sourcePort, destinationPort: port }, simulation, frontend)
  const mapping = packet.forward.steps.find((step) => step.entity.kind === 'appliance' && step.routeId && step.after
    && step.before.destinationAddress !== step.after.destinationAddress)
  const mapped = packet.forward.steps.find((step) => step.entity.kind === 'application-frontend')?.after ?? mapping?.after
  if (fw) policy.references = [...references, { kind: 'service', id: fw.service.id }, { kind: 'appliance', owner: fw.point.owner, id: fw.appliance.id }, { kind: 'public-ip', id: publicIpId }]
  if (fw?.supported && fw.config.dnat === 'declared' && original?.rulesStatus !== 'unknown') {
    Object.assign(policy.evidence, { ruleId: mapping?.routeId ?? null, ruleType: 'dnat', action: mapping ? 'allow' : null,
      sourceTranslation: mapping ? 'instance' : 'unknown' })
    const attached = resolveFirewallPolicy(topology, fw.appliance.id)
    const match = attached && mapping?.routeId && firewallPolicyDnatMatch(attached, mapping.routeId)
    if (match) Object.assign(policy.evidence, { policyId: match.policyId, groupId: match.groupId, collectionId: match.collectionId })
    policy.outcome = mapping ? 'satisfied' : packet.ingress === 'blocked' ? 'violated' : 'not-assessed'
    policy.reasons = [httpFirewallMessages.ingress]
  }
  const connection: Connection = { id: 'client-to-proxy', forward: packet.forward, reply: packet.reply,
    nsg: packet.nsg ?? { forward: { outcome: 'not-assessed', checks: [] }, reply: { outcome: 'not-assessed', checks: [] } } }
  return { policy, connection, mapped, instancePrefix: fw?.subnet.prefix }
}
