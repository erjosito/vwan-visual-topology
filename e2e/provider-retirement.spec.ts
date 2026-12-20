import { expect, test } from '@playwright/test'
import { sampleHybridVwanAndHubSpoke } from '../src/azure-net/samples'
import { example } from '../src/model'

test('only Full Hybrid starts, retaining WAN and classic networking commands', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    localStorage.setItem('aznet-workspace-tools:v1', 'open')
  })
  await page.goto('/')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await expect(page.getByTestId('vwan-app')).toHaveCount(0)
  await expect(page.getByTestId('simulator-mode-switch')).toHaveCount(0)
  await expect(page.locator('.aznet-topbar')).toHaveClass(/aznet-topbar-full/)
  await expect(page.getByRole('complementary', { name: 'Workspace controls', exact: true })).toBeVisible()
  await expect(page.getByTestId('aznet-add-vnet-btn')).toBeVisible()
  await expect(page.getByTestId('aznet-add-vwan-hub-btn')).toBeVisible()
  await expect(page.getByTestId('aznet-add-wan-btn')).toBeVisible()
  const coverage = page.getByTestId('workspace-capabilities')
  await coverage.locator('summary').click()
  await expect(coverage.getByRole('columnheader')).toHaveText(['Capability', 'Full Hybrid'])
})

for (const mode of ['vwan', 'hub-spoke', 'hub-and-spoke']) {
  test(`retired ${mode} entry is reported without converting or overwriting saved originals`, async ({ page }) => {
    await page.addInitScript(({ legacy, native }) => {
      localStorage.setItem('vwan-visual-topology:v1', JSON.stringify(legacy))
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology: native, sampleId: '' }))
    }, { legacy: example, native: sampleHybridVwanAndHubSpoke })
    await page.goto(`/?mode=${mode}`)
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    await expect(page.getByText(/requested legacy mode was retired/)).toBeVisible()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('vwan-visual-topology:v1')!))).toEqual(example)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(sampleHybridVwanAndHubSpoke)
  })
}

test('legacy JSON rejection leaves the current native topology unchanged', async ({ page }) => {
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology, sampleId: '' }))
  }, sampleHybridVwanAndHubSpoke)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await page.getByLabel('Import topology file').setInputFiles({
    name: 'legacy-vwan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(example)),
  })
  await expect(page.getByText(/Legacy VWAN JSON is no longer supported/)).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
})
