import { openWorkspaceActions, openWorkspaceTools, downloadTopologyCopy, openWorkspaceMenu, revealInDisclosures, runWorkspaceHistory } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { replaceActiveSavedTopology, waitForWorkspaceSample } from './workspace-storage-helpers'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { createEmptyAzNetTopology, type AzNetTopology } from '../src/azure-net/model'
import { AZURE_NET_SAMPLES, sampleDualHubVnraGlobalPeering } from '../src/azure-net/samples'

async function openNodeMenu(page: Page, testId: string) {
  await page.getByTestId(testId.replace(/^aznet-vnet-/, 'aznet-select-vnet-')).focus()
  await page.keyboard.press('Shift+F10')
}

async function inspectSubnet(page: Page, subnetId: string) {
  await openNodeMenu(page, `aznet-subnet-${subnetId}`)
  await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
}

async function loadTopology(page: Page, topology: AzNetTopology, mode = 'full') {
  if (await page.getByTestId('aznet-app').count()) {
    await replaceActiveSavedTopology(page, 'azure-net', JSON.stringify({ sampleId: '', topology }))
    await page.reload()
    return
  }
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto(`/?mode=${mode}`)
}

test('loads Azure capture tools only on request without changing the open design', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-app')).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(requests.some(url => url.includes('AzurePanel'))).toBe(false)
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  await expect(page.getByTestId('aznet-azure-capture-card')).toBeVisible()
  expect(requests.some(url => url.includes('AzurePanel'))).toBe(true)
  await expect(page.getByRole('link', { name: '⬇ Download Collector Script (.ps1)', exact: true })).toHaveAttribute('download', 'collect-azure-network.ps1')
  await expect(page.getByRole('button', { name: '🔍 Compare Capture Against Current Topology', exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
})

test('shows routing-intent policy routes, default precedence and withdrawal in the spoke inspector', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.vwanHubs = [{ id: 'wan', name: 'Secured WAN', region: 'westeurope', preference: 'ExpressRoute',
    routingIntent: { private: true, internet: true } }]
  topology.vnets = [{ id: 'spoke', name: 'WAN spoke', region: 'westeurope', role: 'spoke-vnet', prefixes: ['10.1.0.0/16'],
    subnets: [{ id: 'work', name: 'Work', prefix: '10.1.1.0/24' }], gateways: [], appliances: [],
    vwanHubAttachment: { hubId: 'wan', enabled: true, propagateDefaultRoute: true } }]
  topology.sites = [{ id: 'branch', name: 'Branch', asn: 65001, prefixes: ['172.16.0.0/24'] }]
  topology.vpnConnections = [{ id: 'vpn', name: 'Branch VPN', siteId: 'branch', targetKind: 'vwan-hub',
    targetId: 'wan', enabled: true, bgpEnabled: true }]
  await loadTopology(page, topology, 'full')
  await inspectSubnet(page, 'work')
  const policy = page.getByTestId('aznet-route-row-172.16.0.0/12-VirtualNetworkGateway')
  await expect(policy).toContainText('Active')
  await expect(page.getByTestId('aznet-route-row-172.16.0.0/24-VirtualNetworkGateway')).toHaveCount(0)
  await expect(page.getByTestId('aznet-route-row-0.0.0.0/0-VirtualNetworkGateway')).toContainText('Active')
  await expect(page.getByTestId('aznet-route-row-0.0.0.0/0-System')).toContainText('Invalid')
  await page.getByTestId('aznet-lpm-input').fill('172.16.0.4')
  await expect(policy).toContainText('LPM Winner')
  await page.getByTestId('aznet-lpm-input').fill('10.1.1.4')
  await expect(page.getByTestId('aznet-route-row-10.1.0.0/16-System')).toContainText('LPM Winner')
  topology.vwanHubs[0].routingIntent = { private: false, internet: false }
  await loadTopology(page, topology, 'full')
  await inspectSubnet(page, 'work')
  await expect(policy).toHaveCount(0)
  await expect(page.getByTestId('aznet-route-row-172.16.0.0/24-VirtualNetworkGateway')).toContainText('Active')
  await expect(page.getByTestId('aznet-route-row-0.0.0.0/0-VirtualNetworkGateway')).toHaveCount(0)
  await expect(page.getByTestId('aznet-route-row-0.0.0.0/0-System')).toContainText('Active')
})

for (const mode of ['full']) {
  for (const profile of [{ preview: true, language: 'en' }, { preview: true, language: 'ja' }]) {
    test(`uses neutral VNet canvas creation wording in ${mode} (${profile.preview}, ${profile.language})`, async ({ page }) => {
      await page.addInitScript(({ preview, language }) => {
        localStorage.setItem('aznet-ui-preview:v1', String(preview))
        localStorage.setItem('vwan-visual-topology:language:v1', language)
        localStorage.setItem('aznet-workspace-tools:v1', 'closed')
      }, profile)
      await loadTopology(page, createEmptyAzNetTopology(), mode)
      const canvas = page.getByTestId('aznet-diagram-svg')
      const bounds = await canvas.boundingBox()
      if (!bounds) throw new Error('The topology canvas is not visible.')
      const point = { x: Math.round(bounds.x + 400), y: Math.round(bounds.y + 80) }
      const expected = await canvas.evaluate((svg: SVGSVGElement, point) => ({
        x: Math.round(svg.viewBox.baseVal.x + (point.x - svg.getBoundingClientRect().left) * svg.viewBox.baseVal.width / svg.getBoundingClientRect().width),
        y: Math.round(svg.viewBox.baseVal.y + (point.y - svg.getBoundingClientRect().top) * svg.viewBox.baseVal.height / svg.getBoundingClientRect().height),
      }), point)
      await page.mouse.click(point.x, point.y, { button: 'right' })
      await expect(page.getByRole('menuitem', { name: 'Add Spoke VNet here', exact: true })).toHaveCount(0)
      await page.getByRole('menuitem', { name: profile.language === 'ja' ? 'ここに VNet を追加' : 'Add VNet here', exact: true }).click()
      await expect(page.getByTestId('aznet-vnet-vnet-custom-1')).toBeVisible()
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
      expect(saved.vnets).toHaveLength(1)
      expect(saved.vnets[0]).toMatchObject({ ...expected, role: 'spoke', prefixes: ['10.51.0.0/16'],
        subnets: [{ prefix: '10.51.1.0/24' }], gateways: [], appliances: [] })
      expect(saved.vwanHubs).toEqual([])
    })
  }

  test(`separates Firewall and NVA creation, subnet selection, HA ownership and history in ${mode}`, async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
    topology.vnets[0].appliances[0].enableIpForwarding = false
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'firewall-nva-authoring.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
    const configure = async () => {
      await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
      await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    }
    await configure()
    await expect(page.getByTestId('aznet-add-fw-vnet-hub-weu')).toBeDisabled()
    await expect(page.getByTestId('appliance-availability-azure-firewall')).toContainText('Microsoft-managed HA')
    await page.getByTestId('aznet-chip-app-hub-azfw').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('aznet-firewall-availability')).toBeVisible()
    await expect(page.getByTestId('aznet-hybrid-nva-editor')).toHaveCount(0)
    await configure()
    await revealInDisclosures(page.getByTestId('aznet-add-nva-vnet-hub-weu'))
    await page.getByTestId('aznet-add-nva-vnet-hub-weu').click()
    const form = page.getByTestId('aznet-nva-creation')
    await expect(form).toContainText('User-managed NVA HA')
    await expect(form).toContainText('Vendor floating-IP reassignment')
    await expect(form.getByLabel('NVA subnet', { exact: true })).toHaveValue('')
    await expect(form.getByRole('button', { name: 'Create NVA', exact: true })).toBeDisabled()
    await expect(form.getByLabel('NVA subnet', { exact: true }).locator('option[value="sub-hub-fw"]')).toHaveCount(0)
    await expect(form.getByLabel('NVA subnet', { exact: true }).locator('option[value="sub-hub-gw"]')).toHaveCount(0)
    await form.getByLabel('NVA name', { exact: true }).fill('First NVA')
    await form.getByLabel('NVA subnet', { exact: true }).selectOption('sub-hub-mgmt')
    await form.getByRole('button', { name: 'Create NVA', exact: true }).click()
    await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(2)
    let current = (await saved()).vnets[0]
    expect(current.appliances[1]).toMatchObject({ name: 'First NVA', kind: 'nva-vm', subnetId: 'sub-hub-mgmt', privateIp: '10.0.2.4', bgpEnabled: false })
    expect(current.subnets).toEqual(topology.vnets[0].subnets)
    expect((await saved()).udrTables).toEqual(topology.udrTables)
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-nva-vnet-hub-weu'))
    await expect(page.getByTestId('aznet-add-fw-vnet-hub-weu')).toBeDisabled()
    await page.getByTestId('aznet-add-nva-vnet-hub-weu').click()
    await form.getByLabel('NVA subnet', { exact: true }).selectOption('sub-hub-mgmt')
    await form.getByRole('button', { name: 'Create NVA', exact: true }).click()
    await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(3)
    current = (await saved()).vnets[0]
    expect(current.appliances[2].privateIp).toBe('10.0.2.5')
    await runWorkspaceHistory(page, 'Undo')
    await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(2)
    await runWorkspaceHistory(page, 'Redo')
    await expect.poll(async () => (await saved()).vnets[0].appliances).toEqual(current.appliances)
    await page.reload()
    expect((await saved()).vnets[0].appliances).toEqual(current.appliances)
  })

  test(`retains imported duplicate Firewalls and diagnoses the unsupported HA design in ${mode}`, async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
    topology.vnets[0].appliances.push({ ...topology.vnets[0].appliances[0], id: 'extra-fw', privateIp: '10.0.1.5' })
    await loadTopology(page, topology, mode)
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-fw-vnet-hub-weu'))
    await expect(page.getByTestId('aznet-vnet-config-vnet-hub-weu').getByRole('alert')).toContainText('multiple Azure Firewalls')
    await expect(page.getByTestId('aznet-add-fw-vnet-hub-weu')).toBeDisabled()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].appliances)).toEqual(topology.vnets[0].appliances)
  })

  test(`highlights invalid and out-of-VNet CIDRs in ${mode}`, async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
    await loadTopology(page, topology, mode)
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const prefixes = page.getByTitle('VNet CIDR prefixes (comma-separated)', { exact: true })
    const subnet = page.getByTestId('aznet-subnet-prefix-sub-hub-fw')
    await revealInDisclosures(prefixes)
    await revealInDisclosures(subnet)
    await prefixes.fill('10.30.0.0/24')
    await expect(prefixes).toHaveAttribute('aria-invalid', 'true')
    await prefixes.blur()
    await expect(subnet).toHaveAttribute('aria-invalid', 'true')
    const errorColor = await prefixes.evaluate((element) => getComputedStyle(element).color)
    await expect(page.getByTestId('aznet-vnet-vnet-hub-weu').locator('.aznet-vnet-prefix')).toHaveCSS('fill', errorColor)
    await subnet.fill('not-a-cidr')
    await expect(subnet).toHaveAttribute('aria-invalid', 'true')
    await expect(subnet).toHaveCSS('color', errorColor)
    await expect(page.getByTestId('aznet-subnet-sub-hub-fw')).toHaveAttribute('data-address-invalid', 'true')
    await prefixes.fill('10.0.0.7/22')
    await expect(prefixes).toHaveAttribute('aria-invalid', 'true')
    await prefixes.fill('10.0.0.0/22')
    await subnet.fill('10.0.1.0/26')
    await expect(prefixes).toHaveAttribute('aria-invalid', 'false')
    await expect(subnet).toHaveAttribute('aria-invalid', 'false')
  })

  test(`keeps subnet resource addresses and next hops consistent through edits and history in ${mode}`, async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
    const vnet = topology.vnets[0]
    vnet.prefixes = ['10.30.0.0/24']
    vnet.subnets.forEach((subnet, index) => { subnet.prefix = `10.30.0.${index * 64}/26` })
    vnet.appliances = []
    for (const route of topology.udrTables.flatMap((table) => table.routes)) {
      if (route.nextHopIp === '10.0.1.4') route.nextHopIp = '10.30.0.68'
    }
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'subnet-addresses.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(topology)),
    })
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-fw-vnet-hub-weu'))
    await page.getByTestId('aznet-add-fw-vnet-hub-weu').click()
    await expect.poll(async () => (await saved()).vnets[0].appliances[0]?.privateIp).toBe('10.30.0.68')
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const subnet = page.getByTestId('aznet-subnet-prefix-sub-hub-fw')
    await revealInDisclosures(subnet)
    await subnet.fill('10.30.0.192/26')
    await expect.poll(async () => (await saved()).vnets[0].appliances[0].privateIp).toBe('10.30.0.196')
    expect((await saved()).udrTables.flatMap((table) => table.routes).filter((route) => route.nextHopType === 'VirtualAppliance')
      .every((route) => route.nextHopIp === '10.30.0.196')).toBe(true)
    await runWorkspaceHistory(page, 'Undo')
    await expect.poll(async () => (await saved()).vnets[0].appliances[0].privateIp).toBe('10.30.0.68')
    await runWorkspaceHistory(page, 'Redo')
    await expect.poll(async () => (await saved()).vnets[0].appliances[0].privateIp).toBe('10.30.0.196')
    await page.reload()
    await expect.poll(async () => (await saved()).vnets[0].appliances[0].privateIp).toBe('10.30.0.196')
  })
}

test('retains NVA subnet drafts through Japanese switching and rejects exhausted allocation without mutation', async ({ page }) => {
  const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
  topology.vnets[0].subnets.push({ id: 'full-subnet', name: 'Full subnet', prefix: '10.0.3.0/29',
    privateEndpoints: [4, 5, 6].map((host) => ({ id: `pe-${host}`, name: `PE ${host}`, serviceName: 'service', ipAddress: `10.0.3.${host}` })) })
  await loadTopology(page, topology)
  await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  await revealInDisclosures(page.getByTestId('aznet-add-nva-vnet-hub-weu'))
  await page.getByTestId('aznet-add-nva-vnet-hub-weu').click()
  const form = page.getByTestId('aznet-nva-creation')
  await form.getByLabel('NVA name', { exact: true }).fill('日本語 NVA')
  await form.getByLabel('NVA subnet', { exact: true }).selectOption('full-subnet')
  await openWorkspaceMenu(page, 'View')
  await page.getByRole('combobox', { name: 'Language / 言語', exact: true }).selectOption('ja')
  await page.keyboard.press('Escape')
  await expect(form.getByLabel('NVA 名', { exact: true })).toHaveValue('日本語 NVA')
  await expect(form.getByLabel('NVA サブネット', { exact: true })).toHaveValue('full-subnet')
  await form.getByRole('button', { name: 'NVA を作成', exact: true }).click()
  await expect(form.getByRole('alert')).toContainText('空き IPv4')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
  expect((await new AxeBuilder({ page }).include('[data-testid="aznet-nva-creation"]').analyze()).violations).toEqual([])
  await form.getByLabel('NVA サブネット', { exact: true }).selectOption('sub-hub-mgmt')
  await form.getByRole('button', { name: 'NVA を作成', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].appliances[1]?.name)).toBe('日本語 NVA')
})

test('rejects queued duplicate Firewalls while allocation tools load without losing the first creation', async ({ page }) => {
  const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
  topology.vnets[0].appliances = []
  let release!: () => void
  let requested = false
  const loading = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/src/azure-net/subnet-allocation.ts*', async (route) => {
    requested = true
    await loading
    await route.continue()
  })
  await loadTopology(page, topology)
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
  for (let index = 0; index < 2; index++) {
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'All VNet actions', exact: true }).click()
    const tools = await openWorkspaceTools(page, '+ Add Azure Firewall')
    await tools.getByRole('button', { name: /\+ Add Azure Firewall$/ }).click()
    await expect.poll(() => requested).toBe(true)
  }
  expect((await saved()).vnets[0].appliances).toHaveLength(0)
  release()
  await expect.poll(async () => (await saved()).vnets[0].appliances.map((app) => app.privateIp)).toEqual(['10.0.1.4'])
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await saved()).vnets[0].appliances).toHaveLength(0)
})

test('validates deferred CIDR drafts and renumbers modeled inventory on commit', async ({ page }) => {
  const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
  const vnet = topology.vnets[0], app = vnet.appliances[0]
  topology.inventory = {
    workloads: [{ id: 'router-vm', name: 'Router', nicIds: ['router-nic'], backingDeviceId: app.id }],
    nics: [{ id: 'router-nic', name: 'Router NIC', owner: { kind: 'vnet', id: vnet.id },
      ipConfigurations: [{ id: 'primary', name: 'Primary', subnetId: app.subnetId, privateIp: app.privateIp }] }],
    publicIps: [],
  }
  await loadTopology(page, topology)
  await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  const subnet = page.getByTestId(`aznet-subnet-prefix-${app.subnetId}`)
  await revealInDisclosures(subnet)
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
  await subnet.fill('invalid-draft')
  await expect(subnet).toHaveAttribute('aria-invalid', 'true')
  expect((await saved()).vnets[0].appliances[0].privateIp).toBe(app.privateIp)
  await subnet.fill('10.0.3.64/26')
  await expect(subnet).toHaveAttribute('aria-invalid', 'false')
  await subnet.blur()
  await expect.poll(async () => (await saved()).vnets[0].appliances[0].privateIp).toBe('10.0.3.68')
  expect((await saved()).inventory!.nics[0].ipConfigurations[0].privateIp).toBe('10.0.3.68')
})

test('offers explicit repair for stale imported subnet resource addresses', async ({ page }) => {
  const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
  topology.vnets[0].appliances[0].privateIp = '10.0.202.4'
  await loadTopology(page, topology)
  await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  await revealInDisclosures(page.getByRole('button', { name: 'Update resource addresses', exact: true, includeHidden: true }))
  await page.getByRole('button', { name: 'Update resource addresses', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].appliances[0].privateIp)).toBe('10.0.1.4')
  await expect(page.getByRole('button', { name: 'Update resource addresses', exact: true })).toHaveCount(0)
})

for (const mode of ['full']) {
  test(`hides internal VNet role labels while preserving imported roles in ${mode}`, async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES.find((sample) => sample.id === 'hub-spoke-firewall-udr')!.topology)
    await page.goto(`/?mode=${mode}`)
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'vnet-roles.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(topology)),
    })
    const diagram = page.getByTestId('aznet-diagram-svg')
    for (const vnet of topology.vnets) {
      const node = diagram.getByTestId(`aznet-select-vnet-${vnet.id}`)
      await expect(node).toContainText(vnet.name)
      await expect(node).toContainText(`${vnet.prefixes.join(', ')} · ${vnet.region}`)
      await expect(node.getByText(new RegExp(`^${vnet.role}$`, 'i'))).toHaveCount(0)
    }

    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    const exported = JSON.parse(readFileSync((await (await download).path())!, 'utf8')) as AzNetTopology
    expect(exported.vnets.map(({ id, role }) => ({ id, role }))).toEqual(
      topology.vnets.map(({ id, role }) => ({ id, role })),
    )
  })
}

test('authors Managed VNRA transit with original ownership, scoped inspection, history and JSON round trips', async ({ page }) => {
  test.slow()
  const topology = structuredClone(sampleDualHubVnraGlobalPeering)
  topology.udrTables.find((table) => table.id === 'rt-r1-vnra')!.region = topology.vnets[0].region
  topology.vnets[0].appliances = []
  topology.vnets[0].subnets = []
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('vnra-arranged')) return
    sessionStorage.setItem('vnra-arranged', '1')
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto('/?mode=full')
  await openNodeMenu(page, 'aznet-vnet-vnet-hub-r1')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  await revealInDisclosures(page.getByTestId('aznet-vnet-config-vnet-hub-r1').getByRole('button', { name: 'Add Managed VNRA', exact: true, includeHidden: true }))
  await page.getByTestId('aznet-vnet-config-vnet-hub-r1').getByRole('button', { name: 'Add Managed VNRA', exact: true }).click()
  const editor = page.getByTestId('aznet-vnra-editor')
  await expect(editor).toContainText('vnet-hub-r1')
  await expect(editor.getByLabel('Peer ASN', { exact: true })).toHaveCount(0)
  await editor.getByLabel('VNRA name', { exact: true }).fill('Authored transit')
  await editor.getByLabel('VNRA subnet prefix', { exact: true }).fill('10.10.2.0/24')
  await editor.getByLabel('VNRA private IPv4 address', { exact: true }).fill('10.10.3.4')
  await editor.getByRole('button', { name: 'Create Managed VNRA', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText('selected subnet')
  expect((await saved()).vnets[0].appliances).toHaveLength(0)
  await editor.getByLabel('VNRA private IPv4 address', { exact: true }).fill('10.10.2.4')
  await editor.getByRole('button', { name: 'Create Managed VNRA', exact: true }).click()
  await expect(editor.getByRole('heading', { name: 'Configure Managed VNRA', exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).include('[data-testid="aznet-vnra-editor"]').include('.network-device-chip').analyze()).violations).toEqual([])
  const app = (await saved()).vnets[0].appliances[0]
  expect(app.kind).toBe('vnra')
  expect((await saved()).vnetPeerings).toEqual(topology.vnetPeerings)
  expect((await saved()).udrTables).toEqual(topology.udrTables)
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(0)
  await runWorkspaceHistory(page, 'Redo')
  await expect.poll(async () => (await saved()).vnets[0].appliances[0]).toEqual(app)
  await page.reload()
  expect((await saved()).vnets[0].appliances[0]).toEqual(app)

  await openNodeMenu(page, 'aznet-vnet-vnet-hub-r1')
  await page.getByRole('menuitem', { name: 'Open VNet detail', exact: true }).click()
  const detail = page.getByTestId('network-detail-dialog')
  const device = detail.getByTestId('detail-vnra')
  await detail.getByRole('button', { name: 'Configuration and workload inventory', exact: true }).click()
  await detail.locator(`[data-configuration-subnet="${app.subnetId}"] > summary`).click()
  await expect(device).toContainText(app.id)
  await expect(device).toContainText('Authored transit')
  await device.getByRole('button', { name: 'Configure Managed VNRA', exact: true }).click()
  await expect(detail).toHaveCount(0)
  await editor.getByLabel('VNRA name', { exact: true }).fill('Renamed transit')
  await editor.getByRole('button', { name: 'Save Managed VNRA', exact: true }).click()
  await expect.poll(async () => (await saved()).vnets[0].appliances[0].name).toBe('Renamed transit')
  expect((await saved()).vnets[0].appliances[0].id).toBe(app.id)
  await openNodeMenu(page, 'aznet-vnet-vnet-hub-r1')
  await page.getByRole('menuitem', { name: 'Open VNet detail', exact: true }).click()
  await detail.getByRole('button', { name: 'Configuration and workload inventory', exact: true }).click()
  await detail.locator(`[data-configuration-subnet="${app.subnetId}"] > summary`).click()
  await device.getByRole('button', { name: 'Inspect Appliance Subnet Effective Routes', exact: true }).click()
  await expect(page.getByTestId('aznet-effective-route-table')).toBeVisible()
  await expect(page.getByTestId('aznet-editor-scope-banner')).toHaveCount(0)

  await openNodeMenu(page, `aznet-subnet-${app.subnetId}`)
  await page.getByRole('menuitem', { name: 'Associate Route Table', exact: true }).click()
  await page.getByRole('menuitem', { name: 'RT-WEU-VNRA-To-NEU', exact: true }).click()
  await expect.poll(async () => (await saved()).vnets[0].subnets.find((subnet) => subnet.id === app.subnetId)?.routeTableId).toBe('rt-r1-vnra')

  await openNodeMenu(page, 'aznet-subnet-sub-r1a-work')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-r1-a:sub-r1a-work')
  await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:vnet-spoke-r2-b:sub-r2b-work')
  await page.getByTestId('aznet-run-trace-btn').click()
  await page.getByText('All route evidence', { exact: true }).click()
  await expect(page.getByTestId('aznet-forward-hops')).toContainText('Renamed transit')
  await expect(page.getByTestId('aznet-forward-hops')).toContainText('VNRA-Hub-NEU')
  await expect(page.getByTestId('aznet-reverse-hops')).toContainText('Renamed transit')
  await expect(page.getByTestId('aznet-forward-hops').locator('.delivered')).toHaveCount(1)
  await expect(page.getByTestId('aznet-reverse-hops').locator('.delivered')).toHaveCount(1)
  await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()

  const download = page.waitForEvent('download')
  await downloadTopologyCopy(page)
  const file = (await (await download).path())!
  const exported = JSON.parse(readFileSync(file, 'utf8')) as AzNetTopology
  expect(exported.vnets[0].appliances[0]).toEqual((await saved()).vnets[0].appliances[0])
  await page.getByTestId(`aznet-chip-${app.id}`).focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: /NIC IP Forwarding/ })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Remove Appliance', exact: true }).click()
  await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(0)
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await saved()).vnets[0].appliances[0].id).toBe(app.id)
  await runWorkspaceHistory(page, 'Redo')
  await expect.poll(async () => (await saved()).vnets[0].appliances.length).toBe(0)
  await page.locator('input[type=file]').first().setInputFiles(file)
  await expect.poll(async () => (await saved()).vnets[0].appliances[0]?.id).toBe(app.id)
})

test('edits Managed VNRA in Japanese using keyboard submission without exposing BGP settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
  await loadTopology(page, structuredClone(sampleDualHubVnraGlobalPeering))
  await page.getByTestId('aznet-chip-app-vnra-r1').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: /アプライアンス.*構成|Configure Appliance/ }).click()
  const editor = page.getByTestId('aznet-vnra-editor')
  await expect(editor.getByRole('heading', { name: 'マネージド VNRA を構成', exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).include('[data-testid="aznet-vnra-editor"]').include('.network-device-chip').analyze()).violations).toEqual([])
  await expect(editor.locator('input[name="asn"]')).toHaveCount(0)
  await editor.getByLabel('VNRA 名', { exact: true }).fill('日本語 VNRA')
  await editor.getByLabel('VNRA プライベート IPv4 アドレス', { exact: true }).fill('10.10.2.3')
  await page.keyboard.press('Enter')
  await expect(editor.getByRole('alert')).toContainText('最初の 4 個')
  await editor.getByLabel('VNRA プライベート IPv4 アドレス', { exact: true }).fill('10.10.2.4')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].appliances[0].name)).toBe('日本語 VNRA')
})

test('resumable routing checks retain pair coverage, cancel honestly and invalidate edited topology', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.sites = Array.from({ length: 22 }, (_, i) => ({
    id: `site-${i}`, name: `Site ${i}`, asn: 65000 + i, prefixes: [`10.${i}.0.0/24`],
  }))
  await loadTopology(page, topology)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  const status = page.getByTestId('aznet-routing-check-status')
  await expect(status).toContainText('Checked 200 of 231')
  await expect(status).toContainText('31 representative pairs remain unassessed.')
  await status.getByRole('button', { name: 'Cancel analysis', exact: true }).click()
  await expect(status).toContainText('Analysis cancelled')
  await expect(status.getByRole('button', { name: 'Continue analysis', exact: true })).toHaveCount(0)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(status).toContainText('Checked 200 of 231')
  await page.getByTestId('aznet-continue-routing-check').click()
  await expect(status).toContainText('Checked 231 of 231')
  await expect(status).toContainText('0 representative pairs remain unassessed.')
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(page.getByTestId('aznet-continue-routing-check')).toBeVisible()
  await openNodeMenu(page, 'aznet-site-site-21')
  await page.getByRole('menuitem', { name: 'Delete On-Premises Site', exact: true }).click()
  await expect(status).toContainText('Checked 200 of 210')
  await expect(status).not.toContainText('231')
  await page.getByTestId('aznet-continue-routing-check').click()
  await expect(status).toContainText('Checked 210 of 210')
})

test.describe('AzNet bounded workspace and durable gestures', () => {
  const storageKey = 'aznet-visual-topology:v1'
  const stored = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).topology as AzNetTopology, storageKey)
  const instrument = async (page: Page) => page.addInitScript(() => {
    window.__AZNET_METRICS__ = { counts: {}, durations: {} }
  })
  const counts = (page: Page) => page.evaluate(() => ({ ...window.__AZNET_METRICS__!.counts }))

  test('preserves unreadable originals through edits and exports until recovery is acknowledged', async ({ page }) => {
    const raw = '{"topology":{"version":2,"vnets":[null]}}'
    await page.addInitScript(({ key, raw }) => {
      if (!sessionStorage.getItem('seeded-recovery')) {
        localStorage.setItem(key, raw)
        sessionStorage.setItem('seeded-recovery', 'yes')
      }
    }, { key: storageKey, raw })
    await page.goto('/?mode=full')
    await expect(page.getByTestId('aznet-recovery-notice')).toContainText('Originals have not been overwritten')
    await page.getByTestId('aznet-add-vnet-btn').click()
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(raw)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export original browser workspace', exact: true }).click()
    expect((await download).suggestedFilename()).toBe('aznet-recovery-0.json')
    await page.getByRole('button', { name: 'Acknowledge recovery and enable saving' }).click()
    await expect.poll(async () => (await stored(page)).vnets.length).toBe(1)
    await page.reload()
    await expect(page.getByTestId('aznet-vnet-vnet-custom-1')).toBeVisible()
    await expect(page.getByTestId('aznet-recovery-notice')).toHaveCount(0)
  })

  test('reports rejected imports and quota failure while preserving the active design and export', async ({ page }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await waitForWorkspaceSample(page, 'azure-net', 'hub-spoke-firewall-udr')
    const retained = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await page.evaluate(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('network-simulator:workspace-tab:v1:') && key.endsWith(':topology')) throw new DOMException('Test quota exhausted', 'QuotaExceededError')
        return set.call(this, key, value)
      }
    })
    await page.getByTestId('aznet-add-vnet-btn').click()
    await expect(page.getByTestId('aznet-save-error')).toHaveCount(0)
    await expect(page.locator('.document-artifact-details > summary')).toHaveText('Not saved')
    await expect(page.locator('.document-artifact-details > summary')).toHaveAttribute('title', /Profile recovery unavailable/)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(retained)
    const node = page.getByTestId('aznet-vnet-vnet-hub-weu')
    const input = page.locator('input[type=file]').first()
    for (const body of ['null', '{"version":2,"kind":"azure-network-topology","name":"Broken","vnets":[]}']) {
      await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(body) })
      await expect(page.locator('.workspace-import-notice')).toContainText('Import rejected')
      await expect(node).toBeVisible()
      await expect.poll(async () => {
        const header = (await page.locator('header.aznet-topbar').boundingBox())!
        return (await page.locator('.workspace-tools-panel').boundingBox())!.y - (header.y + header.height)
      }).toBeGreaterThanOrEqual(0)
    }
    const download = page.waitForEvent('download')
    await downloadTopologyCopy(page)
    expect((await download).suggestedFilename()).toMatch(/\.json$/)
  })

  test('deprecates embedded snapshot generation and preserves the workspace without uploading', async ({ page }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    const uploads: string[] = []
    page.on('request', (request) => { if (!['GET', 'HEAD'].includes(request.method())) uploads.push(request.url()) })
    await openWorkspaceMenu(page, 'File')
    await page.getByTestId('aznet-share-url-btn').click()
    await expect(page.getByTestId('aznet-share-url-btn')).toHaveText('Share cloud save')
    await expect(page.getByTestId('aznet-share-url-btn')).toHaveAttribute('title', /revocable 30-day link/)
    await expect(page.getByTestId('aznet-workspace-notice')).toContainText('Unsaved edits are not shared')
    expect(new URL(page.url()).hash).toBe('')
    await page.getByTestId('aznet-add-vnet-btn').click()
    const added = page.locator('[data-testid^="aznet-vnet-vnet-custom-"]')
    await expect(added).toHaveCount(1)
    await page.reload()
    await expect(added).toHaveCount(1)
    await page.goto('/?mode=full&sample=ars-sdwan-nva-coexistence')
    await expect(page.getByTestId(`aznet-vnet-${AZURE_NET_SAMPLES[1].topology.vnets[0].id}`)).toBeVisible()
    expect(uploads).toEqual([])
  })

  test('cancels preview on pointercancel, lost capture and Escape; keyboard moves remain undoable', async ({ page }) => {
    await instrument(page)
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await openWorkspaceMenu(page, 'View')
    await page.getByRole('checkbox', { name: 'Show selection actions', exact: true }).uncheck()
    await page.keyboard.press('Escape')
    const node = page.getByTestId('aznet-vnet-vnet-spoke-app')
    const frame = node.locator('.network-node-frame')
    const original = { x: await frame.getAttribute('x'), y: await frame.getAttribute('y') }
    const start = await counts(page)
    for (const cancel of ['pointercancel', 'lostpointercapture', 'Escape']) {
      const box = (await frame.boundingBox())!
      await page.mouse.move(box.x + 30, box.y + 15)
      await page.mouse.down()
      await page.mouse.move(box.x + 75, box.y + 35, { steps: 4 })
      await expect(frame).not.toHaveAttribute('x', original.x!)
      if (cancel === 'Escape') await page.keyboard.press('Escape')
      else await frame.dispatchEvent(cancel, { pointerId: 1 })
      await page.mouse.up()
      await expect(frame).toHaveAttribute('x', original.x!)
      await expect(frame).toHaveAttribute('y', original.y!)
    }
    expect((await counts(page)).commit ?? 0).toBe(start.commit ?? 0)
    expect((await counts(page)).simulation).toBe(start.simulation)
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
    await page.getByTestId('aznet-select-vnet-vnet-spoke-app').focus()
    await page.keyboard.press('ArrowRight')
    await expect(frame).toHaveAttribute('x', String(Number(original.x) + 5))
    await page.keyboard.press('Shift+ArrowDown')
    await expect(frame).toHaveAttribute('y', String(Number(original.y) + 20))
    await runWorkspaceHistory(page, 'Undo')
    await expect(frame).toHaveAttribute('y', original.y!)
    await expect(frame).toHaveAttribute('x', String(Number(original.x) + 5))
    await runWorkspaceHistory(page, 'Undo')
    await expect(frame).toHaveAttribute('x', original.x!)
    expect((await counts(page)).simulation).toBe(start.simulation)
    await page.getByRole('combobox', { name: 'Canvas zoom', exact: true }).selectOption('1.25')
    await openWorkspaceMenu(page, 'View')
    await page.getByRole('combobox', { name: 'Connection style', exact: true }).selectOption('straight')
    await page.keyboard.press('Escape')
    await node.click({ position: { x: 30, y: 15 } })
    expect((await counts(page)).simulation).toBe(start.simulation)
  })

  test('moves parallel ER links and policy anchors live without losing link identity', async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES[0].topology)
    const site = topology.sites[0]
    const circuit = topology.erLinks.find((link) => link.targetKind === 'site' && link.targetId === site.id)!
    topology.erLinks.push({ ...circuit, id: 'parallel-circuit', name: 'Parallel circuit' })
    topology.routeMaps = [{ id: 'site-policy', name: 'Site policy', siteId: site.id, rules: [{
      id: 'rule', prefixes: [], match: 'equals', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate',
    }] }]
    site.routeMapAssignments = [{ connectionId: circuit.id, inboundMapId: 'site-policy' }]
    await instrument(page)
    await loadTopology(page, topology)
    const node = page.getByTestId(`aznet-site-${site.id}`)
    const marker = page.locator(`.policy-marker[data-router-id="${site.id}"][data-connection-id="${circuit.id}"]`)
    const anchorBefore = await marker.getAttribute('transform')
    const links = [page.getByTestId(`aznet-erlink-${circuit.id}`).locator('path').first(), page.getByTestId('aznet-erlink-parallel-circuit').locator('path').first()]
    const beforePaths = await Promise.all(links.map((link) => link.getAttribute('d')))
    expect(beforePaths[0]).not.toBe(beforePaths[1])
    const before = await counts(page)
    const box = (await node.boundingBox())!
    await page.mouse.move(box.x + 20, box.y + 15)
    await page.mouse.down()
    await page.mouse.move(box.x + 80, box.y + 35, { steps: 4 })
    await expect(marker).not.toHaveAttribute('transform', anchorBefore!)
    const afterPaths = await Promise.all(links.map((link) => link.getAttribute('d')))
    expect(afterPaths[0]).not.toBe(beforePaths[0])
    expect(afterPaths[1]).not.toBe(beforePaths[1])
    expect(afterPaths[0]).not.toBe(afterPaths[1])
    expect(await counts(page)).toEqual(before)
    await page.mouse.up()
    expect((await counts(page)).commit).toBe((before.commit ?? 0) + 1)
  })

  test('keeps active routing and traces cached for presentation edits but refreshes names and invalidates region edits', async ({ page }) => {
    await instrument(page)
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await openWorkspaceMenu(page, 'Checks')
    await page.getByTestId('aznet-check-routing-btn').click()
    await expect(page.getByTestId('aznet-routing-check-status')).toBeVisible()
    await page.getByText('Failure-domain resilience analysis (N-1)', { exact: true }).click()
    await page.getByRole('button', { name: 'Analyze N-1 resilience', exact: true }).click()
    await expect(page.getByTestId('resilience-results')).toBeVisible()
    await openNodeMenu(page, 'aznet-subnet-sub-data-db')
    await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-data:sub-data-db')
    await page.getByTestId('aznet-trace-dest-select').selectOption('site:site-munich-hq:172.16.10.0/24')
    await page.getByTestId('aznet-run-trace-btn').click()
    await page.getByText('All route evidence', { exact: true }).click()
    await expect(page.getByTestId('aznet-forward-hops')).toContainText('VNet-Spoke-Data')
    await openNodeMenu(page, 'aznet-vnet-vnet-spoke-data')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const before = await counts(page)
    await revealInDisclosures(page.getByRole('textbox', { name: 'VNet name VNet-Spoke-Data', exact: true, includeHidden: true }))
    await page.getByRole('textbox', { name: 'VNet name VNet-Spoke-Data', exact: true }).fill('Renamed data workload')
    await revealInDisclosures(page.getByTestId('aznet-node-label-input-vnet-spoke-data'))
    await page.getByTestId('aznet-node-label-input-vnet-spoke-data').fill('Display only label')
    const renamed = await counts(page)
    for (const kind of ['simulation', 'connectivity', 'trace', 'diagnostics', 'resilience']) expect(renamed[kind]).toBe(before[kind])
    await expect(page.getByTestId('resilience-results')).toBeVisible()
    await page.getByTestId('aznet-select-vnet-vnet-spoke-data').focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('resilience-results')).toBeVisible()
    await runWorkspaceHistory(page, 'Undo')
    await expect(page.getByTestId('resilience-results')).toBeVisible()
    expect((await counts(page)).resilience).toBe(before.resilience)
    await page.getByTestId('aznet-tab-tracer').click()
    await page.getByTestId('aznet-run-trace-btn').click()
    await page.getByText('All route evidence', { exact: true }).click()
    await expect(page.getByTestId('aznet-forward-hops')).toContainText('Renamed data workload')
    await expect(page.getByTestId('aznet-forward-hops')).not.toContainText('VNet-Spoke-Data')
    await page.getByTestId('aznet-tab-diagnostics').click()
    await expect(page.getByTestId('aznet-diagnostics-panel')).toContainText('Renamed data workload')
    await openWorkspaceMenu(page, 'File')
    await page.getByTestId('workspace-azure-button').click()
    await expect(page.getByTestId('aznet-bicep-code')).toContainText('Renamed data workload')
    await page.getByRole('button', { name: 'Close Azure & Bicep', exact: true }).click()
    await openNodeMenu(page, 'aznet-vnet-vnet-spoke-data')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const subnets = page.locator('.aznet-inspector-window summary').filter({ hasText: 'Subnet configuration' }).first()
    if (await subnets.count() && await subnets.locator('..').getAttribute('open') === null) await subnets.click()
    const beforeDissociation = await counts(page)
    for (const association of await page.getByTestId(/^aznet-subnet-rt-select-/).all()) {
      await association.selectOption('')
    }
    await expect.poll(async () => (await counts(page)).simulation).toBeGreaterThan(beforeDissociation.simulation)
    const beforeRegion = await counts(page)
    await revealInDisclosures(page.getByTestId('aznet-vnet-region-vnet-spoke-data'))
    await page.getByTestId('aznet-vnet-region-vnet-spoke-data').selectOption('East US')
    await expect.poll(async () => (await counts(page)).simulation).toBeGreaterThan(beforeRegion.simulation)
    await expect.poll(async () => (await counts(page)).connectivity).toBeGreaterThan(beforeRegion.connectivity)
  })

  for (const [mode, size, prefixCount] of [['full', 21, 100], ['full', 61, 500]] as const) {
    test(`benchmarks ${size}-VNet/${prefixCount}-prefix ${mode} drag with live geometry and one durable undo step`, async ({ page }, testInfo) => {
      test.setTimeout(120_000)
      const topology = structuredClone(AZURE_NET_SAMPLES[0].topology)
      const template = topology.vnets[1]
      topology.vnets = [topology.vnets[0], ...Array.from({ length: size - 1 }, (_, index) => ({
        ...structuredClone(template), id: `bench-vnet-${index}`, name: `Benchmark spoke ${index}`,
        prefixes: [`10.${index + 20}.0.0/16`], x: index === 0 ? 80 : 1600 + index * 320, y: 45,
        subnets: [{ id: `bench-subnet-${index}`, name: 'workload', prefix: `10.${index + 20}.1.0/24` }],
      }))]
      const peering = topology.vnetPeerings.find((p) => p.vnetAId === topology.vnets[0].id)!
      topology.vnetPeerings = topology.vnets.slice(1).map((vnet, index) => ({
        ...structuredClone(peering), id: `bench-peer-${index}`, vnetAId: topology.vnets[0].id, vnetBId: vnet.id,
      }))
      topology.sites = [topology.sites[0]]
      topology.sites[0].prefixes = Array.from({ length: prefixCount }, (_, index) => `172.${16 + Math.floor(index / 256)}.${index % 256}.0/24`)
      topology.erLinks = topology.erLinks.filter((l) => l.targetKind !== 'site' || l.targetId === topology.sites[0].id)
      topology.vpnConnections = topology.vpnConnections.filter((l) => l.siteId === topology.sites[0].id)
      topology.siteLinks = []
      await instrument(page)
      await page.addInitScript((value) => {
        if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ topology: value }))
      }, topology)
      await page.goto(`/?mode=${mode}`)
      await page.getByTitle('Workspace controls', { exact: true }).click()
      await openWorkspaceMenu(page, 'Checks')
      await page.getByTestId('aznet-check-routing-btn').click()
      await expect(page.getByTestId('aznet-routing-check-status')).toBeVisible({ timeout: 30_000 })
      const node = page.getByTestId('aznet-vnet-bench-vnet-0')
      const frame = node.locator('.network-node-frame')
      const originalX = await frame.getAttribute('x')
      const originalY = await frame.getAttribute('y')
      const edge = page.getByTestId('aznet-peering-bench-peer-0').locator('path').first()
      const edgeBefore = await edge.getAttribute('d')
      const before = await counts(page)
      await page.evaluate(() => {
        window.__AZNET_METRICS__!.durations.pointerToPaint = []
        document.querySelector('[data-testid="aznet-diagram-svg"]')!.addEventListener('pointermove', (event) => {
          if (!(event as PointerEvent).buttons) return
          const start = performance.now()
          requestAnimationFrame(() => requestAnimationFrame(() => {
            window.__AZNET_METRICS__!.durations.pointerToPaint.push(performance.now() - start)
          }))
        })
      })
      const box = (await frame.boundingBox())!
      await page.mouse.move(box.x + Math.min(30, box.width / 2), box.y + Math.min(15, box.height / 4))
      await page.mouse.down()
      await page.mouse.move(box.x + 135, box.y + 65, { steps: 16 })
      await expect(frame).not.toHaveAttribute('x', originalX!)
      await expect(edge).not.toHaveAttribute('d', edgeBefore!)
      const previewCounts = await counts(page)
      expect(previewCounts).toEqual(before)
      expect((await stored(page)).vnets[1].x).toBe(80)
      await page.mouse.up()
      await expect.poll(async () => (await counts(page)).commit).toBe((before.commit ?? 0) + 1)
      const after = await counts(page)
      expect(after.simulation).toBe(before.simulation)
      expect(after.connectivity).toBe(before.connectivity)
      expect(after.diagnostics).toBe(before.diagnostics)
      expect(after.persist).toBe(before.persist + 1)
      const x = await frame.getAttribute('x')
      await runWorkspaceHistory(page, 'Undo')
      await expect(frame).toHaveAttribute('x', originalX!)
      await expect(frame).toHaveAttribute('y', originalY!)
      await expect(edge).toHaveAttribute('d', edgeBefore!)
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
      await runWorkspaceHistory(page, 'Redo')
      await expect(frame).toHaveAttribute('x', x!)
      const gestureEvidence = await page.evaluate(() => window.__AZNET_METRICS__)
      await page.reload()
      await expect(frame).toHaveAttribute('x', x!)
      const evidence = await page.evaluate(() => window.__AZNET_METRICS__)
      // Reload resets counters, so record the actual gesture counters separately.
      const report = { size, prefixCount, before, previewCounts, after, gesture: gestureEvidence, reload: evidence }
      await testInfo.attach('interaction-benchmark', { body: JSON.stringify(report, null, 2), contentType: 'application/json' })
      console.log('AZNET_BENCHMARK', JSON.stringify(report))
    })
  }
})

test.describe('AzNetSim native workspace compatibility', () => {

  for (const mode of ['full']) {
    test(`keeps the sample selector in a bounded Learn menu without reducing canvas area in ${mode}`, async ({ page }) => {
      await page.goto(`/?mode=${mode}&sample=hub-spoke-firewall-udr`)
      const selector = page.getByTestId('aznet-sample-select')
      await expect(selector).toHaveValue('hub-spoke-firewall-udr')
      await expect(selector).toHaveAttribute('title', (await selector.locator('option:checked').textContent())!.trim())
      await page.evaluate(() => document.fonts.ready)
      const header = page.locator('.aznet-topbar')
      const canvas = page.locator('.aznet-canvas-shell')
      for (const width of [1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        await openWorkspaceActions(page)
        const initialHeader = (await header.boundingBox())!.height
        const initialCanvas = (await canvas.boundingBox())!.height
        await openWorkspaceMenu(page, 'Learn')
        await expect(selector).toBeVisible()
        await selector.evaluate((element) => { element.style.width = '100%' })
        expect((await header.boundingBox())!.height).toBe(initialHeader)
        expect((await canvas.boundingBox())!.height).toBe(initialCanvas)
        await selector.evaluate((element) => { element.style.removeProperty('width') })
        const bounds = (await selector.boundingBox())!
        expect(bounds.x).toBeGreaterThanOrEqual(0)
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
        expect((await canvas.boundingBox())!.height).toBe(initialCanvas)
        await page.keyboard.press('Escape')
      }
      await page.setViewportSize({ width: 360, height: 900 })
      await openWorkspaceMenu(page, 'Learn')
      const bounds = (await selector.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(360)
      await selector.selectOption('')
      await expect(selector).toHaveValue('')
      await expect(selector).toHaveAttribute('title', 'No sample loaded (Custom / Blank)')
    })

    test(`edits ER peering locations independently of node names in ${mode}`, async ({ page }) => {
      const topology = structuredClone(AZURE_NET_SAMPLES[0].topology)
      const location = topology.erLocations[0]
      location.name = 'Core circuit'
      location.peeringLocation = 'Amsterdam'
      await page.addInitScript((value) => {
        if (!localStorage.getItem('aznet-visual-topology:v1')) {
          localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
        }
      }, topology)
      await page.goto(`/?mode=${mode}`)
      await openWorkspaceTools(page, 'ER location')
      await expect(page.getByTestId('aznet-add-erloc-btn')).toHaveText('+ ER location')
      await expect(page.getByTestId(`aznet-erloc-${location.id}`)).not.toContainText('MSEE')
      const configure = async () => {
        await openNodeMenu(page, `aznet-erloc-${location.id}`)
        await page.getByRole('menuitem', { name: 'Configure ER Location & Labels', exact: true }).click()
        await revealInDisclosures(page.getByTestId(`aznet-erloc-peering-location-${location.id}`))
      }
      await configure()
      const selector = page.getByRole('combobox', { name: 'ER peering location Core circuit', exact: true })
      await expect(selector).toHaveValue('Amsterdam')
      await selector.selectOption('Paris')
      await page.getByRole('textbox', { name: 'ER Location name Core circuit', exact: true }).fill('Renamed core circuit')
      const renamedSelector = page.getByRole('combobox', { name: 'ER peering location Renamed core circuit', exact: true })
      await expect(renamedSelector).toHaveValue('Paris')
      await page.getByTestId(`aznet-erloc-info-btn-${location.id}`).click()
      await expect(page.getByTestId('er-location-detail-name')).toHaveText('Paris')
      await page.getByTestId('close-er-location-info-modal').click()
      await page.reload()
      await configure()
      await expect(renamedSelector).toHaveValue('Paris')
      await expect(page.getByRole('textbox', { name: 'ER Location name Renamed core circuit', exact: true })).toHaveValue('Renamed core circuit')
    })
  }

  test('preserves legacy inferred and unknown ER locations until a catalog location is selected', async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES[0].topology)
    const location = topology.erLocations[0]
    location.name = 'Amsterdam'
    delete location.peeringLocation
    topology.erLocations.push({ id: 'legacy-er', name: 'Imported circuit', peeringLocation: 'Unknown facility', globalReachEnabled: false })
    await loadTopology(page, topology)
    await openNodeMenu(page, `aznet-erloc-${location.id}`)
    await page.getByRole('menuitem', { name: 'Configure ER Location & Labels', exact: true }).click()
    await revealInDisclosures(page.getByTestId(`aznet-erloc-peering-location-${location.id}`))
    await expect(page.getByTestId(`aznet-erloc-peering-location-${location.id}`)).toHaveValue('Amsterdam')
    await page.getByRole('textbox', { name: 'ER Location name Amsterdam', exact: true }).fill('Renamed legacy circuit')
    await expect(page.getByTestId(`aznet-erloc-peering-location-${location.id}`)).toHaveValue('Amsterdam')
    await page.getByRole('button', { name: 'Close Configure selected object', exact: true }).click()

    await openNodeMenu(page, 'aznet-erloc-legacy-er')
    await page.getByRole('menuitem', { name: 'Configure ER Location & Labels', exact: true }).click()
    const selector = page.getByTestId('aznet-erloc-peering-location-legacy-er')
    await revealInDisclosures(selector)
    await expect(selector).toHaveValue('')
    await expect(selector.locator('option:checked')).toHaveText('Unknown location: Unknown facility')
    await selector.selectOption('London')
    await expect(selector).toHaveValue('London')
    await expect(page.getByRole('textbox', { name: 'ER Location name Imported circuit', exact: true })).toHaveValue('Imported circuit')

    await page.getByRole('button', { name: 'Close Configure selected object', exact: true }).click()
    await openWorkspaceTools(page, '+ ER Loc')
    await page.getByTestId('aznet-add-erloc-btn').click()
    await openNodeMenu(page, `aznet-erloc-erloc-custom-${topology.erLocations.length + 1}`)
    await page.getByRole('menuitem', { name: 'Configure ER Location & Labels', exact: true }).click()
    const newSelector = page.getByRole('combobox', { name: /ER peering location ER-Location-/, includeHidden: true })
    await revealInDisclosures(newSelector)
    await expect(newSelector).toHaveValue('')
    await expect(newSelector.locator('option:checked')).toHaveText('Select ER peering location')
    await newSelector.selectOption('Stockholm')
    await expect(newSelector).toHaveValue('Stockholm')
  })

  test('native startup preserves workspace selection and unrelated URL state', async ({ page }) => {
    for (const mode of ['full']) {
      await page.goto(`/?mode=${mode}&keep=mode-test#retained`)
      const root = page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')
      await expect(root).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Azure Network Simulator', exact: true })).toBeVisible()
      await expect(page).toHaveTitle('Azure Network Simulator (AzNetSim)')
      await expect(page.getByTestId('unified-mode-pill')).toHaveCount(0)
      await openWorkspaceMenu(page, 'View')
      await page.locator('header [data-language-selector]').selectOption('ja')
      await page.keyboard.press('Escape')
      await expect(page).toHaveTitle('Azure ネットワーク シミュレーター (AzNetSim)')
      await openWorkspaceMenu(page, 'View')
      await page.locator('header [data-language-selector]').selectOption('en')
      await page.keyboard.press('Escape')
      await page.reload()
      await expect(root).toBeVisible()
      await expect(page.getByTestId('simulator-mode-switch')).toHaveCount(0)
      const url = new URL(page.url())
      expect(url.searchParams.get('mode')).toBeNull()
      expect(url.searchParams.get('keep')).toBe('mode-test')
      expect(url.hash).toBe('#retained')
    }
  })

  test('renders compound VNet diagram, Subnet Effective Routes, Symmetry Tracer, and Auto-Fix Diagnostics', async ({
    page,
  }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')

    await expect(page.getByRole('heading', { name: 'Azure Network Simulator' })).toBeVisible()
    await expect(page).toHaveTitle('Azure Network Simulator (AzNetSim)')
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon-aznet.svg')
    await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
    await expect(page.getByTestId('aznet-vnet-vnet-hub-weu')).toBeVisible()

    // Click Spoke-Data subnet and verify Private Endpoint /32 LPM override in Effective Route Table
    await inspectSubnet(page, 'sub-data-db')
    await page.getByTestId('aznet-lpm-input').fill('10.2.2.15')
    await expect(page.getByTestId('aznet-effective-route-table')).toContainText('InterfaceEndpoint')

    // Switch to Path & Symmetry Tracer and inspect asymmetric firewall bypass between Spoke-Data and Munich Core DC
    await page.getByTestId('aznet-tab-tracer').click()
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-data:sub-data-db')
    await page.getByTestId('aznet-trace-dest-select').selectOption('site:site-munich-hq:172.16.10.0/24')
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Asymmetric')

    // Switch to Root-Cause Diagnostics and click Auto-Fix for GatewaySubnet missing UDR
    await page.getByTestId('aznet-tab-diagnostics').click()
    const gwFinding = page.getByTestId('aznet-finding-gateway-subnet-missing-udr')
    await expect(gwFinding).toBeVisible()
    await page.getByTestId('aznet-autofix-gateway-subnet-missing-udr').click()

    // Verify that after Auto-Fix, the GatewaySubnet missing UDR finding is gone and symmetry is restored
    await expect(gwFinding).toHaveCount(0)
    await page.getByTestId('aznet-tab-tracer').click()
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric')

    // Switch to Sample 2 (Azure Route Server + SD-WAN NVA)
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-sample-select').selectOption('ars-sdwan-nva-coexistence')
    await waitForWorkspaceSample(page, 'azure-net', 'ars-sdwan-nva-coexistence')
    await openWorkspaceMenu(page, 'Checks')
    await page.getByRole('button', { name: /^Advanced checks/ }).click()
    await expect(page.getByTestId('aznet-finding-bgp-routes-suppressed')).toBeVisible()

    // Load the all-features stress case from the secondary validation collection.
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    await expect(page.getByTestId('aznet-sample-gallery-modal')).toBeVisible()
    await page.getByTestId('aznet-sample-gallery-modal').getByRole('combobox', { name: 'Collection', exact: true }).selectOption('validation')
    await expect(page.getByTestId('aznet-gallery-card-uc9-expressroute-hairpin-two-vnets')).toBeVisible()
    await page.getByTestId('aznet-gallery-load-enterprise-vnet-all-features-showcase').click()
    await expect(page.getByTestId('aznet-sample-gallery-modal')).toHaveCount(0)
    await expect(page.getByTestId('aznet-vnet-vnet-hub-neu')).toBeVisible()
    const designs = page.getByRole('tablist', { name: 'Designs', exact: true }).getByRole('tab')
    await expect(designs).toHaveCount(3)
    await designs.first().click()
    await expect(page.getByTestId('aznet-vnet-vnet-hub-weu')).toBeVisible()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric')
  })

  test('supports all samples without mode restrictions, URL hash sharing, Internet tracing and native label compatibility', async ({
    page,
  }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')

    await expect(page.getByTestId('simulator-mode-switch')).toHaveCount(0)
    await openWorkspaceMenu(page, 'Learn')
    await expect(page.getByTestId('aznet-sample-select')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('aznet-sample-select').locator('option[value="hybrid-vwan-and-hub-spoke"]')).toHaveText('Hybrid Virtual WAN Secured Hub + Classic Hub-and-Spoke')

    // 2. Public Internet endpoint in Path Tracer + Subnet Default Outbound Access toggle
    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-app:sub-app-web')
    await page.getByTestId('aznet-trace-dest-select').selectOption('internet:20.50.60.70')
    await page.getByTestId('aznet-run-trace-btn').click()
    await page.getByText('All route evidence', { exact: true }).click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toBeVisible()

    // 3. Active trace route highlighting (FWD / RET badges) in Effective Route Table
    await page.getByTestId('aznet-tab-routes').click()
    await page.getByTestId('aznet-subnet-selector').selectOption('sub-app-web')
    await expect(page.getByTestId('aznet-route-trace-badge-fwd').first()).toBeVisible()

    // Sharing now requires an explicit confirmed cloud save, never an embedded snapshot.
    await openWorkspaceMenu(page, 'File')
    await page.getByTestId('aznet-share-url-btn').click()
    await expect(page.getByTestId('aznet-workspace-notice')).toContainText('Unsaved edits are not shared')
    expect(new URL(page.url()).hash).not.toContain('s=')

    // 5. Optional diagram node labels in AzNet Configure tab & vWAN mode (#47 scoped to selected node)
    await openNodeMenu(page, 'aznet-vnet-vnet-hub-weu')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    const hubLabelInput = page.getByTestId('aznet-node-label-input-vnet-hub-weu')
    await revealInDisclosures(hubLabelInput)
    await expect(hubLabelInput).toBeVisible()
    await hubLabelInput.fill('Transit Inspection Hub')
    await expect(page.getByTestId('aznet-node-label-vnet-hub-weu')).toContainText('Transit Inspection Hub')

    await page.getByRole('button', { name: 'Close Configure selected object', exact: true }).click()
  })

  test('supports shared workspace access, context menus, compact popovers, VNet element controls and site deletion', async ({
    page,
  }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')

    await expect(page.getByTestId('aznet-app')).toBeVisible()
    await openWorkspaceMenu(page, 'File')
    await page.getByTestId('workspace-library-open').click()
    await expect(page.getByRole('dialog', { name: 'Workspace', exact: true })).toContainText('Open topologies in separate tabs')
    await page.getByRole('dialog', { name: 'Workspace', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()

    await expect(page.getByTestId('aznet-subnet-sub-app-web')).not.toContainText('GWroutes:OFF')
    await expect(page.getByTestId('aznet-subnet-rt-badge-sub-app-web')).toContainText('RT-Spokes')

    // #41: Hover over Route Table badge on sub-app-web to open Route Table popover
    await page.getByTestId('aznet-subnet-rt-badge-sub-app-web').hover()
    const rtHoverCard = page.getByTestId('aznet-rt-hover-card')
    await expect(rtHoverCard).toBeVisible()
    await expect(rtHoverCard).toContainText('Propagate Gateway Routes (GWroutes)')
    await page.mouse.move(10, 10)
    await expect(rtHoverCard).toHaveCount(0)

    // #38: Hover peering pill on canvas to open VNet Peering interactive popover
    await page.getByTestId('aznet-peering-pill-peer-hub-app').hover({ force: true })
    const peerHoverCard = page.getByTestId('aznet-peering-hover-card')
    await expect(peerHoverCard).toBeVisible()
    await expect(peerHoverCard).toContainText('Allow GW Transit')
    await page.mouse.move(10, 10)
    await expect(peerHoverCard).toHaveCount(0)

    // #36: Right-click VNet node to open contextual menu
    await page.getByTestId('aznet-select-vnet-vnet-spoke-app').locator('rect').nth(1).click({ button: 'right' })
    const ctxMenu = page.getByRole('menu').first()
    await expect(ctxMenu).toBeVisible()
    await expect(ctxMenu.getByRole('menuitem', { name: /Configure VNet/i })).toBeVisible()
    await ctxMenu.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-add-fw-vnet-spoke-app'))
    await page.getByTestId('aznet-add-fw-vnet-spoke-app').click()

    // #39: Verify Azure Firewall was added to VNet-Spoke-App via context menu
    await expect(page.getByTestId('aznet-chip-vnet-spoke-app-azfw-1')).toBeVisible()

    // #42: Topbar quick-create buttons (+ Site, + ER location, + VNet, + Route Table)
    await openWorkspaceTools(page, '+ Site')
    await page.getByTestId('aznet-add-site-btn').click()
    await expect(page.getByTestId('aznet-site-site-custom-3')).toBeVisible()

    // #37: Delete the newly added site from the Configure tab
    await openNodeMenu(page, 'aznet-site-site-custom-3')
    await page.getByRole('menuitem', { name: 'Configure Site & Labels', exact: true }).click()
    await revealInDisclosures(page.getByTestId('aznet-delete-site-site-custom-3'))
    await page.getByTestId('aznet-delete-site-site-custom-3').click()
    await expect(page.getByTestId('aznet-site-site-custom-3')).toHaveCount(0)
  })

  test('supports issues #43-#49 and localStorage persistence: empty default topology, reload persistence, ER Location Info modal, scoped Configure tab, VNet attribute editing, and Subnet CRUD', async ({
    page,
  }) => {
    await page.goto('/?mode=full')

    // Default topology is empty when no sample or localStorage is present
    await expect(page.getByTestId('aznet-vnet-vnet-hub-weu')).toHaveCount(0)

    // Create a VNet and verify it persists across browser reload
    await page.getByTestId('aznet-add-vnet-btn').click()
    await expect(page.getByTestId('aznet-vnet-vnet-custom-1')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('aznet-vnet-vnet-custom-1')).toBeVisible()

    // #43: Open ExpressRoute Peering Locations & Providers catalog modal
    await openWorkspaceTools(page, 'ER Locations')
    await page.getByTestId('aznet-open-er-locations-btn').click()
    await expect(page.getByTestId('er-location-info-modal')).toBeVisible()
    await page.getByTestId('er-catalog-search').fill('Equinix-Amsterdam')
    await expect(page.getByTestId('er-location-detail-name')).toContainText('Amsterdam')
    await expect(page.getByTestId('er-location-local-regions')).toContainText('West Europe')
    await page.getByTestId('close-er-location-info-modal').click()
    await expect(page.getByTestId('er-location-info-modal')).toHaveCount(0)

    // #46 & #47: Select vnet-custom-1 and verify scoped Configure tab + VNet region editing
    await openNodeMenu(page, 'aznet-vnet-vnet-custom-1')
    await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
    await expect(page.getByTestId('aznet-editor-scope-banner')).toContainText('Spoke-VNet-1')
    await revealInDisclosures(page.getByTestId('aznet-vnet-region-vnet-custom-1'))
    await page.getByTestId('aznet-vnet-region-vnet-custom-1').selectOption('Sweden Central')
    await expect(page.getByTestId('aznet-vnet-vnet-custom-1')).toContainText('Sweden Central')

    // #49: Subnet CRUD (create, rename, delete)
    await revealInDisclosures(page.getByTestId('aznet-add-subnet-vnet-custom-1'))
    await page.getByTestId('aznet-add-subnet-vnet-custom-1').click()
    const createdSubnetNameInput = page.getByTestId('aznet-subnet-name-snet-vnet-custom-1-2')
    await revealInDisclosures(createdSubnetNameInput)
    await expect(createdSubnetNameInput).toBeVisible()
    await createdSubnetNameInput.fill('snet-app-tier')
    await expect(page.getByTestId('aznet-subnet-snet-vnet-custom-1-2')).toContainText('snet-app-tier')
    await revealInDisclosures(page.getByTestId('aznet-delete-subnet-snet-vnet-custom-1-2'))
    await page.getByTestId('aznet-delete-subnet-snet-vnet-custom-1-2').click()
    await expect(page.getByTestId('aznet-subnet-snet-vnet-custom-1-2')).toHaveCount(0)
  })

  test('opens movable inspectors only on request, preserves edits when closed, and uses the full canvas', async ({ page }) => {
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await page.getByTitle('Workspace controls', { exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByTestId('aznet-subnet-sub-app-web').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const canvas = await page.getByTestId('aznet-diagram-svg').boundingBox()
    expect(canvas!.width).toBeGreaterThan(1100)

    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Configure selected object', exact: true })
    await expect(dialog).toBeVisible()
    const before = await dialog.boundingBox()
    const header = await dialog.locator('.overlay-heading h2').boundingBox()
    await page.mouse.move(header!.x + 20, header!.y + 5)
    await page.mouse.down()
    await page.mouse.move(header!.x - 120, header!.y + 30, { steps: 6 })
    await page.mouse.up()
    const after = await dialog.boundingBox()
    expect(after!.x).toBeLessThan(before!.x - 100)
    await page.getByTestId('aznet-subnet-name-sub-app-web').fill('Application Tier')
    await page.getByRole('button', { name: 'Close Configure selected object', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
    await expect(page.getByTestId('aznet-subnet-name-sub-app-web')).toHaveValue('Application Tier')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.setViewportSize({ width: 640, height: 900 })
    await inspectSubnet(page, 'sub-app-web')
    const mobileWindow = await page.getByRole('dialog', { name: 'Effective routes', exact: true }).boundingBox()
    expect(mobileWindow!.x).toBeGreaterThanOrEqual(0)
    expect(mobileWindow!.x + mobileWindow!.width).toBeLessThanOrEqual(640)
  })

  test('matches VWAN Show path to/from semantics, offers prefixes and groups, and clears stale paths', async ({ page }) => {
    const topology = structuredClone(AZURE_NET_SAMPLES[0].topology)
    topology.sites.find((s) => s.id === 'site-munich-hq')!.prefixes.push('172.20.0.0/24')
    topology.vnets.find((v) => v.id === 'vnet-spoke-app')!.subnets.push({
      id: 'alternate-workload', name: 'Alternate workload', prefix: '10.1.3.0/24',
    })
    await loadTopology(page, topology)
    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Show path to', exact: true }).click()
    await page.getByRole('menuitem', { name: /On-Prem Site · Munich Core DC \(172\.20\.0\.0\/24\)/ }).click()
    await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue('subnet:vnet-spoke-app:sub-app-web')
    await expect(page.getByTestId('aznet-trace-dest-select')).toHaveValue('site:site-munich-hq:172.20.0.0/24')
    await page.getByTestId('aznet-run-trace-btn').click()
    await page.getByText('All route evidence', { exact: true }).click()
    await expect(page.getByTestId('aznet-forward-hops')).toContainText('172.20.')
    await expect(page.getByTestId('aznet-reverse-hops')).toBeVisible()
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()

    await openNodeMenu(page, 'aznet-site-site-munich-hq')
    await page.getByRole('menuitem', { name: 'Show path from', exact: true }).click()
    await page.getByRole('menuitem', { name: /On-Prem Site · Munich Core DC \(172\.16\.10\.0\/24\)/ }).last().click()
    await page.getByRole('menuitem', { name: /VNet Subnet · VNet-Spoke-App \/ snet-app-tier/ }).click()
    await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue('subnet:vnet-spoke-app:sub-app-web')
    await expect(page.getByTestId('aznet-trace-dest-select')).toHaveValue('site:site-munich-hq:172.16.10.0/24')
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()

    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Show path from', exact: true }).click()
    await page.getByRole('menuitem', { name: 'All on-premises sites', exact: true }).click()
    await expect(page.getByTestId('aznet-group-path-results')).toContainText('Paths to')
    await expect(page.getByTestId('aznet-group-path-results')).toContainText('Return')
    await page.getByTestId('aznet-trace-source-select').selectOption('site:site-munich-hq:172.20.0.0/24')
    await expect(page.getByTestId('aznet-group-path-results')).toHaveCount(0)
    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Show path from', exact: true }).click()
    await page.getByRole('menuitem', { name: 'All on-premises sites', exact: true }).click()
    await expect(page.getByTestId('aznet-group-path-results')).toContainText('Paths to')
    await page.getByTestId('aznet-group-path-results').getByRole('button').first().click()
    await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue(/^site:/)
    await expect(page.getByTestId('aznet-trace-dest-select')).toHaveValue('subnet:vnet-spoke-app:sub-app-web')
    await expect(page.getByTestId('aznet-group-path-results')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await page.getByRole('button', { name: /Clear.*Highlights/i }).click()
    await openNodeMenu(page, 'aznet-subnet-sub-app-web')
    await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
    await expect(page.getByTestId('aznet-group-path-results')).toHaveCount(0)
    await expect(page.getByTestId('aznet-forward-hops')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await openNodeMenu(page, 'aznet-vnet-vnet-spoke-app')
    await page.getByRole('menuitem', { name: 'All VNet actions', exact: true }).click()
    const choices = await openWorkspaceTools(page, 'Show path to')
    await expect(choices.locator('summary').filter({ hasText: /^VNet Subnet · VNet-Spoke-App \/ Alternate workload \(10\.1\.3\.0\/24\)$/ })).toBeVisible()
    await choices.getByRole('button', { name: /VNet Subnet · VNet-Spoke-App \/ Alternate workload \(10\.1\.3\.0\/24\) > On-Prem Site · Munich Core DC \(172\.20\.0\.0\/24\)$/ }).click()
    await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue('subnet:vnet-spoke-app:alternate-workload')
    await openNodeMenu(page, 'aznet-site-site-munich-hq')
    await page.getByRole('menuitem', { name: 'Delete On-Premises Site', exact: true }).click()
    await expect(page.getByTestId('aznet-forward-hops')).toHaveCount(0)
    await expect(page.getByTestId('flow-explorer').getByRole('status').filter({ hasText: 'The previously selected endpoint is unavailable.' })).toBeVisible()
    await expect(page.getByTestId('aznet-run-trace-btn')).toBeDisabled()
  })

  test('shows neutral route suppression and analyzes expected connectivity with live repair and trace navigation', async ({ page }) => {
    const topology = JSON.parse(readFileSync(resolve('samples', 'azure-net', 'uc1-hub-spoke-nva-ars-baseline.json'), 'utf8')) as AzNetTopology
    const table = topology.udrTables.find((t) => t.id === 'rt-spoke1')!
    table.disableBgpRoutePropagation = true
    table.routes.push({
      id: 'expected-site', name: 'Site via NVA', prefix: '10.250.0.0/16',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.100.2.4', enabled: true,
    })
    await loadTopology(page, topology)
    await expect(page.getByTestId('aznet-finding-badge-vnet-spoke1')).toHaveCount(0)
    await expect(page.getByTestId('aznet-subnet-rt-badge-sub-spoke1-work').locator('rect')).toHaveAttribute('fill', 'var(--surface-muted)')
    await inspectSubnet(page, 'sub-spoke1-work')
    await expect(page.getByTestId('aznet-suppressed-bgp-banner')).toContainText('suppressed by configuration')
    await expect(page.getByTestId('aznet-suppressed-bgp-banner')).toHaveCSS('background-color',
      await page.locator('.overlay-heading').evaluate((node) => getComputedStyle(node).backgroundColor))
    await page.getByTestId('aznet-tab-diagnostics').click()
    await page.getByTestId('aznet-analysis-source').selectOption('subnet:vnet-spoke1:sub-spoke1-work')
    await page.getByTestId('aznet-analysis-destination').selectOption('site:site-branch1:10.250.0.0/16')
    await page.getByTestId('aznet-analyze-connectivity').click()
    await expect(page.getByTestId('aznet-analysis-coverage')).toContainText('checked 1 of 1')
    await expect(page.getByTestId('aznet-finding-connectivity-failure')).toHaveCount(0)

    await page.getByTestId('aznet-tab-editor').click()
    await revealInDisclosures(page.getByTestId('aznet-select-peering-peer-hub-spoke1'))
    await page.getByTestId('aznet-select-peering-peer-hub-spoke1').click()
    const peering = page.getByTestId('aznet-peering-card-peer-hub-spoke1')
    await revealInDisclosures(peering.getByLabel('Use Remote Gateways', { exact: true }).last())
    await peering.getByLabel('Use Remote Gateways', { exact: true }).last().uncheck()
    await page.getByTestId('aznet-tab-diagnostics').click()
    const failure = page.getByTestId('aznet-finding-connectivity-failure')
    await expect(failure).toContainText('Return')
    await failure.getByRole('button', { name: /Trace Flow/ }).click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Flow Blocked')
    await page.getByTestId('aznet-tab-editor').click()
    await revealInDisclosures(peering.getByLabel('Use Remote Gateways', { exact: true }).last())
    await peering.getByLabel('Use Remote Gateways', { exact: true }).last().check()
    await page.getByTestId('aznet-tab-diagnostics').click()
    await expect(failure).toHaveCount(0)
  })
})

for (const mode of ['full']) {
  test(`blocks remote gateways while local gateway resources remain and diagnoses imported conflicts in ${mode}`, async ({ page }) => {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [
      { id: 'local', name: 'Local VNet', role: 'hub', region: 'westeurope', prefixes: ['10.90.0.0/16'],
        subnets: [{ id: 'local-gw', name: 'GatewaySubnet', prefix: '10.90.255.0/27' }],
        gateways: [{ id: 'local-er', name: 'Disabled local ER', kind: 'ExpressRoute', asn: 65515, enabled: false, bgpEnabled: true }], appliances: [] },
      { id: 'remote', name: 'Remote VNet', role: 'hub', region: 'westeurope', prefixes: ['10.91.0.0/16'],
        subnets: [{ id: 'remote-gw', name: 'GatewaySubnet', prefix: '10.91.255.0/27' }],
        gateways: [{ id: 'remote-vpn', name: 'Remote VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true }], appliances: [] },
    ]
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: true, useRemoteGateways: false }
    topology.vnetPeerings = [{ id: 'gateway-peer', name: 'Gateway peering', vnetAId: 'local', vnetBId: 'remote', enabled: true,
      aToB: { ...flags }, bToA: { ...flags } }]
    await loadTopology(page, topology, mode)
    await page.getByTestId('aznet-peering-pill-gateway-peer').hover({ force: true })
    const popover = page.getByTestId('aznet-peering-hover-card')
    await expect(popover).toBeVisible()
    await expect(popover.getByLabel('Use Remote GW', { exact: true })).toHaveCount(2)
    for (const checkbox of await popover.getByLabel('Use Remote GW', { exact: true }).all()) {
      await expect(checkbox).toBeDisabled()
    }
    await popover.getByRole('button', { name: /^Configure Peering/ }).click()
    const editor = page.getByTestId('aznet-peering-card-gateway-peer')
    await expect(editor.getByLabel('Use Remote Gateways', { exact: true })).toHaveCount(2)
    for (const checkbox of await editor.getByLabel('Use Remote Gateways', { exact: true }).all()) await expect(checkbox).toBeDisabled()

    topology.vnetPeerings[0].aToB.useRemoteGateways = true
    topology.vnetPeerings[0].bToA.useRemoteGateways = true
    await loadTopology(page, topology, mode)
    await page.getByTestId('aznet-peering-pill-gateway-peer').hover({ force: true })
    await popover.getByRole('button', { name: /^Configure Peering/ }).click()
    await page.getByTestId('aznet-tab-diagnostics').click()
    await expect(page.getByText(/has its own Virtual Network Gateway and cannot use remote gateways/)).toHaveCount(2)
    await page.getByTestId('aznet-tab-editor').click()
    await revealInDisclosures(editor.getByLabel('Use Remote Gateways', { exact: true }).first())
    for (const checkbox of await editor.getByLabel('Use Remote Gateways', { exact: true }).all()) {
      await expect(checkbox).toBeChecked()
      await checkbox.uncheck()
    }
    await page.getByTestId('aznet-tab-diagnostics').click()
    await expect(page.getByText(/has its own Virtual Network Gateway and cannot use remote gateways/)).toHaveCount(0)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnetPeerings[0].aToB.useRemoteGateways).toBe(false)
    expect(saved.vnetPeerings[0].bToA.useRemoteGateways).toBe(false)
    expect(saved.vnets[0].gateways[0].enabled).toBe(false)
  })

  test(`keeps protected peering routes active and BGP conflicts invalid in effective-route and LPM views in ${mode}`, async ({ page }) => {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [
      { id: 'gwc', name: 'VNet-Hub-GWC', role: 'hub', region: 'westeurope', prefixes: ['10.1.0.0/24'],
        subnets: [{ id: 'gwc-gw', name: 'GatewaySubnet', prefix: '10.1.0.0/27' },
          { id: 'gwc-fw', name: 'AzureFirewallSubnet', prefix: '10.1.0.64/26' }],
        gateways: [{ id: 'gwc-er', name: 'GWC ER', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true }], appliances: [] },
      { id: 'weu', name: 'VNet-Hub-WEU', role: 'hub', region: 'westeurope', prefixes: ['10.2.0.0/24'],
        subnets: [{ id: 'weu-gw', name: 'GatewaySubnet', prefix: '10.2.0.0/27' },
          { id: 'weu-work', name: 'Workload', prefix: '10.2.0.64/26' }],
        gateways: [{ id: 'weu-er', name: 'WEU ER', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true }], appliances: [] },
    ]
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    topology.vnetPeerings = [{ id: 'peer', name: 'Direct GWC-WEU', vnetAId: 'gwc', vnetBId: 'weu', enabled: true, aToB: { ...flags }, bToA: { ...flags } }]
    topology.erLocations = [{ id: 'er', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Standard' }]
    topology.erLinks = ['gwc-er', 'weu-er'].map((targetId) => ({ id: `er-${targetId}`, name: targetId,
      locationId: 'er', targetKind: 'vnet-gateway' as const, targetId, enabled: true }))
    topology.sites = [{ id: 'site', name: 'BGP conflicts and remote prefixes', asn: 65001,
      prefixes: ['10.2.0.128/25', '10.2.1.0/24', '10.2.2.0/24'] }]
    topology.erLinks.push({ id: 'er-site', name: 'Site', locationId: 'er', targetKind: 'site', targetId: 'site', enabled: true })
    await loadTopology(page, topology, mode)
    await inspectSubnet(page, 'gwc-fw')
    const system = page.getByTestId('aznet-route-row-10.2.0.0/24-System')
    await expect(system).toContainText('Active')
    await expect(system).not.toHaveClass(/suppressed/)
    const equal = page.getByTestId('aznet-route-row-10.2.0.0/24-VirtualNetworkGateway')
    await expect(equal).toContainText('Invalid')
    await expect(equal).toContainText('12076 12076')
    await expect(equal).toContainText('protected System VNetPeering route 10.2.0.0/24')
    const moreSpecific = page.getByTestId('aznet-route-row-10.2.0.128/25-VirtualNetworkGateway')
    await expect(moreSpecific).toContainText('Invalid')
    await expect(moreSpecific).toContainText('protected System VNetPeering')
    await page.getByTestId('aznet-lpm-input').fill('10.2.0.132')
    await expect(system).toContainText('LPM Winner')
    await expect(moreSpecific).not.toHaveClass(/lpm-winner/)
    await page.getByTestId('aznet-lpm-input').fill('10.2.1.4')
    await expect(page.getByTestId('aznet-route-row-10.2.1.0/24-VirtualNetworkGateway')).toContainText('LPM Winner')
    await expect(page.getByTestId('aznet-route-row-10.2.2.0/24-VirtualNetworkGateway')).toContainText('Active')
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
  })
}
