import { object, text } from './application-admission'
import { dnsAddresses, validatePrivateDnsWorkspace } from './dns-workspace-admission'
import type { DeclaredDnsResponse } from './dns-workspace-admission'
import { privateDnsName, privateDnsChoice } from './dns-admission'
import { namedEndpoints, ownsInventoryAddress, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology, WorkloadIpReference } from './inventory'
import { resolveFirewallPolicy } from './firewall-policy'
import { simulateAzNet } from './azure-net/engine'
import type { AzSimulationResult } from './azure-net/engine'
import { traceInventoryPacketLeg } from './packet-ingress'
import { assessNsgPoint, endpointNsg, nsgScope } from './packet-security'
import type { NsgAssessment, TupleUncertainty } from './packet-security'
import type { FiveTuple, PacketLeg, WorkloadEndpoint } from './packet-flow'
import { cidr, formatIpv4 } from './validation'

export interface FirewallDnsRequest {
  version: 1
  applianceId: string
  client: WorkloadEndpoint
  clientUsesVnetDns: boolean | 'unknown'
  name: string
  type: 'A'
  cache: 'fresh'
  protocol: 'udp' | 'tcp'
  sourcePort: number
  comparison?: { client: string[]; firewall: string[] }
}
type Outcome = 'satisfied' | 'violated' | 'not-assessed'
export type FirewallDnsCode = 'proxy-disabled' | 'settings-unknown' | 'client-dns-unknown' | 'wrong-client-dns'
  | 'unsupported-context' | 'unsupported-upstream' | 'missing-answer' | 'unknown-answer' | 'forwarding-loop'
  | 'forwarding-unsupported' | 'multiple-upstreams' | 'transport-blocked' | 'transport-unknown' | 'declared-answer' | 'authoritative-negative'
export interface FirewallDnsConnection {
  id: string
  provenance: 'native-packet-evidence'
  forward: PacketLeg
  reply: PacketLeg
  returnVariants: PacketLeg[]
  nsg: { forward: NsgAssessment; reply: NsgAssessment }
  outcome: Outcome
}
export interface FirewallDnsResult {
  version: 1
  name: string
  type: 'A'
  cache: 'fresh'
  protocol: 'tcp' | 'udp'
  applianceId: string
  policyId: string | null
  client: WorkloadEndpoint
  clientOwner: InventoryOwner | null
  firewallOwner: InventoryOwner | null
  policy: Outcome
  clientDns: Outcome
  clientDnsEvidence: { usesSavedVnetDns: boolean | 'unknown'; setting: 'azure-provided' | 'custom' | 'unknown'; servers: string[] | null }
  dnsProxy: { enabled: boolean | 'unknown'; configuration: 'complete' | 'unknown'; servers: string[] } | null
  status: 'configured' | 'negative' | 'blocked' | 'loop' | 'not-assessed'
  rcode: 'NOERROR' | 'NXDOMAIN' | null
  answers: string[]
  ttl: number | null
  codes: FirewallDnsCode[]
  clientConnection: FirewallDnsConnection | null
  upstreams: {
    address: string
    resolverId: string | null
    owner: InventoryOwner | null
    endpoint: WorkloadIpReference | null
    responseId: string | null
    response: DeclaredDnsResponse | null
    connection: FirewallDnsConnection | null
    code: FirewallDnsCode
    loop: string[]
  }[]
  comparison: { client: string[]; firewall: string[]; outcome: 'same' | 'different'; provenance: 'declared-configuration' } | null
  provenance: 'declared-configuration'
  availability: 'not-assessed'
  limitations: string[]
}
export function validateFirewallDnsRequest(value: unknown): FirewallDnsRequest {
  const entry = object(value, ['version', 'applianceId', 'client', 'clientUsesVnetDns', 'name', 'type', 'cache', 'protocol', 'sourcePort', 'comparison'])
  if (entry.version !== 1 || entry.type !== 'A' || entry.cache !== 'fresh') throw new Error('Firewall DNS: version 1 fresh A request required.')
  const ref = object(entry.client, ['kind', 'workloadId', 'nicId', 'ipConfigurationId'])
  if (ref.kind !== 'workload') throw new Error('Firewall DNS: original workload client required.')
  const clientUsesVnetDns = entry.clientUsesVnetDns
  if (typeof clientUsesVnetDns !== 'boolean' && clientUsesVnetDns !== 'unknown') throw new Error('Firewall DNS: explicit client DNS-use declaration required.')
  if (typeof entry.sourcePort !== 'number' || !Number.isInteger(entry.sourcePort) || entry.sourcePort < 1024 || entry.sourcePort > 65535) {
    throw new Error('Firewall DNS: ephemeral client source port 1024-65535 required.')
  }
  const comparison = entry.comparison === undefined ? undefined : object(entry.comparison, ['client', 'firewall'])
  return { version: 1, applianceId: text(entry.applianceId, 120), client: { kind: 'workload',
    workloadId: text(ref.workloadId, 120), nicId: text(ref.nicId, 120), ipConfigurationId: text(ref.ipConfigurationId, 120) },
  clientUsesVnetDns, name: privateDnsName(entry.name), type: 'A', cache: 'fresh',
  protocol: privateDnsChoice(entry.protocol, ['udp', 'tcp'] as const), sourcePort: entry.sourcePort,
  ...(comparison ? { comparison: { client: dnsAddresses(comparison.client), firewall: dnsAddresses(comparison.firewall) } } : {}) }
}

type Point = { owner: InventoryOwner; subnetId: string; endpoint?: WorkloadEndpoint; applianceId?: string; address: string }
const reverse = (tuple: FiveTuple): FiveTuple => ({ ...tuple, sourceAddress: tuple.destinationAddress, destinationAddress: tuple.sourceAddress,
  sourcePort: tuple.destinationPort, destinationPort: tuple.sourcePort })
function dnsConnection(topology: InventoryTopology, simulation: AzSimulationResult, id: string, from: Point, to: Point,
  protocol: FiveTuple['protocol'], sourcePort: number, firewallId: string, instancePrefix?: string): FirewallDnsConnection {
  const tuple: FiveTuple = { protocol, sourceAddress: from.address, destinationAddress: to.address, sourcePort, destinationPort: 53 }
  const trace = (source: Point, target: Point, value: FiveTuple, direction: PacketLeg['direction']) => {
    const leg = traceInventoryPacketLeg(topology, simulation, source.owner, source.subnetId, value, direction, target, source.applianceId,
      source.applianceId ? source.address : undefined)
    if (Array.isArray(leg.native) || leg.native?.hops.some((hop) =>
      hop.nodeKind === 'appliance' && hop.nodeId !== firewallId || ['site', 'vnet-gateway', 'vwan-hub', 'er-location'].includes(hop.nodeKind))) {
      leg.routing = 'not-assessed'
      leg.reasons.push('Additional router composition is outside this DNS transport slice.')
    }
    return leg
  }
  const forward = trace(from, to, tuple, 'forward'), reply = trace(to, from, reverse(tuple), 'reply')
  const uncertainty: TupleUncertainty | undefined = instancePrefix ? { sourceAddressPrefixes: [instancePrefix], sourcePorts: [1024, 65535] } : undefined
  const returnVariants: PacketLeg[] = []
  if (instancePrefix) {
    const range = cidr(instancePrefix)!
    for (let ip = range.network + 4; ip < range.network + 2 ** (32 - range.length) - 1; ip++) {
      returnVariants.push(trace(to, { ...from, address: formatIpv4(ip) }, { ...reverse(tuple), destinationAddress: formatIpv4(ip) }, 'reply'))
    }
    reply.routing = returnVariants.every((leg) => leg.routing === 'reachable') ? 'reachable'
      : returnVariants.every((leg) => leg.routing === 'unreachable') ? 'unreachable' : 'not-assessed'
    forward.steps = forward.steps.map((step) => ({ ...step, uncertainty }))
    reply.steps = reply.steps.map((step) => ({ ...step, uncertainty: { destinationAddressPrefixes: [instancePrefix], destinationPorts: [1024, 65535] } }))
  }
  const checks = from.endpoint ? endpointNsg(topology, from.endpoint, 'outbound', tuple, simulation, uncertainty).checks
    : [assessNsgPoint(topology, from.owner, { kind: 'subnet', id: from.subnetId }, 'outbound', tuple,
      { ...nsgScope(topology, from.owner, from.subnetId, simulation), uncertainty })]
  checks.push(...(to.endpoint ? endpointNsg(topology, to.endpoint, 'inbound', tuple, simulation, uncertainty).checks
    : [assessNsgPoint(topology, to.owner, { kind: 'subnet', id: to.subnetId }, 'inbound', tuple,
      { ...nsgScope(topology, to.owner, to.subnetId, simulation), uncertainty })]))
  const filtering: NsgAssessment = { checks, outcome: checks.some((check) => check.outcome === 'denied') ? 'denied'
    : checks.some((check) => check.outcome === 'not-assessed') ? 'not-assessed' : 'allowed' }
  const outcome = filtering.outcome === 'denied' || forward.routing === 'unreachable' || reply.routing === 'unreachable' ? 'violated'
    : filtering.outcome === 'allowed' && forward.routing === 'reachable' && reply.routing === 'reachable' ? 'satisfied' : 'not-assessed'
  if (outcome === 'satisfied') reply.session = 'conditional-response'
  return { id, provenance: 'native-packet-evidence', forward, reply, returnVariants, nsg: { forward: filtering,
    reply: { outcome: outcome === 'satisfied' ? 'allowed' : 'not-assessed', checks: [], ...(outcome === 'satisfied' ? { conditionalResponse: true } : {}) } }, outcome }
}

export function evaluateFirewallDns(topology: InventoryTopology, input: unknown, precomputed?: AzSimulationResult): FirewallDnsResult {
  const request = validateFirewallDnsRequest(input), policy = resolveFirewallPolicy(topology, request.applianceId)
  const result: FirewallDnsResult = { version: 1, name: request.name, type: 'A', cache: 'fresh', protocol: request.protocol,
    applianceId: request.applianceId, policyId: policy?.id ?? null, client: request.client, clientOwner: null, firewallOwner: null,
    policy: 'not-assessed', clientDns: 'not-assessed', status: 'not-assessed', rcode: null, answers: [], ttl: null, codes: [],
    clientDnsEvidence: { usesSavedVnetDns: request.clientUsesVnetDns, setting: 'unknown', servers: null },
    dnsProxy: policy ? structuredClone(policy.dnsProxy) : null,
    clientConnection: null, upstreams: [], provenance: 'declared-configuration', availability: 'not-assessed',
    comparison: request.comparison ? { ...request.comparison,
      outcome: [...request.comparison.client].sort().join(',') === [...request.comparison.firewall].sort().join(',') ? 'same' : 'different',
      provenance: 'declared-configuration' } : null,
    limitations: [
      'Declared fresh IPv4 A evidence only, not a live DNS lookup, resolver correctness, observed response or cache state.',
      'UDP and TCP are independent configured exchanges, not retry/fallback. Conditional replies are not a live session.',
      'Firewall upstream tuples use representative VIP/ephemeral values with subnet-wide source uncertainty and bounded /24-/26 return witnesses.',
      'Only one unambiguous original RFC1918 workload upstream can qualify. Multiple upstreams retain per-server evidence without selection or failover.',
      'Public/platform DNS, Private Resolver, on-premises and extra-router/translation compositions are not assessed.',
      'VNet settings require an explicit client-use declaration. Answer comparisons do not author application bindings or establish subsequent packet/application delivery.',
    ] }
  const finish = (...codes: FirewallDnsCode[]) => { result.codes = [...new Set([...result.codes, ...codes])]; return result }
  if (topology.version !== 2) return finish('unsupported-context')
  const vnet = topology.vnets.find((entry) => entry.appliances.some((device) => device.id === request.applianceId))
  const firewall = vnet?.appliances.find((device) => device.id === request.applianceId && device.kind === 'azure-firewall')
  const subnet = vnet?.subnets.find((entry) => entry.id === firewall?.subnetId && entry.name === 'AzureFirewallSubnet')
  const endpoints = namedEndpoints(topology)
  const client = endpoints.find((entry) => entry.workload.id === request.client.workloadId && entry.nic.id === request.client.nicId
    && entry.config.id === request.client.ipConfigurationId && !entry.workload.backingDeviceId)
  if (!vnet || !firewall || !subnet || !client || !policy
    || !ownsInventoryAddress(topology, client.nic.owner, client.config.subnetId, client.config.privateIp)) return finish('unsupported-context')
  result.clientOwner = client.nic.owner; result.firewallOwner = { kind: 'vnet', id: vnet.id }
  const range = cidr(subnet.prefix)
  const supported = range && range.length >= 24 && range.length <= 26 && policy.configuration === 'complete'
    && policy.parentPolicy === 'none' && policy.dnat === 'none' && policy.threatIntelligence === 'off' && policy.idps === 'off'
    && policy.tlsInspection === 'off' && policy.provisioningState === 'succeeded' && topology.inventory?.capture?.configurationComplete !== false
    && firewall.enableIpForwarding && !firewall.simulatedVmFailure
    && !vnet.appliances.some((entry) => entry.id !== firewall.id && entry.subnetId === subnet.id)
    && !policy.collections.some((entry) => entry.type === 'dnat' && entry.rules.length)
  if (!supported) return finish('unsupported-context')
  result.policy = policy.dnsProxy.enabled === false ? 'violated'
    : policy.dnsProxy.enabled === true && policy.dnsProxy.configuration === 'complete' ? 'satisfied' : 'not-assessed'
  if (result.policy !== 'satisfied') result.codes.push(result.policy === 'violated' ? 'proxy-disabled' : 'settings-unknown')
  const saved = topology.application?.privateDns
  const workspace = saved && validatePrivateDnsWorkspace(topology, saved)
  const settings = workspace?.clients.find((entry) => sameInventoryOwner(entry.owner, client.nic.owner))
  result.clientDnsEvidence = { usesSavedVnetDns: request.clientUsesVnetDns, setting: settings?.dnsServers ?? 'unknown', servers: settings?.servers ?? null }
  if (request.clientUsesVnetDns !== true || !settings || settings.dnsServers === 'unknown'
    || settings.dnsServers === 'custom' && !settings.servers) result.codes.push('client-dns-unknown')
  else {
    result.clientDns = settings.dnsServers === 'custom' && settings.servers?.length === 1 && settings.servers[0] === firewall.privateIp
      ? 'satisfied' : settings.dnsServers === 'custom' && settings.servers?.includes(firewall.privateIp) ? 'not-assessed' : 'violated'
    if (result.clientDns !== 'satisfied') result.codes.push(result.clientDns === 'violated' ? 'wrong-client-dns' : 'client-dns-unknown')
  }
  const simulation = precomputed ?? simulateAzNet(topology)
  const firewallPoint: Point = { owner: result.firewallOwner, subnetId: subnet.id, applianceId: firewall.id, address: firewall.privateIp }
  result.clientConnection = dnsConnection(topology, simulation, 'client-to-firewall',
    { owner: client.nic.owner, subnetId: client.config.subnetId, endpoint: request.client, address: client.config.privateIp! },
    firewallPoint, request.protocol, request.sourcePort, firewall.id)
  for (const address of policy.dnsProxy.servers) {
    const upstream: FirewallDnsResult['upstreams'][number] = { address, resolverId: null, owner: null, endpoint: null,
      responseId: null, response: null, connection: null, code: 'unsupported-upstream', loop: [] }
    result.upstreams.push(upstream)
    if (address === firewall.privateIp) {
      upstream.code = 'forwarding-loop'; upstream.loop = [firewall.id, firewall.id]; continue
    }
    const candidates = (workspace?.resolvers ?? []).filter((resolver) => endpoints.some((entry) => entry.workload.id === resolver.endpoint.workloadId
      && entry.nic.id === resolver.endpoint.nicId && entry.config.id === resolver.endpoint.ipConfigurationId && entry.config.privateIp === address))
    if (candidates.length !== 1) continue
    const resolver = candidates[0], ref = resolver.endpoint
    const endpoint = endpoints.find((entry) => entry.workload.id === ref.workloadId && entry.nic.id === ref.nicId && entry.config.id === ref.ipConfigurationId)!
    upstream.resolverId = resolver.id; upstream.owner = endpoint.nic.owner; upstream.endpoint = ref
    const evidence = resolver.responses.find((entry) => entry.name === request.name)
    upstream.responseId = evidence?.id ?? null; upstream.response = evidence?.response ?? null
    if (!ownsInventoryAddress(topology, endpoint.nic.owner, endpoint.config.subnetId, address) || endpoint.config.subnetId === subnet.id
      || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) continue
    upstream.connection = dnsConnection(topology, simulation, `firewall-to-resolver:${resolver.id}`, firewallPoint,
      { owner: endpoint.nic.owner, subnetId: endpoint.config.subnetId, address, endpoint: { kind: 'workload', ...ref } },
      request.protocol, 49152, firewall.id, subnet.prefix)
    const response = upstream.response
    upstream.code = !response ? 'missing-answer' : response.kind === 'unknown' ? 'unknown-answer'
      : response.kind === 'forward' ? response.applianceId === firewall.id ? 'forwarding-loop' : 'forwarding-unsupported'
        : response.kind === 'answered' ? 'declared-answer' : 'authoritative-negative'
    if (upstream.code === 'forwarding-loop') upstream.loop = [firewall.id, resolver.id, firewall.id]
  }
  result.codes.push(...result.upstreams.map((entry) => entry.code))
  if (policy.dnsProxy.servers.length > 1) return finish('multiple-upstreams')
  const upstream = result.upstreams[0]
  if (result.policy === 'violated' || result.clientDns === 'violated') { result.status = 'blocked'; return finish() }
  if (upstream?.code === 'forwarding-loop') { result.status = 'loop'; return finish() }
  if (!upstream?.connection) return finish('unsupported-upstream')
  const legs = [result.clientConnection, upstream.connection]
  if (legs.some((leg) => leg.outcome === 'violated')) { result.status = 'blocked'; return finish('transport-blocked') }
  if (legs.some((leg) => leg.outcome !== 'satisfied') || result.policy !== 'satisfied' || result.clientDns !== 'satisfied') return finish('transport-unknown')
  const response = upstream.response
  if (response?.kind === 'answered') {
    result.status = 'configured'; result.rcode = 'NOERROR'; result.answers = response.addresses; result.ttl = response.ttl
  } else if (response?.kind === 'nxdomain' || response?.kind === 'nodata') {
    result.status = 'negative'; result.rcode = response.kind === 'nxdomain' ? 'NXDOMAIN' : 'NOERROR'; result.ttl = response.ttl
  }
  return finish()
}
