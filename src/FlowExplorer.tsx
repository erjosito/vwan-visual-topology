import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'
import type { InventoryTopology } from './inventory'
import type { Simulation } from './routing'
import type { AzSimulationResult } from './azure-net/engine'
import type { PacketResult } from './packet-flow'
import type { FlowIntent, FlowLaunchContext, FlowRoutingDraft, RoutingFlowResult } from './flow-explorer'
import { FlowHopDiagram } from './FlowHopDiagram'
import { PacketFlowPanel } from './PacketFlowPanel'
import './flow-explorer-messages-ja'
import './packet-trace.css'
import './flow-explorer.css'

export default function FlowExplorer({ intent, onIntent, request, routeContext, topology, topologyRevision, simulation, routingResult,
  children, routingControls, routingDraft, onPacketResult, onPacketDraftChange, onHighlight, onClose, suspended = false }: {
  intent: FlowIntent; onIntent: (intent: FlowIntent) => void; request?: FlowLaunchContext; routeContext: FlowLaunchContext
  topology: InventoryTopology; topologyRevision: number; simulation: Simulation | AzSimulationResult; routingResult: RoutingFlowResult
  children: ReactNode; routingControls: ReactNode; onPacketResult: (result?: PacketResult) => void; onHighlight: (id: string, nicId?: string) => void
  routingDraft: FlowRoutingDraft; onPacketDraftChange: () => void; onClose: () => void
  suspended?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const workspace = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!suspended) workspace.current?.focus({ preventScroll: true })
  }, [request, suspended])
  const launchContext: FlowLaunchContext = request ? {
    ...request,
    ...(request.role === 'target' ? {} : { target: request.target ?? routeContext.target }),
  } : routeContext
  return <section ref={workspace} tabIndex={-1} aria-label={t('Flow explorer')} className={`flow-explorer${expanded ? ' flow-expanded' : ''}`} data-testid="flow-explorer"
    data-intent={intent}>
    <header className="row flow-navigation">
      <strong>{t('Flow')}</strong>
      <button type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{t(expanded ? 'Compact workspace' : 'Expand workspace')}</button>
      <button type="button" onClick={onClose}>{t('Back to topology')}</button>
    </header>
    <div className="flow-routing">
      <p>{t('Choose a source and destination, then run one flow. Routing is assessed first; add explicit traffic details for supported packet checks.')}</p>
      <PacketFlowPanel topology={topology} topologyRevision={topologyRevision} simulation={simulation} launchContext={launchContext} routeContext={routeContext}
        routing={routingDraft} trafficDetails={intent === 'packet'} onTrafficDetails={(enabled) => {
          routingDraft.onInvalidate()
          onIntent(enabled ? 'packet' : 'routing')
        }}
        onResult={onPacketResult} onDraftChange={onPacketDraftChange} onHighlight={onHighlight}
        guidanceVnetId={launchContext.owner?.kind === 'vnet' ? launchContext.owner.id : undefined} />
      {routingControls}
      {routingDraft.hasResult && !routingDraft.stale && intent === 'routing' && <section data-testid="flow-routing-result">
        <dl className="packet-assessment-summary">
          <div><dt>{t('Forward routing')}</dt><dd>{routingResult.kind === 'aznet' ? t(routingResult.forward?.status ?? 'Not assessed')
            : [...new Set(routingResult.paths.map((path) => t(path.status)))].join(', ') || t('Not assessed')}</dd></div>
          <div><dt>{t('Return routing')}</dt><dd>{routingResult.kind === 'aznet' ? t(routingResult.reverse?.status ?? 'Not assessed')
            : [...new Set(routingResult.reverse.map((path) => t(path.status)))].join(', ') || t('Not assessed')}</dd></div>
          <div><dt>{t('Inspection symmetry')}</dt><dd>{routingResult.kind === 'aznet' && routingResult.pair
            && routingResult.pair.forward.status === 'delivered' && routingResult.pair.reverse.status === 'delivered'
            ? routingResult.pair.representativePaths ? t('Representative paths; real path symmetry is not assessed.')
              : t(routingResult.pair.symmetricInspection ? 'symmetric' : 'asymmetric') : t('Not assessed')}</dd></div>
        </dl>
        <FlowHopDiagram result={routingResult} topology={topology} queryContext={{
          source: routeContext.address,
          destination: routeContext.target?.address,
          sourceIsRepresentative: routeContext.addressIsRepresentative,
          destinationIsRepresentative: routeContext.target?.addressIsRepresentative,
        }} />
        <details className="flow-all-evidence"><summary>{t('All route evidence')}</summary>{children}</details>
      </section>}
      {routingDraft.stale && <p role="status">{t('Inputs or topology changed. Run Flow again for current evidence.')}</p>}
    </div>
  </section>
}
