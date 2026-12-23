import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'
import { exampleCourse } from '../src/learning/course-examples'
import { scenarioBundle } from '../src/learning/scenario-course'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { statusLabels } from '../src/learning/status-content'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { runnerLabels } from '../src/learning/runner-content'
import { cloudFixture } from '../tests/user-cloud-fixture'
import { openWorkspaceActions } from './document-action-helpers'
import { currentCurriculumStorageState, completionFixture, openLearning, openLearningMenu,
  learningAdvancedOptions, learningOptions, learningSidebar } from './learning-helpers'

test.use({ storageState: currentCurriculumStorageState() })

for (const language of ['en', 'ja'] as const) for (const width of [1280, 320, 800]) {
  test(`${language}, ${width}px: returning learners discover new challenges and updated editions without losing progress or practice`, async ({ page }) => {
    test.setTimeout(120_000)
    const added = curriculumV2Bundle.lessons.find((lesson) => lesson.id === 'v2-ars-nva-ha')!
    const completions = completionFixture(curriculumV2Bundle).filter((entry) => entry.lessonId !== added.id
      && !['v2-handover.exchange', 'v2-handover.verify'].includes(entry.taskId)).map((entry) => {
      const lesson = curriculumV2Bundle.lessons.find((lesson) => lesson.id === entry.lessonId)!
      return { ...entry, contentVersion: added.introducedInVersion! - 1,
        assessmentVersion: lesson.id === 'v2-handover' ? 1 : entry.assessmentVersion,
        ...(lesson.id === 'v2-peering' ? {} : { lessonVersion: ['v2-segmentation', 'v2-handover'].includes(lesson.id) ? 1 : lesson.contentVersion,
          lessonCompleted: entry.taskId === lesson.taskOrder.at(-1) }) }
    })
    const saved = curriculumV2Bundle.scenarios.find((scenario) => scenario.id === 'v2-segmentation')!.document
    const ledger = JSON.stringify({ version: 1, policyVersion: 1, completions })
    const practice = JSON.stringify({ version: 1, courseId: curriculumV2Bundle.course.id, scenarioId: 'v2-handover',
      returnProvider: 'azure-net', active: true, document: saved })
    await page.addInitScript(({ language, ledger, practice, progressKey, practiceKey }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      if (!sessionStorage.getItem('returning-history-seeded')) {
        localStorage.setItem(progressKey, ledger)
        localStorage.setItem(practiceKey, practice)
        sessionStorage.setItem('returning-history-seeded', 'true')
      }
    }, { language, ledger, practice, progressKey: guidedProgressKey, practiceKey: practiceWorkspaceKey })
    await page.setViewportSize({ width, height: 844 })
    if (language === 'ja') await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/?mode=full')
    await page.getByTestId('learning-status').click()
    const status = page.getByTestId('learning-status-details')
    await expect(learningSidebar(page)).toHaveCount(0)
    const achievements = status.getByTestId('learning-achievements')
    await expect(achievements.getByTestId('learning-black-belt-badge')).toBeVisible()
    await expect(achievements.getByRole('progressbar')).toHaveAttribute('value', '12')
    await expect(achievements.locator('[data-earned="true"]')).toHaveCount(12)
    await achievements.locator('summary').click()
    const initialHistory = status.getByTestId('learning-history-entry')
    await initialHistory.locator('summary').click()
    await expect(initialHistory.getByRole('row')).toHaveCount(curriculumV2Bundle.lessons.length + 1)
    const initialPractice = await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)
    await initialHistory.getByRole('checkbox').check()
    await expect(initialHistory.getByRole('row')).toHaveCount(4)
    await expect(initialHistory.locator('[data-update="true"]')).toHaveCount(3)
    await expect(initialHistory.getByTestId('learning-challenge-history-v2-peering')).toHaveCount(0)
    const startChallenge = initialHistory.getByTestId(`learning-challenge-history-${added.id}`).getByRole('button')
    await startChallenge.click()
    const confirmation = page.getByTestId('learning-challenge-dialog')
    const startName = language === 'ja' ? 'チャレンジを開始' : 'Start challenge'
    const confirmStart = confirmation.getByRole('button', { name: startName, exact: true })
    await expect(confirmation).toBeVisible()
    await expect(confirmation).toContainText(added.title[language])
    await expect(confirmStart).toBeFocused()
    await expect(confirmStart).toBeInViewport()
    await page.keyboard.press('Tab')
    await expect(confirmation.getByRole('button', { name: language === 'ja' ? 'キャンセル' : 'Cancel', exact: true })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(confirmStart).toBeFocused()
    expect((await new AxeBuilder({ page }).include('.challenge-start-dialog').analyze()).violations).toEqual([])
    expect(await confirmation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.screenshot({ path: test.info().outputPath(`challenge-confirmation-${language}-${width}.png`) })
    await page.keyboard.press('Escape')
    await expect(confirmation).toHaveCount(0)
    await expect(startChallenge).toBeFocused()
    await expect(status).toBeVisible()
    await expect(learningSidebar(page)).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe(initialPractice)
    await initialHistory.getByRole('checkbox').uncheck()
    await expect(initialHistory.getByRole('row')).toHaveCount(curriculumV2Bundle.lessons.length + 1)
    expect(await status.getByTestId('learning-tracks').evaluate(element => getComputedStyle(element).borderBottomWidth)).toBe('0px')
    expect(await status.getByTestId('learning-advanced').evaluate(element => getComputedStyle(element).borderTopWidth)).toBe('1px')
    expect((await new AxeBuilder({ page }).include('.learning-status-panel').analyze()).violations).toEqual([])
    expect(await status.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await initialHistory.getByRole('checkbox').check()
    await startChallenge.click()
    await confirmStart.click()
    await expect(status).toHaveCount(0)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', added.taskOrder[0])
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe(initialPractice)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    await learningSidebar(page).getByRole('button', { name: runnerLabels.return[language], exact: true }).click()
    await openLearning(page)
    const sidebar = learningSidebar(page)
    await expect(sidebar.getByTestId('learning-task')).toHaveCount(0)
    await page.getByTestId('learning-status').click()
    await expect(status.getByTestId('learning-black-belt-badge')).toBeVisible()
    await status.getByRole('button', { name: statusLabels.close[language], exact: true }).click()
    const retainedPractice = await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)
    expect(JSON.parse(retainedPractice!).document).toEqual(saved)
    const notice = sidebar.getByTestId('learning-updates-notice')
    await expect(notice).toContainText('3')
    await notice.getByRole('button').click()
    const history = sidebar.getByTestId('learning-challenge-history')
    await expect(history).toBeFocused()
    await expect(history.getByRole('row')).toHaveCount(curriculumV2Bundle.lessons.length + 1)
    await history.getByRole('checkbox').check()
    await expect(history.getByRole('row')).toHaveCount(4)
    await expect(history.locator('[data-update="true"]')).toHaveCount(3)
    await history.getByRole('checkbox').uncheck()
    const row = history.getByTestId(`learning-challenge-history-${added.id}`)
    await expect(row).toContainText(language === 'ja' ? '新しいチャレンジ' : 'New challenge')
    const revised = history.getByTestId('learning-challenge-history-v2-segmentation')
    await expect(revised).toContainText(language === 'ja' ? '第 1 版を完了' : 'Edition 1 completed')
    await expect(revised).toContainText(language === 'ja' ? '新版が利用可能' : 'New edition available')
    const capstone = history.getByTestId('learning-challenge-history-v2-handover')
    await expect(capstone).toContainText(language === 'ja' ? '第 1 版を完了' : 'Edition 1 completed')
    await expect(capstone).toContainText(language === 'ja' ? '新版が利用可能' : 'New edition available')
    const historical = history.getByTestId('learning-challenge-history-v2-peering')
    await expect(historical).toContainText(language === 'ja' ? '過去に完了 · 版の記録なし' : 'Previously completed · edition not recorded')
    await expect(historical.locator('time')).toHaveAttribute('datetime', '2026-11-18T12:00:00.000Z')
    expect(await history.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return [...element.querySelectorAll<HTMLElement>('tbody th, tbody td, tbody button')].every((cell) => {
        const rect = cell.getBoundingClientRect()
        return rect.left >= bounds.left && rect.right <= bounds.right + 1
          && cell.scrollWidth <= cell.clientWidth + 1 && cell.scrollHeight <= cell.clientHeight + 1
          && parseFloat(getComputedStyle(cell).fontSize) >= 12
      }) && element.scrollWidth <= element.clientWidth + 1
    })).toBe(true)
    const cells = historical.getByRole('cell')
    if (width !== 800) {
      const completedEdition = await cells.nth(0).boundingBox(), currentEdition = await cells.nth(1).boundingBox()
      expect(completedEdition!.y).toBe(currentEdition!.y)
      expect(Math.abs(completedEdition!.width - currentEdition!.width)).toBeLessThanOrEqual(1)
      const rowWidth = (await historical.boundingBox())!.width
      for (const fullWidth of [historical.getByRole('rowheader'), cells.nth(2), cells.nth(3)]) {
        expect((await fullWidth.boundingBox())!.width).toBeCloseTo(rowWidth, 0)
      }
      await expect(cells.nth(0).locator('.learning-history-label')).toBeVisible()
    } else await expect(cells.nth(0).locator('.learning-history-label')).toBeHidden()
    await expect(cells.nth(0)).toContainText(language === 'ja' ? '完了した版' : 'Completed edition')
    await expect(cells.nth(1)).toContainText(language === 'ja' ? '現在の版' : 'Current edition')
    await expect(cells.nth(2)).toContainText(language === 'ja' ? '状態' : 'Status')
    const action = row.getByRole('button')
    await expect(action).toBeEnabled()
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(width === 800 ? 32 : 44)
    expect((await new AxeBuilder({ page }).include('[data-testid="learning-challenge-history"]').analyze()).violations).toEqual([])
    await action.focus()
    await expect(action).toBeInViewport()
    await expect(action).toBeFocused()
    const screenshot = test.info().outputPath(`challenge-history-${language}-${width}.png`)
    await sidebar.screenshot({ path: screenshot })
    await test.info().attach(`challenge-history-${language}-${width}`, { path: screenshot, contentType: 'image/png' })
    await page.keyboard.press('Enter')
    await expect(confirmation).toBeVisible()
    await expect(confirmStart).toBeFocused()
    await expect(confirmStart).toBeInViewport()
    await confirmStart.click()
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', added.taskOrder[0])
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe(retainedPractice)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    await sidebar.getByRole('button', { name: runnerLabels.return[language], exact: true }).click()
    await expect(sidebar.getByTestId('learning-task')).toHaveCount(0)
    await sidebar.getByTestId('learning-updates-notice').getByRole('button').click()
    await sidebar.getByTestId('learning-challenge-history-v2-segmentation').getByRole('button').click()
    await confirmation.getByRole('button', { name: language === 'ja' ? '現在の版を再練習' : 'Replay current edition', exact: true }).click()
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-segmentation.inspect-source')
    expect(await page.evaluate((key) => localStorage.getItem(key), practiceWorkspaceKey)).toBe(retainedPractice)
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    await page.reload()
    await openLearning(page)
    await expect(sidebar.getByTestId('learning-updates-notice')).toContainText('3')
    expect(await page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
  })
}

for (const archived of [exampleCourse, scenarioBundle]) for (const mixed of [false, true]) {
  test(`${archived.course.id}, mixed history ${mixed}: retirement preserves history without converting awards or selecting the old journey`, async ({ page }) => {
    const history = completionFixture(archived)
    const current = mixed ? completionFixture(curriculumV2Bundle, 2) : []
    const ledger = JSON.stringify({ version: 1, policyVersion: 1, enrollment: archived.course.id,
      completions: [...history, ...current] })
    await page.addInitScript(({ key, ledger }) => {
      if (!sessionStorage.getItem('retirement-seeded')) {
        localStorage.setItem(key, ledger)
        sessionStorage.setItem('retirement-seeded', 'true')
      }
    }, { key: guidedProgressKey, ledger })
    await page.goto('/?mode=full')
    const status = page.getByTestId('learning-status')
    await expect.poll(() => status.getAttribute('aria-description')).toContain(mixed ? 'White belt · 25 points' : 'White belt · 0 points')
    await expect.poll(() => status.getAttribute('aria-description')).not.toContain('Black belt')
    await expect.poll(() => status.getAttribute('aria-description')).not.toContain('edition')
    await openLearning(page)
    await expect(learningSidebar(page).getByTestId('learning-active-track')).toContainText(curriculumV2Bundle.course.title.en)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id',
      curriculumV2Bundle.lessons[0].tasks[mixed ? 2 : 0].id)
    await expect(learningSidebar(page).getByTestId('learning-updates-notice')).toHaveCount(0)
    await learningOptions(page)
    await expect(learningSidebar(page).getByRole('button', { name: /Switch to|Use revised|opt.in/i })).toHaveCount(0)
    await status.click()
    await learningAdvancedOptions(page)
    const details = page.getByTestId('learning-status-details')
    await expect(details.getByRole('button', { name: /Switch to|Confirm edition|Use revised|opt.in/i })).toHaveCount(0)
    const download = page.waitForEvent('download')
    await details.getByRole('button', { name: statusLabels.backup.en, exact: true }).click()
    const backup = JSON.parse(await readFile((await (await download).path())!, 'utf8'))
    expect(backup.completions).toEqual([...history, ...current])
    expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    await page.reload()
    await expect.poll(() => status.getAttribute('aria-description')).toContain(mixed ? 'White belt · 25 points' : 'White belt · 0 points')
    await openLearning(page)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id',
      curriculumV2Bundle.lessons[0].tasks[mixed ? 2 : 0].id)
    expect(await page.evaluate(key => localStorage.getItem(key), guidedProgressKey)).toBe(ledger)
    await expect(page.getByTestId('practice-workspace-bar')).toHaveCount(0)
  })
}

for (const archived of [exampleCourse, scenarioBundle]) {
  test(`${archived.course.id}: account sign-in and sign-out never promote archived awards into current credit`, async ({ page }) => {
    const service = cloudFixture([new URL(test.info().project.use.baseURL as string).origin])
    await page.route('**/src/cloud/configuration.ts*', route => route.fulfill({
      contentType: 'application/javascript', body: `export const readCloudConfiguration = () => ({
        clientId:'11111111-1111-4111-8111-111111111111',
        scope:'api://22222222-2222-4222-8222-222222222222/Cloud.Access',
        base:new URL('/api/cloud',location.origin).href });`,
    }))
    await page.route('**/src/cloud/microsoft.ts*', route => route.fulfill({
      contentType: 'application/javascript', body: `export async function createMicrosoftClient() {
        return { restore:()=>undefined, signIn:async()=>({id:'alice',name:'Test Alice'}),
          signOut:async()=>{}, token:async()=>'alice' };
      }`,
    }))
    await page.route('**/api/cloud/**', async route => {
      const request = route.request()
      const result = await service.request(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() ?? undefined })
      await route.fulfill({ status: result.status ?? 200,
        headers: { ...result.headers as Record<string, string>, 'content-type': 'application/json' },
        body: result.jsonBody === undefined ? '' : JSON.stringify(result.jsonBody) })
    })
    const ledger = JSON.stringify({ version: 1, policyVersion: 1, enrollment: archived.course.id,
      completions: [...completionFixture(archived), ...completionFixture(curriculumV2Bundle, 1)] })
    await page.addInitScript(({ key, ledger }) => localStorage.setItem(key, ledger), { key: guidedProgressKey, ledger })
    await page.goto('/?mode=full')
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('White belt · 10 points')
    await page.getByTestId('cloud-account-open').click()
    await page.getByRole('button', { name: 'Sign in with Microsoft', exact: true }).click()
    await expect(page.getByTestId('cloud-progress-status')).toContainText('Synced')
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('White belt · 0 points')
    await page.keyboard.press('Escape')
    await page.getByTestId('learning-status').click()
    const achievements = page.getByTestId('learning-achievements')
    await achievements.locator('summary').click()
    await expect(achievements).toContainText('White belt · 0 points')
    await expect(achievements.locator('[data-earned="true"]')).toHaveCount(0)
    await expect(achievements.getByTestId('learning-black-belt-badge')).toHaveCount(0)
    await page.getByTestId('learning-status-details').getByRole('button', { name: statusLabels.close.en, exact: true }).click()
    await page.getByTestId('cloud-account-open').click()
    await page.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('Not signed in')
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('White belt · 10 points')
    await page.keyboard.press('Escape')
    await page.getByTestId('learning-status').click()
    await achievements.locator('summary').click()
    await expect(achievements).toContainText('White belt · 10 points')
    await expect(achievements.locator('[data-earned="true"]')).toHaveCount(0)
    await expect(achievements.getByTestId('learning-black-belt-badge')).toHaveCount(0)
    await page.getByTestId('learning-status-details').getByRole('button', { name: statusLabels.close.en, exact: true }).click()
    await openLearning(page)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.address')
    const remaining = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)
    expect(remaining.completions).toEqual(JSON.parse(ledger).completions)
  })
}

test('header and sidebar share a single accessible learning-status panel', async ({ page }) => {
  await page.goto('/?mode=full')
  await openLearning(page)
  await learningOptions(page)
  await expect(learningSidebar(page).getByTestId('learning-updates-notice')).toHaveCount(0)
  await expect(learningSidebar(page).getByTestId('learning-challenge-history-v2-ars-nva-ha').getByRole('button')).toBeDisabled()
  await page.getByTestId('learning-status').click()
  await expect(page.getByTestId('learning-status-details')).toHaveCount(1)
  await learningSidebar(page).getByRole('button', { name: 'Learning progress & data', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('learning-status-details')).toHaveCount(1)
  await expect(page.getByTestId('learning-status')).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('learning-status-details').getByRole('button', { name: statusLabels.close.en, exact: true }).click()
  await expect(page.getByTestId('learning-status-details')).toHaveCount(0)
  await expect(page.getByTestId('learning-status')).toHaveAttribute('aria-expanded', 'false')
})

for (const mode of ['full']) {
  for (const [preview, language] of [[true, 'en'], [true, 'ja']] as const) {
    test(`${mode} ${preview ? 'new' : 'legacy'} ${language}: belt and learning menu share a direct start/continue entry`, async ({ page }) => {
      await page.addInitScript(({ preview, language, topology }) => {
        localStorage.setItem('aznet-ui-preview:v1', String(preview))
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      }, { preview, language, topology: createEmptyAzNetTopology() })
      if (language === 'ja') {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.emulateMedia({ colorScheme: 'dark' })
      }
      const learningRequests: string[] = []
      page.on('request', request => {
        if (/LearningDialog|learning-session|practice-session/.test(request.url())) learningRequests.push(request.url())
      })
      await page.goto(`/?mode=${mode}`)
      await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
      const before = await page.evaluate(key => [localStorage.getItem('vwan-visual-topology:v1'),
        localStorage.getItem('aznet-visual-topology:v1'), localStorage.getItem(key)], practiceWorkspaceKey)
      const details = page.getByTestId('learning-status-details'), primary = page.getByTestId('learning-start')
      for (const entry of ['learning-status', 'learning-open']) {
        await openWorkspaceActions(page)
        const trigger = page.getByTestId(entry)
        if (entry === 'learning-open') await openLearningMenu(page)
        await trigger.focus()
        await page.keyboard.press('Enter')
        await expect(details).toHaveAttribute('role', 'dialog')
        await expect(primary).toHaveText(statusLabels.startLearning[language])
        await expect(primary).toBeFocused()
        for (const id of ['learning-status', 'learning-open']) await expect(page.getByTestId(id)).toHaveAttribute('aria-expanded', 'true')
        await expect(details.getByRole('button', { name: statusLabels.backup[language], exact: true })).toBeHidden()
        await learningAdvancedOptions(page)
        await expect(details.getByRole('button', { name: statusLabels.backup[language], exact: true })).toBeVisible()
        await expect(details.getByRole('button', { name: statusLabels.reset[language], exact: true })).toBeVisible()
        const button = await primary.boundingBox(), options = await page.getByTestId('learning-advanced').boundingBox()
        expect(button!.y + button!.height).toBeLessThanOrEqual(options!.y)
        expect((await new AxeBuilder({ page }).include('.learning-status-panel').analyze()).violations).toEqual([])
        expect(await details.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
        await primary.focus()
        await page.keyboard.press('Escape')
        await expect(details).toHaveCount(0)
        const returnTarget = preview && entry === 'learning-open'
          ? trigger.locator('xpath=ancestor::details[1]').locator(':scope > summary') : trigger
        await expect(returnTarget).toBeFocused()
      }
      expect(learningRequests).toEqual([])
      await page.getByTestId('learning-status').click()
      await primary.click()
      await expect(details).toHaveCount(0)
      const tasks = curriculumV2Bundle.lessons[0].tasks
      await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', tasks[0].id)
      await expect(page.locator('#learning-title')).toBeFocused()
      expect(await page.evaluate(key => [localStorage.getItem('vwan-visual-topology:v1'),
        localStorage.getItem('aznet-visual-topology:v1'), localStorage.getItem(key)], practiceWorkspaceKey)).toEqual(before)
      await learningSidebar(page).getByRole('button', { name: sidebarLabels.pause[language], exact: true }).click()
      await page.evaluate(({ key, completions }) => localStorage.setItem(key, JSON.stringify({
        version: 1, policyVersion: 1, completions,
      })), { key: guidedProgressKey, completions: completionFixture(curriculumV2Bundle, 1) })
      await page.reload()
      await openLearningMenu(page)
      await page.getByTestId('learning-open').click()
      await expect(primary).toHaveText(statusLabels.continueLearning[language])
      await primary.click()
      await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', tasks[1].id)
      await expect(page.locator('#learning-title')).toBeFocused()
      for (const entry of ['learning-open', 'learning-status']) {
        await openWorkspaceActions(page)
        if (entry === 'learning-open') await openLearningMenu(page)
        await page.getByTestId(entry).click()
        await expect(primary).toHaveText(statusLabels.continueLearning[language])
        await primary.click()
        await expect(details).toHaveCount(0)
        await expect(page.locator('#learning-title')).toBeFocused()
      }
    })
  }
}
