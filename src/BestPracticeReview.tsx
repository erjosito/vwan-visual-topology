import { useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from './i18n'
import type { AzNetTopology } from './azure-net/model'
import type { AzSelectedEntity } from './azure-net/AzureNetDiagram'
import { bestPracticeCorpus, groupBestPracticeFindings, reviewBestPractices,
  type BestPracticeFinding, type ReviewText } from './best-practice-review'
import { setBestPracticeAcknowledgement, type BestPracticeAcknowledgement } from './best-practice-acknowledgements'
import './best-practice-review.css'

const states = [
  ['deviation', ['Recommendations', '推奨との差異']],
  ['review', ['Contextual review', '状況に応じたレビュー']],
  ['acknowledged', ['Acknowledged / accepted exceptions', '確認済み / 承認した例外']],
  ['not-assessed', ['Not assessed / unknown', '未評価 / 不明']],
  ['not-applicable', ['Not applicable', '適用対象外']],
  ['reviewed', ['Reviewed configuration', '確認した設定']],
] as const

function Finding({ finding, acknowledgement, text, onChange, onNavigate }: {
  finding: BestPracticeFinding; acknowledgement?: BestPracticeAcknowledgement
  text: (value: ReviewText) => string
  onChange: (token: string, entry?: Omit<BestPracticeAcknowledgement, 'token'>) => void
  onNavigate: (selection: AzSelectedEntity, routes: boolean) => void
}) {
  const [rationale, setRationale] = useState(acknowledgement?.rationale ?? '')
  const [kind, setKind] = useState<'acknowledged' | 'exception'>(acknowledgement?.kind ?? 'acknowledged')
  const actionable = finding.outcome === 'review' || finding.outcome === 'deviation'
  return <li className="best-practice-finding" data-review-id={finding.id}>
    <h4>{finding.resource}</h4>
    <dl><dt>{text(['Actual configuration', '実際の設定'])}</dt><dd>{text(finding.actual)}</dd>
      <dt>{text(['Context / missing evidence', '状況 / 不足している証拠'])}</dt><dd>{text(finding.context)}</dd></dl>
    {finding.selection && <div className="row">
      <button type="button" onClick={() => onNavigate(finding.selection!, false)}>{text(['Open affected resource', '対象リソースを開く'])}</button>
      <button type="button" onClick={() => onNavigate(finding.selection!, true)}>{text(['Inspect modeled routes', 'モデル化されたルートを確認'])}</button>
    </div>}
    {actionable && <div className="best-practice-triage">
      {acknowledgement ? <>
        <p>{text(acknowledgement.kind === 'exception' ? ['Accepted design exception', '承認したデザインの例外'] : ['Acknowledged', '確認済み'])}
          {acknowledgement.rationale && `: ${acknowledgement.rationale}`}</p>
        <button type="button" onClick={() => onChange(finding.token)}>{text(['Restore attention', '再確認する'])}</button>
      </> : <>
        <label>{text(['Review decision', 'レビューの判断'])}<select value={kind} onChange={event => setKind(event.target.value === 'exception' ? 'exception' : 'acknowledged')}>
          <option value="acknowledged">{text(['Acknowledge', '確認済みにする'])}</option>
          <option value="exception">{text(['Accepted design exception', '承認したデザインの例外'])}</option>
        </select></label>
        <label>{text(['Optional rationale (saved in this design)', '理由（任意、このデザインに保存）'])}
          <textarea maxLength={1000} value={rationale} onChange={event => setRationale(event.target.value)} /></label>
        <button type="button" onClick={() => onChange(finding.token, { kind, ...(rationale.trim() ? { rationale: rationale.trim() } : {}) })}>
          {text(['Save review decision', 'レビューの判断を保存'])}</button>
      </>}
    </div>}
  </li>
}

function ReviewGroup({ group, acknowledgements, text, onChange, onNavigate }: {
  group: ReturnType<typeof groupBestPracticeFindings>[number]
  acknowledgements: readonly BestPracticeAcknowledgement[]
  text: (value: ReviewText) => string
  onChange: (token: string, entry?: Omit<BestPracticeAcknowledgement, 'token'>) => void
  onNavigate: (selection: AzSelectedEntity, routes: boolean) => void
}) {
  const [limit, setLimit] = useState(25)
  return <details className="best-practice-group" data-review-rule={group.rule.id}>
    <summary>{text(group.rule.title)} ({group.findings.length})</summary>
    <p><strong>{text(['Applicability', '適用条件'])}: </strong>{text(group.rule.applicability)}</p>
    <p>{text(group.rule.explanation)}</p>
    <p><code>{group.rule.id} v{group.rule.version}</code>{' · '}
      <a href={group.rule.source} target="_blank" rel="noopener noreferrer">{text(['Official Azure guidance', 'Azure の公式ガイダンス'])}</a>{' · '}
      <a href={group.rule.pinnedSource} target="_blank" rel="noopener noreferrer">{text(['Pinned source revision', '固定したソースのリビジョン'])}</a>
      {group.rule.supportingSource && <>{' · '}<a href={group.rule.supportingSource} target="_blank" rel="noopener noreferrer">
        {text(['Additional pinned evidence', '追加の固定した証拠'])}</a></>}
      {' · '}{text(['Verified', '確認日'])}: {bestPracticeCorpus.verified}</p>
    <ul>{group.findings.slice(0, limit).map(finding => <Finding key={finding.token} finding={finding} text={text}
      acknowledgement={acknowledgements.find(entry => entry.token === finding.token)} onChange={onChange} onNavigate={onNavigate} />)}</ul>
    {group.findings.length > limit && <button type="button" onClick={() => setLimit(value => value + 25)}>
      {text(['Show next 25 resources', '次の 25 件のリソースを表示'])}</button>}
  </details>
}

export default function BestPracticeReview({ topology, returnFocus, onClose, commit, onNavigate }: {
  topology: AzNetTopology; returnFocus: Element | null; onClose: () => void
  commit: (mutate: (draft: AzNetTopology) => void) => boolean
  onNavigate: (selection: AzSelectedEntity, routes: boolean) => void
}) {
  const language = useLanguage()
  const text = (value: ReviewText) => value[language === 'ja' ? 1 : 0]
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState<string>()
  const findings = useMemo(() => reviewBestPractices(topology), [topology])
  const acknowledgements = topology.bestPracticeAcknowledgements ?? []
  const groups = groupBestPracticeFindings(findings, acknowledgements)
  const currentTokens = new Set(findings.filter(finding => ['review', 'deviation'].includes(finding.outcome)).map(finding => finding.token))
  const stale = acknowledgements.filter(entry => !currentTokens.has(entry.token))
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((returnFocus instanceof HTMLElement || returnFocus instanceof SVGElement) && returnFocus.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [returnFocus])
  const change = (token: string, entry?: Omit<BestPracticeAcknowledgement, 'token'>) => {
    setError(undefined)
    try {
      const finding = findings.find(finding => finding.token === token)
      const decision = entry && finding ? { ...entry, ruleId: finding.rule.id, resource: finding.resource.slice(0, 1000) } : entry
      if (!commit(draft => setBestPracticeAcknowledgement(draft, token, decision))) {
        setError(text(['Review decision was not saved. Check the workspace notice.', 'レビューの判断は保存されませんでした。ワークスペースの通知を確認してください。']))
      }
    } catch (cause) {
      setError(`${text(['Could not save review decision', 'レビューの判断を保存できませんでした'])}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  const title = text(['Best-practice review', 'ベスト プラクティス レビュー'])
  return <dialog ref={dialog} className="object-dialog best-practice-review" aria-label={title} data-testid="best-practice-review"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="row dialog-heading"><h2>{title}</h2><button autoFocus type="button" onClick={onClose}>{text(['Close', '閉じる'])}</button></div>
    <p>{text(['On-demand, local review of a small curated subset. Not Azure compliance or a complete inventory audit. Reviewed configuration is not a pass. Unknown, omitted and operational evidence is not assumed successful. No network requests or routing changes are made by the review.',
      '選定した少数の項目をオンデマンドでローカルにレビューします。Azure への準拠や一覧の完全な監査ではありません。確認した設定は合格を意味しません。不明、省略、運用上の証拠を成功とみなしません。レビューはネットワーク要求やルーティングの変更を行いません。'])}</p>
    <p>{text(['Decisions and optional rationale are saved with this design, separately from routing warnings and learning completion. Changed relevant configuration or rule versions require a new decision; layout and display-name changes do not. Do not put secrets in rationale.',
      '判断と任意の理由は、ルーティング警告や学習の完了とは別に、このデザインに保存されます。関連する設定やルールのバージョンが変わると再判断が必要です。レイアウトや表示名の変更では無効になりません。理由に機密情報を入力しないでください。'])}</p>
    <p>{text(['Curated corpus', '選定したガイダンス'])}: {bestPracticeCorpus.version}</p>
    {error && <p role="alert">{error}</p>}
    <p role="status" data-testid="best-practice-counts">{states.map(([state, label]) =>
      `${text(label)}: ${groups.filter(group => group.outcome === state).reduce((count, group) => count + group.findings.length, 0)}`).join(' · ')}</p>
    {stale.length > 0 && <details data-testid="best-practice-stale">
      <summary>{text(['Previous decisions no longer match current evidence', '以前の判断は現在の証拠と一致しません'])} ({stale.length})</summary>
      <p>{text(['These decisions do not suppress current findings. Removed resources or changed rule/configuration evidence require review again.',
        'これらの判断は現在の結果を抑制しません。リソースの削除やルール・設定の証拠の変更後は、再レビューが必要です。'])}</p>
      <ul>{stale.map(entry => <li key={entry.token}><strong>{entry.resource}</strong>{entry.ruleId && <p><code>{entry.ruleId}</code></p>}
        <p>{text(entry.kind === 'exception' ? ['Accepted design exception', '承認したデザインの例外'] : ['Acknowledged', '確認済み'])}</p>
        {entry.rationale && <p>{entry.rationale}</p>}
        <details><summary>{text(['Previous fingerprint', '以前のフィンガープリント'])}</summary><code>{entry.token}</code></details>
        <button type="button" onClick={() => change(entry.token)}>{text(['Remove previous decision', '以前の判断を削除'])}</button></li>)}</ul>
    </details>}
    {states.map(([state, label]) => {
      const matching = groups.filter(group => group.outcome === state)
      if (!matching.length) return null
      return <section key={state} data-review-state={state}>
        <h3>{text(label)} ({matching.reduce((count, group) => count + group.findings.length, 0)})</h3>
        {matching.map(group => <ReviewGroup key={`${state}:${group.rule.id}`} group={group} acknowledgements={acknowledgements}
          text={text} onChange={change} onNavigate={onNavigate} />)}
      </section>
    })}
  </dialog>
}
