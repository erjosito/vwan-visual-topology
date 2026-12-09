import { applicationTcpTopology } from './application-tcp'
import type { ApplicationRequest, HttpProxyConfiguration } from '../../src/application'

export function applicationHttpTopology() {
  const topology = applicationTcpTopology()
  const service = topology.application!.services[0], tcp = service.tcpProxy!
  const config: HttpProxyConfiguration = { sku: 'Standard_v2', deployment: 'enhanced', subnetId: tcp.subnetId, instanceAddress: tcp.instanceAddress,
    frontends: [{ id: 'private', kind: 'private', address: tcp.frontendAddress }], listener: { id: 'http-listener', frontendId: 'private', scheme: 'https', port: 443 },
    ruleId: 'http-rule', rulePriority: 100, poolId: 'http-pool', backend: tcp.backend, backendScheme: 'http', backendPort: 15433,
    declaredHealth: 'healthy', provisioningState: 'succeeded', waf: 'disabled' }
  delete service.tcpProxy
  service.httpProxy = config
  topology.vnets.find((entry) => entry.id === 'proxy')!.subnets[0].delegations = ['Microsoft.Network/applicationGateways']
  return topology
}

export const applicationHttpRequest = (): Extract<ApplicationRequest, { kind: 'http' }> => ({
  version: 1, kind: 'http', serviceId: 'appgw', client: { kind: 'workload', workloadId: 'client-vm', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
  frontendId: 'private', sourcePort: 49152, scheme: 'https', host: 'app.example.test', port: 443, path: '/unchanged/path',
})
