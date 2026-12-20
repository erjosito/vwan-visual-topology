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
import { cloudFixture } from '../tests/user-cloud-fixture'
import { openWorkspaceActions } from './document-action-helpers'
import { currentCurriculumStorageState, completionFixture, openLearning, openLearningMenu,
  learningAdvancedOptions, learningOptions, learningSidebar } from './learning-helpers'

test.use({ storageState: currentCurriculumStorageState() })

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
    await expect(learningSidebar(page)).not.toContainText('edition')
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
    await page.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('Not signed in')
    await expect.poll(() => page.getByTestId('learning-status').getAttribute('aria-description')).toContain('White belt · 10 points')
    await page.keyboard.press('Escape')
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
