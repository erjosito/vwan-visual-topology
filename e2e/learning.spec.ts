import { openWorkspaceMenu } from './document-action-helpers'
import { test, expect, type Page } from '@playwright/test'
import { guidanceAnchor } from '../src/learning/guidance'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { curriculumV2Bundle as bundle } from '../src/learning/curriculum-v2'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { runnerLabels } from '../src/learning/runner-content'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { loadLanguage, translate } from '../src/messages'
import { currentCurriculumStorageState, openLearning, advanceLearningTask, createLessonPeering, completeLearningTasks as next,
  learningOptions, loadLearningNetwork as load, seedCurrentTask, learningAnchor as anchor, learningSidebar as sidebar } from './learning-helpers'

test.use({ storageState: currentCurriculumStorageState() })
const cue = (page: Page) => page.locator('.learning-cue')
const saved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), practiceWorkspaceKey)
async function open(page: Page) {
  await page.goto('/')
  await openLearning(page)
  await expect(sidebar(page)).toBeVisible()
}

async function showLocalRouteGuidance(page: Page, language: 'en' | 'ja' = 'en') {
  await learningOptions(page, language)
  const navigation = sidebar(page).getByText(sidebarLabels.navigationHelp[language], { exact: true })
  if (!await navigation.evaluate(element => (element.parentElement as HTMLDetailsElement).open)) await navigation.click()
  const task = bundle.lessons[0].tasks[0]
  const route = bundle.guidance.find(entry => task.guidanceIds.includes(entry.id) && entry.action === 'routes.open')!
  await sidebar(page).getByTestId(`learning-guide-${route.id}`).click()
}

test('conceptual learning help retains status and practice guidance outside diagnostic explanations', async ({ page }) => {
  await open(page)
  await learningOptions(page)
  await sidebar(page).getByText(sidebarLabels.help.en, { exact: true }).click()
  const explanation = sidebar(page).locator('.learning-explain[data-concept="coverage"]')
  await explanation.locator('summary').click()
  await expect(explanation).toContainText('Satisfied means the explicit requirement passed')
  await expect(explanation).toContainText('Local practice badges are editable local history')
})

for (const language of ['en', 'ja'] as const) {
  for (const edition of [undefined, 1]) test(`${language}: completed C11 keeps C12 open and offers non-destructive edition replay (${edition ?? 'legacy'})`, async ({ page }) => {
    test.setTimeout(60_000)
    const c12 = bundle.lessons.find((lesson) => lesson.id === 'v2-handover')!
    await seedCurrentTask(page, c12.taskOrder[0], language)
    const c11 = bundle.lessons.find((lesson) => lesson.id === 'v2-segmentation')!
    if (edition) await page.addInitScript(({ key, lessonId, finalTask, edition }) => {
      const ledger = JSON.parse(localStorage.getItem(key)!)
      for (const entry of ledger.completions) if (entry.lessonId === lessonId) {
        entry.lessonVersion = edition
        entry.lessonCompleted = entry.taskId === finalTask
      }
      localStorage.setItem(key, JSON.stringify(ledger))
    }, { key: guidedProgressKey, lessonId: c11.id, finalTask: c11.taskOrder.at(-1)!, edition })
    await page.goto('/')
    const original = await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
    const originalPractice = await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)
    await openLearning(page)
    await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', c12.taskOrder[0])
    await learningOptions(page, language)
    const history = page.getByTestId(`learning-challenge-history-${c11.id}`)
    await expect(history.locator('td').nth(0)).toContainText(edition
      ? (language === 'ja' ? '第 1 版を完了' : 'Edition 1 completed')
      : (language === 'ja' ? '版の記録なし' : 'edition not recorded'))
    await expect(history.getByRole('cell').nth(1)).toHaveAccessibleName(language === 'ja' ? '第 2 版' : 'Edition 2')
    if (edition) await expect(history.getByRole('cell').nth(2)).toHaveAccessibleName(language === 'ja' ? '新版が利用可能' : 'New edition available')
    await expect(history.locator('time')).toHaveAttribute('dateTime', '2026-11-18T12:00:00.000Z')
    await history.getByRole('button').click()
    await page.getByTestId('learning-challenge-dialog').getByRole('button', { name: language === 'ja' ? '現在の版を再練習' : 'Replay current edition', exact: true }).click()
    await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', c11.taskOrder[0])
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(original)
    await expect(sidebar(page).getByRole('button', { name: sidebarLabels.load[language], exact: true })).toBeVisible()
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe(originalPractice)
    await load(page, language)
    expect((await saved(page)).lessonVersion).toBe(c11.contentVersion)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(original)
  })

  test(`${language}: exact hub-table guidance recovers its prefix without editing or granting evidence`, async ({ page }) => {
    await loadLanguage(language)
    const { task } = await seedCurrentTask(page, 'v2-segmentation.inspect-regional-reply', language)
    await page.addInitScript((key) => {
      const practice = JSON.parse(localStorage.getItem(key)!)
      practice.document.topology.vnets.find((vnet: { id: string }) => vnet.id === 'red-east').vwanHubAttachment.hubRouting.labels = ['shared']
      localStorage.setItem(key, JSON.stringify(practice))
    }, practiceWorkspaceKey)
    await open(page)
    await learningOptions(page, language)
    const guidance = bundle.guidance.find((entry) => task.guidanceIds.includes(entry.id))!
    if (guidance.action !== 'hub-routes.open') throw new Error('Hub guidance required')
    const before = await saved(page)
    const awards = await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
    const show = sidebar(page).getByRole('button', { name: sidebarLabels.show[language], exact: true })
    await show.click()
    const scope = guidance.params
    const row = anchor(page, 'hub-effective-prefix', scope.hubId, scope.tableId, scope.prefix!)
    await expect(row.first()).toBeVisible()
    await expect(cue(page)).toHaveCount(await row.count())
    await expect(row.first()).toBeFocused()
    await page.getByRole('button', { name: translate(language, 'Move {0} to left', translate(language, 'BGP table')), exact: true }).click()
    await expect(cue(page).first()).toBeVisible()
    const tableSelect = page.getByTestId('aznet-control-rib-card').getByRole('combobox')
    await tableSelect.selectOption('noneRouteTable')
    await expect(cue(page)).toHaveCount(0)
    await show.click()
    await expect(tableSelect).toHaveValue(scope.tableId)
    const filter = page.getByTestId('aznet-control-rib-card').getByRole('searchbox')
    await filter.fill('192.0.2.0/24')
    await expect(row).toHaveCount(0)
    await show.click()
    await expect(filter).toHaveValue('')
    await expect(row.first()).toBeVisible()
    await page.getByRole('button', { name: translate(language, 'Close {0}', translate(language, 'BGP table')), exact: true }).click()
    await expect(cue(page)).toHaveCount(0)
    await show.click()
    await expect(row.first()).toBeVisible()
    expect((await saved(page)).document).toEqual(before.document)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(awards)
  })
}

test('automatic learning requires committed answers and visible fresh inspections, and stops in the background', async ({ page }) => {
  test.setTimeout(60_000)
  await open(page)
  await next(page)
  const task = bundle.lessons[0].tasks[1]
  const check = bundle.checks.find((entry) => entry.id === task.checkId)!
  if (check.kind !== 'quiz.answered') throw new Error('Quiz required')
  const correct = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
  const wrong = check.params.choices.find((choice) => choice.id !== check.params.correctChoiceId)!
  await sidebar(page).getByRole('radio', { name: wrong.text.en, exact: true }).check()
  await sidebar(page).getByRole('button', { name: runnerLabels.submit.en, exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-feedback')).toContainText(runnerLabels.incorrect.en)
  await sidebar(page).getByRole('radio', { name: correct.text.en, exact: true }).check()
  await page.waitForTimeout(2200)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: runnerLabels.submit.en, exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-debrief')).toContainText(correct.feedback.en)
  await advanceLearningTask(page)
  await next(page)
  await createLessonPeering(page, 'en', 'app', 'partner')
  await createLessonPeering(page, 'en', 'partner', 'tenant')
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  await page.getByTestId('aznet-effective-route-table').evaluate((element) => {
    const bounds = element.getBoundingClientRect(), cover = document.createElement('div')
    cover.id = 'inspection-test-cover'
    Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '999999', background: '#fff' })
    document.body.append(cover)
  })
  await page.waitForTimeout(1800)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
  await page.evaluate(() => {
    document.getElementById('inspection-test-cover')!.remove()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(2200)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await next(page)
  expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)).completions).toHaveLength(4)
})

test('sidebar is non-modal, has no JSON or picker, confirms loading and pauses without losing its place', async ({ page }) => {
  await open(page)
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await expect(sidebar(page).locator('textarea,select,pre')).toHaveCount(0)
  await learningOptions(page)
  await sidebar(page).getByText('Learning path and completed-task review', { exact: true }).click()
  await expect(sidebar(page).getByText(/Build a peering chain.*Locked/)).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  await sidebar(page).getByRole('button', { name: sidebarLabels.load.en, exact: true }).click()
  await expect(page.getByTestId('practice-workspace-bar')).toContainText('your normal design is kept separately')
  await learningOptions(page)
  await sidebar(page).getByRole('button', { name: sidebarLabels.restart.en, exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  await next(page)
  await page.getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.address')
  await expect(sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true })).toHaveCount(0)
  await expect(sidebar(page).getByRole('button', { name: sidebarLabels.load.en, exact: true })).toBeVisible()
  await expect(cue(page)).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: sidebarLabels.pause.en, exact: true }).click()
  await expect(sidebar(page)).toHaveCount(0)
  await expect(page.getByTestId('learning-open').locator('xpath=ancestor::details[1]').locator(':scope > summary')).toBeFocused()
  await openLearning(page)
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.address')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
})

test('exact subnet routes recover after closure, selection changes, movement and resize', async ({ page }) => {
  await open(page)
  await load(page)
  const original = (await saved(page)).document
  const show = () => showLocalRouteGuidance(page)
  await show()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('app-work')
  const table = page.getByTestId('aznet-effective-route-table')
  await expect(table).toHaveAttribute('data-learning-anchor', guidanceAnchor('effective-table', 'app', 'app-work'))
  await page.getByRole('button', { name: 'Move Effective routes to left', exact: true }).click()
  await expect.poll(async () => Math.abs((await cue(page).boundingBox())!.x - (await table.boundingBox())!.x)).toBeLessThan(3)
  await page.getByTestId('aznet-subnet-selector').selectOption('partner-work')
  await expect(cue(page)).toHaveCount(0)
  await show()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('app-work')
  await page.getByRole('button', { name: 'Close Effective routes', exact: true }).click()
  await expect(cue(page)).toHaveCount(0)
  await show()
  await page.setViewportSize({ width: 1100, height: 850 })
  await expect.poll(async () => (await cue(page).boundingBox())!.width).toBeGreaterThan(10)
  expect((await saved(page)).document).toEqual(original)
})

test('nested peering guidance follows the submenu without executing its configuration', async ({ page }) => {
  await seedCurrentTask(page, 'v2-peering.connect')
  await open(page)
  const original = (await saved(page)).document
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  const parent = anchor(page, 'peer-menu', 'app')
  await expect(parent).toBeFocused()
  await page.keyboard.press('ArrowRight')
  const destination = anchor(page, 'peer-target', 'app', 'partner')
  await expect(destination).toBeFocused()
  await expect.poll(async () => Math.abs((await cue(page).boundingBox())!.y - (await destination.boundingBox())!.y)).toBeLessThan(3)
  expect((await saved(page)).document).toEqual(original)
  await page.keyboard.press('Escape')
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
})

for (const preview of [true]) test(`${preview ? 'new' : 'legacy'} UI route-table guidance preserves typing and recovers from missing association`, async ({ page }) => {
  await page.addInitScript(preview => localStorage.setItem('aznet-ui-preview:v1', String(preview)), preview)
  let delayEditor = false
  let releaseEditor!: () => void
  const editorReady = new Promise<void>(resolve => { releaseEditor = resolve })
  await page.route('**/src/VnetCommunityEditor.tsx*', async route => {
    if (delayEditor) await editorReady
    await route.continue()
  })
  page.on('close', releaseEditor)
  const { task } = await seedCurrentTask(page, 'v2-firewall.summary')
  await open(page)
  await createLessonPeering(page, 'en', 'app', 'hub')
  delayEditor = true
  const guide = bundle.guidance.find((entry) => task.guidanceIds.includes(entry.id) && entry.action === 'route-table.configure')!
  const show = sidebar(page).getByTestId(`learning-guide-${guide.id}`)
  await show.click()
  const route = anchor(page, 'udr-route', 'app', 'app-work', 'app-policy', 'private-summary')
  const original = (await saved(page)).document
  await expect(cue(page)).toHaveCount(1)
  expect((await saved(page)).document).toEqual(original)
  const name = route.locator('input[type="text"]').first()
  const originalName = await name.inputValue()
  await name.fill('Learner inspection route')
  releaseEditor()
  await expect(page.getByRole('textbox', { name: 'VNet BGP community', exact: true, includeHidden: true })).toBeAttached()
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
  await expect(cue(page)).toHaveCount(1)
  await page.getByTestId('aznet-rt-card-app-policy').getByRole('button', { name: /^Dissociate / }).click()
  await expect(sidebar(page).getByRole('status')).toContainText('no longer associated')
  await expect(cue(page)).toHaveCount(0)
  await load(page)
  await createLessonPeering(page, 'en', 'app', 'hub')
  await show.click()
  await expect(name).toHaveValue(originalName)
  await expect(cue(page)).toHaveCount(1)
})

test('missing-target guidance does not select another entity or award previous practice credit', async ({ page }) => {
  await seedCurrentTask(page, 'v2-peering.inspect-local')
  await page.addInitScript((key) => {
    const practice = JSON.parse(localStorage.getItem(key)!)
    practice.document.topology.vnets.find((vnet: { id: string }) => vnet.id === 'app').subnets = []
    localStorage.setItem(key, JSON.stringify(practice))
    localStorage.setItem('aznet-simulator:practice:v1', 'legacy original')
  }, practiceWorkspaceKey)
  await open(page)
  const original = await saved(page)
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  await expect(sidebar(page).getByRole('status').filter({ hasText: 'no longer exists' })).toBeVisible()
  await expect(cue(page)).toHaveCount(0)
  expect(await saved(page)).toEqual(original)
  expect(await page.evaluate(() => localStorage.getItem('aznet-simulator:practice:v1'))).toBe('legacy original')
  expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)).completions).toHaveLength(0)
})

test('default mobile packet guidance reveals the exact native probe without changing practice or awards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
  const { task } = await seedCurrentTask(page, 'v2-nva-ha.inspect-packet')
  await open(page)
  const check = bundle.checks.find(entry => entry.id === task.checkId)!
  if (check.kind !== 'packet.inspected') throw new Error('Packet task required')
  const before = await saved(page)
  const awards = await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  const panel = page.getByTestId('flow-explorer').getByTestId('packet-flow-panel')
  await expect(panel).toBeVisible()
  for (const [endpoint, label] of [[check.params.packet.source, 'Packet source'], [check.params.packet.target, 'Packet destination']] as const) {
    if (endpoint.kind !== 'workload') throw new Error('Workload probe required')
    await panel.getByLabel(label, { exact: true }).selectOption(JSON.stringify([
      'workload', endpoint.workloadId, endpoint.nicId, endpoint.ipConfigurationId,
    ]))
  }
  if (!await panel.getByLabel('Source port', { exact: true }).isVisible()) {
    await panel.getByRole('checkbox', { name: 'Add traffic details' }).check()
  }
  await panel.getByLabel('Source port', { exact: true }).fill(String(check.params.packet.sourcePort))
  await panel.getByLabel('Destination port', { exact: true }).fill(String(check.params.packet.destinationPort))
  await expect(panel.getByRole('button', { name: 'Run', exact: true })).toBeVisible()
  await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
  expect((await saved(page)).document).toEqual(before.document)
  expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(awards)
  await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
  await expect(sidebar(page)).toBeVisible()
})

test('default mobile table guidance preserves practice and distinguishes an absent prefix from a different lookup table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
  await seedCurrentTask(page, 'v2-segmentation.inspect-source')
  await open(page)
  await learningOptions(page)
  const before = await saved(page)
  const awards = await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)
  const show = sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true })
  await show.click()
  await expect(anchor(page, 'hub-effective-table', 'west-hub', 'red')).toBeVisible()
  await expect(anchor(page, 'hub-effective-prefix', 'west-hub', 'red', '10.103.0.0/16')).toHaveCount(0)
  const selector = page.getByTestId('aznet-control-rib-card').getByRole('combobox')
  await expect(selector).toHaveValue('red')
  await selector.selectOption('noneRouteTable')
  await expect(cue(page)).toHaveCount(0)
  await show.click()
  await expect(selector).toHaveValue('red')
  expect((await saved(page)).document).toEqual(before.document)
  expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(awards)
})

test('default mobile connection guidance never configures the assessed VPN backup before explicit save', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
  await seedCurrentTask(page, 'v2-vpn-backup.enable-backup')
  await open(page)
  const before = await saved(page)
  const awards = await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  const editor = page.getByTestId('aznet-hybrid-connection-editor')
  await expect(editor).toBeVisible()
  const enabled = editor.locator('input[name="enabled"]')
  await expect(enabled).not.toBeChecked()
  await enabled.check()
  await expect(editor.getByRole('button', { name: 'Save connection routing', exact: true })).toBeVisible()
  expect((await saved(page)).document).toEqual(before.document)
  expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(awards)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
})

test('Japanese dark reduced-motion narrow sidebar leaves the canvas usable and restores keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('aznet-theme', 'dark'))
  await open(page)
  await load(page)
  await openWorkspaceMenu(page, 'View')
  await page.locator('header [data-language-selector]').selectOption('ja')
  await page.keyboard.press('Escape')
  const bounds = (await sidebar(page).boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  expect(bounds.height).toBeLessThan(844 / 2)
  await showLocalRouteGuidance(page, 'ja')
  await expect(cue(page)).toHaveCount(1)
  await sidebar(page).getByRole('button', { name: sidebarLabels.pause.ja, exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(sidebar(page)).toHaveCount(0)
  await expect(cue(page)).toHaveCount(0)
  await expect(page.getByTestId('learning-open').locator('xpath=ancestor::details[1]').locator(':scope > summary')).toBeFocused()
})

test('guidance visibility respects fixed containing blocks, menu clipping and covering elements', async ({ page }) => {
  await page.goto('/?mode=full')
  const visibility = await page.evaluate(async () => {
    const path = '/src/learning/guidance-anchors.ts'
    const { visibleGuidanceBox } = await import(path)
    const container = document.createElement('div'), menu = document.createElement('div')
    const target = document.createElement('button'), cover = document.createElement('div')
    Object.assign(container.style, { position: 'fixed', left: '30px', top: '30px', width: '50px', height: '50px', overflow: 'hidden', zIndex: '2147483640' })
    Object.assign(menu.style, { position: 'fixed', left: '130px', top: '130px', width: '120px', height: '80px', overflow: 'hidden' })
    Object.assign(target.style, { position: 'relative', width: '100px', height: '24px', margin: '0' })
    menu.append(target); container.append(menu); document.body.append(container)
    try {
      const viewportFixed = !!visibleGuidanceBox(target)
      target.style.top = '120px'
      const menuClipped = !!visibleGuidanceBox(target)
      target.style.top = '0'; container.style.transform = 'translate(0)'
      const containingBlockClipped = !!visibleGuidanceBox(target)
      container.style.transform = ''
      const bounds = target.getBoundingClientRect()
      Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`, width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '2147483647' })
      document.body.append(cover)
      return { viewportFixed, menuClipped, containingBlockClipped, covered: !!visibleGuidanceBox(target) }
    } finally { container.remove(); cover.remove() }
  })
  expect(visibility).toEqual({ viewportFixed: true, menuClipped: false, containingBlockClipped: false, covered: false })
})

for (const language of ['en', 'ja'] as const) test(`${language}: keyboard advance focuses the new task, without stealing focus on language updates`, async ({ page }) => {
  await open(page)
  const selector = page.locator('header [data-language-selector]')
  await openWorkspaceMenu(page, 'View')
  await selector.selectOption(language)
  await page.keyboard.press('Escape')
  await next(page, 1, language)
  const heading = sidebar(page).getByRole('heading', { name: bundle.lessons[0].tasks[1].title[language], exact: true })
  await expect(heading).toBeFocused()
  await expect(heading).toHaveAttribute('tabindex', '-1')
  await openWorkspaceMenu(page, 'View')
  await selector.focus()
  await selector.selectOption(language === 'en' ? 'ja' : 'en')
  await expect(selector).toBeFocused()
})

test('failed optional sidebar loading preserves the canvas and supports explicit reload recovery', async ({ page }) => {
  await page.route('**/src/learning/LearningDialog.tsx*', (route) => route.abort())
  await page.goto('/?mode=full')
  await openLearning(page)
  await expect(page.getByRole('status').filter({ hasText: 'Learning tools could not load' })).toBeVisible()
  await expect(sidebar(page)).toHaveCount(0)
  await page.unroute('**/src/learning/LearningDialog.tsx*')
  await page.getByRole('button', { name: 'Reload', exact: true }).click()
  await openLearning(page)
  await expect(sidebar(page)).toBeVisible()
})
