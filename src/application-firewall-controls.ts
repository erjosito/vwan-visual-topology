import type { ApplicationRequest, ApplicationService, FirewallProxyConfiguration } from './application'
import { namedEndpoints, ownsInventoryAddress, type InventoryTopology } from './inventory'
import { isFirewallWorkloadBackend } from './firewall-proxy-endpoint'
import { assessFirewallControls, type FirewallControlSubject } from './firewall-control-assessment'
import { contains, ipv4 } from './ipv4'
import type { FiveTuple } from './packet-flow'

export function selectFirewallRule(config: FirewallProxyConfiguration, tuple: FiveTuple, scheme: 'http' | 'https', host: string) {
  const ordered = [...config.collections].sort((a, b) => Number(a.type === 'application') - Number(b.type === 'application')
    || a.groupPriority - b.groupPriority || a.priority - b.priority)
  for (const collection of ordered) {
    const rule = collection.type === 'network' ? collection.rules.find((rule) => rule.protocol !== 'udp'
      && rule.sourcePrefixes.some((prefix) => contains(prefix, ipv4(tuple.sourceAddress)!))
      && rule.destinationPrefixes.some((prefix) => contains(prefix, ipv4(tuple.destinationAddress)!))
      && rule.destinationPorts.some((port) => port === '*' || port === tuple.destinationPort))
      : collection.rules.find((rule) => rule.protocol === scheme && rule.port === tuple.destinationPort
        && rule.sourcePrefixes.some((prefix) => contains(prefix, ipv4(tuple.sourceAddress)!))
        && rule.targetFqdns.some((target) => target === '*' || target === host))
    if (rule) return { collection, rule }
  }
}

export function firewallControlSubject(topology: InventoryTopology, request: Extract<ApplicationRequest, { kind: 'firewall-proxy' }>,
  service: ApplicationService): FirewallControlSubject | null {
  const config = service.firewallProxy, source = request.client
  if (!config || source.kind !== 'workload') return null
  const binding = config.dnsBindings.find(entry => entry.host === request.host)
  const endpoints = namedEndpoints(topology)
  const client = endpoints.find(entry => entry.workload.id === source.workloadId && entry.nic.id === source.nicId && entry.config.id === source.ipConfigurationId)
  const ref = binding?.backend
  if (ref && 'kind' in ref && ref.kind === 'application-frontend') return null
  const backend = ref && isFirewallWorkloadBackend(ref) ? endpoints.find(entry =>
    entry.workload.id === ref.workloadId && entry.nic.id === ref.nicId && entry.config.id === ref.ipConfigurationId) : undefined
  if (!binding || !ref || !client || !ownsInventoryAddress(topology, client.nic.owner, client.config.subnetId, client.config.privateIp)
    || isFirewallWorkloadBackend(ref) && (!backend || !ownsInventoryAddress(topology, backend.nic.owner, backend.config.subnetId, backend.config.privateIp))) return null
  const destination = isFirewallWorkloadBackend(ref) ? backend!.config.privateIp! : ref.address
  return { applianceId: config.applianceId, policyId: config.policyId, serviceId: service.id, dnsBindingId: binding.id, backend: { ...ref },
    client: { workloadId: source.workloadId, nicId: source.nicId, ipConfigurationId: source.ipConfigurationId },
    tuple: { protocol: 'tcp', sourceAddress: client.config.privateIp!, destinationAddress: request.mode === 'transparent' ? request.destinationAddress : destination,
      sourcePort: request.sourcePort, destinationPort: request.port }, host: request.host, scheme: request.scheme,
    ...(request.mode === 'explicit' ? { mode: request.mode, proxyPort: request.proxyPort } : { mode: request.mode, destinationAddress: request.destinationAddress }) }
}

export function assessFirewallProxyControls(topology: InventoryTopology, request: Extract<ApplicationRequest, { kind: 'firewall-proxy' }>, service: ApplicationService) {
  const config = service.firewallProxy!
  const subject = firewallControlSubject(topology, request, service)
  const match = subject && config.dnat === 'none' ? selectFirewallRule(config, subject.tuple, request.scheme, request.host) : undefined
  return assessFirewallControls({
    applianceId: config.applianceId,
    policy: { ...config, id: config.policyId,
      ...(service.unsupportedFeatures.length || topology.inventory?.capture?.configurationComplete === false ? { configuration: 'unknown' } : {}) },
    subject,
    selectedRule: match && { policyId: config.policyId, groupId: match.collection.groupId, collectionId: match.collection.id,
      ruleId: match.rule.id, ruleType: match.collection.type, action: match.collection.action,
      ...('terminateTls' in match.rule ? { terminateTls: match.rule.terminateTls } : {}) },
    evidence: request.controlEvidence,
  })
}
