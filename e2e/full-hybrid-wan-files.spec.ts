import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { contextObservationFixture, azureBase } from '../tests/azure-observation-fixture'
import { createEmptyAzNetTopology } from '../src/azure-net/model'

for (const language of ['en', 'ja']) test(`Full Hybrid ${language} imports WAN captures in a native document and retains original evidence through reload`, async ({ page }) => {
  await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
  if (language === 'ja') await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!).activeId)
  const capture = contextObservationFixture()
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'wan-capture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(capture)),
  })
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await expect(page.getByTestId('aznet-wan-capture-report')).toContainText('10.250.0.0/23')
  await expect(page.getByTestId('aznet-comparison-report')).toContainText(language === 'en' ? '2 matched' : '2 件一致')
  const state = await page.evaluate(() => ({
    tabs: JSON.parse(localStorage.getItem('network-simulator:workspace-tabs:v1')!),
    topology: JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology,
  }))
  expect(state.tabs.activeId).not.toBe(original)
  expect(state.tabs.tabs.find((tab: { id: string }) => tab.id === state.tabs.activeId).provider).toBe('azure-net')
  expect(state.topology.version).toBe(2)
  expect(state.topology.vnets.every((vnet: { subnets: unknown[] }) => !vnet.subnets.length)).toBe(true)
  expect(state.topology.azureImport.tables).toBeUndefined()
  if (language === 'ja') expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('dialog').press('Escape')
  await page.reload()
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  await expect(page.getByTestId('aznet-wan-capture-report')).toContainText('10.250.0.0/23')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(state.topology)
})

test('Full Hybrid rejects unread WAN VNet inventory without changing the active design', async ({ page }) => {
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const capture = contextObservationFixture()
  capture.hubs[0].connections[0].addressPrefixes = null
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'incomplete-wan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(capture)),
  })
  await expect(page.getByRole('alert')).toContainText('missing IPv4 inventory')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
})

test('Full Hybrid reviews secured WAN Bicep with explicit target IDs and blocks download until acknowledged', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.wans = [{ id: 'wan', name: 'WAN' }]
  topology.vwanHubs = [{ id: 'hub', name: 'West hub', wanId: 'wan', prefix: '10.250.0.0/23', region: 'westeurope',
    preference: 'VPN', routingIntent: { private: true, internet: false } }]
  topology.vnets = [{ id: 'app', name: 'Application VNet', region: 'westeurope', prefixes: ['10.20.0.0/16'],
    role: 'spoke', subnets: [], appliances: [], gateways: [], vwanHubAttachment: { hubId: 'hub', enabled: true } }]
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'native.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
  })
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  await page.getByLabel('Bicep export scope').selectOption('wan')
  const exportPanel = page.getByTestId('aznet-wan-bicep-export')
  await exportPanel.getByRole('button', { name: 'Review Bicep export', exact: true }).click()
  await expect(exportPanel.getByRole('alert')).toContainText('existing Firewall Policy')
  await exportPanel.getByLabel('Firewall Policy ID for West hub').fill(`${azureBase}/firewallPolicies/reviewed`)
  await exportPanel.getByLabel('Export spoke Application VNet', { exact: true }).check()
  await exportPanel.getByLabel('Target VNet ID for Application VNet').fill(`${azureBase}/virtualNetworks/reviewed`)
  await exportPanel.getByRole('button', { name: 'Review Bicep export', exact: true }).click()
  const download = exportPanel.getByRole('button', { name: 'Download main.bicep', exact: true })
  await expect(download).toBeDisabled()
  await exportPanel.getByLabel('I reviewed the resources, exclusions and deployment costs.').check()
  const pending = page.waitForEvent('download')
  await download.click()
  const file = await pending, chunks: Buffer[] = []
  for await (const chunk of (await file.createReadStream())!) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString()
  expect(text).toContain('Microsoft.Network/virtualWans@')
  expect(text).toContain('Microsoft.Network/virtualHubs/routingIntent@')
  expect(text).toContain(`${azureBase}/virtualNetworks/reviewed`)
  await exportPanel.getByLabel('Infrastructure CIDR for West hub').fill('10.20.0.0/23')
  await expect(download).toHaveCount(0)
  await exportPanel.getByRole('button', { name: 'Review Bicep export', exact: true }).click()
  await expect(exportPanel.getByRole('alert')).toContainText('overlap')
})
