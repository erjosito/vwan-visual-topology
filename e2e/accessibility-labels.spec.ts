import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { openLearning, traceNativeLearningPath } from './learning-helpers'
import AxeBuilder from '@axe-core/playwright'


for (const language of ['en', 'ja']) {
  test(`${language}: native WAN subnet controls include their visible route-table badges in accessible names`, async ({ page }) => {
    await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mode=full&sample=hybrid-vwan-and-hub-spoke')
    await expect(page.getByTestId('aznet-subnet-sub-leg-gw')).toBeVisible()
    await expect(page.getByTestId('aznet-subnet-sub-leg-core')).toBeVisible()
    expect((await new AxeBuilder({ page })
      .include('[data-testid="aznet-subnet-sub-leg-gw"]')
      .include('[data-testid="aznet-subnet-sub-leg-core"]')
      .analyze()).violations).toEqual([])
  })

  test(`${language}: mixed workspace content belongs to one main landmark`, async ({ page }) => {
    await page.addInitScript((language) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, language)
    await page.setViewportSize(language === 'ja' ? { width: 390, height: 844 } : { width: 1440, height: 1000 })
    await page.goto('/')
    await expect(page.getByRole('main')).toHaveCount(1)
    await expect(page.getByRole('main').locator('.aznet-scenario-banner')).toBeVisible()
    await expect(page.getByRole('main').locator('.canvas-controls-stack')).toBeVisible()
  })

  for (const width of [1440, 390]) {
    test(`${language} ${width}px: loaded practice VNets and subnets are independent accessible controls`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 })
      await page.goto('/?mode=full')
      await openLearning(page)
      const sidebar = page.getByTestId('learning-sidebar')
      await sidebar.getByRole('button', { name: 'Load practice network', exact: true }).click()
      await expect(page.getByTestId('aznet-select-vnet-app')).toBeVisible()
      await traceNativeLearningPath(page, { sourceKey: 'subnet:app:app-work', destinationKey: 'subnet:app:app-ops',
        sourceAddress: '10.21.1.10', destinationAddress: '10.21.2.10' }, 'en')
      await sidebar.getByRole('button', { name: 'Show me where', exact: true }).click()
      await expect(sidebar.getByTestId('learning-debrief')).toBeVisible({ timeout: 30_000 })
      await openWorkspaceMenu(page, 'View')
      await page.locator('header [data-language-selector]').selectOption(language)
      await page.keyboard.press('Escape')
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Theme', { exact: true }).selectOption(width === 390 ? 'dark' : 'light')
      await page.keyboard.press('Escape')
      const card = page.getByTestId('aznet-vnet-app')
      const header = page.getByTestId('aznet-select-vnet-app')
      const subnet = page.getByTestId('aznet-subnet-app-work')
      await expect(card).toHaveAttribute('role', 'group')
      await expect(card.locator('[role="button"] [role="button"]')).toHaveCount(0)
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      await sidebar.getByRole('button', { name: language === 'ja' ? '次へ' : 'Next', exact: true }).click()
      await expect(sidebar.locator('[data-task-id="v2-peering.inspect-local"]')).toHaveCount(0)
      await header.focus()
      await page.keyboard.press('Tab')
      await expect(subnet).toBeFocused()
      await header.press('Enter')
      await expect(header).toHaveAttribute('aria-pressed', 'true')
      await header.press('Shift+F10')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(header).toBeFocused()
      await subnet.focus()
      await subnet.press('Enter')
      await expect(header).toHaveAttribute('aria-pressed', 'false')
      await subnet.press('Shift+F10')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(subnet).toBeFocused()
    })
  }
}
