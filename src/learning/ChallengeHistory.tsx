import { useState } from 'react'
import { useLanguage } from '../i18n'
import type { CourseBundle } from './course-contract'
import { text } from './content'
import { lessonAddedForReturningLearner, lessonCanBeStarted, lessonHistory, type TaskCompletion } from './runner'
import './challenge-history.css'

export function ChallengeHistory({ bundle, completions, busy, onSelect, headingLevel = 4 }: {
  bundle: CourseBundle
  completions: readonly TaskCompletion[]
  busy: boolean
  onSelect: (lessonId: string) => void
  headingLevel?: 3 | 4
}) {
  const language = useLanguage()
  const [updatesOnly, setUpdatesOnly] = useState(false)
  const headings = language === 'ja' ? ['チャレンジ', '完了した版', '現在の版', '状態', '操作']
    : ['Challenge', 'Completed edition', 'Current edition', 'Status', 'Action']
  const Heading = headingLevel === 3 ? 'h3' : 'h4'
  const rows = bundle.lessons.map(item => {
    const history = lessonHistory(bundle, completions, item)
    const added = lessonAddedForReturningLearner(bundle, completions, item)
    return { item, history, added, update: history.status === 'updated' || (!history.completed && added) }
  })
  const updateCount = rows.filter(row => row.update).length
  return <section tabIndex={-1} data-testid="learning-challenge-history" aria-label={language === 'ja' ? 'チャレンジの履歴と更新' : 'Challenge history and updates'}>
    <Heading>{language === 'ja' ? 'チャレンジの履歴と更新' : 'Challenge history and updates'}</Heading>
    <p>{language === 'ja' ? '完了済みのチャレンジは通常の更新後も次のチャレンジへのアクセスを保持します。再練習しても同じ報酬は重複しません。'
      : 'Completed challenges keep access to later challenges after ordinary updates. Replay does not repeat earned awards.'}</p>
    <p>{language === 'ja' ? 'タスク数は現在の評価の合格数であり、過去のチャレンジの完了数ではありません。'
      : 'Task counts reflect current assessment passes, not historical challenge completion.'}</p>
    <p>{language === 'ja' ? '追加されたチャレンジを開始したり、更新された版を再練習できます。以前の進捗をリセットする必要はありません。'
      : 'Start newly added challenges or replay updated editions without resetting your previous progress.'}</p>
    <label className="learning-history-filter">
      <input type="checkbox" checked={updatesOnly} onChange={(event) => setUpdatesOnly(event.target.checked)} />
      {language === 'ja' ? '新しいチャレンジと更新された版のみ表示' : 'Only show new or updated challenges'}
    </label>
    <p role="status">{language === 'ja' ? `新しいチャレンジまたは更新された版: ${updateCount} 件`
      : updateCount ? `${updateCount} new challenges or editions available` : 'No new challenges or editions are available.'}</p>
    <div className="learning-history-scroll" tabIndex={0} role="region" aria-label={language === 'ja' ? 'チャレンジ一覧' : 'Challenge table'}>
      <table className="learning-history-table" role="table">
        <thead role="rowgroup"><tr role="row">{headings.map(heading => <th role="columnheader" scope="col" key={heading}>{heading}</th>)}</tr></thead>
        <tbody role="rowgroup">{rows.filter(row => !updatesOnly || row.update).map(({ item, history, added, update }) => {
          const blocked = !lessonCanBeStarted(bundle, completions, item.id)
          return <tr role="row" key={item.id} data-testid={`learning-challenge-history-${item.id}`} data-update={update}>
            <th role="rowheader" scope="row">{text(item.title, language)}
              {update && <span className="learning-history-update-label">{history.status === 'updated'
                ? (language === 'ja' ? '更新あり' : 'Updated') : (language === 'ja' ? '新規' : 'New')}</span>}</th>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{headings[1]}</span>
              {!history.completed ? (language === 'ja' ? '未完了' : 'Not completed')
                : history.version === undefined ? (language === 'ja' ? '過去に完了 · 版の記録なし' : 'Previously completed · edition not recorded')
                  : (language === 'ja' ? `第 ${history.version} 版を完了` : `Edition ${history.version} completed`)}
              {history.completedAt && <><br /><time dateTime={history.completedAt}>
                {new Date(history.completedAt).toLocaleDateString(language)}
              </time></>}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{headings[2]}</span>
              {language === 'ja' ? `第 ${item.contentVersion} 版` : `Edition ${item.contentVersion}`}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{headings[3]}</span>
              {history.status === 'updated' ? (language === 'ja' ? '新版が利用可能' : 'New edition available')
                : !history.completed && added ? (blocked
                  ? (language === 'ja' ? '新しいチャレンジ · 前提チャレンジが未完了' : 'New challenge · prerequisites not completed')
                  : (language === 'ja' ? '新しいチャレンジ' : 'New challenge'))
                  : history.completed ? (language === 'ja' ? '完了済み' : 'Completed')
                    : blocked ? (language === 'ja' ? '前提チャレンジが未完了' : 'Prerequisites not completed')
                      : (language === 'ja' ? '開始可能' : 'Available')}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{headings[4]}</span>
              <button type="button" disabled={busy || blocked} onClick={() => onSelect(item.id)}>
                {!history.completed ? (language === 'ja' ? 'チャレンジを開始' : 'Start challenge')
                  : (language === 'ja' ? '現在の版を再練習' : 'Replay current edition')}
              </button></td>
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}
