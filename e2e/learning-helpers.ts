import { expect, type Page } from '@playwright/test'
import '../src/packet-messages-ja'
import '../src/flow-explorer-messages-ja'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import type { CourseBundle } from '../src/learning/course-contract'
import { orderedTasks } from '../src/learning/runner'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { guidanceAnchor } from '../src/learning/guidance'
import { runnerLabels } from '../src/learning/runner-content'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { practiceLabels } from '../src/learning/practice-content'
import { inspectionScope, selectPrimaryGuidance } from '../src/learning/task-guidance'
import { openWorkspaceActions } from './document-action-helpers'
import { translate } from '../src/messages'
import type { CourseCheck } from '../src/learning/course-contract'

export const learningSidebar = (page: Page) => page.getByTestId('learning-sidebar')
export const learningAnchor = (page: Page, ...scope: string[]) =>
  page.locator(`[data-learning-anchor=${JSON.stringify(guidanceAnchor(...scope))}]`)

export function currentCurriculumStorageState() {
  return { cookies: [], origins: [{ origin: new URL(process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173').origin,
    localStorage: [
      { name: 'aznet-ui-preview:v1', value: 'false' },
      { name: guidedProgressKey, value: JSON.stringify({ version: 1, policyVersion: 1,
        completions: [] }) },
    ],
  }] }
}

export function completionFixture(bundle: CourseBundle, count = orderedTasks(bundle).length) {
  return orderedTasks(bundle).slice(0, count).map(({ lesson, task }, revision) => ({
    courseId: bundle.course.id, contentVersion: bundle.course.contentVersion,
    lessonId: lesson.id, taskId: task.id, assessmentVersion: task.assessmentVersion,
    checkId: task.checkId, awardId: task.awardId, points: task.points, title: task.title,
    sessionId: 'regression-fixture', revision, scope: 1, engineVersion: 'fixture',
    completedAt: '2026-11-18T12:00:00.000Z',
  }))
}

/** Seed prior progress only for isolated UI regressions, not native journey coverage. */
export async function seedCurrentTask(page: Page, taskId: string, language: 'en' | 'ja' = 'en') {
  const tasks = orderedTasks(curriculumV2Bundle)
  const index = tasks.findIndex(({ task }) => task.id === taskId)
  if (index < 0) throw new Error(`Unknown current task: ${taskId}`)
  const { lesson, task } = tasks[index]
  const document = curriculumV2Bundle.scenarios.find((scenario) => scenario.id === lesson.scenarioId)!.document
  await page.addInitScript(({ language, completions, document, courseId, scenarioId, progressKey, practiceKey }) => {
    localStorage.setItem('vwan-visual-topology:language:v1', language)
    if (!sessionStorage.getItem('current-task-fixture')) {
      localStorage.setItem(progressKey, JSON.stringify({ version: 1, policyVersion: 1, completions }))
      localStorage.setItem(practiceKey, JSON.stringify({ version: 1, courseId, scenarioId,
        returnProvider: 'azure-net', active: true, document }))
      sessionStorage.setItem('current-task-fixture', 'true')
    }
  }, { language, completions: completionFixture(curriculumV2Bundle, index), document,
    courseId: curriculumV2Bundle.course.id, scenarioId: lesson.scenarioId,
    progressKey: guidedProgressKey, practiceKey: practiceWorkspaceKey })
  return { lesson, task }
}

export async function openLearningMenu(page: Page) {
  await openWorkspaceActions(page)
  const menu = page.locator('.presentation-group').filter({ has: page.getByTestId('learning-open') })
  if (await menu.count() && await menu.getAttribute('open') === null) await menu.locator(':scope > summary').click()
}

export async function openLearning(page: Page) {
  await openLearningMenu(page)
  await page.getByTestId('learning-open').click()
  await page.getByTestId('learning-start').click()
}

export async function learningAdvancedOptions(page: Page) {
  const options = page.getByTestId('learning-advanced')
  if (!await options.evaluate((element) => (element as HTMLDetailsElement).open)) await options.locator('summary').click()
}

export async function advanceLearningTask(page: Page, language: 'en' | 'ja' = 'en') {
  await expect(learningSidebar(page).getByTestId('learning-debrief')).toBeVisible()
  if (await learningSidebar(page).getByTestId('learning-belt-earned').count()) {
    const celebration = page.getByTestId('learning-belt-dialog')
    if (await celebration.count()) await celebration.getByRole('button', { name: language === 'ja' ? '学習に戻る' : 'Continue learning', exact: true }).click()
  }
  await learningSidebar(page).getByRole('button', { name: runnerLabels.next[language], exact: true }).click()
}

export async function learningOptions(page: Page, language: 'en' | 'ja' = 'en') {
  const summary = learningSidebar(page).getByText(sidebarLabels.options[language], { exact: true })
  if (!await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) await summary.click()
}

export async function loadLearningNetwork(page: Page, language: 'en' | 'ja' = 'en') {
  await page.bringToFront()
  const sidebar = learningSidebar(page)
  await expect(sidebar.getByRole('button', { name: sidebarLabels.pause[language], exact: true })).toBeVisible()
  const load = sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true })
  const replacesPractice = await page.evaluate((key) => localStorage.getItem(key) !== null, practiceWorkspaceKey)
  if (await load.count()) await load.click()
  else {
    await learningOptions(page, language)
    await sidebar.getByRole('button', { name: sidebarLabels.restart[language], exact: true }).click()
    await sidebar.getByText(sidebarLabels.options[language], { exact: true }).click()
  }
  if (replacesPractice) await sidebar.getByRole('button', { name: sidebarLabels.confirm[language], exact: true }).click()
  await expect(page.getByTestId('practice-workspace-bar')).toContainText(practiceLabels.practiceProtected[language])
  await expect(sidebar.getByRole('button', { name: sidebarLabels.pause[language], exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(sidebar.locator('[data-learning-confirm]')).toHaveCount(0)
}

export async function createLessonPeering(page: Page, language: 'en' | 'ja' = 'en', vnetAId = 'app', vnetBId = 'partner') {
  await learningSidebar(page).getByRole('button', { name: sidebarLabels.show[language], exact: true }).first().click()
  await learningAnchor(page, 'peer-menu', vnetAId).click()
  await learningAnchor(page, 'peer-target', vnetAId, vnetBId).click()
}

export async function traceNativeLearningPath(page: Page, path: {
  sourceKey: string; destinationKey: string; sourceAddress: string; destinationAddress: string
}, language: 'en' | 'ja', entrySubnetId = 'app-work') {
  await page.bringToFront()
  const task = learningSidebar(page).getByTestId('learning-task')
  const taskId = await task.count() ? await task.getAttribute('data-task-id') : null
  await page.getByTestId(`aznet-subnet-${entrySubnetId}`).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-source-select').selectOption(path.sourceKey)
  await page.getByTestId('aznet-trace-dest-select').selectOption(path.destinationKey)
  const explorer = page.getByTestId('flow-explorer')
  await explorer.getByLabel(translate(language, 'Assumed source IPv4 address'), { exact: true })
    .or(explorer.getByLabel(translate(language, 'Query source IPv4 address'), { exact: true })).fill(path.sourceAddress)
  await explorer.getByLabel(translate(language, 'Assumed destination IPv4 address'), { exact: true })
    .or(explorer.getByLabel(translate(language, 'Lookup destination IPv4 address'), { exact: true })).fill(path.destinationAddress)
  await page.getByTestId('aznet-run-trace-btn').click()
  const evidence = explorer.locator('details.flow-all-evidence')
  if (!await evidence.evaluate((element) => (element as HTMLDetailsElement).open)) await evidence.locator(':scope > summary').click()
  for (const id of ['aznet-forward-hops', 'aznet-reverse-hops']) {
    const direction = page.getByTestId(id)
    await direction.scrollIntoViewIfNeeded()
    await expect(direction).toBeVisible()
    if (await direction.getAttribute('data-learning-observation') !== null) {
      await expect.poll(async () => await direction.getAttribute('data-learning-observation') === 'accepted'
        || taskId !== null && await task.getAttribute('data-task-id') === taskId
          && await task.getByTestId('learning-debrief').count() > 0).toBe(true)
    } else await page.waitForTimeout(950)
  }
  await explorer.getByRole('button', { name: translate(language, 'Back to topology'), exact: true }).click()
}

export async function nativeLearningEvidence(page: Page, check: CourseCheck, language: 'en' | 'ja') {
  if ('path' in check.params && check.params.path) await traceNativeLearningPath(page, check.params.path, language)
}

/** Drive real controls and checks, never mutate browser progress or inject completion. */
export async function completeLearningTasks(page: Page, count = 1, language: 'en' | 'ja' = 'en') {
  await page.bringToFront()
  const sidebar = learningSidebar(page)
  for (let index = 0; index < count; index++) {
    const taskId = await sidebar.getByTestId('learning-task').getAttribute('data-task-id')
    const bundle = curriculumV2Bundle
    const lesson = bundle.lessons.find((item) => item.tasks.some((task) => task.id === taskId))!
    const task = lesson.tasks.find((item) => item.id === taskId)!
    const check = bundle.checks.find((item) => item.id === task.checkId)!
    if (await sidebar.getByTestId('learning-next').count()) {
      await advanceLearningTask(page, language)
      await expect(sidebar.locator(`[data-task-id="${taskId}"]`)).toHaveCount(0)
      continue
    }
    if (bundle.course.preparation === 'ungraded'
      && await sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true }).isVisible()) {
      await loadLearningNetwork(page, language)
    }
    if (check.kind === 'scenario.loaded') {
      const current = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), practiceWorkspaceKey)
      if (!current?.active || current.courseId !== bundle.course.id) await loadLearningNetwork(page, language)
      else await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.scenarioId, practiceWorkspaceKey),
        { timeout: 15_000 }).toBe(lesson.scenarioId)
    }
    if (check.kind === 'quiz.answered') {
      const choice = check.params.choices.find((item) => item.id === check.params.correctChoiceId)!
      await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
      await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
    }
    if (inspectionScope(check)) {
      await nativeLearningEvidence(page, check, language)
      if (check.kind === 'routes.inspected') {
        const cues = task.guidanceIds.map((id) => bundle.guidance.find((cue) => cue.id === id)!)
        for (let remaining = cues.length; remaining > 0; remaining--) {
          const current = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), practiceWorkspaceKey)
          const cue = selectPrimaryGuidance(current.document, check, cues)
          if (cue?.action !== 'peering.command') break
          await createLessonPeering(page, language, cue.params.vnetAId, cue.params.vnetBId)
        }
      }
      await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
    }
    if (check.kind === 'vnet.peered') await createLessonPeering(page, language, check.params.vnetAId, check.params.vnetBId)
    const repair = task.guidanceIds.map((id) => bundle.guidance.find((item) => item.id === id)!)
      .find((target) => target.action === 'route-table.configure')
    if (check.kind === 'requirements.satisfied' && repair?.action === 'route-table.configure') {
      await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
      const { vnetId, subnetId, routeTableId, routeId } = repair.params
      await learningAnchor(page, 'udr-route', vnetId, subnetId, routeTableId, routeId!).locator('input[type="checkbox"]').uncheck()
    }
    await advanceLearningTask(page, language)
    await expect(sidebar.locator(`[data-task-id="${taskId}"]`)).toHaveCount(0)
  }
}
