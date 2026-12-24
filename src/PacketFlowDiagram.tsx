import { t } from './i18n'
import type { FiveTuple, PacketLeg, PacketResult, PacketStep } from './packet-flow'
import { packetStepBeforeUncertainty } from './packet-flow'
import type { NsgCheck, TupleUncertainty } from './packet-security'
import type { InventoryTopology } from './inventory'
import { FlowPath, FlowPathEvidence, FlowPathHop, FlowPathLane, flowPathKind, pathHopLimit } from './FlowPath'
import { FirewallPolicyMatch } from './FirewallPolicyMatch'

function Tuple({ tuple, uncertainty }: { tuple: FiveTuple; uncertainty?: TupleUncertainty }) {
  const address = (prefixes: string[] | undefined, scalar: string) => prefixes === undefined ? scalar : prefixes.join(', ') || t('Unknown range')
  const port = (range: [number, number] | undefined, scalar: number) => range ? `${range[0]}–${range[1]}` : scalar
  return <div className="packet-tuple"><strong>{tuple.protocol.toUpperCase()}</strong>
    <code>{address(uncertainty?.sourceAddressPrefixes, tuple.sourceAddress)}:{port(uncertainty?.sourcePorts, tuple.sourcePort)}</code><span aria-hidden="true">→</span>
    <code>{address(uncertainty?.destinationAddressPrefixes, tuple.destinationAddress)}:{port(uncertainty?.destinationPorts, tuple.destinationPort)}</code></div>
}

function resourceName(topology: InventoryTopology, entity: PacketStep['entity']) {
  const inventory = topology.inventory
  const vnets = topology.version === 2 ? topology.vnets.filter((vnet) => !entity.vnetId || vnet.id === entity.vnetId) : []
  const subnets = topology.version === 1 ? topology.spokes.filter((spoke) => !entity.vnetId || spoke.id === entity.vnetId).flatMap((spoke) => spoke.subnets ?? [])
    : vnets.flatMap((vnet) => vnet.subnets)
  const resources: { id: string; name: string }[] = entity.kind === 'subnet' || entity.kind === 'subnet-host' ? subnets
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

function NsgChecks({ checks }: { checks: NsgCheck[] }) {
  return checks.length > 0 && <details className="flow-path-nsg"><summary>{t('NSG checks')} ({checks.length})</summary>
    <ul>{checks.map((check, index) => <li key={index}>
      <strong data-outcome={check.outcome}>{t(check.direction)} · {t(check.outcome)}</strong>
      <p><code>{check.owner.kind}: {check.owner.id} · {check.target.kind}: {check.target.id}</code></p>
      {(check.nsgId || check.ruleId) && <p><code>{check.nsgId} {check.ruleId} {check.priority}</code></p>}
      <small>{t('Model / representative values; not observed')}</small>
      <Tuple tuple={check.tuple} uncertainty={check.uncertainty} />
      {check.uncertainty && <p>{t('Range / unknown takes precedence over illustrative values.')}</p>}
      <p>{t(check.reason)}</p>
    </li>)}</ul>
  </details>
}

function stepChecks(topology: InventoryTopology, leg: PacketLeg, checks: NsgCheck[], step: PacketStep, index: number) {
  const matches = (candidate: PacketStep, check: NsgCheck) => {
    if (candidate.entity.vnetId && candidate.entity.vnetId !== check.owner.id) return false
    if (check.waypointId) return candidate.entity.id === check.waypointId
    return candidate.entity.id === check.target.id
      && (candidate.entity.kind === check.target.kind || check.target.kind === 'interface-unknown')
      || candidate.entity.kind === 'workload' && check.target.kind === 'nic'
        && !!topology.inventory?.workloads.find((workload) => workload.id === candidate.entity.id)?.nicIds.includes(check.target.id)
  }
  // Associate each original check once, including repeated route/translation waypoints.
  return checks.filter((check) => matches(step, check) && leg.steps.findIndex((candidate) => matches(candidate, check)) === index)
}

export function PacketAssessmentSummary({ result }: { result: PacketResult }) {
  return <dl className="packet-assessment-summary" data-testid="packet-assessment-summary">
      <div><dt>{t('Forward routing')}</dt><dd>{t(result.forward.routing)}</dd></div>
      <div><dt>{t(result.reply.session ? 'Conditional response, not a new Internet initiation' : 'Reply routing')}</dt><dd>{t(result.reply.routing)}</dd></div>
      <div><dt>{t('NSG filtering')}</dt><dd data-outcome={result.security}>{t(result.security)}</dd></div>
      <div><dt>{t('Inspection symmetry')}</dt><dd>{result.haPorts ? t(result.haPorts.symmetry) : t('Not assessed')}</dd></div>
      <div><dt>{t('Translation')}</dt><dd>{t(result.translation)}</dd></div>
      <div><dt>{t('Application delivery')}</dt><dd>{t(result.delivery)}</dd></div>
      {result.haPorts && <div><dt>{t('HA ports steering')}</dt><dd data-outcome={result.haPorts.symmetry}>{t(result.haPorts.symmetry)}</dd></div>}
    </dl>
}

export function PacketFlowDiagram({ topology, result, onHighlight, summary = true }: {
  topology: InventoryTopology; result: PacketResult; onHighlight?: (id: string, nicId?: string) => void; summary?: boolean
}) {
  return <section className="packet-visual" aria-label={t('Packet assessment diagram')} data-testid="packet-flow-diagram">
    <p>{t('Modeled evidence, not live traffic. Routing reachability does not establish delivery. Unknown and conditional boundaries remain explicit.')}</p>
    {summary && <PacketAssessmentSummary result={result} />}
    {[result.source, result.target].some((endpoint) => endpoint.kind === 'subnet-host')
      && <p className="packet-boundary">{t('Hypothetical host input; no observed host or NIC is implied.')}</p>}
    <FlowPath>
      {[result.forward, result.reply].map((leg) => <FlowPathLane key={leg.direction}
        title={t(leg.direction === 'forward' ? 'Forward packet path' : leg.session ? 'Conditional response path' : 'Reply packet path')}
        outcome={leg.routing} testId={`packet-diagram-${leg.direction}`}>
        <p>{t('Model / representative values; not observed')}</p>
        {leg.session && <p className="packet-boundary">{t('Conditional response, not a new Internet initiation')}</p>}
        {result.nsg && <p>{t('NSG filtering')}: <strong>{t(result.nsg[leg.direction].outcome)}</strong></p>}
        <ol className="packet-hop-chain">
          {leg.steps.slice(0, pathHopLimit).map((step, index) => <FlowPathHop key={index} index={index}
            identity={{ kind: flowPathKind(step.entity.kind, step.entity.id, step.entity.vnetId, topology),
              id: step.entity.id, name: resourceName(topology, step.entity) }} boundary={step.after === null}
            action={step.entity.kind === 'workload' && onHighlight && <button type="button" onClick={() => {
                const endpoint = [result.source, result.target].find((endpoint) => endpoint.kind === 'workload' && endpoint.workloadId === step.entity.id)
                onHighlight(step.entity.id, result.loadBalancer?.selected?.workloadId === step.entity.id ? result.loadBalancer.selected.nicId
                  : endpoint?.kind === 'workload' ? endpoint.nicId : undefined)
              }}>{t('Inspect workload')}</button>}>
            <div className="packet-translation flow-path-tuples">
              <strong>{t('Before')}</strong><Tuple tuple={step.before}
                uncertainty={packetStepBeforeUncertainty(step, leg.steps[index - 1], result.nsg?.[leg.direction].checks)} />
              <strong>{t('After')}</strong>{step.after === null
                ? <p className="packet-boundary">{t('Unknown (null)')} · {t('Post-boundary tuple unknown')}</p>
                : <Tuple tuple={step.after} uncertainty={step.uncertainty} />}
            </div>
            {step.uncertainty && <p>{t('Range / unknown takes precedence over illustrative values.')}</p>}
            <FlowPathEvidence>
            <p>{t('Original resource ID')}: <code>{step.entity.id}</code></p>
            {step.firewallPolicy && <FirewallPolicyMatch match={step.firewallPolicy} />}
            <p>{t(step.evidence)}</p>
            {step.nvaInterfaces && <p>
              {t('Ingress interface')}: <code>{step.nvaInterfaces.ingress.id} · {step.nvaInterfaces.ingress.nicId}/{step.nvaInterfaces.ingress.ipConfigurationId}</code>
              {step.nvaInterfaces.egress && <> → {t('Egress interface')}: <code>{step.nvaInterfaces.egress.id} · {step.nvaInterfaces.egress.nicId}/{step.nvaInterfaces.egress.ipConfigurationId}</code></>}
              {step.nvaInterfaces.guestRouteId && <> · {t('Guest route')}: <code>{step.nvaInterfaces.guestRouteId}</code></>}
            </p>}
            {(step.routeId || step.tableId) && <small>{t('Routing evidence')}: <code>{step.tableId} {step.routeId}</code></small>}
            {!Array.isArray(leg.native) && leg.native?.hops.filter((hop) => hop.nodeId === step.entity.id
              && hop.matchedRoute?.id === step.routeId).slice(0, 1).map((hop) => <p key={hop.index}>
                <code>{hop.matchedRoute?.prefix} · {hop.matchedRoute?.nextHopType} · {hop.matchedRoute?.source}</code>
              </p>)}
            <NsgChecks checks={stepChecks(topology, leg, result.nsg?.[leg.direction].checks ?? [], step, index)} />
            </FlowPathEvidence>
          </FlowPathHop>)}
        </ol>
        {leg.steps.length > pathHopLimit && <p>{t('Only the first 100 steps are displayed.')}</p>}
        {!leg.steps.length && <p className="packet-boundary">{t('No modeled packet steps')}</p>}
        <NsgChecks checks={(result.nsg?.[leg.direction].checks ?? []).filter((check) =>
          !leg.steps.slice(0, pathHopLimit).some((step, index) => stepChecks(topology, leg, [check], step, index).length))} />
        {leg.reasons.map((reason) => <p className="packet-boundary" key={reason}>{t(reason)}</p>)}
      </FlowPathLane>)}
    </FlowPath>
    <p className="packet-boundary">{t('Packet and routing evidence do not establish application proxy connections.')}</p>
    {result.limitations.length > 0 && <details><summary>{t('Assessment boundaries')}</summary>
      <ul>{result.limitations.map((limitation) => <li key={limitation}>{t(limitation)}</li>)}</ul>
    </details>}
  </section>
}
