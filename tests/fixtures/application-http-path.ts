import { applicationHttpRequest, applicationHttpTopology } from './application-http'

export function applicationHttpPathTopology() {
  const topology = applicationHttpTopology()
  topology.inventory!.workloads.push({ id: 'image-vm', name: 'Image backend', nicIds: ['image-nic'] })
  topology.inventory!.nics.push({ id: 'image-nic', name: 'Image NIC', owner: { kind: 'vnet', id: 'backend' },
    ipConfigurations: [{ id: 'image-ip', name: 'Primary', subnetId: 'backend-subnet', privateIp: '10.93.1.5' }] })
  topology.application!.services[0].httpProxy!.pathMap = { id: 'url-path-map',
    backends: [{ poolId: 'image-pool', backend: { workloadId: 'image-vm', nicId: 'image-nic', ipConfigurationId: 'image-ip' },
      backendScheme: 'https', backendPort: 8443, declaredHealth: 'healthy' }],
    rules: [{ id: 'images', paths: ['/images/*', '/images'], poolId: 'image-pool' },
      { id: 'catch-all', paths: ['/*'], poolId: 'http-pool' }] }
  return topology
}

export const applicationHttpPathRequest = (path = '/images/logo.png') => ({ ...applicationHttpRequest(), path })
