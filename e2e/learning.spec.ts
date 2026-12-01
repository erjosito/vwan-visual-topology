import { test, expect, type Page } from '@playwright/test'
import { guidanceAnchor } from '../src/learning/guidance'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { exampleCourse } from '../src/learning/course-examples'
import { openLearning, advanceLearningTask, completeLearningTasks as next, learningOptions, loadLearningNetwork as load } from './learning-helpers'
import { runnerLabels } from '../src/learning/runner-content'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { orderedTasks } from '../src/learning/runner'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { loadLanguage, translate } from '../src/messages'

const sidebar = (page: Page) => page.getByTestId('learning-sidebar')
const cue = (page: Page) => page.locator('.learning-cue')
const saved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), practiceWorkspaceKey)
const anchor = (page: Page, ...scope: string[]) => page.locator(`[data-learning-anchor=${JSON.stringify(guidanceAnchor(...scope))}]`)

test.beforeEach(async ({ page }) => {
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, policyVersion: 1, completions: [], enrollment: 'azure-networking-preview',
    }))
  }, guidedProgressKey)
})

async function open(page: Page) {
  await page.goto('/?mode=full')
  await openLearning(page)
  await expect(sidebar(page)).toBeVisible()
}

for (const language of ['en', 'ja'] as const) for (const taskId of ['wan.verify', 'capstone.verify']) {
  test(`${language}: exact hub-table guidance for ${taskId} recovers its prefix without editing or granting evidence`, async ({ page }) => {
    await loadLanguage(language)
    const tasks = orderedTasks(exampleCourse)
    const target = tasks.findIndex(({ task }) => task.id === taskId)
    const { lesson, task } = tasks[target]
    const document = structuredClone(exampleCourse.scenarios.find((scenario) => scenario.id === lesson.scenarioId)!.document)
    const guidance = exampleCourse.guidance.find((cue) => task.guidanceIds.includes(cue.id))!
    if (guidance.action !== 'hub-routes.open') throw new Error('Hub guidance required')
    const completions = tasks.slice(0, target).map(({ lesson, task }, revision) => ({
      courseId: exampleCourse.course.id, contentVersion: exampleCourse.course.contentVersion,
      lessonId: lesson.id, taskId: task.id, assessmentVersion: task.assessmentVersion,
      checkId: task.checkId, awardId: task.awardId, points: task.points, title: task.title,
      sessionId: 'prior-tasks', revision, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00.000Z',
    }))
    await page.addInitScript(({ language, completions, document, scenarioId, progressKey, practiceKey }) => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem(progressKey, JSON.stringify({ version: 1, policyVersion: 1, enrollment: 'azure-networking-preview', completions }))
      localStorage.setItem(practiceKey, JSON.stringify({ version: 1, courseId: 'azure-networking-preview',
        scenarioId, returnProvider: 'azure-net', active: true, document }))
    }, { language, completions, document, scenarioId: lesson.scenarioId, progressKey: guidedProgressKey, practiceKey: practiceWorkspaceKey })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/')
    await openLearning(page)
    await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', taskId)
    await learningOptions(page, language)
    const before = await saved(page)
    const awards = await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
    const show = sidebar(page).getByRole('button', { name: sidebarLabels.show[language], exact: true })
    const scope = guidance.params
    await show.click()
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
    await expect(page.getByTestId('learning-record-inspection')).toHaveCount(0)
    await expect(sidebar(page).getByRole('button', { name: runnerLabels.continue[language], exact: true })).toHaveCount(0)
    expect((await saved(page)).document).toEqual(before.document)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(awards)
  })
}

test('automatic learning requires committed answers and visible fresh inspections, and stops in the background', async ({ page }) => {
  test.setTimeout(60_000)
  await open(page)
  await next(page)
  const taskId = await sidebar(page).getByTestId('learning-task').getAttribute('data-task-id')
  const task = orderedTasks(exampleCourse).find(({ task }) => task.id === taskId)!.task
  const check = exampleCourse.checks.find((entry) => entry.id === task.checkId)!
  if (check.kind !== 'quiz.answered') throw new Error('Quiz required')
  const correct = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
  const wrong = check.params.choices.find((choice) => choice.id !== check.params.correctChoiceId)!
  await sidebar(page).getByRole('radio', { name: wrong.text.en, exact: true }).check()
  await sidebar(page).getByRole('button', { name: runnerLabels.submit.en, exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-feedback')).toContainText(runnerLabels.incorrect.en)
  await sidebar(page).getByRole('radio', { name: correct.text.en, exact: true }).check()
  await page.waitForTimeout(2200)
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', taskId!)
  await expect(sidebar(page).getByRole('button', { name: 'Check task', exact: true })).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: runnerLabels.submit.en, exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-celebration')).toContainText(runnerLabels.success.en)
  await expect(sidebar(page).getByTestId('learning-debrief')).toContainText(correct.feedback.en)
  await advanceLearningTask(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Inspect the starting routes', exact: true })).toBeVisible()
  const inspectionId = await sidebar(page).getByTestId('learning-task').getAttribute('data-task-id')
  await learningOptions(page)
  await sidebar(page).getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  await page.waitForTimeout(1600)
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', inspectionId!)
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  await page.getByTestId('aznet-effective-route-table').evaluate((element) => {
    const bounds = element.getBoundingClientRect(), cover = document.createElement('div')
    cover.id = 'inspection-test-cover'
    Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '999999', background: '#fff' })
    document.body.append(cover)
  })
  await page.waitForTimeout(1800)
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', inspectionId!)
  await page.evaluate(() => {
    document.getElementById('inspection-test-cover')!.remove()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(2200)
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', inspectionId!)
  await expect(sidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advanceLearningTask(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Peer VNet A with VNet B', exact: true })).toBeVisible()
  expect((await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)).completions).toHaveLength(3)
})

test('sidebar is non-modal, has no JSON or picker, confirms loading and pauses without losing its place', async ({ page }) => {
  await open(page)
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await expect(sidebar(page).locator('textarea,select,pre')).toHaveCount(0)
  await expect(sidebar(page)).not.toContainText('Local practice only. No account')
  await expect(sidebar(page).getByRole('button', { name: 'Complete task & continue', exact: true })).toHaveCount(0)
  await learningOptions(page)
  await sidebar(page).getByText('Learning path and completed-task review', { exact: true }).click()
  await expect(sidebar(page).getByText('Peer VNet A with VNet B — Locked', { exact: true })).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Load practice network', exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  await next(page, 2)
  await expect(sidebar(page).getByRole('heading', { name: 'Inspect the starting routes', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Return to my design', exact: true }).click()
  await expect(sidebar(page).getByRole('heading', { name: 'Inspect the starting routes', exact: true })).toBeVisible()
  await expect(sidebar(page).getByRole('button', { name: 'Show me where', exact: true })).toHaveCount(0)
  await expect(sidebar(page).getByRole('button', { name: sidebarLabels.load.en, exact: true })).toBeVisible()
  await expect(cue(page)).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  await sidebar(page).getByRole('button', { name: 'Pause learning', exact: true }).click()
  await expect(sidebar(page)).toHaveCount(0)
  await expect(page.getByTestId('learning-open')).toBeFocused()
  await openLearning(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Inspect the starting routes', exact: true })).toBeVisible()
})

test('exact subnet routes recover after closure, selection changes, movement and resize without stealing focus', async ({ page }) => {
  await open(page); await next(page, 2)
  await learningOptions(page)
  const original = (await saved(page)).document
  const show = sidebar(page).getByRole('button', { name: 'Show me where', exact: true })
  await show.click()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('work-a')
  await expect(cue(page)).toHaveCount(1)
  const table = page.getByTestId('aznet-effective-route-table')
  await expect(table).toHaveAttribute('data-learning-anchor', guidanceAnchor('effective-table', 'a', 'work-a'))
  await page.getByRole('button', { name: 'Move Effective routes to left', exact: true }).click()
  await expect.poll(async () => Math.abs((await cue(page).boundingBox())!.x - (await table.boundingBox())!.x)).toBeLessThan(3)
  await page.getByTestId('aznet-subnet-selector').selectOption('work-b')
  await expect(cue(page)).toHaveCount(0)
  await show.click()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('work-a')
  await expect(cue(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Close Effective routes', exact: true }).click()
  await expect(cue(page)).toHaveCount(0)
  await show.click()
  await expect(cue(page)).toHaveCount(1)
  await page.setViewportSize({ width: 1100, height: 850 })
  await expect.poll(async () => (await cue(page).boundingBox())!.width).toBeGreaterThan(10)
  expect((await saved(page)).document).toEqual(original)
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  await advanceLearningTask(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Peer VNet A with VNet B', exact: true })).toBeVisible()
})

test('nested peering cues name A-to-B, follow the submenu and never execute its configuration', async ({ page }) => {
  test.setTimeout(60_000)
  await open(page); await next(page, 3)
  const taskId = await sidebar(page).getByTestId('learning-task').getAttribute('data-task-id')
  await learningOptions(page)
  const original = (await saved(page)).document
  const show = sidebar(page).getByRole('button', { name: 'Show me where', exact: true })
  await show.click()
  const parent = anchor(page, 'peer-menu', 'a')
  await expect(parent).toBeVisible()
  await expect(cue(page)).toHaveCount(1)
  await expect(parent).toBeFocused()
  await page.keyboard.press('ArrowRight')
  const destination = anchor(page, 'peer-target', 'a', 'b')
  await expect(destination).toBeFocused()
  await expect.poll(async () => Math.abs((await cue(page).boundingBox())!.y - (await destination.boundingBox())!.y)).toBeLessThan(3)
  expect((await saved(page)).document).toEqual(original)
  await page.keyboard.press('Enter')
  await expect(sidebar(page).getByRole('status')).toContainText('already have a peering')
  await expect(cue(page)).toHaveCount(0)
  expect((await saved(page)).document.topology.vnetPeerings).toHaveLength(1)
  await show.click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.getByRole('button', { name: '↶ Undo', exact: true }).click()
  await expect(sidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', taskId!)
  expect((await saved(page)).document.topology.vnetPeerings).toHaveLength(0)
  await page.getByRole('button', { name: '↷ Redo', exact: true }).click()
  await sidebar(page).getByText(sidebarLabels.options.en, { exact: true }).click()
  await advanceLearningTask(page)
  await expect(sidebar(page).locator(`[data-task-id="${taskId}"]`)).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await page.getByTestId('aznet-subnet-selector').selectOption('work-b')
  await expect(page.getByTestId('learning-record-inspection')).toHaveCount(0)
  await page.getByTestId('aznet-subnet-selector').selectOption('work-a')
  await advanceLearningTask(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Verify the forward and return paths', exact: true })).toBeVisible()
})

for (const preview of [false, true]) test(`${preview ? 'new' : 'legacy'} UI route-table guidance scopes prefix candidates and exact route, preserves typing, and recovers from missing association`, async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(preview => localStorage.setItem('aznet-ui-preview:v1', String(preview)), preview)
  let delayEditor = false
  let releaseEditor!: () => void
  const editorReady = new Promise<void>((resolve) => { releaseEditor = resolve })
  // Reveal any late editor import only after typing, exposing layout shifts above the guided row.
  await page.route('**/src/VnetCommunityEditor.tsx*', async (route) => {
    if (delayEditor) await editorReady
    await route.continue()
  })
  page.on('close', releaseEditor)
  await open(page)
  delayEditor = true
  await next(page, 8)
  const original = (await saved(page)).document
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await expect(cue(page)).toHaveCount(2)
  await next(page)
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  const route = anchor(page, 'udr-route', 'a', 'work-a', 'blocking', 'drop-b')
  await expect(route.locator('input').nth(1)).toHaveValue('Drop B')
  await expect(cue(page)).toHaveCount(1)
  expect((await saved(page)).document).toEqual(original)
  const name = route.locator('input').nth(1)
  await name.fill('Learner drop route')
  releaseEditor()
  await expect(page.getByRole('textbox', { name: 'VNet BGP community', exact: true, includeHidden: true })).toBeAttached()
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
  await expect(cue(page)).toHaveCount(1)
  await learningOptions(page)
  await page.getByTestId('aznet-rt-card-blocking').getByRole('button', { name: /^Dissociate / }).click()
  await expect(sidebar(page).getByRole('status')).toContainText('no longer associated')
  await expect(cue(page)).toHaveCount(0)
  await load(page)
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await expect(route.locator('input').nth(1)).toHaveValue('Drop B')
  await expect(cue(page)).toHaveCount(1)
  await expect(sidebar(page).getByTestId('learning-feedback')).toHaveCount(0)
  await next(page, 2)
  await expect(sidebar(page).getByRole('heading', { name: 'Open the partial-outage incident', exact: true })).toBeVisible()
  await expect(sidebar(page).getByTestId('learning-debrief')).toBeVisible()
  await expect(sidebar(page).getByTestId('learning-completion-count')).toHaveText('12 / 40 Completed')
  await learningOptions(page)
  await sidebar(page).getByText('Learning path and completed-task review', { exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Peer VNet A with VNet B — Completed', exact: true }).click()
  await learningOptions(page)
  await sidebar(page).getByRole('button', { name: 'Replay this lesson', exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Start lesson replay', exact: true }).click()
  await expect(sidebar(page).getByRole('heading', { name: 'Load the practice network', exact: true })).toBeVisible()
  await expect(sidebar(page).getByTestId('learning-completion-count')).toHaveText('12 / 40 Completed')
})

test('missing-target guidance does not select another entity or award legacy credit', async ({ page }) => {
  const document = structuredClone(exampleCourse.scenarios[0].document)
  if (document.mode === 'vwan') throw new Error('Wrong fixture')
  document.topology.vnets[0].subnets = []
  await page.addInitScript(({ document, key }) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, courseId: 'azure-networking-preview', scenarioId: 'two-vnets', returnProvider: 'azure-net', active: true, document }))
    localStorage.setItem('aznet-simulator:practice:v1', 'legacy original')
  }, { document, key: practiceWorkspaceKey })
  await page.goto('/')
  await openLearning(page)
  await next(page, 2)
  const original = await saved(page)
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await expect(sidebar(page).getByRole('status').filter({ hasText: 'no longer exists' })).toBeVisible()
  await expect(cue(page)).toHaveCount(0)
  expect(await saved(page)).toEqual(original)
  expect(await page.evaluate(() => localStorage.getItem('aznet-simulator:practice:v1'))).toBe('legacy original')
})

test('all six missions reach black belt through scoped repairs without touching the normal design', async ({ page }) => {
  test.setTimeout(300_000)
  const normal = structuredClone(exampleCourse.scenarios[0].document.topology)
  normal.name = 'Normal design kept outside practice'
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }
  }, normal)
  await open(page)
  const original = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await next(page, 14)
  await expect(sidebar(page).getByRole('heading', { name: 'Restore the application path', exact: true })).toBeVisible()
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  const broad = anchor(page, 'udr-route', 'a', 'work-a', 'blocking', 'broad-discard').locator('input[type="checkbox"]')
  await broad.uncheck()
  await expect(sidebar(page).getByTestId('learning-feedback')).toContainText('does not yet meet')
  await expect(sidebar(page).getByRole('button', { name: 'Complete task & continue', exact: true })).toHaveCount(0)
  await broad.check()
  await next(page, 3)
  await expect(page.getByTestId('learning-status')).toContainText('Green belt · 325 points')
  await next(page, 3)
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('gateway')
  await next(page)
  await expect(page.getByTestId('learning-status')).toContainText('375 points')
  await next(page, 3)
  await expect(page.getByTestId('learning-status')).toContainText('Blue belt · 550 points')
  await next(page, 3)
  await next(page, 5)
  await expect(page.getByTestId('learning-status')).toContainText('Brown belt · 875 points')
  await next(page, 4)
  await expect(sidebar(page).getByRole('heading', { name: 'Find the remaining reverse-path fault', exact: true })).toBeVisible()
  await sidebar(page).getByRole('button', { name: 'Show me where', exact: true }).click()
  await expect(page.getByTestId('aznet-subnet-selector')).toHaveValue('work-b')
  await next(page)
  await expect(page.getByTestId('learning-status')).toContainText('1020 points')
  await next(page, 3)
  await expect(sidebar(page).getByRole('heading', { name: 'Routing foundations complete', exact: true })).toBeVisible()
  await expect(sidebar(page).getByTestId('learning-completion-count')).toHaveText('40 / 40 Completed')
  await expect(page.getByTestId('learning-status')).toContainText('Black belt · 1325 points')
  const earned = await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
  await page.getByTestId('learning-status').click()
  const statusDetails = page.getByTestId('learning-status-details')
  await expect(statusDetails).toContainText('Routing foundations · Original edition - Black belt · 1325 points')
  await expect(statusDetails).toContainText('Planned tracks do not change this achievement.')
  await statusDetails.getByTestId('learning-tracks').locator('summary').click()
  await expect(statusDetails.getByRole('region', { name: 'Planned tracks', exact: true }).getByRole('listitem')).toHaveCount(2)
  await statusDetails.getByRole('button', { name: 'Close learning status', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('Black belt · 1325 points')
  await openLearning(page)
  await expect(sidebar(page).getByRole('heading', { name: 'Routing foundations complete', exact: true })).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(earned)
  await page.getByRole('button', { name: 'Return to my design', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
})

test('Japanese dark reduced-motion narrow sidebar leaves the canvas usable and restores keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('aznet-theme', 'dark'))
  await open(page); await next(page, 3)
  await page.locator('header [data-language-selector]').selectOption('ja')
  await expect(sidebar(page).getByRole('button', { name: 'タスクを完了して続ける', exact: true })).toHaveCount(0)
  const bounds = (await sidebar(page).boundingBox())!
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390)
  expect(bounds.height).toBeLessThan(844 / 2)
  await sidebar(page).getByRole('button', { name: '場所を表示', exact: true }).click()
  await expect(cue(page)).toHaveCount(1)
  await expect(anchor(page, 'peer-menu', 'a')).toBeFocused()
  await expect.poll(async () => Math.abs((await cue(page).boundingBox())!.y - (await anchor(page, 'peer-menu', 'a').boundingBox())!.y)).toBeLessThan(3)
  await sidebar(page).getByRole('button', { name: '学習を一時停止', exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(sidebar(page)).toHaveCount(0)
  await expect(cue(page)).toHaveCount(0)
  await expect(page.getByTestId('learning-open')).toBeFocused()
})

test('guidance visibility respects fixed containing blocks, menu clipping and covering elements', async ({ page }) => {
  await page.goto('/?mode=full')
  const visibility = await page.evaluate(async () => {
    const path = '/src/learning/guidance-anchors.ts'
    const { visibleGuidanceBox } = await import(path)
    const container = document.createElement('div')
    const menu = document.createElement('div')
    const target = document.createElement('button')
    const cover = document.createElement('div')
    Object.assign(container.style, { position: 'fixed', left: '30px', top: '30px', width: '50px', height: '50px',
      overflow: 'hidden', zIndex: '2147483640' })
    Object.assign(menu.style, { position: 'fixed', left: '130px', top: '130px', width: '120px', height: '80px',
      overflow: 'hidden' })
    Object.assign(target.style, { position: 'relative', width: '100px', height: '24px', margin: '0' })
    menu.append(target)
    container.append(menu)
    document.body.append(container)
    try {
      const viewportFixed = !!visibleGuidanceBox(target)
      target.style.top = '120px'
      const menuClipped = !!visibleGuidanceBox(target)
      target.style.top = '0'
      container.style.transform = 'translate(0)'
      const containingBlockClipped = !!visibleGuidanceBox(target)
      container.style.transform = ''
      const bounds = target.getBoundingClientRect()
      Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
        width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '2147483647' })
      document.body.append(cover)
      return { viewportFixed, menuClipped, containingBlockClipped, covered: !!visibleGuidanceBox(target) }
    } finally { container.remove(); cover.remove() }
  })
  expect(visibility).toEqual({ viewportFixed: true, menuClipped: false, containingBlockClipped: false, covered: false })
})

for (const language of ['en', 'ja'] as const) {
  test(`${language}: keyboard advance focuses the new task, without stealing focus on language updates`, async ({ page }) => {
    await open(page)
    const selector = page.locator('header [data-language-selector]')
    await selector.selectOption(language)
    await load(page, language)
    await advanceLearningTask(page, language)
    const heading = sidebar(page).getByRole('heading', { name: exampleCourse.lessons[0].tasks[1].title[language], exact: true })
    await expect(heading).toBeFocused()
    await expect(heading).toHaveAttribute('tabindex', '-1')
    await selector.focus()
    await selector.selectOption(language === 'en' ? 'ja' : 'en')
    await expect(selector).toBeFocused()
  })
}

test('Japanese dark reduced-motion journey reaches black belt using all forty localized native tasks', async ({ page }) => {
  test.setTimeout(300_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('aznet-theme', 'dark'))
  await open(page)
  await page.locator('header [data-language-selector]').selectOption('ja')
  await next(page, 27, 'ja')
  await next(page, 13, 'ja')
  const completed = sidebar(page).getByRole('heading', { name: 'ルーティングの基礎を完了', exact: true })
  await expect(completed).toBeFocused()
  await expect(sidebar(page).getByTestId('learning-completion-count')).toHaveText('40 / 40 完了')
  await expect(page.getByTestId('learning-status')).toContainText('黒帯 · 1325 ポイント')
  await page.reload()
  await expect(page.getByTestId('learning-status')).toContainText('黒帯 · 1325 ポイント')
  await openLearning(page)
  await expect(completed).toBeVisible()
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
