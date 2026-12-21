import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '../i18n'
import { text } from './content'
import { learningLabels as labels, practiceLabels } from './practice-content'
import './practice-workspace.css'

export function PracticeWorkspaceBar({ active, notice, obsolete = false, onBackup, onRestart, onReturn, onResume, onDiscard }: {
  active: boolean
  notice: '' | 'read' | 'save' | 'conflict' | 'ownership'
  obsolete?: boolean
  onBackup?: () => void
  onRestart?: () => Promise<void>
  onReturn: () => void
  onResume?: () => void
  onDiscard: () => void
}) {
  const language = useLanguage()
  const [confirm, setConfirm] = useState<'discard' | 'restart'>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const discard = useRef<HTMLButtonElement>(null)
  const restart = useRef<HTMLButtonElement>(null)
  const close = () => {
    const invoker = confirm === 'restart' ? restart : discard
    setConfirm(undefined); dialog.current?.close()
    invoker.current?.focus()
  }
  const restartPractice = async () => {
    if (!onRestart) return
    setBusy(true); setFailed(false)
    try { await onRestart(); close() }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (confirm) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirm])
  return <section className="practice-workspace-bar" aria-label={text(practiceLabels.practiceWorkspace, language)} data-testid="practice-workspace-bar">
    <span>{text(active ? practiceLabels.practiceProtected : practiceLabels.practiceAvailable, language)}</span>
    {active ? <button type="button" onClick={onReturn}>{text(practiceLabels.returnDesign, language)}</button>
      : onResume && <button type="button" onClick={onResume}>{text(practiceLabels.resumePractice, language)}</button>}
    <button ref={discard} type="button" onClick={() => setConfirm('discard')}>{text(practiceLabels.discardPractice, language)}</button>
    {obsolete && <div data-testid="obsolete-ha-practice">
      <p role="alert">{text(practiceLabels.obsoleteHa, language)}</p>
      {onBackup && <button type="button" onClick={() => {
        setFailed(false)
        try { onBackup() } catch { setFailed(true) }
      }}>{text(practiceLabels.backupHa, language)}</button>}
      {onRestart && <button ref={restart} type="button" onClick={() => { setFailed(false); setConfirm('restart') }}>
        {text(practiceLabels.restartHa, language)}
      </button>}
    </div>}
    {failed && !confirm && <p role="alert">{text(practiceLabels.haActionFailure, language)}</p>}
    {notice && <p role="alert">{text(notice === 'ownership' ? practiceLabels.practiceOwnership
      : notice === 'read' ? practiceLabels.practiceReadFailure
      : notice === 'conflict' ? practiceLabels.practiceConflict : onResume ? practiceLabels.practiceSaveFailure : practiceLabels.practiceStartFailure, language)}</p>}
    <dialog ref={dialog} aria-labelledby="discard-practice-title" onCancel={(event) => { event.preventDefault(); if (!busy) close() }}>
      <h2 id="discard-practice-title">{text(confirm === 'restart' ? practiceLabels.restartHa : practiceLabels.discardPractice, language)}</h2>
      <p>{text(confirm === 'restart' ? practiceLabels.restartHaConfirm : practiceLabels.discardPracticeConfirm, language)}</p>
      {failed && <p role="alert">{text(practiceLabels.haActionFailure, language)}</p>}
      <button type="button" autoFocus disabled={busy} onClick={close}>{text(labels.cancel, language)}</button>
      <button type="button" disabled={busy} onClick={() => {
        if (confirm === 'restart') void restartPractice()
        else { close(); onDiscard() }
      }}>{text(confirm === 'restart' ? practiceLabels.replaceHaConfirm : practiceLabels.discardPractice, language)}</button>
    </dialog>
  </section>
}
