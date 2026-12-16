import { fail, list, normalizeApplicationHost, object, text } from './application-admission'
import { namedEndpoints, ownsInventoryAddress, sameInventoryOwner, type InventoryTopology } from './inventory'
import { cidr, ipv4 } from './ipv4'
import { httpPathLimits, supportedHttpPathPattern } from './application-http-path'

export function validateHttpProxyInventory(topology: InventoryTopology, service: Record<string, unknown>, allocations: Set<string>, publicIps: Set<string>) {
  const scope = object(service.owner, ['kind', 'id'])
  if (topology.version !== 2 || service.kind !== 'application-gateway' || scope.kind !== 'vnet') return fail('HTTP proxy requires an original native-v2 Application Gateway owner')
  const owner = { kind: 'vnet' as const, id: text(scope.id) }
  const config = object(service.httpProxy, ['sku', 'deployment', 'subnetId', 'instanceAddress', 'frontends', 'listener', 'ruleId', 'rulePriority',
    'poolId', 'backend', 'backendScheme', 'backendPort', 'declaredHealth', 'provisioningState', 'waf', 'pathMap'])
  const vnet = topology.vnets.find((entry) => entry.id === owner.id)
  const subnet = vnet?.subnets.find((entry) => entry.id === config.subnetId)
  if (!subnet || ['GatewaySubnet', 'RouteServerSubnet', 'AzureFirewallSubnet'].includes(subnet.name)) return fail('original dedicated HTTP gateway subnet required')
  if (vnet!.appliances.some((device) => device.subnetId === subnet.id)
    || topology.inventory?.nics.some((nic) => sameInventoryOwner(nic.owner, owner) && nic.ipConfigurations.some((ip) => ip.subnetId === subnet.id))
    || subnet.privateEndpoints?.length
    || topology.inventory?.loadBalancers?.some((lb) => sameInventoryOwner(lb.owner, owner) && lb.frontends.some((ip) => ip.kind === 'private' && ip.subnetId === subnet.id))
    || topology.inventory?.privateLinkServices?.some((entry) => sameInventoryOwner(entry.owner, owner) && entry.natIpConfigurations.some((ip) => ip.subnetId === subnet.id))) {
    fail('HTTP gateway subnet must not contain other modeled services or NICs')
  }
  const oneOf = (value: unknown, values: readonly string[]) => {
    if (typeof value !== 'string' || !values.includes(value)) fail(`HTTP proxy requires ${values.join(' or ')}`)
  }
  const port = (value: unknown, max = 65535) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) fail(`HTTP proxy integer 1-${max} required`)
  }
  oneOf(config.sku, ['Standard_v2', 'WAF_v2'])
  oneOf(config.deployment, ['traditional', 'enhanced', 'unknown'])
  oneOf(config.backendScheme, ['http', 'https'])
  oneOf(config.declaredHealth, ['healthy', 'unhealthy', 'unknown'])
  oneOf(config.provisioningState, ['succeeded', 'unknown'])
  oneOf(config.waf, ['disabled', 'unknown'])
  port(config.backendPort); port(config.rulePriority, 20000)
  const tcp = topology.application?.services.find((entry) => entry.id === service.id)?.tcpProxy
  if (tcp && (tcp.subnetId !== config.subnetId || tcp.sku !== config.sku
    || tcp.instanceAddress && config.instanceAddress && tcp.instanceAddress !== config.instanceAddress)) fail('HTTP and TCP providers on one original gateway must agree on SKU, subnet and serving instance')
  const allocate = (value: unknown, shared?: string) => {
    if (value === undefined) return
    const address = text(value), ip = ipv4(address), range = cidr(subnet.prefix)!
    const key = JSON.stringify([owner.id, address])
    if (ip === undefined || !ownsInventoryAddress(topology, owner, subnet.id, address)
      || ip < range.network + 4 || ip >= range.network + 2 ** (32 - range.length) - 1 || allocations.has(key) && address !== shared) {
      fail('HTTP gateway address must be unique and usable within its original subnet')
    }
    allocations.add(key)
  }
  allocate(config.instanceAddress, tcp?.instanceAddress)
  const frontends = list(config.frontends, 2), ids = new Set<string>(), kinds = new Set<string>()
  if (!frontends.length) fail('one or two original HTTP frontends required')
  for (const value of frontends) {
    const frontend = object(value, ['id', 'kind', 'address', 'publicIpId'])
    const id = text(frontend.id)
    if (ids.has(id) || kinds.has(String(frontend.kind))) fail('unique original HTTP frontend IDs and kinds required')
    ids.add(id); kinds.add(String(frontend.kind))
    if (frontend.kind === 'private') {
      object(frontend, ['id', 'kind', 'address']); allocate(frontend.address, tcp?.frontendAddress)
    } else if (frontend.kind === 'public') {
      object(frontend, ['id', 'kind', 'publicIpId'])
      const id = text(frontend.publicIpId), ip = topology.inventory?.publicIps.find((entry) => entry.id === id)
      if (!ip || ip.sku !== 'Standard' || ip.allocation !== 'Static' || publicIps.has(id)
        || topology.inventory?.nics.some((nic) => nic.ipConfigurations.some((entry) => entry.publicIpId === id))
        || topology.inventory?.natGateways?.some((entry) => entry.publicIpIds.includes(id))
        || topology.inventory?.routerSnatPolicies?.some((entry) => entry.publicIpIds.includes(id))
        || topology.inventory?.routerDnatPolicies?.some((entry) => entry.publicIpIds.includes(id))
        || topology.inventory?.loadBalancers?.some((lb) => lb.frontends.some((entry) => entry.kind === 'public' && entry.publicIpId === id))) {
        fail('original HTTP frontend requires a uniquely owned Standard static public IP')
      }
      publicIps.add(id)
    } else fail('typed public or private HTTP frontend required')
  }
  const listener = object(config.listener, ['id', 'frontendId', 'scheme', 'port', 'host'])
  const configurationIds = [text(listener.id), text(config.ruleId), text(config.poolId), ...ids]
  if (new Set(configurationIds).size !== configurationIds.length) fail('distinct original HTTP frontend, listener, rule and pool IDs required')
  if (!ids.has(text(listener.frontendId))) fail('HTTP listener requires its original frontend binding')
  oneOf(listener.scheme, ['http', 'https']); port(listener.port)
  if (listener.host !== undefined && normalizeApplicationHost(listener.host) !== listener.host) fail('canonical exact HTTP listener hostname required')
  const validateBackend = (value: unknown) => {
    const backend = object(value, ['workloadId', 'nicId', 'ipConfigurationId'])
    const target = { kind: 'workload' as const, workloadId: text(backend.workloadId), nicId: text(backend.nicId), ipConfigurationId: text(backend.ipConfigurationId) }
    const endpoint = namedEndpoints(topology).find(({ workload, nic, config }) => workload.id === target.workloadId
      && nic.id === target.nicId && config.id === target.ipConfigurationId)
    if (!endpoint || endpoint.workload.backingDeviceId) {
      fail('original non-router HTTP workload/NIC/IP backend required')
    }
  }
  validateBackend(config.backend)
  if (config.pathMap !== undefined) {
    const map = object(config.pathMap, ['id', 'backends', 'rules'])
    const usedIds = new Set(configurationIds)
    const uniqueId = (value: unknown) => {
      const id = text(value)
      if (usedIds.has(id)) fail('distinct original HTTP map, rule and pool IDs required')
      usedIds.add(id)
      return id
    }
    uniqueId(map.id)
    const pools = new Set([text(config.poolId)])
    for (const value of list(map.backends, httpPathLimits.maxBackends)) {
      const backend = object(value, ['poolId', 'backend', 'backendScheme', 'backendPort', 'declaredHealth'])
      pools.add(uniqueId(backend.poolId)); validateBackend(backend.backend)
      oneOf(backend.backendScheme, ['http', 'https']); port(backend.backendPort)
      oneOf(backend.declaredHealth, ['healthy', 'unhealthy', 'unknown'])
    }
    const rules = list(map.rules, httpPathLimits.maxRules)
    if (!rules.length) fail('at least one ordered HTTP path rule required')
    for (const value of rules) {
      const rule = object(value, ['id', 'paths', 'poolId'])
      uniqueId(rule.id)
      if (!pools.has(text(rule.poolId))) fail('HTTP path rule requires an original default or additional pool')
      const paths = list(rule.paths, httpPathLimits.maxPatterns).map((value) => text(value, httpPathLimits.maxPathLength))
      if (!paths.length || paths.some((path) => !supportedHttpPathPattern(path))
        || new Set(paths.map((path) => path.toLowerCase())).size !== paths.length) {
        fail('HTTP paths require unique absolute literal ASCII patterns with an optional terminal wildcard; encoded or normalized paths are not supported')
      }
    }
  }
}
