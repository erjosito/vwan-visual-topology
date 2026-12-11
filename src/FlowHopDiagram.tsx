import { t, localizeDiagnostic } from './i18n'
import type { RoutingFlowResult } from './flow-explorer'
import type { AzFlowTrace } from './azure-net/engine'
import type { NodePath } from './paths'

function AzureLane({ trace, direction }: { trace?: AzFlowTrace | null; direction: string }) {
  return <section className="packet-flow-lane"><h4>{t(direction)}: {trace ? t(trace.status) : t('Not assessed')}</h4>
    {trace && <><p><code>{trace.destinationIp}</code>: {localizeDiagnostic(trace.summaryReason)}</p>
      <ol className="packet-hop-chain">{trace.hops.map((hop, index) => <li className="packet-hop" key={index}>
        <strong>{index + 1}. {hop.nodeName}{hop.subnetName ? ` / ${hop.subnetName}` : ''}</strong>
        <p><code>{hop.nodeKind}: {hop.nodeId}</code> · {t(hop.action)}</p>
        <p>{localizeDiagnostic(hop.detail)}</p>
        {hop.hubTableId && <p>{t('Hub routing table')}: <code>{hop.hubTableId}</code></p>}
        {hop.matchedRoute && <p>{t('Routing evidence')}: <code>{hop.matchedRoute.id} · {hop.matchedRoute.prefix} · {hop.matchedRoute.nextHopType}</code></p>}
      </li>)}</ol></>}
  </section>
}

function VwanLane({ paths, direction }: { paths: NodePath[]; direction: string }) {
  return <section className="packet-flow-lane"><h4>{t(direction)}</h4>
    {!paths.length && <p>{t('Not assessed')}</p>}
    {paths.map((path, index) => <article key={index}><h5>{t(path.status)} · {index + 1}</h5>
      <p>{t('Native route evidence; ECMP alternatives are not a measured traffic path.')}</p>
      <ol className="packet-hop-chain">{path.steps.map((step, stepIndex) => <li className="packet-hop" key={stepIndex}>
        <span className="packet-hop-number">{stepIndex + 1}</span> {localizeDiagnostic(step)}
      </li>)}</ol>
      {path.hubContexts?.map((context, contextIndex) => <p key={contextIndex}><code>{context.hubId} · {context.tableId}</code></p>)}
      {path.traceComplete === false && <p>{t('Routing not assessed')}</p>}
    </article>)}
  </section>
}

export function FlowHopDiagram({ result }: { result: RoutingFlowResult }) {
  return <section aria-label={t('Route hop diagram')} data-testid="flow-route-hops">
    <p>{t('Live routing exploration. Ports, NSGs, translation and application delivery are not assessed.')}</p>
    {result.kind === 'aznet' && result.pair && <p>{t('Inspection symmetry')}: {result.pair.forward.status !== 'delivered' || result.pair.reverse.status !== 'delivered'
      ? t('Not assessed') : result.pair.representativePaths
      ? t('Representative paths; real path symmetry is not assessed.')
      : t(result.pair.symmetricInspection ? 'symmetric' : 'asymmetric')}. {t('Symmetry compares stateful inspection, not identical geometry.')}</p>}
    <div className="packet-flow-lanes">{result.kind === 'aznet' ? <>
      <AzureLane trace={result.forward} direction="Forward routing" /><AzureLane trace={result.reverse} direction="Return routing" />
    </> : <><VwanLane paths={result.paths} direction="Forward routing" /><VwanLane paths={result.reverse} direction="Return routing" /></>}</div>
  </section>
}
