import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { accessibilityPlan } from './accessibility-scorecard.mjs'
import { digest } from './quality-scorecard.mjs'

// Each state uses a fresh context and only synthetic, locally created originals.
export async function auditAccessibility({ baseURL, artifacts }) {
  const { chromium, expect } = await import('@playwright/test')
  const { default: AxeBuilder } = await import('@axe-core/playwright')
  const browser = await chromium.launch({ timeout: 30_000 })
  const entries = []
  const headerActions = async (page, expanded) => {
    const toggle = page.locator('.workspace-header-toggle')
    if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== String(expanded)) await toggle.click()
  }
  try {
    for (const sample of accessibilityPlan.samples) {
      const start = performance.now()
      const context = await browser.newContext({ viewport: { width: sample.viewport.width, height: sample.viewport.height } })
      const entry = { id: sample.id, status: 'failed' }
      let timeout
      try {
        await Promise.race([(async () => {
          // Fail on external requests rather than permitting topology or audit uploads.
          await context.route('**/*', (route) => new URL(route.request().url()).origin === new URL(baseURL).origin
            ? route.continue() : route.abort('blockedbyclient'))
          await context.addInitScript(({ language }) => {
            localStorage.setItem('vwan-visual-topology:language:v1', language)
            localStorage.setItem('aznet-workspace-tools:v1', 'closed')
          }, {
            language: sample.state.startsWith('learning-') ? 'en' : sample.language,
          })
          const page = await context.newPage()
          page.setDefaultTimeout(10_000)
          page.setDefaultNavigationTimeout(15_000)
          await page.goto(new URL(sample.path, baseURL).href)
          await expect(page.getByTestId('aznet-app')).toBeVisible()
          if (sample.state.startsWith('learning-')) {
            await headerActions(page, true)
            await page.locator('.presentation-group:has([data-testid="learning-open"]) > summary').click()
            await page.getByTestId('learning-open').click()
            await page.getByTestId('learning-start').click()
            const sidebar = page.getByTestId('learning-sidebar')
            await expect(sidebar).toBeVisible()
            if (sample.state !== 'learning-sidebar') {
              await sidebar.getByRole('button', { name: 'Load practice network', exact: true }).click()
              await expect(page.getByTestId('practice-workspace-bar')).toBeVisible()
              await expect(sidebar.getByRole('button', { name: 'Pause learning', exact: true })).toBeVisible()
              if (sample.state === 'learning-prediction') {
                await page.bringToFront()
                await page.getByTestId('aznet-subnet-app-work').scrollIntoViewIfNeeded()
                await page.getByTestId('aznet-subnet-app-work').focus()
                await page.keyboard.press('Shift+F10')
                await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
                await page.getByTestId('aznet-trace-source-select').selectOption('subnet:app:app-work')
                await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:app:app-ops')
                const explorer = page.getByTestId('flow-explorer')
                await explorer.getByLabel('Assumed source IPv4 address', { exact: true }).fill('10.21.1.10')
                await explorer.getByLabel('Assumed destination IPv4 address', { exact: true }).fill('10.21.2.10')
                await page.getByTestId('aznet-run-trace-btn').click()
                await explorer.locator('details.flow-all-evidence > summary').click()
                for (const id of ['aznet-forward-hops', 'aznet-reverse-hops']) {
                  await page.getByTestId(id).scrollIntoViewIfNeeded()
                  await expect(page.getByTestId(id)).toBeVisible()
                  await page.waitForTimeout(950)
                }
                await explorer.getByRole('button', { name: 'Back to topology', exact: true }).click()
                await sidebar.locator('[data-testid^="learning-guide-"]').first().click()
                await expect(sidebar.getByTestId('learning-debrief')).toBeVisible()
                await sidebar.getByRole('button', { name: 'Next', exact: true }).click()
                await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.address')
                await expect(sidebar.getByRole('radio')).toHaveCount(2)
                await expect(page.getByTestId('aznet-subnet-app-work')).toBeVisible()
              } else {
                await expect(page.getByTestId('practice-workspace-bar')).toBeVisible()
                await sidebar.getByText('Progress, review & options', { exact: true }).click()
                await sidebar.getByRole('button', { name: 'Restart practice network', exact: true }).click()
                await expect(sidebar.getByRole('button', { name: 'Open protected practice workspace', exact: true })).toBeVisible()
              }
            }
          }
          await headerActions(page, true)
          await page.locator('.presentation-group:has([data-language-selector]) > summary').click()
          await page.locator('header [data-language-selector]').selectOption(sample.language)
          await expect(page.locator('html')).toHaveAttribute('lang', sample.language)
          // The existing theme control sets the application's own supported preference.
          await page.getByLabel('Theme', { exact: true }).selectOption(sample.viewport.theme)
          await page.keyboard.press('Escape')
          if (sample.state !== 'command-palette' && sample.state !== 'original-inspector') await headerActions(page, false)
          const controls = page.getByTitle(sample.language === 'ja' ? 'ワークスペースの操作' : 'Workspace controls', { exact: true })
          if (sample.state === 'command-palette' || sample.state === 'original-inspector') {
            await controls.click()
            const palette = page.locator('.workspace-tools-panel')
            await expect(palette).toBeVisible()
            if (sample.state === 'original-inspector') {
              await page.getByTestId('aznet-add-vnet-btn').click()
              if (await palette.isVisible()) await palette.getByRole('searchbox').press('Escape')
              await controls.click()
              await palette.getByRole('searchbox').fill(sample.language === 'ja' ? 'VNet の詳細' : 'VNet detail')
              await palette.getByRole('button', { name: sample.language === 'ja' ? /VNet の詳細を開く$/ : /Open VNet detail$/ }).click()
              await expect(page.getByTestId('network-detail-dialog')).toBeVisible()
            } else {
              await expect(palette.getByRole('searchbox')).toBeFocused()
            }
          }
          await page.evaluate(() => document.fonts.ready)
          const report = await new AxeBuilder({ page }).analyze()
          const rawReport = `axe-${sample.id}.json`
          await writeFile(join(artifacts, rawReport), `${JSON.stringify(report, null, 2)}\n`)
          Object.assign(entry, {
            status: 'completed', rawReport, rawSha256: digest(report),
            examinedScope: {
              document: 'whole document', url: page.url(), language: sample.language,
              viewport: sample.viewport, state: sample.state,
              fixture: sample.state === 'original-inspector' ? 'one locally created original VNet, no imported/customer data'
                : sample.state.startsWith('learning-') ? `built-in azure-routing-v2 protected-practice course: ${sample.state}` : sample.path,
              exclusions: [], disabledRules: [],
            },
          })
        })(), new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Accessibility sample exceeded 45 seconds')), 45_000)
        })])
      } catch (error) {
        entry.error = error.message
      } finally {
        clearTimeout(timeout)
        entry.durationMs = performance.now() - start
        await context.close()
        entries.push(entry)
      }
    }
  } finally {
    await browser.close()
    await writeFile(join(artifacts, 'accessibility.json'), `${JSON.stringify({
      evidenceVersion: accessibilityPlan.version, planSha256: digest(accessibilityPlan), samples: entries,
    }, null, 2)}\n`)
  }
  // Reload persisted bytes: a missing/corrupt raw report must never earn credit.
  return Promise.all(entries.map(async (entry) => entry.status === 'completed'
    ? { ...entry, report: JSON.parse(await readFile(join(artifacts, entry.rawReport), 'utf8')) } : entry))
}
