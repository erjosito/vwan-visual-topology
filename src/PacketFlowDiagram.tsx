import { t } from './i18n'
import type { FiveTuple, PacketResult } from './packet-flow'
import virtualMachine from './assets/azure/virtual-machine.svg'
import loadBalancer from './assets/azure/load-balancer.svg'
import virtualNetwork from './assets/azure/virtual-network.svg'
import gateway from './assets/azure/virtual-network-gateway.svg'

function Tuple({ tuple }: { tuple: FiveTuple }) {
  return <div className="packet-tuple"><strong>{tuple.protocol.toUpperCase()}</strong>
    <code>{tuple.sourceAddress}:{tuple.sourcePort}</code><span aria-hidden="true">→</span>
    <code>{tuple.destinationAddress}:{tuple.destinationPort}</code></div>
}

export function PacketFlowDiagram({ result, onHighlight }: { result: PacketResult; onHighlight?: (id: string) => void }) {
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
              <span><small>{t(step.entity.kind)}</small><code>{step.entity.id}</code></span>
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
