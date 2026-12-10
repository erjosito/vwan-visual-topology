import { t } from './i18n'
import type { FiveTuple, PacketResult, PacketStep } from './packet-flow'
import type { InventoryTopology } from './inventory'
import virtualMachine from './assets/azure/virtual-machine.svg'
import loadBalancer from './assets/azure/load-balancer.svg'
import virtualNetwork from './assets/azure/virtual-network.svg'
import gateway from './assets/azure/virtual-network-gateway.svg'

function Tuple({ tuple }: { tuple: FiveTuple }) {
  return <div className="packet-tuple"><strong>{tuple.protocol.toUpperCase()}</strong>
    <code>{tuple.sourceAddress}:{tuple.sourcePort}</code><span aria-hidden="true">→</span>
    <code>{tuple.destinationAddress}:{tuple.destinationPort}</code></div>
}

function resourceName(topology: InventoryTopology, entity: PacketStep['entity']) {
  const inventory = topology.inventory
  const vnets = topology.version === 2 ? topology.vnets.filter((vnet) => !entity.vnetId || vnet.id === entity.vnetId) : []
  const resources: { id: string; name: string }[] = entity.kind === 'subnet' ? vnets.flatMap((vnet) => vnet.subnets)
    : entity.kind === 'workload' ? inventory?.workloads ?? []
    : entity.kind === 'nic' ? inventory?.nics ?? []
    : entity.kind === 'load-balancer' ? inventory?.loadBalancers ?? []
    : entity.kind === 'public-ip' ? inventory?.publicIps ?? []
    : entity.kind === 'nat-gateway' ? inventory?.natGateways ?? []
    : entity.kind === 'private-link-service' ? inventory?.privateLinkServices ?? []
    : entity.kind === 'private-endpoint' ? vnets.flatMap((vnet) => vnet.subnets.flatMap((subnet) => subnet.privateEndpoints ?? []))
    : entity.kind === 'appliance' ? vnets.flatMap((vnet) => vnet.appliances)
    : entity.kind === 'vnet-gateway' ? vnets.flatMap((vnet) => vnet.gateways)
    : entity.kind === 'route-server' ? vnets.flatMap((vnet) => vnet.routeServer ? [vnet.routeServer] : [])
    : entity.kind === 'site' ? topology.sites
    : entity.kind === 'hub' && topology.version === 1 ? topology.hubs
    : entity.kind === 'vwan-hub' && topology.version === 2 ? topology.vwanHubs
    : entity.kind === 'er-location' && topology.version === 2 ? topology.erLocations : []
  const matches = resources.filter((resource) => resource.id === entity.id)
  return matches.length === 1 && matches[0].name ? matches[0].name : entity.id
}

export function PacketFlowDiagram({ topology, result, onHighlight }: {
  topology: InventoryTopology; result: PacketResult; onHighlight?: (id: string) => void
}) {
  return <section className="packet-visual" aria-label={t('Packet assessment diagram')} data-testid="packet-flow-diagram">
    <p>{t('Modeled evidence, not live traffic. Routing reachability does not establish delivery. Unknown and conditional boundaries remain explicit.')}</p>
    <dl className="packet-assessment-summary">
      <div><dt>{t('NSG filtering')}</dt><dd data-outcome={result.security}>{t(result.security)}</dd></div>
      <div><dt>{t('Translation')}</dt><dd>{t(result.translation)}</dd></div>
      <div><dt>{t('Application delivery')}</dt><dd>{t(result.delivery)}</dd></div>
      {result.haPorts && <div><dt>{t('HA ports steering')}</dt><dd data-outcome={result.haPorts.symmetry}>{t(result.haPorts.symmetry)}</dd></div>}
    </dl>
    <div className="packet-flow-lanes">
      {[result.forward, result.reply].map((leg) => <section key={leg.direction} className="packet-flow-lane"
        aria-label={t(leg.direction === 'forward' ? 'Forward packet path' : 'Reply packet path')} data-testid={`packet-diagram-${leg.direction}`}>
        <h4>{t(leg.direction === 'forward' ? 'Forward routing' : 'Reply routing')}
          <span className="packet-outcome" data-outcome={leg.routing}>{t(leg.routing)}</span></h4>
        {leg.tuple && <Tuple tuple={leg.tuple} />}
        {leg.session && <p className="packet-boundary">{t('Conditional response, not a new Internet initiation')}</p>}
        {result.nsg && <p>{t('NSG filtering')}: <strong>{t(result.nsg[leg.direction].outcome)}</strong></p>}
        <ol className="packet-hop-chain">
          {leg.steps.slice(0, 100).map((step, index) => <li key={index} className="packet-hop" data-boundary={step.after === null}>
            <div className="packet-hop-heading"><span className="packet-hop-number">{index + 1}</span>
              <img src={step.entity.kind === 'workload' || step.entity.kind === 'appliance' ? virtualMachine
                : step.entity.kind === 'load-balancer' ? loadBalancer : step.entity.kind.includes('gateway') ? gateway : virtualNetwork} alt="" />
              <span><small>{t(step.entity.kind)}</small><span title={step.entity.id}>{resourceName(topology, step.entity)}</span></span>
              {step.entity.kind === 'workload' && onHighlight && <button type="button" onClick={() => onHighlight(step.entity.id)}>{t('Inspect workload')}</button>}
            </div>
            <p>{t(step.evidence)}</p>
            {step.after === null ? <p className="packet-boundary">{t('Post-boundary tuple unknown')}</p>
              : JSON.stringify(step.before) !== JSON.stringify(step.after) && <div className="packet-translation">
                <strong>{t('Before translation')}</strong><Tuple tuple={step.before} />
                <strong>{t('After translation')}</strong><Tuple tuple={step.after} />
              </div>}
            {(step.routeId || step.tableId) && <small>{t('Routing evidence')}: <code>{step.tableId} {step.routeId}</code></small>}
          </li>)}
        </ol>
        {leg.steps.length > 100 && <p>{t('Only the first 100 steps are displayed.')}</p>}
        {!leg.steps.length && <p className="packet-boundary">{t('No modeled packet steps')}</p>}
        {leg.reasons.map((reason) => <p className="packet-boundary" key={reason}>{t(reason)}</p>)}
      </section>)}
    </div>
    {result.limitations.length > 0 && <details><summary>{t('Assessment boundaries')}</summary>
      <ul>{result.limitations.map((limitation) => <li key={limitation}>{t(limitation)}</li>)}</ul>
    </details>}
  </section>
}
