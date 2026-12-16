import type { ReactNode } from 'react'
import { t } from './i18n'
import { useWorkspaceSession } from './workspace-context'
import { PresentationGroup } from './WorkspacePresentation'
import type { ContextAction } from './TopologyContextMenu'
import { contextActionDisabled } from './context-actions'
import { WorkspaceHelpMenu, WorkspaceLibraryButton, WorkspaceViewMenu } from './WorkspaceSession'

export function WorkspaceCommandBar({ file, edit, tools, checks, learn, history, view, onLearnOpen }: {
  file: ReactNode; edit: ReactNode; tools: ReactNode; checks: ReactNode; learn: ReactNode; history?: ReactNode
  view?: ReactNode
  onLearnOpen?: () => void
}) {
  const preview = useWorkspaceSession()?.presentationPreview
  if (!preview) return <>{tools}{learn}{history}{checks}{file}{edit}</>
  return <>
    <PresentationGroup label={t('File')}><WorkspaceLibraryButton />{file}</PresentationGroup>
    <PresentationGroup label={t('Edit')}>{edit}</PresentationGroup>
    <WorkspaceViewMenu>{view}</WorkspaceViewMenu>
    {tools}
    {checks}
    <PresentationGroup label={t('Learn')} onOpen={onLearnOpen}>{learn}</PresentationGroup>
    <WorkspaceHelpMenu />
    {history}
  </>
}

export function SelectionEditActions({ actions, onRun }: { actions: ContextAction[]; onRun?: () => void }) {
  if (!useWorkspaceSession()?.presentationPreview) return null
  return actions.filter(action => !action.children && (action.selectionAction === 'configure' || action.danger)).map(action =>
    <button type="button" key={action.label} disabled={contextActionDisabled(action)}
      className={action.danger ? 'danger' : undefined} onClick={() => { onRun?.(); (action.run ?? action.onSelect)?.() }}>
      {t(action.label)}
    </button>)
}
