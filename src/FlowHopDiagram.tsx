import { t, localizeDiagnostic } from './i18n'
import type { RoutingFlowResult } from './flow-explorer'
import type { AzFlowTrace } from './azure-net/engine'
import type { NodePath } from './paths'
import type { InventoryTopology } from './inventory'
import { FlowPath, FlowPathEvidence, FlowPathHop, FlowPathLane, flowPathKind, pathAlternativeLimit, pathHopLimit } from './FlowPath'

export interface FlowPathQueryContext {
  source?: string
  destination?: string
  sourceIsRepresentative?: boolean
  destinationIsRepresentative?: boolean
}

function QueryContext({ source, destination, sourceIsRepresentative, destinationIsRepresentative }: FlowPathQueryContext) {
  return <div className="flow-path-query">
    <dl><div><dt>{t('QUERY source context')}</dt><dd><code>{source || t('Source context not supplied')}</code>
      {sourceIsRepresentative && <small>{t('Representative query address')}</small>}</dd></div>
      <div><dt>{t('QUERY lookup destination')}</dt><dd><code>{destination || t('Destination context not supplied')}</code>
        {destinationIsRepresentative && <small>{t('Representative query address')}</small>}</dd></div></dl>
    <p>{t('Translation unassessed; route lookup does not establish a packet tuple.')}</p>
  </div>
}

function nativeSource(trace: AzFlowTrace) {
  const source = trace.source
  switch (source.kind) {
    case 'subnet': return `${source.vnetId} / ${source.subnetId}`
    case 'vnet': return source.vnetId
    case 'site': return source.siteId
    case 'vwanHub': return source.hubId
    case 'p2sClient': return source.clientId
    case 'internet': return source.ip ?? t('internet')
  }
}

function AzureLane({ trace, direction, context, topology }: {
  trace?: AzFlowTrace | null; direction: string; context: FlowPathQueryContext; topology?: InventoryTopology
}) {
  const query = { ...context, source: context.source ?? (trace ? nativeSource(trace) : undefined), destination: trace?.destinationIp ?? context.destination }
  return <FlowPathLane title={t(direction)} outcome={trace?.status ?? 'not-assessed'}>
    {trace && <><p><code>{trace.destinationIp}</code>: {localizeDiagnostic(trace.summaryReason)}</p>
      <ol className="packet-hop-chain">{trace.hops.slice(0, pathHopLimit).map((hop, index) => <FlowPathHop index={index} key={index}
        identity={{ kind: flowPathKind(hop.nodeKind, hop.nodeId, hop.vnetId, topology),
          id: hop.nodeId, name: `${hop.nodeName}${hop.subnetName ? ` / ${hop.subnetName}` : ''}` }}>
        <QueryContext {...query} />
        <FlowPathEvidence>
        <p><code>{hop.nodeKind}: {hop.nodeId}</code> · {t(hop.action)}</p>
        <p>{localizeDiagnostic(hop.detail)}</p>
        {hop.hubTableId && <p>{t('Hub routing table')}: <code>{hop.hubTableId}</code></p>}
        {hop.matchedRoute && <p>{t('Routing evidence')}: <code>{hop.matchedRoute.id} · {hop.matchedRoute.prefix} · {hop.matchedRoute.nextHopType} · {hop.matchedRoute.source}</code></p>}
        </FlowPathEvidence>
      </FlowPathHop>)}</ol>
      {trace.hops.length > pathHopLimit && <p>{t('Only the first 100 steps are displayed.')}</p>}
      {!trace.hops.length && <QueryContext {...query} />}
    </>}
    {!trace && <QueryContext {...query} />}
  </FlowPathLane>
}

function VwanLane({ paths, direction, context }: { paths: NodePath[]; direction: string; context: FlowPathQueryContext }) {
  return <FlowPathLane title={t(direction)}>
    {!paths.length && <p>{t('Not assessed')}</p>}
    {paths.slice(0, pathAlternativeLimit).map((path, index) => <article key={index}><h5>{t(path.status)} · {index + 1}</h5>
      <p>{t('Native route evidence; ECMP alternatives are not a measured traffic path.')}</p>
      <ol className="packet-hop-chain">{path.steps.slice(0, pathHopLimit).map((step, stepIndex) => <FlowPathHop key={stepIndex}
        index={stepIndex} identity={{ kind: 'Routing evidence', name: localizeDiagnostic(step) }}>
        <QueryContext {...context} destination={context.destination ?? path.lookupPrefix} />
        <FlowPathEvidence><p>{localizeDiagnostic(step)}</p>
          {path.hubContexts?.map((hubContext, contextIndex) => <p key={contextIndex}>
            <code>{hubContext.hubId} · {hubContext.tableId}</code></p>)}
        </FlowPathEvidence>
      </FlowPathHop>)}</ol>
      {path.steps.length > pathHopLimit && <p>{t('Only the first 100 steps are displayed.')}</p>}
      {path.traceComplete === false && <p>{t('Routing not assessed')}</p>}
    </article>)}
    {paths.length > pathAlternativeLimit && <p>{t('Only the first {0} alternatives are displayed.', pathAlternativeLimit)}</p>}
  </FlowPathLane>
}

export function FlowHopDiagram({ result, queryContext = {}, topology }: {
  result: RoutingFlowResult; queryContext?: FlowPathQueryContext; topology?: InventoryTopology
}) {
  const reverseContext: FlowPathQueryContext = { source: queryContext.destination, destination: queryContext.source,
    sourceIsRepresentative: queryContext.destinationIsRepresentative, destinationIsRepresentative: queryContext.sourceIsRepresentative }
  return <section aria-label={t('Route hop diagram')} data-testid="flow-route-hops">
    <p>{t('Input query context; not a packet tuple or observed traffic.')}</p>
    <p>{t('Route query only. Ports, NSGs, translation and application delivery are not assessed.')}</p>
    {result.kind === 'aznet' && result.pair && <p>{t('Inspection symmetry')}: {result.pair.forward.status !== 'delivered' || result.pair.reverse.status !== 'delivered'
      ? t('Not assessed') : result.pair.representativePaths
      ? t('Representative paths; real path symmetry is not assessed.')
      : t(result.pair.symmetricInspection ? 'symmetric' : 'asymmetric')}. {t('Symmetry compares stateful inspection, not identical geometry.')}</p>}
    <FlowPath>{result.kind === 'aznet' ? <>
      <AzureLane trace={result.forward} direction="Forward routing" context={queryContext} topology={topology} />
      <AzureLane trace={result.reverse} direction="Return routing" context={reverseContext} topology={topology} />
    </> : <><VwanLane paths={result.paths} direction="Forward routing" context={queryContext} />
      <VwanLane paths={result.reverse} direction="Return routing" context={reverseContext} /></>}</FlowPath>
  </section>
}
