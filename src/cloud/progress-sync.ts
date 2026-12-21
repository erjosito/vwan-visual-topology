import { parseProgressLedger, type ProgressLedger, type ProgressLedgerStore } from '../learning/progress-ledger'
import type { CloudClient } from './client'

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'conflict' | 'offline'
export type ProgressConflict = {
  reason: 'initial' | 'remote-changed' | 'local-changed'
  local: ProgressLedger
  cloud?: ProgressLedger
  cloudEtag?: string | null
}
function includesLocalHistory(local: ProgressLedger, remote: ProgressLedger): boolean {
  if (remote.completions.length < local.completions.length) return false
  const record = (entry: ProgressLedger['completions'][number]) =>
    JSON.stringify(entry, [...Object.keys(entry), 'en', 'ja'].sort())
  const remoteRecords = new Set(remote.completions.map(record))
  return local.completions.every(entry => remoteRecords.has(record(entry)))
}

export function createProgressSync(api: Pick<CloudClient, 'getProgress' | 'saveProgress'>, store: ProgressLedgerStore,
  apply: (ledger: ProgressLedger) => Promise<boolean>) {
  let state: SyncStatus = 'loading'
  let conflict: ProgressConflict | undefined
  let generation = 0
  let runtime: { refresh: (choice?: 'cloud' | 'local') => Promise<void>; stop: () => void } | undefined
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => state,
    getConflict: () => conflict,
    refresh: (choice?: 'cloud' | 'local') => runtime?.refresh(choice),
    start() {
      runtime?.stop()
      const ticket = ++generation
      let base: string | undefined, etag: string | null = null, busy = false, applying = false
      const valid = () => generation === ticket
      const publish = (next: SyncStatus, detail?: ProgressConflict) => {
        if (valid()) { state = next; conflict = detail; for (const listener of listeners) listener() }
      }
      const raw = () => {
        const snapshot = store.getSnapshot()
        if (!snapshot.ledger || !['saved', 'session', 'ownership'].includes(snapshot.status)) throw new Error('Local progress unavailable.')
        return JSON.stringify(snapshot.ledger)
      }
      const reportConflict = (reason: ProgressConflict['reason'], remote?: { value: ProgressLedger; etag: string | null }) => {
        publish('conflict', { reason, local: parseProgressLedger(raw()),
          ...(remote ? { cloud: parseProgressLedger(JSON.stringify(remote.value)), cloudEtag: remote.etag } : {}) })
      }
      const push = async () => {
        if (!valid() || busy || applying || base === undefined || state === 'conflict') return
        let next: string
        try { next = raw() } catch { publish('offline'); return }
        if (next === base) return
        busy = true; publish('saving')
        let success = false
        try {
          const version = await api.saveProgress(parseProgressLedger(next), etag)
          if (!valid()) return
          etag = version; base = next; success = true; publish('synced')
        } catch (error) {
          if ((error as { status?: number }).status === 412) {
            try {
              const remote = await api.getProgress()
              if (valid()) reportConflict('remote-changed', remote ?? { value: { version: 1, policyVersion: 1, completions: [] }, etag: null })
            } catch { if (valid()) reportConflict('remote-changed') }
          } else publish('offline')
        }
        finally {
          busy = false
          if (success && valid()) void push()
        }
      }
      const refresh = async (choice?: 'cloud' | 'local') => {
        if (!valid() || busy) return
        busy = true
        let success = false
        try {
          const decision = conflict
          const before = raw()
          const remote = await api.getProgress()
          if (!valid()) return
          const value = remote ? parseProgressLedger(JSON.stringify(remote.value))
            : { version: 1 as const, policyVersion: 1 as const, completions: [] }
          const remoteRaw = JSON.stringify(value)
          const current = raw()
          const observed = { value, etag: remote?.etag ?? null }
          if (current !== before) { reportConflict('local-changed', observed); return }
          if (choice && decision && (JSON.stringify(decision.local) !== current
            || JSON.stringify(decision.cloud) !== remoteRaw || decision.cloudEtag !== observed.etag)) {
            reportConflict('remote-changed', observed); return
          }
          const remoteChanged = base === undefined || remoteRaw !== base
          const cloudAdvanced = base === undefined && includesLocalHistory(parseProgressLedger(current), value)
          if (!choice && remoteChanged && remoteRaw !== current
            && !cloudAdvanced
            && (base === undefined ? !!store.getSnapshot().ledger?.completions.length || !!store.getSnapshot().ledger?.enrollment : current !== base)) {
            reportConflict(base === undefined ? 'initial' : 'remote-changed', observed); return
          }
          if (choice !== 'local' && (choice === 'cloud' || remoteChanged) && remoteRaw !== current) {
            applying = true
            if (!await apply(value) || !valid()) { publish('offline'); return }
            if (raw() !== remoteRaw) { reportConflict('local-changed', observed); return }
          }
          etag = remote?.etag ?? null
          base = remoteRaw
          publish('synced'); success = true
        } catch { publish('offline') }
        finally { applying = false; busy = false; if (success && valid()) void push() }
      }
      const unsubscribe = store.subscribe(() => {
        if (applying) return
        if (state === 'conflict' && conflict) {
          try { publish('conflict', { ...conflict, local: parseProgressLedger(raw()) }) }
          catch { publish('offline') }
        } else void push()
      })
      const timer = setInterval(() => { void refresh() }, 60000)
      const online = () => { void refresh() }
      if (typeof window !== 'undefined') window.addEventListener('online', online)
      runtime = { refresh, stop: () => { unsubscribe(); clearInterval(timer); if (typeof window !== 'undefined') window.removeEventListener('online', online) } }
      publish('loading')
      void refresh()
    },
    stop() { generation++; runtime?.stop(); runtime = undefined },
  }
}
