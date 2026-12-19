import { ThemeSelector } from './ThemeSelector'
import { LanguageSelector } from './LanguageSelector'
import { useWorkspaceSession } from './workspace-context'
import { t, useLanguage } from './i18n'
import { lazy, Suspense, useState } from 'react'
import { LearningStatus } from './learning/LearningStatus'
import { CloudMenu } from './cloud/CloudMenu'
import { PresentationGroup } from './WorkspacePresentation'
import { CanvasStyleSettings, WorkspaceActionsToggle } from './CanvasPresentation'
import { DocumentArtifactStatus } from './DocumentActions'
import { PlatformLinks } from './PlatformLinks'

const FeedbackDialog = lazy(() => import('./FeedbackDialog').then(module => ({ default: module.FeedbackDialog })))

export function WorkspaceMenu() {
  return <>
    <WorkspaceActionsToggle />
    <DocumentArtifactStatus />
  </>
}

export function WorkspaceLibraryButton() {
  const session = useWorkspaceSession()
  const language = useLanguage()
  return session && <>
    <button type="button" onClick={session.newDocument} disabled={!session.newDocument}>{language === 'ja' ? '新しいトポロジ' : 'New topology'}</button>
    <button type="button" data-testid="workspace-library-open" onClick={session.openLibrary}>{language === 'ja' ? 'ワークスペース' : 'Workspace'}</button>
  </>
}

export function WorkspaceViewMenu() {
  return <PresentationGroup label={t('View')}>
    <ThemeSelector />
    <LanguageSelector />
    <CanvasStyleSettings />
  </PresentationGroup>
}

export function WorkspaceHelpMenu() {
  const language = useLanguage()
  const [feedbackOpen, setFeedbackOpen] = useState(() =>
    !window.desktopSimulator && new URLSearchParams(location.search).get('feedback') === '1')
  return <>
    <PresentationGroup label={t('Help')} title={t('Help & feedback')}>
      <button onClick={() => window.open(language === 'ja' ? '/docs/index.html?lang=ja' : '/docs/index.html', '_blank', 'noopener,noreferrer')}>{t('Docs')}</button>
      <button disabled={!!window.desktopSimulator} onClick={() => setFeedbackOpen(true)}>{t('Feedback')}</button>
      <PlatformLinks />
      <small className="muted" data-testid="app-version">AzNetSim {import.meta.env.VITE_APP_VERSION}</small>
    </PresentationGroup>
    {feedbackOpen && <Suspense fallback={null}><FeedbackDialog onClose={() => setFeedbackOpen(false)} /></Suspense>}
  </>
}

export function WorkspaceAccountStatus() {
  return <div className="workspace-account-status" data-testid="account-belt-status"><CloudMenu status /><LearningStatus showIdentity={false} /></div>
}
