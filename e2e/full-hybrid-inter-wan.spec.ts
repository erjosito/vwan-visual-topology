import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import { azInterWanFixture } from '../tests/fixtures/az-inter-wan'

async function open(page: Page, linked = true) {
  const topology = azInterWanFixture()
  if (!linked) topology.interWanVpns = []
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }
  }, topology)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
}

test('Full Hybrid inter-WAN link editing preserves configured line state, history and reload', async ({ page }) => {
  await open(page)
  const edge = page.getByTestId('aznet-interwan-original-tunnel')
  await expect(edge).toHaveAttribute('data-configured-enabled', 'true')
  await expect(edge.locator('> .aznet-edge-path')).toHaveCSS('stroke-dasharray', 'none')
  await edge.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure inter-WAN VPN', exact: true }).click()
  const editor = page.getByTestId('aznet-interwan-editor')
  await editor.getByLabel('B to A export prefixes').fill('')
  await editor.getByLabel('Enabled', { exact: true }).uncheck()
  await editor.getByRole('button', { name: 'Save inter-WAN VPN', exact: true }).click()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await expect(edge.locator('> .aznet-edge-path')).toHaveCSS('stroke-dasharray', '2px, 7px')
  await expect(edge).toContainText('OFF')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.interWanVpns)
  await expect.poll(saved).toMatchObject([{ enabled: false, bToA: [] }])
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'true')
  await page.getByRole('button', { name: /^(↷ )?Redo$/ }).click()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await page.reload()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await edge.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Delete inter-WAN VPN', exact: true }).click()
  await expect(edge).toHaveCount(0)
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await expect(edge).toHaveCount(1)
})

test('Full Hybrid creates a safe empty-export link from the original endpoint hub', async ({ page }) => {
  await open(page, false)
  const hub = page.getByTestId('aznet-vwanhub-a-edge')
  await hub.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Create inter-WAN VPN', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'b-edge', exact: true }).click()
  const editor = page.getByTestId('aznet-interwan-editor')
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel('A to B export prefixes')).toHaveValue('')
  await expect(editor.getByLabel('B to A export prefixes')).toHaveValue('')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.interWanVpns))
    .toMatchObject([{ aHubId: 'a-edge', bHubId: 'b-edge', aToB: [], bToA: [] }])
})

test('Full Hybrid endpoint deletion removes only its link, restores with Undo and localizes the editor', async ({ page }) => {
  await open(page)
  const edge = page.getByTestId('aznet-interwan-original-tunnel')
  const hub = page.getByTestId('aznet-vwanhub-a-edge')
  await hub.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Delete Virtual WAN Hub', exact: true }).click()
  await expect(hub).toHaveCount(0)
  await expect(edge).toHaveCount(0)
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await expect(hub).toHaveCount(1)
  await expect(edge).toHaveCount(1)
  await openWorkspaceMenu(page, 'View')
  await page.getByRole('combobox', { name: 'Language / 言語', exact: true }).selectOption('ja')
  await page.keyboard.press('Escape')
  await edge.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'WAN 間 VPN を構成', exact: true }).click()
  const editor = page.getByTestId('aznet-interwan-editor')
  await expect(editor.getByLabel('A から B へのエクスポートプレフィックス')).toHaveValue('10.1.0.0/16')
  await expect(editor.getByRole('button', { name: 'WAN 間 VPN を保存', exact: true })).toBeVisible()
})
