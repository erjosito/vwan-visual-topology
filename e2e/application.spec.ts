import { downloadTopologyCopy, openWorkspaceActions, openWorkspaceMenu, runWorkspaceHistory } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { replaceActiveSavedTopology } from './workspace-storage-helpers'
import type { ElectronApplication } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { applicationFixture, applicationPlatformRequest } from '../tests/fixtures/application'
import { executePlatform } from '../src/platform/service'
import { loadLanguage, translate } from '../src/messages'
import '../src/application-messages-ja'
import '../src/network-detail-messages-ja'
import '../src/packet-messages-ja'
import '../src/flow-path-messages'
import { applicationTcpTopology } from '../tests/fixtures/application-tcp'
import { applicationHttpRequest, applicationHttpTopology } from '../tests/fixtures/application-http'
import { applicationHttpPathRequest, applicationHttpPathTopology } from '../tests/fixtures/application-http-path'
import { applicationHttpFirewallRequest, applicationHttpFirewallTopology } from '../tests/fixtures/application-http-firewall'
import { createPlatformRequest } from '../src/platform/request'
import { applicationFirewallTopology, applicationFirewallTransparentTopology } from '../tests/fixtures/application-firewall'
import { openNetworkConfiguration, closeNetworkConfiguration, openSelectedVnetDetail } from './packet-trace-helpers'
import type { AzNetTopology } from '../src/azure-net/model'

for (const locale of ['en', 'ja'] as const) {
test(`AppGW gallery ${locale} uses frontend and backend terminology without unrelated Firewall DNAT controls`, async ({ page }, info) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message)
  const topology = JSON.parse(await readFile(resolve('samples', 'azure-net', 'appgw-only.json'), 'utf8')) as AzNetTopology
  topology.application!.services.unshift({ id: 'other-service', name: 'Other service', kind: 'application-gateway',
    owner: { kind: 'vnet', id: 'web-vnet' }, references: [], unsupportedFeatures: [] })
  await page.addInitScript(({ topology, locale }) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
  await page.goto('/?mode=full')
  await openSelectedVnetDetail(page, 'web-vnet')
  const dialog = page.getByTestId('network-detail-dialog')
  await dialog.locator('[data-original-entity="application:appgw"] .detail-device-target').click({ button: 'right' })
  await dialog.getByRole('menuitem', { name: t('Test HTTP(S) flow'), exact: true }).click()
  const panel = dialog.getByTestId('application-flow-panel')
  await expect(dialog.getByRole('heading', { name: t('Application Gateway HTTP(S) flow'), level: 2, exact: true })).toBeVisible()
  await expect(panel.getByLabel(t('Application service'), { exact: true })).toHaveValue('appgw')
  await expect(panel).toContainText(t('HTTP(S) listeners and backend pools'))
  await expect(panel.locator('[name="ingress"]')).toHaveCount(0)
  await expect(panel).not.toContainText('DNAT')
  await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('dns')
  await closeNetworkConfiguration(page, locale)
  await dialog.locator('[data-original-entity="application:appgw"] .detail-device-target').click({ button: 'right' })
  await dialog.getByRole('menuitem', { name: t('Test HTTP(S) flow'), exact: true }).click()
  await expect(panel.getByLabel(t('Application operation'), { exact: true })).toHaveValue('http')
  await panel.getByLabel(t('Frontend IP address'), { exact: true }).selectOption('public')
  await expect(panel.getByLabel(t('Client'), { exact: true })).toHaveValue('external')
  await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
  await expect(panel.getByTestId('application-decisions').getByRole('heading').first()).toHaveText(
    `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`)
  for (const [id, tuple] of [['client-to-proxy', '198.51.100.10:49152 -> 203.0.113.10:443'],
    ['proxy-to-backend', '192.168.200.7:1024-65535 -> 192.168.1.4:443']]) {
    const connection = panel.getByTestId(`application-connection-${id}`)
    await connection.locator('summary').first().click()
    await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(tuple)
  }
  expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  expect(await dialog.getByTestId('network-configuration-dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await info.attach('AppGW-flow-terminology', { body: await panel.screenshot(), contentType: 'image/png' })
})

test(`ordered HTTP paths ${locale} authoring preserves order, default, health, original tuples and worker parity`, async ({ page }) => {
  test.setTimeout(120000)
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message), topology = applicationHttpPathTopology()
  delete topology.application!.services[0].httpProxy!.pathMap
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'View')
  await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'dark' : 'light')
  await page.keyboard.press('Escape')
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
  }
  await open()
  const dialog = page.getByTestId('network-detail-dialog'), editor = dialog.getByTestId('http-proxy-editor')
  const edit = async () => {
    if (!await editor.evaluate((element) => (element as HTMLDetailsElement).open)) await editor.locator('summary').first().click()
    await editor.getByLabel(t('Original HTTP gateway'), { exact: true }).selectOption(topology.application!.services[0].id)
    const section = editor.locator('details')
    if (!await section.evaluate((element) => (element as HTMLDetailsElement).open)) await section.locator('summary').click()
    return editor.getByTestId('http-proxy-form')
  }
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  let form = await edit()
  await form.getByLabel(t('Enable ordered path map'), { exact: true }).check()
  await form.getByLabel(t('Original path map ID'), { exact: true }).fill('url-path-map')
  await form.getByRole('button', { name: t('Add original backend'), exact: true }).click()
  const backend = form.locator('[data-http-path-backend]')
  await backend.getByLabel(t('Original backend pool ID'), { exact: true }).fill('image-pool')
  await backend.getByLabel(t('Original backend endpoint'), { exact: true }).selectOption({ label: 'Image backend / Image NIC / Primary (10.93.1.5)' })
  await backend.getByLabel(t('Backend HTTP scheme'), { exact: true }).selectOption('https')
  await backend.getByLabel(t('Backend HTTP port'), { exact: true }).fill('8443')
  await backend.getByLabel(t('Declared HTTP backend health'), { exact: true }).selectOption('healthy')
  for (const rule of applicationHttpPathTopology().application!.services[0].httpProxy!.pathMap!.rules) {
    await form.getByRole('button', { name: t('Add path rule'), exact: true }).click()
    const row = form.locator('[data-http-path-rule]').last()
    await row.getByLabel(t('Original path rule ID'), { exact: true }).fill(rule.id)
    await row.getByLabel(t('Path patterns (one per line)'), { exact: true }).fill(rule.paths.join('\n'))
    await row.getByLabel(t('Selected original pool ID'), { exact: true }).fill(rule.poolId)
  }
  const save = async () => {
    await form.getByRole('button', { name: t('Save original HTTP proxy'), exact: true }).click()
    await expect(form.getByRole('alert')).toHaveCount(0)
  }
  await save()
  const saved = await read()
  expect(saved).toEqual(applicationHttpPathTopology())
  const inspect = async (path: string, pool: string, rule: string, outcome = 'satisfied') => {
    const panel = dialog.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByLabel(t('Absolute request path'), { exact: true }).fill(path)
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t(outcome)} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
    await expect(panel.getByTestId('application-path-selection')).toContainText(pool)
    await expect(panel.getByTestId('application-path-selection')).toContainText(rule)
    return panel
  }
  let panel = await inspect('/IMAGES/logo.png', 'image-pool', 'images')
  await expect(panel.getByTestId('application-http-metadata')).toContainText('HTTPS:8443')
  for (const id of ['client-to-proxy', 'proxy-to-backend']) {
    const connection = panel.getByTestId(`application-connection-${id}`)
    await connection.locator('summary').first().click()
    await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(id === 'client-to-proxy'
      ? '100.64.1.4:49152 -> 10.92.1.10:443' : '10.92.1.4:1024-65535 -> 10.93.1.5:8443')
  }
  await expect(panel.getByRole('region', { name: t('Path'), exact: true })).toHaveCount(1)
  await expect(panel.locator('.flow-path-lane')).toHaveCount(4)
  const tuples = panel.locator('.flow-path-tuples').first()
  await expect(tuples).toBeVisible()
  await expect(tuples).toContainText(t('Before'))
  await expect(tuples).toContainText(t('After'))
  const hop = panel.locator('.flow-path-evidence').first()
  await hop.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(hop).toContainText(t('Original resource ID'))
  expect((await new AxeBuilder({ page }).include('[data-testid="http-proxy-editor"]').include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await page.reload()
  await open()
  expect(await read()).toEqual(saved)
  form = await edit()
  await form.getByLabel(t('HTTP gateway name'), { exact: true }).fill('Renamed original gateway')
  await save()
  expect((await read()).application.services[0].httpProxy).toEqual(saved.application.services[0].httpProxy)
  form = await edit()
  await form.getByRole('button', { name: `${t('Move path rule up')} 2`, exact: true }).focus()
  await page.keyboard.press('Enter')
  await save()
  await inspect('/images/logo.png', 'http-pool', 'catch-all')
  form = await edit()
  await form.locator('[data-http-path-rule]').first().getByRole('button', { name: t('Remove path rule'), exact: true }).click()
  await save()
  panel = await inspect('/other', 'http-pool', t('Default backend pool'))
  await expect(panel.getByTestId('application-http-metadata')).toContainText('HTTP:15433')
  for (const health of ['unknown', 'unhealthy'] as const) {
    form = await edit()
    await form.locator('[data-http-path-backend]').getByLabel(t('Declared HTTP backend health'), { exact: true }).selectOption(health)
    await save()
    panel = await inspect('/images/logo.png', 'image-pool', 'images', health === 'unknown' ? 'not-assessed' : 'violated')
    await expect(panel.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
  }
  form = await edit()
  const beforeInvalid = await read()
  await form.locator('[data-http-path-rule]').getByLabel(t('Selected original pool ID'), { exact: true }).fill('missing-pool')
  await form.getByRole('button', { name: t('Save original HTTP proxy'), exact: true }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  expect(await read()).toEqual(beforeInvalid)
  await closeNetworkConfiguration(page, locale)
  await dialog.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
  await runWorkspaceHistory(page, 'Undo')
  expect((await read()).application.services[0].httpProxy.pathMap.backends[0].declaredHealth).toBe('unknown')
  for (const path of ['/IMAGES/logo.png', '/other', '/images/%41']) {
    const request = createPlatformRequest({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology: saved },
      application: applicationHttpPathRequest(path) })
    expect(await page.evaluate(async (input) => {
      const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
      return module.runBrowserSimulation(input)
    }, request)).toEqual(executePlatform(request))
  }
})

test(`basic HTTP gateway authoring ${locale} preserves identities, independent tuples and metadata after reload and undo`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message), topology = applicationHttpTopology()
  delete topology.application
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'View')
  await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'dark' : 'light')
  await page.keyboard.press('Escape')
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
    return page.getByTestId('network-detail-dialog')
  }
  const dialog = await open(), editor = dialog.getByTestId('http-proxy-editor')
  await editor.locator('summary').first().focus()
  await page.keyboard.press('Enter')
  const form = editor.getByTestId('http-proxy-form')
  await form.getByLabel(t('HTTP gateway name'), { exact: true }).fill('Original HTTP gateway')
  await form.getByLabel(t('Provisioned deployment capability'), { exact: true }).selectOption('enhanced')
  await form.getByLabel(t('Private frontend IPv4 (blank means unknown)'), { exact: true }).fill('10.92.1.10')
  await form.getByLabel(t('Serving instance IPv4 (blank means unknown)'), { exact: true }).fill('10.92.1.4')
  await form.getByLabel(t('Original HTTP backend'), { exact: true }).selectOption({ label: 'backend VM / backend NIC / Primary (10.93.1.4)' })
  await form.getByLabel(t('Backend HTTP port'), { exact: true }).fill('15433')
  await form.getByLabel(t('Declared HTTP backend health'), { exact: true }).selectOption('healthy')
  await form.getByLabel(t('Declare successful service provisioning (unverified)'), { exact: true }).check()
  await form.getByRole('button', { name: t('Save original HTTP proxy'), exact: true }).click()
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  const saved = await read(), config = saved.application.services[0].httpProxy
  expect(saved.inventory.publicIps).toEqual([])
  expect(config.backendScheme).toBe('http')
  expect(config.listener.scheme).toBe('https')
  const inspect = async (outcome = 'satisfied') => {
    const panel = dialog.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByLabel(t('TCP source port'), { exact: true }).fill('51001')
    await panel.getByLabel(t('Absolute request path'), { exact: true }).fill('/unchanged/path')
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t(outcome)} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
    return panel
  }
  let panel = await inspect()
  const metadata = panel.getByTestId('application-http-metadata')
  await expect(metadata).toContainText('/unchanged/path')
  await expect(metadata).toContainText('HTTP:15433')
  await expect(metadata.locator('code').last()).toHaveText('100.64.1.4')
  for (const id of ['client-to-proxy', 'proxy-to-backend']) {
    const connection = panel.getByTestId(`application-connection-${id}`)
    await connection.locator('summary').first().focus()
    await page.keyboard.press('Enter')
    await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(id === 'client-to-proxy'
      ? '100.64.1.4:51001 -> 10.92.1.10:443' : '10.92.1.4:1024-65535 -> 10.93.1.4:15433')
  }
  const availability = panel.getByTestId('application-decisions').getByRole('heading').first().locator('span').last()
  await availability.focus()
  await expect(availability).toHaveAccessibleDescription(locale === 'ja' ? /判断できません/ : /do not justify a decision/)
  expect((await new AxeBuilder({ page }).include('[data-testid="http-proxy-editor"]').include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await page.reload()
  await open()
  panel = await inspect()
  expect(await read()).toEqual(saved)
  if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').first().click()
  await editor.getByLabel(t('Original HTTP gateway'), { exact: true }).selectOption(saved.application.services[0].id)
  await form.getByLabel(t('Gateway SKU'), { exact: true }).selectOption('WAF_v2')
  await form.getByRole('button', { name: t('Save original HTTP proxy'), exact: true }).click()
  const edited = (await read()).application.services[0].httpProxy
  expect([edited.listener.id, edited.ruleId, edited.poolId, edited.frontends[0].id])
    .toEqual([config.listener.id, config.ruleId, config.poolId, config.frontends[0].id])
  await expect(panel.getByTestId('application-decisions')).toHaveCount(0)
  await inspect('not-assessed')
  await expect(panel.getByText(t('WAF_v2 requires an explicitly disabled policy for this pass-through slice. An unknown required WAF policy cannot qualify the request.'), { exact: true }).first()).toBeVisible()
  await closeNetworkConfiguration(page, locale)
  await dialog.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
  await runWorkspaceHistory(page, 'Undo')
  expect(await read()).toEqual(saved)
})

test(`basic HTTP frontends ${locale} require explicit selection when ambiguous`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message), topology = applicationHttpTopology()
  topology.inventory!.publicIps.push({ id: 'original-gateway-pip', name: 'Original gateway public IP', sku: 'Standard', allocation: 'Static', address: '198.51.100.40' })
  const service = topology.application!.services[0]
  service.httpProxy!.frontends.push({ id: 'original-public', kind: 'public', publicIpId: 'original-gateway-pip' })
  service.references.push({ kind: 'public-ip', id: 'original-gateway-pip' })
  await page.addInitScript(({ topology, locale }) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'View')
  await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'light' : 'dark')
  await page.keyboard.press('Escape')
  await page.getByTestId('aznet-vnet-proxy').click()
  await openSelectedVnetDetail(page)
  await openNetworkConfiguration(page, locale)
  const panel = page.getByTestId('application-flow-panel')
  await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
  const inspect = async (outcome: string) => {
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t(outcome)} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
  }
  await inspect('not-assessed')
  await expect(panel.getByText(t('Select an original frontend explicitly. Only a single unambiguous frontend may be inferred; client kind never selects exposure.'), { exact: true }).first()).toBeVisible()
  await expect(panel.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
  const frontend = panel.getByLabel(t('Frontend IP address'), { exact: true })
  await frontend.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(frontend).toHaveValue('private')
  await inspect('satisfied')
  await frontend.selectOption('original-public')
  await inspect('violated')
  await expect(panel.getByText(t('The exact original frontend, HTTP(S) scheme, port and optional hostname select the basic rule.'), { exact: true }).first()).toBeVisible()
  await expect(panel.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
  expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
})

for (const stage of ['application', 'dnat'] as const) {
test(`composed HTTP Firewall ${stage} ${locale} keeps original ingress and native connection identities`, async ({ page }) => {
  await loadLanguage(locale)
  const t = (message: string) => translate(locale, message), topology = applicationHttpFirewallTopology(stage)
  const externalRequests: string[] = []
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') { externalRequests.push(url.origin); await route.abort() }
    else await route.continue()
  })
  await page.addInitScript(({ topology, locale }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('vwan-visual-topology:language:v1', locale)
  }, { topology, locale })
  await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'View')
  await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'dark' : 'light')
  await page.keyboard.press('Escape')
  const open = async () => {
    await page.getByTestId('aznet-vnet-proxy').click()
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
  }
  const inspect = async () => {
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Frontend IP address'), { exact: true }).selectOption('private')
    if (stage === 'dnat') {
      await panel.getByLabel(t('Azure Firewall public IP (DNAT)'), { exact: true }).selectOption('firewall-public')
      await panel.getByLabel(t('Request port'), { exact: true }).fill('8443')
    } else await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
    await expect(panel.getByText(t('Composed Firewall stage'), { exact: true })).toBeVisible()
    const visibleStages = panel.locator('.flow-path-hop .flow-path-tuples')
    await expect(visibleStages.first()).toBeVisible()
    expect(await visibleStages.count()).toBeGreaterThan(2)
    expect(await visibleStages.evaluateAll((stages) => stages.every((stage) =>
      stage.checkVisibility({ checkVisibilityCSS: true }) && stage.querySelectorAll('strong').length === 2))).toBe(true)
    const client = panel.getByTestId('application-connection-client-to-proxy')
    await client.locator('summary').first().click()
    await expect(client.getByTestId('application-connection-tuple').first()).toHaveText(stage === 'dnat'
      ? '198.51.100.10:49152 -> 203.0.113.20:8443' : '100.64.1.4:49152 -> 10.92.1.10:443')
    const backend = panel.getByTestId('application-connection-proxy-to-backend')
    await backend.locator('summary').first().click()
    await expect(backend.getByTestId('application-connection-tuple').first()).toHaveText('10.92.1.4:1024-65535 -> 10.93.1.4:15433')
    const metadata = panel.getByTestId('application-http-metadata')
    await expect(metadata).toContainText('HTTP:15433')
    if (stage === 'application') {
      await expect(backend.getByTestId('application-native-status').first()).toHaveText('proxy-intercepted')
      const nested = panel.getByTestId('application-connection-firewall-to-backend')
      await nested.locator('summary').first().focus()
      await page.keyboard.press('Enter')
      await expect(nested.getByTestId('application-connection-tuple').first()).toHaveText('10.92.2.0/26:1024-65535 -> 10.93.1.4:15433')
      await expect(metadata.locator('code').nth(2)).toHaveText('100.64.1.4')
    } else {
      await expect(panel.getByTestId('application-connection-firewall-to-backend')).toHaveCount(0)
      await expect(metadata.locator('code').nth(2)).toHaveText('10.92.2.4')
      await expect(metadata).toContainText(`${t('Transport peer uncertainty')}: 10.92.2.0/26`)
      await client.locator('summary').last().click()
      await expect(client.getByTestId('application-connection-tuple').last()).toHaveText('10.92.1.10:443 -> 10.92.2.0/26:49152')
    }
    return panel
  }
  await open()
  await inspect()
  if (stage === 'dnat') {
    const editor = page.getByTestId('firewall-proxy-editor')
    if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').click()
    await editor.getByLabel(t('Original Firewall service'), { exact: true }).selectOption('firewall-service')
    await expect(editor.getByLabel(t('Firewall DNAT configuration'), { exact: true })).toHaveValue('declared')
    await expect(editor.getByLabel(t('Declare complete policy without inheritance, threat intelligence, IDPS or TLS inspection (unverified)'), { exact: true })).toBeChecked()
    await editor.getByRole('button', { name: t('Save original Firewall policy'), exact: true }).click()
    await expect(editor.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.application.services[1].firewallProxy.dnat)).toBe('declared')
  }
  await page.reload()
  await open()
  const panel = await inspect()
  expect((await new AxeBuilder({ page }).include('[data-testid="application-flow-panel"]').analyze()).violations).toEqual([])
  expect(await page.getByTestId('network-detail-dialog').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  const request = createPlatformRequest({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology },
    application: stage === 'dnat' ? applicationHttpFirewallRequest() : applicationHttpRequest() })
  expect(await page.evaluate(async (input) => {
    const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
    return module.runBrowserSimulation(input)
  }, request)).toEqual(executePlatform(request))
  expect(externalRequests).toEqual([])
  if (stage === 'dnat') {
    await panel.getByLabel(t('Azure Firewall public IP (DNAT)'), { exact: true }).selectOption('')
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions').getByRole('heading', {
      name: `${t('Configuration')}: ${t('violated')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
    })).toBeVisible()
    await expect(panel.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
  }
})
}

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
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
    return page.getByTestId('network-detail-dialog')
  }
  const dialog = await open(), editor = dialog.getByTestId('firewall-proxy-editor')
  if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').click()
  const form = editor.getByTestId('firewall-proxy-form')
  await form.getByLabel(t('Firewall service name'), { exact: true }).fill('Original Firewall proxy')
  await form.getByLabel(t('Original Firewall policy ID'), { exact: true }).fill(config.policyId)
  await form.getByLabel(t('Enable explicit proxy in the declared policy'), { exact: true }).check()
  await form.getByLabel(t('Declare complete policy without inheritance, threat intelligence, IDPS or TLS inspection (unverified)'), { exact: true }).check()
  await form.getByLabel(t('Firewall DNAT configuration'), { exact: true }).selectOption('none')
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
    await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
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
  if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').click()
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
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
  }
  const inspect = async () => {
    const panel = page.getByTestId('application-flow-panel')
    await panel.getByLabel(t('Application operation'), { exact: true }).selectOption('firewall-proxy')
    await panel.getByLabel(t('Firewall proxy mode'), { exact: true }).selectOption('transparent')
    await expect(panel.getByLabel(t('Original destination IPv4'), { exact: true })).toHaveValue('10.93.1.4')
    await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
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
  await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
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
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page, locale)
    return page.getByTestId('network-detail-dialog')
  }
  const dialog = await open(), editor = dialog.getByTestId('tcp-proxy-editor')
  if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').click()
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
    await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
    await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
    const decisions = panel.getByTestId('application-decisions')
    await expect(decisions.getByRole('heading', { name: `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true })).toBeVisible()
    for (const id of ['client-to-proxy', 'proxy-to-backend']) {
      const connection = decisions.getByTestId(`application-connection-${id}`)
      await connection.locator('summary').first().click()
      await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(id === 'client-to-proxy'
        ? '100.64.1.4:49152 -> 10.92.1.10:1433' : '10.92.1.4:1024-65535 -> 10.93.1.4:15433')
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
  if (!await editor.evaluate(element => (element as HTMLDetailsElement).open)) await editor.locator('summary').click()
  await editor.getByLabel(t('Original TCP gateway'), { exact: true }).selectOption(saved.application.services[0].id)
  await editor.getByLabel(t('Declared default TCP probe health'), { exact: true }).selectOption('unknown')
  await editor.getByRole('button', { name: t('Save original TCP proxy'), exact: true }).click()
  await expect(page.getByTestId('application-decisions')).toHaveCount(0)
  await page.getByRole('button', { name: t('Test application flow'), exact: true }).click()
  await expect(page.getByTestId('application-decisions').getByRole('heading', {
    name: `${t('Configuration')}: ${t('not-assessed')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
  })).toBeVisible()
  await expect(page.getByTestId('application-connection-proxy-to-backend')).toHaveCount(0)
})
}

for (const mode of ['full'] as const) {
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
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel(t('Theme'), { exact: true }).selectOption(locale === 'ja' ? 'dark' : 'light')
      await page.keyboard.press('Escape')
      const node = mode === 'vwan' ? page.locator('.spoke-node[data-node-id="original-network"]') : page.getByTestId('aznet-vnet-original-network')
      await node.click()
      const opener = page.getByTestId('aznet-select-vnet-original-network')
      await openSelectedVnetDetail(page)
      const dialog = page.getByTestId('network-detail-dialog'), panel = page.getByTestId('application-flow-panel')
      await expect(dialog.getByRole('button', { name: t('Close VNet detail'), exact: true })).toBeFocused()
      await openNetworkConfiguration(page, locale)
      await expect(panel.getByRole('heading', { name: t('Application Gateway HTTP(S) flow'), exact: true })).toBeVisible()
      await expect(panel.getByText('Declared gateway {0}', { exact: true })).toBeVisible()
      const inspect = panel.getByRole('button', { name: t('Test application flow'), exact: true })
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
      await openSelectedVnetDetail(page)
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
  await openSelectedVnetDetail(page)
  const dialog = page.getByTestId('network-detail-dialog')
  await openNetworkConfiguration(page)
  await dialog.getByRole('button', { name: 'Test application flow', exact: true }).click()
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
  await runWorkspaceHistory(page, 'Undo')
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
  test.setTimeout(120000)
  await loadLanguage('ja')
  const t = (message: string) => translate('ja', message)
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
    await panel.getByRole('button', { name: translate('ja', 'Test application flow'), exact: true }).click()
    await expect(panel.getByTestId('application-decisions')).toBeVisible()
    const result = await page.evaluate(async (request) => window.desktopSimulator!.simulate(request), applicationPlatformRequest())
    expect(result).toEqual({ ok: true, value: executePlatform(applicationPlatformRequest()) })
    await page.screenshot({ path: testInfo.outputPath('electron-ja-offline-contracts.png'), fullPage: true })
    for (const stage of ['basic', 'paths', 'network', 'application', 'dnat'] as const) {
      const topology = stage === 'paths' ? applicationHttpPathTopology() : stage === 'basic' ? applicationHttpTopology() : applicationHttpFirewallTopology(stage)
      const request = createPlatformRequest({ contractVersion: 2, operation: 'application', document: { mode: 'full', topology },
        application: stage === 'paths' ? applicationHttpPathRequest() : stage === 'dnat' ? applicationHttpFirewallRequest() : applicationHttpRequest() })
      await replaceActiveSavedTopology(page, 'azure-net', JSON.stringify({ sampleId: '', topology }))
      await page.goto('app://simulator/?mode=full')
      await page.getByTestId('aznet-vnet-proxy').click()
      await openWorkspaceActions(page)
      const tools = page.getByRole('button', { name: 'ツール', exact: true })
      if (await tools.getAttribute('aria-expanded') !== 'true') await tools.click()
      await page.locator('.workspace-tools-panel').getByRole('searchbox').fill('VNet の詳細')
      await page.getByRole('button', { name: 'VNet の詳細', exact: true }).click()
      await openNetworkConfiguration(page, 'ja')
      const panel = page.getByTestId('application-flow-panel')
      await panel.getByLabel(t('Frontend IP address'), { exact: true }).selectOption('private')
      await panel.getByLabel(t('Absolute request path'), { exact: true }).fill(stage === 'paths' ? '/images/logo.png' : '/unchanged/path')
      if (stage === 'dnat') {
        await panel.getByLabel(t('Azure Firewall public IP (DNAT)'), { exact: true }).selectOption('firewall-public')
        await panel.getByLabel(t('Request port'), { exact: true }).fill('8443')
      } else await panel.getByLabel(t('Client'), { exact: true }).selectOption({ label: 'client VM / client NIC / Primary (100.64.1.4) [Client / client]' })
      await panel.getByRole('button', { name: t('Test application flow'), exact: true }).click()
      await expect(panel.getByTestId('application-decisions').getByRole('heading', {
        name: `${t('Configuration')}: ${t('satisfied')} · ${t('Application availability')}: ${t('not-assessed')}`, exact: true,
      })).toBeVisible()
      for (const id of ['client-to-proxy', 'proxy-to-backend', ...(stage === 'application' ? ['firewall-to-backend'] : [])]) {
        const connection = panel.getByTestId(`application-connection-${id}`)
        await connection.locator('summary').first().click()
        await expect(connection.getByTestId('application-connection-tuple').first()).toHaveText(id === 'client-to-proxy'
          ? stage === 'dnat' ? '198.51.100.10:49152 -> 203.0.113.20:8443' : '100.64.1.4:49152 -> 10.92.1.10:443'
          : id === 'firewall-to-backend' ? '10.92.2.0/26:1024-65535 -> 10.93.1.4:15433' : stage === 'paths' ? '10.92.1.4:1024-65535 -> 10.93.1.5:8443' : '10.92.1.4:1024-65535 -> 10.93.1.4:15433')
      }
      const metadata = panel.getByTestId('application-http-metadata')
      await expect(metadata).toContainText(stage === 'paths' ? '/images/logo.png' : '/unchanged/path')
      await expect(metadata).toContainText(stage === 'paths' ? 'HTTPS:8443' : 'HTTP:15433')
      await expect(metadata.locator('code').nth(2)).toHaveText(stage === 'dnat' ? '10.92.2.4' : '100.64.1.4')
      if (stage !== 'basic' && stage !== 'paths') await expect(panel.getByText(t('Composed Firewall stage'), { exact: true })).toBeVisible()
      if (stage === 'paths') {
        await expect(panel.getByTestId('application-path-selection')).toContainText('images')
        await expect(panel.getByTestId('application-path-selection')).toContainText('image-pool')
      }
      if (stage === 'application') await expect(panel.getByTestId('application-connection-proxy-to-backend').getByTestId('application-native-status').first()).toHaveText('proxy-intercepted')
      const desktop = await page.evaluate(async (request) => window.desktopSimulator!.simulate(request), request)
      expect(desktop).toEqual({ ok: true, value: executePlatform(request) })
      if (!desktop.ok) throw new Error('Offline desktop simulation failed')
      const observed = desktop.value.application!
      expect(observed.configuration).toBe('satisfied')
      expect(observed.availability).toBe('not-assessed')
      expect(observed.connections!.map((connection) => connection.id)).toEqual([
        'client-to-proxy', 'proxy-to-backend', ...(stage === 'application' ? ['firewall-to-backend'] : []),
      ])
      const backend = observed.connections![1]
      expect(backend.forward.tuple?.sourceAddress).toBe('10.92.1.4')
      expect(backend.forward.native).toBeDefined()
      expect(backend.reply.native).toBeDefined()
      if (stage === 'network') {
        expect(backend.forward.steps.some((step) => step.entity.id === 'firewall')).toBe(true)
        expect(backend.reply.steps.some((step) => step.entity.id === 'firewall')).toBe(true)
      }
      if (stage === 'application') expect(observed.connections![2].forward.tuple?.sourceAddress).toBe('10.92.2.4')
      if (stage === 'dnat') {
        expect(observed.connections![0].forward.steps.at(-1)!.after).toMatchObject({ destinationAddress: '10.92.1.10', destinationPort: 443 })
        expect(observed.connections![0].reply.steps.some((step) => step.after?.sourceAddress === '203.0.113.20' && step.after.destinationAddress === '198.51.100.10')).toBe(true)
        expect(observed.http?.transportPeerUncertainty).toEqual(['10.92.2.0/26'])
      }
    }
  } finally {
    try { await application?.close() }
    finally { await rm(profile, { recursive: true, force: true }) }
  }
})
