import { ownsInventoryAddress, type InventoryOwner, type InventoryTopology } from './inventory'

export interface ApplicationFrontendReference { kind: 'application-frontend'; serviceId: string; frontendId: string }
export interface ServiceConnectionPoint {
  reference: ApplicationFrontendReference | { kind: 'application-instance'; serviceId: string }
  owner: InventoryOwner
  subnetId: string
  address: string
}

export function resolveServiceConnectionPoint(topology: InventoryTopology, reference: ServiceConnectionPoint['reference']): ServiceConnectionPoint | undefined {
  const service = topology.application?.services.find((entry) => entry.id === reference.serviceId)
  const config = service?.kind === 'application-gateway' && service.httpProxy
  if (topology.version !== 2 || !config || service?.owner?.kind !== 'vnet') return
  const frontend = reference.kind === 'application-frontend' && config.frontends.find((entry) => entry.id === reference.frontendId)
  const address = reference.kind === 'application-instance' ? config.instanceAddress : frontend && frontend.kind === 'private' ? frontend.address : undefined
  if (!address || !ownsInventoryAddress(topology, service.owner, config.subnetId, address)) return
  return { reference, owner: service.owner, subnetId: config.subnetId, address }
}
