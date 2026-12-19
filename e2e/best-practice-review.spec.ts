import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'
import type { AzNetTopology } from '../src/azure-net/model'
import { readFile } from 'node:fs/promises'
import { openPacketTrace, closePacketTrace, setExactTraffic } from './packet-trace-helpers'

const storageKey = 'aznet-visual-topology:v1'
const saved = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).topology as AzNetTopology, storageKey)
async function open(page: Page, language: 'en' | 'ja', preview: boolean) {
  const launch = page.getByTestId('best-practice-open')
  await page.getByTestId('aznet-app').waitFor({ state: 'visible' })
  await expect(launch).toBeAttached()
  if (preview && !await launch.isVisible()) {
    const header = page.locator('.workspace-header-toggle')
    if (page.viewportSize()!.width < 600) await expect(header).toBeVisible()
    if (await header.isVisible() && await header.getAttribute('aria-expanded') === 'false') await header.click()
    await page.locator('.presentation-group > summary').filter({ hasText: language === 'ja' ? /^確認$/ : /^Checks$/ }).click()
  }
  await launch.click()
  await expect(page.getByTestId('best-practice-review')).toBeVisible()
}

for (const language of ['en', 'ja'] as const) for (const preview of [false, true]) {
  test(`${language}, preview=${preview}: review is lazy, grouped, accessible and persists independent decisions`, async ({ page }) => {
    const topology = dualExpressRouteTopology()
    Object.assign(topology.vnets[0].gateways[0], {
      allowRemoteVnetTraffic: true, allowVirtualWanTraffic: false, erRouteLearningStatus: 'captured',
    })
    topology.vnets[0].subnets[0].prefix = '10.254.255.0/28'
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(({ topology, language, preview }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology, sampleId: '' }))
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      window.__AZNET_METRICS__ = { counts: {}, durations: {} }
    }, { topology, language, preview })
    const reviewRequests: string[] = []
    page.on('request', request => {
      if (/BestPracticeReview|best-practice-review/.test(request.url())) reviewRequests.push(request.url())
    })
    await page.goto('/?mode=full')
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    expect(reviewRequests).toEqual([])
    const before = await saved(page)
    const metrics = await page.evaluate(() => ({ ...window.__AZNET_METRICS__!.counts }))
    await open(page, language, preview)
    expect(reviewRequests.length).toBeGreaterThan(0)
    const dialog = page.getByTestId('best-practice-review')
    const close = () => dialog.getByRole('button', { name: language === 'ja' ? '閉じる' : 'Close', exact: true })
    await expect(dialog.locator('[data-review-state="review"] [data-review-rule="er-transit"]')).toHaveCount(1)
    await expect(dialog.locator('[data-review-state="deviation"] [data-review-rule="er-transit"]')).toHaveCount(0)
    await expect(dialog.locator('[data-review-state="not-assessed"]')).toContainText(language === 'ja' ? '運用検証' : 'operational validation')
    expect(await saved(page)).toEqual(before)
    const group = dialog.locator('[data-review-state="review"] [data-review-rule="er-transit"]')
    await group.locator('summary').click()
    await expect(group).toContainText(language === 'ja' ? '受信制御は ACL' : 'Receive controls are not ACLs')
    await expect(group.locator('a[href*="/blob/c940df"]')).toHaveCount(2)
    const item = group.locator('[data-review-id="er-transit:gateway"]')
    await item.getByRole('combobox').selectOption('exception')
    await item.getByRole('textbox').fill('Intentional transit reviewed')
    expect((await new AxeBuilder({ page }).include('[data-testid="best-practice-review"]').analyze()).violations).toEqual([])
    expect(await dialog.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return bounds.left >= 0 && bounds.right <= innerWidth && element.scrollWidth <= element.clientWidth
    })).toBe(true)
    await item.getByRole('button', { name: language === 'ja' ? 'レビューの判断を保存' : 'Save review decision', exact: true }).click()
    const acknowledged = dialog.locator('[data-review-state="acknowledged"] [data-review-rule="er-transit"]')
    await expect(acknowledged.locator('summary')).toContainText('(1)')
    await acknowledged.locator('summary').click()
    await expect(acknowledged).toContainText('Intentional transit reviewed')
    await expect.poll(async () => (await saved(page)).bestPracticeAcknowledgements?.length).toBe(1)
    expect((await saved(page)).warningAcknowledgements).toEqual(before.warningAcknowledgements)
    const after = await page.evaluate(() => ({ ...window.__AZNET_METRICS__!.counts }))
    for (const kind of ['simulation', 'diagnostics', 'connectivity', 'trace']) expect(after[kind]).toBe(metrics[kind])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    if (preview) await expect(page.locator('.presentation-group > summary').filter({ hasText: language === 'ja' ? /^確認$/ : /^Checks$/ })).toBeFocused()
    else await expect(page.getByTestId('best-practice-open')).toBeFocused()
    await page.reload()
    await open(page, language, preview)
    await expect(dialog.locator('[data-review-state="acknowledged"] [data-review-rule="er-transit"]')).toHaveCount(1)
    await close().click()
    const persisted = await saved(page)
    persisted.vnets[0].x = 123
    persisted.vnets[0].name = 'Renamed network'
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'review-reopen.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(persisted)),
    })
    await open(page, language, preview)
    await expect(dialog.locator('[data-review-state="acknowledged"] [data-review-rule="er-transit"]')).toHaveCount(1)
    await close().click()
    persisted.vnets[0].gateways[0].allowVirtualWanTraffic = true
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'review-change.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(persisted)),
    })
    await open(page, language, preview)
    await expect(dialog.locator('[data-review-state="acknowledged"]')).toHaveCount(0)
    await expect(dialog.getByTestId('best-practice-stale')).toBeVisible()
    const current = dialog.locator('[data-review-state="review"] [data-review-rule="er-transit"]')
    await current.locator('summary').click()
    await current.getByRole('button', { name: language === 'ja' ? '対象リソースを開く' : 'Open affected resource' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.aznet-inspector-window')).toBeVisible()
  })
}

test('large repeated review is bounded and unknowns cannot be acknowledged', async ({ page }) => {
  const topology = dualExpressRouteTopology()
  for (let index = 1; index < 100; index++) {
    topology.vnets[0].gateways.push({ ...topology.vnets[0].gateways[0], id: `gateway-${index}` })
    topology.erLinks.push({ ...topology.erLinks[0], id: `link-${index}`, targetId: `gateway-${index}` })
  }
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', 'false')
    localStorage.setItem('vwan-visual-topology:language:v1', 'en')
  }, topology)
  await page.goto('/?mode=full')
  await open(page, 'en', false)
  const dialog = page.getByTestId('best-practice-review')
  await expect(dialog.locator('[data-review-rule]')).toHaveCount(4)
  const unknown = dialog.locator('[data-review-state="not-assessed"] [data-review-rule="er-transit"]')
  await expect(unknown.locator('summary')).toContainText('(100)')
  await unknown.locator('summary').click()
  await expect(unknown.locator('[data-review-id]')).toHaveCount(25)
  await expect(unknown.getByRole('button', { name: 'Save review decision' })).toHaveCount(0)
  await unknown.getByRole('button', { name: 'Show next 25 resources' }).click()
  await expect(unknown.locator('[data-review-id]')).toHaveCount(50)
})

test('review-only decisions and history preserve submitted packet evidence; real edit history stays stale', async ({ page }) => {
  const topology: AzNetTopology = JSON.parse(await readFile('public/docs/samples/azure-net/minimal-peering-route-override.json', 'utf8'))
  const er = dualExpressRouteTopology()
  topology.vnets[0].gateways = er.vnets[0].gateways
  Object.assign(topology.vnets[0].gateways[0], { allowRemoteVnetTraffic: true, allowVirtualWanTraffic: false, erRouteLearningStatus: 'captured' })
  topology.vnets[0].subnets.push({ id: 'gateway-subnet', name: 'GatewaySubnet', prefix: '10.40.255.0/27' })
  topology.erLocations = er.erLocations
  topology.erLinks = er.erLinks.filter(link => link.targetKind === 'vnet-gateway')
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', 'false')
    localStorage.setItem('vwan-visual-topology:language:v1', 'en')
  }, topology)
  await page.goto('/?mode=full')
  const panel = await openPacketTrace(page, 'en', false)
  await panel.getByLabel('Packet source', { exact: true }).selectOption('subnet:vnet-a:sub-a')
  await panel.getByLabel('Packet destination', { exact: true }).selectOption('subnet:vnet-b:sub-b')
  await setExactTraffic(panel)
  await panel.getByRole('button', { name: 'Run', exact: true }).click()
  const result = panel.getByTestId('packet-flow-result')
  await expect(result).toBeVisible()
  const id = await result.getAttribute('data-result-id')
  const evidence = await result.textContent()
  const assertCurrent = async () => {
    await expect(result).toHaveAttribute('data-result-id', id!)
    await expect(result).toHaveText(evidence!)
  }
  const history = async (direction: 'Undo' | 'Redo') => {
    await page.getByTitle(direction, { exact: true }).click()
  }
  const decide = async (remove: boolean) => {
    await closePacketTrace(page)
    await open(page, 'en', false)
    const dialog = page.getByTestId('best-practice-review')
    const group = dialog.locator(`[data-review-state="${remove ? 'acknowledged' : 'review'}"] [data-review-rule="er-transit"]`)
    await group.locator('summary').click()
    await group.getByRole('button', { name: remove ? 'Restore attention' : 'Save review decision', exact: true }).click()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await openPacketTrace(page, 'en', false)
  }
  await decide(false)
  await assertCurrent()
  await history('Undo')
  await assertCurrent()
  await history('Redo')
  await assertCurrent()
  await decide(true)
  await assertCurrent()
  await history('Undo')
  await assertCurrent()
  await history('Redo')
  await assertCurrent()

  await closePacketTrace(page)
  const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
  if (!await tools.isVisible()) await page.getByTitle('Workspace controls', { exact: true }).click()
  await tools.getByRole('searchbox', { name: 'Search workspace controls', exact: true }).fill('VNet')
  await tools.getByRole('button', { name: '+ VNet', exact: true }).click()
  await expect.poll(async () => (await saved(page)).vnets.length).toBe(3)
  await openPacketTrace(page, 'en', false)
  await expect(result).toHaveCount(0)
  await history('Undo')
  await expect.poll(async () => (await saved(page)).vnets.length).toBe(2)
  await expect(result).toHaveCount(0)
  await history('Redo')
  await expect.poll(async () => (await saved(page)).vnets.length).toBe(3)
  await expect(result).toHaveCount(0)
  await expect(panel.getByRole('status')).toContainText('The topology or probe changed. Run the probe again for current evidence.')
})
