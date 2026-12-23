import { useLanguage } from '../i18n'
import { useWorkspaceSession } from '../workspace-context'
import { curriculum } from './curriculum'
import { beltProgress } from './progress-ledger'
import { beltStages } from './belt-stages'
import { learningTracks } from './tracks'
import { BeltIcon } from './BeltIcon'
import { BlackBeltBadge } from './BlackBeltBadge'
import './learning-achievements.css'

export function LearningAchievements() {
  const language = useLanguage(), session = useWorkspaceSession()
  const ledger = session?.learningProgress?.ledger
  const { course, assessments } = curriculum
  const progress = ledger ? beltProgress(ledger, course, assessments) : undefined
  const rank = progress ? course.belts.findIndex(belt => belt.id === progress.belt.id) : undefined
  const milestones = course.belts.slice(1)
  const stages = beltStages[course.id] ?? []
  return <details className="learning-achievements" data-testid="learning-achievements" open={progress?.belt.id === 'black'}>
    <summary>{language === 'ja' ? '実績とバッジ' : 'Achievements & badges'}</summary>
    <section aria-label={language === 'ja' ? 'Azure ルーティングの実績' : 'Azure Routing achievements'}>
      <h3>{language === 'ja' ? 'Azure ルーティング' : 'Azure Routing'}</h3>
      {progress && rank !== undefined ? <>
        <p>{progress.belt.name[language]} · {progress.points} {language === 'ja' ? 'ポイント' : 'points'}</p>
        <p id="learning-achievements-progress">{language === 'ja'
          ? `帯のマイルストーン ${rank} / ${milestones.length} 達成`
          : `${rank} / ${milestones.length} belt milestones earned`}</p>
        <progress value={rank} max={milestones.length} aria-labelledby="learning-achievements-progress" />
        {progress.next && <p>{language === 'ja'
          ? `次：${progress.next.name.ja} · あと ${progress.pointsRemaining} ポイント · 必須チェックポイント残り ${progress.checkpointsRemaining.length}`
          : `Next: ${progress.next.name.en} · ${progress.pointsRemaining} points remaining · ${progress.checkpointsRemaining.length} required checkpoints remaining`}</p>}
        <p>{language === 'ja'
          ? '獲得済みの実績は保持されます。新しいチャレンジや改訂版の進捗は「チャレンジの履歴と更新」で確認できます。'
          : 'Earned achievements are retained. Challenge history and updates shows progress on added challenges and updated editions.'}</p>
        {progress.belt.id === 'black' ? <BlackBeltBadge /> : <div className="learning-badge-locked" data-testid="learning-badge-locked">
          <BeltIcon belt={course.belts.at(-1)!} width={72} height={60} />
          <p><strong>{language === 'ja' ? 'Azure ルーティング · 黒帯バッジ' : 'Azure Routing · Black Belt badge'}</strong></p>
          <p>{language === 'ja' ? '未解除：このトラックの黒帯を獲得するとダウンロードできます。' : 'Locked: earn Black Belt in this track to unlock the downloadable badge.'}</p>
        </div>}
        <ol className="learning-achievement-grid">
          {milestones.map((belt, index) => {
            const earned = index < rank
            const stage = stages.find(stage => stage.beltId === belt.id)
            return <li key={belt.id} data-testid={`learning-achievement-${belt.id}`} data-earned={earned}>
              <BeltIcon belt={belt} width={42} height={35} />
              <strong>{belt.name[language]}</strong>
              <span>{earned ? (language === 'ja' ? '獲得済み' : 'Earned') : (language === 'ja' ? '未獲得' : 'Locked')}</span>
              {stage && <span>{stage.title[language]}</span>}
              <span>{language === 'ja' ? `累計 ${belt.pointsRequired} ポイントと必須チェックポイント` : `${belt.pointsRequired} total points and required checkpoints`}</span>
            </li>
          })}
        </ol>
      </> : <p role="status">{language === 'ja'
        ? '学習履歴を利用できないため、実績を判定できません。学習データの復元オプションを確認してください。'
        : 'Learning history is unavailable, so achievements cannot be determined. Check the learning data recovery options.'}</p>}
    </section>
    <section aria-label={language === 'ja' ? '今後のトラック' : 'Future tracks'}>
      <h3>{language === 'ja' ? '今後のトラック' : 'Future tracks'}</h3>
      <ul>{learningTracks.filter(track => track.status === 'planned').map(track => <li key={track.id}>
        {track.title[language]} — {language === 'ja' ? '計画中 · 進捗やバッジはまだありません' : 'Planned · no progress or badges yet'}
      </li>)}</ul>
    </section>
    <p>{language === 'ja'
      ? '実績はトラック別の学習履歴に基づきます。公式の認定資格や第三者による検証ではありません。'
      : 'Achievements reflect your learning history within each track, not an official certification or independent verification.'}</p>
  </details>
}
