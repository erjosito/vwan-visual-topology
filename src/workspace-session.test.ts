import { describe, expect, it } from 'vitest'
import { selectWorkspace, workspaceArchiveKey, workspaceOriginals, workspaceSessionKey, workspaceStartup, workspaceStorageKeys, type WorkspaceStorage } from './workspace-session'

function memory(entries: Record<string, string> = {}): WorkspaceStorage {
  const map = new Map(Object.entries(entries))
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value) }, removeItem: key => { map.delete(key) } }
}
const key = workspaceStorageKeys['azure-net']

describe('Full Hybrid workspace ownership', () => {
  it('starts native without reading or replacing the retired provider design', () => {
    const storage = memory({ 'vwan-visual-topology:v1': 'original v1', [key]: 'original v2' })
    expect(workspaceStartup(storage, '')).toEqual({ provider: 'azure-net' })
    selectWorkspace(storage, 'azure-net')
    expect(storage.getItem(key)).toBe('original v2')
    expect(storage.getItem('vwan-visual-topology:v1')).toBe('original v1')
  })
  it('rejects retired URL modes explicitly, not as aliases', () => {
    expect(workspaceStartup(memory(), '?mode=full')).toEqual({ provider: 'azure-net' })
    for (const mode of ['vwan', 'hub-spoke', 'hub-and-spoke', 'vnet', 'aznet', 'azure-net']) {
      expect(workspaceStartup(memory(), `?mode=${mode}`).recovery).toContain('retired')
    }
  })
  it('archives exact native originals before deliberate replacement', () => {
    const storage = memory({ [key]: '{damaged' })
    selectWorkspace(storage, 'azure-net', '{"topology":{"version":2}}')
    expect(workspaceOriginals(storage)).toEqual([{ key, raw: '{damaged' }])
    expect(storage.getItem(key)).toBe('{"topology":{"version":2}}')
  })
  it('requires recovery for invalid pointers and preserves their original bytes', () => {
    for (const raw of ['null', '[]', '{}', '{"version":1,"provider":"vwan"}', '{"version":1,"provider":"unknown"}', '{broken']) {
      const storage = memory({ [workspaceSessionKey]: raw })
      expect(workspaceStartup(storage, '').recovery).toBeTruthy()
      selectWorkspace(storage, 'azure-net')
      expect(workspaceOriginals(storage)).toContainEqual({ key: workspaceSessionKey, raw })
      expect(workspaceStartup(storage, '')).toEqual({ provider: 'azure-net' })
    }
  })
  it('refuses replacement when archival or selection cannot be committed', () => {
    for (const failedKey of [workspaceArchiveKey, workspaceSessionKey]) {
      const storage = memory({ [key]: 'original' }), set = storage.setItem
      storage.setItem = (name, value) => { if (name === failedKey) throw new Error('quota'); set(name, value) }
      expect(() => selectWorkspace(storage, 'azure-net', 'replacement')).toThrow('quota')
      expect(storage.getItem(key)).toBe('original')
    }
  })
  it('rolls back selection when the native write fails and preserves damaged archives', () => {
    const storage = memory({ [key]: 'original' }), set = storage.setItem
    storage.setItem = (name, value) => { if (name === key) throw new Error('quota'); set(name, value) }
    expect(() => selectWorkspace(storage, 'azure-net', 'replacement')).toThrow('quota')
    expect(storage.getItem(workspaceSessionKey)).toBeNull()
    expect(storage.getItem(key)).toBe('original')
    const damaged = memory({ [workspaceArchiveKey]: '{broken', [key]: 'original' })
    expect(() => selectWorkspace(damaged, 'azure-net', 'replacement')).toThrow()
    expect(damaged.getItem(workspaceArchiveKey)).toBe('{broken')
  })
})
