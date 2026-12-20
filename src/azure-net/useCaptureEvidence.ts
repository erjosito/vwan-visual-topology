import { useEffect, useRef, useState } from 'react'
import type { DiscrepancySource } from '../discrepancy-bundle'
import { useWorkspaceEditorState, useWorkspaceSession, useWorkspaceStorage } from '../workspace-context'
import { azRoutingInput } from './routing-input'

export const captureArchiveKey = 'aznetsim:capture-evidence:v1'
type Evidence = { source: DiscrepancySource; revision: string }
const pendingArchives = new Map<string, Promise<string | void>>()

export function useCaptureEvidence() {
  const session = useWorkspaceSession(), storage = useWorkspaceStorage()
  const id = session?.practice ? undefined : session?.tabId
  const [evidence, setEvidence] = useWorkspaceEditorState<Evidence | null>('aznet.captureEvidence', null)
  const [startup] = useState(() => {
    try {
      const marker = storage.getItem(captureArchiveKey)
      return { marker, pending: !!id && !evidence && !session?.capture && marker !== null, error: '' }
    }
    catch { return { marker: null, pending: false, error: 'Capture evidence storage is unavailable. Reattach the collector JSON before reporting an Azure discrepancy.' } }
  })
  const [ready, setReady] = useState(!startup.pending)
  const [notice, setNotice] = useState(startup.error)
  const [saving, setSaving] = useState(!!id && pendingArchives.has(id))
  const generation = useRef(0)
  useEffect(() => {
    const pending = id && pendingArchives.get(id)
    if (!pending) return
    let active = true
    void pending.then(message => {
      if (!active || generation.current !== 0) return
      setSaving(false)
      if (message) setNotice(message)
    })
    return () => { active = false }
  }, [id])
  useEffect(() => {
    if (!startup.pending || !id) return
    let active = true
    const request = generation.current
    void (async () => {
      const { captureArchive } = await import('../capture-archive')
      const bytes = await captureArchive(id, 'read')
      if (!bytes) throw new Error('The saved original capture evidence is missing. Reattach the collector JSON.')
      const { readDiscrepancyBundle } = await import('../discrepancy-bundle')
      const { source, manifest } = await readDiscrepancyBundle(bytes)
      if (manifest.summary !== `Local capture evidence archive ${startup.marker}`) throw new Error('The saved archive does not match the latest capture. Reattach the collector JSON.')
      source.notices = [...source.notices, `Locally restored historical evidence archived by app ${manifest.app.version}, revision ${manifest.app.revision}; replay uses the current engine at the recorded comparison time.`]
      if (active && request === generation.current) {
        setEvidence({ source, revision: azRoutingInput(source.topology).revision })
      }
    })().catch(error => {
      if (active && request === generation.current) setNotice(`Capture evidence could not be restored. ${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [id, startup, setEvidence])

  useEffect(() => {
    if (!ready || !id || generation.current === 0) return
    let active = true
    const request = generation.current
    // Serialize writes so an old import/clear cannot finish after a newer capture.
    const queued = (pendingArchives.get(id) ?? Promise.resolve()).then(async () => {
      if (!evidence && storage.getItem(captureArchiveKey) === null) return
      const marker = crypto.randomUUID()
      if (evidence) storage.setItem(captureArchiveKey, marker)
      else storage.removeItem(captureArchiveKey)
      const { captureArchive } = await import('../capture-archive')
      if (!evidence) { storage.removeItem(captureArchiveKey); await captureArchive(id, 'remove'); return }
      const { createDiscrepancyBundle } = await import('../discrepancy-bundle')
      const revision = import.meta.env.VITE_APP_REVISION || 'development'
      const bytes = createDiscrepancyBundle(evidence.source,
        { summary: `Local capture evidence archive ${marker}`, expected: 'Preserve recorded evidence across reload.', actual: 'Local-only workspace evidence; not uploaded.' },
        { version: import.meta.env.VITE_APP_VERSION || 'development', revision, engineRevision: revision, host: window.desktopSimulator ? 'windows' : 'web' })
      storage.setItem(captureArchiveKey, marker)
      await captureArchive(id, 'write', bytes)
      if (active && request === generation.current) setNotice('')
    }).catch(error => {
      const message = `Capture evidence is available only in this session; export an issue ZIP before reload. ${error instanceof Error ? error.message : String(error)}`
      if (active && request === generation.current) setNotice(message)
      return message
    }).finally(() => {
      if (pendingArchives.get(id) === queued) pendingArchives.delete(id)
      if (active && request === generation.current) setSaving(false)
    })
    pendingArchives.set(id, queued)
    return () => { active = false }
  }, [evidence, ready, id, storage])

  const update = (source: DiscrepancySource | null) => {
    generation.current++
    setSaving(!!id)
    setEvidence(source ? { source, revision: azRoutingInput(source.topology).revision } : null)
    setReady(true)
  }
  return { evidence, update, ready, saving, notice }
}
