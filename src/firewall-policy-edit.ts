import type { InventoryTopology } from './inventory'
import { resolveFirewallPolicy, validateFirewallPolicyInventory, type FirewallPolicy } from './firewall-policy'

export function createFirewallPolicy(id: string, name: string): FirewallPolicy {
  return { id, name, sku: 'Standard', configuration: 'complete', parentPolicy: 'none', dnat: 'none',
    threatIntelligence: 'off', idps: 'off', tlsInspection: 'off', provisioningState: 'succeeded',
    explicitProxy: { enabled: false, httpPort: 8080 }, collections: [], dnsBindings: [],
    dnsProxy: { enabled: false, servers: [], configuration: 'complete' },
    snat: { publicIpIds: [], configuration: 'complete' } }
}

export function cloneFirewallPolicy<T extends InventoryTopology>(topology: T, sourceId: string, id: string, name: string): T {
  const source = topology.inventory?.firewallPolicies?.find(policy => policy.id === sourceId)
  if (!source) throw new Error('Firewall Policy does not exist.')
  const next = structuredClone(topology)
  next.inventory!.firewallPolicies!.push({ ...structuredClone(source), id, name })
  validateFirewallPolicyInventory(next)
  return next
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
