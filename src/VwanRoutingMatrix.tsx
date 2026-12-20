import { useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from './i18n'
import { vwanRoutingMatrix, type MatrixIssue, type MatrixRow, type MatrixTopology, type PropagationMarker } from './vwan-routing-matrix'
import './vwan-routing-matrix.css'
import { hubRouteTableLabel } from './hub-routing'

export default function VwanRoutingMatrix({ topology, wanId, onClose }: {
  topology: MatrixTopology; wanId: string; onClose: () => void
}) {
  const language = useLanguage()
  const title = language === 'ja' ? '関連付けと伝達' : 'Association and propagation'
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previous = document.activeElement, element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return <dialog ref={dialog} className="object-dialog vwan-routing-matrix" aria-label={title} data-testid="vwan-routing-matrix"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="row dialog-heading"><h2>{title}</h2><button autoFocus onClick={onClose}>{language === 'ja' ? '閉じる' : 'Close'}</button></div>
    <RoutingMatrixContent topology={topology} wanId={wanId} />
  </dialog>
}

export function HubRoutingReference({ topology, wanId }: { topology: MatrixTopology; wanId: string }) {
  const language = useLanguage()
  const [open, setOpen] = useState(false)
  return <details data-testid="hub-routing-reference" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{language === 'ja' ? '関連付けと伝達' : 'Association and propagation'}</summary>
    {open && <RoutingMatrixContent topology={topology} wanId={wanId} />}
  </details>
}

function RoutingMatrixContent({ topology, wanId }: { topology: MatrixTopology; wanId: string }) {
  const language = useLanguage(), l = (en: string, ja: string) => language === 'ja' ? ja : en
  const [query, setQuery] = useState('')
  const [tableQuery, setTableQuery] = useState('')
  const [hubId, setHubId] = useState('')
  const [kind, setKind] = useState('')
  const [state, setState] = useState('')
  const matrix = useMemo(() => vwanRoutingMatrix(topology, wanId), [topology, wanId])
  const title = l('Association and propagation', '関連付けと伝達')
  const labels: Record<PropagationMarker, string> = {
    explicit: l('Propagating via explicit table ID', '明示的なテーブル ID により伝達'),
    label: l('Propagating via matching labels', '一致するラベルにより伝達'),
    both: l('Propagating via table ID and labels', 'テーブル ID とラベルにより伝達'),
    default: l('Propagating (model defaults; no explicit propagation targets)', '伝達 (モデルの既定値、明示的な伝達先なし)'),
    no: l('Not propagating', '伝達なし'), unknown: l('Propagation unknown', '伝達が不明'),
  }
  const issues: Record<MatrixIssue, string> = {
    'configuration-unknown': l('Connection routing configuration is unknown.', '接続のルーティング設定が不明です。'),
    'inventory-unknown': l('Local table inventory is incomplete.', 'ローカル テーブルの一覧が不完全です。'),
    'association-missing': l('The associated table is missing or unresolved in the local hub.', '関連付け先テーブルがないか、ローカル ハブで解決できません。'),
    'target-missing': l('An explicit propagation ID is unresolved in the local hub.', '明示的な伝達先 ID をローカル ハブで解決できません。'),
    'label-unmatched': l('A propagation label matches no known table in this WAN.', 'この WAN 内に伝達ラベルと一致する既知のテーブルがありません。'),
    'none-mixed': l('None is combined with other targets. The existing model suppresses propagation.', 'None が他の伝達先と混在しています。既存のモデルでは伝達を抑止します。'),
    'export-unresolved': l('A remote label matches, but no local export table is resolved. Route availability is unknown.', 'リモートのラベルは一致しますが、ローカルのエクスポート元テーブルを解決できません。ルートの可用性は不明です。'),
  }
  const contains = (values: unknown[], query: string) => values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const groups = matrix.hubs.map(hub => ({
    ...hub, tables: hub.tables.filter(table => contains([hub.name, hub.id, table.name, table.id, ...table.labels], tableQuery)),
  })).filter(hub => hub.tables.length)
  const tables = groups.flatMap(hub => hub.tables)
  const rows = matrix.rows.filter(row => (!hubId || row.hubId === hubId) && (!kind || row.kind === kind)
    && (!state || (state === 'unknown' ? row.issues.length > 0 || row.limitations.length > 0 : state === 'disabled' ? !row.enabled
      : state === 'managed' ? row.managed : row.config.propagatedTableIds.includes('noneRouteTable') || row.config.labels.includes('none')))
    && contains([row.name, row.id, row.kind, row.hubId, matrix.hubs.find(hub => hub.id === row.hubId)?.name,
      row.config.associatedTableId, row.association?.name, ...row.prefixes, ...row.config.propagatedTableIds, ...row.config.labels, ...row.sourceIds], query))
  const associationLabel = (row: MatrixRow) => {
    const owner = matrix.hubs.find(hub => hub.id === row.association?.hubId)
    return owner && row.association ? hubRouteTableLabel(owner.name, row.association) : l('Unresolved', '未解決')
  }
  const rowDescription = (row: MatrixRow) => [
    `${row.name} (${row.id})`,
    ...(row.kind === 'VNet' ? [`${l('VNet prefixes', 'VNet プレフィックス')}: ${row.prefixes.length ? row.prefixes.join(', ') : l('Unknown / not captured', '不明 / 未取得')}`] : []),
    `${matrix.hubs.find(hub => hub.id === row.hubId)?.name} (${row.hubId}) / ${row.kind}`,
    l(row.enabled ? 'Enabled' : 'Disabled', row.enabled ? '有効' : '無効'),
    row.legacy ? l('Model defaults (not captured)', 'モデルの既定値 (未取得)') : row.config.status,
    `${l('Associated table', '関連付け先テーブル')}: ${associationLabel(row)} (${row.config.associatedTableId ?? (row.legacy ? 'defaultRouteTable' : 'null')})`,
    ...row.sourceIds,
    ...(row.routingOwnerId ? [`${l('Routing controls inherited from hosting VNet', 'ルーティング設定の継承元 VNet')}: ${row.routingOwnerId}`] : []),
    ...row.issues.map(issue => issues[issue]),
    ...row.limitations.map(limitation => limitation === 'capture-scope-incomplete'
      ? l('Captured routing scope is incomplete.', '取得済みのルーティング範囲が不完全です。') : limitation),
    ...(row.managed ? [l('Intent managed: saved values shown, not managed forwarding or reachability.',
      'インテント管理: 保存値を表示します。管理対象の転送や到達性ではありません。'), JSON.stringify(row.policy)] : []),
    JSON.stringify(row.config),
  ].join('\n')
  return <div className="routing-matrix-content">
    <p><strong>{matrix.wan?.name ?? wanId}</strong> <code>{wanId}</code></p>
    <p>{l('A = associated · P = propagating · ? = unknown · — = neither. Saved configuration, not learned routes or connectivity. Hover for details.',
      'A = 関連付け · P = 伝達 · ? = 不明 · — = どちらもなし。保存済みの設定であり、学習済みルートや接続性ではありません。詳細はホバーで確認できます。')}</p>
    {matrix.hubs.some(hub => hub.inventoryUnknown || hub.limitations.length) && <p className="matrix-notice">
      {l('Capture/table scope is incomplete. Omitted connections or tables may exist; known configuration does not establish route availability.',
        '取得範囲またはテーブル情報が不完全です。未取得の接続やテーブルが存在する可能性があり、既知の設定だけではルートの可用性を確定できません。')}</p>}
    <div className="matrix-filters">
      <label>{l('Search connections, IDs and labels', '接続、ID、ラベルを検索')}<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>{l('Origin hub', '接続元ハブ')}<select value={hubId} onChange={event => setHubId(event.target.value)}>
        <option value="">{l('All hubs', 'すべてのハブ')}</option>{matrix.hubs.map(hub => <option key={hub.key} value={hub.id}>{hub.name} ({hub.id})</option>)}
      </select></label>
      <label>{l('Connection type', '接続の種類')}<select value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">{l('All types', 'すべての種類')}</option>{[...new Set(matrix.rows.map(row => row.kind))].map(kind => <option key={kind}>{kind}</option>)}
      </select></label>
      <label>{l('Configuration state', '設定の状態')}<select value={state} onChange={event => setState(event.target.value)}>
        <option value="">{l('All states', 'すべての状態')}</option>
        <option value="unknown">{l('Unknown / incomplete / unresolved', '不明 / 不完全 / 未解決')}</option>
        <option value="disabled">{l('Disabled', '無効')}</option><option value="managed">{l('Intent managed', 'インテント管理')}</option>
        <option value="none">{l('None propagation', 'None への伝達')}</option>
      </select></label>
      <label>{l('Filter propagation tables', '伝達先テーブルを絞り込み')}<input type="search" value={tableQuery} onChange={event => setTableQuery(event.target.value)} /></label>
    </div>
    <p role="status">{l(`${rows.length} of ${matrix.rows.length} connections; ${tables.length} of ${matrix.hubs.reduce((sum, hub) => sum + hub.tables.length, 0)} propagation columns. Filters hide remaining rows/columns.`,
      `接続 ${rows.length} / ${matrix.rows.length} 件、伝達先 ${tables.length} / ${matrix.hubs.reduce((sum, hub) => sum + hub.tables.length, 0)} 列を表示しています。残りはフィルターで非表示です。`)}</p>
    <div className="matrix-scroll" role="region" aria-label={title} tabIndex={0}>
      <table style={{ minWidth: 208 + tables.length * 104 }}>
        <caption className="matrix-sr-only">{l('Saved association and propagation by connection and hub route table. Disabled connections retain their saved markers. None suppresses propagation and is not a destination column.',
          '接続とハブ ルート テーブルごとの保存済み関連付けと伝達。無効な接続にも保存済みマーカーを表示します。None は伝達を抑止し、伝達先の列ではありません。')}</caption>
        <colgroup><col className="matrix-connection-column" />{tables.map(table => <col key={table.key} />)}</colgroup>
        <thead><tr>
          <th rowSpan={2} scope="col" className="matrix-connection">{l('Connection', '接続')}</th>
          {groups.map(hub => <th key={hub.key} scope="colgroup" colSpan={hub.tables.length}>
            <span className="matrix-header-label" tabIndex={0} title={[hub.name, hub.id, hub.sourceId,
              ...(hub.inventoryUnknown ? [issues['inventory-unknown']] : []), ...hub.limitations].filter(Boolean).join('\n')}>
              {hub.name}{hub.inventoryUnknown && ' ?'}</span></th>)}
        </tr><tr>{tables.map(table => <th key={table.key} scope="col">
          <span className="matrix-header-label" tabIndex={0} title={`${table.name}\n${table.key}\n${l('Labels (case-sensitive)', 'ラベル (大文字小文字を区別)')}: ${JSON.stringify(table.labels)}`}>
            {table.name}</span>
        </th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <th scope="row" className={`matrix-connection${!row.enabled ? ' matrix-disabled' : ''}`}>
            <span className="matrix-header-label" role="group" tabIndex={0} title={rowDescription(row)} aria-label={rowDescription(row)}>
              {row.name}{!row.enabled && ` (${l('Disabled', '無効')})`}
              {(row.issues.length > 0 || row.limitations.length > 0) && ' ?'}
            </span>
          </th>
          {tables.map(table => {
            const cell = row.cells.find(cell => cell.tableKey === table.key)!
            const associated = row.config.status !== 'unknown' && row.association?.key === table.key
            const propagating = cell.marker !== 'no' && cell.marker !== 'unknown'
            const description = [
              `${row.name} (${row.id}), ${table.key}`,
              ...(associated ? [l('Associated', '関連付け')] : []), labels[cell.marker],
              `${l('Matching labels', '一致するラベル')}: ${JSON.stringify(cell.labels)}`,
              `${l('Local export table IDs', 'ローカル エクスポート元テーブル ID')}: ${JSON.stringify(cell.originTableIds)}`,
              ...(!row.enabled ? [l('Disabled connection: saved configuration only.', '無効な接続: 保存済みの設定のみ。')] : []),
            ].join('\n')
            return <td key={table.key}><span className={`matrix-marker matrix-${cell.marker}`} role="img" tabIndex={0}
              title={description} aria-label={description}>
              {associated && <span className="matrix-badge matrix-associated">A</span>}
              {propagating && <span className="matrix-badge">P</span>}
              {cell.marker === 'unknown' && <span className="matrix-badge">?</span>}
              {!associated && cell.marker === 'no' && <span className="matrix-empty" aria-hidden="true">—</span>}
            </span></td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p>{l('No connections match these filters. Uncaptured connection types are not invented.', '一致する接続がありません。未取得の接続の種類は補完しません。')}</p>}
    {matrix.hubs.length === 0 && <p>{l('No hubs in the selected WAN.', '選択した WAN にハブがありません。')}</p>}
  </div>
}
