import type { WorkloadIpReference, InventoryTopology } from './inventory'
import { contains, ipv4, publicIpv4 } from './ipv4'
import { fail, object, text } from './application-admission'
import type { ApplicationFrontendReference } from './packet-service-point'

export type FirewallProxyBackend = WorkloadIpReference
  | ApplicationFrontendReference
  | { kind: 'external'; address: string }
  | { kind: 'site'; siteId: string; address: string }

export function isFirewallWorkloadBackend(backend: FirewallProxyBackend): backend is WorkloadIpReference {
  return !('kind' in backend)
}

export function firewallExternalAddress(topology: InventoryTopology, address: string): boolean {
  if (topology.version !== 2 || !publicIpv4(address)) return false
  const prefixes = [...[...topology.vnets, ...topology.sites].flatMap(owner => owner.prefixes),
    ...topology.vnets.flatMap(vnet => vnet.appliances.flatMap(device => device.advertisedPrefixes ?? [])),
    ...(topology.inventory?.publicIpPrefixes?.flatMap(prefix => prefix.prefix ? [prefix.prefix] : []) ?? [])]
  return !prefixes.some(prefix => contains(prefix, ipv4(address)!))
    && !topology.inventory?.publicIps.some(ip => ip.address === address)
}

export function firewallSiteAddress(topology: InventoryTopology, siteId: string, address: string): boolean {
  const ip = ipv4(address)
  if (ip === undefined) return false
  const owners = topology.sites.filter(site => site.prefixes.some(prefix => contains(prefix, ip)))
  return owners.length === 1 && owners[0].id === siteId
}

export function validateFirewallProxyBackend(topology: InventoryTopology, value: unknown): void {
  const backend = object(value, ['kind', 'address', 'siteId', 'workloadId', 'nicId', 'ipConfigurationId', 'serviceId', 'frontendId'])
  if ('kind' in backend) {
    if (backend.kind === 'application-frontend') {
      object(backend, ['kind', 'serviceId', 'frontendId'])
      const serviceId = text(backend.serviceId), frontendId = text(backend.frontendId)
      const service = topology.application?.services.find(entry => entry.id === serviceId)
      if (topology.version !== 2 || service?.kind !== 'application-gateway' || service.owner?.kind !== 'vnet'
        || !topology.vnets.some(vnet => vnet.id === service.owner!.id)
        || !service.httpProxy?.frontends.some(frontend => frontend.id === frontendId && frontend.kind === 'private')) {
        fail('Firewall frontend binding requires an original private HTTP Application Gateway frontend')
      }
    } else if (backend.kind === 'external') {
      object(backend, ['kind', 'address'])
      if (!firewallExternalAddress(topology, text(backend.address, 15))) fail('Firewall external backend requires an unowned public IPv4 address')
    } else if (backend.kind === 'site') {
      object(backend, ['kind', 'siteId', 'address'])
      if (!firewallSiteAddress(topology, text(backend.siteId), text(backend.address, 15))) fail('Firewall site backend requires its original site and unambiguous IPv4 prefix ownership')
    } else fail('unsupported Firewall backend kind')
    return
  }
  object(backend, ['workloadId', 'nicId', 'ipConfigurationId'])
  const workloadId = text(backend.workloadId), nicId = text(backend.nicId), ipConfigurationId = text(backend.ipConfigurationId)
  if (!topology.inventory?.workloads.some(workload => workload.id === workloadId && workload.nicIds.includes(nicId))
    || !topology.inventory.nics.some(nic => nic.id === nicId && nic.ipConfigurations.some(ip => ip.id === ipConfigurationId))) {
    fail('original Firewall DNS backend binding required')
  }
}
