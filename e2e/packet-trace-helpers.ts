import { expect, type Locator, type Page } from '@playwright/test'
import { loadLanguage, translate, type Language } from '../src/messages'
import '../src/packet-messages-ja'
import '../src/network-detail-messages-ja'
import '../src/flow-explorer-messages-ja'
import { openWorkspaceActions } from './document-action-helpers'

export async function openSelectedVnetDetail(page: Page, vnetId?: string) {
  const selected = vnetId ? page.getByTestId(`aznet-select-vnet-${vnetId}`)
    : page.locator('[data-testid^="aznet-select-vnet-"][aria-pressed="true"]')
  await expect(selected).toHaveCount(1)
  await selected.focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: /^(Open VNet detail|VNet の詳細を開く)$/ }).click()
  await expect(page.getByTestId('network-detail-dialog')).toBeVisible()
}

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

export async function openPacketTrace(page: Page, language: Language = 'en', fromDetails = true, trafficDetails = true) {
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
  const trafficDetailsToggle = tracer.getByRole('checkbox', { name: translate(language, 'Add traffic details') })
  if (trafficDetails) await trafficDetailsToggle.check()
  else await trafficDetailsToggle.uncheck()
  await expect(page.getByTestId('network-detail-dialog').getByTestId('packet-flow-panel')).toHaveCount(0)
  return tracer.getByTestId('packet-flow-panel')
}

export async function closePacketTrace(page: Page, language: Language = 'en') {
  await loadLanguage(language)
  await page.getByTestId('flow-explorer').getByRole('button', { name: translate(language, 'Back to topology'), exact: true }).click()
}

export async function setExactTraffic(panel: Locator, language: Language = 'en',
  tuple: { protocol?: 'tcp' | 'udp'; sourcePort?: number; destinationPort?: number } = {}) {
  const { protocol = 'tcp', sourcePort = 49152, destinationPort = 443 } = tuple
  await panel.getByRole('checkbox', { name: translate(language, 'Add traffic details') }).check()
  await panel.getByLabel(translate(language, 'Protocol'), { exact: true }).selectOption(protocol)
  await panel.getByLabel(translate(language, 'Source port'), { exact: true }).fill(String(sourcePort))
  await panel.getByLabel(translate(language, 'Destination port'), { exact: true }).fill(String(destinationPort))
}
