import { _electron as electron, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

if (process.platform !== 'win32') throw new Error('An interactive Windows desktop and a human operator are required.')
const artifacts = resolve('test-artifacts', 'desktop')
await mkdir(artifacts, { recursive: true })
const directory = await mkdtemp(join(artifacts, 'native-human-'))
const emptyPath = join(directory, 'no-cli')
const emptyAzure = join(directory, 'no-azure-session')
await mkdir(emptyPath)
await mkdir(emptyAzure)
const environment = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !['PATH', 'AZURE_CONFIG_DIR'].includes(name.toUpperCase())))
const summary = {
  startedAt: new Date().toISOString(), input: {}, isolatedEmptyCliPath: true,
  isolatedAzureConfig: true, nativeHandlerOverridden: false,
  automationInvokedNativeButtons: false, actions: [],
}
let application
try {
  application = await electron.launch({
    args: [resolve('platform-dist', 'electron', 'main.cjs'), `--user-data-dir=${join(directory, 'profile')}`],
    env: { ...environment, PATH: emptyPath, AZURE_CONFIG_DIR: emptyAzure },
  })
  const page = await application.firstWindow()
  await page.getByTestId('aznet-app').waitFor()
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  for (const button of ['Cancel', 'Collect read-only']) {
    console.log(`HUMAN ACTION: click "${button}" in the native Windows question within 90 seconds. Do not select any Azure account or target.`)
    await page.evaluate(() => {
      window.nativeHumanResult = undefined
      // Invalid input reaches only consent, then broker validation before any CLI execution.
      window.desktopSimulator.collect({}).then(value => { window.nativeHumanResult = value })
    })
    await expect.poll(() => page.evaluate(() => window.nativeHumanResult), { timeout: 90000 }).toBeDefined()
    const result = await page.evaluate(() => window.nativeHumanResult)
    if (button === 'Cancel') expect(result).toEqual({ ok: true, value: null })
    else {
      expect(result.ok).toBe(false)
      expect(result.error).toContain('Local operation failed.')
    }
    summary.actions.push({ expectedButton: button, completedAt: new Date().toISOString(), result })
    console.log(`${button}: ${JSON.stringify(result)}`)
  }
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  summary.modelPreserved = true
  summary.nativeHumanConfirmed = true
} catch (error) {
  summary.nativeHumanConfirmed = false
  summary.failure = String(error.message)
  process.exitCode = 1
} finally {
  try {
    summary.desktopMainSha256 = createHash('sha256')
      .update(await readFile(resolve('platform-dist', 'electron', 'main.cjs'))).digest('hex')
    summary.completedAt = new Date().toISOString()
    const receipt = join(artifacts, 'native-human-checks.json')
    await writeFile(receipt, JSON.stringify(summary, null, 2))
    console.log(`Receipt: ${receipt}`)
  } finally {
    try { if (application) await application.close() }
    finally { await rm(directory, { recursive: true, force: true }) }
  }
}
