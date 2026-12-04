import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { applicationFixture } from '../tests/fixtures/application'
import { blobPrivateZone, emptyPrivateDnsWorkspace } from '../src/private-dns-workspace'

async function seed(page: Page) {
  const topology = applicationFixture('full')
  const workspace = emptyPrivateDnsWorkspace()
  workspace.configuration.zones.push({ id: 'blob-zone', name: blobPrivateZone, recordSetCoverage: 'complete', recordSets: [] })
  workspace.configuration.links.push({ id: 'blob-link', zoneId: 'blob-zone', owner: { kind: 'vnet', id: 'original-network' },
    state: 'completed', resolutionPolicy: 'Default' })
  workspace.clients.push({ owner: { kind: 'vnet', id: 'original-network' }, dnsServers: 'azure-provided' })
  topology.application!.privateDns = workspace
  await page.addInitScript((topology) => {
    const key = 'aznet-visual-topology:v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
}

async function openCreate(page: Page) {
  const tools = page.getByRole('button', { name: 'Workspace controls', exact: true })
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

test('Blob creation stores one linked identity and endpoint atomically, resolves through existing DNS, and undoes both', async ({ page }) => {
  await seed(page)
  const dialog = await openCreate(page)
  await dialog.getByLabel('Private endpoint name', { exact: true }).fill('Blob endpoint')
  await dialog.getByLabel('Private IPv4 address', { exact: true }).fill('10.1.1.8')
  await dialog.getByLabel('Target service', { exact: true }).selectOption('blob')
  await dialog.getByLabel('Storage account name', { exact: true }).fill('integratedstorage')
  await dialog.getByLabel('Private DNS zone group', { exact: true }).selectOption('blob-zone')
  await dialog.getByRole('button', { name: 'Create private endpoint', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const topology = await saved(page), endpoint = topology.vnets[0].subnets[0].privateEndpoints[0]
  expect(topology.application.privateDns.resources).toEqual([{ id: expect.any(String), kind: 'blob', privateEndpointId: endpoint.id,
    accountName: 'integratedstorage', state: 'completed', zoneId: 'blob-zone' }])
  await page.getByRole('button', { name: '↶ Undo', exact: true }).click()
  expect((await saved(page)).vnets[0].subnets[0].privateEndpoints ?? []).toHaveLength(0)
  expect((await saved(page)).application.privateDns.resources).toHaveLength(0)
  await page.getByRole('button', { name: '↷ Redo', exact: true }).click()
  await page.reload()
  const tools = page.getByRole('button', { name: 'Workspace controls', exact: true })
  if (await tools.getAttribute('aria-expanded') === 'false') await tools.click()
  await page.getByRole('searchbox', { name: 'Search workspace controls', exact: true }).fill('DNS')
  await page.getByTestId('private-dns-open').click()
  const dns = page.getByTestId('private-dns-dialog')
  await dns.getByLabel('DNS target resource', { exact: true }).selectOption({ label: 'integratedstorage (Blob) / integratedstorage.blob.core.windows.net' })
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
  await dialog.getByRole('button', { name: 'Create private endpoint', exact: true }).click()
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
