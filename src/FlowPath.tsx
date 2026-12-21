import type { ReactNode } from 'react'
import type { InventoryTopology } from './inventory'
import { t } from './i18n'
import './flow-path-messages'
import virtualMachine from './assets/azure/virtual-machine.svg'
import virtualNetwork from './assets/azure/virtual-network.svg'
import subnet from './assets/azure/subnet.svg'
import gateway from './assets/azure/virtual-network-gateway.svg'
import loadBalancer from './assets/azure/load-balancer.svg'
import networkInterface from './assets/azure/network-interface.svg'
import natGateway from './assets/azure/nat-gateway.svg'
import firewall from './assets/azure/firewall.svg'
import vnetAppliance from './assets/azure/vnet-appliance.svg'
import privateEndpoint from './assets/azure/private-endpoint.svg'
import routeServer from './assets/azure/route-server.svg'
import hub from './assets/azure/virtual-wan-hub.svg'
import expressRoute from './assets/azure/expressroute.svg'

export const pathHopLimit = 100
export const pathAlternativeLimit = 20

const icons: Record<string, string> = {
  workload: virtualMachine, appliance: vnetAppliance, firewall, subnet, 'subnet-host': subnet, nic: networkInterface,
  'load-balancer': loadBalancer, 'nat-gateway': natGateway, 'private-endpoint': privateEndpoint,
  'private-link-service': privateEndpoint, 'vnet-gateway': gateway, 'p2s-gateway': gateway,
  'route-server': routeServer, hub, 'vwan-hub': hub, 'er-location': expressRoute,
}

export function FlowPath({ children }: { children: ReactNode }) {
  return <section className="flow-path" aria-label={t('Path')}>
    <h3>{t('Path')}</h3>
    <div className="packet-flow-lanes flow-path-lanes">{children}</div>
  </section>
}

export function FlowPathLane({ title, outcome, testId, children }: {
  title: string; outcome?: string; testId?: string; children: ReactNode
}) {
  return <section className="packet-flow-lane flow-path-lane" aria-label={title} data-testid={testId}>
    <h4>{title}{outcome && <span className="packet-outcome" data-outcome={outcome}>{t(outcome)}</span>}</h4>
    {children}
  </section>
}

/** Presentation identity only; it never manufactures an engine hop or packet tuple. */
export interface FlowPathHopIdentity { kind: string; id?: string; name: string }

export function flowPathKind(kind: string, id: string, vnetId: string | undefined, topology?: InventoryTopology): string {
  if (kind !== 'appliance' || topology?.version !== 2) return kind
  const matches = topology.vnets.filter(vnet => !vnetId || vnet.id === vnetId)
    .flatMap(vnet => vnet.appliances).filter(appliance => appliance.id === id)
  return matches.length === 1 && matches[0].kind === 'azure-firewall' ? 'firewall' : kind
}

export function FlowPathHop({ index, identity, boundary, action, children }: {
  index: number; identity: FlowPathHopIdentity; boundary?: boolean; action?: ReactNode; children: ReactNode
}) {
  return <li className="packet-hop flow-path-hop" data-boundary={boundary}>
    <div className="packet-hop-heading">
      <span className="packet-hop-number">{index + 1}</span>
      <img src={icons[identity.kind] ?? virtualNetwork} alt="" />
      <span><small>{t(identity.kind === 'firewall' ? 'Azure Firewall' : identity.kind)}</small><span title={identity.id}>{identity.name}</span></span>
      {action}
    </div>
    {children}
  </li>
}

export function FlowPathEvidence({ children }: { children: ReactNode }) {
  return <details className="flow-path-evidence"><summary>{t('Hop evidence')}</summary>{children}</details>
}
