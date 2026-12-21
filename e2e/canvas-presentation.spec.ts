import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { waitForWorkspaceSample } from './workspace-storage-helpers'
import { example } from '../src/model'
import { sampleHybridVwanAndHubSpoke, sampleArsSdwanNvaCoexistence } from '../src/azure-net/samples'
import AxeBuilder from '@axe-core/playwright'
import { denseVisualizationTopology } from '../tests/fixtures/dense-visualization'
import { loadLanguage, translate } from '../src/messages'
import '../src/route-map-messages-ja'
import { composedNat } from '../tests/fixtures/composed-nat'
import { openPacketTrace, closePacketTrace, setExactTraffic } from './packet-trace-helpers'

for (const width of [1440, 921, 390]) {
  test(`packet summary stays readable above the canvas controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(topology => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, composedNat())
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, 'en', false)
    await panel.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'client-vm', 'client-nic', 'client-ip']))
    await panel.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'server-vm', 'server-nic', 'server-ip']))
    await setExactTraffic(panel)
    await panel.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
    await closePacketTrace(page)
    const summary = page.locator('.flow-canvas-summary')
    for (const maximized of [false, true]) {
      if (maximized) await page.getByRole('button', { name: 'Maximize canvas', exact: true }).click()
      await expect(summary).toContainText('Application delivery')
      const bounds = await summary.boundingBox()
      const controls = await page.getByRole('group', { name: 'Canvas controls', exact: true }).boundingBox()
      expect(bounds).not.toBeNull()
      expect(controls).not.toBeNull()
      expect(bounds!.y).toBeGreaterThanOrEqual(0)
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(controls!.y)
      expect(controls!.y + controls!.height).toBeLessThanOrEqual(900)
      expect(await summary.evaluate(element => {
        const nodes = [element.querySelector('strong')!, element.querySelector('p')!]
        return nodes.every(node => {
          const range = document.createRange()
          range.selectNodeContents(node)
          return [...range.getClientRects()].every(rect => {
            const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            return !!hit?.closest('.flow-canvas-summary')
          })
        })
      })).toBe(true)
      await expect(page.getByRole('button', { name: 'Reset view', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Fit view', exact: true })).toBeVisible()
    }
  })
}


for (const mode of ['full']) for (const width of [1366, 1024, 800, 390]) for (const language of ['en', 'ja']) {
  test(`${mode}: ${language} menu and zoom controls remain in the main-app viewport at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 })
    await page.addInitScript(({ mode, language, classic, native }) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem(mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1',
        JSON.stringify(mode === 'vwan' ? classic : { sampleId: '', topology: native }))
    }, { mode, language, classic: example, native: sampleHybridVwanAndHubSpoke })
    await page.goto(`/?mode=${mode}`)
    await expect(page.locator('.document-artifact-status')).toBeVisible()
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    const original = await page.evaluate(key => localStorage.getItem(key), key)
    for (const selector of ['header.unified-topbar, header.aznet-topbar', '.canvas-controls']) {
      const box = await page.locator(selector).boundingBox()
      expect(box).not.toBeNull()
      expect(box!.y).toBeGreaterThanOrEqual(0)
      expect(box!.y + box!.height).toBeLessThanOrEqual(768)
      expect(await page.locator(selector).evaluate(element => {
        const r = element.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return !!hit && element.contains(hit)
      })).toBe(true)
    }
    const canvas = await page.locator(mode === 'vwan' ? '.diagram-scroll' : '[data-testid="aznet-diagram-svg"]').boundingBox()
    expect(canvas!.height).toBeGreaterThan(100)
    if (mode === 'vwan' && width === 390) {
      const legend = page.locator('.legend')
      await legend.focus()
      await page.keyboard.press('End')
      await expect.poll(() => legend.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && scrollY === 0)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
  })
}

test('native manual zoom reaches the fitted dense overview without requiring Fit view', async ({ page }) => {
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, denseVisualizationTopology())
  await page.goto('/?mode=full')
  const zoom = page.getByRole('combobox', { name: 'Canvas zoom', exact: true })
  await expect(zoom).toBeVisible()
  const original = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const minimum = Math.min(...await zoom.locator('option').evaluateAll(options => options.map(option => Number((option as HTMLOptionElement).value))))
  expect(minimum).toBeLessThan(0.65)
  for (let i = 0; i < 8 && await page.getByRole('button', { name: 'Zoom out', exact: true }).isEnabled(); i++) {
    await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  }
  await expect(zoom).toHaveValue(String(minimum))
  await page.getByRole('button', { name: 'Fit view', exact: true }).click()
  await expect(zoom).toHaveValue(String(minimum))
  await page.getByRole('button', { name: 'Reset view', exact: true }).click()
  const svg = page.getByTestId('aznet-diagram-svg')
  await svg.focus()
  for (let i = 0; i < 6; i++) await page.keyboard.press('Control+-')
  await expect(zoom).toHaveValue(String(minimum))
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await zoom.selectOption(String(minimum))
  const box = await svg.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.wheel(0, 240)
  await expect(zoom).toHaveValue(String(minimum))
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
})

for (const mode of ['full']) for (const language of ['en', 'ja'] as const) {
  for (const [width, height] of [[1366, 768], [1920, 1080], [390, 844]]) {
    test(`${mode}: ${language} compact header preserves the document and reclaims usable canvas at ${width}px`, async ({ page }, info) => {
      await loadLanguage(language)
      const text = (message: string) => translate(language, message)
      await page.setViewportSize({ width, height })
      await page.addInitScript(({ mode, language, vwan, native }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
        localStorage.setItem(mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1',
          JSON.stringify(mode === 'vwan' ? vwan : { topology: native, sampleId: '' }))
      }, { mode, language, vwan: example, native: sampleHybridVwanAndHubSpoke })
      await page.goto(`/?mode=${mode}`)
      await expect(page.locator('.document-artifact-status')).toBeVisible()
      const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      const original = await page.evaluate(key => localStorage.getItem(key), key)
      const svg = page.locator(mode === 'vwan' ? 'svg.diagram' : '[data-testid="aznet-diagram-svg"]')
      const node = svg.locator(mode === 'vwan' ? 'g.hub-node[role="button"]' : '[data-testid^="aznet-select-vnet-"]').first()
      await node.click()
      const selection = await node.getAttribute('aria-pressed')
      await page.getByRole('combobox', { name: text('Canvas zoom'), exact: true }).selectOption('1.25')
      const bounds = () => page.evaluate(selector => {
        const r = document.querySelector(selector)!.getBoundingClientRect()
        const h = document.querySelector('header')!.getBoundingClientRect()
        return { headerHeight: h.height, x: r.x, y: r.y,
          width: Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)),
          height: Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) }
      }, mode === 'vwan' ? '.diagram-scroll' : '[data-testid="aznet-diagram-svg"]')
      const normal = await bounds()
      expect(normal.headerHeight).toBeLessThanOrEqual(width < 760 ? 160 : 56)
      if (width >= 1366) {
        const row = await page.locator('header').evaluate(header => {
          const controls = [...header.querySelectorAll('button, summary, .account-status-unavailable')]
            .filter(element => element.checkVisibility({ checkVisibilityCSS: true })
              && !element.closest('.workspace-tools-panel, .presentation-group-content'))
            .map(element => {
              const { left, right, top, bottom } = element.getBoundingClientRect()
              return { left, right, top, bottom }
            })
          return {
            tops: controls.map(control => Math.round(control.top)),
            contained: controls.every(control => control.left >= 0 && control.right <= innerWidth),
            overlaps: controls.some((control, index) => controls.slice(index + 1).some(other =>
              control.left < other.right && control.right > other.left && control.top < other.bottom && control.bottom > other.top)),
          }
        })
        expect(new Set(row.tops).size).toBe(1)
        expect(row.contained).toBe(true)
        expect(row.overlaps).toBe(false)
        await expect(page.getByTitle(text('Workspace controls'), { exact: true })).toHaveAccessibleName(text('Tools'))
        await expect(page.getByTestId('learning-status').locator('svg')).toBeVisible()
        await expect(page.getByTestId('learning-status')).not.toContainText(/belt|帯/)
        await info.attach('single-row-header', { body: await page.locator('header').screenshot(), contentType: 'image/png' })
      }
      await page.getByRole('button', { name: text('Maximize canvas'), exact: true }).click()
      const restore = page.getByRole('button', { name: text('Restore panels'), exact: true })
      await expect(restore.locator('.canvas-maximize-label')).toBeVisible()
      await expect(page.getByTestId('account-belt-status')).not.toBeVisible()
      await expect(page.locator('.document-artifact-status')).not.toBeVisible()
      await expect(page.locator('header.unified-topbar, header.aznet-topbar')).not.toBeVisible()
      const focused = await bounds()
      expect(focused.headerHeight).toBe(0)
      expect(focused.width * focused.height).toBeGreaterThan(normal.width * normal.height + width * 40)
      await page.keyboard.press('Control+s')
      const chooser = page.getByRole('dialog', { name: language === 'ja' ? '名前を付けて保存' : 'Save As', exact: true })
      await expect(chooser).toBeVisible()
      await chooser.getByRole('textbox', { name: language === 'ja' ? '名前' : 'Name', exact: true }).fill('Keep the pending save name')
      await restore.evaluate(button => (button as HTMLButtonElement).click())
      await expect(page.locator('header.unified-topbar, header.aznet-topbar')).toBeVisible()
      await expect(page.getByTestId('account-belt-status')).toBeVisible()
      await expect(page.locator('.document-artifact-status')).toBeVisible()
      await expect(chooser).toBeVisible()
      await expect(chooser.getByRole('textbox', { name: language === 'ja' ? '名前' : 'Name', exact: true })).toHaveValue('Keep the pending save name')
      await page.keyboard.press('Escape')
      await expect(chooser).toHaveCount(0)
      await expect(page.getByRole('combobox', { name: text('Canvas zoom'), exact: true })).toHaveValue('1.25')
      expect(await node.getAttribute('aria-pressed')).toBe(selection)
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await info.attach('usable-canvas-bounds', { body: JSON.stringify({ mode, language, width, height, normal, focused }), contentType: 'application/json' })
    })
  }
}

for (const mode of ['full']) for (const language of ['en', 'ja'] as const) {
  test(`${mode}: ${language} connection focus preserves inspection, failures and the saved design`, async ({ page }, info) => {
    await loadLanguage(language)
    const text = (message: string, ...values: unknown[]) => translate(language, message, ...values)
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, { topology: denseVisualizationTopology(2), language })
    await page.goto(`/?mode=${mode}`)
    await expect(page.getByTestId('ui-preview-toggle')).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-theme', language === 'ja' ? 'dark' : 'light')
    const svg = page.getByTestId('aznet-diagram-svg')
    const focus = page.getByRole('button', { name: text('Focus selected connections'), exact: true })
    await expect(focus).toBeDisabled()
    await page.getByRole('button', { name: text('Fit view'), exact: true }).click()
    const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const geometry = () => svg.locator('.aznet-edge-path').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')))
    const paths = await geometry()
    const labels = await svg.locator('text').allTextContents()
    const viewBox = await svg.getAttribute('viewBox')
    await page.getByTestId('aznet-select-vnet-hub-0').focus()
    await page.keyboard.press('Enter')
    await focus.click()
    const dimmed = svg.locator('[data-connection-dimmed="true"]')
    expect(await dimmed.count()).toBeGreaterThan(0)
    const total = await svg.locator('[data-canvas-connection-id]').count()
    const count = await dimmed.count()
    await expect(page.getByTestId('connection-focus-status')).toContainText(
      text('Focus: {0}. {1} rendered connections: {2} emphasized, {3} dimmed, 0 hidden.', 'Regional hub 1', total, total - count, count))
    await expect(page.getByTestId('aznet-erlink-er-site-0')).not.toHaveAttribute('data-connection-dimmed')
    expect(await svg.locator('text').allTextContents()).toEqual(labels)
    const link = dimmed.first()
    const linkId = await link.getAttribute('data-testid')
    await link.focus()
    await expect(link.locator('> .aznet-edge-path')).toHaveCSS('opacity', '1')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId(linkId!)).toHaveAttribute('aria-pressed', 'true')
    const marker = svg.locator('.policy-marker[data-router-id="ars-0"][data-direction="inbound"]').first()
    await marker.focus()
    await page.keyboard.press('Enter')
    const policy = page.getByRole('dialog', { name: text('Route maps · {0}', 'Route Server 1'), exact: true })
    await expect(policy).toBeVisible()
    await expect(policy.getByRole('combobox', { name: text('Route map connection'), exact: true })).toHaveValue('nva:nva-0-0')
    await expect(policy.getByRole('combobox', { name: text('Inbound route map'), exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(policy).toHaveCount(0)
    if (mode === 'hub-spoke' && language === 'en') {
      await page.getByTestId(linkId!).focus()
      await page.keyboard.press('Enter')
      await focus.click()
      await expect(page.getByTestId(linkId!)).not.toHaveAttribute('data-connection-dimmed')
      expect(await dimmed.count()).toBeGreaterThan(0)
    }
    if (mode === 'full' && language === 'en') {
      await page.getByTestId('aznet-erloc-location-1').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Simulate failure of ER location ER location 2', exact: true }).click()
      await expect(page.getByTestId('active-faults')).toBeVisible()
      await expect(page.getByTestId('aznet-erlink-er-site-1')).not.toHaveAttribute('data-connection-dimmed')
    }
    expect((await new AxeBuilder({ page }).include('[data-testid="aznet-canvas-shell"]').analyze()).violations).toEqual([])
    await info.attach('connection-focus', { body: await page.screenshot({ path: info.outputPath('connection-focus.png') }), contentType: 'image/png' })
    await page.getByRole('button', { name: text('Restore all connections'), exact: true }).click()
    await expect(dimmed).toHaveCount(0)
    await expect(page.getByTestId('connection-focus-status')).toHaveCount(0)
    expect(await geometry()).toEqual(paths)
    await expect(svg).toHaveAttribute('viewBox', viewBox!)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('connection focus never dims existing engine path highlights or changes the inspected pair', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
  await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
  await page.getByTestId('aznet-subnet-sub-data-db').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-data:sub-data-db')
  await page.getByTestId('aznet-trace-dest-select').selectOption('site:site-munich-hq:172.16.10.0/24')
  await page.getByTestId('aznet-run-trace-btn').click()
  await page.getByText('All route evidence', { exact: true }).click()
  const forward = await page.getByTestId('aznet-forward-hops').textContent()
  const reverse = await page.getByTestId('aznet-reverse-hops').textContent()
  const svg = page.getByTestId('aznet-diagram-svg')
  const highlighted = svg.locator('.aznet-edge-path[stroke="var(--forward)"], .aznet-edge-path[stroke="var(--return)"]')
  expect(await highlighted.count()).toBeGreaterThan(0)
  await page.getByTestId('aznet-select-vnet-vnet-spoke-app').focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Focus selected connections', exact: true }).focus()
  await page.keyboard.press('Enter')
  expect(await highlighted.evaluateAll((paths) => paths.some((path) => path.closest('[data-connection-dimmed="true"]')))).toBe(false)
  await page.getByRole('button', { name: 'Restore all connections', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-forward-hops')).toHaveText(forward!)
  await expect(page.getByTestId('aznet-reverse-hops')).toHaveText(reverse!)
})

for (const mode of ['full']) {
  test(`${mode}: canvas keyboard and anchored wheel zoom share bounds without changing topology`, async ({ page }) => {
    test.slow()
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/?mode=${mode}&sample=${mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'}`)
    await waitForWorkspaceSample(page, mode === 'vwan' ? 'vwan' : 'azure-net', mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr')
    const svg = page.locator(mode === 'vwan' ? 'svg.diagram' : '[data-testid="aznet-diagram-svg"]')
    const zoom = page.getByLabel('Canvas zoom', { exact: true })
    const storageKey = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).not.toBeNull()
    const original = await page.evaluate((key) => localStorage.getItem(key), storageKey)
    await svg.focus()
    await page.keyboard.press('Control+=')
    await expect(zoom).toHaveValue(mode === 'vwan' ? '1.25' : '1.15')
    await page.keyboard.press('Control+-')
    await expect(zoom).toHaveValue('1')
    for (const [key, code] of [['+', 'NumpadAdd'], ['-', 'NumpadSubtract'], ['+', 'Equal'], ['_', 'Minus']]) {
      const before = Number(await zoom.inputValue())
      await svg.evaluate((element, { key, code }) => element.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: true, shiftKey: code === 'Equal' || code === 'Minus', bubbles: true, cancelable: true })), { key, code })
      await expect.poll(async () => Number(await zoom.inputValue())).toBeCloseTo(before + (key === '+' ? 1 : -1) * (mode === 'vwan' ? 0.25 : 0.15), 4)
    }

    await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    const viewport = await svg.evaluate((element) => {
      const rect = element.getBoundingClientRect(), parent = element.parentElement!.getBoundingClientRect()
      return { x: Math.round(Math.max(rect.left, parent.left) + Math.min(rect.width, parent.width) * 0.7),
        y: Math.round(Math.max(rect.top, parent.top) + Math.min(rect.height, parent.height) * 0.4) }
    })
    const worldPoint = () => svg.evaluate((element, point) => {
      const matrix = (element as SVGSVGElement).getScreenCTM()!
      const world = new DOMPoint(point.x, point.y).matrixTransform(matrix.inverse())
      return { x: world.x, y: world.y }
    }, viewport)
    const before = await worldPoint()
    await page.mouse.move(viewport.x, viewport.y)
    await page.mouse.wheel(0, -100)
    await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(1)
    await expect.poll(async () => {
      const after = await worldPoint()
      return Math.hypot(after.x - before.x, after.y - before.y)
    }).toBeLessThan(0.1)
    const wheelZoom = Number(await zoom.inputValue())
    await svg.evaluate((element, point) => element.dispatchEvent(new WheelEvent('wheel', { deltaY: 0.5, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true })), viewport)
    await expect.poll(async () => Number(await zoom.inputValue())).toBeLessThan(wheelZoom)
    await svg.evaluate((element, point) => element.dispatchEvent(new WheelEvent('wheel', { deltaY: -3, deltaMode: 1, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true })), viewport)
    await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(wheelZoom)
    const pannedFrom = await svg.getAttribute('viewBox')
    const bounds = (await svg.boundingBox())!
    await page.mouse.move(bounds.x + 4, bounds.y + 4)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 44, bounds.y + 24, { steps: 4 })
    await page.mouse.up()
    await expect(svg).not.toHaveAttribute('viewBox', pannedFrom!)
    for (const [key, bound] of [['=', mode === 'vwan' ? '1.5' : '1.6'], ['-', mode === 'vwan' ? '0.75' : '0.65']]) {
      await svg.focus()
      for (let index = 0; index < 12; index++) await page.keyboard.press(`Control+${key}`)
      await expect(zoom).toHaveValue(bound)
    }
    await page.getByRole('button', { name: 'Reset view', exact: true }).click()
    await expect(zoom).toHaveValue('1')
    await expect(svg).toHaveAttribute('viewBox', /^0 0 /)

    await openWorkspaceMenu(page, 'Learn')
    await page.getByRole('button', { name: 'Sample topologies', exact: true }).click()
    const search = page.getByRole('searchbox', { name: 'Search samples', exact: true })
    const handled = await search.evaluate((element) => {
      const event = new KeyboardEvent('keydown', { key: '+', ctrlKey: true, bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(handled).toBe(false)
    await search.hover()
    await page.mouse.wheel(0, -100)
    await expect(zoom).toHaveValue('1')
    await page.keyboard.press('Escape')
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(original)
    const node = page.locator(mode === 'vwan' ? '.spoke-node' : '[data-testid^="aznet-select-vnet-"]').first()
    await node.focus()
    await page.keyboard.press('Control+=')
    await expect(zoom).toHaveValue(mode === 'vwan' ? '1.25' : '1.15')
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menu').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(node).toBeFocused()
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(original)
  })
}

for (const mode of ['full']) {
  test(`${mode}: keyboard navigation keeps scrolling context-menu actions visible`, async ({ page }, testInfo) => {
    if (mode === 'full') await page.addInitScript(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
    await page.setViewportSize({ width: 390, height: 320 })
    await page.goto(`/?mode=${mode}&sample=${mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr'}`)
    await waitForWorkspaceSample(page, mode === 'vwan' ? 'vwan' : 'azure-net', mode === 'vwan' ? 'hub-routing-preferences' : 'hub-spoke-firewall-udr')
    const topologyKey = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), topologyKey)).not.toBeNull()
    const original = await page.evaluate((key) => localStorage.getItem(key), topologyKey)
    const node = page.locator(mode === 'vwan' ? '.spoke-node' : '[data-testid^="aznet-select-vnet-"]').first()
    await node.focus()
    await page.keyboard.press('Shift+F10')
    const menu = page.getByRole('menu').first()
    await expect(menu).toBeVisible()
    expect(await menu.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
    for (const key of ['End', 'ArrowUp', 'Home', 'ArrowDown']) {
      await page.keyboard.press(key)
      const visibleFocus = await menu.evaluate((element) => {
        const focused = document.activeElement
        if (!focused || !element.contains(focused)) return false
        const item = focused.getBoundingClientRect(), bounds = element.getBoundingClientRect()
        return item.top >= bounds.top && item.bottom <= bounds.bottom
      })
      expect(visibleFocus).toBe(true)
      if (key === 'End') await page.screenshot({ path: testInfo.outputPath(`${mode}-keyboard-menu.png`) })
    }
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(node).toBeFocused()
    expect(await page.evaluate((key) => localStorage.getItem(key), topologyKey)).toBe(original)
  })
}

for (const mode of ['full']) {
  test(`${mode} keeps long node headers inside shared badges and label bounds`, async ({ page }, testInfo) => {
    const topology = mode === 'vwan' ? structuredClone(example) : structuredClone(sampleHybridVwanAndHubSpoke)
    const nodes = 'hubs' in topology ? [...topology.hubs, ...topology.spokes, ...topology.sites, ...(topology.erLocations ?? [])] :
      [...topology.vnets, ...topology.vwanHubs, ...topology.sites, ...topology.erLocations]
    for (const node of nodes) node.name = 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW' + ' 長い名前'
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/?mode=${mode}`)
    const svg = page.locator(mode === 'vwan' ? 'svg.diagram' : '[data-testid="aznet-diagram-svg"]')
    await expect(svg.locator('.network-node-badge').first()).toBeVisible()
    const original = await page.evaluate((key) => localStorage.getItem(key), key)
    await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    const labels = svg.locator('.network-node-label')
    expect(await labels.count()).toBeGreaterThan(5)
    expect(await labels.evaluateAll((elements) => elements.filter((element) => {
      const text = element.querySelector('text')!
      const clip = element.querySelector('clipPath rect') as SVGRectElement
      return text.getComputedTextLength() > clip.width.baseVal.value + 1
    }).map((element) => element.textContent))).toEqual([])
    const nameLabel = labels.filter({ hasText: '長い名前' }).first()
    await expect(nameLabel.locator('text')).toContainText('…')
    expect(await nameLabel.locator('title').textContent()).toContain('長い名前')
    for (const theme of ['light', 'dark']) {
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Theme', { exact: true }).selectOption(theme)
      await page.keyboard.press('Escape')
      await page.screenshot({ path: testInfo.outputPath(`${mode}-${theme}-node-labels.png`), fullPage: true })
    }
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
  })
}

test('wrapped device badges expose every appliance and disabled ARS without covering subnets', async ({ page }) => {
  const topology = structuredClone(sampleArsSdwanNvaCoexistence)
  const hub = topology.vnets.find((vnet) => vnet.routeServer)!
  hub.routeServer!.enabled = false
  const appliance = hub.appliances[0]
  hub.appliances = Array.from({ length: 7 }, (_, index) => ({ ...appliance, id: `badge-nva-${index}`, name: `Device ${index}`, privateIp: `10.0.2.${index + 10}` }))
  for (const connection of topology.vpnConnections) {
    if (connection.targetKind === 'appliance' && connection.targetId === appliance.id) connection.targetId = hub.appliances[0].id
  }
  hub.routeServer!.peerApplianceIds = []
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  const card = page.getByTestId(`aznet-vnet-${hub.id}`)
  const chips = card.locator('.network-device-chip')
  await expect(chips).toHaveCount(hub.gateways.length + 8)
  await expect(page.getByTestId(`aznet-chip-${hub.routeServer!.id}`)).toHaveAttribute('data-disabled', 'true')
  const geometry = await card.evaluate((node) => {
    const frame = node.querySelector('.network-node-frame')!.getBoundingClientRect()
    const badges = [...node.querySelectorAll('.network-device-chip > g > rect')].map((badge) => badge.getBoundingClientRect())
    const subnets = [...node.querySelectorAll('[data-testid^="aznet-subnet-"] > rect')].map((row) => row.getBoundingClientRect())
    return {
      outside: badges.some((badge) => badge.left < frame.left || badge.right > frame.right || badge.bottom > frame.bottom),
      overlap: badges.some((badge) => subnets.some((row) => badge.top < row.bottom && badge.bottom > row.top)),
      rows: new Set(badges.map((badge) => badge.top)).size,
    }
  })
  expect(geometry.outside).toBe(false)
  expect(geometry.overlap).toBe(false)
  expect(geometry.rows).toBeGreaterThan(1)
  const last = page.getByTestId('aznet-chip-badge-nva-6')
  await last.focus()
  await expect(last).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Inspect Appliance Subnet Effective Routes', exact: true })).toBeVisible()
})

for (const mode of ['full']) {
  test(`${mode} shares canvas presets, restores its viewport and keeps presentation out of topology JSON`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    if (mode === 'vwan') {
      await page.addInitScript((topology) => {
        if (!localStorage.getItem('vwan-visual-topology:v1')) localStorage.setItem('vwan-visual-topology:v1', JSON.stringify(topology))
      }, { ...example, layout: { mode: 'layered', positions: { layered: { eu: { x: 420, y: 300 } } } } })
    }
    await page.goto(`/?mode=${mode}${mode === 'vwan' ? '' : '&sample=hub-spoke-firewall-udr'}`)
    if (mode !== 'vwan') await waitForWorkspaceSample(page, 'azure-net', 'hub-spoke-firewall-udr')
    await expect(page.getByRole('complementary', { name: 'Workspace controls' })).toBeVisible()
    await page.getByTitle('Workspace controls', { exact: true }).click()
    const shell = page.locator('.simulator-shell')
    const canvas = mode === 'vwan' ? page.locator('.canvas-stage') : page.getByTestId('aznet-canvas-shell')
    const svg = mode === 'vwan' ? page.locator('svg.diagram') : page.getByTestId('aznet-diagram-svg')
    const diagramViewport = mode === 'vwan' ? page.locator('.diagram-scroll') : svg
    const controls = page.getByRole('group', { name: 'Canvas controls', exact: true })
    const topologyKey = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), topologyKey)).not.toBeNull()
    const original = await page.evaluate((key) => localStorage.getItem(key), topologyKey)
    await expect(shell).toHaveAttribute('data-canvas-style', 'grid')
    await expect(svg.locator('[data-canvas-pattern="grid"] path')).toHaveCount(1)
    let bounds = (await canvas.boundingBox())!
    expect(bounds.x).toBe(0)
    expect(bounds.width).toBe(1440)
    await expect(controls).toBeVisible()
    await openWorkspaceMenu(page, 'View')
    await expect(page.getByLabel('Canvas style', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    const initialViewport = (await diagramViewport.boundingBox())!
    expect(initialViewport.y + initialViewport.height).toBeLessThanOrEqual((await controls.boundingBox())!.y)

    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect(page.getByLabel('Canvas zoom')).toHaveValue(mode === 'vwan' ? '1.25' : '1.15')
    const initialView = await svg.getAttribute('viewBox')
    bounds = (await canvas.boundingBox())!
    await page.mouse.move(bounds.x + bounds.width - 12, bounds.y + 12)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width - 70, bounds.y + 45, { steps: 4 })
    await page.mouse.up()
    await expect(svg).not.toHaveAttribute('viewBox', initialView!)
    await page.getByRole('button', { name: 'Reset view', exact: true }).click()
    await expect(page.getByLabel('Canvas zoom')).toHaveValue('1')
    await expect(svg).toHaveAttribute('viewBox', /^0 0 /)
    const originalPaths = await svg.locator(mode === 'vwan' ? '.network-link' : '.aznet-edge-path').evaluateAll((edges) => edges.map((edge) => edge.getAttribute('d')))
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Connection style', { exact: true }).selectOption(mode === 'vwan' ? 'straight' : 'curved')
    await page.keyboard.press('Escape')
    await expect.poll(() => svg.locator(mode === 'vwan' ? '.network-link' : '.aznet-edge-path').evaluateAll((edges) => edges.map((edge) => edge.getAttribute('d')))).not.toEqual(originalPaths)
    await expect(svg.locator('.node-icon image').first()).toBeVisible()
    await page.getByRole('button', { name: 'Fit view', exact: true }).click()
    const fittedBox = await svg.getAttribute('viewBox')
    await expect(svg).not.toHaveAttribute('viewBox', /^0 0 /)
    const fitErrors = await svg.evaluate((node) => {
      const svgBounds = node.getBoundingClientRect()
      return [...node.querySelectorAll<SVGGElement>('g[role="button"][data-testid]')]
        .filter((element) => /^(?:node-|aznet-(?:vnet|vwan-hub|erloc|site)-)/.test(element.dataset.testid ?? ''))
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.x < svgBounds.x - 1 || box.y < svgBounds.y - 1 ||
          box.right > svgBounds.right + 1 || box.bottom > svgBounds.bottom + 1).length
    })
    expect(fitErrors).toBe(0)
    expect(await page.evaluate((key) => localStorage.getItem(key), topologyKey)).toBe(original)
    await page.getByRole('button', { name: 'Reset view', exact: true }).click()
    await expect(svg).not.toHaveAttribute('viewBox', fittedBox!)
    await expect(svg).toHaveAttribute('viewBox', /^0 0 /)

    for (const theme of ['light', 'dark']) {
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Theme', { exact: true }).selectOption(theme)
      await page.keyboard.press('Escape')
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Canvas style', { exact: true }).selectOption('dots')
      await page.keyboard.press('Escape')
      await expect(svg.locator('[data-canvas-pattern="dots"] circle')).toHaveCount(1)
      await expect(canvas).toHaveCSS('border-radius', '12px')
      bounds = (await canvas.boundingBox())!
      expect(bounds.x).toBe(14)
      expect(bounds.width).toBe(1412)
      await page.screenshot({ path: testInfo.outputPath(`${mode}-${theme}-framed.png`), fullPage: true })
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Canvas style', { exact: true }).selectOption('grid')
      await page.keyboard.press('Escape')
      await expect(canvas).toHaveCSS('border-radius', '0px')
    }
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Canvas style', { exact: true }).selectOption('dots')
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(shell).toHaveAttribute('data-canvas-style', 'dots')
    await expect(page.getByLabel('Canvas style', { exact: true })).toHaveValue('dots')
    await expect(page.getByLabel('Connection style', { exact: true })).toHaveValue(mode === 'vwan' ? 'straight' : 'curved')
    expect(await page.evaluate((key) => localStorage.getItem(key), topologyKey)).toBe(original)
    await page.getByRole('button', { name: 'Maximize canvas', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Restore panels', exact: true })).toBeVisible()
    const tabHeight = (await page.locator('.workspace-tabs').boundingBox())!.height
    await expect(page.locator('header.unified-topbar, header.aznet-topbar')).not.toBeVisible()
    expect((await canvas.boundingBox())!.height + tabHeight).toBeGreaterThan(960)
    await page.setViewportSize({ width: 360, height: 800 })
    const controlBounds = (await controls.boundingBox())!
    expect(controlBounds.x).toBeGreaterThanOrEqual(0)
    expect(controlBounds.x + controlBounds.width).toBeLessThanOrEqual(360)
    const maximizeBounds = (await page.getByRole('button', { name: 'Restore panels', exact: true }).boundingBox())!
    expect(controlBounds.x + controlBounds.width).toBeLessThanOrEqual(maximizeBounds.x)
    const compactViewport = (await diagramViewport.boundingBox())!
    expect(compactViewport.y + compactViewport.height).toBeLessThanOrEqual(controlBounds.y)
    await page.getByRole('button', { name: 'Restore panels', exact: true }).click()
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Canvas style', { exact: true }).selectOption('grid')
    await page.keyboard.press('Escape')
    await expect(shell).toHaveAttribute('data-canvas-style', 'grid')
    await page.getByRole('button', { name: 'Maximize canvas', exact: true }).click()
    await page.getByRole('button', { name: 'Restore panels', exact: true }).click()
    await expect(page.getByRole('banner')).toBeVisible()
    await openWorkspaceMenu(page, 'View')
    await expect(page.getByLabel('Canvas style', { exact: true })).toBeVisible()
  })
}

test('Full Hybrid fits off-screen saved nodes and resets only layout in one undoable edit', async ({ page }) => {
  const topology = structuredClone(sampleHybridVwanAndHubSpoke)
  topology.vnets[0].x = 1800
  topology.vnets[0].y = 1200
  await page.addInitScript((value) => localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value })), topology)
  await page.goto('/?mode=full')
  const key = 'aznet-visual-topology:v1'
  const before = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).topology, key)
  await page.getByRole('button', { name: 'Fit view', exact: true }).click()
  const visible = await page.getByTestId('aznet-vnet-' + topology.vnets[0].id).boundingBox()
  const viewport = await page.getByTestId('aznet-diagram-svg').boundingBox()
  expect(visible!.x).toBeGreaterThanOrEqual(viewport!.x)
  expect(visible!.y + visible!.height).toBeLessThanOrEqual(viewport!.y + viewport!.height)
  await page.getByRole('button', { name: 'Reset layout', exact: true }).click()
  const expected = structuredClone(before)
  for (const node of [...expected.vnets, ...expected.vwanHubs, ...expected.erLocations, ...expected.sites]) {
    delete node.x; delete node.y
  }
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).topology, key)).toEqual(expected)
  await page.getByTitle('Undo', { exact: true }).click()
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).topology, key)).toEqual(before)
})
