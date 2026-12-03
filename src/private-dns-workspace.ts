import { list, normalizeApplicationHost, object, text } from './application-admission'
import { inventoryOwners, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology } from './inventory'
import { ipv4 } from './ipv4'
import { evaluatePrivateDns, privateDnsChoice as choice, privateDnsFail as fail, privateDnsName,
  validatePrivateDnsConfiguration, validatePrivateDnsOwner } from './private-dns'
import type { PrivateDnsConfiguration, PrivateDnsRequest, PrivateDnsResult } from './private-dns'

export type DnsResource = { id: string } & (
  | { kind: 'blob'; privateEndpointId: string; accountName: string; state: 'completed' | 'unknown'; zoneId?: string }
  | { kind: 'vm'; workloadId: string; hostLabel: string; powerState: 'running' | 'stopped' | 'unknown' }
  | { kind: 'onprem'; siteId: string; serverName: string; serverAddress: string; zoneName: string; hostLabel: string })
export interface PrivateDnsWorkspace {
  version: 1
  configuration: PrivateDnsConfiguration
  clients: PrivateDnsRequest['resolver'][]
  registrationLinkIds: string[]
  resources: DnsResource[]
}
export interface DnsTarget {
  key: string
  label: string
  name: string | null
  lookupName: string | null
  resourceId?: string
  unavailable?: string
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
function vmContext(topology: InventoryTopology, resource: Extract<DnsResource, { kind: 'vm' }>) {
  const workload = topology.inventory?.workloads.find((entry) => entry.id === resource.workloadId)
  const nics = (workload?.nicIds ?? []).flatMap((id) => topology.inventory?.nics.filter((nic) => nic.id === id) ?? [])
  const owner = nics[0]?.owner
  const nic = nics.length === 1 ? nics[0] : undefined
  const primary = nic?.ipConfigurations.find((config) => config.primary === true)
    ?? (nic?.ipConfigurations.length === 1 && nic.ipConfigurations[0].primary !== false ? nic.ipConfigurations[0] : undefined)
  return { workload, owner, nics, primary }
}
function registration(workspace: PrivateDnsWorkspace, owner?: InventoryOwner) {
  return owner && workspace.configuration.links.find((link) => workspace.registrationLinkIds.includes(link.id) && sameInventoryOwner(link.owner, owner))
}

export function validatePrivateDnsWorkspace(topology: InventoryTopology, value: unknown): PrivateDnsWorkspace {
  const entry = object(value, ['version', 'configuration', 'clients', 'registrationLinkIds', 'resources'])
  if (entry.version !== 1) fail('unsupported workspace version')
  const configuration = validatePrivateDnsConfiguration(topology, entry.configuration)
  const clientKeys = new Set<string>()
  const clients = list(entry.clients, 256).map((value) => {
    const client = object(value, ['owner', 'dnsServers']), owner = validatePrivateDnsOwner(topology, client.owner)
    const key = JSON.stringify([owner.kind, owner.id])
    if (clientKeys.has(key)) fail('duplicate client DNS configuration')
    clientKeys.add(key)
    return { owner, dnsServers: choice(client.dnsServers, ['azure-provided', 'custom', 'unknown'] as const) }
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
  const result: PrivateDnsWorkspace = { version: 1, configuration, clients, registrationLinkIds, resources }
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

export function privateDnsTargets(topology: InventoryTopology, workspace: PrivateDnsWorkspace): DnsTarget[] {
  const targets: DnsTarget[] = workspace.configuration.zones.flatMap((zone) => zone.recordSets.map((record) => {
    const name = record.name === '@' ? zone.name : `${record.name}.${zone.name}`
    return { key: JSON.stringify(['record', zone.id, record.id]), label: name, name, lookupName: name }
  }))
  for (const resource of workspace.resources) {
    const common = { key: JSON.stringify(['resource', resource.id]), resourceId: resource.id }
    if (resource.kind === 'blob') {
      targets.push({ ...common, label: `${resource.accountName} (Blob)`, name: `${resource.accountName}.blob.core.windows.net`,
        lookupName: `${resource.accountName}.${blobPrivateZone}`,
        ...(resource.state === 'unknown' ? { unavailable: 'Blob private endpoint completion is unknown.' } : {}) })
    } else if (resource.kind === 'vm') {
      const context = vmContext(topology, resource), link = registration(workspace, context.owner)
      const zone = workspace.configuration.zones.find((zone) => zone.id === link?.zoneId)
      const name = zone ? `${resource.hostLabel}.${zone.name}` : null
      targets.push({ ...common, label: `${context.workload?.name ?? resource.workloadId} (VM)`, name, lookupName: name,
        ...(!link ? { unavailable: 'Enable autoregistration on a private-zone link for this VM VNet.' }
          : resource.powerState === 'unknown' ? { unavailable: 'VM running state is unknown.' }
            : resource.powerState === 'running' && !context.primary?.privateIp ? { unavailable: 'Autoregistration needs a known primary IPv4 on a single modeled VM NIC.' } : {}) })
    } else {
      const name = resource.hostLabel === '@' ? resource.zoneName : `${resource.hostLabel}.${resource.zoneName}`
      targets.push({ ...common, label: `${name} (${resource.serverName})`, name, lookupName: null,
        unavailable: 'On-premises DNS target is modeled. Forwarding and DNS-server transport are not assessed in this slice.' })
    }
  }
  return targets
}

export function resolvePrivateDnsTarget(topology: InventoryTopology, input: unknown, key: string, owner: InventoryOwner):
  { target: DnsTarget; result: PrivateDnsResult | null; reason: string | null } {
  const workspace = validatePrivateDnsWorkspace(topology, input)
  const selected = privateDnsTargets(topology, workspace).find((target) => target.key === key)
  if (!selected) return fail('select an existing modeled DNS target')
  validatePrivateDnsOwner(topology, owner)
  const publicName = selected.name
  const blob = workspace.resources.some((resource) => resource.id === selected.resourceId && resource.kind === 'blob')
  // A linked private authority for the public service name takes precedence over its public service alias.
  const override = blob && publicName && workspace.configuration.links.some((link) => sameInventoryOwner(link.owner, owner)
    && workspace.configuration.zones.some((zone) => zone.id === link.zoneId && (publicName === zone.name || publicName.endsWith(`.${zone.name}`))))
  const target = override ? { ...selected, lookupName: publicName, unavailable: undefined } : selected
  if (target.unavailable || !target.lookupName) return { target, result: null, reason: target.unavailable ?? 'DNS name is not configured.' }
  const dnsServers = workspace.clients.find((client) => sameInventoryOwner(client.owner, owner))?.dnsServers ?? 'unknown'
  return { target, reason: null, result: evaluatePrivateDns(topology, {
    version: 1, name: target.lookupName, type: 'A', cache: 'fresh', resolver: { owner, dnsServers },
    configuration: materializePrivateDns(topology, workspace),
  }) }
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
}
