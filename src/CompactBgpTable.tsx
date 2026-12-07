import type { ReactNode } from 'react'
import { t } from './i18n'
import { registerJapaneseMessages } from './messages'
import './compact-bgp.css'

export const modeledBgpLegend = '* Preferred; = model tie; - alternative. Ties do not confirm a unique BGP best path or real-router ECMP. Selection is not a validity or live-session check.'
export const modeledBgpTieNotice = 'Equal-ranked candidates are not installed ECMP proof. Qualified ECMP uses one path per flow; otherwise the final best path is unresolved. Real flow paths and return-path symmetry are not assessed.'

registerJapaneseMessages({
  'Network': 'ネットワーク',
  'Evidence': '証跡',
  'Filter BGP prefixes': 'BGP プレフィックスのフィルター',
  'Requested router BGP table': '指定ルーターの BGP テーブル',
  'BGP candidates; subnet forwarding routes are inspected separately.': 'BGP 候補を表示します。サブネットの転送ルートは別途確認してください。',
  'Route details': 'ルートの詳細',
  'Copyable route text': 'コピー用ルートテキスト',
  'Select route text to copy': 'コピーするルートテキストを選択',
  [modeledBgpLegend]: '* 優先、= モデル上の同順位、- 代替。同順位は一意の BGP 最適パスや実機の ECMP を確認するものではありません。選択状態は有効性や実際のセッションの確認ではありません。',
  'Model tie': 'モデル上の同順位',
  'Best path unresolved': '最適パスは未確定',
  'ECMP eligible (model)': 'ECMP の条件を満たす候補 (モデル)',
  [modeledBgpTieNotice]: '同順位の候補は実際の ECMP 設定の証明ではありません。適格な ECMP ではフローごとに 1 つのパスを使用し、それ以外では最終的な最適パスは未確定です。実際のフロー経路と戻り経路の対称性は未評価です。',
  '* Selected by ARS; ? ARS selection not indicated. NVA best-path selection is not modeled.': '* ARS が選択、? ARS の選択情報なし。NVA の最適パス選択はモデル化されていません。',
  '? Selection not assessed in this received/advertised scope.': '? この受信/広告スコープでは選択は評価されません。',
  'Azure provenance and selection evidence': 'Azure の出所と選択の証跡',
})

export interface CompactBgpRow {
  id: string
  prefix: string
  status: '*' | '=' | '-' | '?'
  statusLabel: string
  nextHop: string
  asPath?: number[]
  neighbor?: string
  details: ReactNode
  textEvidence?: string
  network?: ReactNode
  preferred?: boolean
  peerId?: string
  warning?: ReactNode
  learningAnchor?: string
}

export function CompactBgpTable({ rows, label, legend, testId, neighborLabel }: {
  rows: CompactBgpRow[]
  label: string
  legend: string
  testId?: string
  neighborLabel?: string
}) {
  const text = [
    legend,
    ['Status', 'Network', ...(neighborLabel ? [neighborLabel] : []), 'Next hop', 'AS path', 'Evidence'].map(t).join('\t'),
    ...rows.map((row) => [row.status, row.prefix, ...(neighborLabel ? [row.neighbor ?? '—'] : []),
      row.nextHop, row.asPath?.join(' ') || (row.asPath ? '—' : t('Not assessed')),
      `${row.status === '=' ? `${row.statusLabel}. ${t(modeledBgpTieNotice)} ` : ''}${row.textEvidence ?? row.id}`].join('\t')),
  ].join('\n')
  return <div className="compact-bgp">
    <p className="route-legend">{legend}</p>
    {rows.some((row) => row.status === '=') && <p className="bgp-tie-notice" role="status">{t(modeledBgpTieNotice)}</p>}
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="aznet-route-table compact-bgp-table" aria-label={label} data-testid={testId}>
        <thead><tr><th scope="col">{t('Status')}</th><th scope="col">{t('Network')}</th>
          {neighborLabel && <th scope="col">{neighborLabel}</th>}
          <th scope="col">{t('Next hop')}</th><th scope="col">{t('AS path')}</th><th scope="col">{t('Route details')}</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.prefix}:${row.id}`} data-prefix={row.prefix} data-route-id={row.id}
          data-learning-anchor={row.learningAnchor}
          data-ars-id={row.peerId} data-preferred={row.preferred}
          className={row.status === '=' ? 'tied-route' : row.preferred === undefined ? undefined : row.preferred ? 'preferred-route' : 'alternative-route'}>
          <td className="route-state" aria-label={row.statusLabel}><span aria-hidden="true">{row.status}</span></td>
          <th scope="row">{row.network ?? <code>{row.prefix}</code>}</th>
          {neighborLabel && <td>{row.neighbor}</td>}
          <td>{row.nextHop}</td><td className="as-path">{row.asPath?.join(' ') || (row.asPath ? '—' : t('Not assessed'))}</td>
          <td>{row.status === '=' && <strong className="bgp-tie-label" aria-hidden="true">{row.statusLabel}</strong>}
            {row.warning}<details><summary aria-label={`${t('Evidence')} · ${row.prefix} · ${row.id}`}>{t('Evidence')}</summary>
            <div className="compact-bgp-evidence">{row.details}</div>
          </details></td>
        </tr>)}</tbody>
      </table>
    </div>
    <details className="compact-bgp-copy"><summary>{t('Copyable route text')}</summary>
      <textarea readOnly aria-label={t('Select route text to copy')} value={text} onFocus={(event) => event.currentTarget.select()} />
    </details>
  </div>
}
