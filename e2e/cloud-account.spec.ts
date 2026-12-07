import { expect, test, type Page } from '@playwright/test'
import { cloudFixture, testOwner } from '../tests/user-cloud-fixture'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { exampleCourse } from '../src/learning/course-examples'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import { orderedTasks } from '../src/learning/runner'
import { openLearning, learningAdvancedOptions, completeLearningTasks, learningSidebar, completionFixture } from './learning-helpers'
import { sampleHubSpokeFirewallUdr, sampleHybridVwanAndHubSpoke } from '../src/azure-net/model'
import { readFileSync } from 'node:fs'
import { workspaceStorageKeys, workspaceSessionKey } from '../src/workspace-session'
import { parseCloudTopology } from '../src/cloud/contracts'
import { graphicalDetailTopology } from '../tests/fixtures/network-detail'
import { example } from '../src/model'
import AxeBuilder from '@axe-core/playwright'
import { languageStorageKey } from '../src/i18n'
import { openWorkspaceActions } from './document-action-helpers'

async function documentCloudMetadata(page: Page, documentId?: string) {
  return page.evaluate(documentId => {
    const id = documentId ?? JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
    return localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:cloud`)
  }, documentId)
}

async function setup(page: Page, accountName?: string) {
  const service = cloudFixture([new URL(test.info().project.use.baseURL as string).origin])
  await page.route('**/src/cloud/configuration.ts*', route => route.fulfill({
    contentType: 'application/javascript', body: `export const readCloudConfiguration = () => window.desktopSimulator ? undefined : ({
      clientId:'11111111-1111-4111-8111-111111111111',
      scope:'api://22222222-2222-4222-8222-222222222222/Cloud.Access',
      base:new URL('/api/cloud',location.origin).href
    });`,
  }))
  await page.route('**/src/cloud/microsoft.ts*', route => route.fulfill({
    contentType: 'application/javascript', body: `export async function createMicrosoftClient() {
      let user;
      const account = () => ({id:user,name:${accountName === undefined ? "user==='bob'?'Test Bob':'Test Alice'" : JSON.stringify(accountName)}});
      return {
        restore:()=>{user=sessionStorage.getItem('mock-cloud-user')||'alice';return account()},
        signIn:async()=>{sessionStorage.setItem('mock-sign-in-count',String(Number(sessionStorage.getItem('mock-sign-in-count')||0)+1));
          user=sessionStorage.getItem('mock-cloud-user')||'alice';return account()},
        signOut:async()=>{user=undefined},
        token:async()=>user
      };
    }`,
  }))
  await page.route('**/api/cloud/**', async route => {
    const request = route.request()
    const result = await service.request(request.url(), {
      method: request.method(), headers: request.headers(), body: request.postData() ?? undefined,
    })
    await route.fulfill({ status: result.status ?? 200, headers: { ...result.headers as Record<string, string>, 'content-type': 'application/json' },
      body: result.jsonBody === undefined ? '' : JSON.stringify(result.jsonBody) })
  })
  page.on('dialog', dialog => { void dialog.accept() })
  return service
}
async function signIn(page: Page) {
  await page.getByTestId('cloud-account-open').click()
  await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  await expect(page.getByRole('button', { name: 'Refresh cloud topologies', exact: true })).toBeEnabled()
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: sign-in confirms practice discard and continues without reopening the account panel`, async ({ page }) => {
    await setup(page)
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.goto(`/?mode=${language === 'en' ? 'vwan' : 'full'}`)
    await page.locator('header [data-language-selector]').selectOption(language)
    await openLearning(page)
    await completeLearningTasks(page, 1, language)
    const originals = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) =>
      key.startsWith('network-simulator:workspace-tab:') && key.endsWith(':topology'))))
    const anonymous = await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)
    const practice = await page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)
    await page.getByTestId('cloud-account-open').click()
    const button = page.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true })
    await expect(button).toBeEnabled()
    page.removeAllListeners('dialog')
    page.once('dialog', dialog => {
      expect(dialog.message()).toContain(text('network edits', 'ネットワークの編集内容'))
      void dialog.dismiss()
    })
    await button.click()
    expect(await page.evaluate(() => sessionStorage.getItem('mock-sign-in-count'))).toBeNull()
    expect(await page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)).toBe(practice)
    page.once('dialog', dialog => { void dialog.accept() })
    await button.click()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('mock-sign-in-count'))).toBe('1')
    await expect(page.getByTestId('cloud-account-open')).toContainText(text('Cloud account', 'クラウド アカウント'))
    await expect(page.getByTestId('learning-status')).toContainText('Test Alice')
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)).toBeNull()
    expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(anonymous)
    expect(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) =>
      key.startsWith('network-simulator:workspace-tab:') && key.endsWith(':topology'))))).toEqual(originals)
  })
}

test('sign-in does not start when protected practice cannot be discarded', async ({ page }) => {
  await setup(page)
  await page.goto('/?mode=full')
  await openLearning(page)
  await completeLearningTasks(page, 1)
  const practice = await page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)
  await page.evaluate(key => {
    const remove = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (name) {
      if (name === key) throw new DOMException('Storage unavailable', 'SecurityError')
      return remove.call(this, name)
    }
  }, practiceWorkspaceKey)
  await page.getByTestId('cloud-account-open').click()
  await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Sign-in was not started' })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('mock-sign-in-count'))).toBeNull()
  expect(await page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)).toBe(practice)
})

for (const language of ['en', 'ja'] as const) {
  test(`${language}: library backup preserves GUIDs and restores only explicitly chosen conflicts`, async ({ page }) => {
    const service = await setup(page), text = (en: string, ja: string) => language === 'ja' ? ja : en
    const ids = [crypto.randomUUID(), crypto.randomUUID()], prefix = `users/${testOwner('alice')}/topologies/`
    const documents = [
      parseCloudTopology({ version: 1, name: 'WAN backup', description: 'Original WAN description', topology: example }),
      parseCloudTopology({ version: 1, name: 'Mixed backup', description: 'Original mixed description',
        topology: { ...sampleHubSpokeFirewallUdr, retainedExtension: { original: 'Keep native fields' } } }),
    ]
    for (const [index, id] of ids.entries()) {
      await service.store.put(`${prefix}${id}.json`, JSON.stringify(documents[index]), null, documents[index].name, documents[index].description)
    }
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1280, height: 1000 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', 'true')
    }, language)
    await page.goto('/?mode=vwan')
    await page.getByTestId('cloud-account-open').click()
    await page.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText(language === 'ja' ? '同期' : 'Synced')
    const open = page.getByRole('button', { name: text('Library backup and import', 'ライブラリのバックアップと取込'), exact: true })
    await open.click()
    const tools = page.getByRole('dialog', { name: text('Library backup and import', 'ライブラリのバックアップと取込'), exact: true })
    const local = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) =>
      key.startsWith('network-simulator:workspace-tab:') || key === 'network-simulator:practice-workspace:v1')))
    await tools.getByRole('checkbox', { name: /^WAN backup / }).check()
    await tools.getByRole('button', { name: text('Prepare selected backup', '選択したバックアップを準備'), exact: true }).click()
    await expect(tools.getByText(language === 'ja' ? /^1件を準備/ : /^1 topologies prepared/)).toBeVisible()
    await tools.getByRole('button', { name: text('Prepare whole-library backup', 'ライブラリ全体のバックアップを準備'), exact: true }).click()
    await expect(tools.getByText(language === 'ja' ? /^2件を準備/ : /^2 topologies prepared/)).toBeVisible()
    const downloading = page.waitForEvent('download')
    await tools.getByRole('button', { name: text('Download backup', 'バックアップをダウンロード'), exact: true }).click()
    const download = await downloading, raw = readFileSync((await download.path())!, 'utf8')
    const archive = JSON.parse(raw)
    expect(archive.entries).toEqual(ids.map((id, index) => ({ id, document: documents[index] })))
    expect(raw).not.toContain('"etag"')
    expect(raw).not.toContain('"token"')
    await service.store.delete(`${prefix}${ids[0]}.json`, service.data.get(`${prefix}${ids[0]}.json`)!.etag)
    await service.store.put(`${prefix}${ids[1]}.json`, JSON.stringify({ ...documents[1], name: 'Changed cloud save' }),
      service.data.get(`${prefix}${ids[1]}.json`)!.etag, 'Changed cloud save')
    const input = tools.getByLabel(text('Library backup JSON file', 'ライブラリのバックアップJSONファイル'), { exact: true })
    await input.setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(raw) })
    const conflict = tools.locator(`[data-backup-id="${ids[1]}"]`)
    await expect(conflict.getByRole('combobox')).toHaveValue('keep')
    expect(service.data.has(`${prefix}${ids[0]}.json`)).toBe(false)
    expect(JSON.parse(service.data.get(`${prefix}${ids[1]}.json`)!.raw).name).toBe('Changed cloud save')
    expect((await new AxeBuilder({ page }).include('.cloud-library-backup').analyze()).violations).toEqual([])
    expect(await tools.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await conflict.getByRole('combobox').selectOption('overwrite')
    page.removeAllListeners('dialog')
    page.once('dialog', dialog => { void dialog.dismiss() })
    const confirm = tools.getByRole('button', { name: text('Confirm batch import', '一括取込を確認'), exact: true })
    await confirm.click()
    expect(service.data.has(`${prefix}${ids[0]}.json`)).toBe(false)
    page.on('dialog', dialog => { void dialog.accept() })
    await confirm.click()
    await expect(tools.getByText(language === 'ja' ? /^結果: 取込2件/ : /^Results: 2 imported/)).toBeVisible()
    for (const [index, id] of ids.entries()) expect(JSON.parse(service.data.get(`${prefix}${id}.json`)!.raw)).toEqual(documents[index])
    await tools.getByRole('button', { name: text('Refresh import preview', '取込プレビューを更新'), exact: true }).click()
    await expect(tools.getByText(text('Identical: skip without writing', '同一: 書き込まずスキップ'), { exact: true })).toHaveCount(2)
    await expect(confirm).toBeDisabled()
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(2)
    expect(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) =>
      key.startsWith('network-simulator:workspace-tab:') || key === 'network-simulator:practice-workspace:v1')))).toEqual(local)
    await tools.getByRole('button', { name: text('Close backup tools', 'バックアップを閉じる'), exact: true }).click()
    await expect(open).toBeFocused()
  })
}

test('library import rejects invalid batches and stale overwrite revisions without losing existing saves', async ({ page }) => {
  const service = await setup(page), id = crypto.randomUUID(), key = `users/${testOwner('alice')}/topologies/${id}.json`
  const saved = parseCloudTopology({ version: 1, name: 'Current', topology: example })
  await service.store.put(key, JSON.stringify(saved), null, saved.name)
  await page.goto('/?mode=vwan')
  await signIn(page)
  await page.getByRole('button', { name: 'Library backup and import', exact: true }).click()
  const tools = page.getByRole('dialog', { name: 'Library backup and import', exact: true })
  const input = tools.getByLabel('Library backup JSON file', { exact: true })
  const archive = { format: 'aznetsim-cloud-library', version: 1, entries: [{ id, document: { ...saved, name: 'Backup' } }] }
  await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...archive, token: 'must not be imported' })) })
  await expect(tools.getByRole('alert')).toContainText('Invalid or unsupported')
  await expect(tools.locator('[data-backup-id]')).toHaveCount(0)
  await input.setInputFiles({ name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archive)) })
  await tools.getByRole('combobox').selectOption('overwrite')
  await service.store.put(key, JSON.stringify({ ...saved, name: 'Newer cloud version' }), service.data.get(key)!.etag, 'Newer cloud version')
  await tools.getByRole('button', { name: 'Confirm batch import', exact: true }).click()
  await expect(tools.getByText(/^Results: 0 imported; 0 matching confirmed; 0 skipped; 1 failed/)).toBeVisible()
  expect(JSON.parse(service.data.get(key)!.raw).name).toBe('Newer cloud version')
  await tools.getByRole('button', { name: 'Refresh import preview', exact: true }).click()
  await expect(tools.getByRole('combobox')).toHaveValue('keep')
})

for (const action of ['cancel', 'sign-out'] as const) {
  test(`library backup ${action} discards delayed account data without downloading a partial file`, async ({ page }) => {
    const service = await setup(page), id = crypto.randomUUID(), key = `users/${testOwner('alice')}/topologies/${id}.json`
    await service.store.put(key, JSON.stringify({ version: 1, name: 'Alice private save', topology: example }), null, 'Alice private save')
    await page.goto('/?mode=vwan')
    await signIn(page)
    await page.getByRole('button', { name: 'Library backup and import', exact: true }).click()
    const tools = page.getByRole('dialog', { name: 'Library backup and import', exact: true })
    let release!: () => void, entered!: () => void, downloads = 0
    const pending = new Promise<void>(resolve => { release = resolve })
    const requested = new Promise<void>(resolve => { entered = resolve })
    page.on('download', () => { downloads++ })
    await page.route(`**/api/cloud/topologies/${id}`, async route => { entered(); await pending; await route.fallback() })
    try {
      await tools.getByRole('button', { name: 'Prepare whole-library backup', exact: true }).click()
      await requested
      if (action === 'cancel') {
        await tools.getByRole('button', { name: 'Cancel batch operation', exact: true }).click()
        release()
        await expect(tools.getByRole('alert')).toContainText('Cancelled. No partial backup was downloaded.')
        await expect(tools.getByRole('button', { name: 'Download backup', exact: true })).toHaveCount(0)
      } else {
        await page.getByRole('button', { name: 'Sign out of this app', exact: true, includeHidden: true })
          .evaluate(button => (button as HTMLButtonElement).click())
        release()
        await expect(tools).toHaveCount(0)
        await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
        await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click()
        const open = page.getByRole('button', { name: 'Library backup and import', exact: true })
        await expect(open).toBeEnabled()
        await expect(tools).toHaveCount(0)
        await open.click()
        await expect(tools.getByRole('checkbox')).toHaveCount(0)
        await expect(tools).not.toContainText('Alice private save')
      }
      expect(downloads).toBe(0)
      expect(JSON.parse(service.data.get(key)!.raw).name).toBe('Alice private save')
    } finally { release() }
  })
}

async function startCloudPicker(page: Page, language: 'en' | 'ja' = 'en') {
  await page.addInitScript(({ language, topology, key }) => {
    localStorage.setItem('vwan-visual-topology:language:v1', language)
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem(key, JSON.stringify(topology))
  }, { language, topology: example, key: workspaceStorageKeys.vwan })
  await page.goto('/?mode=vwan')
  await expect(page.locator('.document-artifact-status')).toBeVisible()
  await page.keyboard.press('Control+Shift+s')
  await expect(page.locator('dialog[open]')).toBeVisible()
  const chooser = page.getByRole('dialog', { name: language === 'ja' ? '名前を付けて保存' : 'Save As', exact: true })
  await chooser.getByRole('combobox', { name: language === 'ja' ? '保存先' : 'Destination', exact: true }).selectOption('cloud')
  await chooser.getByRole('button', { name: language === 'ja' ? 'Microsoft でサインイン' : 'Sign in with Microsoft', exact: true }).click()
  return chooser
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: cloud destination picker signs in, saves a new description and then uses direct Save`, async ({ page }) => {
    const service = await setup(page), text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1280, height: 950 })
    const chooser = await startCloudPicker(page, language)
    await expect(chooser.getByRole('radio', { name: text('Save new cloud topology', '新しいクラウドのトポロジとして保存'), exact: true })).toBeChecked()
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(0)
    await chooser.getByLabel(text('Name', '名前'), { exact: true }).fill('Picker new save')
    await chooser.getByLabel(text('Description (optional)', '説明 (省略可)'), { exact: true }).fill('Saved description\n説明')
    expect((await new AxeBuilder({ page }).include('.document-command-dialog').analyze()).violations).toEqual([])
    expect(await chooser.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await chooser.getByRole('button', { name: text('Save', '保存'), exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(chooser).toHaveCount(0)
    const [key, record] = [...service.data].find(([key]) => key.includes('/topologies/'))!
    expect(JSON.parse(record.raw)).toMatchObject({ name: 'Picker new save', description: 'Saved description\n説明', topology: example })
    await expect.poll(() => documentCloudMetadata(page)).not.toBeNull()
    const id = key.split('/').at(-1)!.replace('.json', '')
    expect(JSON.parse((await documentCloudMetadata(page))!)).toMatchObject({ id, accountId: 'alice' })
    await openWorkspaceActions(page)
    await page.locator('.topology-name').fill('New native edits')
    await page.keyboard.press('Control+s')
    await expect.poll(() => JSON.parse(service.data.get(key)!.raw).topology.name).toBe('New native edits')
    await expect(chooser).toHaveCount(0)
    expect(JSON.parse(service.data.get(key)!.raw)).toMatchObject({ name: 'Picker new save', description: 'Saved description\n説明' })
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
  })

  test(`${language}: cloud destination picker identifies duplicate saves and both cancelled confirmations leave them untouched`, async ({ page }) => {
    const service = await setup(page), text = (en: string, ja: string) => language === 'ja' ? ja : en
    const ids = [crypto.randomUUID(), crypto.randomUUID()], prefix = `users/${testOwner('alice')}/topologies/`
    for (const [index, id] of ids.entries()) await service.store.put(`${prefix}${id}.json`, JSON.stringify({
      version: 1, name: 'Duplicate destination', description: `Description ${index}`, topology: { ...example, name: `Remote ${index}` },
    }), null, 'Duplicate destination', `Description ${index}`)
    const original = [...service.data].map(([key, value]) => [key, value.raw])
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1280, height: 950 })
    const chooser = await startCloudPicker(page, language)
    await chooser.getByRole('searchbox', { name: text('Find cloud saves', 'クラウドの保存を検索'), exact: true }).fill('Duplicate')
    await chooser.getByRole('combobox', { name: text('Sort cloud saves', 'クラウドの保存の並べ替え'), exact: true }).selectOption('name')
    const selected = chooser.locator(`[data-cloud-save-id="${ids[1]}"]`).getByRole('radio')
    await selected.focus()
    await page.keyboard.press('Space')
    await expect(selected).toBeChecked()
    const local = await page.evaluate(key => localStorage.getItem(key), workspaceStorageKeys.vwan)
    const binding = await documentCloudMetadata(page)
    expect((await new AxeBuilder({ page }).include('.document-command-dialog').analyze()).violations).toEqual([])
    page.removeAllListeners('dialog')
    for (const rejected of [0, 1]) {
      let count = 0
      const decide = (dialog: import('@playwright/test').Dialog) => { void (count++ === rejected ? dialog.dismiss() : dialog.accept()) }
      page.on('dialog', decide)
      await chooser.getByRole('button', { name: text('Save', '保存'), exact: true }).click()
      await expect(chooser.getByRole('button', { name: text('Save', '保存'), exact: true })).toBeEnabled()
      page.off('dialog', decide)
      expect(count).toBe(rejected + 1)
      expect([...service.data].map(([key, value]) => [key, value.raw])).toEqual(original)
      expect(await documentCloudMetadata(page)).toBe(binding)
    }
    page.on('dialog', dialog => { void dialog.accept() })
    await chooser.getByRole('button', { name: text('Cancel', 'キャンセル'), exact: true }).click()
    await expect(chooser).toHaveCount(0)
    expect(await documentCloudMetadata(page)).toBe(binding)
    await page.keyboard.press('Control+Shift+s')
    await chooser.getByRole('combobox', { name: text('Destination', '保存先'), exact: true }).selectOption('cloud')
    await chooser.locator(`[data-cloud-save-id="${ids[1]}"]`).getByRole('radio').check()
    await chooser.getByRole('button', { name: text('Save', '保存'), exact: true }).click()
    await expect(chooser).toHaveCount(0)
    expect(JSON.parse(service.data.get(`${prefix}${ids[1]}.json`)!.raw)).toMatchObject({
      name: 'Duplicate destination', description: 'Description 1', topology: example,
    })
    expect(service.data.get(`${prefix}${ids[0]}.json`)!.raw).toBe(original[0][1])
    expect(await page.evaluate(key => localStorage.getItem(key), workspaceStorageKeys.vwan)).toBe(local)
    expect(JSON.parse((await documentCloudMetadata(page))!).id).toBe(ids[1])
  })
}

test('cloud destination picker rejects stale versions and requires reselecting after refresh or changing destination type', async ({ page }) => {
  const service = await setup(page), id = crypto.randomUUID(), key = `users/${testOwner('alice')}/topologies/${id}.json`
  await service.store.put(key, JSON.stringify({ version: 1, name: 'Reviewed save', topology: example }), null, 'Reviewed save')
  const chooser = await startCloudPicker(page)
  await chooser.locator(`[data-cloud-save-id="${id}"]`).getByRole('radio').check()
  const before = service.data.get(key)!
  await service.store.put(key, JSON.stringify({ version: 1, name: 'Changed elsewhere', description: 'Reviewed later', topology: example }),
    before.etag, 'Changed elsewhere', 'Reviewed later')
  const changed = service.data.get(key)!.raw
  await chooser.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(chooser.getByRole('alert')).toContainText('The selected cloud save changed')
  expect(service.data.get(key)!.raw).toBe(changed)
  expect(await documentCloudMetadata(page)).toBeNull()
  await chooser.getByRole('button', { name: 'Refresh cloud destinations', exact: true }).click()
  await expect(chooser.getByRole('radio', { name: /^Overwrite cloud save Changed elsewhere / })).toBeVisible()
  await expect(chooser.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await chooser.locator(`[data-cloud-save-id="${id}"]`).getByRole('radio').check()
  await chooser.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('file')
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const delayed = async (route: import('@playwright/test').Route) => { await pending; await route.fallback() }
  await page.route('**/api/cloud/topologies', delayed)
  try {
    await chooser.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('cloud')
    await expect(chooser.getByText('Loading cloud saves...', { exact: true })).toBeVisible()
    await expect(chooser.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    release()
    await expect(chooser.locator(`[data-cloud-save-id="${id}"]`)).toBeVisible()
    await chooser.locator(`[data-cloud-save-id="${id}"]`).getByRole('radio').check()
    await chooser.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(chooser).toHaveCount(0)
    expect(JSON.parse(service.data.get(key)!.raw)).toMatchObject({ name: 'Changed elsewhere', description: 'Reviewed later' })
  } finally { release() }
})

for (const nextAccount of ['alice', 'bob']) {
  test(`cloud destination picker ignores a pending old response after reconnecting as ${nextAccount}`, async ({ page }) => {
    const service = await setup(page), ids = [crypto.randomUUID(), crypto.randomUUID()]
    for (const [index, owner] of ['alice', 'bob'].entries()) await service.store.put(
      `users/${testOwner(owner)}/topologies/${ids[index]}.json`,
      JSON.stringify({ version: 1, name: `${owner} destination`, topology: example }), null, `${owner} destination`)
    const chooser = await startCloudPicker(page)
    await chooser.locator(`[data-cloud-save-id="${ids[0]}"]`).getByRole('radio').check()
    let release!: () => void, requests = 0
    const pending = new Promise<void>(resolve => { release = resolve })
    const delayed = async (route: import('@playwright/test').Route) => {
      if (requests++) return route.fallback()
      const request = route.request(), result = await service.request(request.url(), { headers: request.headers() })
      await pending
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result.jsonBody) })
    }
    await page.route('**/api/cloud/topologies', delayed)
    try {
      await chooser.getByRole('button', { name: 'Refresh cloud destinations', exact: true }).click()
      await expect(chooser.getByText('Loading cloud saves...', { exact: true })).toBeVisible()
      await page.evaluate(owner => sessionStorage.setItem('mock-cloud-user', owner), nextAccount)
      await chooser.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
      const index = nextAccount === 'alice' ? 0 : 1
      await expect(chooser.locator(`[data-cloud-save-id="${ids[index]}"]`)).toBeVisible()
      release()
      await expect(chooser.getByRole('radio', { name: 'Save new cloud topology', exact: true })).toBeChecked()
      if (nextAccount === 'bob') await expect(chooser.locator(`[data-cloud-save-id="${ids[0]}"]`)).toHaveCount(0)
      await chooser.locator(`[data-cloud-save-id="${ids[index]}"]`).getByRole('radio').check()
      await chooser.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(chooser).toHaveCount(0)
      expect(JSON.parse((await documentCloudMetadata(page))!)).toMatchObject({ id: ids[index], accountId: nextAccount })
    } finally { release() }
  })
}

for (const status of [401, 503]) {
  test(`cloud destination picker distinguishes a ${status} list failure from an empty library and recovers`, async ({ page }) => {
    const service = await setup(page)
    const unavailable = async (route: import('@playwright/test').Route) => route.fulfill({ status, body: '{}' })
    await page.route('**/api/cloud/topologies', unavailable)
    const chooser = await startCloudPicker(page)
    await expect(chooser.getByRole('alert')).toContainText(status === 401 ? 'Sign in again' : 'not an empty library')
    await expect(chooser.getByText('No cloud saves yet. Choose Save new.', { exact: true })).toHaveCount(0)
    const newSave = chooser.getByRole('radio', { name: 'Save new cloud topology', exact: true })
    if (status === 401) {
      await expect(newSave).toBeDisabled()
      await expect(chooser.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    } else await expect(newSave).toBeChecked()
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(0)
    await page.unroute('**/api/cloud/topologies', unavailable)
    await chooser.getByRole('button', { name: 'Refresh cloud destinations', exact: true }).click()
    await expect(chooser.getByText('No cloud saves yet. Choose Save new.', { exact: true })).toBeVisible()
    await expect(chooser.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
    await newSave.check()
    await chooser.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(chooser).toHaveCount(0)
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
  })
}

test('cloud destination picker supports overwrite at the fifty-save limit without pretending filtering frees space', async ({ page }) => {
  const service = await setup(page), ids: string[] = []
  for (let index = 0; index < 50; index++) {
    const id = crypto.randomUUID(); ids.push(id)
    await service.store.put(`users/${testOwner('alice')}/topologies/${id}.json`,
      JSON.stringify({ version: 1, name: `Destination ${index}`, topology: example }), null, `Destination ${index}`)
  }
  const chooser = await startCloudPicker(page)
  await expect(chooser.getByRole('radio', { name: 'Save new cloud topology', exact: true })).toBeDisabled()
  await chooser.getByRole('searchbox', { name: 'Find cloud saves', exact: true }).fill('Destination 49')
  await expect(chooser.getByRole('radio', { name: 'Save new cloud topology', exact: true })).toBeDisabled()
  await chooser.locator(`[data-cloud-save-id="${ids[49]}"]`).getByRole('radio').check()
  await chooser.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(chooser).toHaveCount(0)
  expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(50)
  expect(JSON.parse((await documentCloudMetadata(page))!).id).toBe(ids[49])
})

test('cloud destination picker retries a lost new-save acknowledgement without duplicating the destination', async ({ page }) => {
  const service = await setup(page), chooser = await startCloudPicker(page)
  await chooser.getByLabel('Name', { exact: true }).fill('Lost picker acknowledgement')
  const interrupted = async (route: import('@playwright/test').Route) => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    await service.request(request.url(), { method: 'PUT', headers: request.headers(), body: request.postData()! })
    await route.abort()
  }
  await page.route('**/api/cloud/topologies/*', interrupted)
  await chooser.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(chooser.getByRole('alert')).toBeVisible()
  expect(await documentCloudMetadata(page)).toBeNull()
  const [key, record] = [...service.data].find(([key]) => key.includes('/topologies/'))!
  await page.unroute('**/api/cloud/topologies/*', interrupted)
  await chooser.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(chooser).toHaveCount(0)
  expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
  expect(service.data.get(key)!.raw).toBe(record.raw)
  expect(JSON.parse((await documentCloudMetadata(page))!).id).toBe(key.split('/').at(-1)!.replace('.json', ''))
})

for (const mode of ['vwan', 'full'] as const) {
  test(`${mode}: a clean final cloud tab closes into an unlinked empty editor with its cloud library still reachable`, async ({ page }) => {
    const service = await setup(page)
    await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
    await page.goto(`/?mode=${mode}`)
    await signIn(page)
    await page.getByLabel('Cloud topology name', { exact: true }).fill('Closed cloud original')
    await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Closed cloud original', exact: true })).toBeVisible()
    const before = [...service.data].find(([key]) => key.includes('/topologies/'))![1].raw
    const originalId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
    const metadata = await documentCloudMetadata(page)
    const account = page.getByRole('dialog', { name: 'Cloud account', exact: true })
    await account.getByRole('button', { name: 'Close', exact: true }).click()
    await page.locator('.workspace-tab-close').click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Workspace', exact: true })).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).not.toBe(originalId)
    expect(await documentCloudMetadata(page)).toBeNull()
    expect(await documentCloudMetadata(page, originalId)).toBe(metadata)
    await page.getByTestId('cloud-account-open').click()
    await expect(page.getByRole('button', { name: 'Refresh cloud topologies', exact: true })).toBeEnabled()
    await expect(page.getByRole('heading', { name: 'Closed cloud original', exact: true })).toBeVisible()
    await account.getByRole('button', { name: 'Close', exact: true }).click()
    await page.keyboard.press('Control+s')
    const chooser = page.getByRole('dialog', { name: 'Save As', exact: true })
    await expect(chooser).toBeVisible()
    await expect(chooser.getByRole('option', { name: 'Private cloud library', exact: true })).toBeEnabled()
    expect([...service.data].find(([key]) => key.includes('/topologies/'))![1].raw).toBe(before)
    await chooser.getByRole('button', { name: 'Cancel', exact: true }).click()
  })

  for (const failure of ['quota', 'other-window'] as const) {
    test(`${mode} ${failure}: profile recovery failure stays in save details after a confirmed cloud save`, async ({ page, context }) => {
      let service = await setup(page)
      await page.goto(`/?mode=${mode}`)
      const edit = async (target: Page, name: string) => {
        if (mode === 'vwan') await target.getByLabel('Topology name', { exact: true }).fill(name)
        else await target.getByTestId('aznet-add-vnet-btn').click()
      }
      await edit(page, 'Owned design')
      await expect(page.getByTestId('document-cloud-state')).toHaveText('Locally saved')
      const key = workspaceStorageKeys[mode === 'vwan' ? 'vwan' : 'azure-net']
      const original = await page.evaluate(key => localStorage.getItem(key), key)
      const target = failure === 'other-window' ? await context.newPage() : page
      try {
        if (target !== page) {
          service = await setup(target)
          await target.goto(`/?mode=${mode}`)
          await expect(target.getByTestId('workspace-recovery-notice')).toContainText('Another window owns profile storage.')
          await target.getByTestId('workspace-recovery-notice').getByRole('button', { name: 'Save to cloud', exact: true }).click()
          const destination = target.getByRole('dialog', { name: 'Save As', exact: true })
          await expect(destination.getByRole('combobox', { name: 'Destination', exact: true })).toHaveValue('cloud')
          await destination.getByRole('button', { name: 'Cancel', exact: true }).click()
        } else {
          await target.evaluate(() => {
            const set = Storage.prototype.setItem
            Storage.prototype.setItem = function (key, value) {
              if (/^network-simulator:workspace-tab:v1:.*:topology$/.test(key)) throw new DOMException('Test quota exhausted', 'QuotaExceededError')
              return set.call(this, key, value)
            }
          })
        }
        await edit(target, 'Cloud-only design')
        const status = target.getByTestId('document-save-state')
        await expect(status).toHaveText('Not saved')
        await expect(target.getByTestId('aznet-save-error')).toHaveCount(0)
        await expect(target.getByText('Browser storage is unavailable or full. Use Save As to preserve your topology.', { exact: true })).toHaveCount(0)
        await signIn(target)
        await target.getByLabel('Cloud topology name', { exact: true }).fill('Confirmed without profile recovery')
        await target.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
        await expect(target.getByRole('heading', { name: 'Confirmed without profile recovery', exact: true })).toBeVisible()
        const account = target.getByRole('dialog', { name: 'Cloud account', exact: true })
        await account.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(status).toHaveText('Cloud saved')
        await expect(status).toHaveAttribute('title', /Profile recovery unavailable/)
        await expect(target.locator('.document-artifact-details summary')).toHaveAttribute('title', /Profile recovery unavailable/)
        await expect(target.getByRole('tab', { selected: true }).locator('..').locator('small')).toHaveText('Cloud saved')
        await expect(target.getByRole('tab', { selected: true })).toHaveAttribute('title', /Profile recovery unavailable/)
        const saved = [...service.data].find(([key]) => key.includes('/topologies/'))![1].raw
        await edit(target, 'New unsaved edits')
        await expect(status).toHaveText('Not saved')
        await expect(target.getByTestId('aznet-save-error')).toHaveCount(0)
        expect([...service.data].find(([key]) => key.includes('/topologies/'))![1].raw).toBe(saved)
        expect(await target.evaluate(key => localStorage.getItem(key), key)).toBe(original)
      } finally {
        if (target !== page) await target.close()
      }
    })
  }
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: learning status follows actual pending, failed, synced and conflicting cloud progress`, async ({ page }) => {
    const service = await setup(page)
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    }, language)
    let releaseRead!: () => void, releaseWrite!: () => void
    const reading = new Promise<void>(resolve => { releaseRead = resolve })
    const writing = new Promise<void>(resolve => { releaseWrite = resolve })
    let writeError: number | undefined = 503
    await page.route('**/api/cloud/progress', async route => {
      if (route.request().method() === 'GET') await reading
      else if (route.request().method() === 'PUT') {
        await writing
        if (writeError) { await route.fulfill({ status: writeError, body: '{}' }); return }
      }
      await route.fallback()
    })
    await page.goto('/?mode=full')
    const learning = page.getByTestId('learning-status-details')
    const summary = page.getByTestId('learning-status')
    const sync = page.getByTestId('learning-cloud-status')
    const closeLearning = () => learning.getByRole('button', { name: text('Close learning status', '学習状態を閉じる'), exact: true }).click()
    const account = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
    const closeAccount = () => account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
    const complete = async () => {
      await closeLearning()
      await openLearning(page)
      await completeLearningTasks(page, 1, language)
      await summary.click()
      await learningAdvancedOptions(page)
    }
    await page.getByTestId('learning-status').click()
    await expect(learning.getByRole('status')).toHaveText(text('Saved locally', 'ローカルに保存済み'))
    await expect(summary).not.toHaveAccessibleName(new RegExp(text('Cloud:', 'クラウド')))
    await closeLearning()
    await page.getByTestId('cloud-account-open').click()
    await account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText(text('Loading', '読み込み中'))
    await closeAccount()
    await page.getByTestId('learning-status').click()
    await expect(sync).toHaveText(text('Cloud progress: Loading', 'クラウドの進捗: 読み込み中'))
    await expect(learning.getByText(text('Saved locally', 'ローカルに保存済み'), { exact: true })).toHaveCount(0)
    await learningAdvancedOptions(page)
    const refresh = learning.getByRole('button', { name: text('Refresh cloud progress', 'クラウドの進捗を再取得'), exact: true })
    await expect(refresh).toBeDisabled()
    releaseRead()
    await expect(sync).toHaveText(text('Cloud progress: Synced', 'クラウドの進捗: 同期済み'))
    await complete()
    await expect(sync).toContainText(text('Saving', '保存中'))
    await expect(summary).toHaveAccessibleName(new RegExp(text('Saving', '保存中')))
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(`${key}:account:alice`)!).completions.length, guidedProgressKey)).toBe(1)
    releaseWrite()
    await expect(sync).toContainText(text('Not synced', '未同期'))
    await expect(summary).toHaveAccessibleName(new RegExp(text('Not synced', '未同期')))
    expect(service.data.has(`users/${testOwner('alice')}/progress.json`)).toBe(false)
    writeError = undefined
    await refresh.click()
    await expect(sync).toHaveText(text('Cloud progress: Synced', 'クラウドの進捗: 同期済み'))
    await expect(summary).toHaveAccessibleName(new RegExp(text('Synced', '同期済み')))
    const cloudKey = `users/${testOwner('alice')}/progress.json`
    expect(JSON.parse(service.data.get(cloudKey)!.raw).completions).toHaveLength(1)
    writeError = 412
    await complete()
    await expect(sync).toContainText(text('Conflict: no cloud overwrite was made', '競合: クラウドは上書きしていません'))
    await expect(summary).toHaveAccessibleName(new RegExp(text('Conflict', '競合')))
    await expect(summary.locator('.learning-status-warning')).toBeVisible()
    expect(JSON.parse(service.data.get(cloudKey)!.raw).completions).toHaveLength(1)
    expect((await new AxeBuilder({ page }).include('.learning-status-panel').analyze()).violations).toEqual([])
    expect(await learning.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await closeLearning()
    await page.getByTestId('practice-workspace-bar').getByRole('button', { name: text('Return to my design', '自分の設計に戻る'), exact: true }).click()
    await page.getByTestId('cloud-account-open').click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText(text('Conflict', '競合'))
    await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
    await account.getByRole('button', { name: text('Sign in again / switch account', '再サインイン / アカウントの切り替え'), exact: true }).click()
    await expect(account).toContainText('Test Bob')
    await expect(page.getByTestId('cloud-progress-status')).toContainText(text('Synced', '同期済み'))
    await closeAccount()
    await page.getByTestId('learning-status').click()
    await expect(sync).toHaveText(text('Cloud progress: Synced', 'クラウドの進捗: 同期済み'))
    await expect(learning).toContainText(text('0 points', '0 ポイント'))
    await closeLearning()
    await page.getByTestId('cloud-account-open').click()
    await account.getByRole('button', { name: text('Sign out of this app', 'このアプリからサインアウト'), exact: true }).click()
    await closeAccount()
    await page.getByTestId('learning-status').click()
    await expect(learning.getByRole('status')).toHaveText(text('Saved locally', 'ローカルに保存済み'))
    await expect(sync).toHaveCount(0)
    await expect(summary).not.toHaveAccessibleName(new RegExp(text('Cloud:', 'クラウド')))
  })
}

for (const [mode, topology] of [['vwan', example], ['hub-spoke', sampleHubSpokeFirewallUdr], ['full', sampleHybridVwanAndHubSpoke]] as const) {
  for (const language of ['en', 'ja']) {
    test(`${mode} ${language}: save status distinguishes linked updates, new copies and same-tab reload`, async ({ page }, info) => {
      const service = await setup(page), text = (en: string, ja: string) => language === 'ja' ? ja : en
      const writes: string[] = []
      page.on('request', request => {
        if (request.method() === 'PUT' && request.url().includes('/api/cloud/topologies/')) writes.push(request.url())
      })
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      const key = workspaceStorageKeys[mode === 'vwan' ? 'vwan' : 'azure-net']
      await page.addInitScript(({ language, key, initial }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('aznet-workspace-tools:v1', 'closed')
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
        if (!sessionStorage.getItem('save-status-seeded')) {
          localStorage.setItem(key, initial)
          sessionStorage.setItem('save-status-seeded', 'true')
        }
      }, { language, key, initial: JSON.stringify(mode === 'vwan' ? topology : { sampleId: '', topology }) })
      await page.goto(`/?mode=${mode}`)
      const persistent = page.getByTestId('cloud-account-open')
      const status = page.locator('.document-artifact-status')
      const statusDetails = page.locator('.document-artifact-details > summary')
      const matches = text('Cloud saved', 'クラウドに保存済み')
      const modified = text('Locally saved', 'ローカルに保存済み')
      const matchesDetail = text('Matches last confirmed cloud save', '最後に確認したクラウドの保存と一致')
      const modifiedDetail = text('Local changes not saved to cloud', 'ローカルの変更はクラウドに未保存')
      await openWorkspaceActions(page)
      await expect(status).toHaveText(modified)
      await expect(statusDetails).toHaveAttribute('title', new RegExp(text('No cloud save linked in this tab', 'このタブに関連するクラウドの保存はありません')))
      await persistent.focus(); await page.keyboard.press('Enter')
      const account = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
      await account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
      const create = account.getByRole('button', { name: text('Save as new cloud copy', '新しいクラウドのコピーとして保存'), exact: true })
      await expect(create).toBeEnabled()
      await account.getByLabel(text('Cloud topology name', 'クラウドのトポロジ名'), { exact: true }).fill('Linked design')
      await create.click()
      await expect(account.getByRole('heading', { name: 'Linked design', exact: true })).toBeVisible()
      const [originalKey, original] = [...service.data].find(([key]) => key.includes('/topologies/'))!
      await account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
      await expect(persistent).toBeFocused()
      await expect(status).toHaveText(matches)
      await expect(statusDetails).toHaveAttribute('title', new RegExp(matchesDetail))
      if (mode === 'vwan') await page.locator('.topology-name').fill('Edited design')
      else {
        await page.getByTitle(text('Workspace controls', 'ワークスペースの操作'), { exact: true }).click()
        await page.getByRole('complementary').getByRole('searchbox').fill('VNet')
        await page.getByTestId('aznet-add-vnet-btn').click()
        await page.keyboard.press('Escape')
      }
      await expect(status).toHaveText(modified)
      await expect(statusDetails).toHaveAttribute('title', new RegExp(modifiedDetail))
      await openWorkspaceActions(page)
      if (mode === 'vwan') { await persistent.focus(); await page.keyboard.press('Control+z') }
      else await page.getByRole('button', { name: text('Undo', '元に戻す'), exact: true }).click()
      await expect(status).toHaveText(matches)
      if (mode === 'vwan') await page.keyboard.press('Control+y')
      else await page.getByRole('button', { name: text('Redo', 'やり直す'), exact: true }).click()
      await expect(status).toHaveText(modified)
      const edited = await page.evaluate(key => localStorage.getItem(key), key)
      await persistent.press('Enter')
      const update = account.getByRole('button', { name: text('Update linked cloud save', '関連するクラウドの保存を更新'), exact: true })
      await expect(update).toBeEnabled()
      await update.click()
      await expect.poll(() => service.data.get(originalKey)!.etag).not.toBe(original.etag)
      await expect(create).toBeEnabled()
      expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
      expect(JSON.parse(service.data.get(originalKey)!.raw).topology).not.toEqual(JSON.parse(original.raw).topology)
      await account.getByLabel(text('Cloud topology name', 'クラウドのトポロジ名'), { exact: true }).fill('Separate copy')
      await create.click()
      await expect(account.getByRole('heading', { name: 'Separate copy', exact: true })).toBeVisible()
      expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(2)
      const metadata = JSON.parse((await documentCloudMetadata(page))!)
      expect(metadata.id).not.toBe(originalKey.split('/').at(-1)!.replace('.json', ''))
      expect(metadata).not.toHaveProperty('topology')
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      await account.evaluate(element => { element.scrollTop = 0 })
      await account.screenshot({ path: info.outputPath(`save-status-${mode}-${language}.png`) })
      await page.keyboard.press('Escape')
      await expect(persistent).toBeFocused()
      const writeCount = writes.length
      await page.reload()
      await expect(status).toHaveText(matches)
      expect(writes).toHaveLength(writeCount)
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(edited)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`save-header-${mode}-${language}.png`) })
      await openWorkspaceActions(page)
      await persistent.click()
      await expect(account.getByText('Separate copy', { exact: true }).first()).toBeVisible()
      await account.getByRole('button', { name: text('Sign out of this app', 'このアプリからサインアウト'), exact: true }).click()
      await account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
      await expect(status).toHaveText(modified)
      await expect(statusDetails).toHaveAttribute('title', new RegExp(text('No cloud save linked in this tab', 'このタブに関連するクラウドの保存はありません')))
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(edited)
      expect(await documentCloudMetadata(page)).toBeNull()
    })
  }
}

test('an acknowledged upload keeps later edits dirty and imports open independent unlinked tabs', async ({ page }) => {
  const service = await setup(page)
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, sampleHubSpokeFirewallUdr)
  await page.goto('/?mode=full')
  await signIn(page)
  let release!: () => void
  const acknowledgement = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/cloud/topologies/*', async route => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    const result = await service.request(request.url(), { method: 'PUT', headers: request.headers(), body: request.postData()! })
    await acknowledgement
    await route.fulfill({ status: result.status ?? 200,
      headers: { ...result.headers as Record<string, string>, 'content-type': 'application/json' },
      body: result.jsonBody === undefined ? '' : JSON.stringify(result.jsonBody) })
  })
  try {
    await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
    await expect.poll(() => [...service.data.keys()].filter(key => key.includes('/topologies/')).length).toBe(1)
    const [, uploaded] = [...service.data].find(([key]) => key.includes('/topologies/'))!
    await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByTitle('Workspace controls', { exact: true }).click()
    await page.getByRole('complementary').getByRole('searchbox').fill('VNet')
    await page.getByTestId('aznet-add-vnet-btn').click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.document-artifact-details > summary')).toHaveAttribute('title', /Uploading a snapshot…/)
    release()
    await expect(page.locator('.document-artifact-details > summary')).toHaveAttribute('title', /Local changes not saved to cloud/)
    const current = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const originalId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
    expect(current.vnets.length).toBe(JSON.parse(uploaded.raw).topology.vnets.length + 1)
    const input = page.locator('input[type=file]').first()
    await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version":99}') })
    await expect(page.getByTestId('aznet-workspace-notice')).toContainText('Import rejected')
    const linked = await documentCloudMetadata(page)
    expect(linked).not.toBeNull()
    await input.setInputFiles({ name: 'replacement.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(current)) })
    await expect(page.locator('.document-artifact-details > summary')).toHaveAttribute('title', /No cloud save linked in this tab/)
    expect(await documentCloudMetadata(page)).toBeNull()
    expect(await documentCloudMetadata(page, originalId)).toBe(linked)
    await page.locator(`#workspace-tab-${originalId}`).click()
    await expect(page.locator('.document-artifact-details > summary')).toHaveAttribute('title', /Local changes not saved to cloud/)
    expect(JSON.parse([...service.data].find(([key]) => key.includes('/topologies/'))![1].raw)).toEqual(JSON.parse(uploaded.raw))
  } finally { release() }
})

function largeSharedTopology() {
  const detail = graphicalDetailTopology('full', 190)
  if (!('vnets' in detail)) throw new Error('Native network fixture required.')
  return { ...structuredClone(sampleHybridVwanAndHubSpoke),
    vnets: [...structuredClone(sampleHybridVwanAndHubSpoke.vnets), ...detail.vnets],
    inventory: detail.inventory, application: detail.application }
}

for (const [mode, topology] of [['vwan', example], ['hub-spoke', sampleHubSpokeFirewallUdr], ['full', sampleHybridVwanAndHubSpoke]] as const) {
  for (const [language, theme] of [['en', 'light'], ['ja', 'dark']] as const) {
    test(`${mode} ${language} ${theme}: latest saved sharing is short, read only and recipient-isolated`, async ({ page }, info) => {
      const text = (en: string, ja: string) => language === 'ja' ? ja : en
      const service = await setup(page)
      const id = crypto.randomUUID(), key = `users/${testOwner('alice')}/topologies/${id}.json`
      const document = parseCloudTopology({ version: 1, name: `Saved ${mode}`, topology: mode === 'full' ? largeSharedTopology() : structuredClone(topology) })
      if (mode === 'full') expect(JSON.stringify(document).length).toBeGreaterThan(50000)
      const etag = await service.store.put(key, JSON.stringify(document), null, document.name)
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      await page.addInitScript(({ language, theme, key, draft }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', theme)
        if (!sessionStorage.getItem('share-local-draft-seeded')) {
          localStorage.setItem(key, draft)
          sessionStorage.setItem('share-local-draft-seeded', 'true')
        }
      }, { language, theme, key: mode === 'vwan' ? workspaceStorageKeys.vwan : workspaceStorageKeys['azure-net'],
        draft: mode === 'vwan' ? JSON.stringify({ ...example, name: 'Recipient local draft' })
          : JSON.stringify({ sampleId: '', topology: { ...sampleHubSpokeFirewallUdr, name: 'Recipient local draft' } }) })
      await page.goto(`/?mode=${mode}`)
      await page.getByTestId('cloud-account-open').click()
      const account = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
      await account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
      const share = account.getByRole('button', { name: new RegExp(`^${text('Share saved version', '保存したバージョンを共有')} `) })
      await expect(share).toBeEnabled()
      const originals = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [...Object.values(workspaceStorageKeys), workspaceSessionKey])
      await share.click()
      const enable = account.getByRole('button', { name: new RegExp(`^${text('Enable a 30-day link', '30 日間のリンクを有効化')}`) })
      await expect(enable).toBeEnabled()
      page.removeAllListeners('dialog')
      page.once('dialog', dialog => { void dialog.dismiss() })
      await enable.click()
      expect([...service.data.keys()].filter(key => key.includes('/shares/'))).toHaveLength(0)
      page.on('dialog', dialog => { void dialog.accept() })
      await enable.click()
      const linkInput = account.getByRole('textbox', { name: text('Read-only link', '読み取り専用リンク'), exact: true })
      await expect(linkInput).toBeVisible()
      const link = await linkInput.inputValue()
      expect(link.length).toBeLessThan(160)
      expect(new URL(link).hash).toMatch(/^#share=[A-Za-z0-9_-]{43}$/)
      expect(new URL(link).search).toBe('')
      expect(link).not.toContain(id)
      expect(service.data.get(key)!.raw).toBe(JSON.stringify(document))
      await account.getByRole('button', { name: text('Sign out of this app', 'このアプリからサインアウト'), exact: true }).click()
      await expect(account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true })).toBeVisible()
      const latest = { ...document, name: `Renamed ${mode}`, topology: { ...(document.topology as object), name: `Latest ${mode}` } }
      const sourceVersion = await service.store.put(key, JSON.stringify(latest), etag, latest.name)
      await page.goto(link)
      await expect(page.getByRole('heading', { name: latest.name, exact: true })).toBeVisible()
      const viewer = page.getByRole('main')
      await expect(viewer.getByText(`${text('Cloud-saved revision', 'クラウドの保存リビジョン')}: ${sourceVersion}`, { exact: true })).toBeVisible()
      await expect(viewer.locator('svg.diagram, svg[data-testid="aznet-diagram-svg"]')).toBeVisible()
      const exportButton = page.getByRole('button', { name: text('Export a local copy', 'ローカル コピーをエクスポート'), exact: true })
      const copyButton = page.getByRole('button', { name: text('Save a copy to my cloud', '自分のクラウドにコピーを保存'), exact: true })
      await expect(exportButton).toBeDisabled()
      await expect(copyButton).toBeDisabled()
      await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).not.toBeVisible()
      await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
      await page.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
      await expect(copyButton).toBeEnabled()
      const download = page.waitForEvent('download')
      await exportButton.click()
      expect(JSON.parse(readFileSync((await (await download).path())!, 'utf8'))).toEqual(latest.topology)
      await copyButton.click()
      await expect(page.getByRole('status')).toContainText(text('Copy saved to your cloud library.', 'コピーを自分のクラウド ライブラリに保存しました。'))
      const copies = [...service.data].filter(([key]) => key.startsWith(`users/${testOwner('bob')}/topologies/`))
      expect(copies).toHaveLength(1)
      expect(JSON.parse(copies[0][1].raw)).toEqual(latest)
      expect(service.data.get(key)!.raw).toBe(JSON.stringify(latest))
      expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [...Object.values(workspaceStorageKeys), workspaceSessionKey])).toEqual(originals)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      await page.screenshot({ path: info.outputPath(`shared-${mode}-${language}-${theme}.png`) })
      await page.getByRole('button', { name: text('Return to workspace', 'ワークスペースに戻る'), exact: true }).click()
      await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
      expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [...Object.values(workspaceStorageKeys), workspaceSessionKey])).toEqual(originals)
      expect(service.data.get(key)!.raw).toBe(JSON.stringify(latest))
    })
  }
}

test('sharing rejects stale and unavailable creation, then permits explicit owner revocation', async ({ page }) => {
  const service = await setup(page), id = crypto.randomUUID()
  const key = `users/${testOwner('alice')}/topologies/${id}.json`
  const document = parseCloudTopology({ version: 1, name: 'Owner cloud save', topology: sampleHubSpokeFirewallUdr })
  const etag = await service.store.put(key, JSON.stringify(document), null, document.name)
  await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
  await page.goto('/?mode=full')
  await signIn(page)
  await page.getByRole('button', { name: /^Share saved version / }).click()
  const enable = page.getByRole('button', { name: /^Enable a 30-day link/ })
  await expect(enable).toBeEnabled()
  await service.store.put(key, JSON.stringify(document), etag, document.name)
  await enable.click()
  await expect(page.getByRole('status').filter({ hasText: 'Cloud save changed.' })).toBeVisible()
  expect([...service.data.keys()].filter(key => key.includes('/shares/'))).toHaveLength(0)
  await page.getByRole('button', { name: 'Refresh cloud topologies', exact: true }).click()
  await expect(enable).toBeEnabled()
  await page.route('**/api/cloud/shares/*', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await enable.click()
  await expect(page.getByRole('status').filter({ hasText: 'Sharing did not complete.' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Read-only link', exact: true })).toHaveCount(0)
  await page.unroute('**/api/cloud/shares/*')
  await enable.click()
  const linkInput = page.getByRole('textbox', { name: 'Read-only link', exact: true })
  await expect(linkInput).toBeVisible()
  const link = await linkInput.inputValue()
  await page.getByRole('button', { name: 'Revoke link', exact: true }).click()
  await expect(linkInput).toHaveCount(0)
  await page.goto(link)
  await expect(page.getByRole('alert')).toContainText('Shared topology unavailable.')
  expect(service.data.get(key)!.raw).toBe(JSON.stringify(document))
})

for (const desktop of [false, true]) test(`${desktop ? 'desktop never resolves externally' : 'unreachable shared API'} keeps local JSON export available`, async ({ page }) => {
  await setup(page)
  const requests: string[] = []
  page.on('request', request => { if (request.url().includes('/api/cloud/')) requests.push(request.url()) })
  if (desktop) await page.addInitScript(() => { Object.defineProperty(window, 'desktopSimulator', { value: {} }) })
  else await page.route('**/api/cloud/shared', route => route.abort('internetdisconnected'))
  await page.goto(`/#share=${'x'.repeat(43)}`)
  await expect(page.getByRole('alert')).toContainText('Shared topology unavailable.')
  if (desktop) expect(requests).toEqual([])
  else { expect(requests.length).toBeGreaterThan(0); expect(requests.every(url => new URL(url).pathname === '/api/cloud/shared')).toBe(true) }
  const count = requests.length
  await page.getByRole('button', { name: 'Return to workspace', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save As', exact: true })).toBeEnabled()
  if (desktop) await expect(page.getByTestId('aznet-share-url-btn')).toBeDisabled()
  expect(requests).toHaveLength(count)
})

for (const language of ['en', 'ja']) for (const theme of ['light', 'dark']) {
  test(`${language} ${theme}: compact cloud library keeps fifty sorted and filtered saves distinct`, async ({ page }, info) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    const service = await setup(page)
    const ids = Array.from({ length: 50 }, () => crypto.randomUUID())
    for (const [index, id] of ids.entries()) {
      const name = index === 44 || index === 45 ? 'Duplicate name'
        : index === 49 ? 'Long configuration '.repeat(6).trim() : `Saved ${String(index).padStart(2, '0')}`
      await service.store.put(`users/${testOwner('alice')}/topologies/${id}.json`, JSON.stringify({
        version: 1, name, topology: { ...sampleHubSpokeFirewallUdr, name: `Cloud topology ${index}` },
      }), null, name)
    }
    const list = service.store.list
    service.store.list = async prefix => (await list(prefix)).map((entry, index) => ({
      ...entry, updatedAt: new Date(Date.UTC(2026, 9, index + 1)).toISOString(),
    }))
    const original = new Map([...service.data].map(([key, value]) => [key, value.raw]))
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    if (language === 'en' && theme === 'dark') {
      const browser = await page.context().newCDPSession(page)
      await browser.send('Emulation.setDeviceMetricsOverride', { width: 720, height: 500, deviceScaleFactor: 2, mobile: false })
    }
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', theme)
    }, { language, theme })
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await page.getByTestId('cloud-account-open').click()
    await page.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    const dialog = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
    const rows = dialog.locator('tbody tr')
    await expect(rows).toHaveCount(50)
    await expect(rows.first()).toHaveAttribute('data-cloud-save-id', ids[49])
    const local = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const search = dialog.getByRole('searchbox', { name: text('Find cloud saves', 'クラウドの保存を検索'), exact: true })
    const sort = dialog.getByRole('combobox', { name: text('Sort cloud saves', 'クラウドの保存の並べ替え'), exact: true })
    await sort.selectOption('name')
    await expect(rows.first()).toContainText('Duplicate name')
    const region = dialog.getByRole('region', { name: text('Cloud saves', 'クラウドの保存'), exact: true })
    await region.scrollIntoViewIfNeeded()
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await region.locator('button').evaluateAll(buttons => buttons.every(button => {
      const bounds = button.getBoundingClientRect(), parent = button.closest('[role="region"]')!.getBoundingClientRect()
      return bounds.left >= parent.left && bounds.right <= parent.right && bounds.height >= 36
    }))).toBe(true)
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([])
    await region.screenshot({ path: info.outputPath(`cloud-library-${language}-${theme}.png`) })
    await search.fill('no matching configuration')
    await expect(rows).toHaveCount(0)
    await search.fill('Duplicate name')
    await expect(rows).toHaveCount(2)
    if (language === 'en' && theme === 'light') {
      page.removeAllListeners('dialog')
      page.once('dialog', dialog => { void dialog.dismiss() })
      await rows.first().getByRole('button', { name: /^Overwrite cloud save / }).click()
      expect([...service.data].map(([key, value]) => [key, value.raw])).toEqual([...original])
      page.on('dialog', dialog => { void dialog.accept() })
    }
    const deletedKey = `users/${testOwner('alice')}/topologies/${ids[44]}.json`
    await dialog.locator(`[data-cloud-save-id="${ids[44]}"]`).getByRole('button', { name: /^Delete |^削除 / }).click()
    await expect(rows).toHaveCount(1)
    expect(service.data.has(deletedKey)).toBe(false)
    await expect(dialog.getByRole('button', { name: text('Refresh cloud topologies', 'クラウドの一覧を更新'), exact: true })).toBeFocused()
    await dialog.getByLabel(text('Cloud topology name', 'クラウドのトポロジ名'), { exact: true }).fill('Updated cloud copy')
    await rows.getByRole('button', { name: /^Overwrite cloud save |^クラウドの保存を上書き / }).focus()
    await page.keyboard.press('Enter')
    const overwrittenKey = `users/${testOwner('alice')}/topologies/${ids[45]}.json`
    await expect.poll(() => JSON.parse(service.data.get(overwrittenKey)!.raw).topology.name).toBe(sampleHubSpokeFirewallUdr.name)
    expect(JSON.parse(service.data.get(overwrittenKey)!.raw).name).toBe('Duplicate name')
    await expect(search).toBeFocused()
    for (const [key, raw] of original) {
      if (key !== deletedKey && key !== overwrittenKey) expect(service.data.get(key)?.raw).toBe(raw)
    }
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(local)
    await search.fill('Saved 00')
    await rows.getByRole('button', { name: /^Load in new tab |^新しいタブに読み込む / }).click()
    await expect(dialog).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.name)).toBe('Cloud topology 0')
    for (const [key, raw] of original) {
      if (key !== deletedKey && key !== overwrittenKey) expect(service.data.get(key)?.raw).toBe(raw)
    }
  })
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: saved metadata edits preserve dirty designs and survive linked Save, reload and clearing`, async ({ page }) => {
    const service = await setup(page), text = (en: string, ja: string) => language === 'ja' ? ja : en
    const other = crypto.randomUUID(), prefix = `users/${testOwner('alice')}/topologies/`
    await service.store.put(`${prefix}${other}.json`, JSON.stringify({
      version: 1, name: 'Duplicate name', topology: example,
    }), null, 'Duplicate name')
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1280, height: 1000 })
    await page.addInitScript(({ language, initial, key }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      if (!sessionStorage.getItem('metadata-seeded')) {
        localStorage.setItem(key, initial)
        sessionStorage.setItem('metadata-seeded', 'true')
      }
    }, { language, initial: JSON.stringify(example), key: workspaceStorageKeys.vwan })
    await page.goto('/?mode=vwan')
    await page.getByTestId('cloud-account-open').click()
    const account = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
    await account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    await account.getByLabel(text('Cloud topology name', 'クラウドのトポロジ名'), { exact: true }).fill('Duplicate name')
    await account.getByText(text('New copy description (optional)', '新しいコピーの説明 (省略可)'), { exact: true }).click()
    await account.getByLabel(text('Cloud save description', 'クラウドの保存の説明'), { exact: true }).fill('Original description\n説明')
    await account.getByRole('button', { name: text('Save as new cloud copy', '新しいクラウドのコピーとして保存'), exact: true }).click()
    await expect.poll(() => [...service.data.keys()].filter(key => key.includes('/topologies/')).length).toBe(2)
    const [key, original] = [...service.data].find(([key]) => key.startsWith(prefix) && key !== `${prefix}${other}.json`)!
    const id = key.slice(prefix.length).replace('.json', '')
    const untouched = service.data.get(`${prefix}${other}.json`)!.raw
    await expect(account.getByRole('button', { name: text('Save as new cloud copy', '新しいクラウドのコピーとして保存'), exact: true })).toBeEnabled()
    await account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
    await openWorkspaceActions(page)
    await page.locator('.topology-name').fill('Unsaved native topology edits')
    await page.getByTestId('cloud-account-open').click()
    const local = await page.evaluate(key => localStorage.getItem(key), workspaceStorageKeys.vwan)
    const search = account.getByRole('searchbox', { name: text('Find cloud saves', 'クラウドの保存を検索'), exact: true })
    await search.fill('Duplicate name')
    const row = account.locator(`[data-cloud-save-id="${id}"]`)
    const details = row.getByRole('button', { name: /Cloud save details|クラウドの保存の詳細/ })
    await details.focus()
    await expect(page.getByRole('tooltip')).toContainText('Original description')
    await details.click()
    await expect(page.getByRole('tooltip')).toBeVisible()
    const edit = row.getByRole('button', { name: /Edit cloud save|クラウドの保存を編集/ })
    await edit.click()
    const editor = page.getByRole('dialog', { name: text('Edit cloud save', 'クラウドの保存を編集'), exact: true })
    await expect(editor.getByLabel(text('Saved name', '保存名'), { exact: true })).toHaveValue('Duplicate name')
    await editor.getByLabel(text('Saved name', '保存名'), { exact: true }).fill('Cancelled name')
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(account).toBeVisible()
    expect(service.data.get(key)!.raw).toBe(original.raw)
    await expect(edit).toBeFocused()
    await edit.press('Enter')
    await editor.getByLabel(text('Saved name', '保存名'), { exact: true }).fill('Renamed cloud metadata')
    const description = '<img src=x onerror=alert(1)> is plain text\n説明'
    await editor.getByLabel(text('Description (optional)', '説明 (省略可)'), { exact: true }).fill(description)
    await editor.getByRole('button', { name: text('Save metadata', '名前と説明を保存'), exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(JSON.parse(service.data.get(key)!.raw)).toEqual({
      ...JSON.parse(original.raw), name: 'Renamed cloud metadata', description,
    })
    expect(service.data.get(`${prefix}${other}.json`)!.raw).toBe(untouched)
    expect(await page.evaluate(key => localStorage.getItem(key), workspaceStorageKeys.vwan)).toBe(local)
    await expect(page.locator('.document-artifact-status')).toHaveText(text('Locally saved', 'ローカルに保存済み'))
    await search.fill('Renamed cloud metadata')
    await details.focus()
    await expect(page.getByRole('tooltip')).toContainText(description)
    expect(await page.locator('.cloud-library-hint img').count()).toBe(0)
    await account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
    const beforeSave = service.data.get(key)!.etag
    await page.keyboard.press('Control+s')
    await expect.poll(() => service.data.get(key)!.etag).not.toBe(beforeSave)
    expect(JSON.parse(service.data.get(key)!.raw)).toMatchObject({
      name: 'Renamed cloud metadata', description, topology: { name: 'Unsaved native topology edits' },
    })
    await expect(page.locator('.document-artifact-status')).toHaveText(text('Cloud saved', 'クラウドに保存済み'))
    await page.reload()
    await page.getByTestId('cloud-account-open').click()
    await row.getByRole('button', { name: /Edit cloud save|クラウドの保存を編集/ }).click()
    await expect(editor.getByLabel(text('Description (optional)', '説明 (省略可)'), { exact: true })).toHaveValue(description)
    await editor.getByLabel(text('Description (optional)', '説明 (省略可)'), { exact: true }).fill('')
    await editor.getByRole('button', { name: text('Save metadata', '名前と説明を保存'), exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(JSON.parse(service.data.get(key)!.raw)).not.toHaveProperty('description')
    await row.getByRole('button', { name: /Cloud save details|クラウドの保存の詳細/ }).focus()
    await expect(page.getByRole('tooltip')).toContainText(text('No description', '説明なし'))
    expect(service.data.get(`${prefix}${other}.json`)!.raw).toBe(untouched)
  })
}

test('metadata failures keep the selected cloud record and local design unchanged', async ({ page }) => {
  const service = await setup(page), id = crypto.randomUUID()
  const key = `users/${testOwner('alice')}/topologies/${id}.json`
  await service.store.put(key, JSON.stringify({ version: 1, name: 'Saved original', topology: example }), null, 'Saved original')
  await page.goto('/?mode=vwan')
  await signIn(page)
  const original = service.data.get(key)!.raw
  await page.getByRole('button', { name: /^Edit cloud save Saved original / }).click()
  const editor = page.getByRole('dialog', { name: 'Edit cloud save', exact: true })
  await editor.getByLabel('Saved name', { exact: true }).fill('Never committed')
  let status = 503
  await page.route('**/api/cloud/topologies/*', async route => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    if (status === 0) return route.abort('internetdisconnected')
    await route.fulfill({ status, contentType: 'application/json', body: '{"error":"Synthetic failure"}' })
  })
  for (status of [503, 401, 412, 0]) {
    await editor.getByRole('button', { name: 'Save metadata', exact: true }).click()
    await expect(editor.getByRole('alert')).toContainText(status === 412 ? 'changed' : 'could not be saved')
    expect(service.data.get(key)!.raw).toBe(original)
    await expect(editor.getByRole('button', { name: 'Save metadata', exact: true })).toBeEnabled()
  }
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Cloud account', exact: true })).toBeVisible()
})

for (const language of ['en', 'ja'] as const) {
  test(`${language}: Close dismisses the cloud dialog without signing out or changing the design`, async ({ page }) => {
    await setup(page)
    await page.addInitScript(({ key, language }) => localStorage.setItem(key, language), { key: languageStorageKey, language })
    await page.goto('/?mode=full')
    const accountName = language === 'ja' ? 'クラウド アカウント' : 'Cloud account'
    const account = page.getByRole('button', { name: accountName, exact: true })
    await account.click()
    const dialog = page.getByRole('dialog', { name: accountName, exact: true })
    await dialog.getByRole('button', { name: language === 'ja' ? 'Microsoft でサインイン' : 'Sign in with Microsoft', exact: true }).click()
    const signOut = dialog.getByRole('button', { name: language === 'ja' ? 'このアプリからサインアウト' : 'Sign out of this app', exact: true })
    await expect(signOut).toBeVisible()
    const design = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await dialog.getByRole('button', { name: language === 'ja' ? '閉じる' : 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('learning-status')).toContainText('Test Alice')
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(design)
    await account.click()
    await expect(signOut).toBeVisible()
  })
}

test.describe('new UI account and belt summary', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  test('compact belt keeps a failed cloud synchronization visible and explains it on activation', async ({ page }) => {
    await setup(page)
    await page.route('**/api/cloud/progress', route => route.fulfill({ status: 503, body: '{}' }))
    await page.goto('/?mode=full')
    await page.getByTestId('cloud-account-open').click()
    await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText('Not synced')
    await page.keyboard.press('Escape')
    const belt = page.getByTestId('learning-status')
    await expect(belt.locator('.learning-status-warning')).toHaveText('!')
    await expect(belt).toHaveAccessibleName(/White belt.*Cloud: Not synced/)
    await expect(belt).toHaveAttribute('title', /Cloud: Not synced/)
    await belt.click()
    await expect(page.getByTestId('learning-cloud-status')).toContainText('Not synced')
  })

  test('does not present a retired black belt as current progress on account changes', async ({ page }) => {
    await setup(page)
    const raw = JSON.stringify({ version: 1, policyVersion: 1, enrollment: 'azure-routing-scenarios',
      completions: orderedTasks(exampleCourse).map(({ task, lesson }) => ({
        courseId: exampleCourse.course.id, contentVersion: exampleCourse.course.contentVersion,
        lessonId: lesson.id, taskId: task.id, assessmentVersion: task.assessmentVersion,
        checkId: task.checkId, awardId: task.awardId, points: task.points, title: task.title,
        sessionId: 'original-local', revision: 1, scope: 1, engineVersion: 'test', completedAt: '2026-11-17T12:00:00Z',
      })) })
    await page.addInitScript(({ key, raw }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, raw)
    }, { key: guidedProgressKey, raw })
    await page.goto('/?mode=full')
    const status = page.getByTestId('account-belt-status')
    await expect(status).toContainText('Not signed in')
    await expect(status.getByTestId('learning-status')).toHaveAccessibleName(/White belt.*0 points/)
    await expect(status).not.toContainText('x2')
    await signIn(page)
    await expect(status).toContainText('Test Alice')
    await expect(status.getByTestId('learning-status')).toHaveAccessibleName(/White belt/)
    await page.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
    await expect(status).toContainText('Not signed in')
    await expect(status.getByTestId('learning-status')).toHaveAccessibleName(/White belt.*0 points/)
    await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByTestId('learning-status').click()
    await learningAdvancedOptions(page)
    await page.getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
    await page.getByRole('button', { name: 'Delete guided history & points', exact: true }).click()
    await expect(status.getByTestId('learning-status')).toHaveAccessibleName(/White belt/)
  })
})

for (const mode of ['vwan', 'hub-spoke', 'full']) for (const language of ['en', 'ja']) {
  test(`${mode} ${language}: identity opens account actions and the adjacent belt opens learning`, async ({ page }, info) => {
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    const identity = 'A long signed-in identity with multiple names '.repeat(3).trim()
    const service = await setup(page, identity)
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1366, height: 1000 })
    await page.addInitScript(({ language, topology, classic }) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:v1', JSON.stringify({ sampleId: '', topology: classic }))
    }, { language, topology: sampleHubSpokeFirewallUdr, classic: example })
    if (mode === 'full' && language === 'en') {
      await page.route('**/api/cloud/topologies', route => route.fulfill({ status: 404, body: '' }))
    }
    await page.goto(`/?mode=${mode}`)
    const localKey = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    const local = await page.evaluate(key => localStorage.getItem(key), localKey)
    const account = page.getByTestId('cloud-account-open'), belt = page.getByTestId('learning-status')
    const status = page.getByTestId('account-belt-status')
    await expect(account).toHaveText(text('Not signed in', '未サインイン'))
    await account.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
    await expect(page.getByTestId('learning-status-details')).toHaveCount(0)
    await dialog.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    await expect(account).toHaveText(identity)
    await expect(account).toHaveAttribute('title', `${text('Cloud account', 'クラウド アカウント')}: ${identity}`)
    await expect(belt.locator('svg')).toBeVisible()
    await expect(belt).toHaveAttribute('title', new RegExp(text('White belt', '白帯')))
    await expect(belt).not.toContainText(text('White belt', '白帯'))
    if (language === 'en') {
      const positions = await Promise.all([account, belt, page.locator('.presentation-group > summary').filter({ hasText: /^File$/ })].map(locator => locator.boundingBox()))
      expect(new Set(positions.map(box => Math.round(box!.y))).size).toBe(1)
    }
    if (mode === 'full' && language === 'en') await expect(dialog.getByRole('alert')).toContainText('Check the backend deployment')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(account).toBeFocused()
    await page.locator('.canvas-view-toggle').click()
    await expect(page.locator('.canvas-view-toggle')).toHaveAttribute('aria-pressed', 'true')
    await expect(account).not.toBeVisible()
    await expect(belt).not.toBeVisible()
    await expect(status).not.toBeVisible()
    await page.locator('.canvas-view-toggle').click()
    await expect(page.locator('.canvas-view-toggle')).toHaveAttribute('aria-pressed', 'false')
    await expect(account).toHaveText(identity)
    await expect(belt).toHaveAccessibleName(new RegExp(text('Learning status', '学習の状況')))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await account.evaluate(el => getComputedStyle(el).textAlign)).toBe('left')
    expect((await account.boundingBox())!.height).toBeLessThanOrEqual(70)
    expect((await new AxeBuilder({ page }).include('.workspace-account-status').analyze()).violations).toEqual([])
    await status.screenshot({ path: info.outputPath(`account-belt-${mode}-${language}.png`) })
    await belt.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('learning-status-details')).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('learning-status-details')).toHaveCount(0)
    await expect(belt).toBeFocused()
    await account.click()
    await dialog.getByRole('button', { name: text('Sign out of this app', 'このアプリからサインアウト'), exact: true }).click()
    await expect(account).toHaveText(text('Not signed in', '未サインイン'))
    await page.keyboard.press('Escape')
    await expect(account).toBeFocused()
    await expect(page.locator('.canvas-view-toggle')).toHaveAttribute('aria-pressed', 'false')
    expect(await page.evaluate(key => localStorage.getItem(key), localKey)).toBe(local)
    expect(service.data.size).toBe(0)
  })
}

test('anonymous history requires import consent; reload, switching and sign-out preserve account isolation', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const service = await setup(page)
  const requests: string[] = []
  page.on('request', request => { if (/\/api\/cloud\/|\/cloud\/microsoft\.ts/.test(request.url())) requests.push(request.url()) })
  const { task, lesson } = orderedTasks(curriculumV2Bundle)[0]
  const original = JSON.stringify({ version: 1, policyVersion: 1, enrollment: curriculumV2Bundle.course.id, completions: [{
    courseId: curriculumV2Bundle.course.id, contentVersion: curriculumV2Bundle.course.contentVersion, lessonId: lesson.id, taskId: task.id,
    assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
    title: task.title, sessionId: 'original-local', revision: 1, scope: 1, engineVersion: 'test',
    completedAt: '2026-11-17T12:00:00Z',
  }] })
  await page.addInitScript(({ key, raw }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, raw) }, { key: guidedProgressKey, raw: original })
  await page.goto('/?mode=full')
  await expect(page.getByTestId('learning-status')).toContainText(`${task.points} points`)
  expect(service.data.size).toBe(0)
  expect(requests).toEqual([])
  await signIn(page)
  await expect(page.getByTestId('learning-status')).toContainText('Test Alice')
  await expect(page.getByTestId('learning-status')).toContainText('0 points')
  expect(service.data.has(`users/${testOwner('alice')}/progress.json`)).toBe(false)
  const other = await page.context().newPage()
  await other.goto('/')
  await other.evaluate(key => localStorage.removeItem(key), guidedProgressKey)
  await expect(page.getByRole('button', { name: 'Import anonymous progress', exact: true })).toHaveCount(0)
  await other.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: guidedProgressKey, raw: original })
  await expect(page.getByRole('button', { name: 'Import anonymous progress', exact: true })).toBeVisible()
  await other.close()
  await page.getByRole('button', { name: 'Import anonymous progress', exact: true }).click()
  await expect.poll(() => service.data.has(`users/${testOwner('alice')}/progress.json`)).toBe(true)
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  expect(JSON.parse(service.data.get(`users/${testOwner('alice')}/progress.json`)!.raw).completions).toHaveLength(1)
  expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(original)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('Test Alice')
  await expect(page.getByTestId('learning-status')).toContainText(`${task.points} points`)
  await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
  await page.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Test Bob')
  await expect(page.getByTestId('learning-status')).toContainText('0 points')
  expect(service.data.has(`users/${testOwner('bob')}/progress.json`)).toBe(false)
  await page.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Not signed in')
  await expect(page.getByTestId('learning-status')).toContainText(`${task.points} points`)
  expect(errors).toEqual([])
})

for (const language of ['en', 'ja'] as const) {
  test(`${language}: conflict recovery compares device and cloud belts before replacing either history`, async ({ page }) => {
    const service = await setup(page)
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    const cloud = { version: 1, policyVersion: 1, enrollment: curriculumV2Bundle.course.id,
      completions: completionFixture(curriculumV2Bundle, 28) }
    const local = { ...cloud, completions: [{ ...cloud.completions[0], sessionId: 'this-device' }] }
    const cloudKey = `users/${testOwner('alice')}/progress.json`
    service.data.set(cloudKey, { raw: JSON.stringify(cloud), etag: '"cloud"' })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(({ language, key, local }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem(key, JSON.stringify(local))
    }, { language, key: `${guidedProgressKey}:account:alice`, local })
    const uploads: string[] = []
    page.on('request', request => {
      if (request.url().endsWith('/api/cloud/progress') && request.method() === 'PUT') uploads.push(request.postData()!)
    })
    await page.goto('/?mode=full')
    await page.getByTestId('cloud-account-open').click()
    const account = page.getByRole('dialog', { name: text('Cloud account', 'クラウド アカウント'), exact: true })
    await account.getByRole('button', { name: text('Sign in with Microsoft', 'Microsoft でサインイン'), exact: true }).click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText(text('Conflict', '競合'))
    await account.getByRole('button', { name: text('Close', '閉じる'), exact: true }).click()
    const warning = page.getByTestId('learning-sync-warning')
    await expect(warning).toBeVisible()
    await warning.getByRole('button', { name: text('Review learning sync', '学習の同期を確認'), exact: true }).click()
    const recovery = page.getByTestId('progress-recovery')
    await expect(recovery.getByTestId('progress-local-summary')).toContainText(text('White belt', '白帯'))
    await expect(recovery.getByTestId('progress-local-summary')).toContainText(text('1 recorded task', '1 記録済みタスク'))
    await expect(recovery.getByTestId('progress-cloud-summary')).toContainText(text('Orange belt', '橙帯'))
    await expect(recovery.getByTestId('progress-cloud-summary')).toContainText(text('28 recorded tasks', '28 記録済みタスク'))
    await expect(recovery.getByTestId('progress-conflict-reason')).toContainText(text('At sign-in', 'サインイン時'))
    expect(await recovery.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const accessibility = await new AxeBuilder({ page }).include('[data-testid="progress-recovery"]').analyze()
    expect(accessibility.violations.filter(issue => ['serious', 'critical'].includes(issue.impact ?? ''))).toEqual([])
    const download = page.waitForEvent('download')
    await recovery.getByRole('button', { name: text('Download device learning backup', '端末の学習バックアップを保存'), exact: true }).click()
    expect(JSON.parse(readFileSync((await (await download).path())!, 'utf8'))).toEqual(local)
    page.removeAllListeners('dialog')
    page.once('dialog', dialog => { void dialog.dismiss() })
    const useCloud = recovery.getByRole('button', { name: text('Use cloud history', 'クラウドの履歴を使用'), exact: true })
    await useCloud.click()
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), `${guidedProgressKey}:account:alice`)).toEqual(local)
    await expect(warning).toBeVisible()
    page.once('dialog', dialog => { void dialog.accept() })
    await useCloud.click()
    await expect(warning).toHaveCount(0)
    await expect(page.getByTestId('learning-cloud-status')).toContainText(text('Synced', '同期済み'))
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), `${guidedProgressKey}:account:alice`)).toEqual(cloud)
    expect(JSON.parse(service.data.get(cloudKey)!.raw)).toEqual(cloud)
    expect(uploads).toEqual([])
  })
}

test('reopening a stale account cache automatically restores a newer cloud belt without uploading', async ({ page }) => {
  const service = await setup(page)
  const completions = orderedTasks(curriculumV2Bundle).slice(0, curriculumV2Bundle.lessons[0].taskOrder.length).map(({ task, lesson }) => ({
    courseId: curriculumV2Bundle.course.id, contentVersion: curriculumV2Bundle.course.contentVersion, lessonId: lesson.id, taskId: task.id,
    assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
    title: task.title, sessionId: 'other-computer', revision: 1, scope: 1, engineVersion: 'test',
    completedAt: '2026-12-03T12:00:00Z',
  }))
  const key = `users/${testOwner('alice')}/progress.json`
  const original = { version: 1, policyVersion: 1, enrollment: 'azure-networking-preview', completions: completions.slice(0, 1) }
  service.data.set(key, { raw: JSON.stringify(original), etag: '"original"' })
  await page.goto('/?mode=full')
  await signIn(page)
  await expect(page.getByTestId('learning-status')).toContainText('White belt')
  const advanced = { ...original, enrollment: 'azure-routing-scenarios', completions }
  service.data.set(key, { raw: JSON.stringify(advanced), etag: '"advanced"' })
  const uploads: string[] = []
  page.on('request', request => {
    if (request.url().endsWith('/api/cloud/progress') && request.method() === 'PUT') uploads.push(request.postData()!)
  })
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('White/Yellow belt')
  await page.getByTestId('cloud-account-open').click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  await expect(page.getByRole('button', { name: 'Use cloud history', exact: true })).toHaveCount(0)
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(`${key}:account:alice`)!), guidedProgressKey)).toEqual(advanced)
  expect(service.data.get(key)).toEqual({ raw: JSON.stringify(advanced), etag: '"advanced"' })
  expect(uploads).toEqual([])
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('White/Yellow belt')
  await expect(page.getByTestId('learning-belt-dialog')).toHaveCount(0)
})

test('cloud-restored belts and account switches never replay milestone celebrations', async ({ page }) => {
  const service = await setup(page)
  const raw = JSON.stringify({ version: 1, policyVersion: 1, enrollment: curriculumV2Bundle.course.id,
    completions: orderedTasks(curriculumV2Bundle).slice(0, curriculumV2Bundle.lessons[0].taskOrder.length).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: curriculumV2Bundle.course.contentVersion, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'historical-cloud', revision: 1, scope: 1, engineVersion: 'test',
      completedAt: '2026-11-17T12:00:00Z',
    })) })
  for (const user of ['alice', 'bob']) service.data.set(`users/${testOwner(user)}/progress.json`, { raw, etag: `"historical-${user}"` })
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
  const popup = page.getByTestId('learning-belt-dialog')
  const account = page.getByRole('dialog', { name: 'Cloud account', exact: true })
  const savedDesigns = () => page.evaluate((key) => [
    localStorage.getItem('aznet-visual-topology:v1'), localStorage.getItem('vwan-visual-topology:v1'),
    localStorage.getItem(key),
  ], practiceWorkspaceKey)
  const originals = await savedDesigns()
  await signIn(page)
  await expect(page.getByTestId('learning-status')).toContainText('White/Yellow belt')
  await account.getByRole('button', { name: 'Close', exact: true }).click()
  for (const user of ['alice', 'bob']) {
    if (user === 'bob') {
      await page.getByTestId('cloud-account-open').click()
      await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
      await account.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
      await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
      await account.getByRole('button', { name: 'Close', exact: true }).click()
    }
    await expect(page.getByTestId('learning-status')).toContainText(user === 'alice' ? 'Test Alice' : 'Test Bob')
    await expect(page.getByTestId('learning-status')).toContainText('White/Yellow belt')
    await expect(popup).toHaveCount(0)
    await openLearning(page)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', curriculumV2Bundle.lessons[1].taskOrder[0])
    await learningSidebar(page).getByRole('button', { name: 'Pause learning', exact: true }).click()
    expect(await savedDesigns()).toEqual(originals)
    expect(service.data.get(`users/${testOwner(user)}/progress.json`)!.raw).toBe(raw)
  }
  await openLearning(page)
  await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', curriculumV2Bundle.lessons[1].taskOrder[0])
  await expect(popup).toHaveCount(0)
  await completeLearningTasks(page, 1)
  await expect.poll(() => JSON.parse(service.data.get(`users/${testOwner('bob')}/progress.json`)!.raw).completions.length)
    .toBe(JSON.parse(raw).completions.length + 1)
  expect(service.data.get(`users/${testOwner('alice')}/progress.json`)!.raw).toBe(raw)
  expect(await page.evaluate(() => [
    localStorage.getItem('aznet-visual-topology:v1'), localStorage.getItem('vwan-visual-topology:v1'),
  ])).toEqual(originals.slice(0, 2))
  await expect(popup).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('Test Bob')
  await expect(page.getByTestId('learning-status')).toContainText('White/Yellow belt')
  await openLearning(page)
  const nextTask = orderedTasks(curriculumV2Bundle)[JSON.parse(raw).completions.length + 1].task.id
  await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', nextTask)
  await expect(popup).toHaveCount(0)
})

test('an open learning sidebar rebinds on account switching and sign-out without creating progress', async ({ page }) => {
  const service = await setup(page)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
  await signIn(page)
  const account = page.getByRole('dialog', { name: 'Cloud account', exact: true })
  const closeAccount = () => account.getByRole('button', { name: 'Close', exact: true }).click()
  await closeAccount()
  const stored = () => page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), [
    'aznet-visual-topology:v1', 'vwan-visual-topology:v1', practiceWorkspaceKey, guidedProgressKey,
  ])
  const original = await stored()
  await openLearning(page)
  const task = learningSidebar(page).getByTestId('learning-task')
  const firstTask = curriculumV2Bundle.lessons[0].taskOrder[0]
  await expect(task).toHaveAttribute('data-task-id', firstTask)
  await page.getByTestId('cloud-account-open').click()
  await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
  await account.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Test Bob')
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  await closeAccount()
  await expect(task).toHaveAttribute('data-task-id', firstTask)
  await page.getByTestId('cloud-account-open').click()
  await account.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Not signed in')
  await closeAccount()
  await expect(task).toHaveAttribute('data-task-id', firstTask)
  await expect(page.getByTestId('learning-belt-dialog')).toHaveCount(0)
  await expect(page.getByTestId('learning-status')).toContainText('0 points')
  expect(await stored()).toEqual(original)
  expect([...service.data.keys()].filter((key) => key.endsWith('/progress.json'))).toEqual([])
})

test('switching accounts preserves session-only history when both local and cloud writes fail', async ({ page }) => {
  const points = curriculumV2Bundle.lessons[0].tasks.slice(0, 2).reduce((sum, task) => sum + task.points, 0)
  await setup(page)
  await page.goto('/?mode=full')
  await signIn(page)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  let offline = true
  await page.route('**/api/cloud/progress', async route => {
    if (route.request().method() === 'PUT' && offline) await route.abort()
    else await route.fallback()
  })
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('network-simulator:learning-progress:v1:account:')) throw new DOMException('Full', 'QuotaExceededError')
      original.call(this, key, value)
    }
  })
  await openLearning(page)
  await completeLearningTasks(page, 2)
  await expect(page.getByTestId('learning-status')).toContainText(`${points} points`)
  await page.getByTestId('practice-workspace-bar').getByRole('button', { name: 'Return to my design', exact: true }).click()
  await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Not synced')
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByTestId('learning-status').click()
  const details = page.getByTestId('learning-status-details')
  await expect(details.getByRole('status').first()).toContainText('Session only')
  await expect(page.getByTestId('learning-cloud-status')).toContainText('Not synced')
  await learningAdvancedOptions(page)
  offline = false
  await details.getByRole('button', { name: 'Refresh cloud progress', exact: true }).click()
  await expect(page.getByTestId('learning-cloud-status')).toContainText('Synced')
  await expect(details.getByRole('status').first()).toContainText('Session only')
  await expect(details.getByRole('button', { name: 'Retry saving progress', exact: true })).toBeVisible()
  await details.getByRole('button', { name: 'Close learning status', exact: true }).click()
  await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
  await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'bob'))
  await page.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Test Bob')
  await expect(page.getByTestId('learning-status')).toContainText('0 points')
  await expect(page.getByRole('button', { name: 'Refresh cloud topologies', exact: true })).toBeEnabled()
  await page.evaluate(() => sessionStorage.setItem('mock-cloud-user', 'alice'))
  await page.getByRole('button', { name: 'Sign in again / switch account', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('Test Alice')
  await expect(page.getByTestId('learning-status')).toContainText(`${points} points`)
})

test('real curriculum completions, offline resets and fresh current progress synchronize automatically', async ({ page }) => {
  const service = await setup(page)
  await page.goto('/?mode=full')
  await signIn(page)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await openLearning(page)
  await expect(learningSidebar(page)).not.toContainText('No account, upload')
  await expect(learningSidebar(page)).not.toContainText('not encrypted or synchronized')
  await completeLearningTasks(page, 2)
  const key = `users/${testOwner('alice')}/progress.json`
  await expect.poll(() => JSON.parse(service.data.get(key)?.raw ?? '{}').completions?.length).toBe(2)
  expect(JSON.parse(service.data.get(key)!.raw).completions.every((entry: { courseId: string }) => entry.courseId === curriculumV2Bundle.course.id)).toBe(true)
  await page.getByTestId('practice-workspace-bar').getByRole('button', { name: 'Return to my design', exact: true }).click()
  const offline = async (route: import('@playwright/test').Route) => {
    if (route.request().method() === 'PUT') await route.abort()
    else await route.fallback()
  }
  await page.route('**/api/cloud/progress', offline)
  await page.getByTestId('learning-status').click()
  await learningAdvancedOptions(page)
  await page.getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
  await page.getByRole('button', { name: 'Delete guided history & points', exact: true }).click()
  await expect(page.getByTestId('learning-status')).toContainText('0 points')
  await page.getByRole('button', { name: 'Close learning status', exact: true }).click()
  await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Not synced')
  expect(JSON.parse(service.data.get(key)!.raw).completions).toHaveLength(2)
  await page.unroute('**/api/cloud/progress', offline)
  await page.getByRole('button', { name: 'Refresh cloud progress', exact: true }).click()
  await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
  expect(JSON.parse(service.data.get(key)!.raw).completions).toHaveLength(0)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByTestId('learning-status').click()
  await learningAdvancedOptions(page)
  await page.getByRole('button', { name: 'Close learning status', exact: true }).click()
  await openLearning(page)
  await completeLearningTasks(page, 1)
  await expect.poll(() => JSON.parse(service.data.get(key)!.raw).completions.length).toBe(1)
  expect(JSON.parse(service.data.get(key)!.raw).completions[0].courseId).toBe(curriculumV2Bundle.course.id)
  expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBeNull()
})

test('a missing API is not an empty library and a confirmed save survives a failed list refresh', async ({ page }) => {
  const service = await setup(page)
  const unavailable = async (route: import('@playwright/test').Route) => route.fulfill({ status: 404, body: '' })
  await page.route('**/api/cloud/topologies', unavailable)
  await page.goto('/?mode=full')
  await signIn(page)
  await expect(page.getByRole('alert')).toContainText('Check the backend deployment')
  await expect(page.getByText('No saved cloud topologies.', { exact: true })).toHaveCount(0)
  const local = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await page.getByLabel('Cloud topology name', { exact: true }).fill('Confirmed save')
  await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Topology saved to your cloud library.' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Confirmed save', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('Check the backend deployment')
  expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
  await page.unroute('**/api/cloud/topologies', unavailable)
  await page.getByRole('button', { name: 'Refresh cloud topologies', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Confirmed save', exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(local)
  await page.getByRole('button', { name: /^Load in new tab Confirmed save / }).click()
  await expect(page.getByRole('dialog', { name: 'Cloud account', exact: true })).toHaveCount(0)
})

test('retrying a lost save acknowledgement confirms the original record without creating duplicates', async ({ page }) => {
  const service = await setup(page)
  await page.goto('/?mode=full')
  await signIn(page)
  await page.getByLabel('Cloud topology name', { exact: true }).fill('Lost acknowledgement')
  const interrupted = async (route: import('@playwright/test').Route) => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    await service.request(request.url(), { method: 'PUT', headers: request.headers(), body: request.postData()! })
    await route.abort()
  }
  await page.route('**/api/cloud/topologies/*', interrupted)
  await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'cloud operation did not complete' })).toBeVisible()
  await expect(page.getByText('Topology saved to your cloud library.', { exact: true })).toHaveCount(0)
  await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /Cloud operation not confirmed/)
  const originalId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
  await page.getByRole('dialog', { name: 'Cloud account', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
  await page.locator(`#workspace-tab-${originalId}`).click()
  await page.getByTestId('cloud-account-open').click()
  await page.getByLabel('Cloud topology name', { exact: true }).fill('Lost acknowledgement')
  await page.unroute('**/api/cloud/topologies/*', interrupted)
  await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Lost acknowledgement', exact: true })).toBeVisible()
  await expect(page.getByText('Topology saved to your cloud library.', { exact: true })).toBeVisible()
  expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
})

test('a cloud upload stays busy and confirms only its original live tab after switching', async ({ page }) => {
  const service = await setup(page)
  await page.goto('/?mode=full')
  await signIn(page)
  const originalId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
  let release!: () => void
  const acknowledgement = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/cloud/topologies/*', async route => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    const result = await service.request(request.url(), { method: 'PUT', headers: request.headers(), body: request.postData()! })
    await acknowledgement
    await route.fulfill({ status: result.status ?? 200,
      headers: { ...result.headers as Record<string, string>, 'content-type': 'application/json' },
      body: result.jsonBody === undefined ? '' : JSON.stringify(result.jsonBody) })
  })
  const account = page.getByRole('dialog', { name: 'Cloud account', exact: true })
  try {
    await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
    await expect.poll(() => [...service.data.keys()].filter(key => key.includes('/topologies/')).length).toBe(1)
    await account.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).not.toBe(originalId)
    const otherId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
    await page.locator(`#workspace-tab-${originalId}`).click()
    await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /Uploading a snapshot…/)
    await page.locator(`#workspace-tab-close-${originalId}`).click()
    await expect(page.getByText('Wait for the save to finish before closing its tab.', { exact: true })).toBeVisible()
    await page.getByTestId('cloud-account-open').click()
    await expect(account.getByRole('button', { name: 'Save as new cloud copy', exact: true })).toBeDisabled()
    await account.getByRole('button', { name: 'Close', exact: true }).click()
    await page.locator(`#workspace-tab-${otherId}`).click()
    release()
    await expect.poll(() => documentCloudMetadata(page, originalId)).not.toBeNull()
    expect(await documentCloudMetadata(page, otherId)).toBeNull()
    await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /No cloud save linked in this tab/)
    await page.locator(`#workspace-tab-${originalId}`).click()
    await expect(page.getByTestId('document-cloud-state')).toHaveText('Cloud saved')
    await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /Matches last confirmed cloud save/)
    expect([...service.data.keys()].filter(key => key.includes('/topologies/'))).toHaveLength(1)
  } finally { release() }
})

for (const theme of ['light', 'dark']) {
  test(`${theme}: explicit cloud topology saves, stale-version protection, loading and deletion`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const service = await setup(page)
    await page.goto('/?mode=full')
    await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption(theme)
    await signIn(page)
    await page.getByLabel('Cloud topology name', { exact: true }).fill('Saved cloud design')
    await page.getByRole('button', { name: 'Save as new cloud copy', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Saved cloud design', exact: true })).toBeVisible()
    const [key, record] = [...service.data].find(([key]) => key.includes('/topologies/'))!
    const changed = JSON.parse(record.raw)
    changed.name = 'Remote changed'
    changed.topology.name = 'Remote topology'
    await service.store.put(key, JSON.stringify(changed), record.etag, changed.name)
    const local = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await page.getByRole('button', { name: /^Overwrite cloud save Saved cloud design / }).click()
    await expect(page.getByRole('status').filter({ hasText: 'cloud operation did not complete' })).toBeVisible()
    await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /Cloud save changed: review first/)
    await expect(page.getByTestId('document-cloud-state')).toHaveText('Locally saved')
    expect(JSON.parse(service.data.get(key)!.raw).topology.name).toBe('Remote topology')
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(local)
    await page.getByRole('button', { name: 'Refresh cloud topologies', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Remote changed', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Update linked cloud save', exact: true })).toBeDisabled()
    expect(JSON.parse((await documentCloudMetadata(page))!).etag).toBe(record.etag)
    await expect(page.getByRole('status').filter({ hasText: 'cloud operation did not complete' })).toHaveCount(0)
    await page.getByRole('dialog', { name: 'Cloud account', exact: true }).screenshot({ path: testInfo.outputPath(`cloud-${theme}.png`) })
    await page.getByRole('button', { name: /^Load in new tab Remote changed / }).click()
    await expect(page.getByRole('dialog', { name: 'Cloud account', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.name)).toBe('Remote topology')
    await page.getByRole('button', { name: 'Cloud account', exact: true }).click()
    await page.getByRole('button', { name: /^Delete Remote changed / }).click()
    await expect(page.getByText('No saved cloud topologies.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('document-cloud-state')).toHaveAttribute('title', /Linked cloud save unavailable/)
    await expect(page.getByTestId('document-cloud-state')).toHaveText('Locally saved')
    expect(service.data.has(key)).toBe(false)
    expect(errors).toEqual([])
  })
}
