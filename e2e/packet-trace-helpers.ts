import { expect, type Page } from '@playwright/test'
import { loadLanguage, translate, type Language } from '../src/messages'
import '../src/packet-messages-ja'
import '../src/network-detail-messages-ja'
import '../src/flow-explorer-messages-ja'
import { openWorkspaceActions } from './document-action-helpers'

export async function openNetworkConfiguration(page: Page, language: Language = 'en') {
  await loadLanguage(language)
  const popup = page.getByTestId('network-configuration-dialog')
  if (!await popup.isVisible()) await page.getByTestId('network-detail-dialog')
    .getByRole('button', { name: translate(language, 'Configuration and workload inventory'), exact: true }).click()
  await expect(popup).toBeVisible()
  return popup
}

export async function closeNetworkConfiguration(page: Page, language: Language = 'en') {
  await loadLanguage(language)
  const popup = page.getByTestId('network-configuration-dialog')
  if (await popup.isVisible()) await popup.getByRole('button', { name: translate(language, 'Close configuration'), exact: true }).click()
}

export async function openPacketTrace(page: Page, language: Language = 'en', fromDetails = true) {
  await loadLanguage(language)
  const tracer = page.getByTestId('flow-explorer')
  if (!await tracer.isVisible()) {
    const detail = page.getByTestId('network-detail-dialog')
    if (fromDetails) {
      await expect(detail).toBeVisible()
      const configuration = page.getByTestId('network-configuration-dialog')
      await (await configuration.isVisible() ? configuration : detail.locator(':scope > header'))
        .getByRole('button', { name: translate(language, 'Packet tracing'), exact: true }).click()
    }
    else {
      await openWorkspaceActions(page)
      const opener = page.getByTestId('flow-explorer-open')
      if (!await opener.isVisible()) await page.locator('.presentation-group > summary').filter({ hasText: translate(language, 'Checks') }).click()
      await opener.click()
    }
  }
  await expect(tracer).toBeVisible()
  await tracer.getByRole('checkbox', { name: translate(language, 'Add traffic details') }).check()
  await expect(page.getByTestId('network-detail-dialog').getByTestId('packet-flow-panel')).toHaveCount(0)
  return tracer.getByTestId('packet-flow-panel')
}

export async function closePacketTrace(page: Page, language: Language = 'en') {
  await loadLanguage(language)
  await page.getByTestId('flow-explorer').getByRole('button', { name: translate(language, 'Back to topology'), exact: true }).click()
}
