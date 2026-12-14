import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { mixedSpokeGroupingTopology, siteGroupingTopology } from '../tests/fixtures/spoke-grouping'
import { downloadTopologyCopy, openWorkspaceActions } from './document-action-helpers'
import type { AzNetTopology } from '../src/azure-net/model'

for (const provider of ['classic', 'vwan', 'sites'] as const) for (const preview of [true, false]) {
  test(`${provider} ${preview ? 'new' : 'legacy'}: collapsed groups drag all members durably without expanding`, async ({ page }) => {
    const topology = provider === 'sites' ? siteGroupingTopology() : mixedSpokeGroupingTopology(provider)
    const nodes = provider === 'sites' ? topology.sites : topology.vnets
    for (const [index, node] of nodes.entries()) Object.assign(node, { x: 100 + index * 330, y: 180 })
    await page.addInitScript(preview => {
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('aznet-spoke-grouping:v1', 'true')
    }, preview)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mode=full')
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'drag-groups.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    const group = page.getByTestId(provider === 'sites' ? 'site-presentation-group' : 'spoke-presentation-group')
    const frame = group.locator('[data-group-layer="front"]')
    const svg = page.getByTestId('aznet-diagram-svg')
    await expect(group).toHaveAttribute('data-member-count', '3')
    const stored = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
    const original = await stored()
    const transform = await group.getAttribute('transform')
    const regroup = page.getByRole('button', { name: 'Regroup spokes and sites', exact: true })
    await expect(regroup).toHaveAttribute('title', /Visually aggregate sites and VNets that have the same connectivity pattern/)
    await page.getByRole('combobox', { name: 'Canvas zoom', exact: true }).selectOption('1.25')
    const viewBox = await svg.getAttribute('viewBox')

    for (const cancel of ['Escape', 'pointercancel', 'lostpointercapture']) {
      const box = (await frame.boundingBox())!
      await page.mouse.move(box.x + 30, box.y + 15)
      await page.mouse.down()
      await page.mouse.move(box.x + 90, box.y + 55, { steps: 4 })
      await expect(group).not.toHaveAttribute('transform', transform!)
      if (cancel === 'Escape') await page.keyboard.press('Escape')
      else await frame.dispatchEvent(cancel, { pointerId: 1 })
      await page.mouse.up()
      await expect(group).toHaveAttribute('transform', transform!)
      expect(await stored()).toEqual(original)
    }

    const paths = () => svg.locator('.aznet-edge-path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))
    const beforePaths = await paths()
    const box = (await frame.boundingBox())!
    const canvas = (await svg.boundingBox())!
    const units = viewBox!.split(' ').map(Number)
    const dx = Math.round(80 * units[2] / canvas.width)
    const dy = Math.round(60 * units[3] / canvas.height)
    await page.mouse.move(box.x + 30, box.y + 15)
    await page.mouse.down()
    await page.mouse.move(box.x + 110, box.y + 75, { steps: 5 })
    await expect(group).not.toHaveAttribute('transform', transform!)
    expect(await stored()).toEqual(original)
    expect(await paths()).not.toEqual(beforePaths)
    await page.mouse.up()
    await expect(group).toHaveAttribute('data-member-count', '3')
    await expect(svg).toHaveAttribute('viewBox', viewBox!)
    const expected = structuredClone(original)
    const movedNodes = provider === 'sites' ? expected.sites : expected.vnets
    for (const node of movedNodes.slice(0, 3)) Object.assign(node, { x: node.x! + dx, y: node.y! + dy })
    await expect.poll(stored).toEqual(expected)

    // One undo restores every member, not only the collapsed representative.
    await page.getByRole('button', { name: preview ? 'Undo' : '↶ Undo', exact: true }).click()
    await expect.poll(stored).toEqual(original)
    await page.getByRole('button', { name: preview ? 'Redo' : '↷ Redo', exact: true }).click()
    await expect.poll(stored).toEqual(expected)
    await page.reload()
    await expect(group).toHaveAttribute('transform', `translate(${100 + dx},${180 + dy})`)
    await group.focus()
    await page.keyboard.press('Enter')
    await expect(group).toHaveCount(0)
    for (const node of movedNodes.slice(0, 3)) {
      const member = page.getByTestId(`aznet-${provider === 'sites' ? 'site' : 'vnet'}-${node.id}`)
      const memberFrame = member.locator('.network-node-frame')
      await expect(memberFrame).toHaveAttribute('x', String(node.x))
      await expect(memberFrame).toHaveAttribute('y', String(node.y))
    }
    await regroup.click()
    await expect(group).toHaveAttribute('data-member-count', '3')
    await group.click()
    await expect(group).toHaveCount(0)
    expect(await stored()).toEqual(expected)
  })
}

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
    const topology = mixedSpokeGroupingTopology(provider === 'classic' ? 'classic' : 'vwan')
    await page.addInitScript(preview => localStorage.setItem('aznet-ui-preview:v1', String(preview)), preview)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mode=full')
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'synthetic-spokes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await expect(page.getByRole('tab', { name: topology.name, exact: true })).toHaveAttribute('aria-selected', 'true')
    const currentDocument = () => page.evaluate(() => {
      const { activeId } = JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!)
      return localStorage.getItem(`network-simulator:workspace-tab:v1:${activeId}:topology`)
    })
    const original = await currentDocument()
    await expect(page.getByTestId('spoke-presentation-group')).toHaveCount(0)
    await openWorkspaceActions(page)
    const menu = preview ? page.locator('.presentation-group').filter({ has: page.locator(':scope > summary', { hasText: /^View$/ }) })
      : page.locator('header.unified-topbar, header.aznet-topbar')
    if (preview) await menu.locator(':scope > summary').click()
    await menu.getByRole('checkbox', { name: 'Group equivalent spokes and sites', exact: true }).check()
    if (preview) await page.keyboard.press('Escape')
    const group = page.getByRole('button', { name: /^Expand 3 equivalent spokes/ })
    await expect(group).toBeVisible()
    await expect(page.getByTestId('spoke-presentation-group')).toHaveCount(1)
    await expect(group.locator('[data-group-layer="back"]')).toHaveCount(2)
    await expect(group.locator('.node-icon.spoke image')).toHaveCount(1)
    await expect(group).toContainText('Workload 0')
    await expect(group).toContainText('Workload 1')
    expect(await currentDocument()).toBe(original)
    expect((await new AxeBuilder({ page }).include('[data-testid="spoke-presentation-group"]').analyze()).violations).toEqual([])
    for (const key of ['Enter', 'Space', 'Enter']) {
      await group.focus()
      await page.keyboard.press(key)
      await expect(page.getByTestId('spoke-presentation-group')).toHaveCount(0)
      const member = page.getByTestId('aznet-select-vnet-spoke-1')
      await expect(member).toBeVisible()
      await member.focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Group with similar spokes', exact: true }).click()
      await expect(group).toBeVisible()
      await expect(group).toBeFocused()
    }
    await group.click()
    await page.getByTestId('aznet-select-vnet-spoke-1').click()
    await page.getByRole('button', { name: 'Focus selected connections', exact: true }).click()
    await page.getByRole('button', { name: 'Regroup spokes and sites', exact: true }).click()
    await expect(group).toBeVisible()
    await group.click()
    await page.getByTestId('aznet-select-vnet-spoke-1').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Group with similar spokes', exact: true }).click()
    await expect(group).toBeVisible()
    await group.click()
    if (preview) await menu.locator(':scope > summary').click()
    const setting = menu.getByRole('checkbox', { name: 'Group equivalent spokes and sites', exact: true })
    await setting.uncheck()
    await expect(page.getByTestId('spoke-presentation-group')).toHaveCount(0)
    await setting.check()
    if (preview) await page.keyboard.press('Escape')
    await expect(group).toBeVisible()
    expect(await currentDocument()).toBe(original)
    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    const loaded = JSON.parse(await readFile((await (await download).path())!, 'utf8'))
    expect(loaded.vnets).toHaveLength(provider === 'classic' ? 7 : 5)
    expect(JSON.stringify(loaded)).not.toContain('presentation-group')
  })
}

for (const preview of [true, false]) {
  test(`sites ${preview ? 'new' : 'legacy'}: complete hybrid connectivity groups can be expanded and regrouped`, async ({ page }) => {
    const topology = siteGroupingTopology()
    await page.addInitScript(preview => {
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
      localStorage.setItem('aznet-spoke-grouping:v1', 'true')
    }, preview)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mode=full')
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'sites.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    const group = page.getByTestId('site-presentation-group')
    await expect(group).toHaveAttribute('data-member-count', '3')
    await expect(group.locator('[data-group-layer="back"]')).toHaveCount(2)
    await expect(group.locator('.node-icon.site')).toHaveCount(1)
    await expect(page.getByTestId('aznet-site-site-1')).toHaveCount(0)
    await expect(page.getByTestId('aznet-erlink-site-1-er-a')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).include('[data-testid="site-presentation-group"]').analyze()).violations).toEqual([])
    for (const key of ['Space', 'Enter', 'Space']) {
      await group.focus()
      await page.keyboard.press(key)
      await expect(group).toHaveCount(0)
      await expect(page.getByTestId('aznet-site-site-0')).toBeFocused()
      const member = page.getByTestId('aznet-site-site-1')
      await member.focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Group with similar sites', exact: true }).click()
      await expect(group).toBeVisible()
      await expect(group).toBeFocused()
    }
    await group.click()
    await page.getByTestId('aznet-site-site-1').click()
    await page.getByRole('button', { name: 'Regroup spokes and sites', exact: true }).click()
    await expect(group).toBeVisible()
    await group.click()
    await page.getByTestId('aznet-site-site-1').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Group with similar sites', exact: true }).click()
    await expect(group).toBeVisible()
    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    const loaded = JSON.parse(await readFile((await (await download).path())!, 'utf8'))
    expect(loaded.sites).toEqual(topology.sites)
    expect(loaded.erLinks).toEqual(topology.erLinks)
    expect(loaded.vpnConnections).toEqual(topology.vpnConnections)
  })
}

test('grouping keeps active traces and failed site members individually inspectable', async ({ page }) => {
  const topology = siteGroupingTopology()
  await page.addInitScript(() => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('aznet-spoke-grouping:v1', 'true')
  })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'hybrid-sites.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
  })
  const group = page.getByTestId('site-presentation-group')
  await expect(group).toHaveAttribute('data-member-count', '3')
  await group.click()
  const site = page.getByTestId('aznet-site-site-0')
  await site.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:spoke-0:spoke-0-subnet')
  await page.getByTestId('aznet-run-trace-btn').click()
  await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Regroup spokes and sites', exact: true })).toBeDisabled()
  await expect(group).toHaveCount(0)
  await expect(page.getByTestId('spoke-presentation-group')).toHaveCount(0)
  await expect(page.getByTestId('aznet-site-site-2')).toBeVisible()
  await page.getByRole('button', { name: /Clear highlights & icons/ }).click()
  await page.getByRole('button', { name: 'Regroup spokes and sites', exact: true }).click()
  await expect(group).toHaveAttribute('data-member-count', '3')
  await group.click()
  await site.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Simulate failure of on-premises site Branch 0', exact: true }).click()
  await page.getByRole('button', { name: 'Regroup spokes and sites', exact: true }).click()
  await expect(site).toHaveAttribute('data-simulated-failed', 'true')
  await expect(group).toHaveAttribute('data-member-count', '2')
})
