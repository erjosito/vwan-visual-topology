import type { AzNetTopology } from '../azure-net/model'
import type { Requirement } from '../platform/contract'
import { haLessonPacket, haLessonTopology } from './ha-scenario'

export const arsNvaHaLessonId = 'v2-ars-nva-ha'
export const arsNvaHaLessonPacket = haLessonPacket
export const arsNvaHaPrefixes = ['10.81.0.0/16', '10.82.0.0/16']

/** A fresh native ARS design, sharing C10's original conversation, not its LB steering. */
export function arsNvaHaLessonTopology(mode: 'active-active' | 'active-standby' = 'active-active'): AzNetTopology {
  const topology = haLessonTopology()
  topology.name = 'Azure Route Server: independent NVA HA directions'
  topology.udrTables = [{ ...structuredClone(arsNvaHaPin), routes: arsNvaHaPin.routes.map(route => ({ ...route, enabled: false })) }]
  topology.inventory!.publicIps = []
  topology.inventory!.loadBalancers = []
  for (const vnet of topology.vnets) for (const subnet of vnet.subnets) delete subnet.routeTableId
  const hub = topology.vnets[0]
  hub.subnets = [
    { id: 'primary-subnet', name: 'Primary transit', prefix: '10.80.1.0/24' },
    { id: 'standby-subnet', name: 'Standby transit', prefix: '10.80.2.0/24' },
    { id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.80.255.0/27' },
  ]
  hub.routeServer = { id: 'ars', name: 'Transit Route Server', subnetId: 'ars-subnet', enabled: true,
    branchToBranchTraffic: true, hubRoutingPreference: 'ASPath', peerApplianceIds: ['primary', 'standby'] }
  for (const [index, nva] of hub.appliances.entries()) {
    nva.name = index ? 'NVA 2' : 'NVA 1'
    nva.subnetId = index ? 'standby-subnet' : 'primary-subnet'
    nva.privateIp = `10.80.${index + 1}.4`
    nva.asn = 65080
    nva.bgpEnabled = true
    nva.advertisedPrefixes = [...arsNvaHaPrefixes]
    nva.advertisedRouteAttributes = mode === 'active-standby' && index === 1
      ? arsNvaHaPrefixes.map(prefix => ({ prefix, asPath: [65080, 65080] })) : []
    const nic = topology.inventory!.nics.find(nic => nic.id === `${nva.id}-nic`)!
    nic.ipConfigurations[0].subnetId = nva.subnetId
    nic.ipConfigurations[0].privateIp = nva.privateIp
  }
  for (const peering of topology.vnetPeerings) {
    peering.aToB.allowGatewayTransit = true
    peering.bToA.useRemoteGateways = true
  }
  return topology
}

export function arsNvaHaLessonRequirements(applianceId?: 'primary' | 'standby'): Requirement[] {
  return [
    { id: 'ars-independent-directions', kind: 'flow',
      source: { kind: 'subnet', vnetId: 'application', subnetId: 'work' },
      target: { kind: 'subnet', vnetId: 'remote', subnetId: 'remote-work' },
      sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'allow',
      ...(applianceId ? { applianceChain: { forward: [applianceId], reverse: [applianceId] } } : {}) },
    { id: 'ars-local-witness', kind: 'flow',
      source: { kind: 'subnet', vnetId: 'application', subnetId: 'work' },
      target: { kind: 'subnet', vnetId: 'application', subnetId: 'ops' },
      sourceAddress: '10.81.1.10', destinationAddress: '10.81.2.10', expectation: 'allow' },
  ]
}

export const arsNvaHaPin = {
  id: 'ars-direct-pin', name: 'ARS direct pin experiment', region: 'swedencentral', disableBgpRoutePropagation: false,
  routes: [{ id: 'remote-pin', name: 'Direct primary pin', prefix: '10.82.0.0/16',
    nextHopType: 'VirtualAppliance' as const, nextHopIp: '10.80.1.4', enabled: true }],
}

export function arsNvaHaPhase(mode: 'active-active' | 'active-standby', failed = false, pin?: 'enabled' | 'disabled') {
  const topology = arsNvaHaLessonTopology(mode)
  topology.vnets[0].appliances[0].simulatedVmFailure = failed
  if (pin) {
    topology.udrTables[0].routes[0].enabled = pin === 'enabled'
    topology.vnets[1].subnets[0].routeTableId = arsNvaHaPin.id
  }
  return topology
}

export function arsNvaHaExpected(topology: AzNetTopology): Record<string, unknown> {
  return {
    vnets: topology.vnets.map(vnet => ({
      id: vnet.id, prefixes: vnet.prefixes,
      subnets: vnet.subnets.map(subnet => ({ id: subnet.id, prefix: subnet.prefix,
        ...(subnet.routeTableId ? { routeTableId: subnet.routeTableId } : {}) })),
      appliances: vnet.appliances.map(nva => ({
        id: nva.id, kind: nva.kind, subnetId: nva.subnetId, privateIp: nva.privateIp,
        asn: nva.asn, bgpEnabled: true, enableIpForwarding: true, inspectsTraffic: true,
        simulatedVmFailure: nva.simulatedVmFailure === true, staticRoutes: [],
        advertisedPrefixes: nva.advertisedPrefixes, advertisedRouteAttributes: nva.advertisedRouteAttributes,
      })),
      ...(vnet.routeServer ? { routeServer: vnet.routeServer } : {}),
    })),
    vnetPeerings: topology.vnetPeerings, udrTables: topology.udrTables,
    sites: [], vpnConnections: [],
    inventory: { nics: topology.inventory!.nics, workloads: topology.inventory!.workloads, loadBalancers: [] },
  }
}
