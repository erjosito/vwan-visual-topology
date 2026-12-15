import { _electron as electron, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const directory = process.env.VWAN_EVIDENCE_DIR
const filename = process.env.VWAN_BROWSER_CAPTURE
if (!directory || !filename) throw new Error('Set VWAN_EVIDENCE_DIR and VWAN_BROWSER_CAPTURE')
const app = await electron.launch({
  args: [resolve('platform-dist', 'electron', 'main.cjs'), `--user-data-dir=${join(directory, 'desktop-profile')}`],
})
const outbound = [], errors = []
try {
  const page = await app.firstWindow()
  page.on('request', request => { if (/^https?:/.test(request.url())) outbound.push(request.url()) })
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('app://simulator/?mode=full')
  await page.getByTestId('aznet-app').waitFor()
  await page.evaluate(() => localStorage.setItem('aznet-ui-preview:v1', 'false'))
  await page.reload()
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, join(directory, filename))
  await page.getByRole('button', { name: 'Load', exact: true }).click()
  await page.getByRole('dialog', { name: 'Load topology', exact: true }).getByRole('button', { name: 'Load file', exact: true }).click()
  await expect(page.getByTestId('aznet-wan-capture-report')).toContainText('10.245.0.0/23')
  await expect(page.getByTestId('aznet-comparison-report')).toBeVisible()
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')).topology)
  const topology = await saved()
  expect(topology.vwanHubs).toHaveLength(2)
  expect(topology.vnets).toHaveLength(4)
  await page.getByRole('dialog').press('Escape')
  const nativeFile = join(directory, 'desktop-native.json')
  const prepareDownload = destination => app.evaluate(({ session }, file) => {
    globalThis.qualificationDownload = new Promise(resolve => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(file)
        item.once('done', (_event, state) => resolve(state))
      })
    })
  }, destination)
  await prepareDownload(nativeFile)
  await page.getByRole('button', { name: 'Save As', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Save As', exact: true })
  await dialog.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('download')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  expect(await app.evaluate(() => globalThis.qualificationDownload)).toBe('completed')
  expect(JSON.parse(await readFile(nativeFile, 'utf8'))).toEqual(topology)
  await page.reload()
  expect(await saved()).toEqual(topology)
  await page.getByTestId('workspace-azure-button').click()
  await page.getByText('Report a discrepancy', { exact: true }).click()
  await page.getByLabel('Summary', { exact: true }).fill('Live VWAN qualification')
  await page.getByLabel('Expected result', { exact: true }).fill('Preserve collected Azure control-plane evidence.')
  await page.getByLabel('Actual result', { exact: true }).fill('Replay the exact two-hub capture offline.')
  await page.getByRole('checkbox', { name: /I reviewed the contents and understand/ }).check()
  const bundleFile = join(directory, 'desktop-issue.zip')
  await prepareDownload(bundleFile)
  await page.getByRole('button', { name: 'Download issue bundle', exact: true }).click()
  expect(await app.evaluate(() => globalThis.qualificationDownload)).toBe('completed')
  await page.getByLabel('Issue bundle ZIP file', { exact: true }).setInputFiles(bundleFile)
  expect(await saved()).toEqual(topology)
  await page.getByRole('checkbox', { name: /I understand this replaces the current workspace/ }).check()
  await page.getByRole('button', { name: 'Replace workspace and replay bundle', exact: true }).click()
  expect(await saved()).toEqual(topology)
  expect(errors).toEqual([])
  expect(outbound).toEqual([])
  await writeFile(join(directory, 'desktop-result.json'), JSON.stringify({
    capture: filename, nativeOpen: true, nativeSave: true, reload: true,
    bundleContainerDownloadAndReplay: true, evidenceContentValidation: 'Run qualify.ts verify-desktop separately.',
    hubs: 2, vnets: 4, outboundRequests: outbound, pageErrors: errors,
  }, null, 2) + '\n')
  console.log('Live capture: Electron native paths and ZIP container/UI replay completed offline; verify-desktop checks evidence contents separately.')
} finally {
  await app.close()
}
