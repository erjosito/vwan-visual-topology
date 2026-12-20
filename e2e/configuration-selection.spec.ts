import { expect, test, type Page } from '@playwright/test'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import type { Topology } from '../src/model'
import { vpnGatewayModeTopology } from '../tests/fixtures/vpn-gateway-mode'
import { dualExpressRouteTopology } from '../tests/fixtures/dual-expressroute'

test.use({ storageState: { cookies: [], origins: [] } })

const profiles = [{ preview: true, language: 'en', width: 1440 },
  { preview: true, language: 'ja', width: 390 }]
const select = async (page: Page, testId: string) => {
  const node = page.getByTestId(testId)
  await node.focus()
  await node.press('Enter')
}
async function section(page: Page, title: string) {
  const basic = page.getByRole('region', { name: title, exact: true })
  if (await basic.count()) {
    await expect(basic).toBeVisible()
    return
  }
  const disclosure = page.locator('.aznet-inspector-window summary').filter({ hasText: title }).first().locator('..')
  if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click()
}
function nativeTopology() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [
    { id: 'a', name: 'Network A', region: 'westeurope', role: 'spoke', prefixes: ['10.0.0.0/16'],
      subnets: [{ id: 'work', name: 'Application', prefix: '10.0.1.0/24' }], gateways: [], appliances: [] },
    { id: 'b', name: 'Network B', region: 'eastus', role: 'spoke', prefixes: ['10.4.0.0/16'], subnets: [], gateways: [], appliances: [] },
  ]
  topology.sites = [{ id: 'site', name: 'Branch', asn: 65001, prefixes: ['192.0.2.0/24'] }]
  topology.erLocations = [{ id: 'er', name: 'Circuit location', sku: 'Standard' }]
  topology.vwanHubs = ['one', 'two'].map((id, index) => ({ id, name: `Hub ${id}`, region: 'westeurope',
    prefix: `10.${100 + index}.0.0/23`, preference: 'ExpressRoute', routingIntent: { private: false, internet: false } }))
  return topology
}
async function prepare(page: Page, mode: string, topology: Topology | ReturnType<typeof nativeTopology>, profile = profiles[0]) {
  await page.setViewportSize({ width: profile.width, height: 1000 })
  await page.addInitScript(({ topology, profile }) => {
    localStorage.setItem('aznet-ui-preview:v1', String(profile.preview))
    localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    localStorage.setItem('vwan-visual-topology:language:v1', profile.language)
    const key = topology.version === 1 ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key,
      JSON.stringify(topology.version === 1 ? topology : { sampleId: '', topology }))
  }, { topology, profile })
  await page.goto(`/?mode=${mode}`)
  await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toBeVisible()
}

for (const [width, language] of [[1440, 'en'], [1280, 'ja'], [390, 'ja']] as const) {
  test(`${language}: basic VNet editing and first subnet precede advanced settings at ${width}px`, async ({ page }) => {
    const topology = nativeTopology()
    topology.vnets[0].bgpCommunities = { virtualNetworkCommunity: '12076:20001', regionalCommunity: '12076:50004' }
    await page.addInitScript(language => localStorage.setItem('aznet-theme', language === 'ja' ? 'dark' : 'light'), language)
    await prepare(page, 'full', topology, { preview: true, language, width })
    await page.getByTestId('aznet-select-vnet-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const editor = page.getByTestId('aznet-vnet-config-a')
    const name = editor.locator('[aria-label^="VNet name"], [aria-label^="VNet 名"]')
    const region = editor.getByTestId('aznet-vnet-region-a')
    const prefixes = editor.getByTitle('VNet CIDR prefixes (comma-separated)', { exact: true })
    const subnet = editor.getByRole('button', { name: language === 'ja' ? '最初のサブネットを編集' : 'Edit first subnet', exact: true })
    for (const field of [name, region, prefixes, subnet]) {
      await expect(field).toBeVisible()
      const bounds = await field.boundingBox()
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(1000)
    }
    const advanced = editor.locator('.presentation-inspector-section').filter({ has: page.locator(':scope > summary', { hasText: language === 'ja' ? 'VNet の詳細設定' : 'Advanced VNet settings' }) })
    await expect(advanced).not.toHaveAttribute('open')
    await expect(advanced.locator('summary')).toContainText('12076:20001')
    await expect(advanced.locator('summary')).toContainText('12076:50004')
    await name.fill('Edited network')
    await prefixes.fill('10.0.0.0/16, 10.2.0.0/16')
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect((await read()).vnets[0].prefixes).toEqual(['10.0.0.0/16'])
    await prefixes.blur()
    await expect.poll(async () => (await read()).vnets[0].prefixes).toEqual(['10.0.0.0/16', '10.2.0.0/16'])
    await subnet.click()
    await expect(page.getByTestId('aznet-subnet-name-work')).toBeVisible()
    await expect(page.getByTestId('aznet-editor-scope-banner')).toContainText('Application')
    const saved = await read()
    expect(saved.vnets[0]).toMatchObject({ id: 'a', name: 'Edited network', prefixes: ['10.0.0.0/16', '10.2.0.0/16'],
      bgpCommunities: topology.vnets[0].bgpCommunities })
    expect(saved.vnets[0].subnets).toEqual(topology.vnets[0].subnets)
  })
}

test('subnet-free VNet offers the existing original-owner subnet authoring action', async ({ page }) => {
  await prepare(page, 'full', nativeTopology())
  await page.getByTestId('aznet-select-vnet-b').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  await page.getByTestId('aznet-vnet-config-b').getByRole('button', { name: 'Add subnet', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[1].subnets.length)).toBe(1)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(saved.vnets[0].subnets).toEqual(nativeTopology().vnets[0].subnets)
  await expect(page.getByTestId(`aznet-subnet-name-${saved.vnets[1].subnets[0].id}`)).toBeVisible()
})



for (const mode of ['full']) for (const preview of [true]) {
  for (const width of [1440, 390]) test(`${mode}: site controls retain mouse focus and character-by-character edits (${preview}, ${width})`, async ({ page }) => {
    await prepare(page, mode, nativeTopology(), { preview, language: 'en', width })
    const node = page.getByTestId('aznet-site-site')
    await node.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Configure Site & Labels', exact: true }).click()
    await section(page, 'On-premises site configuration')
    const card = page.getByTestId('aznet-site-config-site')
    const name = card.locator('input').nth(0)
    await name.click()
    await name.press('Control+a')
    await name.press('Backspace')
    await name.pressSequentially('Renamed branch')
    await expect(name).toHaveValue('Renamed branch')
    await expect(name).toBeFocused()
    const prefixes = card.locator('input').nth(2)
    await prefixes.click()
    await prefixes.press('End')
    await prefixes.pressSequentially(', 198.51.100.0/24')
    await expect(prefixes).toHaveValue('192.0.2.0/24, 198.51.100.0/24')
    await expect(prefixes).toBeFocused()
    await expect(page.locator('.configuration-edit-status:not(.configuration-section-status)')).toContainText('Unsaved configuration changes.')
    await prefixes.blur()
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect((await read()).sites[0]).toMatchObject({ id: 'site', name: 'Renamed branch', prefixes: ['192.0.2.0/24', '198.51.100.0/24'] })
    await prefixes.click()
    await prefixes.press('End')
    await prefixes.pressSequentially(', ')
    await expect(prefixes).toHaveValue('192.0.2.0/24, 198.51.100.0/24, ')
    await prefixes.blur()
    await expect(prefixes).toHaveValue('192.0.2.0/24, 198.51.100.0/24')
    await expect(page.locator('.configuration-edit-status:not(.configuration-section-status)')).toContainText('No pending configuration edits.')
    await prefixes.click()
    await prefixes.press('Control+a')
    await prefixes.press('Backspace')
    await expect(prefixes).toHaveValue('')
    await prefixes.blur()
    expect((await read()).sites[0].prefixes).toEqual([])
    const asn = card.getByRole('spinbutton')
    await asn.click()
    await asn.press('Control+a')
    await asn.press('Backspace')
    await expect(asn).toHaveValue('')
    await asn.pressSequentially('65042')
    await expect(asn).toBeFocused()
    await asn.press('Tab')
    expect((await read()).sites[0].asn).toBe(65042)
    await page.reload()
    expect((await read()).sites[0]).toMatchObject({ id: 'site', name: 'Renamed branch', asn: 65042, prefixes: [] })
  })

  test(`${mode}: other node editors accept typing and retain saved values (${preview})`, async ({ page }) => {
    test.setTimeout(60_000)
    const topology = nativeTopology()
    const devices = vpnGatewayModeTopology().vnets[0]
    topology.vnets[0].subnets.push(...devices.subnets.filter(subnet => subnet.id !== 'app'))
    topology.vnets[0].gateways = devices.gateways
    topology.vnets[0].routeServer = devices.routeServer
    topology.vnets[0].appliances = [{ id: 'nva', name: 'NVA', kind: 'nva-vm', subnetId: 'work',
      privateIp: '10.0.1.8', enableIpForwarding: true, staticRoutes: [], asn: 65010 }]
    await prepare(page, mode, topology, { preview, language: 'en', width: 1440 })
    await page.getByTestId('aznet-select-vnet-b').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await section(page, 'VNet configuration')
    const replace = async (input: ReturnType<Page['locator']>, value: string) => {
      await input.click()
      await input.press('Control+a')
      await input.press('Backspace')
      await input.pressSequentially(value)
      await expect(input).toHaveValue(value)
      await expect(input).toBeFocused()
      await input.blur()
    }
    await replace(page.locator('[aria-label^="VNet name "]'), 'Renamed VNet')
    const prefixes = page.getByTitle('VNet CIDR prefixes (comma-separated)', { exact: true })
    await prefixes.click()
    await prefixes.press('End')
    await prefixes.pressSequentially(', 10.5.0.0/16')
    await expect(prefixes).toHaveValue('10.4.0.0/16, 10.5.0.0/16')
    await prefixes.blur()
    await select(page, 'aznet-subnet-work')
    await section(page, 'Subnet configuration')
    await replace(page.getByTestId('aznet-subnet-name-work'), 'Renamed subnet')
    await replace(page.getByTestId('aznet-subnet-prefix-work'), '10.0.2.0/24')
    await select(page, 'aznet-erloc-er')
    await section(page, 'ExpressRoute location configuration')
    await replace(page.getByTestId('aznet-erloc-config-er').locator('input').first(), 'Renamed location')
    await select(page, 'aznet-vwanhub-one')
    await replace(page.getByRole('textbox', { name: 'Hub name', exact: true }), 'Renamed hub')
    await replace(page.getByRole('textbox', { name: 'Hub address prefix', exact: true }), '10.110.0.0/23')
    await select(page, 'aznet-chip-vpn')
    await section(page, 'VNet configuration')
    await page.getByRole('combobox', { name: 'Gateway SKU', exact: true }).selectOption('VpnGw1AZ')
    await select(page, 'aznet-chip-ars')
    await section(page, 'VNet configuration')
    await page.getByRole('combobox', { name: 'ARS Hub Routing Preference', exact: true }).selectOption('VpnGateway')
    await select(page, 'aznet-chip-nva')
    await replace(page.getByRole('spinbutton', { name: 'Peer ASN', exact: true }), '65020')
    await replace(page.getByRole('textbox', { name: 'Advertised prefixes', exact: true }), '203.0.113.0/24, 198.51.100.0/24')
    await page.getByRole('button', { name: 'Save NVA BGP routing', exact: true }).click()
    await page.reload()
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnets[1]).toMatchObject({ id: 'b', name: 'Renamed VNet', prefixes: ['10.4.0.0/16', '10.5.0.0/16'] })
    expect(saved.vnets[0].subnets[0]).toMatchObject({ id: 'work', name: 'Renamed subnet', prefix: '10.0.2.0/24' })
    expect(saved.erLocations[0]).toMatchObject({ id: 'er', name: 'Renamed location' })
    expect(saved.vwanHubs[0]).toMatchObject({ id: 'one', name: 'Renamed hub', prefix: '10.110.0.0/23' })
    expect(saved.vnets[0].gateways[0]).toMatchObject({ id: 'vpn', sku: 'VpnGw1AZ' })
    expect(saved.vnets[0].routeServer).toMatchObject({ id: 'ars', hubRoutingPreference: 'VpnGateway' })
    expect(saved.vnets[0].appliances[0]).toMatchObject({ id: 'nva', asn: 65020, advertisedPrefixes: ['203.0.113.0/24', '198.51.100.0/24'] })
    expect(saved.sites).toEqual(topology.sites)
  })
}


for (const profile of profiles) {


  for (const mode of ['full']) {
    test(`${mode}: configuration follows selection with saved and pending edits (${profile.preview}, ${profile.language})`, async ({ page }) => {
      await prepare(page, mode, nativeTopology(), profile)
      const ja = profile.language === 'ja'
      await page.getByTestId('aznet-select-vnet-a').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
      const scope = page.getByTestId('aznet-editor-scope-banner')
      const status = page.locator('.configuration-edit-status:not(.configuration-section-status)')
      await expect(scope).toContainText('Network A')
      await section(page, ja ? 'VNet の構成' : 'VNet configuration')
      await page.getByRole('textbox', { name: ja ? 'VNet 名 Network A' : 'VNet name Network A', exact: true }).fill('Saved network')
      await expect(status).toContainText(ja ? '未保存の構成編集はありません。' : 'No pending configuration edits.')
      await select(page, 'aznet-select-vnet-b')
      await expect(scope).toContainText('Network B')
      await expect(page.getByTestId('aznet-vnet-config-a')).toHaveCount(0)
      await section(page, ja ? 'VNet の構成' : 'VNet configuration')
      await expect(page.getByRole('textbox', { name: ja ? 'VNet 名 Network B' : 'VNet name Network B', exact: true })).toHaveValue('Network B')
      await select(page, 'aznet-site-site')
      await expect(scope).toContainText('Branch')
      await expect(page.getByTestId('aznet-vnet-elements-editor')).toHaveCount(0)
      await select(page, 'aznet-erloc-er')
      await expect(scope).toContainText('Circuit location')
      await select(page, 'aznet-vwanhub-one')
      await expect(scope).toContainText('Hub one')
      await section(page, ja ? 'ハブ ルーティング テーブル' : 'Hub routing tables')
      const prefixes = page.getByLabel(ja ? 'プライベート ルーティング インテントのプレフィックス' : 'Private routing intent prefixes', { exact: true })
      await prefixes.fill('10.200.0.0/16')
      await expect(status).toContainText(ja ? '未保存の構成変更があります。' : 'Unsaved configuration changes.')
      if (profile.preview) {
        const summary = page.locator('.presentation-inspector-section > summary').filter({ hasText: ja ? 'ハブ ルーティング テーブル' : 'Hub routing tables' }).first()
        await summary.click()
        await expect(summary.locator('.configuration-section-status')).toContainText(ja ? '未保存の構成変更があります。' : 'Unsaved configuration changes.')
        await section(page, ja ? 'ハブ ルーティング テーブル' : 'Hub routing tables')
      }
      page.once('dialog', dialog => dialog.dismiss())
      await select(page, 'aznet-vwanhub-two')
      await expect(scope).toContainText('Hub one')
      await expect(prefixes).toHaveValue('10.200.0.0/16')
      page.once('dialog', dialog => dialog.accept())
      await select(page, 'aznet-vwanhub-two')
      await expect(scope).toContainText('Hub two')
      await section(page, ja ? 'ハブ ルーティング テーブル' : 'Hub routing tables')
      await expect(prefixes).toHaveValue('')
      await select(page, 'aznet-vwanhub-one')
      await section(page, ja ? 'ハブ ルーティング テーブル' : 'Hub routing tables')
      await expect(prefixes).toHaveValue('')
      await prefixes.fill('10.201.0.0/16')
      await page.getByRole('button', { name: ja ? 'プライベート ルーティング プレフィックスを保存' : 'Save private routing prefixes', exact: true }).click()
      await expect(status).toContainText(ja ? '未保存の構成編集はありません。' : 'No pending configuration edits.')
      await select(page, 'aznet-select-vnet-a')
      await expect(scope).toContainText('Saved network')
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
      expect(saved.vwanHubs[0].routingIntent.privatePrefixes).toEqual(['10.201.0.0/16'])
      expect(saved.vwanHubs[1].routingIntent.privatePrefixes).toBeUndefined()
      expect(saved.vnets[1].name).toBe('Network B')
    })
  }

}

test('full: explicit hybrid drafts are protected and saved changes do not prompt again', async ({ page }) => {
    const topology = nativeTopology()
    topology.vpnConnections = [{ id: 'vpn', name: 'Branch VPN', siteId: 'site', targetKind: 'vwan-hub',
      targetId: 'one', bgpEnabled: true, transport: 'VPN', enabled: true }]
    await prepare(page, 'full', topology)
    await page.getByTestId('aznet-vpnconn-vpn').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure VPN Connection', exact: true }).click()
    const scope = page.getByTestId('aznet-editor-scope-banner')
    const name = page.getByRole('textbox', { name: 'Connection name', exact: true })
    const status = page.locator('.configuration-edit-status:not(.configuration-section-status)')
    await expect(scope).toContainText('Branch VPN')
    await name.fill('Unsubmitted connection')
    await expect(status).toContainText('Unsaved configuration changes.')
    page.once('dialog', dialog => dialog.dismiss())
    await select(page, 'aznet-site-site')
    await expect(name).toHaveValue('Unsubmitted connection')
    await name.fill('Branch VPN')
    await page.getByRole('checkbox', { name: 'BGP enabled (required for SD-WAN)', exact: true }).uncheck()
    page.once('dialog', dialog => dialog.dismiss())
    await select(page, 'aznet-select-vnet-b')
    await expect(scope).toContainText('Branch VPN')
    await page.getByRole('button', { name: 'Save connection routing', exact: true }).click()
    await expect(status).toContainText('No pending configuration edits.')
    await select(page, 'aznet-site-site')
    await expect(scope).toContainText('Branch')
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vpnConnections[0]).toMatchObject({ name: 'Branch VPN', bgpEnabled: false })
})

for (const profile of profiles) test(`full: dual ER controls retain direction and imported values (${profile.language})`, async ({ page }) => {
  const topology = dualExpressRouteTopology()
  topology.erLinks.find((link) => link.id === 'azure-a')!.prepend = [64496]
  topology.erLinks.find((link) => link.id === 'site-a')!.weight = 10
  await prepare(page, 'full', topology, profile)
  const ja = profile.language === 'ja'
  const open = async (id: string, weight = false) => {
    await page.getByTestId(`aznet-erlink-${id}`).focus()
    await page.keyboard.press('Shift+F10')
    if (id === 'site-a') await expect(page.getByRole('menuitem', { name: 'Set Routing Weight', exact: true })).toHaveCount(0)
    if (weight) await page.getByRole('menuitem', { name: 'Set Routing Weight', exact: true }).click()
    else await page.getByRole('menuitem').filter({ hasText: 'Circuit A' }).click()
    return page.getByTestId('aznet-hybrid-connection-editor')
  }
  const save = async () => {
    await page.getByTestId('aznet-hybrid-connection-editor').getByRole('button', {
      name: ja ? '接続のルーティングを保存' : 'Save connection routing', exact: true,
    }).click()
  }
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  let editor = await open('azure-a', true)
  const weight = editor.getByRole('spinbutton', { name: ja ? 'Azure 接続のルーティング重み' : 'Azure connection routing weight' })
  await expect(editor.locator('input[name="inbound"]')).toHaveCount(0)
  await weight.fill('32001')
  await save()
  expect((await read()).erLinks.find((link: { id: string }) => link.id === 'azure-a').weight).toBe(0)
  await weight.fill('200')
  await save()
  expect((await read()).erLinks.find((link: { id: string }) => link.id === 'azure-a')).toMatchObject({ weight: 200, prepend: [64496] })
  editor = await open('site-a')
  await expect(editor.locator('input[name="weight"]')).toHaveCount(0)
  await editor.getByRole('textbox', { name: ja ? 'サイトから Azure への AS パス プリペンド' : 'Site-to-Azure AS-path prepend' }).fill('65010 65010 65010')
  await save()
  expect((await read()).erLinks.find((link: { id: string }) => link.id === 'site-a')).toMatchObject({
    weight: 10, prepend: [65010, 65010, 65010],
  })
  await page.reload()
  editor = await open('azure-a')
  await expect(editor.locator('input[name="weight"]')).toHaveValue('200')
})

for (const mode of ['full']) {
  test(`${mode}: rejected deferred configuration stays with its owner; valid blur saves before switching`, async ({ page }) => {
    const topology = nativeTopology()
    topology.inventory = { workloads: [{ id: 'vm', name: 'VM', nicIds: ['nic'] }], publicIps: [],
      nics: [{ id: 'nic', name: 'NIC', owner: { kind: 'vnet', id: 'a' }, ipConfigurations: [
        { id: 'ip', name: 'Primary', subnetId: 'work', privateIp: '10.0.1.4' },
      ] }] }
    await prepare(page, mode, topology)
    await page.getByTestId('aznet-select-vnet-a').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await section(page, 'VNet configuration')
    const prefixes = page.getByRole('textbox', { name: 'VNet CIDR prefixes Network A', exact: true })
    const status = page.locator('.configuration-edit-status:not(.configuration-section-status)')
    await expect(prefixes.locator('..')).toContainText('Save on blur')
    await prefixes.fill('not-a-prefix')
    await expect(status).toContainText('Check configuration input.')
    await expect(status).toContainText('Unsaved configuration changes.')
    await prefixes.fill('10.8.0.0/16')
    page.once('dialog', dialog => dialog.dismiss())
    await select(page, 'aznet-select-vnet-b')
    await expect(page.getByTestId('aznet-editor-scope-banner')).toContainText('Network A')
    await expect(prefixes).toHaveValue('10.8.0.0/16')
    await prefixes.fill('10.0.0.0/15')
    await select(page, 'aznet-select-vnet-b')
    await expect(page.getByTestId('aznet-editor-scope-banner')).toContainText('Network B')
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnets[0].prefixes).toEqual(['10.0.0.0/15'])
    expect(saved.vnets[1].prefixes).toEqual(['10.4.0.0/16'])
    expect(saved.inventory).toEqual(topology.inventory)
  })
}
