import type { AzAppliance, AzNetTopology, AzVNet } from './model'
import type { WorkloadIpReference } from '../inventory'
import { cidr, contains, ipv4 } from '../ipv4'

export interface NvaInterfaceEvidence extends WorkloadIpReference {
  id: string
  role?: 'lan' | 'wan' | 'other'
  subnetId: string
  address: string
}

export function nvaInterfaces(topology: AzNetTopology, vnet: AzVNet, app: AzAppliance): NvaInterfaceEvidence[] {
  return (app.interfaceRouting?.interfaces ?? []).flatMap(ref => {
    const workload = topology.inventory?.workloads.find(entry => entry.id === ref.workloadId && entry.backingDeviceId === app.id)
    const nic = topology.inventory?.nics.find(entry => entry.id === ref.nicId
      && entry.owner.kind === 'vnet' && entry.owner.id === vnet.id && workload?.nicIds.includes(entry.id))
    const config = nic?.ipConfigurations.find(entry => entry.id === ref.ipConfigurationId)
    return config?.privateIp && vnet.subnets.some(subnet => subnet.id === config.subnetId && contains(subnet.prefix, ipv4(config.privateIp!) ?? -1))
      ? [{ ...ref, subnetId: config.subnetId, address: config.privateIp }] : []
  })
}

export function validateNvaInterfaces(topology: AzNetTopology) {
  for (const vnet of topology.vnets) for (const app of vnet.appliances) {
    const routing = app.interfaceRouting
    if (!routing) continue
    const fail = (reason: string): never => { throw new Error(`${app.id}: ${reason}`) }
    if (app.kind !== 'nva-vm') fail('Interface routing requires an NVA VM.')
    const interfaces = nvaInterfaces(topology, vnet, app)
    if (!interfaces.length || interfaces.length !== routing.interfaces.length
      || new Set(interfaces.map(ref => ref.id)).size !== interfaces.length
      || new Set(interfaces.map(ref => JSON.stringify([ref.nicId, ref.ipConfigurationId]))).size !== interfaces.length
      || new Set(interfaces.map(ref => ref.workloadId)).size !== 1) {
      fail('NVA interfaces require unique original NIC/IP references belonging to one backing VM with known owned addresses.')
    }
    if (interfaces.filter(ref => ref.address === app.privateIp && ref.subnetId === app.subnetId).length !== 1) {
      fail('NVA interfaces must include the original appliance address and subnet.')
    }
    for (const ref of interfaces) {
      const owners = topology.inventory!.nics.filter(nic => nic.owner.kind === 'vnet' && nic.owner.id === vnet.id)
        .flatMap(nic => nic.ipConfigurations.filter(config => config.privateIp === ref.address))
      if (owners.length !== 1 || vnet.appliances.some(other => other.id !== app.id && other.privateIp === ref.address)) {
        fail('NVA interface address ownership is ambiguous.')
      }
    }
    if (new Set(routing.routes.map(route => route.id)).size !== routing.routes.length) fail('Duplicate NVA guest route ID.')
    for (const route of routing.routes) {
      if (!cidr(route.prefix)) fail('NVA guest routes require IPv4 prefixes.')
      if (route.nextHopKind === 'azure' ? !interfaces.some(ref => ref.id === route.egressInterfaceId) : route.egressInterfaceId !== undefined) {
        fail('Azure guest routes require an original egress interface; drop routes cannot select an interface.')
      }
    }
  }
}
