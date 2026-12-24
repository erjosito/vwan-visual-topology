import { createEmptyAzNetTopology, type AzNetTopology } from '../../src/azure-net/model'
import type { WorkloadIpReference } from '../../src/inventory'

export function opnHaBackend(instance: 'Primary' | 'Secondary', side: 'Trusted' | 'Untrusted' = 'Trusted'): WorkloadIpReference {
  const workloadId = `OPNsense-${instance}`, nicId = `${workloadId}-${side}-NIC`
  return { workloadId, nicId, ipConfigurationId: `${nicId}-ipconfig1` }
}

// Original resource names and rule shapes: dmauser/opnazure@c24b25b2d2b955e6e3f097b76b199fba962795a9,
// bicep/main.bicep and modules/VM/opnsense.bicep. Allocated addresses, health and guest forwarding
// below are authored declarations, not captured Azure state or template-inferred packet behavior.
export function opnazureHaTopology(): AzNetTopology {
  const topology = createEmptyAzNetTopology(), instances = ['Primary', 'Secondary'] as const
  const owner = { kind: 'vnet' as const, id: 'OPN-VNET' }
  const internal = 'OPNsense-Internal-LB', external = 'OPNsense-External-LB'
  topology.name = 'Original OPNazure Active-Active dual-interface dual-LB resolver fixture'
  topology.vnets = [{
    id: owner.id, name: owner.id, region: 'westeurope', role: 'hub', prefixes: ['10.0.0.0/16'],
    subnets: [
      { id: 'Untrusted-Subnet', name: 'Untrusted-Subnet', prefix: '10.0.0.0/24' },
      { id: 'Trusted-Subnet', name: 'Trusted-Subnet', prefix: '10.0.1.0/24' },
      { id: 'Windows-VM-Subnet', name: 'Windows-VM-Subnet', prefix: '10.0.2.0/24', routeTableId: 'OPNsense-WinVM-RouteTable' },
    ],
    gateways: [],
    appliances: instances.map((instance, index) => ({
      id: `OPNsense-${instance}-nva`, name: `OPNsense-${instance}`, kind: 'nva-vm',
      subnetId: 'Untrusted-Subnet', privateIp: `10.0.0.${index + 4}`, enableIpForwarding: true, staticRoutes: [],
      interfaceRouting: {
        guestForwarding: 'enabled', guestTranslation: 'declared',
        interfaces: [
          { ...opnHaBackend(instance, 'Untrusted'), id: 'wan', role: 'wan' },
          { ...opnHaBackend(instance), id: 'lan', role: 'lan' },
        ],
        routes: [
          { id: 'windows', prefix: '10.0.2.0/24', enabled: true, nextHopKind: 'azure', egressInterfaceId: 'lan' },
          { id: 'default', prefix: '0.0.0.0/0', enabled: true, nextHopKind: 'azure', egressInterfaceId: 'wan' },
        ],
      },
    })),
  }]
  topology.udrTables = [{
    id: 'OPNsense-WinVM-RouteTable', name: 'OPNsense-WinVM-RouteTable', disableBgpRoutePropagation: false,
    routes: [{ id: 'default', name: 'Default via original internal LB', prefix: '0.0.0.0/0',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.10', enabled: true }],
  }]
  topology.inventory = {
    workloads: instances.map((instance) => ({
      id: opnHaBackend(instance).workloadId, name: `OPNsense-${instance}`,
      nicIds: [opnHaBackend(instance, 'Untrusted').nicId, opnHaBackend(instance).nicId],
      backingDeviceId: `OPNsense-${instance}-nva`,
    })),
    nics: instances.flatMap((instance, index) => (['Untrusted', 'Trusted'] as const).map((side) => {
      const target = opnHaBackend(instance, side)
      return { id: target.nicId, name: target.nicId, owner,
        ipConfigurations: [{ id: target.ipConfigurationId, name: 'ipconfig1', subnetId: `${side}-Subnet`,
          privateIp: `10.0.${side === 'Trusted' ? 1 : 0}.${index + 4}`, primary: true }] }
    })),
    publicIps: [{ id: 'OPNsense-PublicIP', name: 'OPNsense-PublicIP', sku: 'Standard', allocation: 'Static', address: '203.0.113.80' }],
    routerSnatPolicies: instances.map((instance) => ({
      owner: { kind: 'appliance', id: `OPNsense-${instance}-nva` }, kind: 'nva-snat', egressInterfaceId: 'wan',
      publicIpIds: [], sourcePrefixes: ['10.0.2.0/24'], destinationPrefixes: ['0.0.0.0/0'], protocol: 'any',
    })),
    networkSecurityGroups: [{ id: 'OPNsense-NSG', name: 'OPNsense-NSG', rules: [{
      id: 'probe', name: 'AllowAzureLoadBalancer', priority: 100, direction: 'inbound', action: 'allow', protocol: 'tcp',
      sources: ['AzureLoadBalancer'], destinations: ['*'], sourcePorts: ['*'], destinationPorts: ['443'],
    }] }],
    nsgAssociations: instances.flatMap((instance) => (['Untrusted', 'Trusted'] as const).map((side) => ({
      owner, target: { kind: 'nic', id: opnHaBackend(instance, side).nicId }, nsgId: 'OPNsense-NSG',
    }))),
    loadBalancers: [{
      id: internal, name: internal, sku: 'Standard', owner,
      frontends: [{ id: `${internal}-FW`, name: 'FW', kind: 'private', subnetId: 'Trusted-Subnet', privateIp: '10.0.1.10' }],
      pools: [{ id: `${internal}-OPNsense`, name: 'OPNsense', members: instances.map((instance) => opnHaBackend(instance)) }],
      probes: [{ id: `${internal}-HTTPS`, name: 'HTTPS', protocol: 'tcp', port: 443,
        health: instances.map((instance) => ({ target: opnHaBackend(instance), status: 'healthy' })) }],
      rules: [{ id: `${internal}-HA-Ports-Rule`, name: 'HA-Ports-Rule', frontendId: `${internal}-FW`,
        poolId: `${internal}-OPNsense`, probeId: `${internal}-HTTPS`, protocol: 'all', frontendPort: 0, backendPort: 0,
        haPorts: true, floatingIp: false, disableOutboundSnat: true, haPortsForwarding: 'preserve-tuple' }],
      inboundNatRules: [], outboundRules: [],
    }, {
      id: external, name: external, sku: 'Standard', owner,
      frontends: [{ id: `${external}-FW`, name: 'FW', kind: 'public', publicIpId: 'OPNsense-PublicIP' }],
      pools: [{ id: `${external}-OPNsense`, name: 'OPNsense', members: instances.map((instance) => opnHaBackend(instance, 'Untrusted')) }],
      probes: [{ id: `${external}-HTTPS`, name: 'HTTPS', protocol: 'tcp', port: 443,
        health: instances.map((instance) => ({ target: opnHaBackend(instance, 'Untrusted'), status: 'unknown' })) }],
      rules: [{ id: `${external}-Example-FloatingIP-TCP3389`, name: 'Example-FloatingIP-TCP3389',
        frontendId: `${external}-FW`, poolId: `${external}-OPNsense`, probeId: `${external}-HTTPS`,
        protocol: 'tcp', frontendPort: 3389, backendPort: 3389, floatingIp: true, disableOutboundSnat: true }],
      inboundNatRules: instances.map((instance, index) => ({
        id: `${external}-${instance}-WebGUI`, name: `${instance}-WebGUI`, frontendId: `${external}-FW`,
        poolId: `${external}-OPNsense`, target: opnHaBackend(instance, 'Untrusted'),
        protocol: 'tcp', frontendPort: 50443 + index, backendPort: 443,
      })),
      outboundRules: [{ id: `${external}-Outbound-OPNsense`, name: 'Outbound-OPNsense',
        frontendIds: [`${external}-FW`], poolId: `${external}-OPNsense`, protocol: 'any' }],
    }],
  }
  return topology
}
