import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'
import type { InventoryTopology } from './inventory'
import type { Simulation } from './routing'
import type { AzSimulationResult } from './azure-net/engine'
import type { PacketResult } from './packet-flow'
import type { FlowIntent, FlowLaunchContext, FlowView, RoutingFlowResult } from './flow-explorer'
import { FlowHopDiagram } from './FlowHopDiagram'
import { PacketFlowPanel } from './PacketFlowPanel'
import './flow-explorer-messages-ja'
import './packet-trace.css'
import './flow-explorer.css'
import { useWorkspaceEditorState } from './workspace-context'

export default function FlowExplorer({ intent, onIntent, request, routeContext, topology, simulation, routingResult,
  children, routingControls, onPacketResult, onHighlight, onPacketEndpoints, onRefinePacket, onClose, suspended = false }: {
  intent: FlowIntent; onIntent: (intent: FlowIntent) => void; request?: FlowLaunchContext; routeContext: FlowLaunchContext
  topology: InventoryTopology; simulation: Simulation | AzSimulationResult; routingResult: RoutingFlowResult
  children: ReactNode; routingControls: ReactNode; onPacketResult: (result?: PacketResult) => void; onHighlight: (id: string, nicId?: string) => void
  onPacketEndpoints: (context: FlowLaunchContext) => void; onClose: () => void
  onRefinePacket: (context: FlowLaunchContext) => void
  suspended?: boolean
}) {
  const [view, setView] = useWorkspaceEditorState<FlowView>('flow.view', 'hops')
  const [expanded, setExpanded] = useState(false)
  const [packetContext, setPacketContext] = useState<FlowLaunchContext>()
  const workspace = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!suspended) workspace.current?.focus({ preventScroll: true })
  }, [intent, request, suspended])
  const presentation = <div className="flow-result-controls">
    <nav className="row" aria-label={t('Result presentation')}>
      {(['topology', 'hops', 'evidence'] as const).map((value) => <button type="button" key={value}
        aria-pressed={value === view} onClick={() => setView(value)}>{t(value === 'topology' ? 'Topology' : value === 'hops' ? 'Hop diagram' : 'Evidence')}</button>)}
    </nav>
    {view === 'topology' && <p role="status">{t('The canvas projects the selected current result only. Unknown or unmapped boundaries do not create connecting paths.')}</p>}
  </div>
  return <section ref={workspace} tabIndex={-1} aria-label={t('Flow explorer')} className={`flow-explorer${expanded ? ' flow-expanded' : ''}`} data-testid="flow-explorer"
    data-intent={intent} data-view={view}>
    <header className="row flow-navigation">
      <strong>{t('Flow explorer')}</strong>
      <button type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{t(expanded ? 'Compact workspace' : 'Expand workspace')}</button>
      <button type="button" onClick={onClose}>{t('Back to topology')}</button>
    </header>
    <nav className="row" aria-label={t('Investigation intent')}>
      <button type="button" aria-pressed={intent === 'routing'} onClick={() => {
        if (intent === 'packet' && packetContext) onPacketEndpoints(packetContext)
        else onIntent('routing')
      }}>{t('Routing')}</button>
      <button type="button" aria-pressed={intent === 'packet'} onClick={() => {
        if (intent !== 'packet') onRefinePacket({ ...routeContext, role: 'source' })
      }}>{t('Packet')}</button>
    </nav>
    <div hidden={intent !== 'routing'} className="flow-routing">
      <p>{t('Live routing exploration. Ports, NSGs, translation and application delivery are not assessed.')}</p>
      {routingControls}
      <section data-testid="flow-routing-result">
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
        {presentation}
        {view === 'hops' && <FlowHopDiagram result={routingResult} />}
        {children}
      </section>
    </div>
    <div hidden={intent !== 'packet'} data-testid="packet-trace-dialog">
      <PacketFlowPanel topology={topology} simulation={simulation} launchContext={request} routeContext={routeContext}
        view={view} outputControls={presentation} active={intent === 'packet'} onResult={onPacketResult} onDraftEndpoints={setPacketContext} onHighlight={onHighlight}
        guidanceVnetId={request?.owner?.kind === 'vnet' ? request.owner.id : undefined} />
    </div>
  </section>
}
