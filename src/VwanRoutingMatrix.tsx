import { useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from './i18n'
import { vwanRoutingMatrix, type MatrixIssue, type MatrixTopology, type PropagationMarker } from './vwan-routing-matrix'
import './vwan-routing-matrix.css'

export default function VwanRoutingMatrix({ topology, wanId, onClose }: {
  topology: MatrixTopology; wanId: string; onClose: () => void
}) {
  const language = useLanguage(), l = (en: string, ja: string) => language === 'ja' ? ja : en
  const dialog = useRef<HTMLDialogElement>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const [query, setQuery] = useState('')
  const [tableQuery, setTableQuery] = useState('')
  const [hubId, setHubId] = useState('')
  const [kind, setKind] = useState('')
  const [state, setState] = useState('')
  const [detail, setDetail] = useState<{ rowKey?: string; tableKey?: string }>()
  const matrix = useMemo(() => vwanRoutingMatrix(topology, wanId), [topology, wanId])
  const title = l('Association and propagation', '関連付けと伝達')
  const labels: Record<PropagationMarker, string> = {
    explicit: l('ID', 'ID'), label: l('Label', 'ラベル'), both: l('Both', '両方'),
    default: l('Default rule', '既定の規則'), no: l('No', 'なし'), unknown: l('Unknown', '不明'),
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
  useEffect(() => {
    const previous = document.activeElement, element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => { if (detail) detailHeading.current?.focus() }, [detail])
  const contains = (values: unknown[], query: string) => values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const groups = matrix.hubs.map(hub => ({
    ...hub, tables: hub.tables.filter(table => contains([hub.name, hub.id, table.name, table.id, ...table.labels], tableQuery)),
  })).filter(hub => hub.tables.length)
  const tables = groups.flatMap(hub => hub.tables)
  const rows = matrix.rows.filter(row => (!hubId || row.hubId === hubId) && (!kind || row.kind === kind)
    && (!state || (state === 'unknown' ? row.issues.length > 0 || row.limitations.length > 0 : state === 'disabled' ? !row.enabled
      : state === 'managed' ? row.managed : row.config.propagatedTableIds.includes('noneRouteTable') || row.config.labels.includes('none')))
    && contains([row.name, row.id, row.kind, row.hubId, matrix.hubs.find(hub => hub.id === row.hubId)?.name,
      row.config.associatedTableId, row.association?.name, ...row.config.propagatedTableIds, ...row.config.labels, ...row.sourceIds], query))
  const row = matrix.rows.find(row => row.key === detail?.rowKey)
  const table = matrix.hubs.flatMap(hub => hub.tables).find(table => table.key === detail?.tableKey)
  const hub = matrix.hubs.find(hub => hub.id === (table?.hubId ?? row?.hubId))
  const originHub = matrix.hubs.find(hub => hub.id === row?.hubId)
  const cell = row?.cells.find(cell => cell.tableKey === table?.key)
  const raw = (value: unknown) => <pre>{JSON.stringify(value, null, 2)}</pre>
  return <dialog ref={dialog} className="object-dialog vwan-routing-matrix" aria-label={title} data-testid="vwan-routing-matrix"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="row dialog-heading"><h2>{title}</h2><button autoFocus onClick={onClose}>{l('Close', '閉じる')}</button></div>
    <p><strong>{matrix.wan?.name ?? wanId}</strong> <code>{wanId}</code></p>
    <p>{l('Read-only saved/captured configuration and resolved propagation targets, not learned routes, live state or proof of connectivity. Association is one local table; propagation columns are distinct table instances.',
      '保存済みまたは取得済みの設定と解決済みの伝達先を読み取り専用で表示します。学習済みルート、ライブ状態、接続性の証明ではありません。関連付けは単一のローカル テーブル、各伝達列は個別のテーブルを表します。')}</p>
    <details><summary>{l('Marker legend', 'マーカーの凡例')}</summary>
      <p>{l('ID = explicit local table ID; Label = label expansion; Both = ID and label; Default rule = legacy/empty model defaults; No = not selected; Unknown = insufficient evidence. No and None can be intentional. Disabled rows still show saved settings.',
        'ID = 明示的なローカル テーブル ID、ラベル = ラベルによる展開、両方 = ID とラベル、既定の規則 = 従来または空の設定に対するモデルの既定値、なし = 未選択、不明 = 情報不足。「なし」や None は意図的な場合があります。無効な行にも保存済みの設定を表示します。')}</p>
    </details>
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
      <table>
        <caption>{l('Saved/captured configuration. Activate any row, table or cell for original IDs and explanation. None is a no-propagation control, not a destination column.',
          '保存済みまたは取得済みの設定。行、テーブル、セルを選択すると元の ID と説明を表示します。None は伝達を抑止する設定であり、伝達先の列ではありません。')}</caption>
        <thead><tr>
          <th rowSpan={2} scope="col" className="matrix-connection">{l('Connection', '接続')}</th>
          <th rowSpan={2} scope="col" className="matrix-association">{l('Associated table', '関連付け先テーブル')}</th>
          {groups.map(hub => <th key={hub.key} scope="colgroup" colSpan={hub.tables.length}>{hub.name}<small>{hub.id}</small>
            {hub.inventoryUnknown && <small>{l('Inventory incomplete', '一覧が不完全')}</small>}</th>)}
        </tr><tr>{tables.map(table => <th key={table.key} scope="col">
          <button onClick={() => setDetail({ tableKey: table.key })}>{table.name}<small>{table.id}</small><small>{l('Labels', 'ラベル')}: {table.labels.join(', ') || l('(empty)', '(空)')}</small></button>
        </th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.key}>
          <th scope="row" className="matrix-connection"><button onClick={() => setDetail({ rowKey: row.key })}>{row.name}<small>{row.id}</small></button>
            <small>{matrix.hubs.find(hub => hub.id === row.hubId)?.name} / {row.kind}</small>
            <small>{l(row.enabled ? 'Enabled' : 'Disabled', row.enabled ? '有効' : '無効')} · {row.legacy ? l('Legacy model defaults (not captured)', '従来のモデル既定値 (未取得)') : row.config.status === 'captured' ? l('Captured', '取得済み') : row.config.status === 'unknown' ? l('Unknown', '不明') : l('Configured', '設定済み')}</small>
            {row.managed && <small>{l('Intent managed', 'インテント管理')}</small>}
            {(row.config.propagatedTableIds.includes('noneRouteTable') || row.config.labels.includes('none')) && <small>{l('None propagation', 'None への伝達')}</small>}
            {(row.issues.length > 0 || row.limitations.length > 0) && <small>{l('Incomplete / unresolved', '不完全 / 未解決')}</small>}
          </th>
          <td className="matrix-association"><button onClick={() => setDetail({ rowKey: row.key })}>
            {row.config.status === 'unknown' ? l('Unknown', '不明') : row.association?.name ?? l('Unresolved', '未解決')}
            <small>{row.hubId} / {row.config.associatedTableId ?? (row.legacy ? 'defaultRouteTable' : 'null')}</small>
          </button></td>
          {tables.map(table => {
            const cell = row.cells.find(cell => cell.tableKey === table.key)!
            return <td key={table.key}><button className={`matrix-marker matrix-${cell.marker}`}
              aria-label={`${row.name} (${row.id}), ${table.hubId} / ${table.name} (${table.id}): ${labels[cell.marker]}`}
              onClick={() => setDetail({ rowKey: row.key, tableKey: table.key })}>{labels[cell.marker]}</button></td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p>{l('No connections match these filters. Uncaptured connection types are not invented.', '一致する接続がありません。未取得の接続の種類は補完しません。')}</p>}
    {detail && <section className="matrix-detail" aria-labelledby="matrix-detail-title">
      <h3 id="matrix-detail-title" tabIndex={-1} ref={detailHeading}>{l('Configuration explanation', '設定の説明')}</h3>
      {table && <><h4>{hub?.name} / {table.name}</h4>
        <p>{l('Table identity (WAN, hub, table)', 'テーブルの識別子 (WAN、ハブ、テーブル)')}: <code>{table.key}</code></p>
        {hub?.sourceId && <p><code>{hub.sourceId}</code></p>}
        <p>{l('Labels (case-sensitive)', 'ラベル (大文字小文字を区別)')}: <code>{JSON.stringify(table.labels)}</code></p>
        {hub?.inventoryUnknown && <p>{issues['inventory-unknown']}</p>}
      </>}
      {row && <>
        <h4>{row.name} / {row.kind}</h4><p>{l('Connection identity', '接続の識別子')}: <code>{row.key}</code></p>
        {originHub?.sourceId && <p><code>{originHub.sourceId}</code></p>}
        {row.sourceIds.map((id, index) => <p key={index}><code>{id}</code></p>)}
        {row.routingOwnerId && <p>{l('Routing controls inherited from hosting VNet', 'ルーティング設定の継承元 VNet')}: <code>{row.routingOwnerId}</code></p>}
        {!row.enabled && <p>{l('Disabled connection: markers describe saved configuration only, not active propagation.', '無効な接続です。マーカーは保存済みの設定のみを示し、アクティブな伝達は示しません。')}</p>}
        {cell && <><p><strong>{labels[cell.marker]}</strong>: {l('Resolved from the saved/model-default configuration below, not from route evidence.', '下の保存済み設定またはモデルの既定値から解決した結果です。ルートの証拠ではありません。')}</p>
          <p>{l('Matching labels', '一致するラベル')}: <code>{JSON.stringify(cell.labels)}</code></p>
          <p>{l('Local export table IDs for this remote target', 'このリモート伝達先に対するローカル エクスポート元テーブル ID')}: <code>{JSON.stringify(cell.originTableIds)}</code></p>
          <p>{cell.marker === 'no' ? l('This table is not selected by the declared propagation rules. This may be intentional isolation or local-only sharing.', '宣言された伝達規則ではこのテーブルは選択されません。意図的な分離またはローカル限定の共有である場合があります。')
            : cell.marker === 'unknown' ? l('The available configuration cannot establish this target. Review unresolved references and inventory coverage.', '利用可能な設定では伝達先を確定できません。未解決の参照と取得範囲を確認してください。')
              : l('Explicit IDs select local tables only. Remote expansion uses matching labels and a local export table under the existing hub-routing rules.', '明示的な ID はローカル テーブルのみを選択します。リモートへの展開は既存のハブ ルーティング規則に従い、一致するラベルとローカルのエクスポート元テーブルを使用します。')}</p>
        </>}
        <h4>{row.legacy ? l('Legacy model defaults, no captured settings', '従来のモデル既定値、取得済み設定なし') : l('Saved/captured configuration (unaltered)', '保存済みまたは取得済みの設定 (変更なし)')}</h4>
        {raw(row.config)}
        {row.issues.map(issue => <p key={issue}>{issues[issue]}</p>)}
        {row.limitations.map((limitation, index) => <p key={index}>{limitation === 'capture-scope-incomplete'
          ? l('Captured routing scope is incomplete; additional connections or controls may be omitted.', '取得済みのルーティング範囲が不完全です。追加の接続や設定が含まれていない可能性があります。') : limitation}</p>)}
        {row.managed && <><h4>{l('Separate routing-intent policy expectation', 'ルーティング インテント ポリシーの期待値 (別表示)')}</h4>
          <p>{l('Routing intent manages association/propagation. Private intent can legitimately save None while forwarding uses the managed security routing domain. The matrix does not replace saved values with modeled forwarding settings or assess reachability.',
            'ルーティング インテントが関連付けと伝達を管理します。プライベート インテントでは、管理対象のセキュリティ ルーティング ドメインで転送しながら None を保存する場合があります。このマトリックスは保存値をモデルの転送設定で置き換えず、到達性も評価しません。')}</p>{raw(row.policy)}</>}
        <p>{l('A propagation marker does not prove that a prefix was learned, selected or delivered. Route maps, static routes, BGP restrictions, routing intent and return paths remain separate. Default table, default label and 0.0.0.0/0 are different concepts.',
          '伝達マーカーはプレフィックスの学習、選択、配信を証明しません。ルート マップ、静的ルート、BGP の制限、ルーティング インテント、戻り経路は別途確認してください。Default テーブル、default ラベル、0.0.0.0/0 は異なる概念です。')}</p>
      </>}
    </section>}
    {matrix.hubs.length === 0 && <p>{l('No hubs in the selected WAN.', '選択した WAN にハブがありません。')}</p>}
  </dialog>
}
