import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { applicationFixture } from '../tests/fixtures/application'
import { blobPrivateZone, emptyPrivateDnsWorkspace } from '../src/private-dns-workspace'
import { openWorkspaceActions } from './document-action-helpers'

async function openDns(page: Page, preview = false) {
  const tools = page.getByRole('button', { name: preview ? 'Tools' : 'Workspace controls', exact: true })
  if (await tools.getAttribute('aria-expanded') === 'false') await tools.click()
  await page.getByRole('searchbox', { name: 'Search workspace controls', exact: true }).fill('DNS')
  await page.getByTestId('private-dns-open').click()
  return page.getByTestId('private-dns-dialog')
}
async function seed(page: Page, mode: 'vwan' | 'hub-spoke' | 'full', { preview = false, blob = false, site = false }:
  { preview?: boolean; blob?: boolean; site?: boolean } = {}) {
  const topology = applicationFixture(mode)
  delete topology.application
  if (blob && topology.version === 2) {
    topology.vnets[0].subnets[0].privateEndpoints = [{ id: 'blob-pe', name: 'Storage endpoint', ipAddress: '10.1.1.8', serviceName: 'An arbitrary display label' }]
  }
  if (site) topology.sites.push({ id: 'branch', name: 'Branch', asn: 65001, prefixes: ['192.168.0.0/24'] })
  await page.addInitScript(({ topology, mode, preview }) => {
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(mode === 'vwan' ? topology : { sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', String(preview))
  }, { topology, mode, preview })
  await page.goto(`/?mode=${mode}`)
}

for (const mode of ['hub-spoke', 'full'] as const) for (const preview of [false, true]) {
  test(`${mode} ${preview ? 'current' : 'legacy'}: subnet and tools actions share private endpoint creation with original ownership`, async ({ page }) => {
    await seed(page, mode, { preview })
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const before = await saved()
    const subnet = page.getByTestId('aznet-subnet-original-subnet')
    await subnet.focus()
    await subnet.press('Shift+F10')
    await page.getByRole('menuitem', { name: '+ Private Endpoint', exact: true }).click()
    const dialog = page.getByTestId('private-endpoint-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: 'VNet', exact: true })).toHaveValue('original-network')
    await expect(dialog.getByRole('combobox', { name: 'Subnet', exact: true })).toHaveValue('original-subnet')
    expect(await saved()).toEqual(before)
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(subnet).toBeFocused()
    expect(await saved()).toEqual(before)
    const tools = page.getByRole('button', { name: preview ? 'Tools' : 'Workspace controls', exact: true })
    if (await tools.getAttribute('aria-expanded') === 'false') await tools.click()
    await page.getByRole('searchbox', { name: 'Search workspace controls', exact: true }).fill('Private Endpoint')
    await page.getByTestId('aznet-add-private-endpoint-btn').click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: 'Subnet', exact: true })).toHaveValue('original-subnet')
    await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Created from tools')
    await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.9')
    await dialog.getByRole('button', { name: 'Create private endpoint', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect.poll(async () => (await saved()).vnets[0].subnets[0].privateEndpoints).toEqual([
      expect.objectContaining({ name: 'Created from tools', ipAddress: '10.1.1.9' }),
    ])
    expect((await saved()).application).toEqual(before.application)
    if (preview) {
      const edit = page.locator('.presentation-group').filter({ has: page.locator('summary', { hasText: /^Edit$/ }) })
      await edit.locator('summary').click()
      await edit.getByRole('button', { name: 'Undo', exact: true }).click()
    } else await page.getByRole('button', { name: '↶ Undo', exact: true }).click()
    await expect.poll(saved).toEqual(before)
  })
}

test('narrow Japanese tools entry requires explicit PE ownership without a canvas selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await seed(page, 'full', { preview: true })
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await openWorkspaceActions(page)
  const tools = page.getByRole('button', { name: 'ツール', exact: true })
  if (await tools.getAttribute('aria-expanded') === 'false') await tools.click()
  await page.getByRole('searchbox').fill('プライベート')
  await page.getByTestId('aznet-add-private-endpoint-btn').click()
  const dialog = page.getByTestId('private-endpoint-dialog')
  await expect(dialog.getByRole('combobox', { name: 'VNet', exact: true })).toHaveValue('')
  await expect(dialog.getByRole('combobox', { name: 'サブネット', exact: true })).toHaveValue('')
  await expect(dialog.getByRole('combobox', { name: '対象サービス', exact: true })).toHaveValue('generic')
  const bounds = await dialog.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
  await dialog.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(tools).toBeFocused()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
})

for (const mode of ['vwan', 'hub-spoke', 'full'] as const) {
  test(`${mode}: resource-only DNS lookup authors records, invalidates answers and persists through Undo, Redo and reload`, async ({ page }) => {
    await seed(page, mode)
    let dialog = await openDns(page)
    await expect(dialog.getByRole('region', { name: 'DNS lookup', exact: true }).getByRole('textbox')).toHaveCount(0)
    await dialog.getByLabel('New private zone name', { exact: true }).fill('example.internal')
    await dialog.getByRole('button', { name: 'Add zone', exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'Original network', exact: true }).check()
    await dialog.getByRole('combobox', { name: 'Original network', exact: true }).selectOption('azure-provided')
    await dialog.getByLabel('Record label (@ for apex)', { exact: true }).fill('app')
    await dialog.getByLabel('IPv4 addresses', { exact: true }).fill('10.1.1.9')
    await dialog.getByRole('button', { name: 'Add record', exact: true }).click()
    await dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'app.example.internal' })
    await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
    await expect(dialog.getByTestId('dns-result')).toContainText('10.1.1.9')
    await dialog.getByRole('button', { name: 'Edit record app', exact: true }).click()
    await dialog.getByLabel('IPv4 addresses', { exact: true }).fill('10.1.1.10')
    await dialog.getByRole('button', { name: 'Update record', exact: true }).click()
    await expect(dialog.getByTestId('dns-result')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
    await expect(dialog.getByTestId('dns-result')).toContainText('10.1.1.10')
    await dialog.getByRole('button', { name: 'Apply DNS changes', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Apply DNS changes', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: mode === 'vwan' ? 'Undo' : '↶ Undo', exact: true }).click()
    dialog = await openDns(page)
    await expect(dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).locator('option')).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: mode === 'vwan' ? 'Redo' : '↷ Redo', exact: true }).click()
    await page.reload()
    dialog = await openDns(page)
    await dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'app.example.internal' })
    await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
    await expect(dialog.getByTestId('dns-result')).toContainText('10.1.1.10')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  })
}

test('Blob target is derived from typed resource identity, never from a display label or a typed lookup FQDN', async ({ page }) => {
  await seed(page, 'full', { preview: true, blob: true })
  const dialog = await openDns(page, true)
  await dialog.getByLabel('New private zone name', { exact: true }).fill(blobPrivateZone)
  await dialog.getByRole('button', { name: 'Add zone', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'Original network', exact: true }).check()
  await dialog.getByRole('combobox', { name: 'Original network', exact: true }).selectOption('azure-provided')
  await dialog.getByRole('combobox', { name: 'Original modeled resource', exact: true }).selectOption('blob-pe')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('catalogstorage')
  await dialog.getByRole('combobox', { name: 'Private DNS zone group', exact: true }).selectOption({ index: 1 })
  await dialog.getByRole('button', { name: 'Add resource DNS identity', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'catalogstorage (Blob) / catalogstorage.blob.core.windows.net' })
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('10.1.1.8')
  await expect(dialog.getByTestId('dns-result')).toContainText('catalogstorage.privatelink.blob.core.windows.net')
  await dialog.getByRole('checkbox', { name: 'Original network', exact: true }).uncheck()
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('Resolution not assessed')
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('button', { name: 'Discard changes', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await dialog.getByRole('button', { name: 'Apply DNS changes', exact: true }).click()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  const reopened = await openDns(page, true)
  await expect(reopened.getByRole('combobox', { name: 'DNS target resource', exact: true }).locator('option')).toHaveCount(2)
})

test('VM autoregistration creates a selectable hostname and responds to modeled power-state changes', async ({ page }) => {
  await seed(page, 'full')
  const dialog = await openDns(page)
  await dialog.getByLabel('New private zone name', { exact: true }).fill('example.internal')
  await dialog.getByRole('button', { name: 'Add zone', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'Original network', exact: true }).check()
  await dialog.getByRole('checkbox', { name: 'VM autoregistration', exact: true }).check()
  await dialog.getByRole('combobox', { name: 'Original network', exact: true }).selectOption('azure-provided')
  await dialog.getByRole('combobox', { name: 'Resource kind', exact: true }).selectOption('vm')
  await dialog.getByRole('combobox', { name: 'Original modeled resource', exact: true }).selectOption('original-vm')
  await dialog.getByLabel('Host label', { exact: true }).fill('web')
  await dialog.getByRole('button', { name: 'Add resource DNS identity', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'Original workload (VM) / web.example.internal' })
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('10.1.1.4')
  await dialog.getByRole('combobox', { name: 'VM state', exact: true }).selectOption('stopped')
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('NXDOMAIN')
  await dialog.getByRole('combobox', { name: 'VM state', exact: true }).selectOption('unknown')
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('Resolution not assessed')
})

test('narrow Japanese DNS dialog protects an unfinished draft on Escape and remains inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seed(page, 'full')
  const dialog = await openDns(page)
  await dialog.getByLabel('New private zone name', { exact: true }).fill('draft.internal')
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('button', { name: 'Discard changes', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Workspace controls', exact: true })).toBeFocused()
  await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await page.reload()
  await page.getByRole('button', { name: 'ワークスペースの操作', exact: true }).click()
  await page.getByTestId('private-dns-open').click()
  const localized = page.getByRole('dialog', { name: 'DNS リソース', exact: true })
  await expect(localized.getByRole('button', { name: '選択したリソースを名前解決', exact: true })).toBeVisible()
  expect(await localized.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('on-prem DNS server identities produce selectable names without claiming forwarding support', async ({ page }) => {
  await seed(page, 'full', { site: true })
  const dialog = await openDns(page)
  await dialog.getByRole('combobox', { name: 'Resource kind', exact: true }).selectOption('onprem')
  await dialog.getByRole('combobox', { name: 'Original modeled resource', exact: true }).selectOption('branch')
  await dialog.getByLabel('Host label', { exact: true }).fill('app')
  await dialog.getByLabel('DNS server name', { exact: true }).fill('Branch DNS')
  await dialog.getByLabel('DNS server IPv4', { exact: true }).fill('192.168.0.4')
  await dialog.getByLabel('Hosted DNS zone', { exact: true }).fill('corp.example')
  await dialog.getByRole('button', { name: 'Add resource DNS identity', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'app.corp.example (Branch DNS)' })
  await dialog.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dialog.getByTestId('dns-result')).toContainText('Resolution not assessed')
  await expect(dialog.getByTestId('dns-result')).toContainText('Forwarding and DNS-server transport are not assessed')
  await dialog.getByRole('button', { name: 'Apply DNS changes', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Apply DNS changes', exact: true })).toBeDisabled()
})

test('unrelated record authoring retains imported partial inventory, unknown link state and internet fallback', async ({ page }) => {
  const topology = applicationFixture(), workspace = emptyPrivateDnsWorkspace()
  workspace.configuration = { version: 1, coverage: 'partial',
    zones: [{ id: 'zone', name: 'example.internal', recordSetCoverage: 'partial', recordSets: [] }],
    links: [{ id: 'link', zoneId: 'zone', owner: { kind: 'vnet', id: 'original-network' }, state: 'unknown', resolutionPolicy: 'NxDomainRedirect' }] }
  topology.application!.privateDns = workspace
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  const dialog = await openDns(page)
  await dialog.getByText('DNS configuration', { exact: true }).click()
  await dialog.getByLabel('Record label (@ for apex)', { exact: true }).fill('app')
  await dialog.getByLabel('IPv4 addresses', { exact: true }).fill('10.1.1.9')
  await dialog.getByRole('button', { name: 'Add record', exact: true }).click()
  await dialog.getByRole('button', { name: 'Apply DNS changes', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.application.privateDns)
  expect(saved.configuration).toMatchObject({ coverage: 'partial',
    zones: [{ recordSetCoverage: 'partial', recordSets: [{ name: 'app' }] }],
    links: [{ state: 'unknown', resolutionPolicy: 'NxDomainRedirect' }] })
  expect(saved.clients).toEqual([])
})
