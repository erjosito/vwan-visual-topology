import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createEmptyAzNetTopology, type AzNetTopology } from '../src/azure-net/model'

function topology() {
  const result = createEmptyAzNetTopology()
  result.vwanHubs = ['wan', 'remote'].map((id) => ({
    id, name: id, region: 'westeurope', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false },
  }))
  result.vnets = ['a', 'b', 'attached'].map((id, index) => ({
    id, name: id, role: 'spoke', region: 'westeurope', prefixes: [`10.${index}.0.0/16`],
    subnets: [{ id: `${id}-work`, name: 'Work', prefix: `10.${index}.1.0/24` }],
    gateways: id === 'a' ? [{ id: 'er-gw', name: 'ER gateway', kind: 'ExpressRoute', enabled: true, bgpEnabled: true, asn: 65515 }] : [],
    appliances: [],
    ...(id === 'attached' ? { vwanHubAttachment: { hubId: 'wan', enabled: true } } : {}),
  }))
  const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
  result.vnetPeerings = [{ id: 'peer', name: 'Peering', vnetAId: 'a', vnetBId: 'b', enabled: true,
    aToB: { ...flags }, bToA: { ...flags } }]
  result.sites = ['site', 'other'].map((id, index) => ({
    id, name: id, asn: 65001 + index, prefixes: [`172.16.${index}.0/24`],
  }))
  result.erLocations = ['er', 'other-er'].map((id) => ({ id, name: id, sku: 'Premium' }))
  result.erLinks = [
    { id: 'er-gateway', name: 'ER gateway', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'er-gw', enabled: true },
    { id: 'er-hub', name: 'ER hub', locationId: 'er', targetKind: 'vwan-hub', targetId: 'wan', enabled: true },
    { id: 'er-site', name: 'ER site', locationId: 'er', targetKind: 'site', targetId: 'site', enabled: true },
  ]
  result.vpnConnections = [
    { id: 'vpn', name: 'VPN', siteId: 'site', targetKind: 'vwan-hub', targetId: 'wan', enabled: true, bgpEnabled: true },
    { id: 'sdwan', name: 'SD-WAN', siteId: 'other', targetKind: 'vwan-hub', targetId: 'wan', transport: 'SDWAN', enabled: true, bgpEnabled: true },
  ]
  result.erGlobalReachLinks = [{ id: 'gr', name: 'Global Reach', locationAId: 'er', locationBId: 'other-er', enabled: true }]
  result.siteLinks = [{ id: 'site-link', name: 'Site link', siteAId: 'site', siteBId: 'other', enabled: true }]
  return result
}

async function load(page: Page, value: AzNetTopology, theme = 'light') {
  await page.addInitScript((value) => {
    // Seed once so reload exercises the persisted edits, not the initial fixture.
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
    }
  }, value)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await openWorkspaceMenu(page, 'View')
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption(theme)
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
}

async function menu(page: Page, edge: Locator) {
  await edge.focus()
  await page.keyboard.press('Shift+F10')
}

async function state(edge: Locator, enabled: boolean) {
  await expect(edge).toHaveAttribute('data-configured-enabled', String(enabled))
  await expect(edge).toHaveAccessibleDescription(enabled ? /Configured enabled \(solid\)/ : /Configured disabled \(dotted\)/)
  await expect(edge.locator('> .aznet-edge-path')).toHaveCSS('stroke-dasharray', enabled ? 'none' : '2px, 7px')
  if (!enabled) {
    await expect(edge).toContainText('OFF')
    if (await edge.getAttribute('aria-pressed') === 'true') {
      await expect(edge.locator('> .canvas-edge-selection')).toHaveCSS('stroke-dasharray', '0px, 9px')
    }
    await expect(edge.locator('> .aznet-edge-path')).toHaveCSS('stroke-linecap', 'round')
  }
}

const links = [
  ['aznet-vpnconn-vpn', 'VPN Connection'],
  ['aznet-vpnconn-sdwan', 'VPN Connection'],
  ['aznet-erlink-er-gateway', 'ER connection'],
  ['aznet-erlink-er-hub', 'ER connection'],
  ['aznet-erlink-er-site', 'ExpressRoute Link'],
  ['aznet-peering-peer', 'VNet Peering'],
  ['aznet-ergrlink-gr', 'Global Reach Link'],
  ['aznet-sitelink-site-link', 'Site-to-Site Link'],
] as const

for (const theme of ['light', 'dark']) {
  for (const [id, label] of links) {
    test(`Full Hybrid ${theme}: ${id} toggles configured state through history and reload`, async ({ page }) => {
      await load(page, topology(), theme)
      const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
      const initial = await saved()
      const edge = page.getByTestId(id)
      await state(edge, true)
      await edge.focus()
      await page.keyboard.press('Enter')
      await expect(edge).toHaveAttribute('aria-pressed', 'true')
      await state(edge, true)
      await menu(page, edge)
      await page.getByRole('menuitem', { name: `Disable ${label}`, exact: true }).click()
      await state(edge, false)
      await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
      await state(edge, true)
      await page.getByRole('button', { name: /^(↷ )?Redo$/ }).click()
      await state(edge, false)
      await page.reload()
      await state(edge, false)
      await menu(page, edge)
      await page.getByRole('menuitem', { name: `Enable ${label}`, exact: true }).click()
      await state(edge, true)
      await expect.poll(saved).toEqual(initial)
      await page.reload()
      await state(edge, true)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    })
  }

  test(`Full Hybrid ${theme}: VNet attachment uses the same convention without changing connection settings`, async ({ page }) => {
    await load(page, topology(), theme)
    const edge = page.getByTestId('aznet-vnet-connection-attached')
    await state(edge, true)
    await edge.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByTestId('vwan-vnet-connection-panel')
    await panel.getByRole('checkbox', { name: 'Enabled', exact: true }).uncheck()
    await state(edge, false)
    await page.getByRole('button', { name: /^(↶ )?Undo$/ }).click()
    await state(edge, true)
    await page.getByRole('button', { name: /^(↷ )?Redo$/ }).click()
    await state(edge, false)
    await page.reload()
    await state(edge, false)
    await page.getByTestId('aznet-select-vnet-b').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Focus selected connections', exact: true }).click()
    await expect(edge).not.toHaveAttribute('data-connection-dimmed', 'true')
    await expect(edge.locator('> .aznet-edge-path')).toHaveCSS('opacity', '1')
    await page.getByRole('button', { name: 'Restore all connections', exact: true }).click()
    await edge.focus()
    await page.keyboard.press('Enter')
    await panel.getByRole('checkbox', { name: 'Enabled', exact: true }).check()
    await state(edge, true)
    await page.reload()
    await state(edge, true)
  })
}

test('Full Hybrid keeps configuration distinct from restricted access, unknown underlay and simulated failure', async ({ page }) => {
  const value = topology()
  value.vnetPeerings[0].aToB.allowVirtualNetworkAccess = false
  value.vpnConnections[0].useLocalAzureIpAddress = true
  await load(page, value)
  const peer = page.getByTestId('aznet-peering-peer')
  const vpn = page.getByTestId('aznet-vpnconn-vpn')
  await state(peer, true)
  await expect(peer).toHaveAccessibleDescription(/VNet access is restricted/)
  await expect(peer).toContainText('VNetAccess:OFF')
  await state(vpn, true)
  await expect(vpn).toContainText('NOT ASSESSED')
  await expect(vpn).toHaveAccessibleDescription(/VPN underlay not-assessed/)
  await menu(page, page.getByTestId('aznet-site-site'))
  await page.getByRole('menuitem', { name: 'Simulate failure of on-premises site site', exact: true }).click()
  await state(vpn, true)
  await expect(vpn).toHaveAccessibleDescription(/Simulated failure:/)
  await expect(page.getByRole('img', { name: /Simulated failure:/ })).toBeVisible()
  await menu(page, page.getByTestId('aznet-site-site'))
  await page.getByRole('menuitem', { name: 'Restore on-premises site site', exact: true }).click()
  await menu(page, vpn)
  await page.getByRole('menuitem', { name: 'Disable VPN Connection', exact: true }).click()
  await vpn.focus()
  await page.keyboard.press('Enter')
  await state(vpn, false)
  await expect(vpn).toHaveAccessibleDescription(/VPN underlay/)
  const canvas = page.getByTestId('aznet-diagram-svg')
  const canvasBounds = await canvas.boundingBox()
  const legend = page.getByText('Link states', { exact: true })
  await legend.click()
  await expect(page.locator('.aznet-link-legend p').first()).toBeVisible()
  await expect(page.locator('.aznet-link-legend')).toContainText('Configuration is not live health')
  expect(await canvas.boundingBox()).toEqual(canvasBounds)
  await legend.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.aznet-link-legend')).not.toHaveAttribute('open', '')
  const accessibility = await new AxeBuilder({ page }).include('[data-testid="aznet-diagram-svg"]').analyze()
  expect(accessibility.violations).toEqual([])
})

test('Full Hybrid return-only flow keeps solid base links, directional evidence and ownership patterns', async ({ page }) => {
  const value = topology()
  value.vwanHubs[0].preference = 'VPN'
  value.vnetPeerings = []
  value.connectedGroups = [{ id: 'group', name: 'Connected group', scope: 'global', memberVnetIds: ['a', 'b'] }]
  await load(page, value)
  const membership = page.getByTestId('aznet-wan-membership')
  await expect(membership).toHaveCount(2)
  for (const edge of await membership.all()) await expect(edge).toHaveCSS('stroke-dasharray', '4px, 5px')
  await page.getByTestId('aznet-select-vnet-a').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCount(1)
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCSS('stroke-dasharray', 'none')
  const groupMembership = page.getByTestId('aznet-connected-group-membership')
  await expect(groupMembership).toHaveCount(2)
  for (const edge of await groupMembership.all()) await expect(edge).toHaveCSS('stroke-dasharray', '3px, 5px')
  await page.getByTestId('aznet-vwanhub-wan').focus()
  await page.keyboard.press('Enter')
  const transit = page.getByTestId('aznet-inter-hub-edge')
  await expect(transit).not.toHaveCount(0)
  for (const edge of await transit.all()) await expect(edge).toHaveCSS('stroke-dasharray', 'none')
  await menu(page, page.getByTestId('aznet-subnet-attached-work'))
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('site:site:172.16.0.0/24')
  await page.getByTestId('aznet-run-trace-btn').click()
  const reverseOnly = page.locator('[data-flow-direction="return"]')
  await expect(reverseOnly.first()).toBeVisible()
  for (const edge of await reverseOnly.all()) {
    await state(edge, true)
    await expect(edge).toHaveAccessibleDescription(/Return flow/)
  }
  await expect(page.locator('.path-flow[data-direction="return"]')).not.toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.path-flow')).toHaveCount(0)
  await expect(reverseOnly.first()).toHaveAccessibleDescription(/Return flow/)
  for (const edge of await reverseOnly.all()) await state(edge, true)
})
