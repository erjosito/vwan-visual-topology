import { cidr, contains, ipv4 } from '../validation'
import type { AzNetTopology, AzSubnet, AzVNet } from './model'

export function subnetAddressError(prefixes: string[], prefix: string): string | undefined {
  const subnet = cidr(prefix)
  if (!subnet) return 'Enter a valid IPv4 network CIDR.'
  if (!prefixes.some((prefix) => {
    const vnet = cidr(prefix)
    return vnet && subnet.length >= vnet.length && contains(prefix, subnet.network)
  })) return 'Subnet prefix is outside the VNet address spaces.'
}

export function vnetAddressError(vnet: { prefixes: string[]; subnets: { prefix: string }[] }): string | undefined {
  if (!vnet.prefixes.length || vnet.prefixes.some((prefix) => !cidr(prefix))) return 'Enter valid IPv4 network CIDRs.'
  if (vnet.subnets.some((subnet) => cidr(subnet.prefix) && subnetAddressError(vnet.prefixes, subnet.prefix))) {
    return 'A subnet prefix is outside the VNet address spaces.'
  }
}

export function usableSubnetAddress(prefix: string, address: string): boolean {
  const range = cidr(prefix)
  const ip = ipv4(address)
  return !!range && ip !== undefined && ip >= range.network + 4
    && ip < range.network + 2 ** (32 - range.length) - 1
}

export function nvaSubnetError(vnet: AzVNet, subnet: AzSubnet): string | undefined {
  if (/^(GatewaySubnet|RouteServerSubnet|AzureFirewallSubnet|AzureFirewallManagementSubnet|AzureBastionSubnet|VirtualNetworkApplianceSubnet)$/i.test(subnet.name)
    || subnet.delegations?.length) return 'Select a non-service, non-delegated subnet for the NVA.'
  return applianceSubnetError(vnet, subnet)
}

export function applianceSubnetError(vnet: AzVNet, subnet: AzSubnet): string | undefined {
  const error = subnetAddressError(vnet.prefixes, subnet.prefix)
  if (error) return error
  const range = cidr(subnet.prefix)!
  if (vnet.subnets.some((other) => other.id !== subnet.id && cidr(other.prefix)
    && (contains(other.prefix, range.network) || contains(subnet.prefix, cidr(other.prefix)!.network)))) {
    return 'The appliance subnet overlaps another subnet.'
  }
}

export function vnetAddresses(topology: AzNetTopology, vnet: AzVNet): string[] {
  return [
    ...vnet.appliances.map((app) => app.privateIp),
    ...vnet.subnets.flatMap((subnet) => (subnet.privateEndpoints ?? []).map((endpoint) => endpoint.ipAddress)),
    ...(topology.inventory?.nics ?? []).filter((nic) => nic.owner.kind === 'vnet' && nic.owner.id === vnet.id)
      .flatMap((nic) => nic.ipConfigurations.flatMap((config) => config.privateIp ? [config.privateIp] : [])),
    ...(topology.inventory?.loadBalancers ?? []).filter((lb) => lb.owner.kind === 'vnet' && lb.owner.id === vnet.id)
      .flatMap((lb) => lb.frontends.flatMap((frontend) => frontend.kind === 'private' && frontend.privateIp ? [frontend.privateIp] : [])),
  ]
}
