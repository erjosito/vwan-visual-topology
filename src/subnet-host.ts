import type { InventoryOwner, InventoryTopology } from './inventory'
import { ownsInventoryAddress, sameInventoryOwner } from './inventory'
import { cidr, formatIpv4 } from './validation'
import { usableSubnetAddress } from './azure-net/addressing'
import { nvaSubnetError, vnetAddresses } from './azure-net/subnet-allocation'

export interface SubnetHostEndpoint {
  kind: 'subnet-host'
  owner: InventoryOwner
  subnetId: string
  address: string
}

export function subnetHostScope(topology: InventoryTopology, owner: InventoryOwner, subnetId: string) {
  if (topology.version !== 2 || owner.kind !== 'vnet') return
  const vnet = topology.vnets.find((vnet) => vnet.id === owner.id)
  const subnet = vnet?.subnets.find((subnet) => subnet.id === subnetId)
  if (vnet && subnet) return { vnet, subnet }
}

function scopeError(topology: InventoryTopology, owner: InventoryOwner, subnetId: string): string | undefined {
  const scope = subnetHostScope(topology, owner, subnetId)
  if (!scope) return 'The original VNet/subnet is missing or unsupported for a hypothetical host.'
  if (nvaSubnetError(scope.vnet, scope.subnet) || scope.vnet.routeServer?.subnetId === subnetId
    || topology.application?.services.some((service) => service.owner && sameInventoryOwner(service.owner, owner)
      && service.tcpProxy?.subnetId === subnetId)) {
    return 'Hypothetical hosts require an ordinary, non-overlapping, non-delegated workload subnet, not an infrastructure or service subnet.'
  }
}

function occupiedAddresses(topology: InventoryTopology, owner: InventoryOwner, subnetId: string): Set<string> {
  const scope = subnetHostScope(topology, owner, subnetId)
  return new Set([
    ...(scope && topology.version === 2 ? vnetAddresses(topology, scope.vnet) : []),
    ...(scope?.vnet.gateways.flatMap((gateway) => gateway.privateIpAddresses ?? []) ?? []),
    ...(topology.inventory?.privateLinkServices ?? []).filter((service) => sameInventoryOwner(service.owner, owner))
      .flatMap((service) => service.natIpConfigurations.map((config) => config.privateIp)),
  ])
}

export function subnetHostError(topology: InventoryTopology, endpoint: SubnetHostEndpoint): string | undefined {
  const error = scopeError(topology, endpoint.owner, endpoint.subnetId)
  if (error) return error
  const { subnet } = subnetHostScope(topology, endpoint.owner, endpoint.subnetId)!
  if (!usableSubnetAddress(subnet.prefix, endpoint.address)
    || !ownsInventoryAddress(topology, endpoint.owner, endpoint.subnetId, endpoint.address)) {
    return 'Choose an IPv4 address in the original subnet, excluding the first four and last Azure-reserved addresses.'
  }
  if (occupiedAddresses(topology, endpoint.owner, endpoint.subnetId).has(endpoint.address)) {
    return 'This address is already declared in the VNet. Select its real identity or choose another hypothetical address.'
  }
}

export function subnetHostCandidate(topology: InventoryTopology, owner: InventoryOwner, subnetId: string): { address?: string; reason?: string } {
  const reason = scopeError(topology, owner, subnetId)
  if (reason) return { reason }
  const { subnet } = subnetHostScope(topology, owner, subnetId)!
  const range = cidr(subnet.prefix)!
  const used = occupiedAddresses(topology, owner, subnetId)
  for (let offset = 4; offset < Math.min(2 ** (32 - range.length) - 1, used.size + 5); offset++) {
    const address = formatIpv4(range.network + offset)
    if (!used.has(address)) return { address }
  }
  return { reason: 'The subnet has no usable address outside its declared allocations.' }
}
