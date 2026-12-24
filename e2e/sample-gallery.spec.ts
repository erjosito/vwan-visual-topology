import { openWorkspaceMenu, openWorkspaceTools, runWorkspaceHistory } from './document-action-helpers'
import { loadLanguage, translate } from '../src/i18n'
import { expect, test } from '@playwright/test'
import { AZURE_NET_SAMPLE_GALLERY } from '../src/sample-catalog'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'

const modes = [
  { mode: 'full', prefix: 'aznet', sample: 'uc1-hub-spoke-nva-ars-baseline', other: 'hybrid-vwan-and-hub-spoke', key: 'aznet-visual-topology:v1', file: '/docs/samples/azure-net/uc1-hub-spoke-nva-ars-baseline.json' },
] as const

test('multi-hub sample opens with its qualified experiment', async ({ page }) => {
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'Learn')
  await page.getByTestId('aznet-open-sample-gallery-btn').click()
  const gallery = page.getByTestId('aznet-sample-gallery-modal')
  await gallery.getByRole('searchbox').fill('multi-hub-vwan-baseline')
  const card = gallery.getByTestId('aznet-gallery-card-multi-hub-vwan-baseline')
  await card.getByTestId('aznet-gallery-details-multi-hub-vwan-baseline').click()
  await expect(card).toContainText('Model-qualified experiment')
  await expect(card).toContainText('10.42.0.0/16')
  await card.getByTestId('aznet-gallery-load-multi-hub-vwan-baseline').click()
  await expect(gallery).toHaveCount(0)
  await expect(page.getByTestId('aznet-sample-select')).toHaveValue('multi-hub-vwan-baseline')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).sampleId))
    .toBe('multi-hub-vwan-baseline')
})

for (const entry of modes) {
  test(`${entry.mode}: shared search, keyboard focus and samples open as independently retained tabs`, async ({ page }) => {
    await page.goto(`/?mode=${entry.mode}`)
    await expect(page.getByTestId(entry.mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    const opener = page.getByRole('button', { name: 'Sample topologies', exact: true })
    await openWorkspaceMenu(page, 'Learn')
    await opener.click()
    const gallery = page.getByTestId(`${entry.prefix}-sample-gallery-modal`)
    const sharedFont = await page.locator('html').evaluate((element) => getComputedStyle(element).fontFamily)
    await expect(gallery.getByRole('heading', { name: 'Sample topologies', exact: true })).toHaveCSS('font-family', sharedFont)
    const search = gallery.getByRole('searchbox', { name: 'Search samples', exact: true })
    await expect(search).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    expect(await gallery.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await search.fill('nothing-matches-this-sample')
    await expect(gallery).toContainText('No samples match your search.')
    await page.keyboard.press('Escape')
    await expect(gallery).toHaveCount(0)
    await expect(page.locator('.presentation-group > summary').filter({ hasText: /^Learn$/ })).toBeFocused()

    await openWorkspaceMenu(page, 'Learn')
    await opener.click()
    if (entry.mode !== 'vwan') await gallery.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('validation')
    await search.fill(entry.sample)
    await expect(gallery.locator('article')).toHaveCount(1)
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.sample}`).click()
    await expect(gallery).toHaveCount(0)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).not.toBeNull()
    const original = await page.evaluate((key) => localStorage.getItem(key), entry.key)
    const originalTab = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
    await openWorkspaceMenu(page, 'Learn')
    await opener.click()
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.other}`).click()
    await expect(gallery).toHaveCount(0)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).not.toBe(original)
    const replacement = await page.evaluate((key) => localStorage.getItem(key), entry.key)
    expect(await page.evaluate(id => localStorage.getItem(`network-simulator:workspace-tab:v1:${id}:topology`), originalTab)).toBe(original)
    await expect(page.getByRole('tablist', { name: 'Designs', exact: true }).getByRole('tab')).toHaveCount(3)
    await page.reload()
    await expect(page.getByTestId(entry.mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    expect(await page.evaluate((key) => localStorage.getItem(key), entry.key)).toBe(replacement)
    await page.locator(`#workspace-tab-${originalTab}`).click()
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).toBe(original)
  })

  test(`${entry.mode}: failed sample load preserves the workspace and narrow dark gallery retries`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto(`/?mode=${entry.mode}`)
    await expect(page.getByTestId(entry.mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    await openWorkspaceMenu(page, 'View')
    await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark')
    await page.keyboard.press('Escape')
    if (entry.mode !== 'vwan') await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).not.toBeNull()
    const original = await page.evaluate((key) => localStorage.getItem(key), entry.key)
    await page.route(`**${entry.file}`, (route) => route.fulfill({ status: 503, body: 'Unavailable' }))
    await openWorkspaceMenu(page, 'Learn')
    await page.getByRole('button', { name: 'Sample topologies', exact: true }).click()
    const gallery = page.getByTestId(`${entry.prefix}-sample-gallery-modal`)
    if (entry.mode !== 'vwan') await gallery.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('validation')
    await gallery.getByRole('searchbox', { name: 'Search samples' }).fill(entry.sample)
    const bounds = await gallery.boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
    expect(await gallery.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.sample}`).click()
    await expect(gallery.getByRole('alert')).toContainText('Your current workspace is unchanged.')
    expect(await page.evaluate((key) => localStorage.getItem(key), entry.key)).toBe(original)
    await page.unroute(`**${entry.file}`)
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.sample}`).click()
    await expect(gallery).toHaveCount(0)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).not.toBe(original)
  })

  test(`${entry.mode}: closing a pending gallery load cancels it without overwriting a later sample`, async ({ page }) => {
    const body = await readFile(resolve('public', ...entry.file.split('/').filter(Boolean)), 'utf8')
    let release!: () => void
    let finish!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const finished = new Promise<void>((resolve) => { finish = resolve })
    let cancelled = false
    await page.route(`**${entry.file}`, async (route) => {
      await held
      try { await route.fulfill({ contentType: 'application/json', body }) }
      catch (error) { if (!cancelled) throw error }
      finally { finish() }
    })
    await page.goto(`/?mode=${entry.mode}`)
    await expect(page.getByTestId(entry.mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
    const opener = page.getByRole('button', { name: 'Sample topologies', exact: true })
    const gallery = page.getByTestId(`${entry.prefix}-sample-gallery-modal`)
    await openWorkspaceMenu(page, 'Learn')
    await opener.click()
    if (entry.mode !== 'vwan') await gallery.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('validation')
    const started = page.waitForRequest((request) => new URL(request.url()).pathname === entry.file)
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.sample}`).click()
    await started
    await expect(gallery.getByRole('status')).toContainText('Loading sample…')
    const aborted = page.waitForEvent('requestfailed', (request) => new URL(request.url()).pathname === entry.file)
    await page.keyboard.press('Escape')
    await aborted
    cancelled = true
    await expect(gallery).toHaveCount(0)
    await openWorkspaceMenu(page, 'Learn')
    await opener.click()
    await gallery.getByTestId(`${entry.prefix}-gallery-load-${entry.other}`).click()
    await expect(gallery).toHaveCount(0)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), entry.key)).not.toBeNull()
    const saved = await page.evaluate((key) => localStorage.getItem(key), entry.key)
    release()
    await finished
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect(await page.evaluate((key) => localStorage.getItem(key), entry.key)).toBe(saved)
    await expect(page.getByText(/Sample rejected:|Sample load failed:/)).toHaveCount(0)
  })
}

for (const mode of ['full']) {
  test(`${mode}: curated collections, combined filters, study guide and unassessed curriculum navigation`, async ({ page }) => {
    const prefix = mode === 'vwan' ? 'vwan' : 'aznet'
    await page.goto(`/?mode=${mode}`)
    await openWorkspaceMenu(page, 'Learn')
    await page.getByRole('button', { name: 'Sample topologies', exact: true }).click()
    const gallery = page.getByTestId(`${prefix}-sample-gallery-modal`)
    const collection = gallery.getByRole('combobox', { name: 'Collection', exact: true })
    await expect(collection).toHaveValue('all')
    await expect(gallery.locator('article')).toHaveCount(mode === 'vwan' ? 5 : AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false).length)
    await collection.selectOption('flagship')
    await expect(gallery.locator('article')).toHaveCount(mode === 'vwan' ? 4
      : AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false && entry.category === 'flagship').length)
    if (mode !== 'vwan') await expect(gallery.getByRole('heading', { name: 'Virtual WAN indirect spoke through Azure Firewall', exact: true })).toBeVisible()
    await expect(gallery).toContainText('not assessed practice')
    await collection.selectOption('validation')
    await expect(gallery.locator('article')).toHaveCount(mode === 'vwan' ? 1
      : AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false && entry.category === 'validation').length)
    if (mode !== 'vwan') await expect(gallery.getByRole('heading', { name: 'Selected subnet peering', exact: true })).toBeVisible()
    if (mode === 'vwan') {
      await gallery.getByRole('combobox', { name: 'Concept track', exact: true }).selectOption('routing-traps-diagnostics')
      await gallery.getByRole('combobox', { name: 'Complexity', exact: true }).selectOption('advanced')
    } else {
      await gallery.getByRole('combobox', { name: 'Concept track', exact: true }).selectOption('foundations-selection')
      await gallery.getByRole('combobox', { name: 'Complexity', exact: true }).selectOption('foundational')
      await expect(gallery.locator('article')).toHaveCount(3)
    }
    const id = mode === 'vwan' ? 'three-hub-all-features-asymmetric' : 'uc7-bgp-lpm-bypasses-summary-udr'
    await gallery.getByRole('searchbox', { name: 'Search samples', exact: true }).fill(mode === 'vwan' ? 'three-hub-showcase' : 'uc7')
    await expect(gallery.locator('article')).toHaveCount(1)
    await gallery.getByTestId(`${prefix}-gallery-details-${id}`).click()
    await expect(gallery.getByTestId(`${prefix}-gallery-guide-${id}`)).toContainText('Scope & limitations:')
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    const original = await page.evaluate((key) => localStorage.getItem(key), key)
    await gallery.getByTestId(`${prefix}-gallery-curriculum-${id}`).click()
    await expect(gallery).toHaveCount(0)
    await expect(page.getByTestId('learning-sidebar')).toBeVisible()
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(original)
    await expect(page.getByTestId('practice-workspace-bar')).toHaveCount(0)
  })
}


test('Japanese gallery localizes filters, metadata and expanded limitations', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'Learn')
  await page.getByTestId('aznet-open-sample-gallery-btn').click()
  const gallery = page.getByTestId('aznet-sample-gallery-modal')
  await expect(gallery.getByRole('combobox', { name: '学習テーマ', exact: true })).toBeVisible()
  await gallery.getByRole('combobox', { name: 'コレクション', exact: true }).selectOption('validation')
  await gallery.getByRole('searchbox').fill('uc7')
  await expect(gallery.locator('article')).toHaveCount(1)
  await gallery.getByRole('button', { name: '学習ガイドと対象範囲', exact: true }).click()
  await expect(gallery).toContainText('プレフィックス長が異なる場合の例です。')
})

for (const language of ['en', 'ja']) {
  test(`${language}: AppGW collection exposes independent native designs and trust guidance`, async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    for (const id of ['appgw-only', 'appgw-firewall-parallel', 'appgw-behind-firewall', 'appgw-before-firewall']) {
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      await gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true })
        .selectOption('application-gateway')
      await expect(gallery.locator('article')).toHaveCount(4)
      await gallery.getByTestId(`aznet-gallery-details-${id}`).click()
      const guide = gallery.getByTestId(`aznet-gallery-guide-${id}`)
      await expect(guide).toContainText(language === 'en' ? 'requires no CA or trusted-root import' : 'インポートは不要')
      if (id === 'appgw-behind-firewall') {
        await expect(guide).toContainText(language === 'en' ? 'TLS is declared, not executed' : 'TLS は宣言のみで実行されず')
        await expect(guide).toContainText(language === 'en' ? 'not public DNAT' : '公開 DNAT ではなく')
      }
      await gallery.getByTestId(`aznet-gallery-load-${id}`).click()
      await expect(gallery).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.application.services
        .some((service: { id: string }) => service.id === 'appgw'))).toBe(true)
      if (id === 'appgw-behind-firewall') {
        const imported = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
        expect(imported.inventory.firewallPolicies[0]).toMatchObject({
          sku: 'Premium', tlsInspection: 'enabled',
          collections: [{ type: 'application', rules: [{ terminateTls: true }] }],
          dnsBindings: [{ backend: { kind: 'application-frontend', serviceId: 'appgw', frontendId: 'private' } }],
        })
      }
    }
    await expect(page.getByRole('tablist', { name: language === 'en' ? 'Designs' : 'デザイン', exact: true }).getByRole('tab')).toHaveCount(5)
  })
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: diagnostics are discoverable by default and concept tracks respect collection scope`, async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    const collection = gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true })
    const track = gallery.getByTestId('aznet-gallery-track-filter')
    const difficulty = gallery.getByTestId('aznet-gallery-difficulty-filter')
    const fault = gallery.getByTestId('aznet-gallery-card-uc6-ars-default-route-self-blackhole')
    const stress = gallery.getByTestId('aznet-gallery-card-enterprise-vnet-all-features-showcase')
    await expect(collection).toHaveValue('all')
    await expect(collection.locator('option:checked')).toHaveText(language === 'en' ? 'All collections' : 'すべてのコレクション')
    await track.selectOption('routing-traps-diagnostics')
    await expect(gallery.locator('article')).toHaveCount(8)
    await expect(fault).toBeVisible()
    await expect(stress).toBeVisible()
    await expect(fault).toContainText(language === 'en' ? 'Intentional fault lab' : '意図的な障害ラボ')
    await expect(stress).toContainText(language === 'en' ? 'Specialist fixture' : '専門検証用の構成')
    await difficulty.selectOption('intermediate')
    await expect(gallery.locator('article')).toHaveCount(4)
    await expect(fault).toBeVisible()
    await collection.selectOption('flagship')
    await expect(track).toHaveValue('all')
    await expect(difficulty).toHaveValue('all')
    await track.selectOption('routing-traps-diagnostics')
    await expect(gallery.locator('article')).toHaveCount(1)
    await expect(gallery.getByTestId('aznet-gallery-card-minimal-bgp-lpm')).toBeVisible()
    await expect(fault).toHaveCount(0)
    await collection.selectOption('validation')
    await track.selectOption('routing-traps-diagnostics')
    await expect(gallery.locator('article')).toHaveCount(7)
    await collection.selectOption('all')
    await gallery.getByRole('searchbox').fill('uc6')
    await expect(gallery.locator('article')).toHaveCount(1)
    await expect(fault).toBeVisible()
  })

  test(`${language}: four cross-listed diagnostics retain localized evidence, roles and native sample identities`, async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    for (const [id, witness] of [
      ['minimal-bgp-lpm', '10.50.1.5'],
      ['uc2-gateway-subnet-missing-udr-asymmetry', '10.102.1.4'],
      ['uc4-private-endpoint-udr-override', 'InterfaceEndpoint'],
      ['minimal-peering-route-override', '10.41.1.5'],
    ]) {
      const entry = AZURE_NET_SAMPLE_GALLERY.find((entry) => entry.id === id)!
      await loadLanguage(language)
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      const gallery = page.getByTestId('aznet-sample-gallery-modal')
      await expect(gallery.locator('article')).toHaveCount(AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false).length)
      await gallery.getByTestId('aznet-gallery-track-filter').selectOption('routing-traps-diagnostics')
      await gallery.getByRole('searchbox').fill(id)
      await expect(gallery.locator('article')).toHaveCount(1)
      const card = gallery.getByTestId(`aznet-gallery-card-${id}`)
      await expect(card.getByRole('heading', { level: 4 })).toHaveText(translate(language, entry.title))
      await card.getByTestId(`aznet-gallery-details-${id}`).click()
      const guide = card.getByTestId(`aznet-gallery-guide-${id}`)
      await expect(guide).toContainText(witness)
      await expect(guide.locator('time')).toHaveAttribute('datetime', '2026-12-02')
      await expect(guide).toContainText(language === 'en'
        ? 'not the whole architecture, firewall policy, NAT, sessions'
        : '構成全体')
      await expect(guide.getByRole('link').first()).toHaveAttribute('href', /^https:\/\/learn\.microsoft\.com\//)
      await card.getByTestId(`aznet-gallery-load-${id}`).click()
      await expect(gallery).toHaveCount(0)
      await expect(page.getByTestId('aznet-sample-select')).toHaveValue(id)
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).sampleId)).toBe(id)
    }
    await expect(page.getByRole('tablist', { name: language === 'en' ? 'Designs' : 'デザイン', exact: true }).getByRole('tab')).toHaveCount(5)
  })

  test(`${language}: per-item flags hide browsing choices independently without disabling saved or linked samples`, async ({ page }) => {
    test.setTimeout(90_000)
    let disabled: string[] = []
    await page.route(/\/src\/sample-catalog\.ts(?:\?.*)?$/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: `${await response.text()}
        for (const entry of AZURE_NET_SAMPLE_GALLERY) {
          if (${JSON.stringify(disabled)}.includes(entry.id)) entry.enabled = false;
        }` })
    })
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    const candidates = [
      'minimal-bgp-lpm', 'uc2-gateway-subnet-missing-udr-asymmetry',
      'uc4-private-endpoint-udr-override', 'minimal-peering-route-override',
    ]
    for (const id of candidates) {
      disabled = [id]
      const entry = AZURE_NET_SAMPLE_GALLERY.find((entry) => entry.id === id)!
      await page.goto(`/?mode=full&sample=${entry.aliases?.[0] ?? id}`)
      await expect(page.getByTestId('aznet-app')).toBeVisible()
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).sampleId)).toBe(id)
      const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
      await page.goto('/?mode=full')
      await expect(page.getByTestId('aznet-app')).toBeVisible()
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      const gallery = page.getByTestId('aznet-sample-gallery-modal')
      const visibleCount = AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false).length - 1
      await expect(gallery.locator('article')).toHaveCount(visibleCount)
      await expect(gallery.getByRole('status')).toHaveText(language === 'en'
        ? `Showing ${visibleCount} of ${visibleCount} samples` : `${visibleCount} 件中 ${visibleCount} 件のサンプルを表示`)
      await gallery.getByTestId('aznet-gallery-track-filter').selectOption('routing-traps-diagnostics')
      await expect(gallery.locator('article')).toHaveCount(7)
      for (const other of candidates.filter((candidate) => candidate !== id)) {
        await expect(gallery.getByTestId(`aznet-gallery-card-${other}`)).toBeVisible()
      }
      await gallery.getByRole('searchbox').fill(id)
      await expect(gallery.locator('article')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('aznet-sample-select')).toHaveValue(id)
      await expect(page.getByTestId('aznet-sample-select').locator(`option[value="${id}"]:not([hidden])`)).toHaveCount(0)
      expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
    }
    disabled = AZURE_NET_SAMPLE_GALLERY.filter(({ id }) => id !== 'minimal-peering-route-override').map(({ id }) => id)
    await page.reload()
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    await expect(gallery.locator('article')).toHaveCount(1)
    const collection = gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true })
    await expect(collection.locator('option')).toHaveCount(2)
    await expect(collection.locator('option[value="flagship"], option[value="application-gateway"]')).toHaveCount(0)
    await expect(gallery.getByTestId('aznet-gallery-track-filter').locator('option')).toHaveCount(3)
    await expect(gallery.getByTestId('aznet-gallery-track-filter').locator('option[value="security-inspection"]')).toHaveCount(0)
    await gallery.getByTestId('aznet-gallery-track-filter').selectOption('routing-traps-diagnostics')
    await expect(gallery.locator('article')).toHaveCount(1)
    disabled = []
    await page.reload()
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    await expect(gallery.locator('article')).toHaveCount(AZURE_NET_SAMPLE_GALLERY.filter(entry => entry.enabled !== false).length)
  })

  for (const sample of [
    { id: 'firewall-return-asymmetry-risk', table: 'risk-app-routes', category: 'firewall-return-asymmetry-risk', repair: '10.90.2.0/24', witness: '10.90.2.4' },
    { id: 'gateway-subnet-hub-udr-risk', table: 'coexist-gateway-routes', category: 'gateway-coexistence', repair: '10.92.2.0/24', witness: '172.20.1.4' },
  ]) {
    test(`${language}: ${sample.id} loads its risk guide and repairs the original UDR without a fictitious outage`, async ({ page }) => {
      await loadLanguage(language)
      await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
      await page.goto('/?mode=full')
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      const gallery = page.getByTestId('aznet-sample-gallery-modal')
      await gallery.getByTestId('aznet-gallery-track-filter').selectOption('routing-traps-diagnostics')
      const card = gallery.getByTestId(`aznet-gallery-card-${sample.id}`)
      await card.getByTestId(`aznet-gallery-details-${sample.id}`).click()
      const guide = card.getByTestId(`aznet-gallery-guide-${sample.id}`)
      await expect(guide).toContainText(sample.witness)
      await expect(guide).toContainText(language === 'en' ? 'not' : 'ません')
      await expect(guide.getByRole('link').first()).toHaveAttribute('href', 'https://blog.cloudtrooper.net/2020/11/28/dont-let-your-azure-routes-bite-you/')
      await card.getByTestId(`aznet-gallery-load-${sample.id}`).click()
      await expect(gallery).toHaveCount(0)
      await openWorkspaceMenu(page, 'Checks')
      await page.getByTestId('aznet-run-diagnostics-btn').click()
      const risk = page.getByTestId(`aznet-finding-${sample.category}`).filter({ hasText: sample.id.startsWith('firewall') ? 'Possible asymmetric' : 'Inspect hub services' })
      await expect(risk).toHaveCount(1)
      if (sample.id.startsWith('firewall')) await expect(risk.getByRole('button', { name: /Auto.Fix/ })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await openWorkspaceTools(page, translate(language, 'Route-table library'))
      await page.getByTestId('aznet-route-table-library-btn').click()
      const manager = page.getByTestId('udr-table-manager')
      await manager.getByTestId(`aznet-rt-card-${sample.table}`).locator('tbody tr').first().getByRole('textbox').nth(1).fill(sample.repair)
      await manager.getByRole('button', { name: language === 'en' ? 'Close' : '閉じる', exact: true }).click()
      await openWorkspaceMenu(page, 'Checks')
      await page.getByTestId('aznet-run-diagnostics-btn').click()
      await expect(risk).toHaveCount(0)
      await page.keyboard.press('Escape')
      await runWorkspaceHistory(page, 'Undo')
      await openWorkspaceMenu(page, 'Checks')
      await page.getByTestId('aznet-run-diagnostics-btn').click()
      await expect(risk).toHaveCount(1)
    })
  }

  test(`${language}: all four minimal references expose source evidence and load as independent native designs`, async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    for (const [id, title, vnets] of [
      ['minimal-vnet-peering', language === 'en' ? 'Can two peered VNets communicate directly?' : 'ピアリングした 2 つの VNet は直接通信できるか？', 2],
      ['minimal-peering-route-override', language === 'en' ? 'Why does one address fail across healthy peering?' : '正常なピアリングで 1 つのアドレスだけ失敗する理由は？', 2],
      ['minimal-bgp-lpm', language === 'en' ? 'Why does BGP bypass a broader inspection route?' : 'BGP が広い検査ルートを迂回する理由は？', 1],
      ['minimal-udr-next-hops', language === 'en' ? 'What does each configured UDR next hop do?' : '設定された各 UDR ネクストホップの動作は？', 1],
    ] as const) {
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      const gallery = page.getByTestId('aznet-sample-gallery-modal')
      if (id === 'minimal-peering-route-override') {
        await gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true })
          .selectOption('validation')
      }
      await gallery.getByRole('searchbox').fill(id)
      const card = gallery.getByTestId(`aznet-gallery-card-${id}`)
      await expect(card.getByRole('heading', { level: 4 })).toHaveText(title)
      await expect(card.getByTestId(`aznet-gallery-qualification-${id}`))
        .toHaveText(language === 'en' ? 'Model-qualified experiment' : 'モデル上で適格性を確認した実験')
      await card.getByTestId(`aznet-gallery-details-${id}`).click()
      const guide = card.getByTestId(`aznet-gallery-guide-${id}`)
      await expect(guide.getByRole('link').first()).toHaveAttribute('href', /^https:\/\/learn\.microsoft\.com\//)
      await card.getByTestId(`aznet-gallery-load-${id}`).click()
      await expect(gallery).toHaveCount(0)
      await expect(page.getByTestId('aznet-sample-select')).toHaveValue(id)
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets.length))
        .toBe(vnets)
    }
    await expect(page.getByRole('tablist', { name: language === 'en' ? 'Designs' : 'デザイン', exact: true }).getByRole('tab')).toHaveCount(5)
  })

  test(`${language}: gallery distinguishes qualification from collection and exposes bounded UC1/UC2 source evidence`, async ({ page }) => {
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    const candidate = gallery.getByTestId('aznet-gallery-card-minimal-vnet-peering')
    await expect(candidate).toContainText(language === 'en' ? 'Reference candidate' : 'リファレンス候補')
    await expect(candidate.getByTestId('aznet-gallery-qualification-minimal-vnet-peering'))
      .toHaveText(language === 'en' ? 'Model-qualified experiment' : 'モデル上で適格性を確認した実験')
    const specialist = gallery.getByTestId('aznet-gallery-card-hybrid-vwan-and-hub-spoke')
    await expect(specialist).toContainText(language === 'en' ? 'Specialist fixture' : '専門検証用の構成')
    await expect(specialist.getByTestId('aznet-gallery-qualification-hybrid-vwan-and-hub-spoke'))
      .toHaveText(language === 'en' ? 'Not yet qualified' : '適格性は未確認')
    await specialist.getByTestId('aznet-gallery-details-hybrid-vwan-and-hub-spoke').click()
    await expect(specialist).toContainText(language === 'en' ? 'Qualification gap:' : '適格性の未確認事項:')
    await expect(specialist.getByRole('link')).toHaveCount(0)
    await gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true })
      .selectOption('validation')
    for (const [id, role] of [
      ['uc1-hub-spoke-nva-ars-baseline', language === 'en' ? 'Healthy control' : '正常な対照例'],
      ['uc2-gateway-subnet-missing-udr-asymmetry', language === 'en' ? 'Intentional fault lab' : '意図的な障害ラボ'],
    ]) {
      const card = gallery.getByTestId(`aznet-gallery-card-${id}`)
      await expect(card).toContainText(role)
      await expect(card.getByTestId(`aznet-gallery-qualification-${id}`))
        .toHaveText(language === 'en' ? 'Model-qualified experiment' : 'モデル上で適格性を確認した実験')
      await expect(card.getByRole('link')).toHaveCount(0)
      await card.getByTestId(`aznet-gallery-details-${id}`).click()
      const guide = card.getByTestId(`aznet-gallery-guide-${id}`)
      await expect(guide.locator('time')).toHaveAttribute('datetime', '2026-12-02')
      await expect(guide).toContainText('10.250.0.100')
      await expect(guide).toContainText('System / VNetPeering')
      await expect(guide).toContainText(language === 'en' ? 'No live Azure or book-figure validation.' : '実際の Azure や書籍の図との照合は行っていません。')
      const sources = guide.getByRole('list', { name: language === 'en' ? 'Public sources' : '公開されている出典' })
      await expect(sources.getByRole('link')).toHaveCount(2)
      await expect(sources.getByRole('link').first()).toHaveAttribute('href',
        'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes')
      await expect(sources.getByRole('link').first()).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(sources.getByRole('link').first()).toHaveText(language === 'en'
        ? 'Azure traffic routing: User-defined routes' : 'Azure のトラフィック ルーティング: ユーザー定義ルート')
    }
  })
}

for (const profile of [{ mode: 'full', language: 'en', preview: true }, { mode: 'full', language: 'ja', preview: true }]) {
  test(`${profile.language}: connected VNet groups gallery localizes its non-transitive study guide and loads the native example`, async ({ page }) => {
    await page.addInitScript(({ language, preview }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', String(preview))
    }, profile)
    await page.goto(`/?mode=${profile.mode}`)
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    await gallery.getByRole('searchbox').fill('connected-vnet-groups')
    const card = gallery.getByTestId('aznet-gallery-card-connected-vnet-groups')
    await expect(card.getByRole('heading', { level: 4 })).toHaveText(profile.language === 'en'
      ? 'Regional and global connected VNet groups' : 'リージョン内とグローバルの VNet 接続グループ')
    await card.getByTestId('aznet-gallery-details-connected-vnet-groups').click()
    const guide = card.getByTestId('aznet-gallery-guide-connected-vnet-groups')
    await expect(guide).toContainText(profile.language === 'en'
      ? 'Applications ↔ Analytics stays blocked.' : 'Applications ↔ Analytics は遮断されたままです。')
    await expect(guide).toContainText(profile.language === 'en'
      ? 'AVNM deployment and live Azure behavior are not qualified.' : 'AVNM のデプロイと実際の Azure の動作は検証していません。')
    await card.getByTestId('aznet-gallery-load-connected-vnet-groups').click()
    await expect(gallery).toHaveCount(0)
    await expect(page.getByTestId('aznet-connected-group-regional-mesh')).toBeVisible()
    await expect(page.getByTestId('aznet-connected-group-global-mesh')).toBeVisible()
    await expect(page.getByTestId('aznet-connected-group-membership')).toHaveCount(4)
    await expect.poll(() => page.evaluate(() => {
      const { topology } = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!)
      return { vnets: topology.vnets.map((vnet: { id: string }) => vnet.id), groups: topology.connectedGroups }
    })).toEqual({
      vnets: ['apps', 'services', 'analytics'],
      groups: [
        { id: 'regional-mesh', name: 'Regional application mesh', scope: 'regional', memberVnetIds: ['apps', 'services'] },
        { id: 'global-mesh', name: 'Global services mesh', scope: 'global', memberVnetIds: ['services', 'analytics'] },
      ],
    })
  })
}

for (const theme of ['light', 'dark']) {
  for (const language of ['en', 'ja']) {
    test(`${theme}, ${language}: narrow validation study guide has no axe violations`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 800 })
      await page.addInitScript(({ language, theme }) => {
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-theme', theme)
      }, { language, theme })
      await page.goto('/?mode=full')
      await openWorkspaceMenu(page, 'Learn')
      await page.getByTestId('aznet-open-sample-gallery-btn').click()
      const gallery = page.getByTestId('aznet-sample-gallery-modal')
      await gallery.getByRole('combobox', { name: language === 'en' ? 'Collection' : 'コレクション', exact: true }).selectOption('validation')
      for (const id of ['uc7-bgp-lpm-bypasses-summary-udr', 'uc2-gateway-subnet-missing-udr-asymmetry']) {
        await gallery.getByRole('searchbox').fill(id)
        await gallery.getByTestId(`aznet-gallery-details-${id}`).click()
        expect(await gallery.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
        const audit = await new AxeBuilder({ page }).analyze()
        expect(audit.violations).toEqual([])
      }
    })
  }
}
