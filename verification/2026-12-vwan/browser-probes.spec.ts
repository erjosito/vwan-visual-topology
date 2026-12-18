import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDiscrepancyBundle } from '../../src/discrepancy-bundle'

const directory = process.env.VWAN_EVIDENCE_DIR
if (!directory) throw new Error('Set VWAN_EVIDENCE_DIR to the qualification evidence directory')

for (const [filename, error] of [
  ['large-capture.json', '4 MB'],
  ['4097-row-capture.json', '4096 items'],
]) test(`collector-boundary probe rejects ${filename} without changing the design`, async ({ page }) => {
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  const before = await page.evaluate(() => ({
    topology: localStorage.getItem('aznet-visual-topology:v1'),
    tabs: localStorage.getItem('network-simulator:workspace-tabs:v1'),
  }))
  await page.locator('input[data-desktop-import]').setInputFiles(join(directory, filename))
  await expect(page.getByRole('alert')).toContainText(error)
  expect(await page.evaluate(() => ({
    topology: localStorage.getItem('aznet-visual-topology:v1'),
    tabs: localStorage.getItem('network-simulator:workspace-tabs:v1'),
  }))).toEqual(before)
})

test('live capture preserves all four VNets, native document and structural provenance across reload', async ({ page }) => {
  const filename = process.env.VWAN_BROWSER_CAPTURE
  test.skip(!filename, 'Set VWAN_BROWSER_CAPTURE after collecting live Azure evidence')
  const capture = JSON.parse(readFileSync(join(directory, filename!), 'utf8'))
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles(join(directory, filename!))
  await expect(page.getByTestId('aznet-wan-capture-report')).toContainText('10.245.0.0/23')
  await expect(page.getByTestId('aznet-comparison-report')).toBeVisible()
  const topology = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(topology.vwanHubs).toHaveLength(2)
  expect(topology.vnets).toHaveLength(4)
  expect(topology.azureImport.capturedAt).toBe(capture.capturedAt)
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await page.getByTestId('workspace-azure-button').click()
  await expect(page.getByTestId('aznet-wan-capture-report')).toContainText('10.246.0.0/23')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
})

test('live capture evidence-retention probe records original capture loss after full reload', async ({ page }) => {
  const filename = process.env.VWAN_BROWSER_CAPTURE
  test.skip(!filename, 'Set VWAN_BROWSER_CAPTURE after collecting live Azure evidence')
  const capture = JSON.parse(readFileSync(join(directory, filename!), 'utf8'))
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles(join(directory, filename!))
  await expect(page.getByTestId('aznet-comparison-report')).toBeVisible()
  await page.getByRole('dialog').press('Escape')
  const downloadBundle = async () => {
    await page.getByTestId('workspace-azure-button').click()
    await page.getByText('Report a discrepancy', { exact: true }).click()
    await page.getByLabel('Summary', { exact: true }).fill('Live capture retention probe')
    await page.getByLabel('Expected result', { exact: true }).fill('Preserve original capture and observations.')
    await page.getByLabel('Actual result', { exact: true }).fill('Compare issue ZIP before and after reload.')
    await page.getByRole('checkbox', { name: /I reviewed the contents and understand/ }).check()
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download issue bundle', exact: true }).click()
    const download = await pending, chunks: Buffer[] = []
    for await (const chunk of (await download.createReadStream())!) chunks.push(chunk)
    const bundle = await readDiscrepancyBundle(Buffer.concat(chunks))
    await page.getByRole('button', { name: 'Close Azure & Bicep', exact: true }).click()
    return bundle
  }
  const before = await downloadBundle()
  expect(before.source.capture).toEqual(capture)
  expect(before.source.observations?.wan).toHaveLength(1)
  await page.reload()
  const after = await downloadBundle()
  expect(after.source.capture).toBeUndefined()
  expect(after.source.observations).toBeNull()
  expect(after.source.comparison).toBeNull()
  expect(after.source.topology).toEqual(before.source.topology)
  writeFileSync(join(directory, 'browser-evidence-retention.json'), JSON.stringify({
    capture: filename, beforeReload: { originalCapture: true, observations: true },
    afterReload: { originalCapture: false, observations: false, comparison: false, nativeTopology: true },
    expectedDefectReproduced: true,
  }, null, 2) + '\n')
})
