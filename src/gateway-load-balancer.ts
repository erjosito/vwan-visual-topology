import { list, object, text } from './application-admission'
import { namedEndpoints, ownsInventoryAddress } from './inventory'
import type { InventoryOwner, InventoryTopology, WorkloadIpReference } from './inventory'
import { validatePrivateDnsOwner } from './dns-admission'

export interface GatewayChainRequest {
  version: 1
  consumer: { kind: 'load-balancer'; loadBalancerId: string; frontendId: string }
    | ({ kind: 'nic' } & WorkloadIpReference)
  gateway: {
    id: string
    frontend: { id: string; owner: InventoryOwner; subnetId: string; address: string }
    ruleId: string
    poolId: string
    backend: WorkloadIpReference
    tunnels: { id: string; type: 'external' | 'internal'; protocol: 'vxlan'; vni: number; port: number }[]
    transparentForwarding: 'declared' | 'unknown'
  }
}

export interface GatewayChainResult {
  version: 1
  status: 'not-assessed'
  consumer: GatewayChainRequest['consumer']
  publicIpId: string
  gateway: GatewayChainRequest['gateway']
  applianceId: string
  directions: { direction: 'forward' | 'reply'; backend: WorkloadIpReference; tunnelOrder: string[]; conditional: true }[]
  limitations: string[]
}

export function validateGatewayChainRequest(topology: InventoryTopology, input: unknown): GatewayChainRequest {
  const fail = (reason: string): never => { throw new Error(`Gateway Load Balancer: ${reason}`) }
  const request = object(input, ['version', 'consumer', 'gateway'])
  if (request.version !== 1 || topology.version !== 2) return fail('native v2 and version 1 chain required')
  const consumerValue = object(request.consumer, ['kind', 'loadBalancerId', 'frontendId', 'workloadId', 'nicId', 'ipConfigurationId'])
  let consumer: GatewayChainRequest['consumer'], publicIpId: string | undefined
  if (consumerValue.kind === 'load-balancer') {
    object(consumerValue, ['kind', 'loadBalancerId', 'frontendId'])
    const loadBalancerId = text(consumerValue.loadBalancerId), frontendId = text(consumerValue.frontendId)
    const lb = topology.inventory?.loadBalancers?.find((entry) => entry.id === loadBalancerId && entry.sku === 'Standard')
    const frontend = lb?.frontends.find((entry) => entry.id === frontendId && entry.kind === 'public')
    if (!frontend || frontend.kind !== 'public') return fail('consumer requires an original Standard public LB frontend')
    publicIpId = frontend.publicIpId
    consumer = { kind: 'load-balancer', loadBalancerId, frontendId }
  } else if (consumerValue.kind === 'nic') {
    object(consumerValue, ['kind', 'workloadId', 'nicId', 'ipConfigurationId'])
    const workloadId = text(consumerValue.workloadId), nicId = text(consumerValue.nicId), ipConfigurationId = text(consumerValue.ipConfigurationId)
    const endpoint = namedEndpoints(topology).find((entry) => entry.workload.id === workloadId && entry.nic.id === nicId && entry.config.id === ipConfigurationId)
    if (!endpoint?.config.publicIpId) return fail('consumer requires an original public NIC IP configuration')
    publicIpId = endpoint.config.publicIpId
    consumer = { kind: 'nic', workloadId, nicId, ipConfigurationId }
  } else return fail('unsupported consumer kind')
  const publicIp = topology.inventory?.publicIps.find((entry) => entry.id === publicIpId)
  if (!publicIp || publicIp.sku !== 'Standard' || publicIp.allocation !== 'Static') fail('consumer requires an original Standard static public IP')
  const entry = object(request.gateway, ['id', 'frontend', 'ruleId', 'poolId', 'backend', 'tunnels', 'transparentForwarding'])
  const frontendValue = object(entry.frontend, ['id', 'owner', 'subnetId', 'address'])
  const frontend = { id: text(frontendValue.id), owner: validatePrivateDnsOwner(topology, frontendValue.owner),
    subnetId: text(frontendValue.subnetId), address: text(frontendValue.address) }
  if (!ownsInventoryAddress(topology, frontend.owner, frontend.subnetId, frontend.address)) fail('Gateway frontend requires its original owned private subnet address')
  const backendValue = object(entry.backend, ['workloadId', 'nicId', 'ipConfigurationId'])
  const backend = { workloadId: text(backendValue.workloadId), nicId: text(backendValue.nicId), ipConfigurationId: text(backendValue.ipConfigurationId) }
  const endpoint = namedEndpoints(topology).find((candidate) => candidate.workload.id === backend.workloadId
    && candidate.nic.id === backend.nicId && candidate.config.id === backend.ipConfigurationId)
  if (!endpoint || endpoint.nic.owner.kind !== frontend.owner.kind || endpoint.nic.owner.id !== frontend.owner.id
    || !endpoint.workload.backingDeviceId || !endpoint.config.privateIp
    || !ownsInventoryAddress(topology, endpoint.nic.owner, endpoint.config.subnetId, endpoint.config.privateIp)
    || !topology.vnets.some((vnet) => vnet.id === frontend.owner.id && vnet.appliances.some((device) =>
      device.id === endpoint.workload.backingDeviceId && device.kind === 'nva-vm'))) {
    return fail('backend requires an original NVA VM and owned NIC/IP configuration in the Gateway VNet')
  }
  const tunnels = list(entry.tunnels, 2).map((value): GatewayChainRequest['gateway']['tunnels'][number] => {
    const tunnel = object(value, ['id', 'type', 'protocol', 'vni', 'port'])
    if (tunnel.type !== 'external' && tunnel.type !== 'internal' || tunnel.protocol !== 'vxlan'
      || !Number.isInteger(tunnel.vni) || Number(tunnel.vni) < 0 || Number(tunnel.vni) > 16777215
      || !Number.isInteger(tunnel.port) || Number(tunnel.port) < 1 || Number(tunnel.port) > 65535) return fail('explicit VXLAN type, VNI and UDP port required')
    return { id: text(tunnel.id), type: tunnel.type, protocol: 'vxlan', vni: Number(tunnel.vni), port: Number(tunnel.port) }
  })
  if (tunnels.length !== 2 || new Set(tunnels.map((tunnel) => tunnel.type)).size !== 2
    || new Set(tunnels.map((tunnel) => tunnel.id)).size !== 2) fail('one distinct external and internal tunnel interface is required')
  if (entry.transparentForwarding !== 'declared' && entry.transparentForwarding !== 'unknown') return fail('explicit transparent forwarding declaration required')
  return { version: 1, consumer, gateway: { id: text(entry.id), frontend, ruleId: text(entry.ruleId), poolId: text(entry.poolId),
    backend, tunnels, transparentForwarding: entry.transparentForwarding } }
}

export function evaluateGatewayChain(topology: InventoryTopology, input: unknown): GatewayChainResult {
  const request = validateGatewayChainRequest(topology, input)
  const { consumer, gateway } = request
  const backend = namedEndpoints(topology).find((entry) => entry.workload.id === gateway.backend.workloadId
    && entry.nic.id === gateway.backend.nicId && entry.config.id === gateway.backend.ipConfigurationId)!
  const publicIpId = consumer.kind === 'nic'
    ? namedEndpoints(topology).find((entry) => entry.workload.id === consumer.workloadId && entry.nic.id === consumer.nicId
      && entry.config.id === consumer.ipConfigurationId)!.config.publicIpId!
    : (() => {
      const frontend = topology.inventory!.loadBalancers!.find((lb) => lb.id === consumer.loadBalancerId)!.frontends
        .find((frontend) => frontend.id === consumer.frontendId)
      if (!frontend || frontend.kind !== 'public') throw new Error('Validated public frontend is missing.')
      return frontend.publicIpId
    })()
  const external = gateway.tunnels.find((tunnel) => tunnel.type === 'external')!
  const internal = gateway.tunnels.find((tunnel) => tunnel.type === 'internal')!
  return { version: 1, status: 'not-assessed', consumer, publicIpId, gateway, applianceId: backend.workload.backingDeviceId!,
    directions: [
      { direction: 'forward', backend: gateway.backend, tunnelOrder: [external.id, internal.id], conditional: true },
      { direction: 'reply', backend: gateway.backend, tunnelOrder: [internal.id, external.id], conditional: true },
    ],
    limitations: ['Explicit single-backend chain configuration only. Gateway, frontend, rule, pool and tunnel identities are request declarations, not captured Azure resources.',
      'Backend selection and bidirectional tunnel order are conditional illustrations; health, probe reachability, NSGs, VXLAN transport, guest bridging, packet delivery and live session stickiness are not assessed.'] }
}
