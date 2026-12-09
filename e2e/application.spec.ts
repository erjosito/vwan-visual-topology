import { downloadTopologyCopy, openWorkspaceActions } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { replaceActiveSavedTopology } from './workspace-storage-helpers'
import type { ElectronApplication } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { applicationFixture, applicationPlatformRequest } from '../tests/fixtures/application'
import { executePlatform } from '../src/platform/service'
import { loadLanguage, translate } from '../src/messages'
import '../src/application-messages-ja'
import '../src/network-detail-messages-ja'
import '../src/packet-messages-ja'
import { applicationTcpTopology } from '../tests/fixtures/application-tcp'
import { applicationFirewallTopology, applicationFirewallTransparentTopology } from '../tests/fixtures/application-firewall'
import { openNetworkConfiguration, closeNetworkConfiguration } from './packet-trace-helpers'

for (const locale of ['en', 'ja'] as const) {
test(`Firewall explicit proxy authoring ${locale} preserves original policy and conditional connections after reload`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message)
  const topology = applicationFirewallTopology(), config = topology.application!.services[0].firewallProxy!
  delete topology.application
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1600, height: 1000 })
  await page.goto(`/?mode=${locale === 'ja' ? 'hub-spoke' : 'full'}`)
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await page.getByRole('button', { name: t('VNet detail'), exact: true }).click()
    await openNetworkConfiguration(page, locale)
    return page.getByTestId('network-detail-dialog')
  }
  const dialog = await open(), editor = dialog.getByTestId('firewall-proxy-editor')
  await editor.locator('summary').click()
  const form = editor.getByTestId('firewall-proxy-form')
  await form.getByLabel(t('Firewall service name'), { exact: true }).fill('Original Firewall proxy')
  await form.getByLabel(t('Original Firewall policy ID'), { exact: true }).fill(config.policyId)
  await form.getByLabel(t('Enable explicit proxy in the declared policy'), { exact: true }).check()
  await form.getByLabel(t('Declare complete policy without inheritance, DNAT, threat intelligence, IDPS or TLS inspection (unverified)'), { exact: true }).check()
  await form.getByLabel(t('Declare successful service provisioning (unverified)'), { exact: true }).check()
  await form.getByLabel(t('Original DNS bindings (JSON)'), { exact: true }).fill(JSON.stringify(config.dnsBindings))
  await form.getByLabel(t('Original policy collections (JSON)'), { exact: true }).fill('{')
  await form.getByRole('button', { name: t('Save original Firewall policy'), exact: true }).click()
  await expect(editor.getByRole('alert')).toHaveText(t('Firewall policy was not saved. Check JSON syntax, original identities, priorities and dedicated Firewall subnet.'))
  await form.getByLabel(t('Original policy collections (JSON)'), { exact: true }).fill(JSON.stringify(config.collections))
  await form.getByRole('button', { name: t('Save original Firewall policy'), exact: true }).click()
  await expect(editor.getByRole('alert')).toHaveCount(0)
  const inspect = async (outcome: string) => {
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('firewall-proxy')
    await panel.getByLabel(t('Original client or resolver'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t(outcome)} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
  }
  await inspect('satisfied')
  const statuses = page.getByTestId('application-decisions').getByRole('heading').locator('span')
  await expect(statuses.nth(0)).toHaveAttribute('title', locale === 'ja' ? /明示された要件または構成チェックを満たしました/ : /check passed in the modeled snapshot/)
  await statuses.nth(1).focus()
  await expect(statuses.nth(1)).toHaveAccessibleDescription(locale === 'ja' ? /判断できません/ : /do not justify a decision/)
  await expect(page.getByTestId('application-connection-client-to-proxy')).toBeVisible()
  await expect(page.getByTestId('application-connection-proxy-to-backend')).toBeVisible()
  await expect(page.getByTestId('firewall-instance-returns').locator('summary')).toContainText('59')
  expect((await new AxeBuilder({ page }).include('[data-testid="firewall-proxy-editor"]').include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  const saved = await read()
  await page.reload()
  await open()
  await inspect('satisfied')
  expect(await read()).toEqual(saved)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await editor.locator('summary').click()
  await editor.getByLabel(t('Original Firewall service'), { exact: true }).selectOption(saved.application.services[0].id)
  const denied = structuredClone(config.collections)
  denied[0].action = 'deny'
  await editor.getByLabel(t('Original policy collections (JSON)'), { exact: true }).fill(JSON.stringify(denied))
  await editor.getByRole('button', { name: t('Save original Firewall policy'), exact: true }).click()
  await expect(page.getByTestId('application-decisions')).toHaveCount(0)
  await inspect('violated')
  await expect(page.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
  expect((await read()).application.services[0].firewallProxy.dnsBindings).toEqual(config.dnsBindings)
})

test(`Firewall transparent proxy ${locale} preserves native interception and original destination semantics`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message), topology = applicationFirewallTransparentTopology()
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1600, height: 1000 })
  await page.goto(`/?mode=${locale === 'ja' ? 'hub-spoke' : 'full'}`)
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await page.getByRole('button', { name: t('VNet detail'), exact: true }).click()
    await openNetworkConfiguration(page, locale)
  }
  const inspect = async () => {
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('firewall-proxy')
    await panel.getByLabel(t('Firewall proxy mode'), { exact: true }).selectOption('transparent')
    await expect(panel.getByLabel(t('Original destination IPv4'), { exact: true })).toHaveValue('10.93.1.4')
    await panel.getByLabel(t('Original client or resolver'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
    const client = panel.getByTestId('application-connection-client-to-proxy')
    await client.locator('summary').first().click()
    await expect(client.getByTestId('application-native-status').first()).toHaveText('proxy-intercepted')
    await expect(client.getByTestId('application-connection-tuple').first()).toHaveText('100.64.1.4:49152 -> 10.93.1.4:443')
    await expect(panel.getByTestId('application-connection-proxy-to-backend')).toBeVisible()
    await expect(panel.getByLabel(t('HTTP Host or HTTPS SNI'), { exact: true })).toHaveValue('app.example.test')
    return panel
  }
  await open()
  await inspect()
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  const saved = await read()
  await page.reload()
  await open()
  const panel = await inspect()
  expect(await read()).toEqual(saved)
  expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  await panel.getByLabel(t('Original destination IPv4'), { exact: true }).fill('198.51.100.40')
  await expect(panel.getByTestId('application-decisions')).toHaveCount(0)
  await panel.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
  await expect(panel.getByTestId('application-decisions').getByRole('heading', {
    name: `${t('Configuration')}: ${t('not-assessed')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
  })).toBeVisible()
  await expect(panel.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
})

test(`private TCP authoring ${locale} exposes separate connection tuples and preserves them after reload`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message)
  const topology = applicationTcpTopology()
  delete topology.application
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1600, height: 1000 })
  await page.goto('/?mode=full')
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await page.getByRole('button', { name: t('VNet detail'), exact: true }).click()
    await openNetworkConfiguration(page, locale)
    return page.getByTestId('network-detail-dialog')
  }
  const dialog = await open(), editor = dialog.getByTestId('tcp-proxy-editor')
  await editor.locator('summary').click()
  const form = editor.getByTestId('tcp-proxy-form')
  await form.getByLabel(t('TCP gateway name'), { exact: true }).fill('Declared TCP gateway')
  await form.getByLabel(t('Private frontend IPv4 (blank means unknown)'), { exact: true }).fill('10.92.1.10')
  await form.getByLabel(t('Serving instance IPv4 (blank means unknown)'), { exact: true }).fill('10.92.1.4')
  await form.getByLabel(t('Original TCP backend'), { exact: true }).selectOption({ label: 'backend VM / backend NIC / Primary (10.93.1.4)' })
  await form.getByLabel(t('Backend TCP port'), { exact: true }).fill('15433')
  await form.getByLabel(t('Declared default TCP probe health'), { exact: true }).selectOption('healthy')
  await form.getByLabel(t('Declare successful service provisioning (unverified)'), { exact: true }).check()
  await form.getByRole('button', { name: t('Save original TCP proxy'), exact: true }).click()
  await expect(dialog.getByTestId('application-flow-panel')).toBeVisible()
  const inspect = async () => {
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('tcp')
    await panel.getByLabel(t('Original client or resolver'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
    const decisions = panel.getByTestId('application-decisions')
    await expect(decisions.getByRole('heading', { name: `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true })).toBeVisible()
    for (const id of ['client-to-proxy', 'proxy-to-backend']) {
      const connection = decisions.getByTestId(`application-connection-${id}`)
      await connection.locator('summary').first().click()
      await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(id === 'client-to-proxy'
        ? '100.64.1.4:49152 -> 10.92.1.10:1433' : '10.92.1.4:49152 -> 10.93.1.4:15433')
      await connection.locator('summary').last().click()
      await expect(connection.getByTestId('application-connection-tuple')).toHaveCount(2)
    }
    expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  }
  await inspect()
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  const saved = await read()
  await page.reload()
  await open()
  await inspect()
  expect(await read()).toEqual(saved)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await editor.locator('summary').click()
  await editor.getByLabel(t('Original TCP gateway'), { exact: true }).selectOption(saved.application.services[0].id)
  await editor.getByLabel(t('Declared default TCP probe health'), { exact: true }).selectOption('unknown')
  await editor.getByRole('button', { name: t('Save original TCP proxy'), exact: true }).click()
  await expect(page.getByTestId('application-decisions')).toHaveCount(0)
  await page.getByRole('button', { name: t('Inspect application contract'), exact: true }).click()
  await expect(page.getByTestId('application-decisions').getByRole('heading', {
    name: `${t('Configuration')}: ${t('not-assessed')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
  })).toBeVisible()
  await expect(page.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
})
}

for (const mode of ['vwan', 'hub-spoke', 'full'] as const) {
  for (const locale of ['en', 'ja'] as const) {
    test(`${mode} ${locale}: original-identity contracts, keyboard, narrow layout and worker parity`, async ({ page }, testInfo) => {
      await loadLanguage(locale)
      const topology = applicationFixture(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      const t = (message: string) => translate(locale, message)
      const unexpected: string[] = [], errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') { unexpected.push(url.origin); await route.abort() }
        else await route.continue()
      })
      await page.addInitScript(({ key, value, locale }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
        localStorage.setItem('vwan-visual-topology:language:v1', locale)
      }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology }, locale })
      await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: locale === 'ja' ? 844 : 1000 })
      await page.goto(`/?mode=${mode}`)
      await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'dark' : 'light')
      const node = mode === 'vwan' ? page.locator('.spoke-node[data-node-id="original-network"]') : page.getByTestId('aznet-vnet-original-network')
      await node.click()
      const opener = page.getByRole('button', { name: t('VNet detail'), exact: true })
      await opener.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByTestId('network-detail-dialog'), panel = page.getByTestId('application-flow-panel')
      await expect(dialog.getByRole('button', { name: t('Close VNet detail'), exact: true })).toBeFocused()
      await openNetworkConfiguration(page, locale)
      await expect(panel.getByRole('heading', { name: t('Application and DNS contracts'), exact: true })).toBeVisible()
      await expect(panel.getByText('Declared gateway {0}', { exact: true })).toBeVisible()
      const inspect = panel.getByRole('button', { name: t('Inspect application contract'), exact: true })
      await inspect.focus()
      await page.keyboard.press('Enter')
      const decisions = panel.getByTestId('application-decisions')
      await expect(decisions).toBeVisible()
      await expect(decisions.locator('ol > li')).toHaveCount(5)
      await expect(dialog.getByTestId('application-subnet-reference')).toHaveText(`${t('Selected application reference')}: original-subnet`)
      await expect(dialog.getByTestId('application-workload-reference')).toBeVisible()
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
      const request = applicationPlatformRequest(mode)
      expect(await page.evaluate(async (input) => {
        const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
        return module.runBrowserSimulation(input)
      }, request)).toEqual(executePlatform(request))
      const bounded = { ...request, budget: { maxOutputBytes: 512 } }
      expect(await page.evaluate(async (input) => {
        const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
        return module.runBrowserSimulation(input)
      }, bounded)).toEqual(executePlatform(bounded))
      const cancelled = await page.evaluate(async (input) => {
        const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
        const controller = new AbortController()
        controller.abort()
        return module.runBrowserSimulation(input, controller.signal)
      }, request)
      expect(cancelled).toMatchObject({ contractVersion: 2, status: 'not assessed', errors: [{ code: 'CANCELLED' }] })
      expect(cancelled.application).toBeUndefined()
      await panel.getByLabel(t('Request host'), { exact: true }).fill('invalid/host')
      await expect(decisions).toHaveCount(0)
      await expect(dialog.getByTestId('application-subnet-reference')).toHaveCount(0)
      await inspect.click()
      await expect(panel.getByRole('alert')).toHaveText(t('The request could not be assessed. Check the original identities, hostname, path and explicit evaluation time.'))
      await expect(decisions).toHaveCount(0)
      await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('dns')
      await panel.getByLabel(t('Evaluation time (UTC)'), { exact: true }).fill('2026-11-16T00:00:00.000Z')
      await inspect.click()
      await expect(decisions.locator('ol > li')).toHaveCount(1)
      await expect(decisions.locator('ol > li > strong')).toHaveText(t('DNS selection'))
      await expect(dialog.getByTestId('application-subnet-reference')).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath(`${mode}-${locale}-application-contracts.png`), fullPage: true })
      const persisted = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
      expect((persisted.topology ?? persisted).application).toEqual(topology.application)
      await closeNetworkConfiguration(page, locale)
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible()
      await expect(opener).toBeFocused()
      await page.reload()
      await node.click()
      await opener.click()
      await openNetworkConfiguration(page, locale)
      await expect(panel.getByText('Declared gateway {0}', { exact: true })).toBeVisible()
      await expect(panel.getByTestId('application-decisions')).toHaveCount(0)
      expect(unexpected).toEqual([])
      expect(errors).toEqual([])
    })
  }
}

test('native edit/undo/export retains application identities and blocks deleting referenced endpoints', async ({ page }) => {
  const topology = applicationFixture('full'), key = 'aznet-visual-topology:v1'
  await page.addInitScript(({ key, topology }) => localStorage.setItem(key, JSON.stringify({ sampleId: '', topology })), { key, topology })
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-vnet-original-network').click()
  await page.getByRole('button', { name: 'VNet detail', exact: true }).click()
  const dialog = page.getByTestId('network-detail-dialog')
  await openNetworkConfiguration(page)
  await dialog.getByRole('button', { name: 'Inspect application contract', exact: true }).click()
  await expect(dialog.getByTestId('application-decisions')).toBeVisible()
  await dialog.getByRole('button', { name: 'Original workload', exact: true }).click()
  await dialog.getByLabel('Workload name', { exact: true }).first().fill('Edited original')
  await dialog.getByRole('button', { name: 'Save workload', exact: true }).click()
  await expect(dialog.getByTestId('application-decisions')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Remove workload and NICs', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Application:')
  await expect(dialog.getByRole('button', { name: 'Edited original', exact: true })).toBeVisible()
  await closeNetworkConfiguration(page)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '↶ Undo', exact: true }).click()
  const persisted = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!).topology
  expect(persisted.inventory.workloads[0].name).toBe('Original workload')
  expect(persisted.application).toEqual(topology.application)
  // The exported native document is the exact persistence envelope's topology.
  const download = page.waitForEvent('download')
  await downloadTopologyCopy(page)
  const exported = await download
  const stream = await exported.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  expect(JSON.parse(Buffer.concat(chunks).toString()).application).toEqual(topology.application)
})

test('offline Electron keeps unavailable contracts honest through UI and desktop worker', async ({ playwright }, testInfo) => {
  const profile = testInfo.outputPath('electron-profile')
  await mkdir(profile, { recursive: true })
  let application: ElectronApplication | undefined
  try {
    application = await playwright._electron.launch({ args: [resolve('platform-dist', 'electron', 'main.cjs'), `--user-data-dir=${profile}`] })
    const page = await application.firstWindow(), topology = applicationFixture('full')
    await page.getByTestId('aznet-app').waitFor()
    await replaceActiveSavedTopology(page, 'azure-net', JSON.stringify({ sampleId: '', topology }))
    await page.evaluate(() => {
      localStorage.setItem('vwan-visual-topology:language:v1', 'ja')
    })
    await application.context().setOffline(true)
    await page.goto('app://simulator/?mode=full')
    await page.getByTestId('aznet-vnet-original-network').click()
    await openWorkspaceActions(page)
    const tools = page.getByRole('button', { name: 'ツール', exact: true })
    if (await tools.getAttribute('aria-expanded') !== 'true') await tools.click()
    await page.locator('.workspace-tools-panel').getByRole('searchbox').fill('VNet の詳細')
    await page.getByRole('button', { name: 'VNet の詳細', exact: true }).click()
    await openNetworkConfiguration(page, 'ja')
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByRole('button', { name: translate('ja', 'Inspect application contract'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions')).toBeVisible()
    const result = await page.evaluate(async (request) => window.desktopSimulator!.simulate(request), applicationPlatformRequest())
    expect(result).toEqual({ ok: true, value: executePlatform(applicationPlatformRequest()) })
    await page.screenshot({ path: testInfo.outputPath('electron-ja-offline-contracts.png'), fullPage: true })
  } finally {
    try { await application?.close() }
    finally { await rm(profile, { recursive: true, force: true }) }
  }
})
