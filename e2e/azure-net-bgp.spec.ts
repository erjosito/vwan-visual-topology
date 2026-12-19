import { openWorkspaceMenu, runWorkspaceHistory, revealInDisclosures } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'

for (const language of ['en', 'ja'] as const) {
  test(`${language} qualified ER ties remain neutral and visibly disclose per-flow and symmetry uncertainty`, async ({ page }) => {
    const text = (english: string, japanese: string) => language === 'ja' ? japanese : english
    await page.addInitScript((value) => localStorage.setItem('vwan-visual-topology:language:v1', value), language)
    await load(page, 'full', dualExpressRouteTopology())
    await page.getByTestId('aznet-chip-gateway').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: text('Inspect Gateway BGP table', 'ゲートウェイ BGP テーブルを検査'), exact: true }).click()
    const rib = page.getByTestId('aznet-control-rib-card')
    const rows = rib.locator('tr[data-prefix="172.31.100.0/24"]')
    await expect(rows).toHaveCount(2)
    await expect(rows.getByRole('cell', { name: text('ECMP eligible (model)', 'ECMP の条件を満たす候補 (モデル)'), exact: true })).toHaveCount(2)
    await expect(rows.locator('.bgp-tie-label')).toHaveText(Array(2).fill(text('ECMP eligible (model)', 'ECMP の条件を満たす候補 (モデル)')))
    expect(await rows.evaluateAll((elements) => elements.every((element) => element.classList.contains('tied-route') && !element.classList.contains('preferred-route')))).toBe(true)
    await expect(rib.getByRole('status')).toContainText(text('one path per flow', 'フローごとに 1 つのパス'))
    await rib.getByText(text('Copyable route text', 'コピー用ルートテキスト'), { exact: true }).click()
    await expect(rib.getByRole('textbox', { name: text('Select route text to copy', 'コピーするルートテキストを選択') }))
      .toHaveValue(new RegExp(text('ECMP eligible \\(model\\)', 'ECMP の条件を満たす候補 \\(モデル\\)')))
    if (language === 'en') {
      await page.keyboard.press('Escape')
      await page.getByTestId('aznet-subnet-workload').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
      await page.getByTestId('aznet-trace-dest-select').selectOption('site:site:172.31.100.0/24')
      await page.getByTestId('aznet-run-trace-btn').click()
      await expect(page.getByTestId('aznet-symmetry-verdict')).toHaveText('Representative paths; real path symmetry is not assessed.')
      await expect(page.getByTestId('aznet-forward-hops')).toContainText('one path per flow')
    }
    await page.keyboard.press('Escape')
    await page.getByTestId('aznet-subnet-workload').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
    const table = page.getByTestId('aznet-effective-route-table')
    const subnetRow = table.getByTestId('aznet-route-row-172.31.100.0/24-VirtualNetworkGateway')
    await expect(subnetRow).toHaveCount(1)
    const disclosure = subnetRow.locator(':scope > td > details')
    await expect(disclosure).not.toHaveAttribute('open')
    await disclosure.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(disclosure.getByRole('table')).toBeVisible()
    await expect(disclosure.locator('.as-path')).toHaveText(['12076 65010', '12076 65010'])
    await expect(disclosure.getByRole('button', { name: text('View ER gateway BGP table', 'ER gateway の BGP テーブルを表示'), exact: true })).toBeVisible()
    await disclosure.getByRole('button').click()
    await expect(page.getByTestId('aznet-control-rib-card').locator('tr[data-prefix="172.31.100.0/24"]')).toHaveCount(2)
  })
}

function bgpTopology() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{
    id: 'hub', name: 'Hub', role: 'hub', region: 'West Europe', prefixes: ['10.0.0.0/16'],
    subnets: [
      { id: 'gateway', name: 'GatewaySubnet', prefix: '10.0.255.0/27' },
      { id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.0.254.0/27' },
    ],
    gateways: [{ id: 'gw', name: 'VPN gateway', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true }],
    routeServer: { id: 'ars', name: 'Route Server', enabled: true, subnetId: 'ars-subnet',
      branchToBranchTraffic: false, hubRoutingPreference: 'ASPath', peerApplianceIds: [] },
    appliances: [],
  }]
  topology.sites = [
    { id: 'a', name: 'Site A', asn: 65001, prefixes: ['172.16.0.0/24'] },
    { id: 'b', name: 'Site B', asn: 65002, prefixes: ['172.17.0.0/24'] },
    { id: 'empty', name: 'Empty site', asn: 65003, prefixes: [] },
  ]
  topology.vpnConnections = [
    { id: 'primary', name: 'Primary VPN', siteId: 'a', targetKind: 'vnet-gateway', targetId: 'gw', bgpEnabled: true, enabled: true },
    { id: 'backup', name: 'Backup VPN', siteId: 'a', targetKind: 'vnet-gateway', targetId: 'gw', bgpEnabled: true, enabled: true, outboundPrepend: [65010] },
    { id: 'other', name: 'Other VPN', siteId: 'b', targetKind: 'vnet-gateway', targetId: 'gw', bgpEnabled: true, enabled: true },
  ]
  topology.erLocations = [{ id: 'er', name: 'Amsterdam' }]
  topology.erLinks = [{ id: 'circuit', name: 'Circuit A', locationId: 'er', targetKind: 'site', targetId: 'a', enabled: true }]
  return topology
}

async function load(page: Page, mode: string, topology = bgpTopology()) {
  if (mode === 'full') topology.vwanHubs.push({
    id: 'vhub', name: 'Virtual hub', region: 'West Europe', preference: 'ExpressRoute', x: 700, y: 700,
    routingIntent: { private: false, internet: false },
  })
  await page.addInitScript((value) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
    }
  }, topology)
  await page.goto(`/?mode=${mode}`)
}

for (const module of ['AzureNetPolicyScene', 'RouteMapPreview']) {
  test(`optional ${module} load failure preserves routing, policy configuration and reload recovery`, async ({ page }) => {
    const topology = bgpTopology()
    topology.routeMaps = [{
      id: 'site-filter', name: 'Site A filter', siteId: 'a',
      rules: [{ id: 'filter', prefixes: ['192.168.10.0/24'], match: 'equals', action: 'drop',
        summaryPrefixes: [], prepend: [], nextStep: 'terminate' }],
    }]
    topology.sites[0].routeMapAssignments = [{ connectionId: 'primary', inboundMapId: 'site-filter' }]
    const blockedModule = `**/${module}*`
    await page.route(blockedModule, (route) => route.abort())
    await load(page, 'full', topology)
    await expect(page.getByTestId('aznet-app')).toBeVisible()
    const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const marker = page.locator('.policy-marker')
    if (module === 'RouteMapPreview') await marker.focus()
    await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toBeVisible()
    await expect(marker).toHaveCount(module === 'RouteMapPreview' ? 1 : 0)
    await page.getByTestId('aznet-site-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Site BGP Route Table', exact: true }).click()
    await expect(page.getByTestId('aznet-control-rib-card')).toContainText('10.0.0.0/16')
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
    await page.unroute(blockedModule)
    await page.reload()
    await expect(marker).toHaveCount(1)
    await marker.focus()
    await expect(page.getByRole('tooltip')).toContainText('Site A filter')
    await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toHaveCount(0)
  })
}

test('Full Hybrid defaults new VWAN VNet, VPN and SDWAN attachments on, keeps ER off and leaves classic connections unchanged', async ({ page }) => {
  const topology = bgpTopology()
  topology.vnets.push({
    id: 'spoke', name: 'New spoke', role: 'spoke', region: 'West Europe', prefixes: ['10.2.0.0/16'],
    subnets: [{ id: 'work', name: 'Work', prefix: '10.2.1.0/24' }], gateways: [], appliances: [],
  })
  await load(page, 'full', topology)
  const context = async (testId: string, action: string, child: string) => {
    await page.getByTestId(testId).focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: action, exact: true }).hover()
    await page.getByRole('menuitem', { name: child, exact: true }).click()
  }
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  await context('aznet-select-vnet-spoke', 'Connect to virtual hub', 'Virtual hub')
  await expect.poll(async () => (await saved()).vnets[1].vwanHubAttachment).toMatchObject({
    hubId: 'vhub', enabled: true, propagateDefaultRoute: true,
  })
  await page.keyboard.press('Escape')
  for (const label of ['S2S VPN', 'SD-WAN']) {
    await context('aznet-site-a', 'Connect Site to...', `${label} to vWAN Hub: Virtual hub`)
  }
  await context('aznet-erloc-er', 'Connect ExpressRoute to...', 'vWAN Hub: Virtual hub')
  const document = await saved()
  expect(document.vpnConnections.filter((entry: { targetKind: string }) => entry.targetKind === 'vwan-hub')).toEqual([
    expect.objectContaining({ transport: 'VPN', propagateDefaultRoute: true }),
    expect.objectContaining({ transport: 'SDWAN', propagateDefaultRoute: true }),
  ])
  expect(document.erLinks.find((entry: { targetKind: string }) => entry.targetKind === 'vwan-hub').propagateDefaultRoute).toBeUndefined()
  expect(document.vpnConnections.filter((entry: { targetKind: string }) => entry.targetKind === 'vnet-gateway')).toEqual(topology.vpnConnections)
  await page.reload()
  expect((await saved()).vnets[1].vwanHubAttachment.propagateDefaultRoute).toBe(true)
})

async function inspectSite(page: Page, id: string) {
  await page.getByTestId(`aznet-site-${id}`).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Inspect Site BGP Route Table', exact: true }).click()
}

test('site table retains locally prepended VPN alternatives and tied ER rows through withdrawal and restoration', async ({ page }) => {
  const topology = bgpTopology()
  const hub = topology.vnets[0]
  delete hub.routeServer
  hub.gateways.push({ id: 'er-gw', name: 'ER gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true })
  hub.summarizedGatewayPrefixes = ['10.0.0.0/8']
  const second = structuredClone(hub)
  Object.assign(second, { id: 'second', name: 'Second hub', prefixes: ['10.2.0.0/16'], x: 700, y: 200,
    subnets: [{ id: 'second-gateway-subnet', name: 'GatewaySubnet', prefix: '10.2.255.0/27' }],
    gateways: [{ id: 'second-er-gw', name: 'Second ER gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true }] })
  topology.vnets.push(second)
  topology.vpnConnections = [topology.vpnConnections[0]]
  topology.erLinks.push(
    { id: 'first-er', name: 'First gateway circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'er-gw', enabled: true },
    { id: 'second-er', name: 'Second gateway circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'second-er-gw', enabled: true },
  )
  topology.routeMaps = [{
    id: 'inbound', name: 'From VPN', siteId: 'a', rules: [{
      id: 'prepend', prefixes: [], match: 'equals', action: 'prepend', prepend: [65001, 65001, 65001],
      summaryPrefixes: [], nextStep: 'terminate',
    }],
  }]
  topology.sites[0].routeMapAssignments = [{ connectionId: 'primary', inboundMapId: 'inbound' }]
  const keyErrors: string[] = []
  page.on('console', (message) => { if (/same key|unique.*key/i.test(message.text())) keyErrors.push(message.text()) })
  await load(page, 'full', topology)
  await inspectSite(page, 'a')
  const rib = page.getByTestId('aznet-control-rib-card')
  const rows = rib.locator('tr[data-prefix="10.0.0.0/8"]')
  await expect(rows).toHaveCount(3)
  const identities = await rows.evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-route-id')))
  expect(new Set(identities).size).toBe(3)
  await expect(rows.filter({ has: page.locator('[aria-label="Alternative"]') })).toHaveCount(1)
  await expect(rows.locator('.as-path')).toHaveText(['12076', '12076', '65001 65001 65001 65515'])
  const alternative = rows.filter({ hasText: 'Primary VPN' })
  const survivingEr = rows.filter({ has: page.locator('[data-reason-prefix]') })
    .filter({ hasText: 'erloc:er:vng:first-er:' })
  await survivingEr.locator('td > details > summary').click()
  await alternative.locator('td > details > summary').click()
  await expect(alternative.locator('td > details')).toHaveAttribute('open', '')
  const toggle = async (label: string) => {
    await page.getByTestId('aznet-erlink-second-er').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }
  await toggle('Disable ER connection')
  await expect(rows).toHaveCount(2)
  await expect(survivingEr.locator('td > details')).toHaveAttribute('open', '')
  await expect(alternative.locator('td > details')).toHaveAttribute('open', '')
  await toggle('Enable ER connection')
  await expect(rows).toHaveCount(3)
  expect(await rows.evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-route-id')))).toEqual(identities)
  await expect(survivingEr.locator('td > details')).toHaveAttribute('open', '')
  await expect(alternative.locator('td > details')).toHaveAttribute('open', '')
  expect(keyErrors).toEqual([])
})

for (const mode of ['full']) {
  test(`${mode} supports sixteen ARS peers with late-peer policy evidence and persistent membership`, async ({ page }) => {
    const topology = bgpTopology()
    const hub = topology.vnets[0]
    hub.subnets.push({ id: 'nvas', name: 'NVAs', prefix: '10.0.2.0/24' })
    hub.appliances = Array.from({ length: 17 }, (_, index) => ({
      id: `peer-${index + 1}`, name: `NVA ${index + 1}`, kind: 'nva-vm', subnetId: 'nvas',
      privateIp: `10.0.2.${index + 4}`, asn: 65010 + index, bgpEnabled: true, enableIpForwarding: true,
      advertisedPrefixes: [`198.19.${index}.0/24`], staticRoutes: [],
    }))
    hub.routeServer!.peerApplianceIds = hub.appliances.slice(0, 8).map((app) => app.id)
    hub.routeServer!.routeMaps = [{ id: 'late-peer-map', name: 'Late peer policy', rules: [{
      id: 'late-rule', prefixes: ['198.19.15.0/24'], match: 'equals', action: 'prepend',
      prepend: [64501], summaryPrefixes: [], nextStep: 'terminate',
    }] }]
    await load(page, mode, topology)
    const open = async () => {
      await page.getByTestId('aznet-chip-ars').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Manage ARS Route Maps', exact: true }).click()
    }
    await open()
    const policy = page.getByRole('dialog', { name: 'Route maps · Route Server', exact: true })
    await policy.getByText('BGP peers (local or directly peered VNets)', { exact: true }).click()
    for (let number = 9; number <= 16; number++) {
      const peer = policy.getByRole('checkbox', { name: `BGP peer Hub / NVA ${number}`, exact: true })
      await expect(peer).toBeEnabled()
      await peer.check()
    }
    await expect(policy.getByRole('checkbox', { name: 'BGP peer Hub / NVA 17', exact: true })).toBeDisabled()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('nva:peer-16')
    await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).selectOption('late-peer-map')
    await policy.getByTestId('aznet-policy-inbound').locator(':scope > summary').click()
    await expect(policy.getByTestId('aznet-policy-inbound').locator('[data-prefix="198.19.15.0/24"]').locator('td').nth(2)).toHaveText('64501 65025')
    await page.reload()
    await open()
    await policy.getByText('BGP peers (local or directly peered VNets)', { exact: true }).click()
    await expect(policy.locator('input[type="checkbox"]:checked')).toHaveCount(16)
    await expect(policy.getByRole('checkbox', { name: 'BGP peer Hub / NVA 17', exact: true })).toBeDisabled()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('nva:peer-16')
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue('late-peer-map')
  })

  test(`${mode} edits advanced ARS AND conditions and attributes without losing rows and round-trips source communities`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error' && message.text().includes('same key')) errors.push(message.text()) })
    const topology = bgpTopology()
    const hub = topology.vnets[0]
    hub.subnets.push({ id: 'nvas', name: 'NVAs', prefix: '10.0.2.0/24' })
    hub.appliances = ['one', 'two'].map((id, index) => ({
      id, name: `NVA ${id}`, kind: 'nva-vm', subnetId: 'nvas', privateIp: `10.0.2.${4 + index}`,
      asn: 65010 + index, bgpEnabled: true, enableIpForwarding: true, advertisedPrefixes: ['192.168.10.0/24'], staticRoutes: [],
    }))
    hub.routeServer!.peerApplianceIds = ['one', 'two']
    await load(page, mode, topology)
    const open = async () => {
      await page.getByTestId('aznet-chip-ars').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Manage ARS Route Maps', exact: true }).click()
    }
    await open()
    const policy = page.getByRole('dialog', { name: 'Route maps · Route Server', exact: true })
    await policy.getByText('BGP peers (local or directly peered VNets)', { exact: true }).click()
    await policy.getByText('Advertised route attributes · NVA one', { exact: true }).click()
    await policy.getByRole('textbox', { name: 'NVA one 192.168.10.0/24 AS-path suffix', exact: true }).fill('65020')
    await policy.getByRole('textbox', { name: 'NVA one 192.168.10.0/24 communities', exact: true }).fill('65001:100 65001:200 65517:12001')
    await policy.getByRole('button', { name: 'Save peer route attributes', exact: true }).first().click()
    await policy.getByRole('button', { name: 'Create route map', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Route map name', exact: true }).fill('Advanced ARS attributes')
    await policy.getByRole('button', { name: 'Add rule', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Rule 1 prefixes', exact: true }).fill('192.168.10.0/24')
    await revealInDisclosures(policy.getByRole('button', { name: 'Add match condition', exact: true, includeHidden: true }))
    for (let index = 0; index < 3; index++) await policy.getByRole('button', { name: 'Add match condition', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Rule 1 condition 1 values', exact: true }).fill('65099')
    await policy.getByRole('textbox', { name: 'Rule 1 condition 2 values', exact: true }).fill('65010 65020')
    await policy.getByRole('combobox', { name: 'Rule 1 condition 3 property', exact: true }).selectOption('community')
    await policy.getByRole('textbox', { name: 'Rule 1 condition 3 values', exact: true }).fill('65001:100 65001:200')
    await policy.getByRole('button', { name: 'Remove condition 1', exact: true }).click()
    await expect(policy.getByRole('textbox', { name: 'Rule 1 condition 1 values', exact: true })).toHaveValue('65010 65020')
    await expect(policy.getByRole('textbox', { name: 'Rule 1 condition 2 values', exact: true })).toHaveValue('65001:100 65001:200')
    for (let index = 0; index < 4; index++) await policy.getByRole('button', { name: 'Add modification', exact: true }).click()
    await policy.getByRole('combobox', { name: 'Rule 1 modification 1 property', exact: true }).selectOption('asPath')
    await policy.getByRole('textbox', { name: 'Rule 1 modification 1 values', exact: true }).fill('64501')
    await policy.getByRole('combobox', { name: 'Rule 1 modification 2 action', exact: true }).selectOption('replace')
    await policy.getByRole('textbox', { name: 'Rule 1 modification 2 values', exact: true }).fill('65001:300')
    await policy.getByRole('textbox', { name: 'Rule 1 modification 3 values', exact: true }).fill('65001:400')
    await policy.getByRole('combobox', { name: 'Rule 1 modification 4 action', exact: true }).selectOption('remove')
    await policy.getByRole('textbox', { name: 'Rule 1 modification 4 values', exact: true }).fill('65001:300')
    await policy.getByRole('button', { name: 'Save route map', exact: true }).click()
    await expect(policy.getByRole('alert')).toHaveCount(0)
    const mapId = await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).locator('option', { hasText: 'Advanced ARS attributes' }).getAttribute('value')
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('nva:one')
    await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).selectOption(mapId!)
    await policy.getByTestId('aznet-policy-inbound').locator(':scope > summary').click()
    const received = policy.getByTestId('aznet-policy-inbound').locator('[data-prefix="192.168.10.0/24"]')
    await expect(received.locator('td').nth(2)).toHaveText('64501')
    await expect(received.locator('td').nth(3)).toContainText('65517:12001')
    await expect(received.locator('td').nth(3)).toContainText('65001:400')
    await expect(received).not.toContainText('65001:300')
    await page.reload()
    await open()
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue(mapId!)
    await policy.getByRole('button', { name: /Advanced ARS attributes/ }).click()
    await revealInDisclosures(policy.getByRole('textbox', { name: 'Rule 1 condition 1 values', exact: true, includeHidden: true }))
    await expect(policy.getByRole('textbox', { name: 'Rule 1 condition 1 values', exact: true })).toHaveValue('65010 65020')
    await expect(policy.getByRole('textbox', { name: 'Rule 1 modification 4 values', exact: true })).toHaveValue('65001:300')
    await policy.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    await page.getByTestId('aznet-chip-ars').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Inspect Route Server BGP table (ASN 65515)', exact: true }).click()
    await expect(page.getByTestId('aznet-control-rib-card').locator('[data-prefix="192.168.10.0/24"]', { hasText: 'NVA one' }).locator('td').nth(2)).toHaveText('64501')
    expect(errors).toEqual([])
  })

  test(`${mode} selects remote NVA peers and scopes peered-spoke maps without removing local On-link routes`, async ({ page }) => {
    const topology = bgpTopology()
    const hub = topology.vnets[0]
    topology.vnets.push({
      id: 'remote', name: 'Remote spoke', role: 'spoke', region: hub.region, prefixes: ['10.1.0.0/16'],
      subnets: [{ id: 'remote-work', name: 'Workload', prefix: '10.1.1.0/24' }], gateways: [],
      appliances: [{ id: 'remote-nva', name: 'Remote NVA', kind: 'nva-vm', subnetId: 'remote-work', privateIp: '10.1.1.4',
        asn: 65010, bgpEnabled: true, enableIpForwarding: true, advertisedPrefixes: ['192.168.20.0/24'], staticRoutes: [] }],
    })
    topology.vnetPeerings.push({ id: 'remote-peering', name: 'Gateway transit', vnetAId: 'hub', vnetBId: 'remote', enabled: true,
      aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: true, useRemoteGateways: false },
      bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: true } })
    hub.routeServer!.routeMaps = [{ id: 'remote-filter', name: 'Remote propagation filter', rules: [{
      id: 'remote-rule', prefixes: ['10.1.0.0/16', '192.168.20.0/24'], match: 'equals', action: 'drop', summaryPrefixes: [], prepend: [], nextStep: 'terminate',
    }] }]
    await load(page, mode, topology)
    const open = async () => {
      await page.getByTestId('aznet-chip-ars').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Manage ARS Route Maps', exact: true }).click()
    }
    await open()
    const policy = page.getByRole('dialog', { name: 'Route maps · Route Server', exact: true })
    await policy.getByText('BGP peers (local or directly peered VNets)', { exact: true }).click()
    await policy.getByRole('checkbox', { name: 'BGP peer Remote spoke / Remote NVA', exact: true }).check()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('vnet:remote')
    await policy.getByTestId('aznet-policy-inbound').locator(':scope > summary').click()
    await expect(policy.getByTestId('aznet-policy-inbound').locator('[data-prefix="192.168.20.0/24"]')).toHaveCount(1)
    await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).selectOption('remote-filter')
    await expect(policy.getByTestId('aznet-policy-inbound').locator('tbody tr[data-prefix]')).toHaveCount(0)
    await policy.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    await page.getByTestId('aznet-chip-ars').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Inspect Route Server BGP table (ASN 65515)', exact: true }).click()
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.locator('[data-prefix="10.1.0.0/16"]')).toContainText('On-link')
    await expect(rib.locator('[data-prefix="192.168.20.0/24"]')).toHaveCount(0)
    await page.reload()
    await open()
    await policy.getByText('BGP peers (local or directly peered VNets)', { exact: true }).click()
    await expect(policy.getByRole('checkbox', { name: 'BGP peer Remote spoke / Remote NVA', exact: true })).toBeChecked()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('vnet:remote')
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue('remote-filter')
    await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).selectOption('')
    await policy.getByTestId('aznet-policy-inbound').locator(':scope > summary').click()
    await expect(policy.getByTestId('aznet-policy-inbound').locator('[data-prefix="192.168.20.0/24"]')).toHaveCount(1)
  })

  test(`${mode} keeps subnet pills compact and reveals prefixes and route-table settings on demand`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 650 })
    const topology = bgpTopology()
    topology.udrTables.push({
      id: 'compact-rt', name: 'Production-Spoke-Route-Table',
      disableBgpRoutePropagation: true, disablePeeringRoutePropagation: true, routes: [],
    })
    topology.vnets[0].subnets.push({
      id: 'compact-work', name: 'ProductionApplicationServicesSubnetWithALongName', prefix: '10.0.2.0/24', routeTableId: 'compact-rt',
      privateEndpoints: [{ id: 'compact-pe', name: 'Private service', ipAddress: '10.0.2.4', serviceName: 'Storage' }],
    })
    await load(page, mode, topology)
    const subnet = page.getByTestId('aznet-subnet-compact-work')
    const badge = page.getByTestId('aznet-subnet-rt-badge-compact-work')
    await expect(subnet).not.toContainText('10.0.2.0/24')
    await expect(subnet).not.toContainText('GWroutes:OFF')
    await expect(subnet).not.toContainText('PeerSuppress:ON')
    await expect(subnet).toContainText('PE')
    expect(Number(await badge.locator('rect').getAttribute('width'))).toBeLessThanOrEqual(88)
    const clip = subnet.locator('clipPath rect')
    expect(Number(await clip.getAttribute('x')) + Number(await clip.getAttribute('width'))).toBeLessThan(Number(await badge.locator('rect').getAttribute('x')))
    await page.getByTestId('aznet-canvas-shell').screenshot({ path: test.info().outputPath('compact-subnets.png') })
    await subnet.focus()
    const tooltip = page.getByTestId('aznet-subnet-hover-card')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText('10.0.2.0/24')
    await expect(tooltip).toContainText('ProductionApplicationServicesSubnetWithALongName')
    await page.getByTestId('aznet-select-vnet-hub').focus()
    await expect(tooltip).toBeHidden()
    await subnet.hover({ position: { x: 8, y: 2 } })
    await expect(tooltip).toBeVisible()
    await badge.hover()
    const settings = page.getByTestId('aznet-rt-hover-card')
    await expect(settings).toContainText('Production-Spoke-Route-Table')
    await expect(settings.getByRole('checkbox', { name: /Propagate Gateway Routes/ })).not.toBeChecked()
    await settings.getByRole('checkbox', { name: /Propagate Gateway Routes/ }).check()
    await expect(badge).not.toContainText('GWroutes')
  })

  test(`${mode} shows endpoint-owned IN/OUT policy markers with scoped previews, keyboard inspection and cleanup`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error' && message.text().includes('same key')) errors.push(message.text()) })
    const topology = bgpTopology()
    const rule = { id: 'filter', prefixes: ['192.168.10.0/24'], match: 'equals' as const, action: 'drop' as const, summaryPrefixes: [], prepend: [], nextStep: 'terminate' as const }
    topology.routeMaps = [
      { id: 'site-filter', name: 'Site A filter', siteId: 'a', rules: [rule] },
      { id: 'other-filter', name: 'Site B filter', siteId: 'b', rules: [{ ...rule, id: 'other-rule' }] },
    ]
    topology.sites[0].routeMapAssignments = [
      { connectionId: 'primary', inboundMapId: 'site-filter', outboundMapId: 'site-filter' },
      { connectionId: 'backup', outboundMapId: 'site-filter' },
      { connectionId: 'circuit', outboundMapId: 'site-filter' },
      { connectionId: 'wan', outboundMapId: 'site-filter' },
    ]
    topology.sites[1].routeMapAssignments = [{ connectionId: 'wan', inboundMapId: 'other-filter' }]
    topology.vpnConnections[1].bgpEnabled = false
    topology.siteLinks.push({ id: 'wan', name: 'Inter-site WAN', siteAId: 'a', siteBId: 'b', enabled: true })
    const hub = topology.vnets[0]
    hub.appliances.push({
      id: 'one', name: 'NVA one', kind: 'nva-vm', subnetId: 'gateway', privateIp: '10.0.255.4',
      asn: 65010, bgpEnabled: true, enableIpForwarding: true, advertisedPrefixes: [], staticRoutes: [],
    })
    Object.assign(hub.routeServer!, {
      branchToBranchTraffic: true, peerApplianceIds: ['one'],
      routeMaps: [{ id: 'ars-filter', name: 'ARS filter', rules: [{ ...rule, id: 'ars-rule' }] }],
      routeMapAssignments: [
        { connectionId: 'nva:one', inboundMapId: 'ars-filter', outboundMapId: 'ars-filter' },
        { connectionId: 'gateway:gw', inboundMapId: 'ars-filter', outboundMapId: 'ars-filter' },
      ],
    })
    await load(page, mode, topology)
    const markers = page.locator('.policy-marker')
    const marker = (owner: string, connection: string, direction: string) => page.locator(`.policy-marker[data-router-id="${owner}"][data-connection-id="${connection}"][data-direction="${direction}"]`)
    await expect(markers).toHaveCount(10)
    for (const style of ['default', 'curved', 'straight']) {
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Connection style', { exact: true }).selectOption(style)
      await page.keyboard.press('Escape')
      const primary = page.getByTestId('aznet-vpnconn-primary').locator('.aznet-edge-path')
      const backup = page.getByTestId('aznet-vpnconn-backup').locator('.aznet-edge-path')
      expect(await primary.getAttribute('d')).not.toBe(await backup.getAttribute('d'))
      const alignment = await marker('a', 'primary', 'outbound').evaluate((element) => {
        const path = element.ownerSVGElement!.querySelector<SVGPathElement>('[data-testid="aznet-vpnconn-primary"] .aznet-edge-path')!
        const arrow = element.previousElementSibling!.querySelector<SVGPathElement>('.policy-arrow')!
        const matrix = arrow.transform.baseVal.consolidate()!.matrix
        let distance = Infinity, at = 0
        for (let index = 0; index <= 1000; index++) {
          const length = path.getTotalLength() * index / 1000
          const point = path.getPointAtLength(length)
          const error = Math.hypot(point.x - matrix.e, point.y - matrix.f)
          if (error < distance) { distance = error; at = length }
        }
        const a = path.getPointAtLength(at - 1), b = path.getPointAtLength(at + 1)
        const dx = b.x - a.x, dy = b.y - a.y
        return { distance, direction: (dx * matrix.a + dy * matrix.b) / Math.hypot(dx, dy) }
      })
      expect(alignment.distance).toBeLessThan(1)
      expect(alignment.direction).toBeGreaterThan(0.99)
    }
    await page.getByTestId('aznet-canvas-shell').screenshot({ path: test.info().outputPath('policy-markers.png') })
    const inbound = marker('a', 'primary', 'inbound')
    await inbound.hover()
    await expect(page.getByRole('tooltip')).toContainText('Site A · Primary VPN')
    await expect(page.getByRole('tooltip')).toContainText('Site A filter')
    const previewHeading = page.getByRole('tooltip').getByRole('heading', { name: /Site A filter$/ })
    await previewHeading.click()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await previewHeading.click({ button: 'right' })
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.getByRole('tooltip')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await inbound.focus()
    await page.keyboard.press('Enter')
    const sitePanel = page.getByRole('dialog', { name: 'Route maps · Site A', exact: true })
    await expect(sitePanel.getByRole('combobox', { name: 'Route map connection', exact: true })).toHaveValue('primary')
    await expect(sitePanel.getByRole('combobox', { name: 'Inbound route map', exact: true })).toBeFocused()
    await expect(sitePanel.getByRole('textbox', { name: 'Route map name', exact: true })).toHaveValue('Site A filter')
    await sitePanel.getByRole('button', { name: 'Close Route maps · Site A', exact: true }).click()
    const inactive = marker('a', 'backup', 'outbound')
    await expect(inactive).toHaveClass(/is-down/)
    await inactive.hover()
    await expect(page.getByRole('tooltip')).toContainText('BGP exchange inactive')
    await page.keyboard.press('Escape')
    const arsOut = marker('ars', 'gateway:gw', 'outbound')
    const arsIn = marker('ars', 'gateway:gw', 'inbound')
    expect(await arsOut.evaluate((element) => element.previousElementSibling!.querySelector('.policy-arrow')!.getAttribute('transform'))).toContain('rotate(0)')
    expect(await arsIn.evaluate((element) => element.previousElementSibling!.querySelector('.policy-arrow')!.getAttribute('transform'))).toContain('rotate(180)')
    await arsOut.focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Show route map rules', exact: true }).click()
    const arsPanel = page.getByRole('dialog', { name: 'Route maps · Route Server', exact: true })
    await expect(arsPanel.getByRole('combobox', { name: 'Route map connection', exact: true })).toHaveValue('gateway:gw')
    await expect(arsPanel.getByRole('combobox', { name: 'Outbound route map', exact: true })).toBeFocused()
    await expect(arsPanel.getByRole('textbox', { name: 'Route map name', exact: true })).toHaveValue('ARS filter')
    await arsPanel.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    await page.reload()
    await expect(markers).toHaveCount(10)
    await arsOut.click()
    await arsPanel.getByRole('button', { name: 'Delete route map', exact: true }).click()
    await arsPanel.getByRole('button', { name: 'Confirm route map deletion', exact: true }).click()
    await expect(markers).toHaveCount(6)
    await expect(page.locator('[data-testid^="aznet-ars-session-"]')).toHaveCount(0)
    await arsPanel.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    await marker('b', 'wan', 'inbound').hover()
    await expect(page.getByRole('tooltip')).toContainText('Site B · Inter-site WAN')
    expect(errors).toEqual([])
  })

  test(`${mode} scopes ARS maps by peer and direction, keeps outbound separate from best paths and persists policies`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error' && message.text().includes('same key')) errors.push(message.text()) })
    const topology = bgpTopology()
    const hub = topology.vnets[0]
    hub.gateways[0].activeActive = true
    hub.subnets.push({ id: 'nvas', name: 'NVAs', prefix: '10.0.2.0/24' })
    hub.appliances = ['one', 'two'].map((id, index) => ({
      id, name: `NVA ${id}`, kind: 'nva-vm', subnetId: 'nvas', privateIp: `10.0.2.${4 + index}`,
      asn: 65010 + index, bgpEnabled: true, enableIpForwarding: true, advertisedPrefixes: ['192.168.10.0/24'], staticRoutes: [],
    }))
    hub.routeServer!.peerApplianceIds = ['one', 'two']
    hub.routeServer!.branchToBranchTraffic = true
    await load(page, mode, topology)
    const open = async () => {
      const routes = page.getByRole('dialog', { name: 'BGP table', exact: true })
      if (await routes.isVisible()) await routes.getByRole('button', { name: 'Close BGP table', exact: true }).click()
      await page.getByTestId('aznet-chip-ars').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Manage ARS Route Maps', exact: true }).click()
    }
    await open()
    const policy = page.getByRole('dialog', { name: 'Route maps · Route Server', exact: true })
    await policy.getByRole('button', { name: 'Create route map', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Route map name', exact: true }).fill('Scoped ARS filter')
    await policy.getByRole('button', { name: 'Add rule', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Rule 1 prefixes', exact: true }).fill('192.168.10.0/24')
    await policy.getByRole('combobox', { name: 'Rule 1 action', exact: true }).selectOption('drop')
    await policy.getByRole('button', { name: 'Save route map', exact: true }).click()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('nva:one')
    const mapId = await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).locator('option', { hasText: 'Scoped ARS filter' }).getAttribute('value')
    await policy.getByRole('combobox', { name: 'Inbound route map', exact: true }).selectOption(mapId!)
    await policy.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    const inspect = async () => {
      await page.getByTestId('aznet-chip-ars').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Inspect Route Server BGP table (ASN 65515)', exact: true }).click()
    }
    await inspect()
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.locator('[data-prefix="192.168.10.0/24"]')).toHaveCount(1)
    await expect(rib.locator('[data-prefix="192.168.10.0/24"]')).toContainText('NVA two')
    await open()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('gateway:gw')
    await policy.getByRole('combobox', { name: 'Outbound route map', exact: true }).selectOption(mapId!)
    await expect(policy.getByTestId('aznet-policy-outbound').locator('[data-prefix="192.168.10.0/24"]')).toHaveCount(0)
    await expect(policy.getByTestId('aznet-policy-outbound').locator('[data-prefix="10.0.0.0/16"]')).toHaveCount(1)
    await policy.getByRole('button', { name: 'Close Route maps · Route Server', exact: true }).click()
    await inspect()
    await expect(rib.locator('[data-prefix="192.168.10.0/24"][data-preferred="true"]')).toHaveCount(1)
    await page.reload()
    await open()
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue(mapId!)
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('gateway:gw')
    await expect(policy.getByRole('combobox', { name: 'Outbound route map', exact: true })).toHaveValue(mapId!)
    await policy.getByRole('button', { name: /Scoped ARS filter/ }).click()
    await policy.getByRole('button', { name: 'Delete route map', exact: true }).click()
    await policy.getByRole('button', { name: 'Confirm route map deletion', exact: true }).click()
    await expect(policy.getByRole('combobox', { name: 'Outbound route map', exact: true })).toHaveValue('')
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('nva:one')
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue('')
    expect(errors).toEqual([])
  })

  test(`${mode} edits site route maps, scopes assignments and preserves policies across reload and undo`, async ({ page }) => {
    await load(page, mode)
    await page.getByTestId('aznet-site-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Manage Site Route Maps', exact: true }).click()
    const policy = page.getByRole('dialog', { name: 'Route maps · Site A', exact: true })
    await policy.getByRole('button', { name: 'Create route map', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Route map name', exact: true }).fill('Block primary site export')
    await policy.getByRole('button', { name: 'Add rule', exact: true }).click()
    await policy.getByRole('textbox', { name: 'Rule 1 prefixes', exact: true }).fill('172.16.0.0/24')
    await policy.getByRole('combobox', { name: 'Rule 1 action', exact: true }).selectOption('drop')
    await policy.getByRole('button', { name: 'Save route map', exact: true }).click()
    await policy.getByRole('combobox', { name: 'Route map connection', exact: true }).selectOption('primary')
    const mapId = await policy.getByRole('combobox', { name: 'Outbound route map', exact: true }).locator('option', { hasText: 'Block primary site export' }).getAttribute('value')
    await policy.getByRole('combobox', { name: 'Outbound route map', exact: true }).selectOption(mapId!)
    await expect(policy.locator('[data-route-map-attachments]')).toContainText('Primary VPN (Outbound)')
    await expect(policy.getByRole('combobox', { name: 'Inbound route map', exact: true })).toHaveValue('')
    await policy.getByRole('button', { name: 'Close Route maps · Site A', exact: true }).click()
    await page.getByTestId('aznet-chip-gw').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Inspect Gateway BGP table', exact: true }).click()
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.locator('[data-prefix="172.16.0.0/24"]')).toHaveCount(1)
    await expect(rib.locator('[data-prefix="172.16.0.0/24"]')).not.toContainText('Primary VPN')
    await expect(rib.locator('[data-prefix="172.16.0.0/24"]', { hasText: 'Backup VPN' })).toHaveCount(1)
    await page.reload()
    await page.getByTestId('aznet-site-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Manage Site Route Maps', exact: true }).click()
    await expect(policy.getByRole('combobox', { name: 'Outbound route map', exact: true })).toHaveValue(mapId!)
    await policy.getByRole('button', { name: /Block primary site export/, exact: false }).click()
    await policy.getByRole('button', { name: 'Delete route map', exact: true }).click()
    await policy.getByRole('button', { name: 'Confirm route map deletion', exact: true }).click()
    await expect(policy.getByRole('combobox', { name: 'Outbound route map', exact: true })).toHaveValue('')
    await policy.getByRole('button', { name: 'Close Route maps · Site A', exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    await page.getByTestId('aznet-site-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Manage Site Route Maps', exact: true }).click()
    await expect(policy.getByRole('combobox', { name: 'Outbound route map', exact: true })).toHaveValue(mapId!)
  })

  test(`${mode} prefers ER over shorter VPN paths in FirewallSubnet effective routes without ARS`, async ({ page }) => {
    const topology = bgpTopology()
    topology.vnets[0].routeServer = undefined
    topology.vnets[0].subnets.push({ id: 'firewall', name: 'AzureFirewallSubnet', prefix: '10.0.1.0/26' })
    topology.vnets[0].gateways.push({
      id: 'er-gw', name: 'ExpressRoute gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true,
    })
    topology.sites[0].asn = 65010
    topology.sites[0].prefixes = ['172.16.10.0/24']
    topology.vpnConnections = [topology.vpnConnections[0]]
    topology.erLinks.push({
      id: 'er-gateway', name: 'Gateway circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'er-gw', enabled: true,
    })
    await load(page, mode, topology)
    await page.getByTestId('aznet-subnet-firewall').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
    const table = page.getByTestId('aznet-effective-route-table')
    const active = table.locator(':scope > tbody > tr:not(.suppressed)').filter({ hasText: '172.16.10.0/24' })
    await expect(active).toHaveCount(1)
    await expect(active.getByRole('cell').nth(3).locator('strong')).toHaveText('VirtualNetworkGateway')
    await expect(active.getByRole('cell').nth(3).locator('code')).toHaveText('ExpressRoute gateway (Hub)')
    await expect(table.locator(':scope > tbody > tr.suppressed').filter({ hasText: '172.16.10.0/24' })).toHaveCount(0)
    const details = active.locator('details')
    await expect(details).not.toHaveAttribute('open')
    const collapsedHeight = (await active.boundingBox())!.height
    expect(collapsedHeight).toBeLessThanOrEqual(48)
    await details.locator('summary').click()
    await expect(details.locator('.as-path')).toHaveText(['12076 65010', '65010'])
    await expect(details).toContainText('Not selected')
    await expect(details).toContainText('Overridden by VirtualNetworkGateway route')
    await details.locator('summary').click()
    expect((await active.boundingBox())!.height).toBeLessThanOrEqual(collapsedHeight + 1)
    await page.getByTestId('aznet-lpm-input').fill('172.16.10.4')
    await expect(active).toContainText('LPM Winner')
    if (mode === 'full') {
      await page.getByTitle('Workspace controls', { exact: true }).click()
      await page.getByRole('dialog', { name: 'Effective routes', exact: true })
        .screenshot({ path: test.info().outputPath('compact-effective-routes.png') })
    }
  })

  test(`${mode} keeps effective routes compact with collapsed model evidence and genuine invalid rows`, async ({ page }) => {
    const topology = bgpTopology()
    topology.udrTables.push({
      id: 'override', name: 'Override BGP', disableBgpRoutePropagation: false,
      routes: [
        { id: 'discard', name: 'Discard site traffic', prefix: '172.16.0.0/24', nextHopType: 'None', enabled: true },
        { id: 'ordinary', name: 'Uncontested UDR', prefix: '8.8.8.0/24', nextHopType: 'None', enabled: true },
      ],
    })
    topology.vnets[0].subnets[0].routeTableId = 'override'
    await load(page, mode, topology)
    await page.getByTestId('aznet-subnet-gateway').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
    const table = page.getByTestId('aznet-effective-route-table')
    await expect(table.locator(':scope > thead th')).toHaveText(['State', 'Source', 'Prefix', 'Next Hop', 'Model evidence'])
    await expect(table.locator(':scope > tbody > tr[data-testid$="-System"] details')).toHaveCount(0)
    await expect(table.getByTestId('aznet-route-row-8.8.8.0/24-User').locator('details')).toHaveCount(0)
    const bgp = table.getByTestId('aznet-route-row-172.16.0.0/24-VirtualNetworkGateway').first()
    await expect(bgp.locator(':scope > td').first()).toHaveText('Invalid')
    const details = bgp.locator('details')
    await expect(details).not.toHaveAttribute('open')
    await expect(details.locator('.subnet-route-evidence')).not.toBeVisible()
    await details.locator('summary').click()
    await expect(details.locator('.as-path').filter({ hasText: /^65001$/ })).toHaveCount(1)
    await expect(details).toContainText('BGP')
    await expect(details).toContainText('Overridden by User route')
    await expect(details).toContainText('not an Azure NIC capture')
    await details.locator('summary').click()
    const dialog = page.getByRole('dialog', { name: 'Effective routes', exact: true })
    await page.getByTitle('Workspace controls', { exact: true }).click()
    expect((await dialog.boundingBox())!.width).toBeGreaterThan(1000)
    const scroller = table.locator('..')
    expect(await scroller.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    const lastHeading = table.getByRole('columnheader', { name: 'Model evidence', exact: true })
    await expect(lastHeading).toBeInViewport()
    await page.setViewportSize({ width: 640, height: 900 })
    expect(await dialog.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return bounds.left >= 0 && bounds.right <= window.innerWidth
    })).toBe(true)
    expect(await scroller.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
    await lastHeading.scrollIntoViewIfNeeded()
    await expect(lastHeading).toBeInViewport()
    await bgp.locator('summary').click()
    await expect(bgp.locator('.as-path').filter({ hasText: /^65001$/ })).toBeVisible()
  })

  test(`${mode} distinguishes equal-ranked ER and VPN site routes from a unique preference`, async ({ page }) => {
    const topology = bgpTopology()
    topology.vnets[0].gateways.push({
      id: 'er-gw', name: 'ER gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true,
    })
    topology.erLinks.push({
      id: 'azure-circuit', name: 'Azure circuit', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'er-gw', enabled: true,
    })
    await load(page, mode, topology)
    await inspectSite(page, 'a')
    const rib = page.getByTestId('aznet-control-rib-card')
    const routes = rib.locator('[data-prefix="10.0.0.0/16"]')
    await expect(routes.locator('.route-state')).toHaveText(['=', '=', '-'])
    await expect(routes.getByRole('cell', { name: 'Best path unresolved', exact: true })).toHaveCount(2)
    await expect(routes.locator('.bgp-tie-label')).toHaveText(['Best path unresolved', 'Best path unresolved'])
    await expect(rib.locator('tr[data-prefix="10.0.0.0/16"].preferred-route')).toHaveCount(0)
    await expect(routes.locator('.as-path')).toHaveText(['12076', '65515', '65010 65515'])
    await expect(rib.locator('[data-prefix="172.16.0.0/24"] .route-state')).toHaveText('*')
    await expect(rib).toContainText('Ties do not confirm a unique BGP best path or real-router ECMP.')
    await rib.getByRole('searchbox', { name: 'Filter BGP prefixes' }).fill('10.0')
    await expect(rib.locator('tbody tr')).toHaveCount(3)
    await rib.getByText('Copyable route text', { exact: true }).click()
    const copy = rib.getByRole('textbox', { name: 'Select route text to copy' })
    await expect(copy).toHaveValue(/^=\t10\.0\.0\.0\/16\t.*Circuit A.*\t12076\t/m)
    await expect(copy).toHaveValue(/^=\t10\.0\.0\.0\/16\t.*Primary VPN.*\t65515\t/m)
    await expect(copy).toHaveValue(/^-\t10\.0\.0\.0\/16\t.*Backup VPN/m)
    await expect(copy).not.toHaveValue(/172\.16\.0\.0/)
  })

  test(`${mode} groups only the requested site's BGP candidates and preserves explicit scope`, async ({ page }) => {
    await load(page, mode)
    await page.getByTestId('aznet-subnet-gateway').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
    await expect(page.getByTestId('aznet-subnet-routes-card')).toBeVisible()
    await inspectSite(page, 'b')
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.getByRole('heading')).toContainText('Site B')
    await page.getByRole('searchbox', { name: 'Filter BGP prefixes' }).fill('172.17')
    await expect(rib.locator('[data-prefix="172.17.0.0/24"]')).toHaveCount(1)
    await inspectSite(page, 'a')
    await expect(rib.getByRole('heading')).toContainText('Site A')
    await expect(page.getByRole('searchbox', { name: 'Filter BGP prefixes' })).toHaveValue('')
    await expect(page.getByTestId('aznet-subnet-routes-card')).toHaveCount(0)
    await expect(page.getByTestId('aznet-lpm-input')).toHaveCount(0)
    await expect(rib.locator('thead th')).toHaveText(['Status', 'Network', 'Next hop', 'AS path', 'Route details'])
    await expect(rib.locator('[data-reason-prefix="10.0.0.0/16"]')).toHaveCount(2)
    const preferred = rib.locator('[data-prefix="10.0.0.0/16"][data-preferred="true"]')
    const alternative = rib.locator('[data-prefix="10.0.0.0/16"][data-preferred="false"]')
    await expect(preferred).toHaveCount(1)
    await expect(preferred.getByRole('cell', { name: 'Preferred', exact: true })).toHaveText('*')
    await expect(preferred).toContainText('Primary VPN')
    await expect(preferred.locator('.as-path')).toHaveText('65515')
    await expect(alternative).toHaveCount(1)
    await expect(alternative.getByRole('cell', { name: 'Alternative', exact: true })).toHaveText('-')
    await expect(alternative).toContainText('Backup VPN')
    await expect(alternative.locator('.as-path')).toHaveText('65010 65515')
    const evidence = preferred.locator('td > details')
    await expect(evidence).not.toHaveAttribute('open')
    await evidence.locator(':scope > summary').focus()
    await page.keyboard.press('Enter')
    await expect(evidence).toHaveAttribute('open', '')
    await expect(evidence).toContainText('primary')
    await rib.getByRole('searchbox', { name: 'Filter BGP prefixes' }).fill('10.0')
    await rib.getByText('Copyable route text', { exact: true }).click()
    const copy = rib.getByRole('textbox', { name: 'Select route text to copy' })
    await expect(copy).toHaveValue(/Primary VPN/)
    await expect(copy).toHaveValue(/Backup VPN/)
    await expect(copy).not.toHaveValue(/172.16.0.0/)
    await rib.getByRole('searchbox', { name: 'Filter BGP prefixes' }).clear()
    await expect(rib.locator('[data-prefix="172.16.0.0/24"]')).toContainText('Local origin')
    await expect(rib.locator('[data-prefix="172.17.0.0/24"]')).toHaveCount(0)
    await page.getByTestId('aznet-site-b').focus()
    await page.keyboard.press('Enter')
    await expect(rib.getByRole('heading')).toContainText('Site A')
    await page.getByRole('button', { name: 'Close BGP table', exact: true }).click()
    await inspectSite(page, 'b')
    await expect(rib.getByRole('heading')).toContainText('Site B')
    await expect(rib.locator('[data-prefix="172.16.0.0/24"]')).toHaveCount(0)
  })

  test(`${mode} keeps an empty or removed requested site explicit without falling back`, async ({ page }) => {
    await load(page, mode)
    await inspectSite(page, 'a')
    await inspectSite(page, 'empty')
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(rib.getByRole('heading')).toContainText('Empty site')
    await expect(page.getByTestId('aznet-rib-empty')).toContainText('No BGP routes')
    await expect(rib.locator('[data-prefix]')).toHaveCount(0)
    await page.getByTestId('aznet-site-empty').focus()
    await page.keyboard.press('Delete')
    await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await expect(page.getByTestId('aznet-rib-unavailable')).toBeVisible()
    await expect(page.getByTestId('aznet-subnet-routes-card')).toHaveCount(0)
    await runWorkspaceHistory(page, 'Undo')
    await expect(rib.getByRole('heading')).toContainText('Empty site')
    await expect(page.getByTestId('aznet-rib-empty')).toBeVisible()
    await expect(page.getByTestId('aznet-rib-unavailable')).toHaveCount(0)
  })
}

test('all full-mode router inspectors use the same grouped table without a subnet fallback', async ({ page }) => {
  await load(page, 'full')
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  for (const [id, action, heading] of [
    ['aznet-chip-gw', 'Inspect Gateway BGP table', 'VPN gateway'],
    ['aznet-chip-ars', 'Inspect Route Server BGP table (ASN 65515)', 'Route Server'],
    ['aznet-erloc-er', 'Inspect ExpressRoute Location BGP table', 'Amsterdam'],
    ['aznet-vwanhub-vhub', 'Inspect Virtual WAN Hub BGP table', 'Virtual hub'],
  ]) {
    await page.getByTestId(id).click({ button: 'right' })
    await page.getByRole('menuitem', { name: action, exact: true }).click()
    const rib = page.getByTestId('aznet-control-rib-card')
    await expect(page.getByRole('dialog', { name: 'BGP table', exact: true })).toBeVisible()
    await expect(rib.getByRole('heading')).toContainText(heading)
    if (id === 'aznet-chip-gw') {
      await openWorkspaceMenu(page, 'View')
      await page.getByRole('combobox', { name: 'Language / 言語', exact: true }).selectOption('ja')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'BGP テーブル', exact: true })).toBeVisible()
      await expect(rib.getByRole('heading')).toContainText('仮想ネットワーク ゲートウェイ BGP テーブル')
      await openWorkspaceMenu(page, 'View')
      await page.getByRole('combobox', { name: '言語 / Language', exact: true }).selectOption('en')
      await page.keyboard.press('Escape')
      await expect(rib.getByRole('heading')).toContainText('Virtual Network Gateway BGP table')
    }
    await expect(rib.locator('thead th')).toHaveText(['Status', 'Network', 'Next hop', 'AS path', 'Route details'])
    await expect(page.getByTestId('aznet-subnet-routes-card')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close BGP table', exact: true }).click()
  }
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  expect(errors).toEqual([])
})
