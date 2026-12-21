import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProgressLedger, parseProgressLedger, type ProgressLedger } from '../learning/progress-ledger'
import { exampleCourse } from '../learning/course-examples'
import { orderedTasks, type TaskCompletion } from '../learning/runner'
import { createProgressSync } from './progress-sync'
import { CloudHttpError } from './client'

const empty = (): ProgressLedger => ({ version: 1, policyVersion: 1, completions: [] })
const completion = (index = 0): TaskCompletion => {
  const { task, lesson } = orderedTasks(exampleCourse)[index]
  return { courseId: exampleCourse.course.id, contentVersion: 2, lessonId: lesson.id, taskId: task.id,
    assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
    title: task.title, sessionId: 'test', revision: index, scope: 1, engineVersion: 'test',
    completedAt: '2026-11-17T12:00:00Z' }
}
const store = () => {
  const data = new Map<string, string>()
  return createProgressLedger(() => ({ getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) }, removeItem: key => { data.delete(key) } }))
}
const running: ReturnType<typeof createProgressSync>[] = []
afterEach(() => { for (const sync of running.splice(0)) sync.stop() })
const start = (...args: Parameters<typeof createProgressSync>) => {
  const sync = createProgressSync(...args); running.push(sync); sync.start(); return sync
}

describe('account-only cloud progress synchronization', () => {
  it('syncs new challenge-edition records alongside exact legacy history', async () => {
    const local = store(), old = completion(0), edition = { ...old, lessonVersion: 2, lessonCompleted: true }
    local.record(old, true)
    const remote = { ...empty(), completions: [old, edition] }
    const saveProgress = vi.fn(async (_value: ProgressLedger) => '"3"')
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"2"' }), saveProgress },
      local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    expect(local.getSnapshot().ledger!.completions).toEqual([old, edition])
    expect(saveProgress).not.toHaveBeenCalled()
    local.record({ ...edition, lessonVersion: 3 }, true)
    await vi.waitFor(() => expect(saveProgress).toHaveBeenCalledOnce())
    expect(saveProgress.mock.calls[0][0].completions).toEqual([old, edition, { ...edition, lessonVersion: 3 }])
  })

  it('loads remote history into the account cache without uploading anonymous or duplicate awards', async () => {
    const local = store(), remote = { ...empty(), completions: [completion()] }
    const saveProgress = vi.fn(async () => '"2"')
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"1"' }), saveProgress },
      local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    expect(local.getSnapshot().ledger).toEqual(remote)
    expect(saveProgress).not.toHaveBeenCalled()
    local.record(completion(), true)
    expect(saveProgress).not.toHaveBeenCalled()
  })
  it('serializes autosaves and preserves changes made while a write is in flight', async () => {
    const local = store()
    let finish!: (value: string) => void
    const saveProgress = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue('"3"')
    const sync = start({ getProgress: async () => undefined, saveProgress }, local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    local.record(completion(0), true)
    local.record(completion(1), true)
    expect(saveProgress).toHaveBeenCalledTimes(1)
    finish('"2"')
    await vi.waitFor(() => expect(saveProgress).toHaveBeenCalledTimes(2))
    expect(saveProgress.mock.calls[1][0].completions).toHaveLength(2)
    expect(saveProgress.mock.calls[1][1]).toBe('"2"')
  })
  it('automatically restores newer cloud history after reopening an unchanged account cache', async () => {
    const local = store()
    local.record(completion(0), true)
    let remote = local.getSnapshot().ledger!
    let etag = '"1"'
    const saveProgress = vi.fn(async (_value: ProgressLedger, _etag: string | null) => '"3"')
    const sync = start({ getProgress: async () => ({ value: remote, etag }), saveProgress },
      local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    sync.stop()
    const original = completion(0)
    const reordered = Object.fromEntries(Object.entries({ ...original, title: { ja: original.title.ja, en: original.title.en } }).reverse())
    remote = parseProgressLedger(JSON.stringify({ ...empty(), completions: [completion(1), reordered] }))
    etag = '"2"'
    sync.start()
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    expect(local.getSnapshot().ledger).toEqual(remote)
    expect(saveProgress).not.toHaveBeenCalled()
    local.record(completion(2), true)
    await vi.waitFor(() => expect(saveProgress).toHaveBeenCalledOnce())
    expect(saveProgress.mock.calls[0][1]).toBe('"2"')
  })
  it('automatically accepts a newer cloud history when initial offline loading is retried', async () => {
    const local = store()
    local.record(completion(0), true)
    const remote = { ...empty(), enrollment: exampleCourse.course.id, completions: [completion(0), completion(1)] }
    const getProgress = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ value: remote, etag: '"2"' })
    const saveProgress = vi.fn(async () => '"3"')
    const sync = start({ getProgress, saveProgress }, local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('offline'))
    await sync.refresh()
    expect(sync.getSnapshot()).toBe('synced')
    expect(local.getSnapshot().ledger).toEqual(remote)
    expect(saveProgress).not.toHaveBeenCalled()
  })
  it.each([
    { name: 'older cloud history', remote: { ...empty(), enrollment: exampleCourse.course.id, completions: [] } },
    { name: 'unrelated additional completions', remote: { ...empty(), enrollment: exampleCourse.course.id, completions: [completion(1), completion(2)] } },
    { name: 'changed completion records', remote: { ...empty(), enrollment: exampleCourse.course.id, completions: [{ ...completion(0), points: 999 }, completion(1)] } },
  ])('does not automatically replace local history with $name', async ({ remote }) => {
    const local = store()
    const original = { ...empty(), enrollment: exampleCourse.course.id, completions: [completion(0)] }
    local.replace(original, true)
    const saveProgress = vi.fn(async () => '"2"')
    const apply = vi.fn(async value => local.replace(value, true))
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"1"' }), saveProgress }, local, apply)
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('conflict'))
    expect(local.getSnapshot().ledger).toEqual(original)
    expect(apply).not.toHaveBeenCalled()
    expect(saveProgress).not.toHaveBeenCalled()
  })
  it.each([false, true])('ignores retired enrollment differences when cloud preserves all completion records (additional history: %s)', async (additional) => {
    const local = store()
    local.replace({ ...empty(), enrollment: 'azure-networking-preview', completions: [completion(0)] }, true)
    const remote = { ...empty(), enrollment: 'azure-routing-scenarios',
      completions: additional ? [completion(0), completion(1)] : [completion(0)] }
    const saveProgress = vi.fn(async () => '"2"')
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"1"' }), saveProgress },
      local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    expect(local.getSnapshot().ledger).toEqual(remote)
    expect(saveProgress).not.toHaveBeenCalled()
  })
  it('retries unsaved device changes when the remote version did not change', async () => {
    const local = store()
    const saveProgress = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('"2"')
    const sync = start({ getProgress: async () => undefined, saveProgress }, local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    local.record(completion(), true)
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('offline'))
    await sync.refresh()
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    expect(saveProgress).toHaveBeenCalledTimes(2)
  })
  it('does not overwrite divergent histories or a remotely changed version without explicit resolution', async () => {
    const local = store()
    local.record(completion(0), true)
    const remote = { ...empty(), completions: [completion(1)] }
    const saveProgress = vi.fn(async () => '"2"')
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"1"' }), saveProgress }, local,
      async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('conflict'))
    expect(sync.getConflict()).toMatchObject({ reason: 'initial', local: local.getSnapshot().ledger, cloud: remote, cloudEtag: '"1"' })
    expect(saveProgress).not.toHaveBeenCalled()
    expect(local.getSnapshot().ledger?.completions[0].taskId).toBe(completion(0).taskId)
    await sync.refresh('cloud')
    expect(local.getSnapshot().ledger).toEqual(remote)
    expect(sync.getConflict()).toBeUndefined()
    expect(saveProgress).not.toHaveBeenCalled()
    saveProgress.mockRejectedValueOnce(new CloudHttpError(412, 'changed'))
    local.record(completion(0), true)
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('conflict'))
    expect(sync.getConflict()?.reason).toBe('remote-changed')
  })
  it.each(['cloud', 'local'] as const)('refreshes the comparison instead of applying a stale %s choice', async choice => {
    const local = store()
    local.record(completion(0), true)
    const original = local.getSnapshot().ledger!
    let remote = { value: { ...empty(), completions: [completion(1)] }, etag: '"1"' }
    const saveProgress = vi.fn(async () => '"3"')
    const sync = start({ getProgress: async () => remote, saveProgress }, local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('conflict'))
    remote = { value: { ...empty(), completions: [completion(1), completion(2)] }, etag: '"2"' }
    await sync.refresh(choice)
    expect(sync.getSnapshot()).toBe('conflict')
    expect(sync.getConflict()).toMatchObject({ local: original, cloud: remote.value, cloudEtag: '"2"' })
    expect(local.getSnapshot().ledger).toEqual(original)
    expect(saveProgress).not.toHaveBeenCalled()
    if (choice === 'cloud') {
      await sync.refresh(choice)
      expect(sync.getSnapshot()).toBe('synced')
      expect(local.getSnapshot().ledger).toEqual(remote.value)
    }
  })
  it('keeps unsynced learning visible in the device comparison without uploading it during a conflict', async () => {
    const local = store()
    local.record(completion(0), true)
    const remote = { ...empty(), completions: [completion(1)] }
    const saveProgress = vi.fn(async () => '"2"')
    const sync = start({ getProgress: async () => ({ value: remote, etag: '"1"' }), saveProgress },
      local, async value => local.replace(value, true))
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('conflict'))
    local.record(completion(2), true)
    expect(sync.getConflict()?.local.completions).toEqual([completion(0), completion(2)])
    expect(sync.getConflict()?.cloud).toEqual(remote)
    expect(saveProgress).not.toHaveBeenCalled()
  })
  it('ignores a stale initialization response after stop/restart or account disposal', async () => {
    const local = store()
    let finish!: (value: { value: ProgressLedger; etag: string }) => void
    const getProgress = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(undefined)
    const apply = vi.fn(async value => local.replace(value, true))
    const sync = start({ getProgress, saveProgress: async () => '"2"' }, local, apply)
    sync.stop(); sync.start()
    await vi.waitFor(() => expect(sync.getSnapshot()).toBe('synced'))
    finish({ value: { ...empty(), completions: [completion()] }, etag: '"old"' })
    await Promise.resolve()
    expect(apply).not.toHaveBeenCalled()
    expect(local.getSnapshot().ledger).toEqual(empty())
  })
  it('cannot replace a local ledger without practice ownership or with invalid cloud history', () => {
    const local = store()
    expect(local.replace({ ...empty(), completions: [completion()] }, false)).toBe(false)
    expect(local.replace({ ...empty(), completions: [{} as TaskCompletion] }, true)).toBe(false)
    expect(local.getSnapshot().ledger).toEqual(empty())
  })
})
