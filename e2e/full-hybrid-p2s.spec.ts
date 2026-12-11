import { expect, test, type Page } from '@playwright/test'
import { azP2sTopology } from '../tests/fixtures/az-p2s'

async function open(page: Page, empty = false) {
  const topology = azP2sTopology()
  if (empty) { topology.p2sGateways = []; topology.p2sClients = [] }
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }
  }, topology)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
}

async function context(page: Page, testId: string, label: string) {
  await page.getByTestId(testId).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: label, exact: true }).click()
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)

test('Full Hybrid P2S client edits preserve route evidence, configured state, history and reload', async ({ page }) => {
  await open(page)
  const edge = page.getByTestId('aznet-p2s-client-client-edge')
  await expect(edge).toHaveAttribute('data-configured-enabled', 'true')
  await expect(edge.locator('path')).toHaveCSS('stroke-dasharray', 'none')
  await context(page, 'aznet-p2s-client-client', 'Configure P2S client')
  const editor = page.getByTestId('aznet-p2s-client-editor')
  await editor.getByLabel('Assigned client IPv4').fill('172.30.240.8')
  await editor.getByLabel('Client route evidence').selectOption('configured')
  await editor.getByLabel('Client installed IPv4 routes').fill('10.1.0.0/24')
  await editor.getByLabel('Declared connected client').uncheck()
  await editor.getByRole('button', { name: 'Save P2S client', exact: true }).click()
  await expect.poll(async () => (await saved(page)).p2sClients[0]).toMatchObject({
    address: '172.30.240.8', connected: false, routes: { status: 'configured', prefixes: ['10.1.0.0/24'] },
  })
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await expect(edge.locator('path')).toHaveCSS('stroke-dasharray', '2px, 7px')
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'true')
  await page.getByRole('button', { name: /^(↷ )?Redo$/ }).click()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await page.reload()
  await expect(edge).toHaveAttribute('data-configured-enabled', 'false')
  await expect.poll(async () => (await saved(page)).p2sClients[0].routes.status).toBe('configured')
})

test('Full Hybrid authors a gateway and explicitly addressed client without persisting invalid pools', async ({ page }) => {
  await open(page, true)
  await context(page, 'aznet-vwanhub-access', 'Configure virtual hub')
  const hub = page.getByTestId('aznet-vwanhub-config-access')
  await hub.locator('summary').filter({ hasText: 'P2S remote access' }).click()
  const editor = page.getByTestId('aznet-p2s-gateway-editor')
  await editor.getByRole('button', { name: 'Add P2S gateway', exact: true }).click()
  await editor.getByLabel('Client address pools').fill('10.1.0.0/24')
  await editor.getByRole('button', { name: 'Save P2S gateway', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('P2S address pools must not overlap pools, connected VNets, hubs or site prefixes.')
  expect((await saved(page)).p2sGateways).toEqual([])
  await editor.getByLabel('Client address pools').fill('172.30.240.0/24')
  await editor.getByRole('button', { name: 'Save P2S gateway', exact: true }).click()
  await expect.poll(async () => (await saved(page)).p2sGateways.length).toBe(1)
  await hub.getByRole('button', { name: 'Add representative P2S client', exact: true }).click()
  const client = page.getByTestId('aznet-p2s-client-editor')
  await client.getByLabel('Client name', { exact: true }).fill('Explicit remote user')
  await client.getByLabel('Assigned client IPv4').fill('172.30.240.4')
  await client.getByRole('button', { name: 'Save P2S client', exact: true }).click()
  await expect.poll(async () => (await saved(page)).p2sClients).toMatchObject([{
    name: 'Explicit remote user', address: '172.30.240.4', connected: true, routes: { status: 'predicted', prefixes: [] },
  }])
})

test('P2S configuration and hub deletion cascade atomically, restore with Undo and localize', async ({ page }) => {
  await open(page)
  await context(page, 'aznet-p2s-gateway-user-vpn', 'Configure P2S gateway')
  const editor = page.getByTestId('aznet-p2s-gateway-editor')
  await editor.getByRole('button', { name: 'Add P2S configuration', exact: true }).click()
  await editor.getByRole('button', { name: 'Remove P2S configuration', exact: true }).first().click()
  await editor.getByRole('button', { name: 'Save P2S gateway', exact: true }).click()
  await expect.poll(async () => (await saved(page)).p2sClients).toEqual([])
  await expect(page.getByTestId('aznet-p2s-client-client')).toHaveCount(0)
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await expect(page.getByTestId('aznet-p2s-client-client')).toHaveCount(1)
  await context(page, 'aznet-p2s-gateway-user-vpn', 'Remove P2S gateway')
  await expect.poll(async () => (await saved(page)).p2sClients).toEqual([])
  await expect.poll(async () => (await saved(page)).p2sGateways).toEqual([])
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await context(page, 'aznet-vwanhub-access', 'Delete Virtual WAN Hub')
  await expect.poll(async () => (await saved(page)).p2sGateways).toEqual([])
  await expect.poll(async () => (await saved(page)).p2sClients).toEqual([])
  await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
  await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await page.reload()
  await context(page, 'aznet-p2s-client-client', 'P2S クライアントを構成')
  await expect(page.getByTestId('aznet-p2s-client-editor').getByRole('button', { name: 'P2S クライアントを保存', exact: true })).toBeVisible()
})
