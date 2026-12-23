import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../i18n'
import type { PlatformDocument } from '../platform/contract'
import { contractVersion, engineVersion } from '../platform/contract'
import { useWorkspaceSession } from '../workspace-context'
import { concepts, text, type ConceptId } from './content'
import type { CourseGuidance } from './course-contract'
import { Explain } from './Explain'
import { GuidanceHighlight } from './GuidanceHighlight'
import { LearningInspection } from './LearningInspection'
import { focusGuidanceTarget } from './guidance-anchors'
import { inspectionScope, resolveGuidance, resolvePeeringGuidance, selectPrimaryGuidance } from './task-guidance'
import { sidebarLabels as labels } from './sidebar-content'
import { learningLabels, practiceLabels } from './practice-content'
import { practiceConflict, practiceObsoleteFailure, practiceReadFailure, practiceSaveFailure } from './practice-workspace'
import { practiceOwnershipFailure } from './practice-ownership'
import { lessonAddedForReturningLearner, lessonCanBeStarted, lessonHistory, orderedTasks, taskAccessibleAsCompleted, taskCompleted } from './runner'
import { requirementDescription, runnerLabels as runnerText } from './runner-content'
import { TrackOverview } from './TrackOverview'
import { prepareCourseScenario, scenarioTransitionConflict } from './course-transition'
import { BeltProgressSummary } from './BeltProgressSummary'
import { BeltAchievementDialog } from './BeltAchievementDialog'
import { BeltIcon } from './BeltIcon'
import './learning.css'

type PanelProps = {
  document: PlatformDocument
  onGuide?: (cue: CourseGuidance) => void
  onPause: () => void
}

export function LearningDialog(props: PanelProps) {
  const session = useWorkspaceSession()
  if (!session?.learningState || !session.learning) return null
  return <LearningPanel key={`${session.learning.bundle.course.id}:${session.learningState.reviewId ?? session.learningState.taskId ?? 'complete'}`} {...props} />
}

function LearningPanel({ document: workspace, onGuide, onPause }: PanelProps) {
  const language = useLanguage(), session = useWorkspaceSession()
  const runner = session!.learning!, state = session!.learningState!
  const bundle = runner.bundle
  const historyHeadings = language === 'ja' ? ['チャレンジ', '完了した版', '現在の版', '状態', '操作']
    : ['Challenge', 'Completed edition', 'Current edition', 'Status', 'Action']
  const instructions = orderedTasks(bundle)
  const availableUpdates = bundle.lessons.filter((item) => {
    const history = lessonHistory(bundle, state.completions, item)
    return history.status === 'updated' || !history.completed && lessonAddedForReturningLearner(bundle, state.completions, item)
  }).length
  const done = !state.taskId && !state.reviewId
  const reviewing = !!state.reviewId
  const index = done ? instructions.length - 1 : Math.max(0, instructions.findIndex((item) => item.task.id === (state.reviewId ?? state.taskId)))
  const { lesson, task } = instructions[index]
  const scenarioCompleted = lesson.tasks.filter((task) => taskCompleted(bundle, state.completions, task)).length
  const previous = instructions.slice(0, done ? instructions.length : index).reverse()
    .find(({ task }) => taskCompleted(bundle, state.completions, task))
  const following = instructions[index + 1]
  const check = bundle.checks.find((item) => item.id === task.checkId)!
  const primaryGuide = selectPrimaryGuidance(workspace, check, task.guidanceIds.map((id) => bundle.guidance.find((entry) => entry.id === id)!))
  const requirements = 'requirements' in check.params ? check.params.requirements ?? [] : []
  const [answerId, setAnswerId] = useState<string>()
  const [replayConfirm, setReplayConfirm] = useState(false)
  const [replayTarget, setReplayTarget] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [cue, setCue] = useState<CourseGuidance>()
  const [helpId, setHelpId] = useState<string>()
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [foreground, setForeground] = useState(document.visibilityState === 'visible')
  const [initialTopology] = useState(() => workspace.topology)
  const [guideRequest, setGuideRequest] = useState(0)
  const focusedGuide = useRef<{ request: number; target: HTMLElement } | undefined>(undefined)
  const job = useRef<AbortController | undefined>(undefined)
  const panel = useRef<HTMLElement>(null)
  const options = useRef<HTMLDetailsElement>(null)
  const inPractice = session?.practice?.courseId === bundle.course.id && session.practice.scenarioId === lesson.scenarioId
  const plan = useMemo(() => cue && inPractice ? resolveGuidance(workspace, cue) : undefined, [workspace, cue, inPractice])
  const anchorKey = JSON.stringify(plan?.anchors)
  const revealGuidance = useCallback((visible: boolean) => {
    const previous = focusedGuide.current
    if (visible && anchorKey && (previous?.request !== guideRequest || document.activeElement === previous.target
      || !previous.target.isConnected && document.activeElement === document.body)) {
      const target = focusGuidanceTarget(JSON.parse(anchorKey))
      if (target) focusedGuide.current = { request: guideRequest, target }
    }
  }, [anchorKey, guideRequest])
  const inspectionBlocked = !!inspectionScope(check) && state.feedback === 'requirements'
  const showFeedback = !reviewing && state.feedback && (['passed', 'incorrect', 'unassessed', 'progress'].includes(state.feedback)
    || (workspace.topology !== initialTopology || inspectionBlocked) && ['requirements', 'peering'].includes(state.feedback))
  useEffect(() => {
    runner.setAutomatic(foreground && !reviewing && !state.awaitingNext && !running && !confirm && !replayConfirm && !optionsOpen && !session?.obsoletePractice)
    return () => runner.setAutomatic(false)
  }, [runner, foreground, reviewing, state.awaitingNext, running, confirm, replayConfirm, optionsOpen, session?.obsoletePractice])
  useEffect(() => {
    const visibilityChanged = () => {
      if (document.visibilityState !== 'visible') runner.setAutomatic(false)
      setForeground(document.visibilityState === 'visible')
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    document.body.classList.add('learning-sidebar-open')
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged)
      document.body.classList.remove('learning-sidebar-open'); job.current?.abort()
    }
  }, [runner])
  useEffect(() => {
    if (state.celebration && document.activeElement === document.body) document.getElementById('learning-task')?.focus({ preventScroll: true })
  }, [state.celebration])
  useEffect(() => {
    if ((state.awaitingNext || reviewing) && (document.activeElement === document.body || panel.current?.contains(document.activeElement))) {
      document.getElementById('learning-debrief-title')?.focus({ preventScroll: true })
    }
  }, [state.awaitingNext, reviewing])
  const load = async (extend = false) => {
    const controller = new AbortController()
    job.current?.abort(); job.current = controller
    setRunning(true); setError(''); setCue(undefined)
    try {
      if (!session?.openPractice) throw new Error('unavailable')
      const { runBrowserSimulation } = await import('../platform/browser')
      if (controller.signal.aborted) return
      const prepared = prepareCourseScenario(bundle, lesson.scenarioId, extend ? session.practice : undefined)
      const admitted = await runBrowserSimulation({ contractVersion, engineVersion, operation: 'validate', document: prepared }, controller.signal)
      if (controller.signal.aborted) return
      if (admitted.status !== 'complete' || !admitted.document) throw new Error('Invalid scenario')
      await session.openPractice({ courseId: bundle.course.id, scenarioId: lesson.scenarioId, lessonVersion: lesson.contentVersion,
        document: admitted.document }, controller.signal, confirm)
      if (!controller.signal.aborted) setConfirm(false)
    } catch (error) {
      if (!controller.signal.aborted) setError(text(error instanceof Error && error.message === practiceObsoleteFailure ? practiceLabels.obsoleteHa
        : error instanceof Error && error.message === practiceReadFailure ? practiceLabels.practiceReadFailure
        : error instanceof Error && error.message === practiceConflict ? practiceLabels.practiceConflict
        : error instanceof Error && error.message === practiceOwnershipFailure ? practiceLabels.practiceOwnership
        : error instanceof Error && error.message === practiceSaveFailure ? practiceLabels.practiceStartFailure
        : error instanceof Error && error.message === scenarioTransitionConflict ? runnerText.transitionConflict : labels.unavailable, language))
    } finally { if (!controller.signal.aborted) setRunning(false) }
  }
  const loadAutomatically = useEffectEvent(() => { void load(true) })
  useEffect(() => {
    if (foreground && !done && !reviewing && !state.replayLessonId && !state.awaitingNext && !inPractice && !session?.obsoletePractice
      && (check.kind === 'scenario.loaded' || bundle.course.preparation === 'ungraded' && task.id === lesson.taskOrder[0])
      && session?.practice?.active && session.practice.courseId === bundle.course.id
      && bundle.scenarios.some((scenario) => scenario.id === session.practice?.scenarioId)) {
      let controller: AbortController | undefined
      const timer = setTimeout(() => { loadAutomatically(); controller = job.current }, 0)
      return () => { clearTimeout(timer); controller?.abort() }
    }
  }, [foreground, done, reviewing, state.replayLessonId, state.awaitingNext, inPractice, check.kind, task.id, lesson.taskOrder, bundle.course.preparation,
    session?.practice?.active, session?.practice?.courseId, session?.practice?.scenarioId, session?.obsoletePractice, bundle.course.id, bundle.scenarios])
  const guideButton = (id: string, primary = false) => {
    const guidance = resolvePeeringGuidance(workspace, bundle.guidance.find((item) => item.id === id)!)
    return <span className="learning-guide" key={id}
      onMouseEnter={() => setHelpId(id)} onMouseLeave={(event) => { if (!event.currentTarget.contains(document.activeElement)) setHelpId(undefined) }}>
      <button type="button" data-testid={`learning-guide-${id}`} aria-describedby={`${id}-help`}
        onFocus={() => setHelpId(id)} onBlur={() => setHelpId(undefined)}
        onKeyDown={(event) => { if (event.key === 'Escape' && helpId === id) { event.stopPropagation(); setHelpId(undefined) } }}
        onClick={() => {
          if (!primary) {
            if (options.current) options.current.open = false
            setOptionsOpen(false)
          }
          setHelpId(undefined)
          setCue(guidance)
          setGuideRequest((request) => request + 1)
          if (!resolveGuidance(workspace, guidance).reason) onGuide?.(guidance)
        }}>{text(primary ? labels.show : guidance.instruction, language)}</button>
      <span id={`${id}-help`} role="tooltip" hidden={helpId !== id}>{text(guidance.instruction, language)} {text(labels.navigation, language)}</span>
    </span>
  }
  return createPortal(<>
    {foreground && inPractice && !reviewing && check.kind === 'configuration.inspected' && state.observation
      && <LearningInspection observation={state.observation} prefixPresent={false} onObserve={(event) => runner.observe(event)} />}
    {!reviewing && state.awaitingNext && state.celebration?.belt && !state.celebration.beltDismissed
      && !bundle.course.belts.find((belt) => belt.id === state.celebration?.belt?.beltId)?.secondaryColor && <BeltAchievementDialog
      achievement={state.celebration.belt} onClose={() => runner.dismissBelt()} />}
    <aside ref={panel} id="learning-sidebar" className="learning-sidebar" aria-labelledby="learning-title" data-testid="learning-sidebar" onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onPause() }
    }}>
      <header><h2 id="learning-title" tabIndex={-1}>{text(learningLabels.learn, language)}</h2><button type="button" onClick={onPause}>{text(labels.pause, language)}</button></header>
      <p data-testid="learning-active-track"><strong>{text(bundle.course.title, language)}</strong></p>
      <p data-testid="learning-completion-count">{instructions.filter(({ task }) => taskCompleted(bundle, state.completions, task)).length} / {instructions.length} {text(runnerText.completed, language)}</p>
      <BeltProgressSummary lessonId={lesson.id} />
      {!!availableUpdates && <div className="learning-notice" data-testid="learning-updates-notice">
        <p>{language === 'ja' ? `新しいチャレンジまたは更新された版: ${availableUpdates} 件`
          : `${availableUpdates} new challenges or editions available`}</p>
        <button type="button" onClick={() => {
          setOptionsOpen(true)
          if (options.current) options.current.open = true
          requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('[data-testid="learning-challenge-history"]')?.focus())
        }}>{language === 'ja' ? 'チャレンジの履歴と更新を表示' : 'View challenge history and updates'}</button>
      </div>}
      {state.replayLessonId && <div className="learning-notice">
        <p>{lessonHistory(bundle, state.completions, lesson).completed ? text(runnerText.replaying, language)
          : (language === 'ja' ? 'このチャレンジを練習中です。以前の進捗は保持されます。'
            : 'Practicing this challenge. Your previous progress is preserved.')}</p>
        <button type="button" onClick={() => runner.resumeCurrent()}>{text(runnerText.return, language)}</button>
      </div>}
      {reviewing && <div className="learning-notice"><p>{text(runnerText.review, language)}</p>
        <button type="button" onClick={() => runner.review()}>{text(runnerText.return, language)}</button></div>}
      {done ? <section><h3 id="learning-task" tabIndex={-1}>{text(runnerText.done, language)}</h3><p>{text(runnerText.doneDetail, language)}</p></section> : <>
      <h3>{text(lesson.title, language)}</h3>
      {lesson.context && <details className="learning-scenario-background" open={task.id === lesson.taskOrder[0]}>
        <summary>{text(runnerText.scenarioBackground, language)}</summary>
        <p data-testid="learning-scenario-context">{text(lesson.context, language)}</p>
      </details>}
      <p className="learning-scenario-progress" data-testid="learning-scenario-progress">
        {text(runnerText.scenarioProgress, language)}: {scenarioCompleted} / {lesson.tasks.length} {text(runnerText.completed, language)}
        {' · '}{text(runnerText.remaining, language)}: {lesson.tasks.length - scenarioCompleted}
      </p>
      {task.orientation && !state.awaitingNext && !reviewing
        && <section data-testid="learning-orientation" aria-labelledby="learning-orientation-title">
          <h4 id="learning-orientation-title">{text(runnerText.orientation, language)}</h4>
          <p>{text(task.orientation, language)}</p>
        </section>}
      <section aria-labelledby="learning-task" data-testid="learning-task" data-task-id={task.id} aria-busy={state.running || running}>
        <h4 id="learning-task" tabIndex={-1} aria-live="polite">{text(task.title, language)}</h4>
        {(check.kind !== 'quiz.answered' || text(task.instruction, language) !== text(check.params.question, language))
          && <p data-testid="learning-task-instruction">{text(task.instruction, language)}</p>}
        {(state.awaitingNext || reviewing) && check.kind === 'quiz.answered' && <div data-testid="learning-completed-answer">
          <p>{text(check.params.question, language)}</p>
          <p><strong>{text(runnerText.completedAnswer, language)}: </strong>
            {text(check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!.text, language)}</p>
        </div>}
        {(state.awaitingNext || reviewing) && task.debrief ? <div className="learning-debrief" data-testid="learning-debrief">
          {!reviewing && state.celebration && <p className="learning-success" role="status" data-testid="learning-celebration">
            <strong>{text(runnerText.success, language)}{state.celebration.points > 0 && ` +${state.celebration.points} ${text(runnerText.points, language)}`}</strong>
          </p>}
          {!reviewing && state.celebration?.belt && <p className="learning-success" data-testid="learning-belt-earned">
            <BeltIcon belt={bundle.course.belts.find((belt) => belt.id === state.celebration!.belt!.beltId)!} />
            {text(bundle.course.belts.find((belt) => belt.id === state.celebration!.belt!.beltId)!.name, language)}
            {language === 'ja' ? 'を獲得！' : ' earned!'}
          </p>}
          <h5 id="learning-debrief-title" tabIndex={-1}>{text(check.kind === 'scenario.loaded' && !check.params.inspection ? runnerText.preparation : runnerText.learned, language)}</h5>
          {!reviewing && state.celebration?.explanation && !task.debrief.paragraphs.some((paragraph) =>
            text(paragraph, language) === text(state.celebration!.explanation!, language))
            && <p>{text(state.celebration.explanation, language)}</p>}
          {task.debrief.paragraphs.filter((paragraph) => text(paragraph, language) !== text(task.instruction, language))
            .map((paragraph, index) => <p key={index}>{text(paragraph, language)}</p>)}
          <ul className="learning-references">{task.debrief.references.map((reference) => <li key={reference.url}>
            <a href={reference.url} target="_blank" rel="noopener noreferrer"
              aria-label={`${text(reference.title, language)} — ${text(runnerText.newTab, language)}`}>{text(reference.title, language)}</a>
          </li>)}</ul>
        </div> : <>
        <p>{task.points} {text(runnerText.points, language)}</p>
        {!reviewing && !inPractice && !confirm && <button type="button" disabled={running} onClick={() => {
          runner.cancel(); setError('')
          if (session?.hasPractice) setConfirm(true)
          else void load()
        }}>{text(running ? labels.loading : labels.load, language)}</button>}
        {confirm && <div className="learning-notice" data-learning-confirm>
          <p>{text(session?.obsoletePractice ? practiceLabels.restartHaConfirm : labels.replace, language)}</p>
          <button type="button" disabled={running} onClick={() => { void load() }}>{text(running ? labels.loading : session?.obsoletePractice ? practiceLabels.replaceHaConfirm : labels.confirm, language)}</button>
          <button type="button" onClick={() => { job.current?.abort(); setRunning(false); setConfirm(false) }}>{text(labels.cancel, language)}</button>
        </div>}
        {error && <p role="alert">{error}</p>}
        {check.kind === 'quiz.answered' && !state.awaitingNext && !reviewing && <fieldset disabled={state.running || state.canContinue || running || !inPractice || session?.obsoletePractice}>
          <legend>{text(check.params.question, language)}</legend>
          {check.params.choices.map((choice) => <label className="learning-choice" key={choice.id}>
            <input type="radio" name={`answer-${task.id}`} value={choice.id} checked={answerId === choice.id}
              onChange={() => { runner.cancel(); setAnswerId(choice.id) }} /><span>{text(choice.text, language)}</span>
          </label>)}
        </fieldset>}
        {check.kind === 'quiz.answered' && !reviewing && inPractice && !state.canContinue
          && !['unassessed', 'progress'].includes(state.feedback ?? '') && <button type="button"
          disabled={!answerId || running || state.running} onClick={() => { void runner.assess(answerId) }}>{text(runnerText.submit, language)}</button>}
        {!reviewing && inPractice && primaryGuide && guideButton(primaryGuide.id, true)}
        {cue && plan?.reason && <p role="status">{text(labels[plan.reason], language)}</p>}
        {task.hints.reduceRight<ReactNode>((next, hint, index) =>
          <details data-testid={`learning-hint-${index + 1}`}><summary>{text(learningLabels.hint, language)} {index + 1}</summary><p>{text(hint, language)}</p>{next}</details>, null)}
        {showFeedback && <div role="status" data-testid="learning-feedback">
          {inspectionBlocked && <p>{text(runnerText.inspectionBlocked, language)}</p>}
          {inspectionScope(check) && state.feedback === 'unassessed' && <p>{text(runnerText.inspectionUnassessed, language)}</p>}
          <p>{text(state.feedback === 'requirements' && !state.unmet.length
            ? runnerText.configuration : runnerText[state.feedback!], language)}</p>
          {state.explanation && state.feedback !== 'passed' && <p>{text(state.explanation, language)}</p>}
          {!!state.unmet.length && <details><summary>{text(runnerText.conditions, language)}</summary><ul>{state.unmet.map((id) => {
            const requirement = requirements.find((entry) => entry.id === id)
            return requirement && <li key={id}>{text(requirementDescription(requirement), language)}</li>
          })}</ul></details>}
          {['unassessed', 'progress'].includes(state.feedback!) && <button type="button" disabled={state.running || running}
            onClick={() => { void runner.assess(answerId) }}>{text(runnerText.retry, language)}</button>}
        </div>}
        </>}
      </section>
      </>}
      <nav className="learning-actions" aria-label={language === 'ja' ? '学習ステップ' : 'Learning steps'}>
        <button type="button" disabled={!previous} onClick={() => { if (previous) runner.review(previous.task.id) }}>{text(runnerText.back, language)}</button>
        {reviewing ? <button type="button" onClick={() => {
          runner.review(following && following.task.id !== state.taskId && taskCompleted(bundle, state.completions, following.task) ? following.task.id : undefined)
        }}>{text(runnerText.next, language)}</button>
          : state.awaitingNext && <button type="button" data-testid="learning-next" onClick={() => runner.advance()}>{text(runnerText.next, language)}</button>}
      </nav>
      <details ref={options} onToggle={(event) => setOptionsOpen(event.currentTarget.open)}><summary>{text(labels.options, language)}</summary>
      <p>{text(runnerText.automatic, language)}</p>
      <p>{text(lesson.objective, language)}</p>
      {!!task.guidanceIds.length && <details><summary>{text(labels.navigationHelp, language)}</summary>
        <p>{text(labels.navigation, language)}</p>
        {task.guidanceIds.map((id) => id === primaryGuide?.id || !inPractice || reviewing || done || state.awaitingNext
          ? <p key={id}>{text(bundle.guidance.find((entry) => entry.id === id)!.instruction, language)}</p> : guideButton(id))}
      </details>}
      <button type="button" onClick={() => session?.setLearningDetailsOpen?.(true)}>{language === 'ja' ? '学習の進捗とデータ' : 'Learning progress & data'}</button>
      <TrackOverview />
      <section tabIndex={-1} data-testid="learning-challenge-history" aria-label={language === 'ja' ? 'チャレンジの履歴と更新' : 'Challenge history and updates'}>
        <h4>{language === 'ja' ? 'チャレンジの履歴と更新' : 'Challenge history and updates'}</h4>
        <p>{language === 'ja' ? '完了済みのチャレンジは通常の更新後も次のチャレンジへのアクセスを保持します。再練習しても同じ報酬は重複しません。'
          : 'Completed challenges keep access to later challenges after ordinary updates. Replay does not repeat earned awards.'}</p>
        <p>{language === 'ja' ? 'タスク数は現在の評価の合格数であり、過去のチャレンジの完了数ではありません。'
          : 'Task counts reflect current assessment passes, not historical challenge completion.'}</p>
        <p>{language === 'ja' ? '追加されたチャレンジを開始したり、更新された版を再練習できます。以前の進捗をリセットする必要はありません。'
          : 'Start newly added challenges or replay updated editions without resetting your previous progress.'}</p>
        <div className="learning-history-scroll" tabIndex={0} role="region" aria-label={language === 'ja' ? 'チャレンジ一覧' : 'Challenge table'}>
        <table className="learning-history-table" role="table">
          <thead role="rowgroup"><tr role="row">{historyHeadings.map((heading) => <th role="columnheader" scope="col" key={heading}>{heading}</th>)}</tr></thead>
          <tbody role="rowgroup">{bundle.lessons.map((item) => {
          const history = lessonHistory(bundle, state.completions, item)
          const added = lessonAddedForReturningLearner(bundle, state.completions, item)
          const blocked = !lessonCanBeStarted(bundle, state.completions, item.id)
          return <tr role="row" key={item.id} data-testid={`learning-challenge-history-${item.id}`}>
            <th role="rowheader" scope="row">{text(item.title, language)}</th>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{historyHeadings[1]}</span>
              {!history.completed ? (language === 'ja' ? '未完了' : 'Not completed')
              : history.version === undefined ? (language === 'ja' ? '過去に完了 · 版の記録なし' : 'Previously completed · edition not recorded')
                : (language === 'ja' ? `第 ${history.version} 版を完了` : `Edition ${history.version} completed`)}
              {history.completedAt && <><br /><time dateTime={history.completedAt}>
                {new Date(history.completedAt).toLocaleDateString(language)}
              </time></>}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{historyHeadings[2]}</span>
              {language === 'ja' ? `第 ${item.contentVersion} 版` : `Edition ${item.contentVersion}`}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{historyHeadings[3]}</span>
              {history.status === 'updated' ? (language === 'ja' ? '新版が利用可能' : 'New edition available')
              : !history.completed && added ? (blocked
                ? (language === 'ja' ? '新しいチャレンジ · 前提チャレンジが未完了' : 'New challenge · prerequisites not completed')
                : (language === 'ja' ? '新しいチャレンジ' : 'New challenge'))
                : history.completed ? (language === 'ja' ? '完了済み' : 'Completed')
                  : blocked ? (language === 'ja' ? '前提チャレンジが未完了' : 'Prerequisites not completed')
                    : (language === 'ja' ? '開始可能' : 'Available')}</td>
            <td role="cell"><span className="learning-history-label" aria-hidden="true">{historyHeadings[4]}</span>
              <button type="button" disabled={state.running || running || blocked} onClick={() => { setReplayTarget(item.id); setReplayConfirm(true) }}>
              {!history.completed ? (language === 'ja' ? 'チャレンジを開始' : 'Start challenge')
                : (language === 'ja' ? '現在の版を再練習' : 'Replay current edition')}
            </button></td>
          </tr>
        })}</tbody></table></div>
      </section>
      <div className="learning-actions">
        {cue && <button type="button" onClick={() => setCue(undefined)}>{text(labels.stop, language)}</button>}
        {inPractice && !reviewing && !done && <button type="button" disabled={running} onClick={() => {
          runner.cancel(); setConfirm(true); setError('')
          requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[data-learning-confirm] button')?.focus())
        }}>{text(labels.restart, language)}</button>}
        <button type="button" disabled={state.running || running} onClick={() => { setReplayTarget(lesson.id); setReplayConfirm(true) }}>{text(runnerText.replay, language)}</button>
      </div>
      {replayConfirm && <div className="learning-notice"><p>{text(runnerText.replayNotice, language)}</p>
        <p>{language === 'ja' ? 'チャレンジの開始だけでは、現在の練習キャンバスは置き換わりません。読み込みまたは再開始時に確認します。'
          : 'Starting this challenge does not replace your current practice canvas. Loading or restarting its network requires confirmation.'}</p>
        <p>{text(bundle.lessons.find((item) => item.id === replayTarget)?.title ?? lesson.title, language)}</p>
        <button type="button" onClick={() => { setReplayConfirm(false); runner.replayLesson(replayTarget ?? lesson.id) }}>{text(runnerText.replayConfirm, language)}</button>
        <button type="button" onClick={() => setReplayConfirm(false)}>{text(labels.cancel, language)}</button>
      </div>}
      <nav aria-label={text(runnerText.outline, language)}><details><summary>{text(runnerText.outline, language)}</summary><ol>{instructions.map((item) => {
        const completed = taskCompleted(bundle, state.completions, item.task)
        const optional = !completed && taskAccessibleAsCompleted(bundle, state.completions, item.task)
        const current = item.task.id === state.taskId
        return <li key={item.task.id} aria-current={current ? 'step' : undefined}>
          {completed ? <button type="button" onClick={() => runner.review(item.task.id)}>{text(item.task.title, language)} — {text(runnerText.completed, language)}</button>
            : <span>{text(item.task.title, language)} — {optional ? (language === 'ja' ? '任意の更新' : 'Optional update')
              : text(current ? runnerText.current : runnerText.locked, language)}</span>}
        </li>
      })}</ol></details>
      </nav>
      <details><summary>{text(labels.help, language)}</summary>{(Object.keys(concepts) as ConceptId[]).map((id) => <Explain key={id} concept={id} />)}</details>
      </details>
    </aside>
    {!state.awaitingNext && plan?.anchors && <GuidanceHighlight key={guideRequest} anchors={plan.anchors} onVisibility={revealGuidance} />}
  </>, document.body)
}
