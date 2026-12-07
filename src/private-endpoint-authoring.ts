import type { AzNetTopology } from './azure-net/model'
import { blobPrivateZone, emptyPrivateDnsWorkspace, validatePrivateDnsWorkspace } from './dns-workspace-admission'
import { contains, ipv4 } from './ipv4'

export interface PrivateEndpointTarget {
  vnetId: string
  subnetId?: string
  privateEndpointId?: string
}

export interface PrivateEndpointInput {
  vnetId: string
  subnetId: string
  privateEndpointId?: string
  name: string
  ipAddress: string
  service: { kind: 'generic'; serviceName: string }
    | { kind: 'blob'; accountName: string; state: 'completed' | 'unknown'; zoneId?: string; createZone?: boolean; linkVnetIds?: string[] }
}

export function savePrivateEndpoint(topology: AzNetTopology, input: PrivateEndpointInput): AzNetTopology {
  const next = structuredClone(topology)
  const vnet = next.vnets.find((entry) => entry.id === input.vnetId)
  const subnet = vnet?.subnets.find((entry) => entry.id === input.subnetId)
  if (!vnet || !subnet) throw new Error('Choose an existing VNet and subnet.')
  const existing = input.privateEndpointId
    ? subnet.privateEndpoints?.find((entry) => entry.id === input.privateEndpointId) : undefined
  if (input.privateEndpointId && !existing) throw new Error('The private endpoint no longer exists in this subnet.')
  const name = input.name.trim(), ipAddress = input.ipAddress.trim(), address = ipv4(ipAddress)
  if (!name) throw new Error('Enter a private endpoint name.')
  if (address === undefined || !contains(subnet.prefix, address)) throw new Error('The private endpoint IPv4 address must belong to the selected subnet.')
  if (vnet.subnets.some((entry) => entry.privateEndpoints?.some((endpoint) => endpoint.id !== existing?.id && endpoint.ipAddress === ipAddress))) {
    throw new Error('Another private endpoint in this VNet already uses this IPv4 address.')
  }
  const id = existing?.id ?? `pe-${crypto.randomUUID()}`
  const serviceName = input.service.kind === 'blob'
    ? `${input.service.accountName.trim()}.blob.core.windows.net` : input.service.serviceName.trim()
  const endpoint = { ...existing, id, name, ipAddress, serviceName }
  if (existing) Object.assign(existing, endpoint)
  else (subnet.privateEndpoints ??= []).push(endpoint)

  const previousDns = next.application?.privateDns
  if (input.service.kind === 'blob' || previousDns) {
    const workspace = structuredClone(previousDns ?? emptyPrivateDnsWorkspace())
    const binding = workspace.resources.find((entry) => entry.kind === 'blob' && entry.privateEndpointId === id)
    if (input.service.kind === 'blob') {
      let zoneId = input.service.zoneId
      if (input.service.createZone) {
        if (zoneId) throw new Error('Choose an existing private zone or create one, not both.')
        const zone = workspace.configuration.zones.find((entry) => entry.name === blobPrivateZone)
        zoneId = zone?.id ?? `zone-${crypto.randomUUID()}`
        if (!zone) workspace.configuration.zones.push({
          id: zoneId, name: blobPrivateZone, recordSetCoverage: 'complete', recordSets: [],
        })
      }
      const resource = { id: binding?.id ?? `dns-${crypto.randomUUID()}`, kind: 'blob' as const,
        privateEndpointId: id, accountName: input.service.accountName.trim(), state: input.service.state,
        ...(zoneId ? { zoneId } : {}) }
      if (binding) workspace.resources[workspace.resources.indexOf(binding)] = resource
      else workspace.resources.push(resource)
      const linkVnetIds = [...new Set(input.service.linkVnetIds)]
      if (linkVnetIds.length && !zoneId) throw new Error('Choose a private DNS zone group before adding VNet links.')
      for (const vnetId of linkVnetIds) {
        if (!next.vnets.some((entry) => entry.id === vnetId)) throw new Error('Choose an existing VNet for each private DNS link.')
        if (!workspace.configuration.links.some((link) => link.zoneId === zoneId && link.owner.kind === 'vnet' && link.owner.id === vnetId)) {
          workspace.configuration.links.push({ id: `link-${crypto.randomUUID()}`, zoneId: zoneId!,
            owner: { kind: 'vnet', id: vnetId }, state: 'completed', resolutionPolicy: 'Default' })
        }
      }
    } else {
      workspace.resources = workspace.resources.filter((entry) => entry.kind !== 'blob' || entry.privateEndpointId !== id)
    }
    const validated = validatePrivateDnsWorkspace(next, workspace)
    next.application ??= { version: 1, services: [], dnsProfiles: [] }
    next.application.privateDns = validated
  }
  return next
}
