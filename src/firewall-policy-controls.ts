import type { InventoryTopology } from './inventory'
import type { FirewallProxyConfiguration } from './application'
import { cidr, formatIpv4 } from './ipv4'
import { fail, object, text, list, normalizeApplicationHost } from './application-admission'

const oneOf = (value: unknown, values: readonly string[]) => {
  if (typeof value !== 'string' || !values.includes(value)) fail(`expected ${values.join(' or ')}`)
}
const integer = (value: unknown, min: number, max: number) => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) fail(`integer ${min}-${max} required`)
}
function prefixes(value: unknown) {
  const entries = list(value, 64)
  if (!entries.length || entries.some((entry) => {
    const range = typeof entry === 'string' && cidr(entry)
    return !range || `${formatIpv4(range.network)}/${range.length}` !== entry
  })) fail('nonempty canonical IPv4 prefix list required')
}

export function validateFirewallPolicyControls(topology: InventoryTopology, config: Record<string, unknown> | FirewallProxyConfiguration): void {
  oneOf(config.sku, ['Standard', 'Premium'])
  oneOf(config.configuration, ['complete', 'unknown'])
  oneOf(config.parentPolicy, ['none', 'unknown'])
  oneOf(config.dnat, ['none', 'declared', 'unknown'])
  for (const field of ['threatIntelligence', 'idps', 'tlsInspection'] as const) oneOf(config[field], ['off', 'unknown'])
  oneOf(config.provisioningState, ['succeeded', 'unknown'])
  const explicit = object(config.explicitProxy, ['enabled', 'httpPort'])
  if (typeof explicit.enabled !== 'boolean') fail('explicit proxy enabled boolean required')
  integer(explicit.httpPort, 1, 65535)
  const ids = new Set<string>(), groupPriorities = new Map<string, number>(), groups = new Map<number, string>(), priorities = new Set<string>()
  for (const value of list(config.collections, 64)) {
    const collection = object(value, ['id', 'groupId', 'groupPriority', 'priority', 'action', 'type', 'rules'])
    const id = text(collection.id), group = text(collection.groupId)
    if (ids.has(id)) fail('duplicate original Firewall collection ID')
    ids.add(id)
    integer(collection.groupPriority, 100, 65000); integer(collection.priority, 100, 65000)
    const priority = collection.groupPriority as number
    if (groupPriorities.has(group) && groupPriorities.get(group) !== priority
      || groups.has(priority) && groups.get(priority) !== group) fail('consistent unique original Firewall group priorities required')
    groupPriorities.set(group, priority); groups.set(priority, group)
    const key = JSON.stringify([group, collection.priority])
    if (priorities.has(key)) fail('unique collection priority within each original Firewall group required')
    priorities.add(key)
    oneOf(collection.action, ['allow', 'deny']); oneOf(collection.type, ['network', 'application'])
    const rules = new Set<string>()
    for (const value of list(collection.rules, 64)) {
      const rule = object(value, collection.type === 'network'
        ? ['id', 'sourcePrefixes', 'destinationPrefixes', 'destinationPorts', 'protocol']
        : ['id', 'sourcePrefixes', 'targetFqdns', 'protocol', 'port'])
      const id = text(rule.id)
      if (rules.has(id)) fail('duplicate original Firewall rule ID within collection')
      rules.add(id); prefixes(rule.sourcePrefixes)
      if (collection.type === 'network') {
        prefixes(rule.destinationPrefixes); oneOf(rule.protocol, ['tcp', 'udp', 'any'])
        const ports = list(rule.destinationPorts, 64)
        if (!ports.length) fail('nonempty Firewall destination port list required')
        for (const port of ports) if (port !== '*') integer(port, 1, 65535)
      } else {
        oneOf(rule.protocol, ['http', 'https']); integer(rule.port, 1, 65535)
        const hosts = list(rule.targetFqdns, 64)
        if (!hosts.length) fail('nonempty Firewall FQDN list required')
        for (const host of hosts) if (host !== '*') {
          if (normalizeApplicationHost(host) !== host) fail('canonical lowercase Firewall FQDN required')
        }
      }
    }
  }
  const hosts = new Set<string>(), bindings = new Set<string>()
  for (const value of list(config.dnsBindings, 64)) {
    const binding = object(value, ['id', 'host', 'backend'])
    const id = text(binding.id), host = normalizeApplicationHost(binding.host)
    if (host !== binding.host || hosts.has(host) || bindings.has(id)) fail('unique canonical original Firewall DNS binding required')
    hosts.add(host); bindings.add(id)
    const backend = object(binding.backend, ['workloadId', 'nicId', 'ipConfigurationId'])
    const workloadId = text(backend.workloadId), nicId = text(backend.nicId), ipConfigurationId = text(backend.ipConfigurationId)
    if (!topology.inventory?.workloads.some((workload) => workload.id === workloadId && workload.nicIds.includes(nicId))
      || !topology.inventory.nics.some((nic) => nic.id === nicId && nic.ipConfigurations.some((ip) => ip.id === ipConfigurationId))) {
      fail('original Firewall DNS backend binding required')
    }
  }
}
