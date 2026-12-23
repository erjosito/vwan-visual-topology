import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '../i18n'
import { useWorkspaceSession } from '../workspace-context'
import type { CourseBundle } from './course-contract'
import { ChallengeHistory } from './ChallengeHistory'
import { lessonCanBeStarted, lessonHistory } from './runner'
import { ChallengeStartDialog } from './ChallengeStartDialog'

export function LearningHistoryEntry({ onStart }: { onStart: () => void }) {
  const session = useWorkspaceSession(), language = useLanguage()
  const ledger = session?.learningProgress?.ledger
  const [bundle, setBundle] = useState<CourseBundle>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [target, setTarget] = useState<string>()
  const owner = useRef<{ load: NonNullable<typeof session>['loadLearning']; ledger: typeof ledger } | undefined>(undefined)
  useEffect(() => {
    owner.current = { load: session?.loadLearning, ledger }
    return () => { owner.current = undefined }
  }, [session?.loadLearning, ledger])
  const load = async () => {
    setBusy(true); setFailed(false)
    try { setBundle((await import('./curriculum-v2')).curriculumV2Bundle) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  const start = async () => {
    const loadLearning = session?.loadLearning
    if (!target || !bundle || !ledger || !loadLearning || !lessonCanBeStarted(bundle, ledger.completions, target)) {
      setFailed(true); return
    }
    setBusy(true); setFailed(false)
    try {
      const runner = await loadLearning()
      if (owner.current?.load !== loadLearning || owner.current.ledger !== ledger) {
        if (owner.current) setFailed(true)
        return
      }
      runner.replayLesson(target)
      session?.setLearningView?.({ open: true })
      onStart()
    } catch { if (owner.current) setFailed(true) }
    finally { if (owner.current) setBusy(false) }
  }
  const lesson = bundle?.lessons.find(lesson => lesson.id === target)
  const failureMessage = language === 'ja' ? '履歴を読み込めないか、進捗が変更されました。履歴を確認して再試行してください。'
    : 'History could not load or progress changed. Review the history and try again.'
  return <details className="learning-history-entry" data-testid="learning-history-entry" onToggle={(event) => {
    if (event.currentTarget.open && ledger && !bundle && !busy) void load()
  }}>
    <summary>{language === 'ja' ? 'チャレンジの履歴と更新' : 'Challenge history and updates'}</summary>
    {!ledger ? <p role="status">{language === 'ja'
      ? '学習履歴を利用できません。学習データの復元オプションを確認してください。'
      : 'Learning history is unavailable. Check the learning data recovery options.'}</p>
      : bundle && <ChallengeHistory bundle={bundle} completions={ledger.completions}
        busy={busy || !!session?.learningState?.running} onSelect={(id) => { setTarget(id); setFailed(false) }} headingLevel={3} />}
    {lesson && bundle && ledger && <ChallengeStartDialog title={lesson.title[language]}
      completed={lessonHistory(bundle, ledger.completions, lesson).completed} busy={busy || !!session?.learningState?.running}
      error={failed ? failureMessage : undefined} onConfirm={() => { void start() }} onCancel={() => setTarget(undefined)} />}
    {busy && <p role="status">{language === 'ja' ? '読み込み中…' : 'Loading…'}</p>}
    {failed && !lesson && <div role="alert">
      <p>{failureMessage}</p>
      {!bundle && <button type="button" disabled={busy} onClick={() => { void load() }}>{language === 'ja' ? '再試行' : 'Retry'}</button>}
    </div>}
  </details>
}
