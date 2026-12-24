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
import { lessonAddedForReturningLearner, lessonHistory, orderedTasks, taskAccessibleAsCompleted, taskCompleted } from './runner'
import { requirementDescription, runnerLabels as runnerText } from './runner-content'
import { TrackOverview } from './TrackOverview'
import { prepareCourseScenario, scenarioTransitionConflict } from './course-transition'
import { BeltProgressSummary } from './BeltProgressSummary'
import { BeltAchievementDialog } from './BeltAchievementDialog'
import { BeltIcon } from './BeltIcon'
import { ChallengeHistory } from './ChallengeHistory'
import { ChallengeStartDialog } from './ChallengeStartDialog'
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
  const pathObservations = state.nativeObservations?.filter((entry) => entry.view === 'path-forward' || entry.view === 'path-return') ?? []
  const pathObserved = pathObservations.length === 2 && pathObservations.every((entry) => state.nativeObservedTokens?.includes(entry.token))
  const primaryGuide = selectPrimaryGuidance(workspace, check, task.guidanceIds.map((id) => bundle.guidance.find((entry) => entry.id === id)!), pathObserved)
  const context = lesson.context ? text(lesson.context, language).split('\n\n') : []
  const historicalPractice = session?.practice?.courseId === bundle.course.id
    && (lesson.id === 'v2-handover' && session.practice.scenarioId === 'v2-handover'
      || lesson.id === 'v2-segmentation' && session.practice.scenarioId === lesson.scenarioId
        && !workspace.topology.vnets.some((vnet) => vnet.id === 'red-west'))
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
  const replayLesson = bundle.lessons.find(item => item.id === replayTarget) ?? lesson
  return createPortal(<>
    {replayConfirm && <ChallengeStartDialog title={text(replayLesson.title, language)}
      completed={lessonHistory(bundle, state.completions, replayLesson).completed} busy={state.running || running}
      onConfirm={() => { setReplayConfirm(false); runner.replayLesson(replayLesson.id) }}
      onCancel={() => setReplayConfirm(false)} />}
    {foreground && inPractice && !reviewing && check.kind === 'configuration.inspected' && state.observation
      && <LearningInspection observation={state.observation} prefixPresent={false} onObserve={(event) => runner.observe(event)} />}
    {!reviewing && state.awaitingNext && state.celebration?.belt && !state.celebration.beltDismissed
      && !bundle.course.belts.find((belt) => belt.id === state.celebration?.belt?.beltId)?.secondaryColor && <BeltAchievementDialog
      achievement={state.celebration.belt} onClose={() => runner.dismissBelt()} />}
    <aside ref={panel} id="learning-sidebar" className="learning-sidebar" aria-labelledby="learning-title" data-testid="learning-sidebar" onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onPause() }
    }}>
      <header><h2 id="learning-title" tabIndex={-1}>{text(learningLabels.learn, language)}</h2><button type="button" onClick={onPause}>{text(labels.pause, language)}</button></header>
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
      {context.length > 1 && <p className="learning-situation" data-testid="learning-situation">{context[0]}</p>}
      {!!context.length && <details className="learning-scenario-background" open={context.length === 1 && task.id === lesson.taskOrder[0]}>
        <summary>{text(runnerText.scenarioBackground, language)}</summary>
        <div data-testid="learning-scenario-context">{(context.length > 1 ? context.slice(1) : context).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
      </details>}
      <p className="learning-scenario-progress" data-testid="learning-scenario-progress">
        {text(runnerText.scenarioProgress, language)}: {scenarioCompleted} / {lesson.tasks.length} {text(runnerText.completed, language)}
        {' · '}{text(runnerText.remaining, language)}: {lesson.tasks.length - scenarioCompleted}
      </p>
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
        {!reviewing && !inPractice && !confirm && <button type="button" disabled={running} onClick={() => {
          runner.cancel(); setError('')
          if (session?.hasPractice) setConfirm(true)
          else void load()
        }}>{text(running ? labels.loading : labels.load, language)}</button>}
        {historicalPractice && !reviewing && <p className="learning-notice" data-testid="learning-historical-recovery">
          {language === 'ja'
            ? '保存済みの練習は過去の構成です。編集内容をエクスポートしてから、この版を読み込み、置換を明示的に確認してください。ドラフトは自動変換されません。過去の XP と実績は保持されますが、この版の証拠にはなりません。'
            : 'Your saved practice uses the historical design. Export edits before loading this edition and explicitly confirming replacement. Drafts are not converted automatically. Historical XP and achievements remain, but are not evidence for this edition.'}
        </p>}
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
        {task.orientation && <details data-testid="learning-orientation">
          <summary>{text(runnerText.orientation, language)}</summary>
          <p>{text(task.orientation, language)}</p>
        </details>}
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
      <p data-testid="learning-active-track"><strong>{text(bundle.course.title, language)}</strong></p>
      <p data-testid="learning-completion-count">{instructions.filter(({ task }) => taskCompleted(bundle, state.completions, task)).length} / {instructions.length} {text(runnerText.completed, language)}</p>
      <p>{text(task.title, language)}: {task.points} {text(runnerText.points, language)}</p>
      <BeltProgressSummary lessonId={lesson.id} />
      <p>{text(runnerText.automatic, language)}</p>
      <p>{text(lesson.objective, language)}</p>
      {!!task.guidanceIds.length && <details><summary>{text(labels.navigationHelp, language)}</summary>
        <p>{text(labels.navigation, language)}</p>
        {task.guidanceIds.map((id) => id === primaryGuide?.id || !inPractice || reviewing || done || state.awaitingNext
          ? <p key={id}>{text(bundle.guidance.find((entry) => entry.id === id)!.instruction, language)}</p> : guideButton(id))}
      </details>}
      <button type="button" onClick={() => session?.setLearningDetailsOpen?.(true)}>{language === 'ja' ? '学習の進捗とデータ' : 'Learning progress & data'}</button>
      <TrackOverview />
      <ChallengeHistory bundle={bundle} completions={state.completions} busy={state.running || running}
        onSelect={(id) => { setReplayTarget(id); setReplayConfirm(true) }} />
      <div className="learning-actions">
        {cue && <button type="button" onClick={() => setCue(undefined)}>{text(labels.stop, language)}</button>}
        {inPractice && !reviewing && !done && <button type="button" disabled={running} onClick={() => {
          runner.cancel(); setConfirm(true); setError('')
          requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[data-learning-confirm] button')?.focus())
        }}>{text(labels.restart, language)}</button>}
        <button type="button" disabled={state.running || running} onClick={() => { setReplayTarget(lesson.id); setReplayConfirm(true) }}>{text(runnerText.replay, language)}</button>
      </div>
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
