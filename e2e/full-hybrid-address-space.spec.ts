import { expect, test } from '@playwright/test'
import { addressSpaceParity } from '../tests/fixtures/address-space-parity'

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
