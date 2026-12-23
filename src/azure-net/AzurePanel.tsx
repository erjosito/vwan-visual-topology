import { lazy, Suspense, useState } from 'react'
import { t, localizeDiagnostic } from '../i18n'
import { AzureCaptureTools } from '../AzureCaptureTools'
import { DiscrepancyTools } from '../DiscrepancyTools'
import type { DiscrepancyBundle } from '../discrepancy-bundle'
import type { AzNetTopology } from './model'
import type { AzSimulationResult } from './engine'
import { importAzNetCapture, compareAzNetWithObservations } from './azure-import'
import type { AzCapturedObservations, AzNetComparisonReport } from './azure-import'

const AzBicepExport = lazy(() => import('./AzBicepExport').then((module) => ({ default: module.AzBicepExport })))
const WanBicepExport = lazy(() => import('./WanBicepExport').then(module => ({ default: module.WanBicepExport })))
const GatewayBgpNeighborsPanel = lazy(() => import('./GatewayBgpNeighborsPanel'))
const CapturedArsRoutesPanel = lazy(() => import('./CapturedArsRoutesPanel'))

function HubComparisonTable({ table }: { table: NonNullable<AzNetComparisonReport['hubComparisons']>[number] }) {
  const [page, setPage] = useState(0)
  const count = 100, start = Math.min(page * count, Math.max(0, Math.ceil(table.rows.length / count) - 1) * count)
  return <section>
    <h4>{table.hubName} · {table.tableId} · {table.status}</h4>
    <p>{table.capturedAt}</p>
    <div className="table-scroll"><table className="aznet-route-table"><thead><tr><th>{t('Prefix')}</th><th>{t('Status')}</th><th>{t('Observed')}</th><th>{t('Predicted')}</th><th>{t('Reason')}</th></tr></thead>
      <tbody>{table.rows.slice(start, start + count).map((row, index) => <tr key={index}><td>{row.prefix}</td><td>{t(row.status)}</td><td>{row.observed}</td><td>{row.predicted}</td><td>{t(row.reason)}</td></tr>)}</tbody>
    </table></div>
    {table.rows.length > count && <nav aria-label={t('Observed route pages')}>
      <p>{t('Showing observed routes {0}–{1} of {2}. The issue ZIP contains all rows.', start + 1, Math.min(start + count, table.rows.length), table.rows.length)}</p>
      <button disabled={start === 0} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
      <button disabled={start + count >= table.rows.length} onClick={() => setPage(page + 1)}>{t('Next')}</button>
    </nav>}
  </section>
}

export function AzurePanel({ topology, simulation, observations, comparison, notices, stale, onCaptured, onComparison, onImportFile, onCompareFile, onBundleImport, capture, comparisonAt, evidenceReady, evidenceSaving, evidenceNotice }: {
  topology: AzNetTopology; simulation: AzSimulationResult
  observations: AzCapturedObservations | null; comparison: AzNetComparisonReport | null
  notices: string[]; stale: boolean
  onCaptured: (observations: AzCapturedObservations | null, comparison: AzNetComparisonReport | null, warnings: string[], capture: unknown, comparisonAt: string | null) => void
  onComparison: (comparison: AzNetComparisonReport, comparisonAt: string) => void; onImportFile: () => void; onCompareFile: () => void
  onBundleImport: (bundle: DiscrepancyBundle) => void
  capture?: unknown
  comparisonAt?: string | null
  evidenceReady: boolean
  evidenceSaving: boolean
  evidenceNotice: string
}) {
  const [scope, setScope] = useState<'full' | 'vwan'>('full')
  const [exportScope, setExportScope] = useState<'network' | 'wan'>(topology.wans?.length ? 'wan' : 'network')
  return <>
    <p>{t('Offline files work on web and Windows. Local Azure reads require the Windows desktop app. No deployment or deletion is performed.')}</p>
    <p className="notice">{t('Comparison assesses captured NIC routes or bounded hub-table next-hop identities, not end-to-end network health. Missing, partial and unsupported evidence is not a successful match. The current design is preserved.')}</p>
    <DiscrepancyTools source={{ mode: 'azure-network', topology, observations, comparison, notices, comparisonCurrent: !stale, capture, comparisonAt }}
      evidenceReady={evidenceReady} evidenceSaving={evidenceSaving} evidenceNotice={evidenceNotice} onImport={onBundleImport} />
    <label>{t('Azure capture scope')}<select value={scope} onChange={e => setScope(e.target.value === 'vwan' ? 'vwan' : 'full')}>
      <option value="full">{t('Resource group')}</option><option value="vwan">Virtual WAN</option>
    </select></label>
    <AzureCaptureTools key={scope} mode={scope} onCapture={async (file, current) => {
      if (!current()) return
      const raw = JSON.parse(file.content) as Record<string, unknown>
      const imported = importAzNetCapture(raw)
      const now = Date.now()
      const report = imported.observations ? compareAzNetWithObservations(topology, simulation, imported.observations, now) : null
      onCaptured(imported.observations ?? null, report, [...imported.warnings, ...(!imported.observations ? [t('No route observations were captured. Routing remains unassessed.')] : [])], raw, report ? new Date(now).toISOString() : null)
    }} />
    {observations && <p className="azure-resource-id">{t('Captured')}: {observations.capturedAt || t('Unknown')} · {observations.subscriptionId || t('Unknown')} · {observations.resourceGroup} · {t('collector')}: {observations.collectorVersion || t('Unknown')}</p>}
    {(observations?.vngBgpPeerStatus || observations?.vngLearnedRoutes || observations?.vngAdvertisedRoutes || observations?.vngBgpEndpoints) && <Suspense fallback={null}><GatewayBgpNeighborsPanel observations={observations} /></Suspense>}
    {(observations?.arsLearnedRoutes || observations?.arsAdvertisedRoutes) && <Suspense fallback={null}><CapturedArsRoutesPanel observations={observations!} /></Suspense>}
    {topology.azureImport && <section data-testid="aznet-wan-capture-report">
      <h3>{t('Structure-only import report')}</h3>
      <p>{topology.azureImport.capturedAt} · {topology.azureImport.collectorVersion}</p>
      {topology.azureImport.hubs.map(source => <div className="notice" key={source.hubId}>
        <strong>{topology.vwanHubs.find(hub => hub.id === source.hubId)?.name ?? source.hubId}</strong> · {source.addressPrefix}
        <p className="azure-resource-id">{source.resourceId}</p>
        {source.limitations.map((limitation, index) => <p key={index}>{localizeDiagnostic(limitation)}</p>)}
      </div>)}
    </section>}
    <div className="aznet-card" data-testid="aznet-azure-capture-card">
      <h3>1. Azure Live Capture &amp; Effective-Route Comparison</h3>
      <p>{t('Capture a resource group using the reviewable, read-only PowerShell collector. Effective routes can require additional permissions. Importing as a new design is separate from comparison.')}</p>
      <pre className="azure-code">{'pwsh ./scripts/collect-azure-network.ps1 -ResourceGroupName <rg> -IncludeEffectiveRoutes -OutputFile azure-network-capture.json'}</pre>
      <p>{t('Virtual WAN captures preserve original hubs, VNet address spaces, table contexts and optional P2S configuration. They do not reconstruct client sessions, external advertisements or NVA peers. Missing IPv4 inventory is rejected, not invented.')}</p>
      <p>{t('For bounded hybrid comparison, use -IncludeBranches and attach a reviewed externalAdvertisements inventory from external device configuration/runtime, never Azure-selected routes. Capture-only branch selection remains unknown. See the hybrid capture contract in the documentation.')}</p>
      <pre className="azure-code">{'pwsh ./collect-azure-vwan.ps1 -VirtualWanId <wan-arm-id> -IncludeEffectiveRoutes -IncludeP2s -IncludeBranches -OutputFile vwan-capture.json'}</pre>
      <a className="aznet-btn" href={`${import.meta.env.BASE_URL}scripts/collect-azure-vwan.ps1`} download="collect-azure-vwan.ps1">{t('Download WAN collector')}</a>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <a className="aznet-btn" href="/scripts/collect-azure-network.ps1" download="collect-azure-network.ps1">⬇ Download Collector Script (.ps1)</a>
        <button type="button" className="aznet-btn aznet-btn-primary" onClick={onImportFile}>{t('Import Azure as a new design')}</button>
        <button type="button" className="aznet-btn" onClick={onCompareFile}>🔍 Compare Capture Against Current Topology</button>
      </div>
      {notices.length > 0 && <div className="notice"><strong>{t('Import Notices:')}</strong><ul>{notices.map((notice, index) => <li key={index}>{notice}</li>)}</ul></div>}
      {comparison && stale && <p className="notice" role="status">{t('The design changed. Compare again; previous results are stale.')} <button onClick={() => {
        const now = Date.now()
        if (observations) onComparison(compareAzNetWithObservations(topology, simulation, observations, now), new Date(now).toISOString())
      }}>{t('Compare captured fields')}</button></p>}
      {comparison && !stale && <div data-testid="aznet-comparison-report">
        <strong>{comparison.hubComparisons
          ? `${t('Hub observed-route comparison')} (${t('{0} matched, {1} different, {2} unassessed', comparison.totalMatchedRoutes, comparison.totalMismatchedRoutes, comparison.totalUnknownRoutes)})`
          : `NIC Effective Route Comparison (${comparison.totalMatchedRoutes} matched, ${comparison.totalMismatchedRoutes} mismatched${comparison.totalUnknownRoutes > 0 ? `, ${comparison.totalUnknownRoutes} unassessed` : ''})`}</strong>
        {comparison.hubComparisons?.map(table => <HubComparisonTable key={`${table.resourceId}:${table.capturedAt}`} table={table} />)}
        {comparison.subnetComparisons.map((nic) => <div key={nic.nicName} className="notice" style={{ borderColor: nic.coverage === 'complete' && nic.mismatchCount === 0 ? 'var(--success)' : 'var(--border)' }}>
          <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span><strong>{nic.nicName}</strong> · {nic.vnetName}/{nic.subnetName} {nic.proxyForGatewaySubnet && <span className="aznet-badge info">GatewaySubnet Proxy</span>}</span>
            <span className={`aznet-badge ${nic.coverage !== 'complete' ? 'info' : nic.mismatchCount === 0 ? 'ok' : 'error'}`}>
              {nic.coverage !== 'complete' ? `COVERAGE ${nic.coverage.toUpperCase()} (${nic.matchedCount} matched)` : nic.mismatchCount === 0 ? `MATCHED (${nic.matchedCount})` : `${nic.mismatchCount} DIFF`}
            </span>
          </div>
          {nic.mappingNote && <p>{t(nic.mappingNote)}</p>}
          <div className="table-scroll"><table className="aznet-route-table">
            <thead><tr><th>Status</th><th>Prefix</th><th>Azure Observed</th><th>Simulator Predicted</th></tr></thead>
            <tbody>{nic.rows.map((row, index) => <tr key={index}>
              <td><span className={`aznet-badge ${row.assessment === 'unknown' ? 'info' : row.matched ? 'ok' : 'error'}`}>{row.assessment === 'unknown' ? 'unassessed' : row.matched ? 'match' : 'diff'}</span></td>
              <td><code>{row.prefix}</code></td>
              <td>{`${row.azureSource} → ${row.azureNextHopType}${row.azureNextHopIp ? ` (${row.azureNextHopIp})` : ''} [${row.azureState}]`}</td>
              <td>{`${row.simSource} → ${row.simNextHopType}${row.simNextHopIp ? ` (${row.simNextHopIp})` : ''} [${row.simState}]`}</td>
            </tr>)}</tbody>
          </table></div>
        </div>)}
      </div>}
    </div>
    {!!topology.vwanHubs.length && <label>{t('Bicep export scope')}<select value={exportScope} onChange={e => setExportScope(e.target.value === 'wan' ? 'wan' : 'network')}>
      <option value="network">{t('Classic network resources')}</option><option value="wan">{t('Virtual WAN Bicep starter')}</option>
    </select></label>}
    <Suspense fallback={<p role="status">{t('Loading workspace…')}</p>}>
      {exportScope === 'wan' && topology.vwanHubs.length ? <WanBicepExport topology={topology} /> : <AzBicepExport topology={topology} />}
    </Suspense>
  </>
}
