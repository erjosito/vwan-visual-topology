import { expect, test } from '@playwright/test'
import { addressSpaceParity } from '../tests/fixtures/address-space-parity'
import { runWorkspaceHistory } from './document-action-helpers'

test('unknown-address inventory retains invalid-CIDR UX and recovers atomically through undo, redo and reload', async ({ page }) => {
  const { native } = addressSpaceParity()
  native.vnets[1].prefixes = []
  native.vnets[1].addressSpaceStatus = 'unknown'
  await page.addInitScript(() => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('aznet-spoke-grouping:v1', 'true')
  })
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'unknown-address-inventory.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(native)),
  })
  const node = page.getByTestId('aznet-select-vnet-regional-work')
  await expect(node.locator('.network-node-frame')).toHaveAttribute('stroke', 'var(--error)')
  await node.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  const prefixes = page.getByTestId('aznet-vnet-config-regional-work').getByTitle('VNet CIDR prefixes (comma-separated)', { exact: true })
  await expect(prefixes).toHaveAttribute('aria-invalid', 'true')
  await expect(prefixes).toHaveAttribute('style', /border-color: var\(--error\)/)
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[1])
  expect(await read()).toEqual(native.vnets[1])
  await prefixes.fill('bad-cidr')
  await prefixes.blur()
  await expect.poll(async () => (await read()).prefixes).toEqual(['bad-cidr'])
  expect((await read()).addressSpaceStatus).toBe('unknown')
  await prefixes.fill('10.2.0.0/24')
  await prefixes.blur()
  await expect.poll(async () => (await read()).addressSpaceStatus).toBeUndefined()
  await expect(prefixes).toHaveAttribute('aria-invalid', 'false')
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await read()).prefixes).toEqual(['bad-cidr'])
  expect((await read()).addressSpaceStatus).toBe('unknown')
  await runWorkspaceHistory(page, 'Redo')
  await expect.poll(async () => (await read()).addressSpaceStatus).toBeUndefined()
  await runWorkspaceHistory(page, 'Undo')
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(read).toEqual(native.vnets[1])
  await page.reload()
  await expect(node).toBeVisible()
  expect(await read()).toEqual(native.vnets[1])
})

test('Full Hybrid traces every subnet-free address space with original nodes, independent motion and saved inventory', async ({ page }) => {
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }
  }, addressSpaceParity().native)
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-select-vnet-local').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-source-select').selectOption('vnet:local:10.11.0.0/24')
  await page.getByTestId('aznet-trace-dest-select').selectOption('vnet:remote-work:10.3.0.0/24')
  await page.getByTestId('aznet-run-trace-btn').click()
  await expect(page.locator('.path-flow')).toHaveCount(2)
  const forward = page.locator('.path-flow[data-direction="forward"]')
  const reverse = page.locator('.path-flow[data-direction="return"]')
  expect(await forward.evaluate(node => JSON.parse(node.getAttribute('data-segments')!))).toEqual([
    { id: 'vhub-attach:local:access', from: 'vnet:local', to: 'vwan-hub:access' },
    { id: '["vwan-transit","access","regional"]', from: 'vwan-hub:access', to: 'vwan-hub:regional' },
    { id: 'tunnel', from: 'vwan-hub:regional', to: 'vwan-hub:remote' },
    { id: 'vhub-attach:remote-work:remote', from: 'vwan-hub:remote', to: 'vnet:remote-work' },
  ])
  const returned = await reverse.evaluate(node => JSON.parse(node.getAttribute('data-segments')!))
  expect(returned[0]).toEqual({ id: 'vhub-attach:remote-work:remote', from: 'vnet:remote-work', to: 'vwan-hub:remote' })
  expect(returned.at(-1)).toEqual({ id: 'vhub-attach:local:access', from: 'vwan-hub:access', to: 'vnet:local' })
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(saved.vnets.every((vnet: { subnets: unknown[] }) => vnet.subnets.length === 0)).toBe(true)
  await page.reload()
  await expect(page.getByTestId('aznet-select-vnet-local')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets)).toEqual(saved.vnets)
  await expect(page.locator('[data-testid^="aznet-subnet-"]')).toHaveCount(0)
})
