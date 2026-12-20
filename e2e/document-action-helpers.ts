import type { Locator, Page } from '@playwright/test'

export async function openWorkspaceActions(page: Page) {
  const header = page.locator('header.unified-topbar, header.aznet-topbar')
  await header.waitFor({ state: 'visible' })
  const overflow = header.locator('.workspace-header-toggle')
  if (await overflow.isVisible() && await overflow.getAttribute('aria-expanded') === 'false') await overflow.click()
  const tools = page.locator('.workspace-tools-panel')
  if ((page.viewportSize()?.width ?? Infinity) <= 900 && await tools.isVisible()) {
    await tools.locator('.workspace-tools-heading button').click()
  }
}

export async function openFileMenu(page: Page) {
  await openWorkspaceActions(page)
  const file = page.locator('.presentation-group').filter({ has: page.getByTestId('workspace-library-open') })
  if (await file.count() && await file.getAttribute('open') === null) await file.locator(':scope > summary').click()
}

export async function openWorkspaceMenu(page: Page, name: 'File' | 'Edit' | 'View' | 'Checks' | 'Learn' | 'Help') {
  await openWorkspaceActions(page)
  const labels = {
    File: /^(File|ファイル)$/, Edit: /^(Edit|編集)$/, View: /^(View|表示)$/,
    Checks: /^(Checks|確認)$/, Learn: /^(Learn|学習)$/, Help: /^(Help|ヘルプ)$/,
  }
  const group = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: labels[name] }) })
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click()
}

export async function openWorkspaceTools(page: Page, query = '') {
  await openWorkspaceActions(page)
  const opener = page.getByRole('button', { name: /^(Tools|ツール)$/ })
  if (await opener.getAttribute('aria-expanded') !== 'true') await opener.click()
  const panel = page.getByRole('complementary')
  await panel.getByRole('searchbox').fill(query)
  return panel
}

export async function runWorkspaceHistory(page: Page, action: 'Undo' | 'Redo') {
  await openWorkspaceMenu(page, 'Edit')
  const name = action === 'Undo' ? /^(Undo|元に戻す)$/ : /^(Redo|やり直す)$/
  await page.locator('.presentation-group[open]').getByRole('button', { name }).click()
}

export async function revealInDisclosures(control: Locator) {
  await control.waitFor({ state: 'attached' })
  for (const section of await control.locator('xpath=ancestor::details').all()) {
    if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click()
  }
}

export async function downloadTopologyCopy(page: Page) {
  const japanese = await page.locator('html').getAttribute('lang') === 'ja'
  const button = page.getByRole('button', { name: japanese ? '名前を付けて保存' : 'Save As', exact: true, includeHidden: true })
  await button.waitFor({ state: 'attached' })
  const group = button.locator('xpath=ancestor::details[1]')
  if (!await button.isVisible()) await openWorkspaceActions(page)
  if (await group.count() && !await button.isVisible()) await group.locator(':scope > summary').click()
  await button.click()
  const chooser = page.getByRole('dialog', { name: japanese ? '名前を付けて保存' : 'Save As', exact: true })
  await chooser.getByRole('combobox', { name: japanese ? '保存先' : 'Destination', exact: true }).selectOption('download')
  await chooser.getByRole('button', { name: japanese ? '保存' : 'Save', exact: true }).click()
}
