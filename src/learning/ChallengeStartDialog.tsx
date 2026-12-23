import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../i18n'
import './challenge-start-dialog.css'

export function ChallengeStartDialog({ title, completed, busy, error, onConfirm, onCancel }: {
  title: string
  completed: boolean
  busy: boolean
  error?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const language = useLanguage(), dialog = useRef<HTMLDialogElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const titleId = useId(), descriptionId = useId()
  const action = completed ? (language === 'ja' ? '現在の版を再練習' : 'Replay current edition')
    : (language === 'ja' ? 'チャレンジを開始' : 'Start challenge')
  useEffect(() => {
    const element = dialog.current!, previous = document.activeElement
    element.showModal()
    confirm.current?.focus()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected && !previous.matches(':disabled')) previous.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(<dialog ref={dialog} className="challenge-start-dialog" data-testid="learning-challenge-dialog"
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onCancel() }}
    onKeyDown={(event) => {
      if (event.key === 'Escape') event.stopPropagation()
      if (event.key === 'Tab') {
        event.preventDefault()
        const controls = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const index = controls.findIndex(control => control === document.activeElement)
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus()
      }
    }}>
    <h2 id={titleId}>{action}</h2>
    <p><strong>{title}</strong></p>
    <div id={descriptionId}>
      <p>{language === 'ja' ? 'このチャレンジの最初のタスクから開始します。以前の完了と獲得済みポイントは保持され、重複した報酬は付与しません。'
        : 'Start at this challenge’s first task. Past completions and earned points are preserved; replay does not repeat earned awards.'}</p>
      <p>{language === 'ja' ? '開始だけでは現在の練習キャンバスは置き換わりません。ネットワークの読み込みまたは再開始時に確認します。'
        : 'Starting does not replace your current practice canvas. Loading or restarting its network requires separate confirmation.'}</p>
    </div>
    {busy && <p role="status">{language === 'ja' ? '読み込み中…' : 'Loading…'}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="challenge-start-actions">
      <button type="button" disabled={busy} onClick={onCancel}>{language === 'ja' ? 'キャンセル' : 'Cancel'}</button>
      <button ref={confirm} type="button" autoFocus disabled={busy} onClick={onConfirm}>{action}</button>
    </div>
  </dialog>, document.body)
}
