import type { ApplicationService, FirewallProxyConfiguration } from './application'
import type { DnatRule, InventoryTopology, RouterDnatPolicy, RouterSnatPolicy } from './inventory'
import type { FiveTuple } from './packet-flow'
import { cidr, contains, ipv4 } from './ipv4'
import { list, object, text } from './application-admission'
import { validateFirewallPolicyControls } from './firewall-policy-controls'

export type FirewallPolicyCollection = FirewallProxyConfiguration['collections'][number] | {
  id: string; groupId: string; groupPriority: number; priority: number
  type: 'dnat'; action: 'dnat'; rules: DnatRule[]
}
export interface FirewallPolicy extends Omit<FirewallProxyConfiguration, 'applianceId' | 'policyId' | 'collections'> {
  id: string
  name: string
  collections: FirewallPolicyCollection[]
  dnsProxy: { enabled: boolean | 'unknown'; servers: string[]; configuration: 'complete' | 'unknown' }
  snat: { publicIpIds: string[]; privateRanges?: string[]; zoneRedundant?: boolean; configuration: 'complete' | 'unknown' }
}
export interface FirewallPolicyAttachment { applianceId: string; policyId: string }
export interface FirewallPolicyMatch {
  policyId: string; groupId: string; collectionId: string; ruleId: string
  ruleType: 'dnat' | 'network' | 'application'; action: 'allow' | 'deny' | 'dnat'
}

export function createFirewallPolicy(id: string, name: string): FirewallPolicy {
  return { id, name, sku: 'Standard', configuration: 'complete', parentPolicy: 'none', dnat: 'none',
    threatIntelligence: 'off', idps: 'off', tlsInspection: 'off', provisioningState: 'succeeded',
    explicitProxy: { enabled: false, httpPort: 8080 }, collections: [], dnsBindings: [],
    dnsProxy: { enabled: false, servers: [], configuration: 'complete' },
    snat: { publicIpIds: [], configuration: 'complete' } }
}

export function resolveFirewallPolicy(topology: InventoryTopology, applianceId: string): FirewallPolicy | undefined {
  const attachment = topology.inventory?.firewallPolicyAttachments?.find((entry) => entry.applianceId === applianceId)
  return attachment && topology.inventory?.firewallPolicies?.find((entry) => entry.id === attachment.policyId)
}

export function firewallPolicyDiagnostics(topology: InventoryTopology, applianceId: string): string[] {
  if (!resolveFirewallPolicy(topology, applianceId)) return []
  const diagnostics: string[] = []
  if (topology.inventory?.routerSnatPolicies?.some((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)) {
    diagnostics.push('Attached Firewall Policy is canonical; a legacy router SNAT declaration for this appliance is suppressed. Migrate or remove the competing declaration.')
  }
  if (topology.inventory?.routerDnatPolicies?.some((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)) {
    diagnostics.push('Attached Firewall Policy is canonical; a legacy router DNAT declaration for this appliance is suppressed. Migrate or remove the competing declaration.')
  }
  if (topology.application?.services.some((entry) => entry.firewallProxy?.applianceId === applianceId)) {
    diagnostics.push('Attached Firewall Policy is canonical; its resolved proxy configuration replaces the legacy service proxy declaration.')
  }
  return diagnostics
}

export function resolvedFirewallProxyConfiguration(policy: FirewallPolicy, applianceId: string): FirewallProxyConfiguration {
  const { id, name: _name, dnsProxy: _dnsProxy, snat: _snat, collections, ...controls } = policy
  return { ...controls, applianceId, policyId: id,
    collections: collections.filter((entry): entry is FirewallProxyConfiguration['collections'][number] => entry.type !== 'dnat') }
}

const ordered = (collections: FirewallPolicyCollection[]) => [...collections].sort((a, b) =>
  ['dnat', 'network', 'application'].indexOf(a.type) - ['dnat', 'network', 'application'].indexOf(b.type)
  || a.groupPriority - b.groupPriority || a.priority - b.priority)

export function matchFirewallNetworkRule(policy: FirewallPolicy, tuple: FiveTuple): FirewallPolicyMatch | undefined {
  for (const collection of ordered(policy.collections)) {
    if (collection.type !== 'network') continue
    const rule = collection.rules.find((rule) => (rule.protocol === 'any' || rule.protocol === tuple.protocol)
      && rule.sourcePrefixes.some((prefix) => contains(prefix, ipv4(tuple.sourceAddress)!))
      && rule.destinationPrefixes.some((prefix) => contains(prefix, ipv4(tuple.destinationAddress)!))
      && rule.destinationPorts.some((port) => port === '*' || port === tuple.destinationPort))
    if (rule) return { policyId: policy.id, groupId: collection.groupId, collectionId: collection.id,
      ruleId: rule.id, ruleType: 'network', action: collection.action }
  }
}

export function firewallPolicyDnatMatch(policy: FirewallPolicy, ruleId: string): FirewallPolicyMatch | undefined {
  for (const collection of policy.collections) {
    if (collection.type === 'dnat' && collection.rules.some((rule) => rule.id === ruleId)) return {
      policyId: policy.id, groupId: collection.groupId, collectionId: collection.id, ruleId, ruleType: 'dnat', action: 'dnat',
    }
  }
}

/** Project reusable policy into the existing bounded packet and proxy providers without mutating saved JSON. */
export function resolveFirewallPolicyTopology<T extends InventoryTopology>(topology: T): T {
  if (!topology.inventory?.firewallPolicyAttachments?.length || topology.version !== 2) return topology
  const next = structuredClone(topology)
  if (next.version !== 2) return next
  const inventory = next.inventory!
  for (const attachment of inventory.firewallPolicyAttachments!) {
    const policy = resolveFirewallPolicy(next, attachment.applianceId)
    if (!policy) continue
    const vnet = next.vnets.find((entry) => entry.appliances.some((device) => device.id === attachment.applianceId))
    if (!vnet) continue
    const owner = { kind: 'appliance' as const, id: attachment.applianceId }
    inventory.routerSnatPolicies = (inventory.routerSnatPolicies ?? []).filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== owner.id)
    if (policy.snat.configuration === 'complete') {
      const { configuration: _configuration, ...snat } = policy.snat
      inventory.routerSnatPolicies.push({ kind: 'firewall-network-rules', owner, ...snat })
    }
    inventory.routerDnatPolicies = (inventory.routerDnatPolicies ?? []).filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== owner.id)
    const rules = ordered(policy.collections).flatMap((collection) => collection.type === 'dnat'
      ? [...collection.rules].sort((a, b) => a.priority - b.priority) : []).map((rule, index) => ({ ...rule, priority: index + 100 }))
    if (policy.dnat !== 'none' || rules.length) inventory.routerDnatPolicies.push({ kind: 'firewall-dnat', owner,
      publicIpIds: [...new Set([...policy.snat.publicIpIds, ...rules.map((rule) => rule.publicIpId)])], rules,
      ...(policy.dnat === 'unknown' || policy.configuration === 'unknown' || policy.parentPolicy === 'unknown'
        || policy.provisioningState === 'unknown' || policy.threatIntelligence === 'unknown' || policy.idps === 'unknown' || policy.tlsInspection === 'unknown'
        ? { rulesStatus: 'unknown' as const } : {}) })
    next.application ??= { version: 1, services: [], dnsProfiles: [] }
    const existing = next.application.services.find((entry) => entry.firewallProxy?.applianceId === owner.id
      || entry.kind === 'azure-firewall' && entry.references.some((ref) => ref.kind === 'appliance' && ref.id === owner.id))
    const baseId = `fw-service-${owner.id}`.slice(0, 110)
    let serviceId = baseId, suffix = 1
    while (!existing && next.application.services.some((entry) => entry.id === serviceId)) serviceId = `${baseId}-${suffix++}`
    const service: ApplicationService = existing ?? { id: serviceId, name: vnet.appliances.find((entry) => entry.id === owner.id)!.name,
      kind: 'azure-firewall', owner: { kind: 'vnet', id: vnet.id }, references: [], unsupportedFeatures: [] }
    service.firewallProxy = resolvedFirewallProxyConfiguration(policy, owner.id)
    if (!existing) next.application.services.push(service)
  }
  return next
}

export function attachFirewallPolicy<T extends InventoryTopology>(topology: T, applianceId: string, policyId: string): T {
  if (topology.version !== 2 || !topology.vnets.some((vnet) => vnet.appliances.some((device) => device.id === applianceId && device.kind === 'azure-firewall'))) {
    throw new Error('Firewall Policy requires an original native-v2 Azure Firewall.')
  }
  if (!topology.inventory?.firewallPolicies?.some((entry) => entry.id === policyId)) throw new Error('Firewall Policy does not exist.')
  const policy = topology.inventory.firewallPolicies.find((entry) => entry.id === policyId)!
  if (topology.inventory.firewallPolicyAttachments?.some((entry) => entry.policyId === policyId && entry.applianceId !== applianceId)
    && (policy.snat.publicIpIds.length || policy.collections.some((entry) => entry.type === 'dnat' && entry.rules.length) || policy.dnsBindings.length)) {
    throw new Error('Firewall Policy with appliance-specific public IPs, DNAT targets or DNS workload bindings cannot be reused without separate compatible bindings.')
  }
  if (topology.inventory.routerSnatPolicies?.some((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
    || topology.inventory.routerDnatPolicies?.some((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
    || topology.application?.services.some((entry) => entry.firewallProxy?.applianceId === applianceId)) {
    throw new Error('Migrate legacy Firewall declarations before attaching a policy to avoid discarding rules or unknown controls.')
  }
  const next = structuredClone(topology), inventory = next.inventory!
  inventory.firewallPolicyAttachments = [...(inventory.firewallPolicyAttachments ?? []).filter((entry) => entry.applianceId !== applianceId), { applianceId, policyId }]
  return next
}

export function detachFirewallPolicy<T extends InventoryTopology>(topology: T, applianceId: string): T {
  if (firewallPolicyDiagnostics(topology, applianceId).length) {
    throw new Error('Resolve competing legacy Firewall declarations before detaching the canonical policy. No saved rules were removed.')
  }
  const next = structuredClone(topology)
  if (!next.inventory || !resolveFirewallPolicy(next, applianceId)) return next
  next.inventory.firewallPolicyAttachments = next.inventory.firewallPolicyAttachments!.filter((entry) => entry.applianceId !== applianceId)
  if (next.inventory.routerSnatPolicies) next.inventory.routerSnatPolicies = next.inventory.routerSnatPolicies.filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== applianceId)
  if (next.inventory.routerDnatPolicies) next.inventory.routerDnatPolicies = next.inventory.routerDnatPolicies.filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== applianceId)
  for (const service of next.application?.services ?? []) if (service.firewallProxy?.applianceId === applianceId) delete service.firewallProxy
  return next
}

export function migrateFirewallPolicy<T extends InventoryTopology>(topology: T, applianceId: string): T {
  if (resolveFirewallPolicy(topology, applianceId)) return structuredClone(topology)
  const proxies = topology.application?.services.filter((entry) => entry.firewallProxy?.applianceId === applianceId) ?? []
  if (proxies.length > 1) throw new Error('Ambiguous legacy Firewall proxy declarations cannot be migrated.')
  const proxy = proxies[0]?.firewallProxy
  const snat = topology.inventory?.routerSnatPolicies?.find((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
  const dnat = topology.inventory?.routerDnatPolicies?.find((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
  if ((topology.inventory?.routerSnatPolicies?.filter((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId).length ?? 0) > 1
    || (topology.inventory?.routerDnatPolicies?.filter((entry) => entry.owner.kind === 'appliance' && entry.owner.id === applianceId).length ?? 0) > 1
    || snat && snat.kind !== 'firewall-network-rules' || dnat && dnat.kind !== 'firewall-dnat') {
    throw new Error('Ambiguous or incompatible legacy Firewall NAT declarations cannot be migrated losslessly.')
  }
  const baseId = proxy?.policyId ?? `fw-policy-${applianceId}`.slice(0, 110)
  let id = baseId, suffix = 1
  while (topology.inventory?.firewallPolicies?.some((entry) => entry.id === id)) id = `${baseId.slice(0, 110)}-${suffix++}`
  const policy = createFirewallPolicy(id, proxies[0]?.name ?? 'Azure Firewall Policy')
  policy.dnsProxy = { enabled: 'unknown', servers: [], configuration: 'unknown' }
  if (!proxy) {
    policy.configuration = 'unknown'
    policy.parentPolicy = 'unknown'
    policy.threatIntelligence = 'unknown'; policy.idps = 'unknown'; policy.tlsInspection = 'unknown'
    policy.provisioningState = 'unknown'
  }
  if (proxy) {
    const { applianceId: _applianceId, policyId: _policyId, ...controls } = structuredClone(proxy)
    Object.assign(policy, controls)
    policy.dnsProxy = { enabled: 'unknown', servers: [], configuration: 'unknown' }
  }
  if (snat?.kind === 'firewall-network-rules') {
    const { owner: _owner, kind: _kind, ...controls } = structuredClone(snat)
    policy.snat = { ...controls, configuration: 'complete' }
  } else policy.snat.configuration = 'unknown'
  if (dnat?.kind === 'firewall-dnat') {
    policy.dnat = dnat.rulesStatus === 'unknown' ? 'unknown' : 'declared'
    policy.snat.publicIpIds = [...new Set([...policy.snat.publicIpIds, ...dnat.publicIpIds])]
    if (dnat.rules.length) {
      let priority = 100
      while (policy.collections.some((entry) => entry.groupPriority === priority)) priority++
      policy.collections.push({ id: `${id}-dnat`.slice(0, 120), groupId: `${id}-nat-group`.slice(0, 120), groupPriority: priority,
        priority: 100, type: 'dnat', action: 'dnat', rules: structuredClone(dnat.rules) })
    }
  }
  const next = structuredClone(topology)
  next.inventory ??= { workloads: [], nics: [], publicIps: [] }
  next.inventory.firewallPolicies = [...(next.inventory.firewallPolicies ?? []), policy]
  if (next.inventory.routerSnatPolicies) next.inventory.routerSnatPolicies = next.inventory.routerSnatPolicies.filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== applianceId)
  if (next.inventory.routerDnatPolicies) next.inventory.routerDnatPolicies = next.inventory.routerDnatPolicies.filter((entry) => entry.owner.kind !== 'appliance' || entry.owner.id !== applianceId)
  for (const service of next.application?.services ?? []) if (service.firewallProxy?.applianceId === applianceId) {
    if (service.owner && !service.references.some((ref) => ref.kind === 'appliance' && ref.id === applianceId)) {
      service.references.push({ kind: 'appliance', owner: service.owner, id: applianceId })
    }
    delete service.firewallProxy
  }
  return attachFirewallPolicy(next, applianceId, id)
}

export function validateFirewallPolicyInventory(topology: InventoryTopology): void {
  const fail = (message: string): never => { throw new Error(`Firewall Policy: ${message}`) }
  const policies = list(topology.inventory?.firewallPolicies ?? [], 64)
  const ids = new Set<string>()
  for (const value of policies) {
    const entry = object(value, ['id', 'name', 'sku', 'configuration', 'parentPolicy', 'dnat', 'threatIntelligence', 'idps', 'tlsInspection',
      'provisioningState', 'explicitProxy', 'collections', 'dnsBindings', 'dnsProxy', 'snat'])
    const id = text(entry.id, 120); text(entry.name)
    if (ids.has(id)) fail('duplicate policy ID')
    ids.add(id)
    const policy = entry as unknown as FirewallPolicy
    const dns = object(entry.dnsProxy, ['enabled', 'servers', 'configuration'])
    if (![true, false, 'unknown'].includes(dns.enabled as boolean) || !['complete', 'unknown'].includes(String(dns.configuration))) fail('invalid DNS proxy state')
    const servers = list(dns.servers, 16)
    if (new Set(servers).size !== servers.length || servers.some((server) => typeof server !== 'string' || ipv4(server) === undefined)) fail('DNS servers must be unique IPv4 addresses')
    const snat = object(entry.snat, ['publicIpIds', 'privateRanges', 'zoneRedundant', 'configuration'])
    if (!['complete', 'unknown'].includes(String(snat.configuration))) fail('invalid SNAT completeness')
    const publicIps = list(snat.publicIpIds, 16)
    if (new Set(publicIps).size !== publicIps.length || publicIps.some((id) => !topology.inventory?.publicIps.some((ip) => ip.id === id && ip.sku === 'Standard' && ip.allocation === 'Static'))) fail('SNAT requires original Standard static public IPs')
    if (snat.zoneRedundant !== undefined && typeof snat.zoneRedundant !== 'boolean') fail('invalid SNAT zone redundancy')
    if (snat.privateRanges !== undefined) {
      const ranges = list(snat.privateRanges, 64)
      if (!ranges.length || ranges.some((range) => typeof range !== 'string' || range !== 'IANAPrivateRanges' && !cidr(range) && ipv4(range) === undefined)) fail('invalid SNAT private ranges')
    }
    const collections = list(entry.collections, 64) as FirewallPolicyCollection[]
    const groups = new Map<string, number>(), groupPriorities = new Map<number, string>(), priorities = new Set<string>(), collectionIds = new Set<string>(), dnatIds = new Set<string>()
    for (const value of collections) {
      const collection = object(value, ['id', 'groupId', 'groupPriority', 'priority', 'type', 'action', 'rules']) as unknown as FirewallPolicyCollection
      text(collection.id, 120); text(collection.groupId, 120)
      if (collectionIds.has(collection.id)) fail('duplicate collection ID')
      collectionIds.add(collection.id)
      for (const priority of [collection.groupPriority, collection.priority]) if (!Number.isInteger(priority) || priority < 100 || priority > 65000) fail('priority must be 100-65000')
      if (groups.has(collection.groupId) && groups.get(collection.groupId) !== collection.groupPriority
        || groupPriorities.has(collection.groupPriority) && groupPriorities.get(collection.groupPriority) !== collection.groupId) fail('inconsistent group priority')
      groups.set(collection.groupId, collection.groupPriority); groupPriorities.set(collection.groupPriority, collection.groupId)
      const key = JSON.stringify([collection.groupId, collection.priority])
      if (priorities.has(key)) fail('duplicate collection priority')
      priorities.add(key)
      if (collection.type !== 'dnat') continue
      if (collection.action !== 'dnat' || policy.dnat === 'none' && Array.isArray(collection.rules) && collection.rules.length > 0) fail('DNAT rules require declared or unknown DNAT controls')
      const rulePriorities = new Set<number>()
      for (const value of list(collection.rules, 64)) {
        const rule = object(value, ['id', 'name', 'priority', 'protocol', 'sourcePrefixes', 'publicIpId', 'frontendPort', 'target', 'translatedPort'])
        const id = text(rule.id, 120); text(rule.name)
        if (dnatIds.has(id)) fail('DNAT rule IDs must be unique across policy')
        dnatIds.add(id)
        if (!Number.isInteger(rule.priority) || Number(rule.priority) < 100 || Number(rule.priority) > 65000) fail('invalid DNAT rule priority')
        if (rulePriorities.has(Number(rule.priority))) fail('duplicate DNAT rule priority within collection')
        rulePriorities.add(Number(rule.priority))
        if (!['tcp', 'udp'].includes(String(rule.protocol))) fail('invalid DNAT protocol')
        for (const port of [rule.frontendPort, rule.translatedPort]) if (!Number.isInteger(port) || Number(port) < 1 || Number(port) > 65535) fail('invalid DNAT port')
        const prefixes = list(rule.sourcePrefixes, 64)
        if (!prefixes.length || prefixes.some((prefix) => typeof prefix !== 'string' || !cidr(prefix))) fail('invalid DNAT source prefixes')
        if (!topology.inventory?.publicIps.some((ip) => ip.id === rule.publicIpId && ip.sku === 'Standard' && ip.allocation === 'Static')) fail('missing DNAT public IP')
        const targetValue = object(rule.target, ['kind', 'serviceId', 'frontendId', 'workloadId', 'nicId', 'ipConfigurationId'])
        const target = object(targetValue, 'kind' in targetValue ? ['kind', 'serviceId', 'frontendId'] : ['workloadId', 'nicId', 'ipConfigurationId'])
        if ('kind' in target) {
          if (target.kind !== 'application-frontend' || !topology.application?.services.some((service) => service.id === target.serviceId
            && service.httpProxy?.frontends.some((frontend) => frontend.id === target.frontendId && frontend.kind === 'private'))) fail('missing DNAT application frontend')
        } else if (!topology.inventory?.workloads.some((workload) => workload.id === target.workloadId && workload.nicIds.includes(String(target.nicId)))
          || !topology.inventory?.nics.some((nic) => nic.id === target.nicId && nic.ipConfigurations.some((ip) => ip.id === target.ipConfigurationId))) fail('missing DNAT workload target')
      }
    }
    validateFirewallPolicyControls(topology, { ...policy, collections: collections.filter((entry) => entry.type !== 'dnat') })
  }
  const attached = new Set<string>()
  const uses = new Map<string, number>()
  for (const value of list(topology.inventory?.firewallPolicyAttachments ?? [], 128)) {
    const entry = object(value, ['applianceId', 'policyId'])
    const applianceId = text(entry.applianceId, 120), policyId = text(entry.policyId, 120)
    if (attached.has(applianceId) || !ids.has(policyId) || topology.version !== 2
      || !topology.vnets.some((vnet) => vnet.appliances.some((device) => device.id === applianceId && device.kind === 'azure-firewall'))) fail('missing or duplicate original Firewall attachment')
    attached.add(applianceId)
    uses.set(policyId, (uses.get(policyId) ?? 0) + 1)
  }
  for (const policy of topology.inventory?.firewallPolicies ?? []) if ((uses.get(policy.id) ?? 0) > 1
    && (policy.snat.publicIpIds.length || policy.dnsBindings.length || policy.collections.some((entry) => entry.type === 'dnat' && entry.rules.length))) {
    fail('shared policies cannot reuse appliance-specific public IPs, DNAT targets or DNS workload bindings')
  }
  if (policies.length && topology.version !== 2) fail('policies require native v2')
  if (topology.version === 2) for (const applianceId of attached) {
    const vnet = topology.vnets.find((entry) => entry.appliances.some((device) => device.id === applianceId))!
    const device = vnet.appliances.find((entry) => entry.id === applianceId)!
    const subnet = vnet.subnets.find((entry) => entry.id === device.subnetId && entry.name === 'AzureFirewallSubnet')
    if (!subnet || !contains(subnet.prefix, ipv4(device.privateIp)!) || !vnet.prefixes.some((prefix) => contains(prefix, ipv4(device.privateIp)!))) {
      return fail('original Firewall appliance and owned AzureFirewallSubnet allocation required')
    }
    if (vnet.appliances.some((entry) => entry.id !== applianceId && entry.subnetId === subnet.id)
      || topology.inventory?.nics.some((nic) => nic.owner.kind === 'vnet' && nic.owner.id === vnet.id && nic.ipConfigurations.some((ip) => ip.subnetId === subnet.id))
      || subnet.privateEndpoints?.length
      || topology.inventory?.loadBalancers?.some((lb) => lb.owner.kind === 'vnet' && lb.owner.id === vnet.id
        && lb.frontends.some((frontend) => frontend.kind === 'private' && frontend.subnetId === subnet.id))
      || topology.inventory?.privateLinkServices?.some((service) => service.owner.kind === 'vnet' && service.owner.id === vnet.id
        && service.natIpConfigurations.some((ip) => ip.subnetId === subnet.id))) fail('dedicated original AzureFirewallSubnet required')
  }
}

export type { RouterSnatPolicy, RouterDnatPolicy }
