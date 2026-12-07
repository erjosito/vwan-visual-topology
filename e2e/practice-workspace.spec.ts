import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { exercises } from '../src/learning/exercises'
import { admitPracticeDocument, practiceWorkspaceKey, type PracticeWorkspace } from '../src/learning/practice-workspace'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import { scenarioBundle } from '../src/learning/scenario-course'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { progressKey } from '../src/learning/progress'
import { currentCurriculumStorageState, openLearning, learningOptions, seedCurrentTask } from './learning-helpers'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { practiceLabels } from '../src/learning/practice-content'
import { hubFirewallTopology, azHubFirewallTopology } from '../tests/fixtures/hub-firewall'

test.use({ storageState: currentCurriculumStorageState() })

const normalKeys = ['vwan-visual-topology:v1', 'aznet-visual-topology:v1']
const stored = (page: Page) => page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), normalKeys)
const practice = (page: Page): Promise<PracticeWorkspace> => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), practiceWorkspaceKey)
const bar = (page: Page) => page.getByTestId('practice-workspace-bar')
const undo = (page: Page) => page.getByRole('button', { name: /Undo/, exact: false })
const redo = (page: Page) => page.getByRole('button', { name: /Redo/, exact: false })
const node = (page: Page, vwan: boolean) => vwan ? page.locator('[data-node-id="a"]') : page.getByTestId('aznet-vnet-a')
const position = (page: Page, vwan: boolean) => vwan ? node(page, vwan).getAttribute('transform')
  : node(page, vwan).locator('.network-node-frame').getAttribute('x')

async function seed(page: Page, vwan: boolean) {
  const document = structuredClone(exercises[vwan ? 0 : 1].starter)
  document.topology.name = 'My original design'
  await page.addInitScript(({ document, key }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(
      document.mode === 'vwan' ? document.topology : { sampleId: '', topology: document.topology },
    ))
  }, { document, key: normalKeys[vwan ? 0 : 1] })
  await page.goto(`/?mode=${vwan ? 'vwan' : 'full'}`)
  await expect(node(page, vwan)).toBeVisible()
}

async function start(page: Page) {
  const dialog = page.getByTestId('learning-sidebar')
  if (!await dialog.isVisible()) await openLearning(page)
  await dialog.getByRole('button', { name: 'Load practice network', exact: true }).click()
  return dialog
}

async function confirmStart(page: Page, provider: 'vwan' | 'azure-net') {
  await start(page)
  await expect(bar(page)).toContainText('your normal design is kept separately')
  await page.getByTestId('learning-sidebar').getByRole('button', { name: 'Pause learning', exact: true }).click()
  const vwan = provider === 'vwan'
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'practice-native.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exercises[vwan ? 0 : 1].starter.topology)),
  })
  await expect(node(page, vwan)).toBeVisible()
}

async function move(page: Page, vwan: boolean) {
  await (vwan ? node(page, vwan) : page.getByTestId('aznet-select-vnet-a')).focus()
  await page.keyboard.press(vwan ? 'Alt+ArrowRight' : 'ArrowRight')
  await expect(undo(page)).toBeEnabled()
}

for (const language of ['en', 'ja'] as const) {
  for (const legacy of [false, true]) {
    test(`${language}: obsolete ${legacy ? 'legacy' : 'C10'} HA practice stays editable and backs up before consented restart`, async ({ page }) => {
      await seedCurrentTask(page, 'v2-nva-ha.responsibilities', language)
      const document = structuredClone(curriculumV2Bundle.scenarios.find((scenario) => scenario.id === 'v2-nva-ha')!.document)
      if (document.mode === 'vwan') throw new Error('Mixed HA fixture required')
      const hub = document.topology.vnets.find((vnet) => vnet.id === 'hub')!
      hub.x = 100; hub.y = 100
      hub.subnets = [...hub.subnets.filter((subnet) => !['nva-subnet', 'primary-subnet', 'standby-subnet', 'frontend-subnet'].includes(subnet.id)),
        { id: 'primary-subnet', name: 'Edited preferred transit', prefix: '10.80.1.0/24' },
        { id: 'standby-subnet', name: 'Standby transit', prefix: '10.80.2.0/24' },
        { id: 'frontend-subnet', name: 'Transit frontend', prefix: '10.80.3.0/24' }]
      for (const [index, id] of ['primary', 'standby'].entries()) {
        Object.assign(hub.appliances.find((device) => device.id === id)!, { subnetId: `${id}-subnet`, privateIp: `10.80.${index + 1}.4` })
        Object.assign(document.topology.inventory!.nics.find((nic) => nic.id === `${id}-nic`)!.ipConfigurations[0],
          { subnetId: `${id}-subnet`, privateIp: `10.80.${index + 1}.4` })
      }
      Object.assign(document.topology.inventory!.loadBalancers!.find((lb) => lb.id === 'transit-lb')!.frontends[0],
        { subnetId: 'frontend-subnet', privateIp: '10.80.3.10' })
      document.topology.udrTables.find((table) => table.id === 'application-steering')!.routes[0].nextHopIp = '10.80.3.10'
      document.topology.udrTables.find((table) => table.id === 'remote-steering')!.routes[0].nextHopIp = '10.80.1.4'
      const bundle = legacy ? scenarioBundle : curriculumV2Bundle
      const scenarioId = legacy ? 'ha-return-path' : 'v2-nva-ha'
      const originalRaw = JSON.stringify({ version: 1, active: true, returnProvider: 'azure-net',
        courseId: bundle.course.id, scenarioId, document }, null, 2)
      await page.addInitScript(({ raw, key }) => {
        if (!sessionStorage.getItem('obsolete-ha-fixture')) {
          localStorage.setItem(key, raw)
          sessionStorage.setItem('obsolete-ha-fixture', 'true')
        }
      }, { raw: originalRaw, key: practiceWorkspaceKey })
      await seed(page, false)
      const originals = await stored(page)
      await expect(bar(page).getByTestId('obsolete-ha-practice')).toContainText(practiceLabels.obsoleteHa[language])
      await bar(page).getByRole('button', { name: practiceLabels.resumePractice[language], exact: true }).click()
      await expect(page.getByTestId('aznet-vnet-hub')).toBeVisible()
      await page.getByTestId('aznet-select-vnet-hub').focus()
      await page.keyboard.press('ArrowRight')
      await expect.poll(async () => {
        const saved = await practice(page)
        return saved.document.mode === 'vwan' ? undefined : saved.document.topology.vnets.find((vnet) => vnet.id === 'hub')?.x
      }).not.toBe(100)
      await expect(bar(page).getByTestId('obsolete-ha-practice')).toContainText(practiceLabels.obsoleteHa[language])
      await openLearning(page)
      const sidebar = page.getByTestId('learning-sidebar')
      await expect(sidebar.locator('fieldset input[type=radio]').first()).toBeDisabled()
      const progress = await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
      await sidebar.getByRole('button', { name: sidebarLabels.pause[language], exact: true }).click()
      const retained = await practice(page)
      const restart = bar(page).getByRole('button', { name: practiceLabels.restartHa[language], exact: true })
      await restart.click()
      const confirmation = bar(page).getByRole('dialog', { name: practiceLabels.restartHa[language], exact: true })
      await expect(confirmation).toContainText(practiceLabels.restartHaConfirm[language])
      await page.keyboard.press('Escape')
      await expect(restart).toBeFocused()
      expect(await practice(page)).toEqual(retained)
      const originalDownload = page.waitForEvent('download')
      await bar(page).getByRole('button', { name: practiceLabels.backupHa[language], exact: true }).click()
      expect(await readFile((await (await originalDownload).path())!, 'utf8')).toBe(originalRaw)
      await restart.click()
      const replacementDownload = page.waitForEvent('download')
      await confirmation.getByRole('button', { name: practiceLabels.replaceHaConfirm[language], exact: true }).click()
      expect(await readFile((await (await replacementDownload).path())!, 'utf8')).toBe(originalRaw)
      await expect(confirmation).not.toBeVisible()
      const expected = await admitPracticeDocument(structuredClone(bundle.scenarios.find((scenario) => scenario.id === scenarioId)!.document))
      await expect.poll(async () => (await practice(page)).document).toEqual(expected)
      if (expected.mode === 'vwan') throw new Error('Mixed HA starter required')
      const currentHub = expected.topology.vnets.find((vnet) => vnet.id === 'hub')!
      expect(currentHub.subnets.filter((subnet) => subnet.name !== 'GatewaySubnet').map((subnet) => subnet.id)).toEqual(['nva-subnet'])
      expect(currentHub.appliances.map((device) => device.privateIp).sort()).toEqual(['10.80.1.4', '10.80.1.5'])
      expect(expected.topology.inventory!.loadBalancers!.find((lb) => lb.id === 'transit-lb')!.frontends[0])
        .toMatchObject({ subnetId: 'nva-subnet', privateIp: '10.80.1.10' })
      await expect(bar(page).getByTestId('obsolete-ha-practice')).toHaveCount(0)
      expect(await stored(page)).toEqual(originals)
      expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(progress)
      await bar(page).getByRole('button', { name: practiceLabels.returnDesign[language], exact: true }).click()
      await expect(node(page, false)).toBeVisible()
    })
  }
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: first practice load is one click but replacing saved practice still asks`, async ({ page }) => {
    await seed(page, false)
    await page.locator('header [data-language-selector]').selectOption(language)
    const originals = await stored(page)
    await openLearning(page)
    const sidebar = page.getByTestId('learning-sidebar')
    await sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true }).click()
    await expect(bar(page)).toContainText(practiceLabels.practiceProtected[language])
    await expect(sidebar.locator('[data-learning-confirm]')).toHaveCount(0)
    expect(await stored(page)).toEqual(originals)
    const saved = await practice(page)
    await bar(page).getByRole('button', { name: practiceLabels.returnDesign[language], exact: true }).click()
    const retained = await practice(page)
    await sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true }).click()
    await expect(sidebar.locator('[data-learning-confirm]')).toBeVisible()
    expect(await practice(page)).toEqual(retained)
    await sidebar.getByRole('button', { name: sidebarLabels.cancel[language], exact: true }).click()
    expect(await practice(page)).toEqual(retained)
    await sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true }).click()
    await sidebar.getByRole('button', { name: sidebarLabels.confirm[language], exact: true }).click()
    await expect(bar(page)).toContainText(practiceLabels.practiceProtected[language])
    expect((await practice(page)).document).toEqual(saved.document)
    expect(await stored(page)).toEqual(originals)
  })
}

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} final design closure preserves protected practice and its independent return document`, async ({ page }) => {
    await seed(page, vwan)
    const original = await page.evaluate(() => {
      const id = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId
      return { id, raw: localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`) }
    })
    await confirmStart(page, vwan ? 'vwan' : 'azure-net')
    await move(page, vwan)
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    const protectedCopy = await practice(page)
    await page.getByRole('button', { name: 'Close topology: My original design', exact: true }).click()
    await page.getByRole('dialog', { name: 'Save changes before closing?', exact: true }).getByRole('button', { name: 'Discard and close', exact: true }).click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).not.toBe(original.id)
    const replacementId = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
    expect(await practice(page)).toEqual(protectedCopy)
    await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(bar(page)).toContainText('your normal design is kept separately')
    expect((await practice(page)).document).toEqual(protectedCopy.document)
    await page.reload()
    await expect(bar(page)).toContainText('your normal design is kept separately')
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(node(page, vwan)).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)).toBe(replacementId)
    expect(await page.evaluate(id => localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`), original.id)).toBe(original.raw)
  })

  test(`${vwan ? 'VWAN' : 'mixed'} connection edits and undo remain in the protected practice document`, async ({ page }) => {
    await seed(page, vwan)
    const original = await stored(page)
    await confirmStart(page, vwan ? 'vwan' : 'azure-net')
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'practice-connections.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(vwan ? hubFirewallTopology() : azHubFirewallTopology())),
    })
    const edge = page.getByTestId(`${vwan ? 'spoke' : 'aznet-vnet'}-connection-trusted-a`)
    await edge.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByTestId('vwan-vnet-connection-panel')
    const flag = panel.getByLabel('Propagate default route (0.0.0.0/0)', { exact: true })
    await flag.check()
    const document = (await practice(page)).document
    expect(document.mode === 'vwan' ? document.topology.spokes[0].propagateDefaultRoute
      : document.topology.vnets[0].vwanHubAttachment!.propagateDefaultRoute).toBe(true)
    expect(await stored(page)).toEqual(original)
    await undo(page).click()
    await expect(flag).not.toBeChecked()
    await redo(page).click()
    await expect(flag).toBeChecked()
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(panel).toHaveCount(0)
    expect(await stored(page)).toEqual(original)
    await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(flag).toBeChecked()
    expect(await stored(page)).toEqual(original)
  })
}

for (const vwan of [true, false]) {
  test(`${vwan ? 'VWAN' : 'mixed'} selection and canvas view stay with their own editor`, async ({ page }) => {
    await seed(page, vwan)
    const selectedDesign = vwan ? page.locator('[data-node-id="b"]') : page.getByTestId('aznet-select-vnet-b')
    await selectedDesign.focus()
    await page.keyboard.press('Enter')
    await expect(selectedDesign).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    const designZoom = await page.getByLabel('Canvas zoom', { exact: true }).inputValue()
    expect(designZoom).not.toBe('1')

    await confirmStart(page, vwan ? 'vwan' : 'azure-net')
    await expect(page.getByLabel('Canvas zoom', { exact: true })).toHaveValue('1')
    await expect(selectedDesign).toHaveAttribute('aria-pressed', 'false')
    const selectedPractice = vwan ? node(page, true) : page.getByTestId('aznet-select-vnet-a')
    await selectedPractice.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
    const practiceZoom = await page.getByLabel('Canvas zoom', { exact: true }).inputValue()
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(selectedDesign).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Canvas zoom', { exact: true })).toHaveValue(designZoom)
    await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(selectedPractice).toHaveAttribute('aria-pressed', 'true')
    await expect(selectedDesign).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByLabel('Canvas zoom', { exact: true })).toHaveValue(practiceZoom)
  })

  test(`${vwan ? 'VWAN' : 'mixed'} design/practice histories, layout and reload are isolated`, async ({ page }) => {
    await seed(page, vwan)
    await move(page, vwan)
    const originals = await stored(page)
    const designPosition = await position(page, vwan)
    const provider = vwan ? 'vwan' : 'azure-net'
    await openLearning(page)
    const dialog = page.getByTestId('learning-sidebar')
    await dialog.getByRole('button', { name: 'Pause learning', exact: true }).click()
    expect(await stored(page)).toEqual(originals)
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBeNull()
    await confirmStart(page, provider)
    await expect(undo(page)).toBeDisabled()
    await move(page, vwan)
    await move(page, vwan)
    await expect.poll(async () => {
      const { document } = await practice(page)
      return document.mode === 'vwan' ? !!document.topology.layout?.positions.layered?.a : typeof document.topology.vnets[0].x === 'number'
    }).toBe(true)
    const practicePosition = await position(page, vwan)
    const edited = (await practice(page)).document
    await openLearning(page)
    const reopened = page.getByTestId('learning-sidebar')
    await learningOptions(page)
    await reopened.getByText('Learning path and completed-task review', { exact: true }).click()
    await reopened.getByRole('button', { name: 'Pause learning', exact: true }).click()
    expect((await practice(page)).document).toEqual(edited)
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(undo(page)).toBeEnabled()
    expect(await position(page, vwan)).toBe(designPosition)
    expect(await stored(page)).toEqual(originals)
    await undo(page).click()
    await expect(redo(page)).toBeEnabled()
    await redo(page).click()
    expect(await stored(page)).toEqual(originals)
    await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(bar(page).getByRole('button', { name: 'Return to my design', exact: true })).toBeVisible()
    await expect(undo(page)).toBeEnabled()
    expect(await position(page, vwan)).toBe(practicePosition)
    await undo(page).click()
    await expect(redo(page)).toBeEnabled()
    await redo(page).click()
    expect((await practice(page)).document).toEqual(edited)
    await page.reload()
    await expect(bar(page)).toContainText('your normal design is kept separately')
    await expect(node(page, vwan)).toBeVisible()
    expect(await position(page, vwan)).toBe(practicePosition)
    await expect(undo(page)).toBeDisabled()
    expect((await practice(page)).document).toEqual(edited)
    expect(await stored(page)).toEqual(originals)
    await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(undo(page)).toBeDisabled()
    expect(await position(page, vwan)).toBe(designPosition)
    expect(await stored(page)).toEqual(originals)
  })

  test(`${vwan ? 'VWAN' : 'mixed'} design survives cross-provider practice and explicit normal links`, async ({ page }) => {
    await seed(page, vwan)
    const originals = await stored(page)
    await confirmStart(page, vwan ? 'azure-net' : 'vwan')
    await expect(node(page, !vwan)).toBeVisible()
    await move(page, !vwan)
    const edited = (await practice(page)).document
    await page.goto(`/?mode=${vwan ? 'vwan' : 'full'}`)
    await expect(bar(page).getByRole('button', { name: 'Resume practice', exact: true })).toBeVisible()
    await expect(node(page, vwan)).toBeVisible()
    expect(await stored(page)).toEqual(originals)
    expect((await practice(page)).active).toBe(false)
    await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(node(page, !vwan)).toBeVisible()
    expect((await practice(page)).document).toEqual(edited)
    expect(await stored(page)).toEqual(originals)
  })
}

test('quota failures keep live practice accessible for export without touching normal designs', async ({ page }) => {
  await seed(page, false)
  const originals = await stored(page)
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error('quota')
      return original.call(this, name, value)
    }
  }, practiceWorkspaceKey)
  const dialog = await start(page)
  await expect(dialog.getByRole('alert')).toContainText('Practice could not be saved')
  expect(await stored(page)).toEqual(originals)
  expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBeNull()
  await page.reload()
  await confirmStart(page, 'azure-net')
  const saved = await practice(page)
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error('quota')
      return original.call(this, name, value)
    }
  }, practiceWorkspaceKey)
  await move(page, false)
  await expect(bar(page).getByRole('alert')).toContainText('session only')
  const x = await node(page, false).locator('.network-node-frame').getAttribute('x')
  expect(await practice(page)).toEqual(saved)
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  expect(await stored(page)).toEqual(originals)
  await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
  await expect(node(page, false).locator('.network-node-frame')).toHaveAttribute('x', x!)
  await expect(bar(page).getByRole('alert')).toContainText('session only')
  expect(await practice(page)).toEqual(saved)
})

test('corrupt practice requires scoped discard and cannot erase independent drafts or normal recovery data', async ({ page }) => {
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(key, 'damaged practice original')
      localStorage.setItem('aznet-visual-topology:v1', 'damaged normal original')
      sessionStorage.setItem('seeded', 'true')
    }
  }, practiceWorkspaceKey)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await expect(bar(page).getByRole('alert')).toContainText('original contents have not been overwritten')
  const dialog = await start(page)
  await expect(dialog.getByRole('alert')).toContainText('Saved practice could not be read')
  const progress = await page.evaluate((key) => localStorage.getItem(key), progressKey)
  await dialog.getByRole('button', { name: 'Pause learning', exact: true }).click()
  await bar(page).getByRole('button', { name: 'Discard practice workspace', exact: true }).click()
  await page.keyboard.press('Escape')
  expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe('damaged practice original')
  await bar(page).getByRole('button', { name: 'Discard practice workspace', exact: true }).click()
  await page.getByRole('dialog', { name: 'Discard practice workspace', exact: true })
    .getByRole('button', { name: 'Discard practice workspace', exact: true }).click()
  expect(await page.evaluate((key) => localStorage.getItem(key), progressKey)).toBe(progress)
  expect((await stored(page))[1]).toBe('damaged normal original')
  await confirmStart(page, 'vwan')
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  expect((await stored(page))[1]).toBe('damaged normal original')
})

test('abandoning a delayed starter cannot replace later design edits', async ({ page }) => {
  await seed(page, true)
  let release!: () => void
  let waiting = false
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/src/platform/browser-worker.ts*', async (route) => {
    waiting = true
    await gate
    await route.continue().catch(() => {})
  })
  await start(page)
  await expect.poll(() => waiting).toBe(true)
  await page.keyboard.press('Escape')
  await move(page, true)
  const originals = await stored(page)
  release()
  await page.unrouteAll({ behavior: 'wait' })
  await expect(page.getByTestId('vwan-app')).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBeNull()
  expect(await stored(page)).toEqual(originals)
})

test('a known other-tab update is not overwritten by edits, return, resume or discard', async ({ page }) => {
  await seed(page, false)
  const originals = await stored(page)
  await confirmStart(page, 'azure-net')
  const other = await practice(page)
  other.document.topology.name = 'Other tab practice'
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: practiceWorkspaceKey, raw: JSON.stringify(other) })
  await move(page, false)
  await expect(bar(page).getByRole('alert')).toContainText('changed in another tab')
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
  await expect(bar(page).getByRole('button', { name: 'Resume practice', exact: true })).toBeVisible()
  await bar(page).getByRole('button', { name: 'Discard practice workspace', exact: true }).click()
  await page.getByRole('dialog', { name: 'Discard practice workspace', exact: true })
    .getByRole('button', { name: 'Discard practice workspace', exact: true }).click()
  expect(await practice(page)).toEqual(other)
  expect(await stored(page)).toEqual(originals)
})

test('live legacy shares use read-only admission without replacing or leaving practice', async ({ page }) => {
  await seed(page, false)
  await confirmStart(page, 'vwan')
  const original = (await practice(page)).document
  const originals = await stored(page)
  await page.evaluate(() => { location.hash = 's=not-valid-json' })
  await expect(page.getByRole('alert').filter({ hasText: 'Shared topology unavailable' })).toBeVisible()
  const incoming = structuredClone(exercises[1].starter.topology)
  incoming.name = 'Explicit incoming snapshot'
  const snapshot = Buffer.from(JSON.stringify(incoming)).toString('base64url')
  await page.evaluate((snapshot) => { location.hash = `retained&s=${snapshot}` }, snapshot)
  await expect(page.getByRole('heading', { name: incoming.name, exact: true })).toBeVisible()
  expect(await stored(page)).toEqual(originals)
  expect((await practice(page)).document).toEqual(original)
  expect((await practice(page)).active).toBe(true)
  await page.getByRole('button', { name: 'Return to workspace', exact: true }).click()
  await expect(bar(page)).toContainText('your normal design is kept separately')
})

test('cross-provider file imports while practising remain in practice, not normal saves', async ({ page }) => {
  await seed(page, false)
  const originals = await stored(page)
  await confirmStart(page, 'azure-net')
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'practice-native.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exercises[0].starter.topology)),
  })
  await expect(node(page, true)).toBeVisible()
  expect((await practice(page)).document.mode).toBe('vwan')
  await move(page, true)
  expect(await stored(page)).toEqual(originals)
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  expect(await stored(page)).toEqual(originals)
})

test('practice status and scoped discard remain accessible in narrow Japanese dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 })
  await seed(page, false)
  await confirmStart(page, 'azure-net')
  await page.locator('header [data-language-selector]').selectOption('ja')
  await page.getByLabel('Theme', { exact: true }).selectOption('dark')
  await expect(bar(page)).toContainText('通常の設計は別に保持')
  for (const button of await bar(page).getByRole('button').all()) {
    const box = (await button.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
  }
  const discard = bar(page).getByRole('button', { name: '練習ワークスペースを破棄', exact: true })
  await discard.click()
  const dialog = page.getByRole('dialog', { name: '練習ワークスペースを破棄', exact: true })
  await expect(dialog.getByRole('button', { name: 'キャンセル', exact: true })).toBeFocused()
  expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(390)
  await page.keyboard.press('Escape')
  await expect(discard).toBeFocused()
  expect((await practice(page)).active).toBe(true)
})

test('practice can resume from an ambiguous design library and return to a safe explicit choice', async ({ page }) => {
  const saved: PracticeWorkspace = {
    version: 1, courseId: 'local-practice', scenarioId: 'vwan-connect', active: false,
    returnProvider: 'azure-net', document: exercises[0].starter,
  }
  await page.addInitScript(({ saved, normal }) => {
    localStorage.setItem('vwan-visual-topology:v1', JSON.stringify(saved.document.topology))
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: normal.topology }))
    localStorage.setItem('network-simulator:practice-workspace:v1', JSON.stringify(saved))
  }, { saved, normal: exercises[1].starter })
  await page.goto('/')
  const library = page.getByRole('dialog', { name: 'Workspace', exact: true })
  await expect(library).toContainText('Saved topologies are not opened or overwritten automatically')
  const originals = await stored(page)
  await library.getByRole('button', { name: 'Resume practice', exact: true }).click()
  await expect(node(page, true)).toBeVisible()
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(library).toContainText('Saved topologies are not opened or overwritten automatically')
  expect(await stored(page)).toEqual(originals)
})

test('resuming after a normal provider change remembers the current return design across reload', async ({ page }) => {
  await seed(page, true)
  await confirmStart(page, 'vwan')
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await page.getByTestId('workspace-library-open').click()
  await page.getByRole('dialog', { name: 'Workspace', exact: true })
    .getByRole('button', { name: 'New topology', exact: true }).click()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  const originals = await stored(page)
  await bar(page).getByRole('button', { name: 'Resume practice', exact: true }).click()
  await expect.poll(async () => (await practice(page)).returnProvider).toBe('azure-net')
  await page.reload()
  await expect(node(page, true)).toBeVisible()
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  expect(await stored(page)).toEqual(originals)
})

test('returning to an unsaved normal VWAN design retains its edit and storage warning', async ({ page }) => {
  await seed(page, true)
  const originals = await stored(page)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'vwan-visual-topology:v1' || /^network-simulator:workspace-tab:v1:.*:topology$/.test(key)) {
        throw new Error('Normal document exceeds quota')
      }
      return original.call(this, key, value)
    }
  })
  await move(page, true)
  const editedPosition = await position(page, true)
  const warning = page.getByTestId('document-save-state')
  await expect(warning).toHaveText('Not saved')
  await expect(warning).toHaveAttribute('title', /Profile recovery unavailable/)
  await confirmStart(page, 'vwan')
  await bar(page).getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(warning).toHaveText('Not saved')
  await expect(warning).toHaveAttribute('title', /Profile recovery unavailable/)
  expect(await position(page, true)).toBe(editedPosition)
  expect(await stored(page)).toEqual(originals)
})
