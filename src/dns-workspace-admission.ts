import { list, normalizeApplicationHost, object, text } from './application-admission'
import { inventoryOwners, namedEndpoints, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology, WorkloadIpReference } from './inventory'
import { ipv4 } from './ipv4'
import { privateDnsChoice as choice, privateDnsFail as fail, privateDnsName,
  validatePrivateDnsConfiguration, validatePrivateDnsOwner } from './dns-admission'
import type { PrivateDnsConfiguration, PrivateDnsRequest } from './dns-admission'

export type DnsResource = { id: string } & (
  | { kind: 'blob'; privateEndpointId: string; accountName: string; state: 'completed' | 'unknown'; zoneId?: string }
  | { kind: 'vm'; workloadId: string; hostLabel: string; powerState: 'running' | 'stopped' | 'unknown' }
  | { kind: 'onprem'; siteId: string; serverName: string; serverAddress: string; zoneName: string; hostLabel: string })
export interface PrivateDnsWorkspace {
  version: 1
  configuration: PrivateDnsConfiguration
  clients: (PrivateDnsRequest['resolver'] & { servers?: string[] })[]
  registrationLinkIds: string[]
  resources: DnsResource[]
  resolvers?: DeclaredDnsResolver[]
}
export type DeclaredDnsResponse =
  | { kind: 'answered'; addresses: string[]; ttl: number }
  | { kind: 'nxdomain' | 'nodata'; authoritative: true; ttl: number }
  | { kind: 'unknown' }
  | { kind: 'forward'; applianceId: string }
export interface DeclaredDnsResolver {
  id: string
  endpoint: WorkloadIpReference
  responses: { id: string; name: string; response: DeclaredDnsResponse }[]
}
export function dnsAddresses(value: unknown): string[] {
  const addresses = list(value, 20).map((value) => {
    if (typeof value !== 'string' || ipv4(value) === undefined) return fail('unique IPv4 DNS addresses required')
    return value
  })
  if (!addresses.length || new Set(addresses).size !== addresses.length) fail('nonempty unique DNS addresses required')
  return addresses
}
export function validateDeclaredDnsResponse(topology: InventoryTopology, value: unknown): DeclaredDnsResponse {
  const entry = object(value, ['kind', 'addresses', 'ttl', 'authoritative', 'applianceId'])
  if (entry.kind === 'unknown') { object(entry, ['kind']); return { kind: 'unknown' } }
  if (entry.kind === 'forward') {
    object(entry, ['kind', 'applianceId'])
    const applianceId = text(entry.applianceId, 120)
    if (topology.version !== 2 || !topology.vnets.some((vnet) => vnet.appliances.some((device) =>
      device.id === applianceId && device.kind === 'azure-firewall'))) fail('forwarding requires an original Firewall')
    return { kind: 'forward', applianceId }
  }
  const ttl = entry.ttl
  if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 1 || ttl > 2_147_483_647) return fail('DNS TTL 1-2147483647 required')
  if (entry.kind === 'answered') {
    object(entry, ['kind', 'addresses', 'ttl'])
    return { kind: 'answered', addresses: dnsAddresses(entry.addresses), ttl }
  }
  object(entry, ['kind', 'authoritative', 'ttl'])
  if (entry.authoritative !== true) return fail('negative DNS evidence must explicitly be authoritative')
  return { kind: choice(entry.kind, ['nxdomain', 'nodata'] as const), authoritative: true, ttl }
}
export const blobPrivateZone = 'privatelink.blob.core.windows.net'
export const emptyPrivateDnsWorkspace = (): PrivateDnsWorkspace => ({
  version: 1, configuration: { version: 1, coverage: 'complete', zones: [], links: [] },
  clients: [], registrationLinkIds: [], resources: [],
})
export function dnsPrivateEndpoints(topology: InventoryTopology) {
  return topology.version === 1 ? [] : topology.vnets.flatMap((vnet) => vnet.subnets.flatMap((subnet) =>
    (subnet.privateEndpoints ?? []).map((endpoint) => ({ ...endpoint, owner: { kind: 'vnet' as const, id: vnet.id }, networkName: vnet.name }))))
}
function hostLabel(value: unknown): string {
  const label = normalizeApplicationHost(value)
  if (label.includes('.')) return fail('one DNS host label required, not a fully qualified name')
  return label
}
export function vmContext(topology: InventoryTopology, resource: Extract<DnsResource, { kind: 'vm' }>) {
  const workload = topology.inventory?.workloads.find((entry) => entry.id === resource.workloadId)
  const nics = (workload?.nicIds ?? []).flatMap((id) => topology.inventory?.nics.filter((nic) => nic.id === id) ?? [])
  const owner = nics[0]?.owner
  const nic = nics.length === 1 ? nics[0] : undefined
  const primary = nic?.ipConfigurations.find((config) => config.primary === true)
    ?? (nic?.ipConfigurations.length === 1 && nic.ipConfigurations[0].primary !== false ? nic.ipConfigurations[0] : undefined)
  return { workload, owner, nics, primary }
}
export function registration(workspace: PrivateDnsWorkspace, owner?: InventoryOwner) {
  return owner && workspace.configuration.links.find((link) => workspace.registrationLinkIds.includes(link.id) && sameInventoryOwner(link.owner, owner))
}

export function validatePrivateDnsWorkspace(topology: InventoryTopology, value: unknown): PrivateDnsWorkspace {
  const entry = object(value, ['version', 'configuration', 'clients', 'registrationLinkIds', 'resources', 'resolvers'])
  if (entry.version !== 1) fail('unsupported workspace version')
  const configuration = validatePrivateDnsConfiguration(topology, entry.configuration)
  const clientKeys = new Set<string>()
  const clients = list(entry.clients, 256).map((value) => {
    const client = object(value, ['owner', 'dnsServers', 'servers']), owner = validatePrivateDnsOwner(topology, client.owner)
    const key = JSON.stringify([owner.kind, owner.id])
    if (clientKeys.has(key)) fail('duplicate client DNS configuration')
    clientKeys.add(key)
    const dnsServers = choice(client.dnsServers, ['azure-provided', 'custom', 'unknown'] as const)
    if (client.servers !== undefined && dnsServers !== 'custom') fail('server addresses require custom client DNS')
    return { owner, dnsServers, ...(client.servers === undefined ? {} : { servers: dnsAddresses(client.servers) }) }
  })
  const registeredOwners = new Set<string>()
  const registrationLinkIds = list(entry.registrationLinkIds, 256).map((value) => {
    const id = text(value), link = configuration.links.find((link) => link.id === id)
    if (!link) return fail('autoregistration references a missing VNet link')
    const key = JSON.stringify([link.owner.kind, link.owner.id])
    if (registeredOwners.has(key)) fail('a VNet can autoregister in only one private zone')
    registeredOwners.add(key)
    return id
  })
  const ids = new Set<string>(), bindings = new Set<string>()
  const resources = list(entry.resources, 128).map((value): DnsResource => {
    const resource = object(value, ['id', 'kind', 'privateEndpointId', 'accountName', 'state', 'zoneId',
      'workloadId', 'hostLabel', 'powerState', 'siteId', 'serverName', 'serverAddress', 'zoneName'])
    const id = text(resource.id)
    if (ids.has(id)) fail('duplicate DNS resource ID')
    ids.add(id)
    const binding = resource.kind === 'blob' ? `blob:${text(resource.privateEndpointId)}`
      : resource.kind === 'vm' ? `vm:${text(resource.workloadId)}` : `onprem:${id}`
    if (bindings.has(binding)) fail('duplicate DNS resource binding')
    bindings.add(binding)
    if (resource.kind === 'blob') {
      object(resource, ['id', 'kind', 'privateEndpointId', 'accountName', 'state', 'zoneId'])
      const privateEndpointId = text(resource.privateEndpointId), accountName = text(resource.accountName)
      if (!dnsPrivateEndpoints(topology).some((endpoint) => endpoint.id === privateEndpointId)) fail('missing original Blob private endpoint')
      if (!/^[a-z0-9]{3,24}$/.test(accountName)) fail('Azure public-cloud storage account names require 3-24 lowercase letters or digits')
      const zoneId = resource.zoneId === undefined ? undefined : text(resource.zoneId)
      if (zoneId !== undefined && !configuration.zones.some((zone) => zone.id === zoneId && zone.name === blobPrivateZone)) fail('Blob zone group requires the Azure public-cloud Blob private zone')
      return { id, kind: 'blob', privateEndpointId, accountName, state: choice(resource.state, ['completed', 'unknown'] as const), ...(zoneId === undefined ? {} : { zoneId }) }
    }
    if (resource.kind === 'vm') {
      object(resource, ['id', 'kind', 'workloadId', 'hostLabel', 'powerState'])
      const result: Extract<DnsResource, { kind: 'vm' }> = { id, kind: 'vm', workloadId: text(resource.workloadId),
        hostLabel: hostLabel(resource.hostLabel), powerState: choice(resource.powerState, ['running', 'stopped', 'unknown'] as const) }
      const context = vmContext(topology, result)
      if (!context.workload || context.workload.backingDeviceId || !context.owner
        || context.nics.some((nic) => !sameInventoryOwner(nic.owner, context.owner!))) fail('VM DNS identity requires an original workload with NICs in one VNet')
      return result
    }
    if (resource.kind !== 'onprem') return fail('unsupported DNS resource kind')
    object(resource, ['id', 'kind', 'siteId', 'serverName', 'serverAddress', 'zoneName', 'hostLabel'])
    const siteId = text(resource.siteId), serverAddress = text(resource.serverAddress)
    if (!topology.sites.some((site) => site.id === siteId)) fail('missing original on-premises site')
    if (ipv4(serverAddress) === undefined) fail('on-prem DNS server requires an IPv4 address')
    return { id, kind: 'onprem', siteId, serverName: text(resource.serverName), serverAddress,
      zoneName: privateDnsName(resource.zoneName), hostLabel: resource.hostLabel === '@' ? '@' : hostLabel(resource.hostLabel) }
  })
  const resolverIds = new Set<string>(), resolverEndpoints = new Set<string>()
  const resolvers = entry.resolvers === undefined ? undefined : list(entry.resolvers, 32).map((value): DeclaredDnsResolver => {
    const resolver = object(value, ['id', 'endpoint', 'responses']), id = text(resolver.id, 120)
    const ref = object(resolver.endpoint, ['workloadId', 'nicId', 'ipConfigurationId'])
    const endpoint = { workloadId: text(ref.workloadId, 120), nicId: text(ref.nicId, 120), ipConfigurationId: text(ref.ipConfigurationId, 120) }
    const key = JSON.stringify(endpoint)
    if (resolverIds.has(id) || resolverEndpoints.has(key)) fail('duplicate DNS resolver identity')
    resolverIds.add(id); resolverEndpoints.add(key)
    if (!namedEndpoints(topology).some((entry) => entry.workload.id === endpoint.workloadId && entry.nic.id === endpoint.nicId
      && entry.config.id === endpoint.ipConfigurationId && !entry.workload.backingDeviceId)) fail('missing original resolver workload')
    const ids = new Set<string>(), names = new Set<string>()
    const responses = list(resolver.responses, 64).map((value) => {
      const evidence = object(value, ['id', 'name', 'response']), id = text(evidence.id, 120), name = privateDnsName(evidence.name)
      if (ids.has(id) || names.has(name)) fail('duplicate resolver response ID or query name')
      ids.add(id); names.add(name)
      return { id, name, response: validateDeclaredDnsResponse(topology, evidence.response) }
    })
    return { id, endpoint, responses }
  })
  const result: PrivateDnsWorkspace = { version: 1, configuration, clients, registrationLinkIds, resources,
    ...(resolvers === undefined ? {} : { resolvers }) }
  materializePrivateDns(topology, result)
  return result
}

/** Rebuild managed records from current original resources; never save an IP snapshot as an autoregistration result. */
export function materializePrivateDns(topology: InventoryTopology, workspace: PrivateDnsWorkspace): PrivateDnsConfiguration {
  const configuration = structuredClone(workspace.configuration)
  const add = (zoneId: string, resource: DnsResource, name: string, address: string | undefined, complete: boolean) => {
    const zone = configuration.zones.find((zone) => zone.id === zoneId)!
    if (zone.recordSets.some((record) => record.name === name)) fail('manual and managed DNS records conflict')
    if (!complete || address === undefined) { zone.recordSetCoverage = 'partial'; return }
    zone.recordSets.push({ id: resource.id, name, type: 'A', ttl: 300, addresses: [address] })
  }
  for (const resource of workspace.resources) {
    if (resource.kind === 'blob' && resource.zoneId) {
      add(resource.zoneId, resource, resource.accountName, dnsPrivateEndpoints(topology).find((endpoint) => endpoint.id === resource.privateEndpointId)?.ipAddress, resource.state === 'completed')
    } else if (resource.kind === 'vm') {
      const context = vmContext(topology, resource), link = registration(workspace, context.owner)
      if (link && resource.powerState !== 'stopped') {
        add(link.zoneId, resource, resource.hostLabel, context.primary?.privateIp, resource.powerState === 'running' && link.state === 'completed')
      }
    }
  }
  return validatePrivateDnsConfiguration(topology, configuration)
}

export function pruneDeletedPrivateDns(next: InventoryTopology, previous: InventoryTopology): void {
  const workspace = next.application?.privateDns
  if (!workspace) return
  const removed = (before: string[], after: string[], id: string) => before.includes(id) && !after.includes(id)
  const ownerRemoved = (owner: InventoryOwner) => inventoryOwners(previous).some((entry) => sameInventoryOwner(entry, owner))
    && !inventoryOwners(next).some((entry) => sameInventoryOwner(entry, owner))
  workspace.clients = workspace.clients.filter((client) => !ownerRemoved(client.owner))
  workspace.configuration.links = workspace.configuration.links.filter((link) => !ownerRemoved(link.owner))
  workspace.registrationLinkIds = workspace.registrationLinkIds.filter((id) => workspace.configuration.links.some((link) => link.id === id))
  workspace.resources = workspace.resources.filter((resource) => resource.kind === 'blob'
    ? !removed(dnsPrivateEndpoints(previous).map((entry) => entry.id), dnsPrivateEndpoints(next).map((entry) => entry.id), resource.privateEndpointId)
    : resource.kind === 'vm'
      ? !removed(previous.inventory?.workloads.map((entry) => entry.id) ?? [], next.inventory?.workloads.map((entry) => entry.id) ?? [], resource.workloadId)
      : !removed(previous.sites.map((entry) => entry.id), next.sites.map((entry) => entry.id), resource.siteId))
  if (workspace.resolvers) {
    const exists = (topology: InventoryTopology, ref: WorkloadIpReference) => namedEndpoints(topology).some((entry) =>
      entry.workload.id === ref.workloadId && entry.nic.id === ref.nicId && entry.config.id === ref.ipConfigurationId)
    workspace.resolvers = workspace.resolvers.filter((resolver) => !exists(previous, resolver.endpoint) || exists(next, resolver.endpoint))
    for (const resolver of workspace.resolvers) resolver.responses = resolver.responses.filter(({ response }) => response.kind !== 'forward'
      || next.version === 2 && next.vnets.some((vnet) => vnet.appliances.some((device) => device.id === response.applianceId)))
  }
}
