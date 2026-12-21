import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createDiscrepancyBundle, readDiscrepancyBundle } from '../src/discrepancy-bundle'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { compareAzNetWithObservations } from '../src/azure-net/azure-import'
import { simulateAzNet } from '../src/azure-net/engine'
import type { AzCapturedObservations } from '../src/azure-net/azure-import'
import { contextObservationFixture } from '../tests/azure-observation-fixture'

async function waitForArchive(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    const tab = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
    if (!(await indexedDB.databases()).some(db => db.name === 'aznetsim-capture-evidence')) return false
    return new Promise<boolean>((resolve, reject) => {
      const request = indexedDB.open('aznetsim-capture-evidence', 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('captures', 'readonly')
        const read = transaction.objectStore('captures').get(tab)
        transaction.oncomplete = () => { db.close(); resolve(read.result instanceof Uint8Array) }
        transaction.onabort = () => { db.close(); reject(transaction.error) }
      }
    })
  })).toBe(true)
}

async function describeBundle(page: Page) {
  await page.getByLabel('Summary', { exact: true }).fill('Round trip this evidence')
  await page.getByLabel('Expected result', { exact: true }).fill('Preserve the observations.')
  await page.getByLabel('Actual result', { exact: true }).fill('Retain partial coverage.')
  await page.getByRole('checkbox', { name: /I reviewed the contents and understand/ }).check()
}

async function open(page: Page) {
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  await page.getByText('Report a discrepancy', { exact: true }).click()
}
async function upload(page: Page, bytes: Uint8Array) {
  await page.getByLabel('Issue bundle ZIP file', { exact: true }).setInputFiles({
    name: 'aznetsim-discrepancy.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes),
  })
}
async function download(page: Page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download issue bundle', exact: true }).click()
  const result = await pending, chunks: Buffer[] = []
  expect(result.suggestedFilename()).toBe('aznetsim-discrepancy.zip')
  for await (const chunk of (await result.createReadStream())!) chunks.push(chunk)
  return Buffer.concat(chunks)
}

test('full-network bundles restore denied NIC and BGP evidence without treating it as a match, including Japanese/mobile interaction', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.name = 'Offline investigation'
  topology.vnets.push({ id: 'a', name: 'vnet', region: 'westeurope', role: 'spoke-vnet', prefixes: ['10.1.0.0/16'],
    subnets: [{ id: 's', name: 'work', prefix: '10.1.0.0/24' }], gateways: [], appliances: [] })
  const observations: AzCapturedObservations = {
    capturedAt: '2026-01-01T00:00:00.000Z', collectorVersion: 'test-collector', resourceGroup: 'network', observationVersion: 1,
    nicEffectiveRoutes: [{ nicName: 'vm-nic', nicId: '/nic', vnetName: 'vnet', subnetName: 'work',
      effectiveRoutes: [], observation: { state: 'denied', complete: false } }],
    vngLearnedRoutes: { gateway: [{ network: '172.16.0.0/16', asPath: '65001 65001' }] },
  }
  const bytes = createDiscrepancyBundle({
    mode: 'azure-network', topology, observations, notices: ['Permission denied; evidence is incomplete.'],
    comparison: compareAzNetWithObservations(topology, simulateAzNet(topology), observations), comparisonCurrent: true,
  }, { summary: 'Denied NIC route capture', expected: 'A complete captured table.', actual: 'Permission denied.' },
  { version: 'test-version', revision: 'original-commit', engineRevision: 'original-commit', host: 'windows' })
  await page.goto('/?mode=full')
  await open(page)
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await upload(page, bytes)
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  await page.getByRole('checkbox', { name: /I understand this replaces the current workspace/ }).check()
  await page.getByRole('button', { name: 'Replace workspace and replay bundle', exact: true }).click()
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('COVERAGE UNKNOWN')
  await expect(page.getByText('Imported historical evidence from app test-version', { exact: false })).toBeVisible()
  await expect(page.getByText('Permission denied; evidence is incomplete.', { exact: true })).toBeVisible()
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1')))!).topology.name).toBe(topology.name)
  await page.getByLabel('Summary', { exact: true }).fill('Round trip this evidence')
  await page.getByLabel('Expected result', { exact: true }).fill('Preserve the observations.')
  await page.getByLabel('Actual result', { exact: true }).fill('Retain partial coverage.')
  await page.getByRole('checkbox', { name: /I reviewed the contents and understand/ }).check()
  const exported = await readDiscrepancyBundle(await download(page))
  if (exported.source.mode !== 'azure-network') throw new Error('Wrong mode')
  expect(exported.source.observations).toEqual(observations)
  await waitForArchive(page)
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await open(page)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('COVERAGE UNKNOWN')
  await describeBundle(page)
  const reloaded = await readDiscrepancyBundle(await download(page))
  expect(reloaded.source.observations).toEqual(observations)
  expect(reloaded.manifest.comparisonAt).toBe(exported.manifest.comparisonAt)
  await openWorkspaceMenu(page, 'View')
  await page.locator('header [data-language-selector]').selectOption('ja')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Issue 用バンドルを読み込む', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('WAN evidence survives full reload in its owning tab, and missing archives require explicit topology-only export or reattachment', async ({ page }) => {
  const capture = contextObservationFixture()
  const file = { name: 'wan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(capture)) }
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles(file)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('2 matched')
  await waitForArchive(page)
  await page.getByRole('dialog').press('Escape')
  await open(page)
  await describeBundle(page)
  const before = await readDiscrepancyBundle(await download(page))
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await open(page)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('2 matched')
  await describeBundle(page)
  const after = await readDiscrepancyBundle(await download(page))
  expect(after.source.capture).toEqual(capture)
  expect(after.source.observations).toEqual(before.source.observations)
  expect(after.source.comparison).toEqual(before.source.comparison)
  expect(after.manifest.comparisonAt).toBe(before.manifest.comparisonAt)
  expect(after.source.topology.azureImport?.tables).toBeUndefined()
  await page.getByRole('dialog').press('Escape')
  await page.evaluate(async () => {
    const id = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('aznetsim-capture-evidence', 1)
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('captures', 'readwrite')
        transaction.objectStore('captures').delete(id)
        transaction.oncomplete = () => { db.close(); resolve() }
        transaction.onabort = () => { db.close(); reject(transaction.error) }
      }
      request.onerror = () => reject(request.error)
    })
  })
  await page.reload()
  await open(page)
  await expect(page.getByText('Original Azure evidence is unavailable.', { exact: false })).toBeVisible()
  await describeBundle(page)
  await expect(page.getByRole('button', { name: 'Download issue bundle', exact: true })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Export a topology-only bundle without the missing Azure evidence.' }).check()
  expect((await readDiscrepancyBundle(await download(page))).source.observations).toBeNull()
  await page.getByRole('dialog').press('Escape')
  // A fresh file import gets a distinct document and must not inherit the missing archive.
  await page.locator('input[data-desktop-import]').setInputFiles(file)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('2 matched')
  await waitForArchive(page)
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await open(page)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('2 matched')
  await expect(page.getByText('Original Azure evidence is unavailable.', { exact: false })).toHaveCount(0)
})

test('imports a collector-valid capture above 4 MB without putting observation rows in browser topology storage', async ({ page }) => {
  const capture = contextObservationFixture()
  capture.observations.tables = capture.observations.tables.map((table, index) => ({
    ...table, status: 'complete', routes: Array.from({ length: 6000 }, (_, row) => ({
      ...capture.observations.tables[1].routes[0], addressPrefixes: [`10.${100 + index}.${Math.floor(row / 256)}.${row % 256}/32`],
    })),
  }))
  const raw = JSON.stringify(capture)
  expect(Buffer.byteLength(raw)).toBeGreaterThan(4_000_000)
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles({ name: 'large-wan.json', mimeType: 'application/json', buffer: Buffer.from(raw) })
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('12000 unassessed', { timeout: 30000 })
  await expect(page.getByTestId('aznet-comparison-report').locator('tbody tr')).toHaveCount(200)
  await page.getByRole('navigation', { name: 'Observed route pages' }).first().getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('101–200 of 6000')
  await waitForArchive(page)
  const stored = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1')!)
  expect(stored.length).toBeLessThan(20000)
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await open(page)
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('12000 unassessed', { timeout: 30000 })
  await describeBundle(page)
  const restored = await readDiscrepancyBundle(await download(page))
  expect(restored.source.capture).toEqual(capture)
  expect(restored.source.observations?.wan?.[0].tables.map(table => table.routes.length)).toEqual([6000, 6000])
})

for (const failure of ['corrupt', 'denied', 'full'] as const) test(`makes ${failure} archive failures explicit without losing session evidence or silently evicting archives`, async ({ page }) => {
  if (failure === 'denied') await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, version) {
      if (name === 'aznetsim-capture-evidence') throw new DOMException('Storage denied', 'SecurityError')
      return open.call(this, name, version)
    }
  })
  await page.goto('/?mode=full')
  if (failure === 'full') await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('aznetsim-capture-evidence', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('captures')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('captures', 'readwrite')
        for (let index = 0; index < 64; index++) transaction.objectStore('captures').put(new Uint8Array([index]), crypto.randomUUID())
        transaction.oncomplete = () => { db.close(); resolve() }
        transaction.onabort = () => { db.close(); reject(transaction.error) }
      }
    })
  })
  const capture = contextObservationFixture()
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'wan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(capture)),
  })
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('2 matched')
  await page.getByText('Report a discrepancy', { exact: true }).click()
  if (failure === 'corrupt') await waitForArchive(page)
  else await expect(page.getByRole('alert')).toContainText('export an issue ZIP before reload')
  await describeBundle(page)
  expect((await readDiscrepancyBundle(await download(page))).source.capture).toEqual(capture)
  if (failure === 'denied') return
  await page.evaluate(async corrupt => {
    const id = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('aznetsim-capture-evidence', 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('captures', 'readwrite')
        const store = transaction.objectStore('captures')
        if (corrupt) store.put(new Uint8Array([0]), id)
        const count = store.count()
        transaction.oncomplete = () => {
          db.close()
          if (count.result !== (corrupt ? 1 : 64)) reject(new Error('Archive was silently evicted'))
          else resolve()
        }
        transaction.onabort = () => { db.close(); reject(transaction.error) }
      }
    })
  }, failure === 'corrupt')
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await open(page)
  await expect(page.getByRole('alert').filter({ hasText: 'Capture evidence could not be restored.' })).toBeVisible()
  await describeBundle(page)
  await expect(page.getByRole('button', { name: 'Download issue bundle', exact: true })).toBeDisabled()
  // A failed restore must preserve the marker and original bytes for recovery.
  expect(await page.evaluate(() => {
    const id = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
    return localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:capture`)
  })).not.toBeNull()
})
