import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from 'react'
import { t, useLanguage } from './i18n'

export type FeedbackFailure = 'invalid-json' | 'import-rejected' | 'flow-execution-failed' | 'routing-check-failed' | 'document-save-failed'

const FeedbackDialog = lazy(() => import('./FeedbackDialog').then(module => ({ default: module.FeedbackDialog })))
const ReportContext = createContext<((failure: FeedbackFailure, opener: HTMLButtonElement) => void) | undefined>(undefined)

export function FeedbackEntry({ onClose, failure, opener }: {
  onClose: () => void; failure?: FeedbackFailure; opener?: HTMLButtonElement
}) {
  return <Suspense fallback={null}><FeedbackDialog onClose={onClose} failure={failure} opener={opener} /></Suspense>
}

export function ContextualFeedback({ children }: { children: ReactNode }) {
  const [report, setReport] = useState<{ failure: FeedbackFailure; opener: HTMLButtonElement }>()
  return <ReportContext value={(failure, opener) => setReport({ failure, opener })}>
    {children}
    {report && <FeedbackEntry {...report} onClose={() => setReport(undefined)} />}
  </ReportContext>
}

export function ReportProblem({ failure }: { failure: FeedbackFailure }) {
  const report = useContext(ReportContext)
  useLanguage()
  if (!report || window.desktopSimulator) return null
  return <button type="button" onClick={event => report(failure, event.currentTarget)}>{t('Report a problem')}</button>
}
