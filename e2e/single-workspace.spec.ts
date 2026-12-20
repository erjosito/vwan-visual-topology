import { expect, test } from '@playwright/test'
import { openFileMenu, openWorkspaceMenu, revealInDisclosures, runWorkspaceHistory } from './document-action-helpers'
import AxeBuilder from '@axe-core/playwright'
import { sampleHybridVwanAndHubSpoke as example } from '../src/azure-net/samples'
import { observationFixture } from '../tests/azure-observation-fixture'
import { importAzWanCapture } from '../src/azure-net/wan-files'
import { exercises } from '../src/learning/exercises'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { waitForEmptyWorkspace } from './workspace-storage-helpers'

for (const preview of [true]) {
  test(`${preview ? 'compact' : 'legacy'} empty tabs close silently after creation and deleting the last resource, but populated Cancel preserves the tab`, async ({ page }) => {
    await page.addInitScript(({ topology, preview }) => {
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, { topology: createEmptyAzNetTopology(), preview })
    await page.goto('/?mode=full')
    await expect(page.getByRole('tab', { name: 'Empty Topology', exact: true })).toBeVisible()
    const manifest = () => page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!))
    const original = await manifest()
    await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
    await expect(page.getByRole('tab')).toHaveCount(2)
    const untouched = await manifest()
    await page.locator('.workspace-tab-close').last().click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    expect(await manifest()).toEqual(original)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(id => localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`), untouched.activeId)).not.toBeNull()

    await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
    await expect(page.getByRole('tab')).toHaveCount(2)
    if (preview && !await page.getByTestId('aznet-add-vnet-btn').isVisible()) {
      await page.getByRole('button', { name: 'Tools', exact: true }).click()
    }
    await page.getByTestId('aznet-add-vnet-btn').click()
    const populated = await manifest()
    await page.locator('.workspace-tab-close').last().click()
    const closing = page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })
    await closing.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await manifest()).toEqual(populated)
    const node = page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / })
    await node.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Delete')
    await page.getByRole('dialog', { name: 'Delete VNet', exact: true })
      .getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await expect(node).toHaveCount(0)
    await page.locator('.workspace-tab-close').last().click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await manifest()).toEqual(original)
    await page.locator('.workspace-tab-close').click()
    await expect.poll(async () => (await manifest()).activeId).not.toBe(original.activeId)
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

test('inactive restored empty tabs close without confirmation while off-canvas resources remain protected', async ({ page }) => {
  const empty = createEmptyAzNetTopology()
  const topology = { ...empty, name: 'Only a route table', udrTables: [{ id: 'hidden', name: 'Off-canvas UDR', routes: [], disableBgpRoutePropagation: false }] }
  const first = { id: '11111111-1111-4111-8111-111111111111', provider: 'azure-net', name: 'Restored empty' }
  const second = { id: '22222222-2222-4222-8222-222222222222', provider: 'azure-net', name: topology.name }
  await page.addInitScript(({ empty, topology, first, second }) => {
    localStorage.setItem('network-simulator:workspace-tabs:v1', JSON.stringify({ version: 1, tabs: [first, second], activeId: second.id }))
    for (const [tab, design] of [[first, empty], [second, topology]] as const) {
      localStorage.setItem(`network-simulator:workspace-tab:v1:${tab.id}:topology`, JSON.stringify({ sampleId: '', topology: design }))
    }
  }, { empty, topology, first, second })
  await page.goto('/?mode=full')
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / })).toHaveCount(0)
  await page.locator('.workspace-tab-close').first().click()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('.workspace-tab-close').click()
  await page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })
    .getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('tab', { name: topology.name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
  await expect(page.getByRole('tab')).toHaveCount(2)
  await openFileMenu(page)
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-library-open').click()
  await page.getByRole('button', { name: 'Close all topology tabs', exact: true }).click()
  const closing = page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })
  await expect(closing).toContainText(topology.name)
  await expect(closing).not.toContainText('Empty Topology')
  await closing.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('tab')).toHaveCount(2)
})

for (const language of ['en', 'ja'] as const) for (const entry of ['menu', 'library'] as const) {
  test(`${language} ${entry}: New topology opens an empty unified document without changing the saved native topology`, async ({ page }) => {
    await page.addInitScript(({ language, topology }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology, sampleId: '' }))
    }, { language, topology: example })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.goto('/')
    await expect(page.getByRole('tab', { name: example.name, exact: true })).toBeVisible()
    const original = await page.evaluate(() => {
      const session = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!)
      return { id: session.activeId, raw: localStorage.getItem(`network-simulator:workspace-tab:v1:${session.activeId}:topology`) }
    })
    const workspace = page.getByTestId('workspace-library-open')
    await openFileMenu(page)
    await workspace.click()
    const library = page.getByRole('dialog', { name: language === 'ja' ? 'ワークスペース' : 'Workspace', exact: true })
    let create = library.getByRole('button', { name: language === 'ja' ? '新しいトポロジ' : 'New topology', exact: true })
    await expect(create).toBeVisible()
    await expect(library).not.toContainText(/mixed-network workspace|混在ネットワーク ワークスペース|dedicated VWAN workspace/)
    await expect(library.getByRole('button', { name: `${language === 'ja' ? '保存済みトポロジを開く' : 'Open saved topology'}: ${example.name}`, exact: true })).toBeVisible()
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([])
    if (entry === 'menu') {
      await library.getByRole('button', { name: language === 'ja' ? '閉じる' : 'Close', exact: true }).click()
      await openFileMenu(page)
      create = page.locator('.presentation-group').filter({ has: workspace })
        .getByRole('button', { name: language === 'ja' ? '新しいトポロジ' : 'New topology', exact: true })
    }
    await create.focus()
    await page.keyboard.press('Enter')
    await expect(library).toHaveCount(0)
    await waitForEmptyWorkspace(page)
    await expect(page.getByRole('tab')).toHaveCount(2)
    const saved = await page.evaluate(id => ({
      original: localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`),
      activeId: JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId,
      topology: JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology,
    }), original.id)
    expect(saved.original).toBe(original.raw)
    expect(saved.activeId).not.toBe(original.id)
    expect(Object.values(saved.topology).filter(Array.isArray).every(values => values.length === 0)).toBe(true)
  })
}

for (const profile of [
  { vwan: true, language: 'en', width: 1440, zoom: 1 },
  { vwan: false, language: 'en', width: 390, zoom: 1 },
  { vwan: true, language: 'ja', width: 390, zoom: 1.5 },
  { vwan: false, language: 'ja', width: 1440, zoom: 1.5 },
] as const) {
  test(`${profile.vwan ? 'VWAN' : 'mixed'} ${profile.language}: every tab has an independent pointer-close target at ${profile.width}/${profile.zoom}`, async ({ page }) => {
    const topology = structuredClone(exercises[profile.vwan ? 0 : 1].starter.topology)
    topology.name = 'Duplicate long topology label that must not cover an adjacent close action'
    await page.addInitScript(({ topology, profile }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', profile.language)
      localStorage.setItem('aznet-theme', profile.language === 'ja' ? 'dark' : 'light')
      localStorage.setItem('aznet-ui-preview:v1', String(profile.language === 'en'))
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, { topology, profile })
    await page.setViewportSize({ width: profile.width, height: 1000 })
    await page.goto('/?mode=full')
    await page.evaluate(zoom => { document.documentElement.style.zoom = String(zoom) }, profile.zoom)
    const navigation = page.locator('.workspace-tabs')
    const tabs = navigation.getByRole('tab')
    const add = async (name: string) => {
      await page.locator('input[type="file"]').first()
        .setInputFiles({ name: 'close-target.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...topology, name })) })
    }
    await add(topology.name)
    await add('Third topology')
    await expect(navigation.locator('.workspace-tab-close')).toHaveCount(3)
    expect((await new AxeBuilder({ page }).include('.workspace-tabs').analyze()).violations).toEqual([])
    await expect(navigation.getByRole('tablist').getByRole('tab')).toHaveCount(3)
    const manifest = () => page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!))
    const close = async (index: number, active: boolean, cancel = false) => {
      if (active) await tabs.nth(index).click()
      const before = await manifest()
      const target = before.tabs[index]
      const button = navigation.locator('.workspace-tab-close').nth(index)
      await button.scrollIntoViewIfNeeded()
      const bounds = await button.boundingBox()
      expect(bounds!.width).toBeGreaterThanOrEqual(24)
      expect(bounds!.height).toBeGreaterThanOrEqual(24)
      await button.click()
      const dialog = page.getByRole('dialog', { name: profile.language === 'ja' ? '閉じる前に変更を保存しますか?' : 'Save changes before closing?', exact: true })
      if (cancel) {
        await dialog.getByRole('button', { name: profile.language === 'ja' ? 'キャンセル' : 'Cancel', exact: true }).click()
        expect(await manifest()).toEqual(before)
        await button.click()
      }
      await dialog.getByRole('button', { name: profile.language === 'ja' ? '破棄して閉じる' : 'Discard and close', exact: true }).click()
      const after = await manifest()
      expect(after.tabs.map((tab: { id: string }) => tab.id)).toEqual(before.tabs.filter((tab: { id: string }) => tab.id !== target.id).map((tab: { id: string }) => tab.id))
      if (!active) expect(after.activeId).toBe(before.activeId)
      await expect(page.locator(`[id="workspace-tab-${after.activeId}"]`)).toBeFocused()
      expect(await page.evaluate(id => localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`), target.id)).not.toBeNull()
    }
    await close(0, profile.vwan, true)
    await add('Fourth topology')
    await close(1, !profile.vwan)
    await add('Fifth topology')
    await tabs.first().click()
    await close(2, profile.vwan)
    await expect(tabs).toHaveCount(2)
    await tabs.first().focus()
    await page.keyboard.press('End')
    await expect(tabs.last()).toBeFocused()
    const keyboardClose = navigation.locator('.workspace-tab-close').last()
    await keyboardClose.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('dialog').getByRole('button', { name: profile.language === 'ja' ? 'キャンセル' : 'Cancel', exact: true }).click()
    await expect(keyboardClose).toBeFocused()
  })
}

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} final close creates one fresh editable document after cancellation and unsuccessful save`, async ({ page }) => {
    const topology = structuredClone(exercises[vwan ? 0 : 1].starter.topology)
    topology.name = 'Original final document'
    await page.addInitScript(({ topology, vwan }) => {
      const key = 'aznet-visual-topology:v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ sampleId: '', topology }))
      Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
        throw vwan ? new DOMException('Cancelled', 'AbortError') : new Error('Test picker failure')
      } })
    }, { topology, vwan })
    await page.goto('/?mode=full')
    await expect(page.getByRole('tab', { name: topology.name, exact: true })).toBeVisible()
    const original = await page.evaluate(() => {
      const manifest = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!)
      return { manifest, raw: localStorage.getItem(`network-simulator:workspace-tab:v1:${manifest.activeId}:topology`) }
    })
    const close = page.getByRole('button', { name: `Close topology: ${topology.name}`, exact: true })
    const closing = page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })
    await close.focus()
    await page.keyboard.press('Enter')
    await closing.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(close).toBeFocused()
    await close.click()
    await closing.getByRole('button', { name: 'Save and close', exact: true }).click()
    const chooser = page.getByRole('dialog', { name: 'Save As', exact: true })
    await chooser.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(chooser.getByRole('button', { name: 'Save', exact: true })).toBeEnabled()
    if (!vwan) await expect(chooser.getByRole('alert')).toContainText('Test picker failure')
    await chooser.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!))).toEqual(original.manifest)
    await closing.getByRole('button', { name: 'Discard and close', exact: true }).click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()
    await expect(page.getByRole('dialog', { name: 'Workspace', exact: true })).toHaveCount(0)
    const replacement = await page.evaluate(() => {
      const manifest = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!)
      const raw = JSON.parse(localStorage.getItem(`network-simulator:workspace-tab:v1:${manifest.activeId}:topology`)!)
      return { manifest, topology: raw.topology ?? raw,
        cloud: localStorage.getItem(`network-simulator:workspace-tab:v1:${manifest.activeId}:cloud`),
        artifact: localStorage.getItem(`network-simulator:workspace-tab:v1:${manifest.activeId}:artifact`) }
    })
    expect(replacement.manifest.activeId).not.toBe(original.manifest.activeId)
    expect(replacement.manifest.tabs).toHaveLength(1)
    expect(replacement.cloud).toBeNull()
    expect(replacement.artifact).toBeNull()
    expect(Object.values(replacement.topology).filter(Array.isArray).every(values => values.length === 0)).toBe(true)
    await page.keyboard.press('Control+s')
    await expect(chooser).toBeVisible()
    await chooser.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByTestId('aznet-add-vnet-btn').click()
    await page.reload()
    await expect(page.getByRole('tab')).toHaveCount(1)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).toBe(replacement.manifest.activeId)
    expect(await page.evaluate(id => localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`), original.manifest.activeId)).toBe(original.raw)
    await expect(page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / })).toHaveCount(1)
    await page.locator('.workspace-tab-close').click()
    await closing.getByRole('button', { name: 'Discard and close', exact: true }).dblclick()
    await expect(closing).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveCount(1)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).not.toBe(replacement.manifest.activeId)
  })
}

test('a failed final-tab replacement keeps the original editable and permits a deliberate retry', async ({ page }) => {
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-add-vnet-btn').click()
  const original = await page.evaluate(() => localStorage.getItem('network-simulator:workspace-tabs:v1'))
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Reflect.set(window, 'blockReplacement', true)
    Storage.prototype.setItem = function(key, value) {
      if (Reflect.get(window, 'blockReplacement') && key === 'network-simulator:workspace-tabs:v1') throw new DOMException('Full', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
  await page.locator('.workspace-tab-close').click()
  const closing = page.getByRole('dialog', { name: 'Save changes before closing?', exact: true })
  await closing.getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Tabs could not be closed')
  expect(await page.evaluate(() => localStorage.getItem('network-simulator:workspace-tabs:v1'))).toBe(original)
  await expect(page.getByRole('tab')).toHaveCount(1)
  await closing.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / })).toHaveCount(1)
  await page.evaluate(() => { Reflect.set(window, 'blockReplacement', false) })
  await page.locator('.workspace-tab-close').click()
  await closing.getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect(closing).toHaveCount(0)
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(page.getByTestId('aznet-diagram-svg').getByRole('button', { name: /^VNet / })).toHaveCount(0)
})

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} topology tabs preserve independent edits, view, history and restart`, async ({ page }, info) => {
    const first = structuredClone(exercises[vwan ? 0 : 1].starter.topology)
    first.name = 'First tab design'
    const second = structuredClone(first)
    second.name = 'Second tab design'
    await page.addInitScript(({ topology }) => {
      const key = 'aznet-visual-topology:v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ sampleId: '', topology }))
    }, { topology: first })
    await page.goto('/?mode=full')
    const tabs = page.getByRole('tablist', { name: 'Designs', exact: true })
    const node = page.getByTestId('aznet-select-vnet-a')
    const selected = page.getByTestId('aznet-select-vnet-b')
    const position = () => page.getByTestId('aznet-vnet-a').locator('.network-node-frame').getAttribute('x')
    await expect(node).toBeVisible()
    const navigation = page.getByRole('navigation', { name: 'Open topologies', exact: true })
    const canvas = page.locator('.aznet-canvas-shell')
    const header = page.locator('header.aznet-topbar')
    const navBounds = await navigation.boundingBox()
    const canvasBounds = await canvas.boundingBox()
    const headerBounds = await header.boundingBox()
    expect(navBounds!.y).toBeGreaterThanOrEqual(headerBounds!.y + headerBounds!.height)
    expect(Math.abs(navBounds!.y + navBounds!.height - canvasBounds!.y)).toBeLessThanOrEqual(1)
    await expect(navigation.getByRole('button', { name: `Close topology: ${first.name}`, exact: true })).toBeVisible()
    await expect(tabs.getByRole('tab', { name: first.name, exact: true }).locator('..')).toHaveCSS('border-top-left-radius', '10px')
    await info.attach('canvas-tabs', { body: await page.screenshot({ path: info.outputPath('canvas-tabs.png') }), contentType: 'image/png' })
    const initialPosition = await position()
    await node.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(position).not.toBe(initialPosition)
    const firstPosition = await position()
    await selected.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    const firstZoom = await page.getByLabel('Canvas zoom', { exact: true }).inputValue()
    await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
      name: 'second.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(second)),
    })
    await expect(tabs.getByRole('tab')).toHaveCount(2)
    await expect(tabs.getByRole('tab', { name: second.name, exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: /Undo/ })).toBeDisabled()
    await expect(selected).toHaveAttribute('aria-pressed', 'false')
    expect(await position()).toBe(initialPosition)
    await node.focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(position).not.toBe(initialPosition)
    const secondPosition = await position()
    await tabs.getByRole('tab', { name: first.name, exact: true }).click()
    expect(await position()).toBe(firstPosition)
    await expect(selected).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Canvas zoom', { exact: true })).toHaveValue(firstZoom)
    await runWorkspaceHistory(page, 'Undo')
    expect(await position()).toBe(initialPosition)
    await runWorkspaceHistory(page, 'Redo')
    expect(await position()).toBe(firstPosition)
    await tabs.getByRole('tab', { name: second.name, exact: true }).click()
    expect(await position()).toBe(secondPosition)
    await page.reload()
    await expect(tabs.getByRole('tab', { name: second.name, exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(node).toBeVisible()
    expect(await position()).toBe(secondPosition)
    await tabs.getByRole('tab', { name: first.name, exact: true }).click()
    await expect(node).toBeVisible()
    expect(await position()).toBe(firstPosition)
  })
}

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} tab labels truncate without scrollbars and retain full tooltips`, async ({ page }, info) => {
    const topology = structuredClone(exercises[vwan ? 0 : 1].starter.topology)
    topology.name = 'A very long topology label with enough detail to exceed the available tab width'
    await page.addInitScript(({ topology }) => {
      const key = 'aznet-visual-topology:v1'
      localStorage.setItem(key, JSON.stringify({ sampleId: '', topology }))
    }, { topology })
    await page.goto('/?mode=full')
    const tabs = page.locator('.workspace-tabs-list')
    await expect(tabs.getByRole('tab', { name: topology.name, exact: true })).toBeVisible()
    for (const name of ['Second design', 'Third design']) {
      await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
        name: 'design.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...topology, name })),
      })
    }
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await tabs.getByRole('tab').last().focus()
      await page.keyboard.press('Home')
      const first = tabs.getByRole('tab', { name: topology.name, exact: true })
      await expect(first).toBeFocused()
      const label = first.locator('.workspace-tab-name')
      await expect(label).toHaveCSS('overflow-x', 'hidden')
      await expect(label).toHaveCSS('overflow-y', 'hidden')
      await expect(label).toHaveCSS('text-overflow', 'ellipsis')
      expect(await label.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
      expect(await first.getAttribute('title')).toContain(topology.name)
      const status = first.locator('..').locator('small')
      await expect(status).toHaveAttribute('title', (await first.getAttribute('title'))!)
      await expect(tabs).toHaveCSS('overflow-y', 'hidden')
      expect(await tabs.evaluate(element => ({
        horizontalScrollbar: element.offsetHeight - element.clientHeight,
        verticalScrollbar: element.offsetWidth - element.clientWidth,
      }))).toEqual({ horizontalScrollbar: 0, verticalScrollbar: 0 })
      if (width === 390) {
        expect(await tabs.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
        await page.keyboard.press('End')
        const last = tabs.getByRole('tab', { name: 'Third design', exact: true })
        await expect(last).toBeFocused()
        const listBounds = await tabs.boundingBox()
        const lastBounds = await last.boundingBox()
        expect(lastBounds!.x).toBeGreaterThanOrEqual(listBounds!.x - 1)
        expect(lastBounds!.x + lastBounds!.width).toBeLessThanOrEqual(listBounds!.x + listBounds!.width + 1)
        await page.keyboard.press('Enter')
        await expect(last).toHaveAttribute('aria-selected', 'true')
      }
      await info.attach(`tab-labels-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
  })
}

test('native WAN capture is not replayed over an edited topology when returning to its tab', async ({ page }) => {
  const capture = { ...observationFixture(), version: 1 }
  const imported = importAzWanCapture(capture)
  await page.goto('/')
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'capture.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(capture)),
  })
  const review = page.getByRole('dialog', { name: 'Azure & Bicep', exact: true })
  await expect(page.getByTestId('aznet-wan-capture-report')).toBeVisible()
  await review.getByRole('button', { name: 'Close Azure & Bicep', exact: true }).click()
  await page.getByTestId(`aznet-select-vnet-${imported.vnets[0].id}`).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  const name = page.getByRole('textbox', { name: `VNet name ${imported.vnets[0].name}`, exact: true, includeHidden: true })
  await revealInDisclosures(name)
  await name.fill('Edited original VNet')
  const tabs = page.getByRole('tablist', { name: 'Designs', exact: true })
  await tabs.getByRole('tab').first().click()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await tabs.getByRole('tab', { name: imported.name, exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].name)).toBe('Edited original VNet')
  await expect(review.getByRole('heading', { name: 'Review Azure capture' })).toHaveCount(0)
})

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} completed routing evidence stays with its topology tab`, async ({ page }) => {
    const topology = structuredClone(exercises[vwan ? 0 : 1].starter.topology)
    topology.name = 'Checked design'
    await page.goto('/')
    await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
      name: 'checked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await openWorkspaceMenu(page, 'Checks')
    await page.getByRole('button', { name: 'Check routing', exact: true }).click()
    const status = page.locator('.routing-check-status')
    await expect(status).toBeVisible()
    await expect(status).not.toContainText('Checking all modeled networks', { timeout: 30000 })
    const result = await status.textContent()
    await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    await expect(status).toHaveCount(0)
    await page.getByRole('tablist', { name: 'Designs', exact: true }).getByRole('tab', { name: topology.name, exact: true }).click()
    await expect(status).toHaveText(result!)
  })

  test(`${vwan ? 'VWAN' : 'mixed'} suspended routing workers do not restart or appear running on return`, async ({ page }) => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let requests = 0
    await page.route('**/*diagnostics-worker*', async route => {
      requests++
      await gate
      await route.continue().catch(() => undefined)
    })
    try {
      const topology = structuredClone(exercises[vwan ? 0 : 1].starter.topology)
      topology.name = 'Suspended check'
      await page.goto('/')
      await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
        name: 'pending.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
      })
      await openWorkspaceMenu(page, 'Checks')
      await page.getByRole('button', { name: 'Check routing', exact: true }).click()
      await expect.poll(() => requests).toBe(1)
      await page.getByRole('button', { name: 'New topology tab', exact: true }).click()
      await expect(page.getByTestId('aznet-app')).toBeVisible()
      await expect(page.locator('.routing-check-status')).toHaveCount(0)
      await page.getByRole('tablist', { name: 'Designs', exact: true }).getByRole('tab', { name: topology.name, exact: true }).click()
      await expect(page.locator('.routing-check-status')).toContainText('Analysis cancelled')
      release()
      await openWorkspaceMenu(page, 'Checks')
      await expect(page.getByRole('button', { name: 'Check routing', exact: true })).toBeEnabled()
      await expect(page.locator('.routing-check-status')).not.toContainText('Checking all modeled networks')
      expect(requests).toBe(1)
    } finally { release() }
  })
}

test('fresh web and desktop enter the same empty mixed workspace with both creation families', async ({ page }) => {
  for (const desktop of [false, true]) {
    if (desktop) await page.addInitScript(() => Object.defineProperty(window, 'desktopSimulator', { value: {} }))
    await page.goto('/')
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    await expect(page.getByTestId('simulator-mode-switch')).toHaveCount(0)
    await expect(page.getByTestId('aznet-add-vnet-btn')).toBeEnabled()
    await expect(page.getByTestId('aznet-add-vwan-hub-btn')).toBeEnabled()
    await expect(page.locator('[data-testid^="aznet-vnet-"]')).toHaveCount(0)
    await expect(page.locator('[data-testid^="aznet-vwanhub-"]')).toHaveCount(0)
  }
})

test('WAN and resource-group captures retain native structure and partial comparison behavior', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'vwan-capture.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...observationFixture(), version: 1 })),
  })
  const review = page.getByRole('dialog', { name: 'Azure & Bicep', exact: true })
  await expect(page.getByTestId('aznet-wan-capture-report')).toBeVisible()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await review.getByRole('button', { name: 'Close Azure & Bicep', exact: true }).click()
  const original = await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'mixed-capture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      kind: 'azure-network-capture', version: 2, resourceGroup: 'rg',
      vnets: [{ id: 'known', name: 'Captured VNet', addressSpace: { addressPrefixes: ['10.42.0.0/16'] },
        subnets: [{ id: 'work', name: 'Workload', addressPrefix: '10.42.1.0/24' }] }],
      nicEffectiveRoutes: [{ nicId: 'nic', nicName: 'Probe', vnetName: 'Captured VNet', subnetName: 'Workload', effectiveRoutes: [] }],
    })),
  })
  await expect(page.getByTestId('aznet-comparison-report')).toContainText('COVERAGE UNKNOWN')
  expect(await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))).toBe(original)
})

test('damaged selection requires recovery and storage failure never replaces a saved design', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('network-simulator:workspace:v1', '{"version":99,"provider":"vwan"}')
    localStorage.setItem('vwan-visual-topology:v1', '{"version":1,"name":"Original bytes"}')
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function(key, value) {
      if (key === 'network-simulator:originals:v1') throw new DOMException('Full', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
  await page.goto('/')
  const library = page.getByRole('dialog', { name: 'Workspace', exact: true })
  await expect(library).toBeVisible()
  await library.getByRole('button', { name: 'New topology', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('could not be selected or preserved')
  await expect(library).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('network-simulator:workspace:v1'))).toBe('{"version":99,"provider":"vwan"}')
  expect(await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))).toBe('{"version":1,"name":"Original bytes"}')
})

test('workspace library fits narrow dark Japanese view and returns keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await openWorkspaceMenu(page, 'View')
  await page.locator('header [data-language-selector]').selectOption('ja')
  await page.keyboard.press('Escape')
  await openWorkspaceMenu(page, 'View')
  await page.getByLabel('Theme', { exact: true }).selectOption('dark')
  await page.keyboard.press('Escape')
  const opener = page.getByTestId('workspace-library-open')
  await openFileMenu(page)
  await opener.click()
  const library = page.getByRole('dialog', { name: 'ワークスペース', exact: true })
  await expect(library.getByRole('button', { name: '新しいトポロジ', exact: true })).toBeVisible()
  const box = await library.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(391)
  await page.keyboard.press('Escape')
  await expect(library).toHaveCount(0)
  await expect(opener.locator('xpath=ancestor::details[1]').locator(':scope > summary')).toBeFocused()
})


for (const operation of ['openDocument', 'collect'] as const) {
  test(`a delayed desktop ${operation} cannot import into a newly selected workspace`, async ({ page }) => {
    await page.addInitScript(({ operation, content }) => {
      const delayed = () => new Promise((resolve) => Reflect.set(window, 'releaseDesktopResult', () => resolve({
        ok: true, value: { name: 'previous-workspace.json', content },
      })))
      Object.defineProperty(window, 'desktopSimulator', { value: {
        openDocument: operation === 'openDocument' ? delayed : async () => ({ ok: true, value: null }),
        releaseDocument: async () => ({ ok: true }),
        collect: delayed,
        accounts: async () => ({ ok: true, value: {
          cloud: { name: 'AzureCloud', resourceManager: 'https://management.azure.com/' },
          accounts: [{ id: 'subscription', tenantId: 'tenant', name: 'Test subscription', state: 'Enabled' }],
        } }),
        targets: async () => ({ ok: true, value: { wans: [{ id: 'wan-id', name: 'Test WAN' }], groups: [{ id: 'rg-id', name: 'Test resource group' }] } }),
      } })
      Reflect.set(window, 'desktopImportEvents', 0)
      document.addEventListener('change', (event) => {
        if (event.target instanceof HTMLInputElement && event.target.hasAttribute('data-desktop-import')) {
          Reflect.set(window, 'desktopImportEvents', Reflect.get(window, 'desktopImportEvents') + 1)
        }
      })
    }, { operation, content: JSON.stringify(operation === 'openDocument' ? example : { ...observationFixture(), version: 1 }) })
    await page.goto('/')
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    if (operation === 'openDocument') {
      await openWorkspaceMenu(page, 'File')
      await page.getByRole('button', { name: 'Load', exact: true }).click()
      await page.getByRole('dialog', { name: 'Load topology', exact: true })
        .getByRole('button', { name: 'Load file', exact: true }).click()
    }
    else {
      await openWorkspaceMenu(page, 'File')
      await page.getByTestId('workspace-azure-button').click()
      await page.getByRole('button', { name: 'Read existing Azure session', exact: true }).click()
      await page.getByRole('combobox', { name: 'Select subscription and tenant', exact: true }).selectOption('subscription')
      await page.getByRole('button', { name: 'Read available collection targets', exact: true }).click()
      await page.getByRole('combobox', { name: 'Resource group', exact: true }).selectOption('Test resource group')
      await page.getByRole('checkbox', { name: /Confirm read-only capture scope/ }).check()
      await page.getByRole('button', { name: 'Capture → Compare current design', exact: true }).click()
    }
    await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseDesktopResult'))).toBe('function')
    await openWorkspaceMenu(page, 'File')
    await page.getByTestId('workspace-library-open').click()
    await page.getByRole('button', { name: 'New topology', exact: true }).click()
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await page.evaluate(async () => {
      Reflect.get(window, 'releaseDesktopResult')()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(await page.evaluate(() => Reflect.get(window, 'desktopImportEvents'))).toBe(0)
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  })
}
