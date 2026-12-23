import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'
import { guidedProgressKey, legacyProgressKey } from '../src/learning/progress-ledger'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { practiceLockName } from '../src/learning/practice-ownership'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import { orderedTasks } from '../src/learning/runner'
import { currentCurriculumStorageState, seedCurrentTask, openLearning, learningAdvancedOptions, completeLearningTasks, learningOptions, learningSidebar, loadLearningNetwork, nativeLearningEvidence } from './learning-helpers'
import { runnerLabels } from '../src/learning/runner-content'

test.use({ storageState: currentCurriculumStorageState() })

for (const language of ['en', 'ja'] as const) {
  test(`${language}: a newly earned full belt celebrates its topics without advancing the debrief or replaying on reload`, async ({ page }) => {
    test.setTimeout(120_000)
    const reduced = language === 'ja'
    await page.setViewportSize({ width: reduced ? 390 : 1440, height: 1000 })
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await page.addInitScript(({ language, reduced }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', String(!reduced))
      localStorage.setItem('aznet-theme', reduced ? 'dark' : 'light')
    }, { language, reduced })
    const text = (en: string, ja: string) => language === 'ja' ? ja : en
    await seedCurrentTask(page, 'v2-firewall.checkpoint', language)
    await open(page)
    const panel = learningSidebar(page), popup = page.getByTestId('learning-belt-dialog')
    await expect(status(page)).toHaveAccessibleName(new RegExp(text('15 points to Yellow belt', '黄帯まであと 15 ポイント')))
    await expect(panel.getByTestId('learning-belt-progress')).toContainText('Firewall')
    await expect(panel.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-firewall.checkpoint')
    await expect(popup).toHaveCount(0)
    const before = await saved(page, guidedProgressKey)
    const network = await saved(page, practiceWorkspaceKey)
    const normal = await saved(page, 'aznet-visual-topology:v1')
    const check = curriculumV2Bundle.checks.find((entry) => entry.id === 'v2-firewall.checkpoint.check')!
    if (check.kind !== 'quiz.answered') throw new Error('Closing quiz required')
    await panel.getByRole('radio', { name: check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!.text[language], exact: true }).check()
    await panel.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
    await expect(popup).toBeVisible()
    await expect(popup).toHaveAccessibleName(text('Yellow belt earned!', '黄帯を獲得！'))
    await expect(popup.getByTestId('learning-black-belt-badge')).toHaveCount(0)
    await expect(popup).toContainText('Firewall')
    await expect(popup.locator('li')).toHaveText([
      text('Actual Azure Firewall and AzureFirewallSubnet', '実際の Azure Firewall と AzureFirewallSubnet'),
      text('Prefix selection and independent return UDRs', 'プレフィックス選択と独立した応答 UDR'),
    ])
    const dismiss = popup.getByRole('button', { name: text('Continue learning', '学習に戻る'), exact: true })
    await expect(dismiss).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dismiss).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dismiss).toBeFocused()
    expect((await new AxeBuilder({ page }).include('.belt-achievement-dialog').analyze()).violations).toEqual([])
    expect(await popup.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    expect(await popup.locator('.belt-confetti i').first().evaluate((element) => getComputedStyle(element).animationName))
      .toBe(reduced ? 'none' : 'belt-confetti-fall')
    const screenshot = test.info().outputPath(`belt-milestone-${language}.png`)
    await page.screenshot({ path: screenshot })
    await test.info().attach(`belt-milestone-${language}`, { path: screenshot, contentType: 'image/png' })
    const awarded = await saved(page, guidedProgressKey)
    expect(JSON.parse(awarded!).completions.length).toBe(JSON.parse(before!).completions.length + 1)
    expect(await saved(page, practiceWorkspaceKey)).toBe(network)
    expect(await saved(page, 'aznet-visual-topology:v1')).toBe(normal)
    if (reduced) await dismiss.click()
    else await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
    await expect(panel.getByTestId('learning-debrief')).toBeVisible()
    await expect(panel.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-firewall.checkpoint')
    await expect(panel.locator('#learning-debrief-title')).toBeFocused()
    expect(await saved(page, guidedProgressKey)).toBe(awarded)
    await panel.getByTestId('learning-next').click()
    await expect(panel.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-wan.attach-application')
    await expect(popup).toHaveCount(0)
    await expect(panel.getByTestId('learning-belt-progress')).toContainText(text('Managed spoke transit', 'マネージド スポーク転送'))
    await page.reload()
    await expect(status(page)).toHaveAccessibleName(new RegExp(text('Yellow belt', '黄帯')))
    await expect(popup).toHaveCount(0)
    await status(page).click()
    await expect(details(page).getByTestId('learning-black-belt-badge')).toHaveCount(0)
    const outline = details(page).getByTestId('learning-belt-stages')
    await outline.locator('summary').click()
    await expect(outline).toContainText(text('Black belt', '黒帯'))
    await learningAdvancedOptions(page)
    await expect(details(page).getByRole('button', { name: /Switch to|切り替える/ })).toHaveCount(0)
    await details(page).getByRole('button', { name: text('Close learning status', '学習状態を閉じる'), exact: true }).click()
    await openLearning(page)
    await expect(panel.getByTestId('learning-belt-progress')).toContainText(text('Managed spoke transit', 'マネージド スポーク転送'))
    await expect(popup).toHaveCount(0)
  })
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: Black Belt badge celebrates completion and stays downloadable without changing progress`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (language === 'ja') await page.addInitScript(() => localStorage.setItem('aznet-theme', 'dark'))
    await seedCurrentTask(page, 'v2-handover.checkpoint', language)
    await page.goto('/')
    await status(page).click()
    await expect(details(page).getByTestId('learning-black-belt-badge')).toHaveCount(0)
    await details(page).getByRole('button', { name: language === 'ja' ? '学習状態を閉じる' : 'Close learning status', exact: true }).click()
    await openLearning(page)
    const panel = learningSidebar(page), popup = page.getByTestId('learning-belt-dialog')
    const task = curriculumV2Bundle.lessons.find(lesson => lesson.id === 'v2-handover')!.tasks.at(-1)!
    const check = curriculumV2Bundle.checks.find(entry => entry.id === task.checkId)!
    if (check.kind !== 'quiz.answered') throw new Error('Final checkpoint quiz required')
    const practice = await saved(page, practiceWorkspaceKey)
    await panel.getByRole('radio', { name: check.params.choices.find(choice => choice.id === check.params.correctChoiceId)!.text[language], exact: true }).check()
    await panel.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
    await expect(popup).toBeVisible()
    await expect(popup).toHaveAccessibleName(language === 'ja' ? '黒帯を獲得！' : 'Black belt earned!')
    const badge = popup.getByTestId('learning-black-belt-badge')
    await expect(badge).toBeVisible()
    await expect.poll(() => badge.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
    const dismiss = popup.getByRole('button', { name: language === 'ja' ? '学習に戻る' : 'Continue learning', exact: true })
    const download = badge.getByRole('link', { name: language === 'ja' ? 'バッジをダウンロード（PNG）' : 'Download badge (PNG)', exact: true })
    await dismiss.focus()
    await page.keyboard.press('Tab')
    await expect(download).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dismiss).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(download).toBeFocused()
    expect((await new AxeBuilder({ page }).include('.belt-achievement-dialog').analyze()).violations).toEqual([])
    expect(await popup.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const awarded = await saved(page, guidedProgressKey)
    await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
    await expect(panel.getByTestId('learning-debrief')).toBeVisible()
    expect(await saved(page, practiceWorkspaceKey)).toBe(practice)
    await page.reload()
    await expect(popup).toHaveCount(0)
    await status(page).click()
    const retained = details(page).getByTestId('learning-black-belt-badge')
    await expect(retained).toBeVisible()
    expect((await new AxeBuilder({ page }).include('.learning-status-panel').analyze()).violations).toEqual([])
    expect(await details(page).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const downloaded = page.waitForEvent('download')
    await retained.getByRole('link').click()
    const file = await downloaded
    expect(file.suggestedFilename()).toBe('aznetsim-black-belt.png')
    expect(await readFile((await file.path())!)).toEqual(await readFile('public/learning/aznetsim-black-belt.png'))
    expect(await saved(page, guidedProgressKey)).toBe(awarded)
    expect(await saved(page, practiceWorkspaceKey)).toBe(practice)
    await page.screenshot({ path: test.info().outputPath(`black-belt-badge-${language}.png`) })
    if (language === 'en') {
      await page.route('**/learning/aznetsim-black-belt.png', route => route.abort())
      await page.reload()
      await status(page).click()
      const failed = details(page).getByTestId('learning-black-belt-badge')
      await expect(failed.getByRole('alert')).toContainText('The badge could not load')
      await expect(failed.getByRole('link')).toHaveCount(0)
      expect(await saved(page, guidedProgressKey)).toBe(awarded)
    }
  })
}

const status = (page: Page) => page.getByTestId('learning-status')
const statusDescription = (page: Page) => expect.poll(() => status(page).getAttribute('aria-description'))
const details = (page: Page) => page.getByTestId('learning-status-details')
const saved = (page: Page, key: string) => page.evaluate((key) => localStorage.getItem(key), key)
async function open(page: Page) {
  await page.goto('/')
  await openLearning(page)
  await expect(learningSidebar(page)).toBeVisible()
}
async function backup(page: Page, legacy = false) {
  await learningAdvancedOptions(page)
  const downloaded = page.waitForEvent('download')
  await details(page).getByRole('button', { name: legacy ? 'Download previous practice backup' : 'Download learning backup', exact: true }).click()
  return readFile((await (await downloaded).path())!, 'utf8')
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: track overview is informational and planned tracks cannot create progress or practice`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    if (language === 'ja') await page.addInitScript(() => localStorage.setItem('aznet-theme', 'dark'))
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'View')
    await page.locator('header [data-language-selector]').selectOption(language)
    await page.keyboard.press('Escape')
    const name = curriculumV2Bundle.course.title[language]
    const plannedName = language === 'en' ? 'Planned tracks' : '計画中のトラック'
    const plannedStatus = language === 'en' ? 'Planned' : '計画中'
    const titles = language === 'en' ? ['DNS and name resolution', 'Application delivery'] : ['DNS と名前解決', 'アプリケーション配信']
    await statusDescription(page).toContain(name)
    const before = await page.evaluate(({ guided, practice }) => [
      localStorage.getItem(guided), localStorage.getItem(practice), localStorage.getItem('aznet-visual-topology:v1'),
    ], { guided: guidedProgressKey, practice: practiceWorkspaceKey })
    await status(page).click()
    await expect(details(page)).toContainText(`${name} - ${language === 'en' ? 'White belt · 0 points' : '白帯 · 0 ポイント'}`)
    const statusOverview = details(page).getByTestId('learning-tracks')
    await statusOverview.locator('summary').focus()
    await page.keyboard.press('Enter')
    const planned = statusOverview.getByRole('region', { name: plannedName, exact: true })
    for (const title of titles) {
      const entry = planned.getByRole('listitem').filter({ hasText: title })
      await expect(entry).toContainText(`${title} - ${plannedStatus}`)
      await entry.getByText(title, { exact: true }).click()
    }
    await expect(planned.locator('button,a,input,select')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).include('.learning-status-panel').analyze()).violations).toEqual([])
    expect(await details(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await details(page).getByRole('button', { name: language === 'en' ? 'Close learning status' : '学習状態を閉じる', exact: true }).click()
    await openLearning(page)
    const panel = learningSidebar(page)
    await expect(panel.getByTestId('learning-active-track')).toContainText(name)
    await expect(panel.getByTestId('learning-completion-count')).toHaveText(`0 / ${orderedTasks(curriculumV2Bundle).length} ${language === 'en' ? 'Completed' : '完了'}`)
    const overview = panel.getByTestId('learning-tracks')
    await learningOptions(page, language)
    await overview.locator('summary').focus()
    await page.keyboard.press('Enter')
    const plannedInSidebar = overview.getByRole('region', { name: plannedName, exact: true })
    for (const title of titles) await expect(plannedInSidebar.getByText(title, { exact: true })).toBeVisible()
    await expect(plannedInSidebar.locator('button,a,input,select')).toHaveCount(0)
    expect((await new AxeBuilder({ page }).include('.learning-tracks').analyze()).violations).toEqual([])
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    expect(await page.evaluate(({ guided, practice }) => [
      localStorage.getItem(guided), localStorage.getItem(practice), localStorage.getItem('aznet-visual-topology:v1'),
    ], { guided: guidedProgressKey, practice: practiceWorkspaceKey })).toEqual(before)
    await expect(page.getByTestId('practice-workspace-bar')).toHaveCount(0)
  })
}

for (const unavailable of [false, true]) {
  test(`concept bodies load only on explicit expansion, with local failure feedback: ${unavailable}`, async ({ page }) => {
    const requests: string[] = []
    page.on('request', (request) => { if (request.url().includes('concept-bodies')) requests.push(request.url()) })
    if (unavailable) await page.route('**/concept-bodies*', (route) => route.abort())
    await open(page)
    await learningOptions(page)
    await learningSidebar(page).getByText('Networking reference', { exact: true }).click()
    expect(requests).toEqual([])
    const concept = learningSidebar(page).locator('[data-concept="selection"]')
    await concept.locator('summary').click()
    await expect(concept).toContainText(unavailable ? 'Explanation could not load' : 'A forwarding lookup first finds the most specific')
    expect(requests.length).toBeGreaterThan(0)
    await expect(page.getByTestId('aznet-app')).toBeVisible()
  })
}

test('first-earned points, checkpoint gap and linear position survive reload and replay without farming', async ({ page }) => {
  test.setTimeout(60_000)
  await open(page); await completeLearningTasks(page, 1)
  await statusDescription(page).toContain('Not signed in')
  await statusDescription(page).toContain('White belt · 10 points')
  await status(page).click()
  await expect(details(page)).toContainText('White/Yellow belt · 70 points remaining')
  await expect(details(page)).toContainText('Required mastery checkpoints remaining: 1')
  await details(page).getByRole('button', { name: 'Close learning status', exact: true }).click()
  await page.reload()
  await statusDescription(page).toContain('White belt')
  await statusDescription(page).toContain('10 points')
  await openLearning(page)
  await expect(learningSidebar(page).getByTestId('learning-active-track')).toContainText(curriculumV2Bundle.course.title.en)
  await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.address')
  await completeLearningTasks(page, 2)
  const points = 40
  await statusDescription(page).toContain(`${points} points`)
  const ledger = await saved(page, guidedProgressKey)
  await learningOptions(page)
  await learningSidebar(page).getByRole('button', { name: 'Replay this lesson', exact: true }).click()
  await learningSidebar(page).getByRole('button', { name: 'Start lesson replay', exact: true }).click()
  await completeLearningTasks(page, 2)
  await statusDescription(page).toContain(`${points} points`)
  expect(await saved(page, guidedProgressKey)).toBe(ledger)
  await page.reload()
  await statusDescription(page).toContain(`${points} points`)
})

test('quota-failed points are explicitly session-only, can be saved later, and scoped reset preserves legacy and canvases', async ({ page }) => {
  test.setTimeout(60_000)
  await page.addInitScript(({ guided, legacy }) => {
    Reflect.set(window, 'learningQuota', true)
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === guided && Reflect.get(window, 'learningQuota')) throw new DOMException('Full', 'QuotaExceededError')
      return write.call(this, key, value)
    }
    if (!localStorage.getItem(legacy)) localStorage.setItem(legacy, 'unchanged previous practice bytes')
  }, { guided: guidedProgressKey, legacy: legacyProgressKey })
  await open(page)
  const original = await saved(page, guidedProgressKey)
  await loadLearningNetwork(page)
  await nativeLearningEvidence(page, curriculumV2Bundle.checks.find((check) => check.id === curriculumV2Bundle.lessons[0].tasks[0].checkId)!, 'en')
  await learningSidebar(page).getByTestId(`learning-guide-${curriculumV2Bundle.lessons[0].tasks[0].guidanceIds[0]}`).click()
  await expect(learningSidebar(page).getByTestId('learning-debrief')).toBeVisible()
  await statusDescription(page).toContain('10 points')
  await expect(status(page)).toHaveAccessibleName(/Session only/)
  expect(await saved(page, guidedProgressKey)).toBe(original)
  await status(page).click()
  await expect(details(page).getByRole('status')).toContainText('progress could not be saved')
  expect(JSON.parse(await backup(page)).completions).toHaveLength(1)
  expect(await backup(page, true)).toBe('unchanged previous practice bytes')
  await page.evaluate(() => Reflect.set(window, 'learningQuota', false))
  await details(page).getByRole('button', { name: 'Retry saving progress', exact: true }).click()
  await expect(details(page).getByRole('status')).toHaveText('Saved locally')
  const practice = await saved(page, practiceWorkspaceKey)
  const normal = await saved(page, 'aznet-visual-topology:v1')
  await details(page).getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
  await details(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await statusDescription(page).toContain('10 points')
  await details(page).getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
  await details(page).getByRole('button', { name: 'Delete guided history & points', exact: true }).click()
  await statusDescription(page).toContain('White belt · 0 points')
  expect(await saved(page, guidedProgressKey)).toBeNull()
  expect(await saved(page, practiceWorkspaceKey)).toBe(practice)
  expect(await saved(page, 'aznet-visual-topology:v1')).toBe(normal)
  expect(await saved(page, legacyProgressKey)).toBe('unchanged previous practice bytes')
  await details(page).getByRole('button', { name: 'Close learning status', exact: true }).click()
  await expect(learningSidebar(page).getByRole('heading', { name: curriculumV2Bundle.lessons[0].tasks[0].title.en, exact: true })).toBeVisible()
})

test('damaged guided data is not zero credit, cannot be overwritten by completion, and has an original-byte backup', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'damaged guided original'), guidedProgressKey)
  await open(page)
  await statusDescription(page).toContain('Learning progress unavailable')
  await loadLearningNetwork(page)
  await nativeLearningEvidence(page, curriculumV2Bundle.checks.find((check) => check.id === curriculumV2Bundle.lessons[0].tasks[0].checkId)!, 'en')
  await learningSidebar(page).getByTestId(`learning-guide-${curriculumV2Bundle.lessons[0].tasks[0].guidanceIds[0]}`).click()
  await expect(learningSidebar(page).getByTestId('learning-feedback')).toContainText('Completion could not be recorded')
  expect(await saved(page, guidedProgressKey)).toBe('damaged guided original')
  await status(page).click()
  await expect(details(page)).toContainText('original is preserved')
  await learningAdvancedOptions(page)
  await expect(details(page)).toContainText('Saved learning progress could not be read')
  expect(await backup(page)).toBe('damaged guided original')
  await details(page).getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
  await details(page).getByRole('button', { name: 'Delete guided history & points', exact: true }).click()
  await statusDescription(page).toContain('0 points')
})

test('actual competing tabs cannot write practice or farm points, and recover the latest canvas after the owner closes', async ({ page, context }) => {
  test.setTimeout(90_000)
  await open(page); await completeLearningTasks(page, 1)
  const other = await context.newPage()
  try {
    await other.goto('/')
    await statusDescription(other).toContain('10 points')
    const bar = other.getByTestId('practice-workspace-bar')
    await expect(bar.getByRole('alert')).toContainText('Another tab owns practice')
    await expect(bar.getByRole('button', { name: 'Resume practice', exact: true })).toBeVisible()
    await openLearning(other)
    await expect(learningSidebar(other).getByRole('button', { name: 'Load practice network', exact: true })).toBeVisible()
    await expect(learningSidebar(other).getByRole('button', { name: 'Check task', exact: true })).toHaveCount(0)
    await learningSidebar(other).getByRole('button', { name: 'Load practice network', exact: true }).click()
    await learningSidebar(other).getByRole('button', { name: 'Open protected practice workspace', exact: true }).click()
    await expect(learningSidebar(other).getByRole('alert')).toContainText('Another tab owns practice')
    const unchanged = await saved(page, practiceWorkspaceKey)
    const completed = 4
    await completeLearningTasks(page, completed - 1)
    const points = curriculumV2Bundle.lessons[0].tasks.slice(0, completed).reduce((sum, task) => sum + task.points, 0)
    await statusDescription(other).toContain(`${points} points`)
    const latest = await saved(page, practiceWorkspaceKey)
    expect(latest).not.toBe(unchanged)
    await page.close()
    await expect.poll(async () => other.evaluate(async (name) =>
      (await navigator.locks.query()).held.filter((lock) => lock.name === name), practiceLockName)).toEqual([])
    await bar.getByRole('button', { name: 'Resume practice', exact: true }).click()
    await expect(bar).toContainText('your normal design is kept separately')
    expect(JSON.parse((await saved(other, practiceWorkspaceKey))!).document).toEqual(JSON.parse(latest!).document)
    await completeLearningTasks(other)
    await statusDescription(other).toContain(`${points + curriculumV2Bundle.lessons[0].tasks[completed].points} points`)
    expect(JSON.parse((await saved(other, guidedProgressKey))!).completions).toHaveLength(completed + 1)
  } finally { await other.close() }
})

test('missing exclusive locking fails closed without persisting or opening a practice canvas', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
  await page.goto('/?mode=full')
  await page.evaluate((key) => localStorage.removeItem(key), guidedProgressKey)
  await open(page)
  await learningSidebar(page).getByRole('button', { name: 'Load practice network', exact: true }).click()
  await expect(learningSidebar(page).getByRole('alert')).toContainText('exclusive local storage access is unavailable')
  expect(await saved(page, practiceWorkspaceKey)).toBeNull()
  expect(await saved(page, guidedProgressKey)).toBeNull()
})

test('reset refuses a record changed after confirmation instead of deleting the newer saved bytes', async ({ page, context }) => {
  await open(page); await completeLearningTasks(page)
  await status(page).click()
  await learningAdvancedOptions(page)
  await details(page).getByRole('button', { name: 'Reset guided learning progress', exact: true }).click()
  const other = await context.newPage()
  try {
    await other.goto('/')
    await other.evaluate((key) => localStorage.setItem(key, 'unexpected external record'), guidedProgressKey)
    await expect(details(page).getByRole('status')).toContainText('Saved progress changed elsewhere')
    await details(page).getByRole('button', { name: 'Delete guided history & points', exact: true }).click()
    await expect(details(page).getByRole('alert')).toContainText('Nothing is reported as saved or reset')
    expect(await saved(page, guidedProgressKey)).toBe('unexpected external record')
  } finally { await other.close() }
})
