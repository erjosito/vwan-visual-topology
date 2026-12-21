import { openWorkspaceMenu, revealInDisclosures, runWorkspaceHistory } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { vpnGatewayModeTopology } from '../tests/fixtures/vpn-gateway-mode'
import { coexistenceTopology, erRouteLearningTopology } from '../tests/fixtures/coexistence'

test('ErGwScale exposes explicit public-IP evidence without guessing Standard or resizing GatewaySubnet', async ({ page }) => {
  const topology = erRouteLearningTopology()
  await page.goto('/?mode=full')
  await page.locator('input[data-desktop-import]').setInputFiles({
    name: 'scalable-er.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
  })
  await page.getByTestId('aznet-chip-a-gw').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
  const settings = page.getByTestId('vpn-gateway-settings-a-gw')
  await settings.getByRole('combobox', { name: 'Gateway SKU', exact: true }).selectOption('ErGwScale')
  const publicIp = settings.getByRole('combobox', { name: 'ExpressRoute public IP SKU (explicit capability)', exact: true })
  await expect(publicIp).toHaveValue('')
  await expect(settings).toContainText('requires IPv4 GatewaySubnet /26')
  await publicIp.selectOption('Basic')
  await expect(publicIp).toHaveAttribute('aria-invalid', 'true')
  await publicIp.selectOption('Standard')
  await expect(publicIp).toHaveAttribute('aria-invalid', 'false')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(saved.vnets[0].gateways[0]).toMatchObject({ sku: 'ErGwScale', publicIpSku: 'Standard' })
  expect(saved.vnets[0].subnets).toEqual(topology.vnets[0].subnets)
})

for (const mode of ['full']) {
  test(`${mode} authors receiving ExpressRoute filters and restores route learning through Undo and reload`, async ({ page }) => {
    const topology = erRouteLearningTopology()
    if (mode === 'hub-spoke') {
      topology.vnets = topology.vnets.filter((vnet) => vnet.id !== 'wan')
      topology.vwanHubs = []
      topology.erLinks = topology.erLinks.filter((link) => link.targetKind !== 'vwan-hub')
    }
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'er-controls.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    const configure = async () => {
      await page.getByTestId('aznet-chip-a-gw').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    }
    const inspect = async () => {
      await page.getByTestId('aznet-chip-a-gw').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Inspect Gateway BGP table', exact: true }).click()
    }
    await configure()
    const settings = page.getByTestId('vpn-gateway-settings-a-gw')
    const remote = settings.getByRole('checkbox', { name: /^Allow traffic from remote virtual networks/ })
    const wan = settings.getByRole('checkbox', { name: /^Allow traffic from remote Virtual WAN network/ })
    await expect(remote).toBeChecked()
    await remote.uncheck()
    await expect(wan).toBeChecked()
    await inspect()
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.locator('[data-prefix="10.2.0.0/16"]')).toHaveCount(0)
    await expect(rib.locator('[data-prefix="10.90.0.0/16"]')).toBeVisible()
    await page.getByRole('button', { name: 'Close BGP table', exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    await inspect()
    await expect(rib.locator('[data-prefix="10.2.0.0/16"]')).toBeVisible()
    await page.getByRole('button', { name: 'Close BGP table', exact: true }).click()
    await runWorkspaceHistory(page, 'Redo')
    await page.reload()
    await configure()
    await expect(remote).not.toBeChecked()
    await expect(wan).toBeChecked()
    await expect(settings).not.toContainText('Upgraded VWAN hubs')
    await wan.uncheck()
    await expect(settings).toContainText('Upgraded VWAN hubs')
    await wan.check()
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnets[0].gateways[0].allowRemoteVnetTraffic).toBe(false)
    expect(saved.vnets[1].gateways[0].allowRemoteVnetTraffic).toBeUndefined()
    expect(saved.erLinks).toEqual(topology.erLinks)
    await revealInDisclosures(page.getByTestId('aznet-remove-gw-a-gw'))
    await page.getByTestId('aznet-remove-gw-a-gw').click()
    await page.getByRole('button', { name: /^VNet VNet a / }).focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-ergw-a'))
    await page.getByTestId('aznet-add-ergw-a').click()
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].gateways[0]),
    ).toMatchObject({ allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false })
  })
}

for (const mode of ['full']) {
  test(`${mode} selects gateway SKUs by keyboard and clears only the corrected coexistence warning`, async ({ page }) => {
    const topology = coexistenceTopology()
    Object.assign(topology.vnets[0].gateways[0], { sku: 'Basic', vpnGatewayGeneration: 'Generation2' })
    delete topology.vnets[0].gateways[1].sku
    await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'gateway-skus.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    const configure = async (id: string) => {
      await page.getByTestId(`aznet-chip-${id}`).focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    }
    const inspect = async () => {
      await page.locator('summary').filter({ hasText: /^Checks$/ }).click()
      await openWorkspaceMenu(page, 'Checks')
      await page.getByTestId('aznet-run-diagnostics-btn').click()
    }
    await configure('vpn')
    const vpn = page.getByTestId('vpn-gateway-settings-vpn')
    const sku = vpn.getByRole('combobox', { name: 'Gateway SKU', exact: true })
    await expect(sku).toHaveValue('Basic')
    await sku.focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(sku).toHaveValue('VpnGw1AZ')
    await expect(vpn.getByRole('combobox', { name: 'VPN gateway generation', exact: true })).toHaveValue('Generation1')
    await inspect()
    await expect(page.locator('[data-finding-id="coexistence:hub:sku:vpn"]')).toHaveCount(0)
    const erFinding = page.locator('[data-finding-id="coexistence:hub:sku:er-gw"]')
    await expect(erFinding).toContainText('SKU is unknown')
    await configure('er-gw')
    const erSku = page.getByTestId('vpn-gateway-settings-er-gw').getByRole('combobox', { name: 'Gateway SKU', exact: true })
    await expect(erSku).toHaveValue('')
    await erSku.selectOption('ErGw1AZ')
    await inspect()
    await expect(erFinding).toHaveCount(0)
    await runWorkspaceHistory(page, 'Undo')
    await expect(erFinding).toContainText('SKU is unknown')
    await runWorkspaceHistory(page, 'Redo')
    await expect(erFinding).toHaveCount(0)
    await page.reload()
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnets[0].gateways[0]).toMatchObject({ sku: 'VpnGw1AZ', vpnGatewayGeneration: 'Generation1' })
    expect(saved.vnets[0].gateways[1]).toMatchObject({ sku: 'ErGw1AZ' })
    expect(saved.vpnConnections).toEqual(topology.vpnConnections)
  })
  test(`${mode} retains unknown coexistence metadata and authors routing type, SKU and generation`, async ({ page }) => {
    const topology = coexistenceTopology()
    delete topology.vnets[0].gateways[0].vpnType
    delete topology.vnets[0].gateways[0].sku
    topology.vnets[0].gateways[1].sku = 'ImportedFutureSku'
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'coexistence.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await page.getByTestId('aznet-chip-vpn').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    const settings = page.getByTestId('vpn-gateway-settings-vpn')
    const type = settings.getByRole('combobox', { name: 'VPN gateway routing type', exact: true })
    const sku = settings.getByRole('combobox', { name: 'Gateway SKU', exact: true })
    await expect(type).toHaveValue('')
    await expect(sku).toHaveValue('')
    await expect(page.getByTestId('vpn-gateway-settings-er-gw').getByRole('combobox', { name: 'Gateway SKU', exact: true }))
      .toHaveValue('ImportedFutureSku')
    await expect(settings).toContainText('Missing settings do not prove compatibility')
    await expect(settings).toContainText('selectors are not a PolicyBased gateway')
    await expect(settings).toContainText('not Microsoft peering')
    await type.selectOption('PolicyBased')
    await sku.selectOption('Basic')
    await expect(type).toHaveAttribute('aria-invalid', 'true')
    await expect(sku).toHaveAttribute('aria-invalid', 'true')
    await type.selectOption('RouteBased')
    await expect(sku.locator('option[value="VpnGw1"]')).toHaveCount(1)
    await expect(sku.locator('option[value="VpnGw1AZ"]')).toHaveCount(1)
    await sku.selectOption('VpnGw1AZ')
    await expect(settings.getByRole('combobox', { name: 'VPN gateway generation', exact: true })).toHaveValue('Generation1')
    await sku.selectOption('VpnGw5AZ')
    await settings.getByRole('combobox', { name: 'VPN gateway generation', exact: true }).selectOption('Generation2')
    await expect(type).toHaveAttribute('aria-invalid', 'false')
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await expect.poll(async () => (await saved()).vnets[0].gateways[0]).toMatchObject({
      sku: 'VpnGw5AZ', vpnType: 'RouteBased', vpnGatewayGeneration: 'Generation2',
    })
    expect((await saved()).vnets[0].gateways[1]).toEqual(topology.vnets[0].gateways[1])
    await page.reload()
    expect((await saved()).vnets[0].gateways[0]).toMatchObject({
      sku: 'VpnGw5AZ', vpnType: 'RouteBased', vpnGatewayGeneration: 'Generation2',
    })
  })
  test(`${mode} fixes the actual Basic gateway, restores undo and defaults newly added VPN gateways to VpnGw1AZ`, async ({ page }) => {
    const topology = coexistenceTopology()
    topology.vnets[0].gateways[0].sku = 'Basic'
    topology.vnets[0].gateways[0].vpnGatewayGeneration = 'Generation2'
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'basic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await openWorkspaceMenu(page, 'Checks')
    await page.getByRole('button', { name: /^Advanced checks/ }).click()
    const finding = page.locator('[data-finding-id="coexistence:hub:sku:vpn"]')
    await expect(finding).toContainText('uses Basic')
    await finding.getByTestId('aznet-autofix-gateway-coexistence').click()
    await expect(finding).toHaveCount(0)
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await expect.poll(async () => (await saved()).vnets[0].gateways[0]).toMatchObject({
      sku: 'VpnGw1AZ', vpnGatewayGeneration: 'Generation1',
    })
    expect((await saved()).vnets[0].gateways[1]).toEqual(topology.vnets[0].gateways[1])
    await runWorkspaceHistory(page, 'Undo')
    await expect(finding).toContainText('uses Basic')
    await finding.getByTestId('aznet-autofix-gateway-coexistence').click()
    await page.reload()
    expect((await saved()).vnets[0].gateways[0].sku).toBe('VpnGw1AZ')
    await page.getByTestId('aznet-chip-vpn').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    await page.getByTestId('aznet-remove-gw-vpn').click()
    await page.getByTestId('aznet-chip-er-gw').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-vpngw-hub'))
    await page.getByTestId('aznet-add-vpngw-hub').click()
    await expect.poll(async () => (await saved()).vnets[0].gateways.find((gateway: { kind: string }) => gateway.kind === 'Vpn')).toMatchObject({
      sku: 'VpnGw1AZ', vpnGatewayGeneration: 'Generation1',
    })
  })
  test(`${mode} authors standalone VPN mode, keeps legacy absence and persists it without changing VWAN`, async ({ page }) => {
    const topology = vpnGatewayModeTopology()
    if (mode === 'full') topology.vwanHubs.push({ id: 'vhub', name: 'Virtual hub', region: 'West Europe',
      preference: 'ExpressRoute', routingIntent: { private: false, internet: false } })
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[data-desktop-import]').setInputFiles({
      name: 'vpn-mode.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await page.getByTestId('aznet-chip-vpn').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    const settings = page.getByTestId('vpn-gateway-settings-vpn')
    const select = settings.getByRole('combobox', { name: 'Standalone VPN gateway mode', exact: true })
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await expect(select).toHaveValue('unspecified')
    await expect(settings).toContainText('Legacy Bicep export defaults')
    await select.selectOption('active-standby')
    await expect.poll(async () => (await saved()).vnets[0].gateways[0].activeActive).toBe(false)
    await expect(settings).toContainText('ARS route exchange requires')
    await select.selectOption('active-active')
    await expect.poll(async () => (await saved()).vnets[0].gateways[0].activeActive).toBe(true)
    await expect(settings).not.toContainText('ARS route exchange requires')
    await page.reload()
    await page.getByTestId('aznet-chip-vpn').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure Gateway & Peerings', exact: true }).click()
    await expect(select).toHaveValue('active-active')
    await select.selectOption('unspecified')
    await expect.poll(async () => Object.hasOwn((await saved()).vnets[0].gateways[0], 'activeActive')).toBe(false)
    expect((await saved()).vwanHubs).toEqual(topology.vwanHubs)
    expect((await saved()).vpnConnections).toEqual(topology.vpnConnections)
    await page.setViewportSize({ width: 700, height: 900 })
    await openWorkspaceMenu(page, 'View')
    await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark')
    await page.keyboard.press('Escape')
    await openWorkspaceMenu(page, 'View')
    await page.getByRole('combobox', { name: 'Language / 言語', exact: true }).selectOption('ja')
    await page.keyboard.press('Escape')
    await expect(settings.getByRole('combobox', { name: 'スタンドアロン VPN ゲートウェイのモード', exact: true })).toBeVisible()
    expect((await new AxeBuilder({ page }).include('[data-testid="vpn-gateway-settings-vpn"]').analyze()).violations).toEqual([])
  })
}
