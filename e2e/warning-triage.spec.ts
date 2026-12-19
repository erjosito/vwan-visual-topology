import { runWorkspaceHistory } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { type AzNetTopology } from '../src/azure-net/model'
import { AZURE_NET_SAMPLES } from '../src/azure-net/samples'
import { coexistenceTopology } from '../tests/fixtures/coexistence'

const nativeKey = 'aznet-visual-topology:v1'
const nativeTopology = () => {
  const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
  topology.vnetPeerings[0].bToA.allowGatewayTransit = true
  topology.vnetPeerings[1].bToA.allowGatewayTransit = true
  topology.vnetPeerings.push({
    id: 'peer-app-data', name: 'App to data', vnetAId: 'vnet-spoke-app', vnetBId: 'vnet-spoke-data', enabled: true,
    aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: true, useRemoteGateways: false },
    bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
  })
  topology.vnets[0].appliances[0].enableIpForwarding = false
  return topology
}
async function importNative(page: Page, topology: AzNetTopology) {
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'warning-triage.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
  })
}
const nativeSaved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).topology as AzNetTopology, nativeKey)
const warningCard = (page: Page, id: string) => page.locator(`[data-finding-id="${id}"]`)
const nativeWarningId = 'peering-agt-no-gw:peer-hub-app:vnet-spoke-app'
async function openNativeDiagnostics(page: Page) {
  const action = page.getByTestId('aznet-run-diagnostics-btn')
  await expect(action).toBeAttached()
  if (!await action.isVisible()) await page.locator('.presentation-group > summary').filter({ hasText: /^Checks$/ }).click()
  await action.click()
}

for (const mode of ['full']) {
  test(`native diagnostic headings expose missing SKU without generic learning disclaimers in ${mode}`, async ({ page }) => {
    const topology = coexistenceTopology()
    const gateway = topology.vnets[0].gateways[0]
    delete gateway.sku
    const conceptRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('concept-bodies')) conceptRequests.push(request.url())
    })
    await page.goto(`/?mode=${mode}`)
    await importNative(page, topology)
    await openNativeDiagnostics(page)
    const card = warningCard(page, `coexistence:${topology.vnets[0].id}:sku:${gateway.id}`)
    await expect(card.getByRole('heading')).toContainText(`Gateway "${gateway.name}" SKU is unknown`)
    const severity = card.locator('.aznet-badge.warning')
    await expect(severity).toHaveAttribute('title', /potential risk or missing information/)
    await severity.focus()
    await expect(severity).toHaveAccessibleDescription(/not a confirmed outage/)
    const explanation = card.locator('.learning-explain')
    await expect(explanation.locator('summary')).toHaveText('Explain this')
    await explanation.locator('summary').click()
    await expect(explanation.getByRole('listitem')).toContainText('SKU is unknown')
    await expect(explanation).not.toContainText('Satisfied means')
    await expect(explanation).not.toContainText('Local practice badges')
    expect(conceptRequests).toEqual([])
  })
}

for (const mode of ['full']) for (const preview of [true]) {
  test(`warning triage persists independent native findings, history and changed evidence in ${mode}, preview=${preview}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('aznet-ui-preview:v1', String(value)), preview)
    await page.addInitScript(() => { window.__AZNET_METRICS__ = { counts: {}, durations: {} } })
    await page.goto(`/?mode=${mode}`)
    await importNative(page, nativeTopology())
    await openNativeDiagnostics(page)
    const card = warningCard(page, nativeWarningId)
    await expect(card).toBeVisible()
    const badge = page.getByTestId('aznet-finding-badge-vnet-spoke-app')
    const before = Number(await badge.getAttribute('data-root-count'))
    expect(before).toBeGreaterThan(1)
    const workBefore = await page.evaluate(() => ({ ...window.__AZNET_METRICS__!.counts }))
    await card.getByTestId('warning-acknowledgement').click()
    await expect(card).toHaveClass(/acknowledged-warning/)
    await expect(card.getByText('Acknowledged warning — not fixed', { exact: true })).toBeVisible()
    await expect(card.getByText('Remediation:', { exact: true })).toBeVisible()
    await expect(badge).toHaveAttribute('data-root-count', String(before - 1))
    await expect(page.getByTestId('warning-attention-count')).toContainText('1 acknowledged')
    await expect.poll(async () => (await nativeSaved(page)).warningAcknowledgements?.length).toBe(1)
    const workAfter = await page.evaluate(() => ({ ...window.__AZNET_METRICS__!.counts }))
    for (const kind of ['simulation', 'connectivity', 'diagnostics', 'trace']) expect(workAfter[kind]).toBe(workBefore[kind])
    const accepted = await nativeSaved(page)
    const ids = await page.locator('[data-finding-id]').evaluateAll((cards) => cards.map((entry) => entry.getAttribute('data-finding-id')))
    expect(ids.at(-1)).toBe(nativeWarningId)
    const errors = page.locator('[data-finding-id]').filter({ has: page.locator('.aznet-badge.error') })
    expect(await errors.count()).toBeGreaterThan(0)
    await expect(errors.getByTestId('warning-acknowledgement')).toHaveCount(0)
    await runWorkspaceHistory(page, 'Undo')
    await expect(card).not.toHaveClass(/acknowledged-warning/)
    await runWorkspaceHistory(page, 'Redo')
    await expect(card).toHaveClass(/acknowledged-warning/)
    await page.reload()
    await openNativeDiagnostics(page)
    await expect(card).toHaveClass(/acknowledged-warning/)
    const changed = structuredClone(accepted)
    changed.vnets.find((vnet) => vnet.id === 'vnet-spoke-app')!.subnets[0].defaultOutboundAccess = false
    await importNative(page, changed)
    await openNativeDiagnostics(page)
    await expect(card).not.toHaveClass(/acknowledged-warning/)
    await expect(card.getByRole('button', { name: 'Acknowledge warning', exact: true })).toBeVisible()
    await importNative(page, accepted)
    await openNativeDiagnostics(page)
    await expect(card).toHaveClass(/acknowledged-warning/)
    if (preview) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        const accessibility = await new AxeBuilder({ page }).include('[data-finding-id]').analyze()
        expect(accessibility.violations).toEqual([])
      }
    }
    await card.getByRole('button', { name: 'Restore attention', exact: true }).click()
    await expect(card).not.toHaveClass(/acknowledged-warning/)
    await expect(badge).toHaveAttribute('data-root-count', String(before))
    await expect.poll(async () => (await nativeSaved(page)).warningAcknowledgements).toBeUndefined()
    await importNative(page, nativeTopology())
    await openNativeDiagnostics(page)
    await expect(card).not.toHaveClass(/acknowledged-warning/)
  })
}
