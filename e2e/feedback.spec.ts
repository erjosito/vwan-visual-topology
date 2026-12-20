import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openWorkspaceMenu } from './document-action-helpers'
import { openPacketTrace } from './packet-trace-helpers'
import { haPortsTopology } from '../tests/fixtures/ha-ports'

const storageKey = 'vwan-feedback-draft:v1'
const publicFeedbackRepoUrl = 'https://github.com/erjosito/vwan-visual-topology'
const reportLabel = 'Report a problem'
const includeLabel = 'Include the action and failure code'

test('feedback deep links open only the requested Help dialog and preserve the design when dismissed', async ({ page }) => {
  await page.goto('/?feedback=1')
  await expect(page.getByLabel('Summary', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page).not.toHaveURL(/[?&]feedback=/)
  const topology = await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))).toBe(topology)
})

async function fill(page: Page) {
  await page.getByLabel('Summary', { exact: true }).fill('Improve route table display')
  await page.getByLabel('Description', { exact: true }).fill('A sufficiently detailed controlled report without any network information.')
  await page.getByLabel('I agree to open this report in the public GitHub feedback repository without confidential data.').check()
}
async function openFeedback(page: Page) {
  await openWorkspaceMenu(page, 'Help')
  await page.getByRole('button', { name: 'Feedback', exact: true }).click()
}
test('feedback makes no startup or dialog network requests and keeps drafts without changing the topology', async ({ page }) => {
  let optionalCalls = 0
  page.on('request', (request) => { if (request.url().includes('/api/') || request.url().includes('/.auth/')) optionalCalls++ })
  await page.goto('/')
  const topology = await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))
  await openWorkspaceMenu(page, 'Help')
  await expect(page.getByRole('button', { name: 'Feedback', exact: true })).toBeVisible()
  expect(optionalCalls).toBe(0)
  await openFeedback(page)
  expect(optionalCalls).toBe(0)
  await fill(page)
  await expect(page.getByRole('button', { name: 'Open issue on GitHub', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.presentation-group').filter({ has: page.getByRole('button', { name: 'Feedback', exact: true, includeHidden: true }) })
    .locator(':scope > summary')).toBeFocused()
  await openFeedback(page)
  await expect(page.getByLabel('Summary', { exact: true })).toHaveValue('Improve route table display')
  expect(await page.evaluate(() => localStorage.getItem('vwan-visual-topology:v1'))).toBe(topology)
  await page.getByRole('button', { name: 'Discard draft' }).click()
  expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBeNull()
})
async function captureHandoffs(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __openedUrls: string[] }).__openedUrls = []
    window.open = ((url?: string | URL) => {
      (window as unknown as { __openedUrls: string[] }).__openedUrls.push(String(url ?? ''))
      return null
    }) as typeof window.open
  })
  return () => page.evaluate(() => (window as unknown as { __openedUrls: string[] }).__openedUrls)
}

test('submission prepares a pre-filled public GitHub issue URL without OAuth consent and clears the draft', async ({ page }) => {
  const handoffs = await captureHandoffs(page)
  await page.goto('/')
  await openFeedback(page)
  await page.getByLabel('Category').selectOption('feature')
  await fill(page)
  await page.getByText('Review what will be sent', { exact: true }).click()
  await expect(page.getByRole('definition').filter({ hasText: /^erjosito\/vwan-visual-topology$/ })).toBeVisible()
  await expect(page.locator('#feedback-privacy')).toContainText('(erjosito/vwan-visual-topology)')
  await page.getByRole('button', { name: 'Open issue on GitHub', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Feedback prepared for GitHub. Reference:')
  const openedUrls = await handoffs()
  expect(openedUrls).toHaveLength(1)
  const parsed = new URL(openedUrls[0])
  expect(`${parsed.origin}${parsed.pathname}`).toBe(`${publicFeedbackRepoUrl}/issues/new`)
  expect(parsed.searchParams.get('labels')).toBe('feedback,enhancement')
  expect(parsed.searchParams.get('title')).toBe('[Feature request] Improve route table display')
  expect(parsed.searchParams.get('body')).toContain('A sufficiently detailed controlled report without any network information.')
  expect(parsed.searchParams.get('body')).toContain('Report reference:')
  await expect(page.getByRole('link', { name: 'Continue to GitHub issue form', exact: true })).toHaveAttribute('href', openedUrls[0])
  await expect(page.getByRole('link', { name: 'Browse public feedback', exact: true })).toHaveAttribute('href', `${publicFeedbackRepoUrl}/issues`)
  expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).toBeNull()
})

test('a rejected import offers only safe, reviewable context without persisting it in the draft', async ({ page }) => {
  const handoffs = await captureHandoffs(page)
  const dialogRequests: string[] = []
  page.on('request', request => { if (request.url().includes('/FeedbackDialog.')) dialogRequests.push(request.url()) })
  await page.goto('/')
  const input = page.getByLabel('Import topology file', { exact: true })
  const report = page.getByRole('button', { name: reportLabel, exact: true })
  await expect(report).toHaveCount(0)
  expect(dialogRequests).toEqual([])
  await input.setInputFiles({ name: 'private-test-name.json', mimeType: 'application/json', buffer: Buffer.from('{ "secret-test-data":') })
  await expect(page.locator('.workspace-import-notice')).toContainText('Invalid JSON')
  expect(dialogRequests).toEqual([])
  await report.click()
  await expect(page.getByText('invalid-json', { exact: true })).toBeVisible()
  await fill(page)
  expect(await handoffs()).toEqual([])
  expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).not.toMatch(/invalid-json|private-test-name|secret-test-data/)
  await page.keyboard.press('Escape')
  await expect(report).toBeFocused()
  await openFeedback(page)
  await expect(page.getByLabel(includeLabel)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await report.click()
  await page.getByLabel('I agree to open this report in the public GitHub feedback repository without confidential data.').check()
  await page.getByRole('button', { name: 'Open issue on GitHub', exact: true }).click()
  const urls = await handoffs()
  expect(urls).toHaveLength(1)
  const body = new URL(urls[0]).searchParams.get('body')
  expect(body).toMatch(/App revision:.*\n.*Report reference:.*\n.*Action:.*Import topology\n.*Failure code:.*invalid-json/)
  expect(body).not.toMatch(/private-test-name|secret-test-data|Invalid JSON|Import rejected/)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(report).toHaveCount(0)
})

test('save cancellation has no report; a failed Save As can be reported without its context', async ({ page }) => {
  const handoffs = await captureHandoffs(page)
  await page.addInitScript(() => {
    let attempts = 0
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      if (++attempts === 1) throw new DOMException('Cancelled', 'AbortError')
      throw new Error('Test write failure for private-test-name.json')
    } })
  })
  await page.goto('/')
  await openWorkspaceMenu(page, 'File')
  await page.getByRole('button', { name: 'Save As', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Save As', exact: true })
  const save = chooser.getByRole('button', { name: 'Save', exact: true })
  const report = chooser.getByRole('button', { name: reportLabel, exact: true })
  await save.click()
  await expect(save).toBeEnabled()
  await expect(report).toHaveCount(0)
  await save.click()
  await expect(chooser.getByRole('alert')).toContainText('Test write failure')
  await report.click()
  const feedback = page.getByRole('dialog', { name: 'Send feedback', exact: true })
  await expect(feedback.getByText('document-save-failed', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(report).toBeFocused()
  await report.click()
  await fill(page)
  await feedback.getByLabel(includeLabel).uncheck()
  await feedback.getByRole('button', { name: 'Open issue on GitHub', exact: true }).click()
  const urls = await handoffs()
  expect(urls).toHaveLength(1)
  const body = new URL(urls[0]).searchParams.get('body')
  expect(body).toContain('App revision:')
  expect(body).not.toMatch(/document-save-failed|Failure code:|Action:|Test write failure|private-test-name/)
})

test('Flow reports execution failure but not a successful rerun', async ({ page }) => {
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, haPortsTopology())
  await page.route(/\/src\/packet-flow\.ts$/, route => route.fulfill({
    contentType: 'application/javascript',
    body: `export * from '/src/packet-flow.ts?original'
      import { tracePacket as run } from '/src/packet-flow.ts?original'
      let first = true
      export function tracePacket(...args) {
        if (first) { first = false; throw new Error('Synthetic Flow error with address 10.1.2.3') }
        return run(...args)
      }`,
  }))
  await page.goto('/')
  const panel = await openPacketTrace(page, 'en', false)
  await panel.getByRole('button', { name: 'Exact curriculum probe', exact: true }).click()
  const run = panel.getByRole('button', { name: 'Run', exact: true })
  await run.click()
  await expect(panel.getByRole('alert')).toContainText('Synthetic Flow error')
  const report = panel.getByRole('button', { name: reportLabel, exact: true })
  await report.click()
  const feedback = page.getByRole('dialog', { name: 'Send feedback', exact: true })
  await expect(feedback.getByText('flow-execution-failed', { exact: true })).toBeVisible()
  await expect(feedback).not.toContainText('10.1.2.3')
  await page.keyboard.press('Escape')
  await expect(report).toBeFocused()
  await run.click()
  await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
  await expect(report).toHaveCount(0)
})

for (const desktop of [false, true]) {
  test(`routing worker failure respects ${desktop ? 'desktop feedback policy' : 'Japanese web feedback'}`, async ({ page }) => {
    await page.addInitScript(desktop => {
      localStorage.setItem('vwan-visual-topology:language:v1', 'ja')
      if (desktop) Object.defineProperty(window, 'desktopSimulator', { value: {} })
    }, desktop)
    await page.route('**/*diagnostics-worker*', route => route.abort())
    await page.goto('/')
    await openWorkspaceMenu(page, 'Checks')
    await page.getByRole('button', { name: 'ルーティングを診断', exact: true }).click()
    const status = page.locator('.routing-check-status')
    await expect(status).toContainText(/Routing check failed|ルーティング.*失敗/)
    const report = status.getByRole('button', { name: '問題を報告', exact: true })
    if (desktop) {
      await expect(report).toHaveCount(0)
      await openWorkspaceMenu(page, 'Help')
      await expect(page.getByRole('button', { name: 'フィードバック', exact: true })).toBeDisabled()
    } else {
      await report.click()
      const feedback = page.getByRole('dialog', { name: 'フィードバックを送信', exact: true })
      await expect(feedback.getByText('routing-check-failed', { exact: true })).toBeVisible()
      await expect(feedback.getByLabel('操作とエラー コードを含める')).toBeChecked()
    }
  })
}
test('oversized feedback preserves the draft and displays an actionable alert', async ({ page }) => {
  await page.goto('/')
  await openFeedback(page)
  await page.getByLabel('Summary', { exact: true }).fill('Oversized feedback check')
  await page.getByLabel('Description', { exact: true }).fill('日本語'.repeat(1200))
  await page.getByLabel('I agree to open this report in the public GitHub feedback repository without confidential data.').check()
  await page.getByRole('button', { name: 'Open issue on GitHub', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Feedback is too long for a pre-filled GitHub issue URL.')
  await expect(page.getByLabel('Summary', { exact: true })).toHaveValue('Oversized feedback check')
  expect(await page.evaluate((key) => sessionStorage.getItem(key), storageKey)).not.toBeNull()
})
test('feedback dialog fits mobile and retains keyboard dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await openFeedback(page)
  const box = await page.getByRole('dialog', { name: 'Send feedback', exact: true }).boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.width).toBeLessThanOrEqual(390)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
