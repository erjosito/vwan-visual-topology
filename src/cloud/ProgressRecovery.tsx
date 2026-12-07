import { useState } from 'react'
import { useLanguage } from '../i18n'
import { useWorkspaceSession } from '../workspace-context'
import { curriculum } from '../learning/curriculum'
import { beltProgress, type ProgressLedger } from '../learning/progress-ledger'
import './progress-recovery.css'

export function LearningSyncWarning() {
  const language = useLanguage()
  const session = useWorkspaceSession()
  return <section role="alert" className="workspace-sync-warning" data-testid="learning-sync-warning">
    <p>{language === 'ja'
      ? '学習の進捗はクラウドに同期されていません。クラウドへの自動保存は停止しています。端末の履歴を確認し、バックアップして同期を再開してください。'
      : 'Learning progress is not syncing to the cloud. Cloud autosave is paused. Review the device history, back it up and resolve sync before continuing.'}</p>
    <button type="button" onClick={() => session?.setLearningDetailsOpen?.(true)}>{language === 'ja' ? '学習の同期を確認' : 'Review learning sync'}</button>
  </section>
}

export function ProgressRecovery() {
  const language = useLanguage(), session = useWorkspaceSession()
  const progress = session?.cloudProgress, conflict = progress?.conflict
  const deviceLedger = session?.learningProgress?.ledger, cloudLedger = conflict?.cloud
  const [busy, setBusy] = useState(false)
  const [backupFailed, setBackupFailed] = useState(false)
  const text = (en: string, ja: string) => language === 'ja' ? ja : en
  if (!progress || !['conflict', 'offline'].includes(progress.status ?? '')) return null
  const summary = (ledger: ProgressLedger) => {
    const result = beltProgress(ledger, curriculum.course, curriculum.assessments)
    const completed = new Set(ledger.completions.filter(entry => entry.courseId === curriculum.course.id).map(entry => entry.taskId)).size
    return `${result.belt.name[language]} · ${result.points} ${text('points', 'ポイント')} · ${completed} ${text(completed === 1 ? 'recorded task' : 'recorded tasks', '記録済みタスク')}`
  }
  const backup = (ledger: ProgressLedger, source: 'device' | 'cloud') => {
    setBackupFailed(false)
    try {
      const url = URL.createObjectURL(new Blob([JSON.stringify(ledger)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url; link.download = `learning-${source}-backup.json`
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch { setBackupFailed(true) }
  }
  const resolve = async (choice?: 'cloud' | 'local') => {
    if (busy) return
    const message = choice === 'cloud'
      ? text('Replace this device’s account history with the cloud history shown? Device-only completions will be removed. Download a learning backup first.',
        'この端末のアカウント履歴を表示中のクラウド履歴に置き換えますか。端末にしかない完了記録は削除されます。先に学習のバックアップを保存してください。')
      : text('Replace cloud history with this device’s account history shown? Cloud-only completions will be removed. This affects your other devices.',
        'クラウド履歴を表示中の端末のアカウント履歴に置き換えますか。クラウドにしかない完了記録は削除されます。他の端末にも影響します。')
    if (choice && !window.confirm(message)) return
    setBusy(true)
    try { await progress.refresh(choice) }
    finally { setBusy(false) }
  }
  return <section className="progress-recovery" data-testid="progress-recovery" aria-label={text('Resolve learning sync', '学習の同期を解決')}>
    <h3>{text('Learning cloud sync needs attention', '学習のクラウド同期を確認してください')}</h3>
    <p>{text('Cloud autosave is paused. Unsynced work may exist on this device. Download a learning backup before replacing either history.',
      'クラウドへの自動保存は停止しています。この端末に未同期の記録がある可能性があります。履歴を置き換える前に、学習のバックアップを保存してください。')}</p>
    {conflict && <p data-testid="progress-conflict-reason">{conflict.reason === 'initial'
      ? text('At sign-in, the cloud did not contain every exact completion record in this account’s device cache. Neither history was automatically overwritten.',
        'サインイン時に、アカウントの端末キャッシュの完了記録とクラウドの記録が一致しませんでした。どちらの履歴も自動では上書きしていません。')
      : conflict.reason === 'local-changed'
        ? text('Device history changed while cloud history was loading. Review the latest comparison before choosing.',
          'クラウド履歴の読み込み中に端末の履歴が変更されました。最新の比較を確認してから選択してください。')
        : text('Cloud history changed since this device’s last sync, or the comparison changed before your choice could be applied. Review both histories again.',
          '前回の同期後にクラウド履歴が変更されたか、選択の適用前に比較内容が変わりました。両方の履歴を再確認してください。')}</p>}
    {conflict && <dl className="progress-savepoints">
      <dt>{text('This device', 'この端末')}</dt><dd data-testid="progress-local-summary">{summary(conflict.local)}</dd>
      <dt>{text('Cloud', 'クラウド')}</dt><dd data-testid="progress-cloud-summary">{conflict.cloud ? summary(conflict.cloud)
        : text('Unavailable. Refresh before choosing a history.', '取得できません。履歴を選ぶ前に再取得してください。')}</dd>
    </dl>}
    <p>{text('Belts, points and task counts describe the current curriculum, not which history contains every record. A higher belt does not guarantee that no unique work will be replaced.',
      '帯、ポイント、タスク数は現在のカリキュラムの進捗です。帯が上でも、置き換える側に固有の記録がないとは限りません。')}</p>
    {deviceLedger && <button type="button" onClick={() => backup(deviceLedger, 'device')}>
      {text('Download device learning backup', '端末の学習バックアップを保存')}</button>}
    {cloudLedger && <button type="button" onClick={() => backup(cloudLedger, 'cloud')}>
      {text('Download cloud learning backup', 'クラウドの学習バックアップを保存')}</button>}
    {backupFailed && <p role="alert">{text('Learning backup could not be downloaded. Do not replace history until you have a backup.',
      '学習のバックアップを保存できませんでした。バックアップを取得するまで履歴を置き換えないでください。')}</p>}
    {progress.status === 'conflict' && <p>{text('Refresh cloud progress only checks for updates; it does not choose which history to keep. Use cloud history replaces this device’s account history. Use this account cache replaces cloud history with this device’s history.',
      '「クラウドの進捗を再取得」は更新を確認するだけで、残す履歴を選択しません。「クラウドの履歴を使用」はこの端末のアカウント履歴を置き換えます。「このアカウントのキャッシュを使用」はクラウド履歴をこの端末の履歴で置き換えます。')}</p>}
    <button type="button" disabled={busy} onClick={() => { void resolve() }}>{text('Refresh cloud progress', 'クラウドの進捗を再取得')}</button>
    {progress.status === 'conflict' && conflict?.cloud && <>
      <button type="button" disabled={busy} onClick={() => { void resolve('cloud') }}>{text('Use cloud history', 'クラウドの履歴を使用')}</button>
      <button type="button" disabled={busy} onClick={() => { void resolve('local') }}>{text('Use this account cache', 'このアカウントのキャッシュを使用')}</button>
      <p>{text('If either history changes, the comparison refreshes instead of overwriting unseen changes. Review it and choose again.',
        'どちらかの履歴が変わった場合は、未確認の変更を上書きせず比較を更新します。確認して再度選択してください。')}</p>
    </>}
  </section>
}
