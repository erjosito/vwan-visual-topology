import type { ApplicationDecision, ApplicationOutcome, ApplicationReference, ApplicationRequest, ApplicationResult, ApplicationService } from './application'
import { inventoryOwners, namedEndpoints, ownsInventoryAddress, publicIpv4, type InventoryTopology } from './inventory'
import { simulateAzNet, type AzSimulationResult } from './azure-net/engine'
import { traceProxyConnection, type ProxyConnectionPoint } from './application-firewall'
import { traceInventoryPacketLeg } from './packet-ingress'
import { assessNsgPoint, nsgScope } from './packet-security'
import type { FiveTuple, PacketLeg } from './packet-flow'
import { qualifyHttpFirewallBackend, qualifyHttpFirewallIngress, qualifyHttpFirewallFrontend, httpFirewallMessages } from './application-http-firewall'
import { resolveServiceConnectionPoint } from './packet-service-point'
import { httpManagementConstraints } from './application-http-readiness'
import { contains, ipv4 } from './validation'
import { selectHttpBackend } from './application-http-path'

type HttpRequest = Extract<ApplicationRequest, { kind: 'http' }>
type Connection = NonNullable<ApplicationResult['connections']>[number]
const reverse = (tuple: FiveTuple): FiveTuple => ({ ...tuple, sourceAddress: tuple.destinationAddress, destinationAddress: tuple.sourceAddress,
  sourcePort: tuple.destinationPort, destinationPort: tuple.sourcePort })
export const httpProxyMessages = {
  scope: 'Standard_v2/WAF_v2 HTTP(S) with one original listener, a default private workload backend and optional ordered path rules. Exact optional hostname matching; the complete path is forwarded unchanged.',
  limits: 'HTTPS is declared configuration, not certificate or handshake validation. WAF threat inspection, live health, availability, autoscale, rewrites, redirects and Private Link are not assessed.',
  paths: 'Path rules match case-insensitively in declared array order, not longest-prefix or request-rule priority. Requests contain only an absolute path, without query or fragment; the first matching rule selects its original pool, otherwise the original default is used. Health never falls through to another rule.',
  pathUnknown: 'Encoded, non-ASCII, repeated-slash, backslash or dot-segment path normalization is not qualified. No default backend is inferred for an unassessed path match.',
  config: 'Original provisioned HTTP configuration, complete capture and allocated service/client/backend connection points are required.',
  frontend: 'Select an original frontend explicitly. Only a single unambiguous frontend may be inferred; client kind never selects exposure.',
  listener: 'The exact original frontend, HTTP(S) scheme, port and optional hostname select the basic rule.',
  health: 'The whole request path is forwarded unchanged to one original explicitly healthy backend. Declared health is not a live probe or network permission.',
  management: 'Deployment capability is provisioned evidence, not inferred from a private frontend or present-day feature registration. Only bounded declared management constraints are checked, not live provisioning, updates or metrics.',
  waf: 'WAF_v2 requires an explicitly disabled policy for this pass-through slice. An unknown required WAF policy cannot qualify the request.',
  legs: 'Each proxy connection requires independent native forward and return routing and NSG permission. The backend source is the gateway instance; X-Forwarded-For is HTTP metadata only.',
  response: 'The declared gateway associates independent conditional responses. No HTTP status, TLS session, WAF inspection or application availability is certified.',
  externalPrivate: 'An external client has no qualified ingress to a private frontend. Select a supported public ingress rather than inventing a private route.',
  internalPublic: 'A workload selecting a public frontend requires separately qualified public egress and hairpin mapping; a private frontend is never substituted.',
  public: 'The selected original public frontend terminates this connection at Application Gateway. It does not publish the backend or create direct client transit.',
} as const

const outcome = (connection: Connection): ApplicationOutcome => connection.nsg.forward.outcome === 'denied'
  || connection.forward.routing === 'unreachable' || connection.reply.routing === 'unreachable' ? 'violated'
  : connection.nsg.forward.outcome === 'allowed' && connection.forward.routing === 'reachable'
    && connection.reply.routing === 'reachable' ? 'satisfied' : 'not-assessed'

function publicConnection(topology: InventoryTopology, simulation: AzSimulationResult, gateway: ProxyConnectionPoint,
  tuple: FiveTuple, instanceAddress: string, publicIpId: string, uncertainPort: boolean): Connection {
  const uncertainty = uncertainPort ? { sourcePorts: [1024, 65535] as [number, number] } : undefined
  const check = assessNsgPoint(topology, gateway.owner, { kind: 'subnet', id: gateway.subnetId }, 'inbound', tuple,
    { ...nsgScope(topology, gateway.owner, gateway.subnetId, simulation), uncertainty })
  const forward: PacketLeg = { direction: 'forward', tuple, routing: check.outcome === 'denied' ? 'unreachable' : 'reachable',
    reasons: [httpProxyMessages.public], steps: [{ entity: { kind: 'public-ip', id: publicIpId }, before: tuple, after: check.outcome === 'denied' ? null : tuple,
      evidence: httpProxyMessages.public, ...(uncertainty ? { uncertainty } : {}) }] }
  const reply = traceInventoryPacketLeg(topology, simulation, gateway.owner, gateway.subnetId, reverse(tuple), 'reply',
    undefined, undefined, instanceAddress, true)
  if (!Array.isArray(reply.native) && reply.native?.hops.some((hop) =>
    ['appliance', 'vnet-gateway', 'vwan-hub', 'site', 'er-location'].includes(hop.nodeKind))) {
    reply.routing = 'not-assessed'
  }
  const established = forward.routing === 'reachable' && reply.routing === 'reachable' && check.outcome === 'allowed'
  if (established) reply.session = 'conditional-response'
  else delete reply.session
  return { id: 'client-to-proxy', forward, reply, nsg: { forward: { outcome: check.outcome, checks: [check] },
    reply: established ? { outcome: 'allowed', conditionalResponse: true, checks: [{ ...check, tuple: reverse(tuple), direction: 'outbound',
      uncertainty: uncertainty ? { destinationPorts: uncertainty.sourcePorts } : undefined, ruleId: undefined, priority: undefined,
      reason: httpProxyMessages.response }] } : { outcome: 'not-assessed', checks: [] } } }
}

export function evaluateHttpProxy(topology: InventoryTopology, request: HttpRequest, service: ApplicationService): ApplicationResult {
  const config = service.httpProxy!
  const selection = selectHttpBackend(config, request.path), selectedBackend = selection.backend
  const selected: ApplicationReference = { kind: 'service', id: service.id }
  const target: ApplicationReference = { kind: 'workload', ...selectedBackend.backend }
  const references = [selected, ...service.references, target, ...(request.client.kind === 'workload' ? [request.client] : [])]
  const base = { outcome: 'not-assessed' as const, reasons: [httpProxyMessages.config], references, provenance: 'declared-configuration' as const }
  const readiness: Extract<ApplicationDecision, { kind: 'gateway-readiness' }> = { ...base, id: 'gateway-readiness', kind: 'gateway-readiness',
    evidence: { deployment: config.deployment, management: 'not-assessed', waf: config.sku === 'Standard_v2' ? 'not-applicable' : config.waf } }
  const listener: Extract<ApplicationDecision, { kind: 'listener-match' }> = { ...base, id: 'listener-match', kind: 'listener-match',
    evidence: { serviceId: service.id, listenerId: config.listener.id, ruleId: config.ruleId, priority: config.rulePriority,
      scheme: request.scheme, host: request.host, port: request.port } }
  const route: ApplicationDecision = { ...base, id: 'request-route', kind: 'request-route',
    evidence: { serviceId: service.id, path: request.path, poolId: selection.assessed ? selectedBackend.poolId : null,
      candidates: selection.assessed ? [target] : [], unsupportedFeatures: service.unsupportedFeatures,
      ...(config.pathMap ? { pathMapId: config.pathMap.id, pathRuleId: selection.ruleId, matchedPattern: selection.pattern,
        ...(selection.assessed ? { selection: selection.ruleId ? 'path-rule' as const : 'default' as const } : {}),
        matchPath: selection.matchPath } : {}) } }
  const decisions: ApplicationDecision[] = [readiness, listener, route, ...(['client-to-proxy', 'proxy-to-backend'] as const).map((leg): ApplicationDecision => ({
    ...base, id: leg, kind: 'network-leg', evidence: { leg, source: leg === 'client-to-proxy' ? request.client : selected,
      target: leg === 'client-to-proxy' ? selected : target, before: null, after: null, packetEvidence: null },
  })), { ...base, id: 'response-assumption', kind: 'response-assumption',
    evidence: { conditional: true, owner: selected, httpAvailability: 'not-assessed', tlsAvailability: 'not-assessed' } }]
  const result: ApplicationResult = { version: 1, kind: 'http', configuration: 'not-assessed', availability: 'not-assessed', decisions, connections: [],
    uncertainties: [], limitations: [httpProxyMessages.scope, httpProxyMessages.limits, httpFirewallMessages.scope] }
  const finish = (reason?: string) => {
    if (reason) for (const decision of decisions) if (decision.outcome === 'not-assessed' && decision.reasons[0] === httpProxyMessages.config) decision.reasons = [reason]
    result.uncertainties = decisions.filter((decision) => decision.outcome === 'not-assessed').map(({ id, reasons, references }) => ({ decisionId: id, reasons, references }))
    return result
  }
  if (topology.version !== 2 || service.kind !== 'application-gateway' || service.owner?.kind !== 'vnet'
    || config.provisioningState !== 'succeeded' || service.unsupportedFeatures.length || topology.inventory?.capture?.configurationComplete === false) return finish()
  const owner = service.owner
  const simulation = simulateAzNet(topology)
  readiness.evidence.management = httpManagementConstraints(topology, simulation, owner, config)
  readiness.outcome = readiness.evidence.management === 'violated' ? 'violated'
    : readiness.evidence.management === 'satisfied' && readiness.evidence.waf !== 'unknown' ? 'satisfied' : 'not-assessed'
  readiness.reasons = [httpProxyMessages.management, ...(readiness.evidence.waf === 'unknown' ? [httpProxyMessages.waf] : [])]
  const frontend = request.frontendId !== undefined ? config.frontends.find((entry) => entry.id === request.frontendId)
    : config.frontends.length === 1 ? config.frontends[0] : undefined
  if (!frontend) return finish(httpProxyMessages.frontend)
  const source = request.client
  if (source.kind === 'external' && [...inventoryOwners(topology).flatMap((entry) => entry.prefixes), ...topology.sites.flatMap((entry) => entry.prefixes),
    ...(topology.inventory?.publicIps.flatMap((entry) => entry.address ? [`${entry.address}/32`] : []) ?? [])]
    .some((prefix) => contains(prefix, ipv4(source.address)!))) return finish(httpProxyMessages.config)
  if (request.ingressPublicIpId && (source.kind !== 'external' || frontend.kind !== 'private')) return finish(httpFirewallMessages.scope)
  if (request.ingressPublicIpId && request.sourcePort === undefined) return finish(httpProxyMessages.config)
  const ingress = request.ingressPublicIpId && source.kind === 'external' && frontend.kind === 'private'
    ? qualifyHttpFirewallIngress(topology, simulation, source.address, request.sourcePort ?? 49152, request.ingressPublicIpId, request.port,
      { kind: 'application-frontend', serviceId: service.id, frontendId: frontend.id }, references) : undefined
  if (ingress) {
    decisions.push(ingress.policy)
    if (!ingress.mapped) {
      result.connections!.push(ingress.connection)
      return finish(httpFirewallMessages.ingress)
    }
  }
  listener.evidence.frontendId = frontend.id
  listener.outcome = frontend.id === config.listener.frontendId && request.scheme === config.listener.scheme
    && (ingress?.mapped?.destinationPort ?? request.port) === config.listener.port
    && (!config.listener.host || request.host === config.listener.host) ? 'satisfied' : 'violated'
  listener.reasons = [httpProxyMessages.listener]
  if (listener.outcome !== 'satisfied') return finish()
  if (!selection.assessed) return finish(httpProxyMessages.pathUnknown)
  route.outcome = selectedBackend.declaredHealth === 'healthy' ? 'satisfied' : selectedBackend.declaredHealth === 'unhealthy' ? 'violated' : 'not-assessed'
  route.reasons = [httpProxyMessages.health, ...(config.pathMap ? [httpProxyMessages.paths] : [])]
  if (route.outcome !== 'satisfied') return finish()
  const endpoints = namedEndpoints(topology)
  const client = source.kind === 'workload' && endpoints.find(({ workload, nic, config: ip }) => workload.id === source.workloadId
    && nic.id === source.nicId && ip.id === source.ipConfigurationId)
  const backend = endpoints.find(({ workload, nic, config: ip }) => workload.id === selectedBackend.backend.workloadId
    && nic.id === selectedBackend.backend.nicId && ip.id === selectedBackend.backend.ipConfigurationId)
  const address = frontend.kind === 'private' ? frontend.address : topology.inventory?.publicIps.find((entry) => entry.id === frontend.publicIpId)?.address
  if (!config.instanceAddress || !address || !backend || !ownsInventoryAddress(topology, backend.nic.owner, backend.config.subnetId, backend.config.privateIp)
    || !publicIpv4(address) && frontend.kind === 'public'
    || source.kind === 'workload' && (!client || !ownsInventoryAddress(topology, client.nic.owner, client.config.subnetId, client.config.privateIp))) return finish()
  if (source.kind === 'external' && frontend.kind === 'private' && !ingress) return finish(httpProxyMessages.externalPrivate)
  if (source.kind === 'workload' && frontend.kind === 'public') return finish(httpProxyMessages.internalPublic)
  const originalInstance = resolveServiceConnectionPoint(topology, { kind: 'application-instance', serviceId: service.id })
  if (!originalInstance) return finish()
  const gateway: ProxyConnectionPoint = { owner: originalInstance.owner, subnetId: originalInstance.subnetId }
  const clientTuple: FiveTuple & { protocol: 'tcp' } = { protocol: 'tcp', sourceAddress: client ? client.config.privateIp! : source.kind === 'external' ? source.address : '',
    destinationAddress: address, sourcePort: request.sourcePort ?? 49152, destinationPort: config.listener.port }
  result.http = { path: request.path, backendScheme: selectedBackend.backendScheme, backendPort: selectedBackend.backendPort,
    appendedXForwardedFor: ingress?.mapped?.sourceAddress ?? clientTuple.sourceAddress,
    ...(ingress?.instancePrefix ? { transportPeerUncertainty: [ingress.instancePrefix] } : {}) }
  const backendTuple: FiveTuple & { protocol: 'tcp' } = { protocol: 'tcp', sourceAddress: config.instanceAddress, destinationAddress: backend.config.privateIp!,
    sourcePort: 49152, destinationPort: selectedBackend.backendPort }
  const inspected = client && source.kind === 'workload' && frontend.kind === 'private'
    ? qualifyHttpFirewallFrontend(topology, simulation, { owner: client.nic.owner, subnetId: client.config.subnetId, endpoint: source },
      { kind: 'application-frontend', serviceId: service.id, frontendId: frontend.id }, clientTuple, request.host,
      request.frontendId !== undefined && request.sourcePort !== undefined && request.scheme === 'https' && request.port === 443
        && config.listener.host === request.host && selectedBackend.backendScheme === 'https' && selectedBackend.backendPort === 443, references)
    : undefined
  if (inspected) {
    decisions.push(inspected.policy)
    if (inspected.policy.outcome !== 'satisfied') return finish(httpFirewallMessages.inspectedScope)
    result.http.appendedXForwardedFor = inspected.peerAddress!
    result.http.transportPeerUncertainty = [inspected.instancePrefix!]
    result.limitations.push(httpFirewallMessages.inspected, httpFirewallMessages.headers)
  }
  const clientConnection = inspected?.connections[0] ?? ingress?.connection ?? (client && source.kind === 'workload' ? traceProxyConnection(topology, simulation, 'client-to-proxy', clientTuple,
    { owner: client.nic.owner, subnetId: client.config.subnetId, endpoint: source }, gateway, '',
    request.sourcePort === undefined ? { sourcePorts: [1024, 65535] } : undefined)
    : publicConnection(topology, simulation, gateway, clientTuple, config.instanceAddress, frontend.kind === 'public' ? frontend.publicIpId : '', request.sourcePort === undefined))
  const record = (connection: Connection) => {
    result.connections!.push(connection)
    let decision = decisions.find((entry) => entry.kind === 'network-leg' && entry.evidence.leg === connection.id)
    if (!decision) {
      decision = { ...base, id: connection.id, kind: 'network-leg', evidence: { leg: connection.id, source: null, target,
        before: null, after: null, packetEvidence: null } }
      decisions.push(decision)
    }
    decision.outcome = outcome(connection); decision.provenance = 'native-packet-evidence'; decision.reasons = [httpProxyMessages.legs]
    if (decision.kind === 'network-leg') {
      const before = connection.forward.tuple
      const after = connection.forward.steps.at(-1)?.after
      const policy = decisions.find((entry) => entry.kind === 'firewall-stage' && entry.id === (inspected ? 'frontend-firewall' : 'backend-firewall'))
      const appliance = policy?.kind === 'firewall-stage' ? policy.references.find((entry) => entry.kind === 'appliance' && entry.id === policy.evidence.applianceId) : undefined
      decision.evidence = { ...decision.evidence,
        ...(connection.id === 'firewall-to-backend' || connection.id === 'firewall-to-gateway' ? { source: appliance ?? null } : {}),
        ...(connection.id === 'firewall-to-gateway' ? { target: selected } : {}),
        ...(connection.id === 'client-to-proxy' && inspected ? { target: appliance ?? null } : {}),
        ...(connection.id === 'proxy-to-backend' && !Array.isArray(connection.forward.native) && connection.forward.native?.status === 'proxy-intercepted'
          ? { target: appliance ?? null } : {}),
        before: before?.protocol === 'tcp' ? { ...before, protocol: 'tcp' } : null,
        after: after?.protocol === 'tcp' ? { ...after, protocol: 'tcp' } : null,
        packetEvidence: { section: 'application-connections', connectionId: connection.id } }
    }
    return decision.outcome
  }
  if (record(clientConnection) !== 'satisfied' || ingress && ingress.policy.outcome !== 'satisfied') return finish()
  if (inspected && (!inspected.connections[1] || record(inspected.connections[1]) !== 'satisfied')) return finish()
  const backendPoint = { owner: backend.nic.owner, subnetId: backend.config.subnetId, endpoint: { kind: 'workload' as const, ...selectedBackend.backend } }
  if (ingress || inspected) {
    const native = traceInventoryPacketLeg(topology, simulation, gateway.owner, gateway.subnetId, backendTuple, 'forward', backendPoint)
    if (!Array.isArray(native.native) && native.native?.hops.some((hop) => hop.nodeKind === 'appliance')) return finish(httpFirewallMessages.scope)
  }
  const backendResult = qualifyHttpFirewallBackend(topology, simulation, gateway, backendPoint, backendTuple, selectedBackend.backendScheme, request.host, target, references)
  decisions.push(...backendResult.decisions)
  for (const connection of backendResult.connections) if (record(connection) !== 'satisfied') return finish()
  if (!backendResult.connections.length) return finish()
  const response = decisions.find((entry) => entry.kind === 'response-assumption')!
  response.outcome = 'satisfied'; response.reasons = [httpProxyMessages.response]
  return finish()
}
