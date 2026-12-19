import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { applicationFixture } from '../tests/fixtures/application'
import { blobPrivateZone, emptyPrivateDnsWorkspace } from '../src/private-dns-workspace'

async function seed(page: Page, zone = true, existing = false, addressing?: { prefix: string; usedIp: string }) {
  const topology = applicationFixture('full')
  if (addressing && topology.version === 2) {
    topology.vnets[0].subnets[0].prefix = addressing.prefix
    topology.inventory!.nics[0].ipConfigurations[0].privateIp = addressing.usedIp
  }
  const workspace = emptyPrivateDnsWorkspace()
  if (zone) {
    workspace.configuration.zones.push({ id: 'blob-zone', name: blobPrivateZone, recordSetCoverage: 'complete', recordSets: [] })
    workspace.configuration.links.push({ id: 'blob-link', zoneId: 'blob-zone', owner: { kind: 'vnet', id: 'original-network' },
      state: 'completed', resolutionPolicy: 'Default' })
  }
  workspace.clients.push({ owner: { kind: 'vnet', id: 'original-network' }, dnsServers: 'azure-provided' })
  if (existing && topology.version === 2) {
    topology.vnets[0].subnets[0].privateEndpoints = [{ id: 'original-pe', name: 'Existing endpoint', ipAddress: '10.1.1.8', serviceName: 'Legacy service label' }]
    workspace.resources.push({ id: 'original-blob-dns', kind: 'blob', privateEndpointId: 'original-pe',
      accountName: 'existingstorage', state: 'unknown', zoneId: 'blob-zone' })
    workspace.configuration.links[0].state = 'unknown'
    workspace.configuration.links[0].resolutionPolicy = 'NxDomainRedirect'
  }
  topology.application!.privateDns = workspace
  await page.addInitScript((topology) => {
    const key = 'aznet-visual-topology:v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
}

async function openCreate(page: Page) {
  const tools = page.getByRole('button', { name: 'Tools', exact: true })
  if (await tools.getAttribute('aria-expanded') === 'false') await tools.click()
  await page.getByRole('searchbox', { name: 'Search workspace controls', exact: true }).fill('Private endpoint')
  await page.getByTestId('aznet-add-private-endpoint-btn').click()
  const dialog = page.getByTestId('private-endpoint-dialog')
  await dialog.getByLabel('VNet', { exact: true }).selectOption('original-network')
  await dialog.getByLabel('Subnet', { exact: true }).selectOption('original-subnet')
  return dialog
}

async function saved(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
}

test('IP defaults start at the actual subnet offset, skip used IPs and allow overrides', async ({ page }) => {
  await seed(page, true, false, { prefix: '10.1.1.64/26', usedIp: '10.1.1.68' })
  const before = await saved(page)
  let dialog = await openCreate(page)
  await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue('10.1.1.69')
  expect(await saved(page)).toEqual(before)
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Suggested endpoint')
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect((await saved(page)).vnets[0].subnets[0].privateEndpoints[0].ipAddress).toBe('10.1.1.69')
  dialog = await openCreate(page)
  await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue('10.1.1.70')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.80')
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Manual override')
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect((await saved(page)).vnets[0].subnets[0].privateEndpoints[1].ipAddress).toBe('10.1.1.80')
})

test('opening creation from a subnet prefills its IP without changing the saved topology or requiring discard', async ({ page }) => {
  await seed(page)
  const before = await saved(page), subnet = page.getByTestId('aznet-subnet-original-subnet')
  await subnet.focus()
  await subnet.press('Shift+F10')
  await page.getByRole('menuitem', { name: '+ Private Endpoint', exact: true }).click()
  const dialog = page.getByTestId('private-endpoint-dialog')
  await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue('10.1.1.5')
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(await saved(page)).toEqual(before)
})

test('changing subnet or VNet refreshes the default while other form edits preserve an override', async ({ page }) => {
  await seed(page)
  await page.evaluate(() => {
    const key = 'aznet-visual-topology:v1', document = JSON.parse(localStorage.getItem(key)!)
    const vnet = document.topology.vnets[0]
    vnet.subnets.push({ id: 'alternate-subnet', name: 'Alternate subnet', prefix: '10.1.2.0/24' })
    document.topology.vnets.push({ ...vnet, id: 'alternate-network', name: 'Alternate network',
      prefixes: ['10.2.0.0/16'], subnets: [{ id: 'other-subnet', name: 'Other subnet', prefix: '10.2.1.0/24' }] })
    localStorage.setItem(key, JSON.stringify(document))
  })
  await page.reload()
  const before = await saved(page), dialog = await openCreate(page)
  const address = dialog.getByLabel('Private IPv4 address', { exact: true })
  await address.fill('10.1.1.80')
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Endpoint with default')
  await expect(address).toHaveValue('10.1.1.80')
  await dialog.getByLabel('Subnet', { exact: true }).selectOption('alternate-subnet')
  await expect(address).toHaveValue('10.1.2.4')
  await address.fill('10.1.2.80')
  await dialog.getByLabel('VNet', { exact: true }).selectOption('alternate-network')
  await expect(address).toHaveValue('')
  await dialog.getByLabel('Subnet', { exact: true }).selectOption('other-subnet')
  await expect(address).toHaveValue('10.2.1.4')
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect((await saved(page)).vnets[1].subnets[0].privateEndpoints[0].ipAddress).toBe('10.2.1.4')
})

test('exhausted subnet defaults report the error without selecting Azure-reserved addresses or saving', async ({ page }) => {
  await seed(page, true, false, { prefix: '10.1.1.0/29', usedIp: '10.1.1.6' })
  for (const address of ['10.1.1.4', '10.1.1.5']) {
    const dialog = await openCreate(page)
    await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue(address)
    await dialog.getByLabel('Private endpoint name', { exact: true }).fill(`Endpoint ${address}`)
    await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
    await expect(dialog).not.toBeVisible()
  }
  const before = await saved(page), dialog = await openCreate(page)
  await expect(dialog.getByRole('alert')).toContainText('no available usable IPv4 addresses')
  await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue('')
  expect(await saved(page)).toEqual(before)
})

for (const language of ['en', 'ja']) {
  test(`${language}: review and save actions remain in the viewport while PE configuration scrolls`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 })
    await page.addInitScript((language) => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await seed(page)
    await page.getByRole('button', { name: language === 'ja' ? 'ワークスペースの操作' : 'Workspace controls', exact: true }).click()
    await page.getByRole('searchbox').fill(language === 'ja' ? 'エンドポイント' : 'Private endpoint')
    await page.getByTestId('aznet-add-private-endpoint-btn').click()
    const dialog = page.getByTestId('private-endpoint-dialog')
    const action = dialog.locator('.pe-form-actions button')
    await expect(action).toHaveText(language === 'ja' ? '保存して閉じる' : 'Save and close')
    await expect(action).toBeInViewport({ ratio: 1 })
    await dialog.getByLabel('VNet', { exact: true }).selectOption('original-network')
    await dialog.getByLabel(language === 'ja' ? 'サブネット' : 'Subnet', { exact: true }).selectOption('original-subnet')
    await dialog.getByLabel(language === 'ja' ? 'プライベート エンドポイント名' : 'Private endpoint name', { exact: true }).fill('Visible save')
    await expect(dialog.getByLabel(language === 'ja' ? 'プライベート IPv4 アドレス' : 'Private IPv4 address', { exact: true })).toHaveValue('10.1.1.5')
    await dialog.getByLabel(language === 'ja' ? '対象サービス' : 'Target service', { exact: true }).selectOption('blob')
    await dialog.getByLabel(language === 'ja' ? 'ストレージ アカウント名' : 'Storage account name', { exact: true }).fill('visiblesavestorage')
    const before = await saved(page)
    await dialog.locator('.pe-form-content').evaluate((element) => { element.scrollTop = 0 })
    await expect(action).toHaveText(language === 'ja' ? '次へ: 確認して保存' : 'Next: Review and save')
    await expect(action).toBeInViewport({ ratio: 1 })
    await action.click()
    await expect(dialog.getByRole('heading', { name: language === 'ja' ? '変更内容を確認' : 'Review changes', exact: true })).toBeFocused()
    await expect(action).toHaveText(language === 'ja' ? '保存して閉じる' : 'Save and close')
    await expect(action).toBeInViewport({ ratio: 1 })
    expect(await saved(page)).toEqual(before)
    await action.click()
    await expect(dialog).not.toBeVisible()
    expect((await saved(page)).vnets[0].subnets[0].privateEndpoints).toHaveLength(1)
  })
}

test('Blob creation stores one linked identity and endpoint atomically, resolves through existing DNS, and undoes both', async ({ page }) => {
  await seed(page)
  const dialog = await openCreate(page)
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Blob endpoint')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.8')
  await dialog.getByLabel('Target service', { exact: true }).selectOption('blob')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('integratedstorage')
  await dialog.getByLabel('Private DNS zone group', { exact: true }).selectOption('blob-zone')
  await dialog.getByRole('button', { name: 'Next: Review and save', exact: true }).click()
  await expect(dialog.getByTestId('private-endpoint-review')).toContainText('integratedstorage.blob.core.windows.net')
  expect((await saved(page)).vnets[0].subnets[0].privateEndpoints ?? []).toHaveLength(0)
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const topology = await saved(page), endpoint = topology.vnets[0].subnets[0].privateEndpoints[0]
  expect(topology.application.privateDns.resources).toEqual([{ id: expect.any(String), kind: 'blob', privateEndpointId: endpoint.id,
    accountName: 'integratedstorage', state: 'completed', zoneId: 'blob-zone' }])
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect((await saved(page)).vnets[0].subnets[0].privateEndpoints ?? []).toHaveLength(0)
  expect((await saved(page)).application.privateDns.resources).toHaveLength(0)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await page.reload()
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('private-dns-assessment-open').click()
  const dns = page.getByTestId('private-dns-assessment-dialog')
  await dns.getByRole('combobox', { name: 'DNS target resource', exact: true }).selectOption({ label: 'integratedstorage (Blob) / integratedstorage.blob.core.windows.net' })
  await dns.getByRole('button', { name: 'Resolve selected resource', exact: true }).click()
  await expect(dns.getByTestId('dns-result')).toContainText('10.1.1.8')
})

test('invalid PE address cannot persist a partial Blob identity and Escape discards the complete draft', async ({ page }) => {
  await seed(page)
  const before = await saved(page), dialog = await openCreate(page)
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Invalid endpoint')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.2.1.8')
  await dialog.getByLabel('Target service', { exact: true }).selectOption('blob')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('draftstorage')
  await dialog.getByLabel('Private DNS zone group', { exact: true }).selectOption('blob-zone')
  await dialog.getByRole('button', { name: 'Next: Review and save', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  expect(await saved(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(dialog.getByLabel('Storage account name', { exact: true })).toHaveValue('draftstorage')
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(await saved(page)).toEqual(before)
})

test('assisted Blob setup reviews a new zone and selected VNet link without saving until confirmation', async ({ page }) => {
  await seed(page, false)
  const before = await saved(page), dialog = await openCreate(page)
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Assisted endpoint')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.8')
  await dialog.getByLabel('Target service', { exact: true }).selectOption('blob')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('assistedstorage')
  await dialog.getByLabel('Private DNS zone group', { exact: true }).selectOption('__create__')
  await dialog.getByRole('checkbox', { name: 'Link VNet Original network', exact: true }).check()
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Next: Review and save', exact: true }).click()
  const review = dialog.getByTestId('private-endpoint-review')
  await expect(review).toContainText(blobPrivateZone)
  await expect(review).toContainText('Original network')
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Back to configuration', exact: true }).click()
  await expect(review).not.toBeVisible()
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Next: Review and save', exact: true }).click()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const after = await saved(page)
  expect(after.application.privateDns.configuration.zones).toHaveLength(1)
  expect(after.application.privateDns.configuration.links).toEqual([{ id: expect.any(String),
    zoneId: after.application.privateDns.configuration.zones[0].id, owner: { kind: 'vnet', id: 'original-network' },
    state: 'completed', resolutionPolicy: 'Default' }])
  expect(after.application.privateDns.clients).toEqual(before.application.privateDns.clients)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect(await saved(page)).toEqual(before)
})

test('editing an existing Blob endpoint reuses its DNS identity and preserves unknown completion and link policy', async ({ page }) => {
  await seed(page, true, true)
  const before = await saved(page), subnet = page.getByTestId('aznet-subnet-original-subnet')
  await subnet.focus()
  await subnet.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
  await page.getByRole('button', { name: 'Edit private endpoint Existing endpoint', exact: true }).click()
  const dialog = page.getByTestId('private-endpoint-dialog')
  await expect(dialog.getByRole('combobox', { name: 'VNet', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('combobox', { name: 'Private endpoint completion', exact: true })).toHaveValue('unknown')
  await expect(dialog.getByLabel('Private IPv4 address', { exact: true })).toHaveValue('10.1.1.8')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.9')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('editedstorage')
  await dialog.getByRole('button', { name: 'Next: Review and save', exact: true }).click()
  await expect(dialog.getByTestId('private-endpoint-review')).toContainText('Original network (unknown)')
  expect(await saved(page)).toEqual(before)
  await dialog.getByRole('button', { name: 'Save and close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const after = await saved(page)
  expect(after.vnets[0].subnets[0].privateEndpoints).toEqual([{ id: 'original-pe', name: 'Existing endpoint',
    ipAddress: '10.1.1.9', serviceName: 'editedstorage.blob.core.windows.net' }])
  expect(after.application.privateDns.resources).toEqual([{ id: 'original-blob-dns', kind: 'blob',
    privateEndpointId: 'original-pe', accountName: 'editedstorage', state: 'unknown', zoneId: 'blob-zone' }])
  expect(after.application.privateDns.configuration).toEqual(before.application.privateDns.configuration)
})

test('narrow Japanese assisted DNS review stays within the viewport and discards new zone and link choices', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await seed(page, false)
  const before = await saved(page)
  await page.getByRole('button', { name: 'ワークスペースの操作', exact: true }).click()
  await page.getByRole('searchbox', { name: 'ワークスペースの操作を検索', exact: true }).fill('エンドポイント')
  await page.getByTestId('aznet-add-private-endpoint-btn').click()
  const dialog = page.getByTestId('private-endpoint-dialog')
  await dialog.getByLabel('VNet', { exact: true }).selectOption('original-network')
  await dialog.getByLabel('サブネット', { exact: true }).selectOption('original-subnet')
  await dialog.getByLabel('プライベート エンドポイント名', { exact: true }).fill('Japanese Blob endpoint')
  await dialog.getByLabel('プライベート IPv4 アドレス', { exact: true }).fill('10.1.1.8')
  await dialog.getByLabel('対象サービス', { exact: true }).selectOption('blob')
  await dialog.getByLabel('ストレージ アカウント名', { exact: true }).fill('japanesestorage')
  await dialog.getByLabel('プライベート DNS ゾーン グループ', { exact: true }).selectOption('__create__')
  await dialog.getByRole('checkbox', { name: 'VNet Original network をリンク', exact: true }).check()
  await dialog.getByRole('button', { name: '次へ: 確認して保存', exact: true }).click()
  await expect(dialog.getByTestId('private-endpoint-review')).toContainText('変更内容を確認')
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: '変更を破棄', exact: true }).click()
  expect(await saved(page)).toEqual(before)
})
