import { useEffect, useRef, useState } from 'react'
import { t, useLanguage } from '../i18n'
import { useWorkspaceSession } from '../workspace-context'
import { curriculum } from './curriculum'
import { beltProgress } from './progress-ledger'
import type { LearningStatusDetails } from './LearningStatusDetails'
import './learning-status.css'
import { useCloudSession } from '../cloud/useCloudSession'
import { progressStatusLabel } from '../cloud/progress-status'
import { nextBeltLabel } from './belt-progress-label'
import { BeltIcon } from './BeltIcon'

export function LearningStatus({ showIdentity = true }: { showIdentity?: boolean }) {
  const cloud = useCloudSession()
  const session = useWorkspaceSession(), state = session?.learningProgress, language = useLanguage()
  const { course, assessments } = curriculum
  const [fallbackOpen, setFallbackOpen] = useState(false)
  const open = session?.learningDetailsOpen ?? fallbackOpen
  const setOpen = session?.setLearningDetailsOpen ?? setFallbackOpen
  const [Panel, setPanel] = useState<typeof LearningStatusDetails>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (open && !Panel) void import('./LearningStatusDetails').then(({ LearningStatusDetails }) => setPanel(() => LearningStatusDetails), () => setFailed(true))
  }, [open, Panel])
  const trigger = useRef<HTMLButtonElement>(null)
  const progress = state?.ledger ? beltProgress(state.ledger, course, assessments) : undefined
  const unknown = t('Learning progress unavailable')
  const identity = cloud?.account?.name ?? t('Not signed in')
  const syncStatus = session?.cloudProgress && progressStatusLabel(session.cloudProgress.status, language, true)
  const beltLabel = progress?.belt.name[language] ?? unknown
  const compact = !!session?.presentationPreview && !showIdentity
  const localWarning = progress && state?.status !== 'saved'
    ? state?.status === 'session' ? t('Session only') : unknown : undefined
  const pointsUnit = t('points')
  const progressLabel = progress ? `${session?.presentationPreview ? `${progress.points} ${pointsUnit} · ` : ''}${nextBeltLabel(progress, language)}` : ''
  const description = `${identity} · ${course.title[language]} · ${progress ? `${progress.belt.name[language]} · ${progress.points} ${pointsUnit} · ${nextBeltLabel(progress, language)}` : unknown}${syncStatus ? ` · ${syncStatus}` : ''}`
  const warning = localWarning || session?.cloudProgress?.status === 'conflict' || session?.cloudProgress?.status === 'offline'
  return <>
    <button ref={trigger} type="button" className="learning-status-trigger" data-testid="learning-status"
      title={session?.presentationPreview ? `${t('Learning status')}: ${description}${localWarning ? ` · ${localWarning}` : ''}` : undefined}
      aria-label={!showIdentity ? `${t('Learning status')}: ${beltLabel}${localWarning ? ` · ${localWarning}` : ''}${progressLabel ? ` ${progressLabel}` : ''}${syncStatus ? ` · ${syncStatus}` : ''}` : undefined}
      aria-description={session?.presentationPreview ? `${t('Learning status')}: ${description}` : syncStatus}
      onKeyDown={(event) => { if (open && event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open && Panel ? 'local-learning-status' : undefined} onClick={() => setOpen(!open)}>
      {compact ? <>
        {progress ? <BeltIcon belt={progress.belt} width={30} height={25} /> : '?'}
        {warning && <span className="learning-status-warning" aria-hidden="true">!</span>}
      </> : <>{session?.presentationPreview ? <>
        {showIdentity && <span className="learning-status-identity">{identity}</span>}
        {progress ? <span className="learning-status-belt">
          <BeltIcon belt={progress.belt} />
          {beltLabel}
        </span> : unknown}
      </> : <>{identity} · {course.title[language]} - </>}{progress ? <>
        {!session?.presentationPreview && <>
        <BeltIcon belt={progress.belt} />
        {progress.belt.name[language]} · {progress.points} {pointsUnit}
        </>}
        {localWarning && <> · {localWarning}</>}
        {' '}<span className="learning-status-next" data-testid="learning-next-belt">{progressLabel}</span>
      </> : !session?.presentationPreview && unknown}
      {syncStatus && <span data-testid="learning-sync-summary"> · {syncStatus}</span>}</>}
    </button>
    {open && Panel && <Panel onClose={() => setOpen(false)} />}
    {open && !Panel && <span role="status">{failed
      ? t('Learning status details could not load. Reload to retry.')
      : t('Loading learning status...')}</span>}
  </>
}
