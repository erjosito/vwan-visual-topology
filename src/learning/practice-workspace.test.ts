import { describe, expect, it } from 'vitest'
import { exercises } from './exercises'
import { createPracticeSession } from './practice-session'
import { createEmptyAzNetTopology } from '../azure-net/model'
import {
  admitPracticeDocument, explicitWorkspaceEntry, isObsoleteHaPractice, practiceConflict, practiceObsoleteFailure, practiceProvider, practiceWorkspaceKey,
  readPracticeWorkspace, writePracticeWorkspace, type PracticeWorkspace,
} from './practice-workspace'

const record = (index = 0): PracticeWorkspace => ({
  version: 1, courseId: 'local-practice', scenarioId: exercises[index].id,
  active: true, returnProvider: 'azure-net', document: structuredClone(exercises[index].starter),
})
const storage = () => {
  const entries = new Map<string, string>([
    ['aznet-visual-topology:v1', 'original mixed design'],
    ['vwan-visual-topology:v1', 'original vwan design'],
    ['network-simulator:workspace:v1', 'original selection'],
    ['aznet-simulator:practice:v1', 'original learning progress'],
  ])
  return {
    entries, getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  }
}

function haRecord(current = false): PracticeWorkspace {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{ id: 'hub', name: 'Edited transit hub', region: 'swedencentral', role: 'hub', prefixes: ['10.80.0.0/16'],
    subnets: current ? [{ id: 'nva-subnet', name: 'NVA transit', prefix: '10.80.1.0/24' }] : [
      { id: 'primary-subnet', name: 'Renamed primary transit', prefix: '10.80.1.0/24' },
      { id: 'standby-subnet', name: 'Standby transit', prefix: '10.80.2.0/24' },
      { id: 'frontend-subnet', name: 'Transit frontend', prefix: '10.80.3.0/24' },
    ], gateways: [], appliances: ['primary', 'standby'].map((id, index) => ({
      id, name: id, kind: 'nva-vm', subnetId: current ? 'nva-subnet' : `${id}-subnet`,
      privateIp: current ? `10.80.1.${index + 4}` : `10.80.${index + 1}.4`,
      enableIpForwarding: true, inspectsTraffic: true, staticRoutes: [],
    })) }]
  topology.udrTables = [{ id: 'remote-steering', name: 'Already repaired return', disableBgpRoutePropagation: false,
    routes: [{ id: 'remote-path', name: 'Learner return repair', prefix: '10.81.0.0/16', nextHopType: 'VirtualAppliance',
      nextHopIp: current ? '10.80.1.10' : '10.80.3.10', enabled: true }] }]
  return { version: 1, courseId: 'azure-routing-v2', scenarioId: 'v2-nva-ha', active: true,
    returnProvider: 'azure-net', document: { mode: 'full', topology } }
}

describe('isolated practice persistence', () => {
  it.each([
    ['azure-routing-v2', 'v2-nva-ha'],
    ['azure-routing-scenarios', 'ha-return-path'],
  ])('recognizes edited/repaired old HA practice narrowly for %s/%s', async (courseId, scenarioId) => {
    const saved = { ...haRecord(), courseId, scenarioId }
    const raw = JSON.stringify(saved, null, 2)
    const admitted = await readPracticeWorkspace(raw)
    expect(admitted).toEqual(saved)
    expect(isObsoleteHaPractice(admitted!)).toBe(true)
    expect(isObsoleteHaPractice({ ...haRecord(true), courseId, scenarioId })).toBe(false)
    expect(isObsoleteHaPractice({ ...saved, courseId: 'local-practice' })).toBe(false)
    expect(isObsoleteHaPractice({ ...saved, scenarioId: 'other-lesson' })).toBe(false)
  })

  it('keeps restored obsolete practice readable, editable, resumable and independently incompatible after notice clearing', async () => {
    const store = storage(), saved = haRecord(), raw = JSON.stringify(saved, null, 2), notices: string[] = []
    store.setItem(practiceWorkspaceKey, raw)
    const backups: string[] = []
    const session = createPracticeSession({ storage: () => store, changed: () => {}, notice: (notice) => notices.push(notice),
      replaced: () => {}, backup: (source) => backups.push(source),
      ownership: { owned: true, acquire: async () => true, release: () => {} } })
    await session.restore(raw, '', '', () => true)
    expect(session.current).toEqual(saved)
    expect(store.getItem(practiceWorkspaceKey)).toBe(raw)
    expect(session.backup()).toBe(raw)
    const edited = structuredClone(saved.document)
    edited.topology.name = 'My repaired old HA design'
    session.save(edited, 0)
    expect(notices.at(-1)).toBe('')
    expect(session.current!.document.topology.name).toBe('My repaired old HA design')
    expect(session.isObsolete()).toBe(true)
    expect(session.backup()).toBe(raw)
    session.leave()
    expect(session.current!.active).toBe(false)
    expect(await session.resume()).toBe(true)
    expect(session.isObsolete()).toBe(true)
    expect(session.backup()).toBe(raw)
    expect(session.isObsolete(haRecord(true).document)).toBe(false)
    expect(session.isObsolete(edited)).toBe(true)
    await session.importDocument(haRecord(true).document.topology, () => true)
    expect(backups).toEqual([raw])
    expect(session.isObsolete()).toBe(false)
    expect(() => session.save(edited, 0)).toThrow('Practice could not be saved')
    await session.importDocument(JSON.parse(backups[0]), () => true)
    expect(session.isObsolete()).toBe(true)
    expect(session.current!.document).toEqual(saved.document)
  })

  it('recomputes incompatibility when resume refreshes a save from another tab', async () => {
    const store = storage(), original = { ...haRecord(true), active: false }
    const raw = writePracticeWorkspace(store, original, null)
    const session = createPracticeSession({ storage: () => store, changed: () => {}, notice: () => {}, replaced: () => {},
      ownership: { owned: true, acquire: async () => true, release: () => {} } })
    await session.restore(raw, '', '', () => true)
    expect(session.isObsolete()).toBe(false)
    const replacement = { ...haRecord(), active: false }
    const older = writePracticeWorkspace(store, replacement, raw)
    expect(await session.resume()).toBe(true)
    expect(session.current!.document).toEqual(replacement.document)
    expect(session.isObsolete()).toBe(true)
    expect(session.backup()).toBe(older)
  })

  it('requires consent and exports the original bytes before replacing obsolete practice without changing other storage', async () => {
    const store = storage(), original = haRecord(), raw = writePracticeWorkspace(store, original, null)
    const otherEntries = [...store.entries].filter(([key]) => key !== practiceWorkspaceKey)
    const backups: string[] = []
    const session = createPracticeSession({ storage: () => store, changed: () => {}, notice: () => {}, replaced: () => {},
      backup: (source) => {
        expect(session.current!.document.topology.name).toBe('Unsaved-to-backup edits')
        expect(JSON.parse(store.getItem(practiceWorkspaceKey)!).document.topology.name).toBe('Unsaved-to-backup edits')
        backups.push(source)
      },
      ownership: { owned: true, acquire: async () => true, release: () => {} } })
    await session.restore(raw, '', '', () => true)
    const edited = structuredClone(original.document)
    edited.topology.name = 'Unsaved-to-backup edits'
    session.save(edited, 0)
    await expect(session.open(haRecord(true), 'azure-net', () => true)).rejects.toThrow(practiceObsoleteFailure)
    expect(backups).toEqual([])
    expect(session.isObsolete()).toBe(true)
    await session.open(haRecord(true), 'azure-net', () => true, undefined, true)
    expect(backups).toEqual([raw])
    expect(session.isObsolete()).toBe(false)
    expect(session.current!.document).toEqual(haRecord(true).document)
    expect([...store.entries].filter(([key]) => key !== practiceWorkspaceKey)).toEqual(otherEntries)
  })

  it('does not replace obsolete practice if its backup fails or is unavailable', async () => {
    for (const backup of [undefined, () => { throw new Error('Download unavailable') }]) {
      const store = storage(), raw = writePracticeWorkspace(store, haRecord(), null)
      const session = createPracticeSession({ storage: () => store, changed: () => {}, notice: () => {}, replaced: () => {}, backup,
        ownership: { owned: true, acquire: async () => true, release: () => {} } })
      await session.restore(raw, '', '', () => true)
      await expect(session.open(haRecord(true), 'azure-net', () => true, undefined, true)).rejects.toThrow()
      expect(store.getItem(practiceWorkspaceKey)).toBe(raw)
      expect(session.current!.document).toEqual(haRecord().document)
      expect(session.isObsolete()).toBe(true)
    }
  })

  it.each([0, 1, 2])('round trips a native starter, identity, layout and resume flag (%i)', async (index) => {
    const saved = record(index)
    saved.document.topology.vnets[0].x = 120
    saved.document.topology.vnets[0].y = 240
    saved.lessonVersion = 2
    saved.document = await admitPracticeDocument(saved.document)
    const store = storage()
    const originals = [...store.entries]
    const raw = writePracticeWorkspace(store, saved, null)
    expect(await readPracticeWorkspace(raw)).toEqual(saved)
    expect(practiceProvider(saved.document)).toBe('azure-net')
    const paused = { ...saved, active: false }
    const next = writePracticeWorkspace(store, paused, raw)
    expect((await readPracticeWorkspace(next))?.active).toBe(false)
    store.removeItem(practiceWorkspaceKey)
    expect([...store.entries]).toEqual(originals)
  })

  it('distinguishes no practice from unreadable, unsupported or inadmissible originals without writing', async () => {
    expect(await readPracticeWorkspace(null)).toBeUndefined()
    for (const raw of [
      '', 'broken', 'null', '[]', '{}', 'x'.repeat(4_010_001),
      JSON.stringify({ ...record(), version: 2 }),
      JSON.stringify({ ...record(), lessonVersion: 0 }),
      JSON.stringify({ ...record(), lessonVersion: 1.5 }),
      JSON.stringify({ ...record(), lessonVersion: '2' }),
      JSON.stringify({ ...record(), active: 'true' }),
      JSON.stringify({ ...record(), courseId: 'bad identity' }),
      JSON.stringify({ ...record(), scenarioId: '' }),
      JSON.stringify({ ...record(), returnProvider: 'other' }),
      JSON.stringify({ ...record(), futureEnvelope: true }),
      JSON.stringify({ ...record(), document: { mode: 'other', topology: {} } }),
      JSON.stringify({ ...record(), document: { mode: 'vwan', topology: {} } }),
      JSON.stringify({ ...record(), document: { mode: 'full', topology: {} } }),
    ]) await expect(readPracticeWorkspace(raw)).rejects.toThrow()
  })

  it('refuses known stale writes and retains all designs and the other practice', () => {
    const store = storage()
    const prior = writePracticeWorkspace(store, record(), null)
    const newer = writePracticeWorkspace(store, { ...record(), active: false }, prior)
    const snapshot = [...store.entries]
    expect(() => writePracticeWorkspace(store, record(1), prior)).toThrow(practiceConflict)
    expect(store.getItem(practiceWorkspaceKey)).toBe(newer)
    expect([...store.entries]).toEqual(snapshot)
  })

  it('propagates unavailable/quota errors without falling back to design or progress keys', () => {
    const store = storage()
    const prior = writePracticeWorkspace(store, record(), null)
    const snapshot = [...store.entries]
    expect(() => writePracticeWorkspace({ ...store, setItem: () => { throw new Error('quota') } }, record(1), prior)).toThrow('quota')
    expect(() => writePracticeWorkspace({ ...store, getItem: () => { throw new Error('unavailable') } }, record(1), prior)).toThrow('unavailable')
    expect([...store.entries]).toEqual(snapshot)
  })

  it('gives explicit workspace/sample/snapshot links precedence over automatic resumption', () => {
    for (const [search, hash] of [['?mode=full', ''], ['?sample=example', ''], ['', '#s=snapshot'], ['', '#other=1&s=snapshot']]) {
      expect(explicitWorkspaceEntry(search, hash)).toBe(true)
    }
    expect(explicitWorkspaceEntry('', '')).toBe(false)
    expect(explicitWorkspaceEntry('?theme=dark', '#section')).toBe(false)
  })

  it('rejects cancelled opens and writers from an earlier editor generation', async () => {
    const store = storage()
    const session = createPracticeSession({ storage: () => store, changed: () => {}, notice: () => {}, replaced: () => {},
      ownership: { owned: true, acquire: async () => true, release: () => {} } })
    const input = record()
    await expect(session.open(input, 'azure-net', () => false)).rejects.toThrow('cancelled')
    expect(store.getItem(practiceWorkspaceKey)).toBeNull()
    await session.open(input, 'azure-net', () => true)
    const prior = store.getItem(practiceWorkspaceKey)
    expect(() => session.save(record(1).document, 0)).toThrow('Practice could not be saved')
    expect(store.getItem(practiceWorkspaceKey)).toBe(prior)
    await session.open(record(1), 'azure-net', () => true)
    const next = store.getItem(practiceWorkspaceKey)
    expect(() => session.save(input.document, 1)).toThrow('Practice could not be saved')
    expect(store.getItem(practiceWorkspaceKey)).toBe(next)
  })
})
