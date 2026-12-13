import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { nativeSpokeGroupingTopology, mixedSpokeGroupingTopology } from '../tests/fixtures/spoke-grouping'
import { downloadTopologyCopy, openWorkspaceActions } from './document-action-helpers'

for (const mode of ['full'] as const) {
  test(`${mode}: rejected files show a visible error outside collapsed menus and preserve the design`, async ({ page }) => {
    await page.goto(`/?mode=${mode}`)
    await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    const originalTabs = await page.getByRole('tab').allTextContents()
    await page.getByRole('button', { name: 'Maximize canvas', exact: true }).click()
    const input = page.locator('input[data-desktop-import]')
    await input.setInputFiles({ name: 'malformed.json', mimeType: 'application/json', buffer: Buffer.from('{') })
    const error = page.locator('.workspace-import-notice')
    await expect(error).toBeVisible()
    await expect(error).toContainText('Invalid JSON')
    expect(await page.getByRole('tab').allTextContents()).toEqual(originalTabs)
    await error.getByRole('button', { name: 'Dismiss', exact: true }).click()
    const invalid = { ...mixedSpokeGroupingTopology('classic'), version: 999 }
    await input.setInputFiles({ name: 'invalid-cidr.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid)) })
    await expect(error).toBeVisible()
    await expect(error).toContainText('Import rejected')
    expect(await page.getByRole('tab').allTextContents()).toEqual(originalTabs)
  })
}

for (const provider of ['classic', 'mixed-vwan'] as const) for (const preview of [true, false]) {
  test(`${provider} ${preview ? 'new' : 'legacy'}: View groups equivalent spokes without changing native JSON`, async ({ page }) => {
    const topology = provider === 'vwan' ? nativeSpokeGroupingTopology()
      : mixedSpokeGroupingTopology(provider === 'classic' ? 'classic' : 'vwan')
    await page.addInitScript(preview => localStorage.setItem('aznet-ui-preview:v1', String(preview)), preview)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/?mode=${provider === 'vwan' ? 'vwan' : 'full'}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'synthetic-spokes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await expect(page.getByRole('tab', { name: topology.name, exact: true })).toHaveAttribute('aria-selected', 'true')
    const currentDocument = () => page.evaluate(() => {
      const { activeId } = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!)
      return localStorage.getItem(`network-simulator:workspace-tab:v1:${activeId}:topology`)
    })
    const original = await currentDocument()
    await expect(page.getByTestId('spoke-group-cloud')).toHaveCount(0)
    await openWorkspaceActions(page)
    const menu = preview ? page.locator('.presentation-group').filter({ has: page.locator(':scope > summary', { hasText: /^View$/ }) })
      : page.locator('header.unified-topbar, header.aznet-topbar')
    if (preview) await menu.locator(':scope > summary').click()
    await menu.getByRole('checkbox', { name: 'Group equivalent spokes', exact: true }).check()
    if (preview) await page.keyboard.press('Escape')
    const cloud = page.getByRole('button', { name: /^Expand 3 equivalent spokes/ })
    await expect(cloud).toBeVisible()
    await expect(page.getByTestId('spoke-group-cloud')).toHaveCount(1)
    await expect(cloud).toContainText('Workload 0')
    await expect(cloud).toContainText('Workload 1')
    expect(await currentDocument()).toBe(original)
    expect((await new AxeBuilder({ page }).include('[data-testid="spoke-group-cloud"]').analyze()).violations).toEqual([])
    await cloud.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('spoke-group-cloud')).toHaveCount(0)
    const member = provider === 'vwan' ? page.getByRole('button', { name: /^Select spoke Workload 1 / })
      : page.getByTestId('aznet-vnet-spoke-1')
    await expect(member).toBeVisible()
    expect(await currentDocument()).toBe(original)
    await page.getByRole('button', { name: 'Collapse spoke groups', exact: true }).click()
    await expect(cloud).toBeVisible()
    expect(await currentDocument()).toBe(original)
    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    const loaded = JSON.parse(await readFile((await (await download).path())!, 'utf8'))
    expect(provider === 'vwan' ? loaded.spokes : loaded.vnets).toHaveLength(provider === 'classic' ? 7 : 5)
    expect(JSON.stringify(loaded)).not.toContain('spoke-group')
    if (provider === 'vwan' && preview) {
      await cloud.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: /^Select spoke Workload 0 / }).focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
      await page.getByRole('combobox', { name: 'Destination node', exact: true }).selectOption('spoke:spoke-2')
      await page.getByRole('combobox', { name: 'Destination prefix', exact: true }).selectOption('10.3.0.0/24')
      await page.getByRole('button', { name: 'Show preferred path', exact: true }).click()
      await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
      await page.getByRole('button', { name: 'Collapse spoke groups', exact: true }).click()
      await expect(page.getByTestId('spoke-group-cloud')).toHaveCount(0)
      await expect(page.locator('.spoke-node')).toHaveCount(5)
      expect(await page.locator('.path-flow').count()).toBeGreaterThan(0)
      await page.getByRole('button', { name: 'Clear highlighting', exact: true }).click()
      await expect(page.getByTestId('spoke-group-cloud')).toHaveAttribute('data-member-count', '2')
      expect(await currentDocument()).toBe(original)
    }
  })
}
