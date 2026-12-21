import { useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from './i18n'
import type { AzNetTopology } from './azure-net/model'
import { simulateAzNet } from './azure-net/engine'
import { azureLimitUsage, limitDefinitions } from './azure-limit-usage'
import './limits-view.css'

export default function LimitsView({ topology, returnFocus, onClose }: {
  topology: AzNetTopology; returnFocus: Element | null; onClose: () => void
}) {
  const language = useLanguage()
  const l = (en: string, ja: string) => language === 'ja' ? ja : en
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const rows = useMemo(() => azureLimitUsage(topology, simulateAzNet(topology)), [topology])
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })
  const matches = rows.filter(row => [row.object.name, row.object.id, row.object.parent, ...limitDefinitions[row.dimension].label]
    .join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((returnFocus instanceof HTMLElement || returnFocus instanceof SVGElement) && returnFocus.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [returnFocus])
  const title = l('Limits', '制限')
  return <dialog ref={dialog} className="object-dialog limits-view" aria-label={title} data-testid="limits-view"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="row dialog-heading"><h2>{title}</h2><button autoFocus type="button" onClick={onClose}>{l('Close', '閉じる')}</button></div>
    <p className="limits-disclaimer">{l(
      'Not comprehensive. This view checks only selected limits measurable from the topology and steady-state routing model. Bandwidth, throughput, SNAT port usage, concurrent flows and other data-plane limits are not assessed; this app does not simulate data-plane capacity or traffic load.',
      '網羅的ではありません。トポロジと定常状態のルーティング モデルから測定できる一部の制限のみを確認します。帯域幅、スループット、SNAT ポート使用量、同時フロー数などのデータ プレーン制限は評価しません。このアプリはデータ プレーンの容量やトラフィック負荷をシミュレートしません。')}</p>
    <p>{l(
      'Counts cover this design only, not your whole Azure subscription. Configured counts include disabled objects. Route counts use baseline advertisements, ignoring temporary failures: ExpressRoute after export policy and summarization; Route Server peers before inbound policy. Incomplete route evidence is Not assessed, never zero. Imported inventories may be partial.',
      'このデザインのみの数値であり、Azure サブスクリプション全体の使用量ではありません。設定数には無効なオブジェクトも含みます。ルート数は一時的な障害を適用しないベースラインを使用し、ExpressRoute は送信ポリシーと集約の適用後、Route Server のピアは受信ポリシー適用前です。不完全なルート情報は 0 ではなく「未評価」となります。インポートした一覧は不完全な場合があります。')}</p>
    <p><a href="https://aka.ms/azurelimit" target="_blank" rel="noopener noreferrer">{l('Azure limits reference', 'Azure の制限リファレンス')}</a>
      {' · '}{l('Documentation checked 2026-12-15. Published maxima, not live quotas or proof that deployment will succeed.',
        'ドキュメント確認日: 2026-12-15。公開されている上限値であり、実際のクォータやデプロイ成功の保証ではありません。')}</p>
    <label className="limits-search">{l('Search objects and dimensions', 'オブジェクトと測定項目を検索')}
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <p role="status">{l(`${matches.length} of ${rows.length} measurements. Sorted by utilization, highest first.`,
      `${rows.length} 件中 ${matches.length} 件の測定値。使用率の高い順に表示します。`)}</p>
    <div className="limits-scroll" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{l('Selected topology limits', 'トポロジから確認できる一部の制限')}</caption>
        <thead><tr>
          <th scope="col">{l('Object', 'オブジェクト')}</th><th scope="col">{l('Dimension', '測定項目')}</th>
          <th scope="col">{l('Current', '現在値')}</th><th scope="col">{l('Maximum', '上限値')}</th>
          <th scope="col" aria-sort="descending">{l('Percent of maximum', '上限に対する割合')}</th>
        </tr></thead>
        <tbody>{matches.map(row => {
          const definition = limitDefinitions[row.dimension]
          const { name, id, parent } = row.object
          const context = parent?.startsWith(`${name} (`) ? parent.slice(name.length + 1) : parent
          return <tr key={row.key} data-dimension={row.dimension} data-object-id={row.object.id}
            data-percent={row.percent} className={row.percent !== undefined && row.percent > 100 ? 'limits-exceeded' : undefined}>
            <th scope="row">{name}{context && context !== name && <small>{context}</small>}
              {id !== name && id !== parent && <code>{id}</code>}</th>
            <td><a href={definition.source} target="_blank" rel="noopener noreferrer">{l(definition.label[0], definition.label[1])}</a>
              <small>{l(definition.scope[0], definition.scope[1])}{row.tier && ` (${row.tier})`}</small></td>
            <td>{row.current === undefined ? l('Not assessed', '未評価') : number.format(row.current)}</td>
            <td>{number.format(row.maximum)}</td>
            <td>{row.percent === undefined ? l('Not assessed', '未評価') : `${number.format(row.percent)}%`}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    {!matches.length && <p>{rows.length ? l('No measurements match your search.', '検索条件に一致する測定値がありません。')
      : l('No supported objects in this design.', 'このデザインには対応するオブジェクトがありません。')}</p>}
  </dialog>
}
