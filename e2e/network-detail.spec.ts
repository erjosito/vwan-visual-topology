import { openWorkspaceMenu, revealInDisclosures, runWorkspaceHistory } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { Topology } from '../src/model'
import { createEmptyAzNetTopology, type AzNetTopology } from '../src/azure-net/model'
import type { NetworkInventory } from '../src/inventory'
import { executePlatform } from '../src/platform/service'
import type { PlatformRequest } from '../src/platform/contract'
import { validateTopology } from '../src/validation'
import { overlappingVnets } from '../tests/fixtures/overlapping-vnets'
import { composedNat } from '../tests/fixtures/composed-nat'
import { privateLinkTopology } from '../tests/fixtures/private-link'
import { openPacketTrace, closePacketTrace, openNetworkConfiguration, closeNetworkConfiguration, setExactTraffic, openSelectedVnetDetail } from './packet-trace-helpers'
import { loadLanguage, translate } from '../src/messages'
import { haLessonTopology } from '../src/learning/ha-scenario'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { arsNvaHaTopology } from '../tests/fixtures/ars-nva-ha'
import { simulateAzNet } from '../src/azure-net/engine'
import '../src/route-map-messages-ja'
import '../src/network-detail-messages-ja'

for (const language of ['en', 'ja'] as const) {
  test(`${language}: dual-NIC NVA gallery retains one VM, interface roles and editable independent guest routes`, async ({ page }) => {
    await loadLanguage(language)
    const t = (message: string, ...args: (string | number)[]) => translate(language, message, ...args)
    await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    await gallery.getByRole('combobox', { name: t('Collection'), exact: true }).selectOption('validation')
    await gallery.getByRole('searchbox').fill('nva-dual-nic-private-transit')
    await gallery.getByTestId('aznet-gallery-load-nva-dual-nic-private-transit').click()
    await expect(gallery).toHaveCount(0)
    const original = JSON.parse(await readFile(resolve('public', 'docs', 'samples', 'azure-net', 'nva-dual-nic-private-transit.json'), 'utf8'))
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await expect.poll(read).toEqual(original)
    await openSelectedVnetDetail(page, 'vnet-transit')
    const detail = page.getByTestId('network-detail-dialog')
    await expect(detail.locator('[data-original-entity="appliance:nva"]')).toHaveCount(1)
    await expect(detail.locator('[data-original-entity="nic:nic-lan"]')).toHaveCount(1)
    await expect(detail.locator('[data-original-entity="nic:nic-wan"]')).toHaveCount(1)
    await expect(detail.getByTestId('nva-interface-role')).toHaveText([`${t('NVA interface')}: lan (LAN)`, `${t('NVA interface')}: wan (WAN)`])
    const originalVm = detail.locator('[data-original-entity="appliance:nva"]')
    await originalVm.getByTestId('nva-guest-routes').locator('summary').click()
    await expect(originalVm.getByTestId('nva-guest-routes')).toContainText('wan (WAN)')
    expect(await new AxeBuilder({ page }).include('[data-testid="network-detail-dialog"]').analyze().then(result => result.violations)).toEqual([])
    let packet = await openPacketTrace(page, language)
    const probe = async () => {
      await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('["workload","vm-client","nic-client","ip-client"]')
      await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('["workload","vm-server","nic-server","ip-server"]')
      await setExactTraffic(packet, language)
      await packet.getByRole('button', { name: t('Run'), exact: true }).click()
      await packet.getByText(t('All evidence'), { exact: true }).click()
    }
    await probe()
    await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
    expect(await read()).toEqual(original)
    await closePacketTrace(page, language)
    if (!await detail.isVisible()) await openSelectedVnetDetail(page, 'vnet-transit')
    const configuration = await openNetworkConfiguration(page, language)
    const guest = configuration.getByTestId('nva-guest-routes')
    await guest.locator('summary').click()
    await guest.getByRole('checkbox', { name: `${t('Guest route')}: guest-servers`, exact: true }).uncheck()
    await expect.poll(async () => (await read()).vnets[0].appliances[0].interfaceRouting.routes[1].enabled).toBe(false)
    await page.reload()
    packet = await openPacketTrace(page, language, false)
    await probe()
    await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('unreachable')}`, exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
    const saved = await read()
    original.vnets[0].appliances[0].interfaceRouting.routes[1].enabled = false
    expect(saved).toEqual(original)
  })
}

function internetPostureDesign() {
  const topology = createEmptyAzNetTopology(), owner = { kind: 'vnet' as const, id: 'internet' }
  topology.vnets = [{ id: 'internet', name: 'Internet posture', role: 'standalone', region: 'westeurope', prefixes: ['10.99.0.0/16'],
    subnets: [{ id: 'private', name: 'Private subnet', prefix: '10.99.1.0/24', defaultOutboundAccess: false },
      { id: 'legacy', name: 'Legacy subnet', prefix: '10.99.2.0/24' }], gateways: [], appliances: [] }]
  topology.inventory = { workloads: [{ id: 'client', name: 'Client', nicIds: ['client-nic'] }], nics: [
    { id: 'client-nic', name: 'Client NIC', owner, ipConfigurations: [{ id: 'client-ip', name: 'Primary', subnetId: 'private', privateIp: '10.99.1.4' }] },
  ], publicIps: [{ id: 'pip', name: 'Egress PIP', sku: 'Standard', allocation: 'Static', address: '20.40.50.60' }],
  natGateways: [{ id: 'nat', name: 'Subnet NAT', owner, sku: 'Standard', subnetIds: ['private'], publicIpIds: ['pip'] }] }
  return topology
}

for (const method of ['none', 'pip', 'lb', 'unknown', 'forced'] as const) {
  test(`Internet packet posture: ${method} retains route-first and protocol-specific evidence`, async ({ page }) => {
    const topology = internetPostureDesign(), owner = { kind: 'vnet' as const, id: 'internet' }
    if (method !== 'forced') topology.inventory!.natGateways = []
    if (method === 'pip') topology.inventory!.nics[0].ipConfigurations[0].publicIpId = 'pip'
    if (method === 'unknown') topology.vnets[0].subnets[0].internetEgressStatus = 'unknown'
    if (method === 'lb') {
      topology.inventory!.loadBalancers = [{ id: 'lb', name: 'Public outbound LB', sku: 'Standard', owner,
        frontends: [{ id: 'front', name: 'Public', kind: 'public', publicIpId: 'pip' }],
        pools: [{ id: 'pool', name: 'Clients', members: [{ workloadId: 'client', nicId: 'client-nic', ipConfigurationId: 'client-ip' }] }],
        probes: [], rules: [], inboundNatRules: [],
        outboundRules: [{ id: 'out', name: 'TCP outbound', poolId: 'pool', frontendIds: ['front'], protocol: 'tcp' }] }]
    }
    if (method === 'forced') {
      topology.vnets[0].subnets[0].routeTableId = 'forced'
      topology.vnets[0].subnets.push({ id: 'router', name: 'Router subnet', prefix: '10.99.3.0/24' })
      topology.vnets[0].appliances = [{ id: 'nva', name: 'Forced tunnel NVA', kind: 'nva-vm', subnetId: 'router',
        privateIp: '10.99.3.4', enableIpForwarding: true, staticRoutes: [] }]
      topology.udrTables = [{ id: 'forced', name: 'Forced tunnel', disableBgpRoutePropagation: false,
        routes: [{ id: 'default', name: 'Default', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.99.3.4', enabled: true }] }]
    }
    await page.addInitScript(topology => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', 'en')
    }, topology)
    await page.goto('/?mode=full')
    await page.getByTestId('aznet-select-vnet-internet').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Open VNet detail', exact: true }).click()
    const dialog = page.getByTestId('network-detail-dialog'), posture = dialog.getByTestId('subnet-internet-posture').first()
    await posture.getByText('Outbound methods, routes and security', { exact: true }).click()
    if (method === 'pip') await expect(posture).toContainText('Instance public IP: Egress PIP')
    if (method === 'lb') {
      await expect(posture).toContainText('LB SNAT candidates for TCP: Public outbound LB / out')
      await expect(posture).toContainText('LB SNAT candidates for UDP: No declared LB SNAT candidate')
      await expect(dialog.locator('[data-lb-id="lb"][data-lb-relationship="public"]')).toHaveCount(1)
      await expect(dialog.locator('[data-lb-id="lb"][data-lb-relationship="backend"]')).toHaveCount(1)
    }
    if (method === 'forced') await expect(posture).toContainText('Forced tunnel NVA')
    await posture.getByRole('button', { name: 'Check an Internet packet', exact: true }).click()
    const check = posture.getByTestId('internet-packet-check'), result = check.getByTestId('internet-packet-result')
    await check.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'client', 'client-nic', 'client-ip']))
    await check.getByRole('button', { name: 'Evaluate this packet', exact: true }).click()
    await expect(result.locator('> p').nth(1)).toHaveText(`Internet outbound mapping for this packet: ${method === 'pip' || method === 'lb' ? 'configured' : method === 'none' ? 'blocked' : 'not-assessed'}`)
    if (method === 'lb') {
      await check.getByLabel('Protocol', { exact: true }).selectOption('udp')
      await expect(result).toHaveCount(0)
      await check.getByRole('button', { name: 'Evaluate this packet', exact: true }).click()
      await expect(result.locator('> p').nth(1)).toHaveText('Internet outbound mapping for this packet: blocked')
    }
    if (method === 'unknown' || method === 'forced') await expect(result).not.toContainText('20.40.50.60')
  })
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: Internet boundary and private/legacy posture exist without public LB or NICs`, async ({ page }) => {
    const topology = internetPostureDesign()
    topology.inventory!.nics = []; topology.inventory!.workloads = []; topology.inventory!.natGateways = []
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.goto('/?mode=full')
    await page.getByTestId('aznet-select-vnet-internet').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
    const dialog = page.getByTestId('network-detail-dialog'), posture = dialog.getByTestId('subnet-internet-posture')
    await expect(dialog.getByRole('complementary', { name: t('Public Internet') })).toBeVisible()
    await expect(posture).toHaveCount(2)
    await expect(posture.nth(0)).toContainText(t('Default outbound: disabled (private subnet). Explicit outbound is required for direct Internet egress.'))
    await expect(posture.nth(1)).toContainText(t('Default outbound: unspecified (legacy). The omitted value is preserved, not treated as an explicit true or false.'))
    await posture.first().getByRole('button', { name: t('Check an Internet packet'), exact: true }).click()
    await expect(posture.first()).toContainText(t('No named workload source is available. Hypothetical Internet SNAT is not assessed; no NIC is invented.'))
    await expect(posture.first().getByTestId('internet-packet-result')).toHaveCount(0)
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    const rail = await dialog.locator('.detail-internet-boundary').boundingBox()
    const subnets = await dialog.locator('.detail-subnet-list').boundingBox()
    expect(rail!.x).toBeGreaterThan(subnets!.x + subnets!.width)
    expect(rail!.height).toBeGreaterThan(rail!.width)
    await dialog.screenshot({ path: test.info().outputPath(`internet-empty-${language}.png`) })
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    expect(saved.vnets[0].subnets[1].defaultOutboundAccess).toBeUndefined()
    expect(saved.inventory.nics).toEqual([])
  })

  test(`${language}: explicit Internet packet checks retain NSG deny, tuple scope, unknown and invalidation`, async ({ page }) => {
    const topology = internetPostureDesign(), owner = { kind: 'vnet' as const, id: 'internet' }
    topology.inventory!.workloads.push({ id: 'legacy-client', name: 'Legacy client', nicIds: ['legacy-nic'] })
    topology.inventory!.nics.push({ id: 'legacy-nic', name: 'Legacy NIC', owner,
      ipConfigurations: [{ id: 'legacy-ip', name: 'Primary', subnetId: 'legacy', privateIp: '10.99.2.4' }] })
    topology.inventory!.networkSecurityGroups = [{ id: 'nsg', name: 'Outbound policy', rules: [{
      id: 'deny-tcp', name: 'DenyHttps', priority: 100, direction: 'outbound', action: 'deny', protocol: 'tcp',
      sources: ['*'], destinations: ['Internet'], sourcePorts: ['*'], destinationPorts: ['443'],
    }] }]
    topology.inventory!.nsgAssociations = [{ owner, target: { kind: 'nic', id: 'client-nic' }, nsgId: 'nsg' }]
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.goto('/?mode=full')
    await page.getByTestId('aznet-select-vnet-internet').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
    const posture = page.getByTestId('subnet-internet-posture').first()
    await expect(posture).toContainText('Subnet NAT')
    await posture.getByRole('button', { name: t('Check an Internet packet'), exact: true }).click()
    const check = posture.getByTestId('internet-packet-check'), result = check.getByTestId('internet-packet-result')
    await expect(result).toHaveCount(0)
    await expect(check.getByLabel(t('Packet source'), { exact: true })).toHaveValue('')
    await check.getByLabel(t('Packet source'), { exact: true }).selectOption(JSON.stringify(['workload', 'client', 'client-nic', 'client-ip']))
    await check.getByRole('button', { name: t('Evaluate this packet'), exact: true }).click()
    await expect(result.locator('> p').first()).toContainText(t('denied'))
    await expect(result).toContainText(t('Application delivery'))
    await check.getByLabel(t('Protocol'), { exact: true }).selectOption('udp')
    await expect(result).toHaveCount(0)
    await check.getByRole('button', { name: t('Evaluate this packet'), exact: true }).click()
    await expect(result.locator('> p').first()).toContainText(t('allowed'))
    await expect(result.locator('> p').nth(1)).toContainText(t('configured'))
    expect((await new AxeBuilder({ page }).include('[data-testid="network-detail-dialog"]').analyze()).violations).toEqual([])
    await check.getByLabel(t('External IPv4 address'), { exact: true }).fill('10.0.0.1')
    await expect(result).toHaveCount(0)
    await check.getByRole('button', { name: t('Evaluate this packet'), exact: true }).click()
    await expect(check.getByRole('alert')).toBeVisible()
    await expect(result).toHaveCount(0)
    const legacy = page.getByTestId('subnet-internet-posture').nth(1)
    await legacy.getByRole('button', { name: t('Check an Internet packet'), exact: true }).click()
    await expect(check).toHaveCount(0)
    await legacy.getByLabel(t('Packet source'), { exact: true }).selectOption(JSON.stringify(['workload', 'legacy-client', 'legacy-nic', 'legacy-ip']))
    await legacy.getByRole('button', { name: t('Evaluate this packet'), exact: true }).click()
    await expect(legacy.getByTestId('internet-packet-result').locator('> p').nth(1)).toContainText(t('legacy-implicit'))
    expect((await new AxeBuilder({ page }).include('[data-testid="network-detail-dialog"]').analyze()).violations).toEqual([])
    expect(await page.getByTestId('network-detail-dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  })

  test(`${language}: BGP detail links retain failed peers and AS-path editing selects the preferred NVA`, async ({ page }) => {
    test.setTimeout(90_000)
    await loadLanguage(language)
    const t = (message: string, ...values: unknown[]) => translate(language, message, ...values)
    const topology = arsNvaHaTopology()
    await page.addInitScript(({ topology, language }) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1100 })
    await page.goto('/?mode=full')
    const dialog = page.getByTestId('network-detail-dialog')
    const open = async () => {
      await page.getByTestId('aznet-select-vnet-hub').focus()
      await page.getByTestId('aznet-select-vnet-hub').press('Shift+F10')
      await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
      await expect(dialog).toBeVisible()
    }
    const action = async (name: string, label: string) => {
      const nva = dialog.getByRole('button', { name: `NVA: ${name}`, exact: true })
      await nva.focus()
      await nva.press('Shift+F10')
      await dialog.getByRole('menuitem', { name: label, exact: true }).click()
    }
    const links = dialog.locator('[data-bgp-appliance-id]')
    const primary = dialog.locator('[data-bgp-appliance-id="primary"][data-bgp-route-server-id="ars"]')
    await open()
    await expect(links).toHaveCount(2)
    await expect(primary).toHaveAttribute('data-bgp-availability', 'available')
    await expect(primary.locator('text')).toHaveText('BGP')
    expect(await primary.locator('path').evaluate(path => getComputedStyle(path).strokeDasharray)).toBe('10px, 5px')
    const disclosure = dialog.locator('[data-subnet-id="ars-subnet"] > details > summary')
    await disclosure.click()
    await expect(links).toHaveCount(0)
    await disclosure.click()
    await expect(links).toHaveCount(2)
    await action('NVA 1', t('Simulate VM failure of {0}', 'NVA 1'))
    await expect(primary).toHaveAttribute('data-bgp-availability', 'unavailable')
    await expect(primary.locator('title')).toContainText('vm-failed')
    await action('NVA 1', t('Restore VM {0}', 'NVA 1'))
    await expect(primary).toHaveAttribute('data-bgp-availability', 'available')
    await page.setViewportSize({ width: 700, height: 1100 })
    await expect(links).toHaveCount(2)
    await action('NVA 2', t('Configure Appliance'))
    await expect(dialog).toHaveCount(0)
    const editor = page.getByTestId('aznet-hybrid-nva-editor')
    await editor.getByText(t('Advertised route attributes · {0}', 'NVA 2'), { exact: true }).click()
    for (const prefix of ['10.81.0.0/16', '10.82.0.0/16']) {
      await editor.getByRole('textbox', { name: `NVA 2 ${prefix} ${t('AS-path suffix')}`, exact: true }).fill('65080 65080')
    }
    await editor.getByRole('button', { name: t('Save peer route attributes'), exact: true }).click()
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology as AzNetTopology)
    await expect.poll(async () => (await read()).vnets[0].appliances[1].advertisedRouteAttributes?.[0].asPath).toEqual([65080, 65080])
    const result = simulateAzNet(await read())
    for (const prefix of ['10.81.0.0/16', '10.82.0.0/16']) {
      const candidates = result.routeServerRibs.ars.filter(route => route.prefix === prefix && ['primary', 'standby'].includes(route.nextHopId))
      expect(candidates.find(route => route.nextHopId === 'primary')).toMatchObject({ preferred: true, asPath: [65080] })
      expect(candidates.find(route => route.nextHopId === 'standby')).toMatchObject({ preferred: false, asPath: [65080, 65080, 65080] })
    }
    await page.reload()
    await open()
    await expect(links).toHaveCount(2)
    await expect(primary).toHaveAttribute('data-bgp-availability', 'available')
    expect((await read()).vnets[0].appliances[1].advertisedRouteAttributes?.[0].asPath).toEqual([65080, 65080])
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1500 })
    await expect.poll(() => links.locator('text').evaluateAll(labels => labels.every(label => {
      const bounds = label.getBoundingClientRect()
      return [...document.querySelectorAll('.detail-subnet-target')].every(pipe => {
        const target = pipe.getBoundingClientRect()
        return bounds.bottom <= target.top || bounds.top >= target.bottom || bounds.right <= target.left || bounds.left >= target.right
      })
    }))).toBe(true)
    await dialog.screenshot({ path: test.info().outputPath('ars-bgp-detail.png') })
  })

  test(`${language}: BGP detail links use shared original NVAs rather than NIC attachment references`, async ({ page }) => {
    const topology = arsNvaHaTopology()
    const nic = topology.inventory!.nics.find(nic => nic.id === 'primary-nic')!
    topology.inventory!.nics.push({ ...structuredClone(nic), id: 'extra-nic', name: 'Extra NIC',
      ipConfigurations: [{ ...nic.ipConfigurations[0], id: 'extra-ip', privateIp: '10.80.1.6' }] })
    topology.inventory!.workloads.find(workload => workload.backingDeviceId === 'primary')!.nicIds.push('extra-nic')
    await loadLanguage(language)
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await page.goto('/?mode=full')
    await page.getByTestId('aznet-select-vnet-hub').focus()
    await page.getByTestId('aznet-select-vnet-hub').press('Shift+F10')
    await page.getByRole('menuitem', { name: translate(language, 'Open VNet detail'), exact: true }).click()
    const dialog = page.getByTestId('network-detail-dialog')
    await expect(dialog.locator('.detail-shared-devices [data-original-entity="appliance:primary"]')).toHaveCount(1)
    await expect(dialog.locator('[data-bgp-appliance-id="primary"]')).toHaveCount(1)
    await expect(dialog.locator('[data-bgp-appliance-id="standby"]')).toHaveCount(1)
  })

  test(`${language}: hypothetical choices exclude populated NVA and unknown-address workload subnets`, async ({ page }) => {
    const topology = haLessonTopology(true)
    delete topology.inventory!.nics.find((nic) => nic.id === 'server-nic')!.ipConfigurations[0].privateIp
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    if (language === 'ja') await page.setViewportSize({ width: 390, height: 1000 })
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, language, false)
    for (const role of ['Packet source', 'Packet destination']) {
      const select = panel.getByLabel(t(role), { exact: true })
      await select.selectOption('subnet:application:ops')
      await expect(panel.getByTestId(role === 'Packet source' ? 'hypothetical-source' : 'hypothetical-target')).toBeVisible()
      for (const key of ['subnet:hub:nva-subnet', 'subnet:application:work', 'subnet:remote:remote-work']) {
        await select.selectOption(key)
        await expect(panel.getByTestId(role === 'Packet source' ? 'hypothetical-source' : 'hypothetical-target')).toHaveCount(0)
        await expect(select.locator('option').filter({ hasText: `${t('Unavailable')}: ${key}` })).toHaveCount(0)
      }
      for (const [vm, nic, ip] of [['primary-vm', 'primary-nic', 'primary-ip'], ['standby-vm', 'standby-nic', 'standby-ip'],
        ['client', 'client-nic', 'client-ip'], ['server', 'server-nic', 'server-ip']]) {
        await select.selectOption(JSON.stringify(['workload', vm, nic, ip]))
        await expect(select).toHaveValue(JSON.stringify(['workload', vm, nic, ip]))
      }
    }
    await expect(panel.getByTestId('hypothetical-source')).toHaveCount(0)
    await expect(panel.getByTestId('hypothetical-target')).toHaveCount(0)
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
  })

  test(`${language}: packet dropdowns independently expose every workload and service beyond one hundred choices`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    const topology = createEmptyAzNetTopology(), owner = { kind: 'vnet' as const, id: 'choices' }
    topology.vnets = [{ id: owner.id, name: 'Choices', role: 'standalone', region: 'westeurope', prefixes: ['10.90.0.0/16'],
      subnets: [1, 2, 3].map((index) => ({ id: `sub-${index}`, name: `Subnet ${index}`, prefix: `10.90.${index}.0/24` })),
      gateways: [], appliances: [] }]
    topology.inventory = { publicIps: [], workloads: [], nics: [], loadBalancers: [] }
    for (let index = 0; index < 125; index++) {
      topology.inventory.workloads.push({ id: `vm-${index}`, name: `Workload ${index}`, nicIds: [`nic-${index}`] })
      topology.inventory.nics.push({ id: `nic-${index}`, name: `NIC ${index}`, owner,
        ipConfigurations: [{ id: `ip-${index}`, name: 'Primary', subnetId: 'sub-1', privateIp: `10.90.1.${index + 4}` }] })
      topology.inventory.loadBalancers!.push({ id: `lb-${index}`, name: `LB ${index}`, owner, sku: 'Standard',
        frontends: [{ id: `front-${index}`, name: 'Frontend', kind: 'private', subnetId: 'sub-2', privateIp: `10.90.2.${index + 4}` }],
        pools: [], probes: [], rules: [], inboundNatRules: [], outboundRules: [] })
    }
    topology.vnets[0].subnets[2].privateEndpoints = Array.from({ length: 125 }, (_, index) => ({
      id: `pe-${index}`, name: `PE ${index}`, serviceName: `Service ${index}`, ipAddress: `10.90.3.${index + 4}`,
    }))
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    if (language === 'ja') await page.setViewportSize({ width: 390, height: 1000 })
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, language, false)
    const source = panel.getByLabel(t('Packet source'), { exact: true })
    const destination = panel.getByLabel(t('Packet destination'), { exact: true })
    await expect(panel.getByRole('searchbox')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: t('Use routing endpoints'), exact: true })).toHaveCount(0)
    await expect(source.locator('option').filter({ hasText: 'Workload' })).toHaveCount(125)
    await expect(destination.locator('option').filter({ hasText: 'Workload' })).toHaveCount(125)
    for (const index of [124, 0]) {
      const key = JSON.stringify(['workload', `vm-${index}`, `nic-${index}`, `ip-${index}`])
      await source.selectOption(key)
      await destination.selectOption(key)
      await expect(source).toHaveValue(key)
    }
    await destination.selectOption(JSON.stringify(['lb', 'lb-124', 'front-124']))
    await expect(source).toHaveValue(JSON.stringify(['workload', 'vm-0', 'nic-0', 'ip-0']))
    await destination.selectOption(JSON.stringify(['private-endpoint', 'pe-124']))
    await expect(destination).toHaveValue(JSON.stringify(['private-endpoint', 'pe-124']))
    await source.focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('End')
    await expect(source).toHaveValue('internet:20.50.60.70')
    await source.selectOption(JSON.stringify(['workload', 'vm-124', 'nic-124', 'ip-124']))
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
    await closePacketTrace(page, language)
    await openPacketTrace(page, language, false)
    await expect(destination).toHaveValue(JSON.stringify(['private-endpoint', 'pe-124']))
  })

  test(`${language}: routing endpoints carry into explicitly assumed subnet hosts without creating inventory`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    const topology = JSON.parse(await readFile('public/docs/samples/azure-net/minimal-vnet-peering.json', 'utf8'))
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    if (language === 'ja') await page.setViewportSize({ width: 390, height: 1000 })
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, language, false, false)
    const explorer = page.getByTestId('flow-explorer')
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-a:sub-a')
    await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:vnet-b:sub-b')
    const source = panel.getByLabel(t('Assumed source IPv4 address'), { exact: true })
    await expect(source).toHaveValue('10.40.1.4')
    await expect(panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true })).toHaveValue('10.41.1.4')
    await expect(panel.getByTestId('hypothetical-source')).toContainText(t('Assumed test endpoint, not a VM or NIC. No inventory is created and address availability is not verified. Only modeled routing and declared subnet filtering are assessed; NIC policy, translation, guest state and application delivery remain unknown.'))
    await page.screenshot({ path: test.info().outputPath('assumed-subnet-hosts.png'), fullPage: true })
    const result = explorer.getByTestId('flow-routing-result')
    await expect(result).toHaveCount(0)
    await expect(panel.getByRole('button', { name: t('Exact curriculum probe'), exact: true })).toHaveCount(0)
    await panel.getByRole('button', { name: t('Run'), exact: true }).click()
    await expect(result).toBeVisible()
    await expect(result).toContainText('10.40.1.4')
    await expect(result).toContainText('10.41.1.4')
    await source.fill('10.40.1.5')
    await expect(result).toHaveCount(0)
    await source.fill('10.40.1.4')
    await expect(result).toHaveCount(0)
    await source.fill('not-an-ip')
    await panel.getByRole('button', { name: t('Run'), exact: true }).click()
    await expect(panel.getByRole('alert')).toHaveText(t('Enter a valid IPv4 address for the route source.'))
    await expect(result).toHaveCount(0)
    await source.fill('10.40.1.6')
    await panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true }).fill('10.41.1.9')
    await panel.getByRole('button', { name: t('Run'), exact: true }).click()
    await expect(result).toBeVisible()
    await expect(source).toHaveValue('10.40.1.6')
    await expect(panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true })).toHaveValue('10.41.1.9')
    await closePacketTrace(page, language)
    await openPacketTrace(page, language, false, false)
    await expect(source).toHaveValue('10.40.1.6')
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
  })

  test(`${language}: adding a VM makes hypothetical packet evidence stale without inventing endpoint identity`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    const topology = JSON.parse(await readFile('public/docs/samples/azure-net/minimal-vnet-peering.json', 'utf8'))
    await page.addInitScript(({ topology, language }) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, language, false, false)
    const key = 'subnet:vnet-a:sub-a'
    for (const role of ['Packet source', 'Packet destination']) await panel.getByLabel(t(role), { exact: true }).selectOption(key)
    await panel.getByLabel(t('Assumed source IPv4 address'), { exact: true }).fill('10.40.1.5')
    await panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true }).fill('10.40.1.5')
    await panel.getByRole('checkbox', { name: t('Add traffic details') }).check()
    await panel.getByLabel(t('Protocol'), { exact: true }).selectOption('tcp')
    await panel.getByLabel(t('Source port'), { exact: true }).fill('49152')
    await panel.getByLabel(t('Destination port'), { exact: true }).fill('443')
    await panel.getByRole('button', { name: t('Run'), exact: true }).click()
    await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
    await closePacketTrace(page, language)
    await page.getByTestId('aznet-select-vnet-vnet-a').locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const detail = page.getByTestId('network-detail-dialog')
    await detail.locator('[data-subnet-id="sub-a"] .detail-subnet-target').click({ button: 'right' })
    await detail.getByRole('menuitem', { name: '+ VM', exact: true }).click()
    const form = page.getByTestId('add-workload-form')
    await form.getByLabel(t('Workload name'), { exact: true }).fill('New actual VM')
    await form.locator('input[name="address"]').fill('10.40.1.9')
    await form.getByRole('button', { name: t('Add workload and NIC'), exact: true }).click()
    await expect(page.getByTestId('selected-workload-form')).toBeVisible()
    await closeNetworkConfiguration(page, language)
    await detail.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await openPacketTrace(page, language, false)
    for (const role of ['Packet source', 'Packet destination']) {
      const select = panel.getByLabel(t(role), { exact: true })
      await expect(select).toHaveValue(key)
      await expect(select.locator('option').filter({ hasText: 'New actual VM' })).toHaveCount(1)
    }
    await expect(panel.getByTestId('hypothetical-source')).toHaveCount(0)
    await expect(panel.getByTestId('hypothetical-target')).toHaveCount(0)
    await expect(panel).toContainText(t('This subnet has workload inventory. Select an exact workload/NIC/IP configuration; a hypothetical host is not offered.'))
    await expect(panel.getByText(t('The topology or probe changed. Run the probe again for current evidence.'), { exact: true })).toBeVisible()
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
    await closePacketTrace(page, language)
    await runWorkspaceHistory(page, 'Undo')
    await openPacketTrace(page, language, false, false)
    for (const role of ['Packet source', 'Packet destination']) await expect(panel.getByLabel(t(role), { exact: true })).toHaveValue(key)
    await expect(panel.getByLabel(t('Assumed source IPv4 address'), { exact: true })).toHaveValue('10.40.1.5')
    await expect(panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true })).toHaveValue('10.40.1.5')
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
  })
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: NVA VM fault preserves probe declarations with history and reload`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    const t = (message: string, ...values: unknown[]) => translate(language, message, ...values)
    const topology = haLessonTopology(true)
    const second = structuredClone(topology.inventory!.loadBalancers![0])
    second.id = 'second-transit-lb'
    second.name = 'Second transit LB'
    second.frontends = [{ id: 'second-vip', name: 'Second VIP', kind: 'private', subnetId: 'nva-subnet', privateIp: '10.80.1.11' }]
    second.pools[0].id = 'second-pool'
    second.probes[0].id = 'second-probe'
    second.probes[0].health = [second.probes[0].health[1]]
    second.rules = []
    topology.inventory!.loadBalancers!.push(second)
    await page.addInitScript(({ topology, language }) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      localStorage.setItem('aznet-ui-preview:v1', language === 'en' ? 'true' : 'false')
    }, { topology, language })
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.goto('/?mode=full')
    let packets = await openPacketTrace(page, language, false)
    await packets.getByLabel(t('Packet source'), { exact: true }).selectOption('["workload","client","client-nic","client-ip"]')
    await packets.getByLabel(t('Packet destination'), { exact: true }).selectOption('["workload","server","server-nic","server-ip"]')
    await setExactTraffic(packets, language)
    await packets.getByRole('button', { name: t('Run'), exact: true }).click()
    await expect(packets.getByTestId('packet-flow-result')).toBeVisible()
    await closePacketTrace(page, language)
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const dialog = page.getByTestId('network-detail-dialog')
    const open = async () => {
      await page.getByTestId('aznet-select-vnet-hub').focus()
      await page.getByTestId('aznet-select-vnet-hub').press('Shift+F10')
      await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
    }
    await open()
    const nva = dialog.getByRole('button', { name: 'NVA: NVA 1', exact: true })
    const action = async (restore: boolean) => {
      await nva.focus()
      await nva.press('Shift+F10')
      const item = dialog.getByRole('menuitem', { name: t(restore ? 'Restore VM {0}' : 'Simulate VM failure of {0}', 'NVA 1'), exact: true })
      await expect(item).toHaveAccessibleDescription(t('Makes all VM NICs unavailable, excludes its LB backends and withdraws its BGP advertisements. Configuration is preserved; live detection, convergence and session continuity are not assessed.'))
      await item.focus()
      await item.press('Enter')
      await expect(page.getByTestId('network-configuration-dialog')).not.toBeVisible()
    }
    await action(false)
    const failed = await read()
    expect(failed.vnets[0].appliances[0].simulatedVmFailure).toBe(true)
    expect(failed.inventory).toEqual(topology.inventory)
    await expect(dialog.locator('[data-original-entity="appliance:primary"]')).toHaveAttribute('data-simulated-vm-failure', 'true')
    await expect(dialog.locator('[data-original-entity="appliance:primary"] .detail-backend-health'))
      .toContainText(t('Simulated VM failure'))
    await page.screenshot({ path: test.info().outputPath('nva-failed-backend.png') })
    await dialog.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    packets = await openPacketTrace(page, language, false)
    await expect(packets.getByTestId('packet-flow-result')).toHaveCount(0)
    await closePacketTrace(page, language)
    await page.reload()
    await expect.poll(read).toEqual(failed)
    await open()
    await action(true)
    await expect.poll(read).toEqual(topology)
    await dialog.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    await expect.poll(read).toEqual(failed)
    await runWorkspaceHistory(page, 'Redo')
    await expect.poll(read).toEqual(topology)
    const overviewNva = page.getByRole('button', { name: /^Select NVA \(10\.80\.1\.4\)/ })
    for (const restore of [false, true]) {
      await overviewNva.focus()
      await overviewNva.press('Shift+F10')
      await page.getByRole('menuitem', { name: t(restore ? 'Restore VM {0}' : 'Simulate VM failure of {0}', 'NVA 1'), exact: true }).click()
      await expect.poll(read).toEqual(restore ? topology : failed)
    }
  })

  test(`${language}: NVA detail context menu opens original declared backend health`, async ({ page }) => {
    const topology = haLessonTopology(true)
    if (language === 'ja') topology.inventory!.loadBalancers!.push({
      ...structuredClone(topology.inventory!.loadBalancers![0]), id: 'second-transit-lb', name: 'Second transit LB',
      frontends: [{ id: 'second-vip', name: 'Second VIP', kind: 'private', subnetId: 'nva-subnet', privateIp: '10.80.1.11' }],
      pools: [{ ...structuredClone(topology.inventory!.loadBalancers![0].pools[0]), id: 'second-pool' }],
      probes: [{ ...structuredClone(topology.inventory!.loadBalancers![0].probes[0]), id: 'second-probe' }],
      rules: [],
    })
    const before = structuredClone(topology)
    await page.addInitScript(({ topology, language }) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, { topology, language })
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption(language === 'ja' ? 'dark' : 'light')
    await page.keyboard.press('Escape')
    await page.getByTestId('aznet-select-vnet-hub').focus()
    await page.getByTestId('aznet-select-vnet-hub').press('Shift+F10')
    await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
    const dialog = page.getByTestId('network-detail-dialog')
    const nva = dialog.getByRole('button', { name: 'NVA: NVA 1', exact: true })
    const openHealth = async (id: string, keyboard = false) => {
      if (keyboard) { await nva.focus(); await page.keyboard.press('Shift+F10') }
      else await nva.click({ button: 'right' })
      await dialog.getByRole('menuitem', { name: t('Declare LB backend health'), exact: true }).click()
      if (language === 'ja') {
        await expect(dialog.getByRole('menuitem', { name: 'NVA-originated outbound LB', exact: true })).toHaveCount(0)
        await dialog.getByRole('menuitem', { name: id === 'transit-lb' ? 'Transit LB' : 'Second transit LB', exact: true }).click()
      }
      const configuration = page.getByTestId('network-configuration-dialog')
      await expect(configuration.getByLabel(t('Select original LB'), { exact: true })).toHaveValue(id)
      const health = configuration.getByTestId('selected-lb').getByRole('group', { name: 'Declared transit health · TCP:8080', exact: true })
      await expect(health).toBeVisible()
      await expect(configuration.getByText(t('Independent LB health probes'), { exact: false }).first()).toBeFocused()
      return health
    }
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    let health = await openHealth('transit-lb', true)
    expect(await read()).toEqual(before)
    await health.getByRole('combobox').first().selectOption('unhealthy')
    const expected = structuredClone(before)
    const declarations = expected.inventory!.loadBalancers![0].probes[0].health
    const primaryHealth = declarations.shift()!
    primaryHealth.status = 'unhealthy'
    declarations.push(primaryHealth)
    await expect.poll(read).toEqual(expected)
    await expect(health.getByRole('combobox').nth(1)).toHaveValue('healthy')
    await closeNetworkConfiguration(page, language)
    await expect(nva).toBeFocused()
    const primary = dialog.locator('[data-original-entity="appliance:primary"]')
    await expect(primary).toHaveAttribute('data-declared-health', language === 'ja' ? 'mixed' : 'unhealthy')
    await expect(primary.locator('.detail-backend-health')).toContainText(t(language === 'ja' ? 'Some LB probes declared unhealthy' : 'LB probes declared unhealthy'))
    await expect(nva).toHaveAccessibleDescription(/Transit LB \/ Declared transit health/)
    await expect(nva).toHaveCSS('border-top-style', 'dashed')
    await expect(nva.locator('.detail-resource-icon')).toHaveCSS('filter', language === 'ja' ? 'none' : 'grayscale(1)')
    await expect(dialog.locator('[data-original-entity="appliance:standby"]')).not.toHaveAttribute('data-declared-health')
    if (language === 'ja') {
      health = await openHealth('second-transit-lb')
      await expect(health.getByRole('combobox').first()).toHaveValue('healthy')
      await closeNetworkConfiguration(page, language)
    }
    health = await openHealth('transit-lb')
    await expect(health.getByRole('combobox').first()).toHaveValue('unhealthy')
    await closeNetworkConfiguration(page, language)
    await dialog.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await page.reload()
    await expect.poll(read).toEqual(expected)
    await page.getByTestId('aznet-select-vnet-hub').locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    await expect(primary).toHaveAttribute('data-declared-health', language === 'ja' ? 'mixed' : 'unhealthy')
    health = await openHealth('transit-lb')
    await health.getByRole('combobox').first().selectOption('healthy')
    await closeNetworkConfiguration(page, language)
    await expect(primary).not.toHaveAttribute('data-declared-health')
    await expect(primary.locator('.detail-backend-health')).toHaveCount(0)
  })
}

for (const mode of ['full'] as const) {
  test(`${mode}: populated subnet handoff requires an explicit workload identity instead of a hypothetical host`, async ({ page }) => {
    const topology = design(mode)
    await page.addInitScript((topology) => {
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.goto('/?mode=full')
    const panel = await openPacketTrace(page, 'en', false, false)
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:network:app')
    await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:network:app')
    await expect(panel.getByLabel('Packet source', { exact: true })).toHaveValue('subnet:network:app')
    await expect(panel.getByLabel('Packet destination', { exact: true })).toHaveValue('subnet:network:app')
    await panel.getByRole('checkbox', { name: 'Add traffic details' }).check()
    await expect(panel.getByTestId('hypothetical-source')).toHaveCount(0)
    await expect(panel.getByTestId('hypothetical-target')).toHaveCount(0)
    await expect(panel).toContainText('This subnet has workload inventory. Select an exact workload/NIC/IP configuration; a hypothetical host is not offered.')
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
    const config = topology.inventory!.nics[0].ipConfigurations[0]
    const originalKey = JSON.stringify(['workload', topology.inventory!.workloads[0].id, topology.inventory!.nics[0].id, config.id])
    await panel.getByLabel('Packet source', { exact: true }).selectOption(originalKey)
    await panel.getByLabel('Packet destination', { exact: true }).selectOption(originalKey)
    await expect(panel.getByLabel('Packet source', { exact: true })).toHaveValue(originalKey)
    await panel.getByLabel('Protocol', { exact: true }).selectOption('tcp')
    await panel.getByLabel('Source port', { exact: true }).fill('49152')
    await panel.getByLabel('Destination port', { exact: true }).fill('443')
    await panel.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
  })

  test(`${mode}: subnet routing stays inventory-free and packet refinement labels its assumed host`, async ({ page }) => {
    const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    delete topology.inventory
    await page.addInitScript(({ topology, key }) => {
      localStorage.setItem(key, JSON.stringify(topology.version === 1 ? topology : { sampleId: '', topology }))
    }, { topology, key })
    await page.goto(`/?mode=${mode}`)
    await (mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')).locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const detail = page.getByTestId('network-detail-dialog'), subnet = detail.getByRole('button', { name: 'Subnet: App subnet 10.1.1.0/24', exact: true })
    for (const role of ['from', 'to']) {
      await subnet.focus()
      await page.keyboard.press('Shift+F10')
      await detail.getByRole('menuitem', { name: `Explore flows ${role} this subnet`, exact: true }).click()
      const explorer = page.getByTestId('flow-explorer')
      await expect(explorer).toHaveAttribute('data-intent', 'routing')
      if (mode === 'vwan') await expect(explorer.getByLabel(role === 'from' ? 'Source node' : 'Destination node', { exact: true })).toHaveValue('spoke:network')
      else await expect(page.getByTestId(role === 'from' ? 'aznet-trace-source-select' : 'aznet-trace-dest-select')).toHaveValue('subnet:network:app')
      await expect(explorer.getByLabel('Destination port', { exact: true })).not.toBeVisible()
      await explorer.getByRole('checkbox', { name: 'Add traffic details' }).check()
      await expect(explorer).toHaveAttribute('data-intent', 'packet')
      await expect(page.getByTestId(role === 'from' ? 'aznet-trace-source-select' : 'aznet-trace-dest-select')).toHaveValue('subnet:network:app')
      await expect(explorer.getByLabel(role === 'from' ? 'Assumed source IPv4 address' : 'Assumed destination IPv4 address', { exact: true })).toHaveValue('10.1.1.4')
      await expect(explorer.getByLabel('Protocol', { exact: true })).toBeVisible()
      await expect(explorer.getByTestId('packet-flow-result')).toHaveCount(0)
      await expect(explorer).toContainText('Assumed test endpoint, not a VM or NIC.')
      await closePacketTrace(page)
      await expect(subnet).toBeFocused()
    }
    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)
    expect(saved.topology ?? saved).toEqual(topology)
  })

  test(`${mode}: ambiguous workload launches require an IP choice and exact destination actions retain it`, async ({ page }) => {
    const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    topology.inventory!.nics[1].ipConfigurations.push({ id: 'ip-secondary', name: 'Secondary', subnetId: 'app', privateIp: '10.1.1.6' })
    await page.addInitScript(({ topology, key }) => {
      localStorage.setItem(key, JSON.stringify(topology.version === 1 ? topology : { sampleId: '', topology }))
    }, { topology, key })
    await page.goto(`/?mode=${mode}`)
    await (mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')).locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const configuration = await openNetworkConfiguration(page)
    await configuration.getByRole('button', { name: 'Database', exact: true }).click()
    await configuration.getByRole('button', { name: 'Trace packets from this workload', exact: true }).click()
    const explorer = page.getByTestId('flow-explorer')
    await expect(explorer.getByLabel('Packet source', { exact: true })).toHaveValue('')
    await expect(explorer).toContainText('Multiple NIC/IP configurations match.')
    await closePacketTrace(page)
    await configuration.getByRole('button', { name: 'Trace to this IP configuration', exact: true }).nth(1).click()
    await expect(explorer.getByLabel('Packet destination', { exact: true })).toHaveValue('["workload","vm-b","nic-b","ip-secondary"]')
    await expect(explorer.getByLabel('Packet source', { exact: true })).toHaveValue('')
    await expect(explorer.getByTestId('packet-flow-result')).toHaveCount(0)
  })

  test(`${mode}: workload shortcuts restore the original packet source in the shared troubleshooting dialog`, async ({ page }) => {
    const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.addInitScript(({ topology, key, mode }) => {
      localStorage.setItem(key, JSON.stringify(mode === 'vwan' ? topology : { sampleId: '', topology }))
    }, { topology, key, mode })
    await page.goto(`/?mode=${mode}`)
    await (mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')).locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const detail = page.getByTestId('network-detail-dialog')
    await openNetworkConfiguration(page)
    await detail.getByRole('button', { name: 'Database', exact: true }).click()
    const shortcut = detail.getByRole('button', { name: 'Trace packets from this workload', exact: true })
    const original = JSON.stringify(['workload', 'vm-b', 'nic-b', 'ip-b'])
    for (let launch = 0; launch < 2; launch++) {
      await shortcut.click()
      const panel = page.getByTestId('flow-explorer').getByTestId('packet-flow-panel')
      await expect(panel.getByLabel('Packet source', { exact: true })).toHaveValue(original)
      await panel.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
      await closePacketTrace(page)
      await expect(shortcut).toBeFocused()
    }
    await expect(detail.getByTestId('packet-flow-panel')).toHaveCount(0)
  })

  for (const language of ['en', 'ja'] as const) {
    test(`${mode} ${language}: packet troubleshooting is discoverable without VNet details and renders bounded visual evidence`, async ({ page }) => {
      await loadLanguage(language)
      const t = (message: string) => translate(language, message)
      const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      await page.addInitScript(({ topology, key, mode }) => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem(key, JSON.stringify(mode === 'vwan' ? topology : { sampleId: '', topology }))
      }, { topology, key, mode })
      await page.setViewportSize({ width: language === 'ja' ? 390 : 1440, height: 1000 })
      await page.goto(`/?mode=${mode}`)
      await page.evaluate(async (language) => { const { setLanguage } = await import('/src/i18n.ts'); await setLanguage(language) }, language)
      const panel = await openPacketTrace(page, language, false)
      await expect(page.getByTestId('network-detail-dialog')).toHaveCount(0)
      const tracer = page.getByTestId('flow-explorer')
      await expect(panel.getByRole('checkbox', { name: t('Add traffic details') })).toBeFocused()
      await expect(tracer.getByRole('button', { name: t('Close packet tracing'), exact: true })).toHaveCount(0)
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('flow-explorer').locator(':focus')).toHaveCount(1)
      await panel.getByLabel(t('Packet source'), { exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
      await panel.getByLabel(t('Packet destination'), { exact: true }).selectOption(JSON.stringify(['workload', 'vm-b', 'nic-b', 'ip-b']))
      await setExactTraffic(panel, language)
      await panel.getByRole('button', { name: t('Run'), exact: true }).click()
      await expect(panel.getByTestId('packet-diagram-forward').locator('.packet-hop')).not.toHaveCount(0)
      await expect(panel.getByTestId('packet-diagram-reply')).toContainText('10.1.1.5')
      await expect(panel.getByTestId('packet-assessment-summary')).toContainText(t('Application delivery'))
      expect(await tracer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      await panel.getByLabel(t('Destination port'), { exact: true }).fill('444')
      await expect(panel.getByTestId('packet-flow-diagram')).toHaveCount(0)
      await closePacketTrace(page, language)
      await expect(page.locator('.presentation-group > summary').filter({ hasText: t('Checks') })).toBeFocused()
      await openPacketTrace(page, language, false)
      await expect(panel.getByLabel(t('Destination port'), { exact: true })).toHaveValue('444')
      await expect(panel.getByLabel(t('Packet source'), { exact: true })).toHaveValue(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
      await panel.getByRole('button', { name: t('Run'), exact: true }).click()
      await panel.getByTestId('packet-diagram-forward').getByRole('button', { name: t('Inspect workload'), exact: true }).first().click()
      await expect(tracer).not.toBeVisible()
      await expect(page.getByTestId('network-detail-dialog')).toBeVisible()
      await expect(page.getByTestId(mode === 'vwan' ? 'vwan-app' : 'aznet-app')).toHaveAttribute('data-inventory-selection', 'vm:a')
      await openPacketTrace(page, language)
      const manualSource = JSON.stringify(['workload', 'vm-b', 'nic-b', 'ip-b'])
      await panel.getByLabel(t('Packet source'), { exact: true }).selectOption(manualSource)
      await page.keyboard.press('Escape')
      await expect(tracer).not.toBeVisible()
      await openPacketTrace(page, language)
      await expect(panel.getByLabel(t('Packet source'), { exact: true })).toHaveValue(manualSource)
      expect(await page.evaluate((key) => {
        const saved = JSON.parse(localStorage.getItem(key)!)
        return saved.topology ?? saved
      }, key)).toEqual(topology)
    })
  }
}

test('Private Link authoring binds overlapping consumers to an original provider and survives reopening', async ({ page }) => {
  const topology = privateLinkTopology()
  topology.inventory!.privateLinkServices = []
  topology.inventory!.privateEndpointConnections = []
  delete topology.vnets[2].subnets[0].privateLinkServiceNetworkPolicies
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/?mode=full')
  const open = async (id: string) => {
    await page.getByTestId(`aznet-select-vnet-${id}`).locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const dialog = page.getByTestId('network-detail-dialog')
    await openNetworkConfiguration(page)
    await dialog.getByTestId('private-link-editor').locator('summary').click()
    return dialog
  }
  let dialog = await open('provider')
  const form = dialog.getByTestId('create-private-link-service')
  await form.getByLabel('Service name', { exact: true }).fill('Declared private service')
  await form.getByLabel('Provider NAT subnet', { exact: true }).selectOption('provider-nat')
  await form.getByLabel('Provider NAT IPv4', { exact: true }).fill('10.91.1.4')
  await form.getByLabel('Explicitly disable Private Link Service network policies on this NAT subnet', { exact: true }).check()
  await form.getByLabel('Declare successful service provisioning (unverified)', { exact: true }).check()
  await form.getByRole('button', { name: 'Add original service binding', exact: true }).click()
  await expect(dialog.getByTestId('private-link-editor').getByText('Declared private service', { exact: true })).toBeVisible()
  await closeNetworkConfiguration(page)
  await dialog.getByRole('button', { name: 'Close VNet detail', exact: true }).click()
  for (const id of ['a', 'b']) {
    dialog = await open(id)
    const binding = dialog.getByTestId(`private-endpoint-binding-${id}-pe`)
    await binding.getByLabel('Original provider service', { exact: true }).selectOption({ label: 'Declared private service / provider' })
    await binding.getByLabel('Declared connection approval', { exact: true }).selectOption('approved')
    await binding.getByRole('button', { name: 'Save Private Endpoint binding', exact: true }).click()
    await closeNetworkConfiguration(page)
    await dialog.getByRole('button', { name: 'Close VNet detail', exact: true }).click()
  }
  const probe = async (id: string) => {
    const dialog = await open(id), packet = await openPacketTrace(page)
    await packet.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', `${id}-client`, `${id}-client-nic`, `${id}-client-ip`]))
    await packet.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['private-endpoint', `${id}-pe`]))
    await setExactTraffic(packet)
    await packet.getByRole('button', { name: 'Run', exact: true }).click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByText('Private Link ingress: configured', { exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: 'Reply routing: reachable', exact: true })).toBeVisible()
    for (const name of ['Forward routing', 'Reply routing']) {
      const leg = packet.getByRole('region', { name, exact: true })
      await leg.getByText(/^Routing evidence \(/).click()
      await expect(leg.getByTestId('packet-step-tuples')).toHaveCount(2)
    }
    await closePacketTrace(page)
    await closeNetworkConfiguration(page)
    await dialog.getByRole('button', { name: 'Close VNet detail', exact: true }).click()
  }
  await probe('a')
  await probe('b')
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  const saved = await read()
  expect(saved.inventory.privateEndpointConnections).toHaveLength(2)
  await page.reload()
  await probe('b')
  expect(await read()).toEqual(saved)
})

test('composed private NVA SNAT shows both boundaries and conditional inverses after reopening', async ({ page }) => {
  const topology = composedNat()
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  const probe = async () => {
    await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const packet = await openPacketTrace(page)
    await packet.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'client-vm', 'client-nic', 'client-ip']))
    await packet.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'server-vm', 'server-nic', 'server-ip']))
    await setExactTraffic(packet)
    await packet.getByRole('button', { name: 'Run', exact: true }).click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: 'Reply routing: reachable', exact: true })).toBeVisible()
    for (const name of ['Forward routing', 'Reply routing']) {
      const leg = packet.getByRole('region', { name, exact: true })
      await leg.getByText(/^Routing evidence \(/).click()
      await expect(leg.getByTestId('packet-step-tuples')).toHaveCount(2)
    }
    await expect(packet.getByTestId('packet-flow-diagram').getByText('Explicit original NVA guest SNAT policy matches the tuple at this boundary.', { exact: false })).toHaveCount(2)
    await expect(packet.getByTestId('packet-flow-diagram').getByText('Inverse SNAT for this exact conditional response at its original NVA,', { exact: false })).toHaveCount(2)
  }
  await probe()
  await page.reload()
  await probe()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
})

test('isolated overlapping VNets retain distinct endpoint choices, local routing and persistence', async ({ page }) => {
  const topology = overlappingVnets()
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  const open = async () => {
    await page.getByTestId('aznet-select-vnet-a').locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    return openPacketTrace(page)
  }
  let packet = await open()
  const source = packet.getByLabel('Packet source', { exact: true })
  const destination = packet.getByLabel('Packet destination', { exact: true })
  await source.selectOption(JSON.stringify(['workload', 'a-client', 'a-client-nic', 'a-client-ip']))
  await destination.selectOption(JSON.stringify(['workload', 'a-server', 'a-server-nic', 'a-server-ip']))
  await setExactTraffic(packet)
  await packet.getByRole('button', { name: 'Run', exact: true }).click()
  await packet.getByText('All evidence', { exact: true }).click()
  await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
  await expect(packet.getByRole('heading', { name: 'Reply routing: reachable', exact: true })).toBeVisible()
  await destination.selectOption(JSON.stringify(['workload', 'b-server', 'b-server-nic', 'b-server-ip']))
  await packet.getByRole('button', { name: 'Run', exact: true }).click()
  await packet.getByText('All evidence', { exact: true }).click()
  await expect(packet.getByRole('heading', { name: 'Forward routing: unreachable', exact: true })).toBeVisible()
  await expect(packet.getByText('Routing reaches a different network than the selected endpoint; the endpoint identity does not override forwarding.', { exact: true }).first()).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(saved).toEqual(topology)
  await page.reload()
  packet = await open()
  await packet.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'b-client', 'b-client-nic', 'b-client-ip']))
  await packet.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'b-server', 'b-server-nic', 'b-server-ip']))
  await setExactTraffic(packet)
  await packet.getByRole('button', { name: 'Run', exact: true }).click()
  await packet.getByText('All evidence', { exact: true }).click()
  await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
})

for (const mode of ['full']) {
  test(`${mode}: VNet details attach coexisting gateways to the original GatewaySubnet`, async ({ page }) => {
    const topology = createEmptyAzNetTopology()
    topology.vnets = [{ id: 'network', name: 'Network', role: 'hub', region: 'westeurope', prefixes: ['10.0.0.0/16'],
      subnets: [{ id: 'gateway', name: 'GatewaySubnet', prefix: '10.0.255.0/27' },
        { id: 'firewall', name: 'AzureFirewallSubnet', prefix: '10.0.1.0/26' }],
      gateways: [
        { id: 'vpn', name: 'Original VPN', kind: 'Vpn', asn: 65515, enabled: true, bgpEnabled: true },
        { id: 'er', name: 'Original ER', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true },
      ], appliances: [{ id: 'fw', name: 'Original firewall', kind: 'azure-firewall', subnetId: 'firewall',
        privateIp: '10.0.1.4', enableIpForwarding: true, staticRoutes: [] }] }]
    await page.addInitScript(topology => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.goto(`/?mode=${mode}`)
    const open = async () => {
      await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
      await openSelectedVnetDetail(page)
      const dialog = page.getByTestId('network-detail-dialog')
      const subnet = dialog.locator('[data-subnet-id="gateway"]')
      for (const id of ['vpn', 'er']) {
        await expect(subnet.locator(`[data-entity-id="${id}"]`)).toHaveCount(1)
        await expect(subnet.locator(`[data-attachment-edge="gateway:${id}"]`)).toHaveAttribute('d', /^M /)
        await expect(dialog.locator(`[data-original-entity="gateway:${id}"]`)).toHaveCount(1)
      }
      await expect(dialog.locator('[data-subnet-id="firewall"] [data-entity-id="fw"]')).toHaveCount(1)
      await expect(subnet.locator('[data-entity-id="fw"]')).toHaveCount(0)
      await expect(dialog.getByRole('region', { name: 'Network-level associations', exact: true })).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Close VNet detail', exact: true }).click()
    }
    await open()
    await page.reload()
    await open()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
  })
}

function design(mode: string): Topology | AzNetTopology {
  const subnets = [{ id: 'app', name: 'App subnet', prefix: '10.1.1.0/24' }]
  const inventory: NetworkInventory = {
    workloads: [{ id: 'vm:a', name: 'Application', nicIds: ['nic-a'] }, { id: 'vm-b', name: 'Database', nicIds: ['nic-b'] }],
    nics: [
      { id: 'nic-a', name: 'App NIC', owner: { kind: mode === 'vwan' ? 'spoke' : 'vnet', id: 'network' }, ipConfigurations: [{ id: 'ip-a', name: 'Primary', subnetId: 'app', privateIp: '10.1.1.4' }] },
      { id: 'nic-b', name: 'DB NIC', owner: { kind: mode === 'vwan' ? 'spoke' : 'vnet', id: 'network' }, ipConfigurations: [{ id: 'ip-b', name: 'Primary', subnetId: 'app', privateIp: '10.1.1.5' }] },
    ], publicIps: [],
  }
  if (mode === 'vwan') return {
    version: 1, name: 'Detail design', hubs: [], sites: [], connections: [], siteLinks: [],
    spokes: [{ id: 'network', name: 'Network', prefixes: ['10.1.0.0/16'], subnets }], inventory,
  } satisfies Topology
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{ id: 'network', name: 'Network', role: 'standalone', region: 'westeurope', prefixes: ['10.1.0.0/16'],
    subnets, gateways: [], appliances: [], x: 200, y: 200 }]
  topology.inventory = inventory
  return topology
}

async function openSubnetVmFromInspector(page: Page) {
  await page.getByTestId('aznet-select-vnet-network').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure VNet & Elements', exact: true }).click()
  const section = page.getByTestId('aznet-subnet-security-editor').locator('..')
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click()
  await revealInDisclosures(page.getByTestId('aznet-subnet-add-vm-app'))
  await page.getByTestId('aznet-subnet-add-vm-app').click()
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: subnet + VM suggests an unused address and only saves explicitly`, async ({ page }) => {
    test.setTimeout(60_000)
    const topology = graphicalDesign('full')
    if (topology.version !== 2) throw new Error('Expected native Full Hybrid topology')
    topology.vnets[0].appliances[0].privateIp = '10.1.1.6'
    topology.vnets[0].subnets[0].privateEndpoints![0].ipAddress = '10.1.1.7'
    topology.inventory!.loadBalancers![0].frontends = [{ id: 'frontend', name: 'Private frontend', kind: 'private', subnetId: 'app', privateIp: '10.1.1.8' }]
    await page.addInitScript(topology => {
      localStorage.setItem('aznet-ui-preview:v1', 'true')
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await page.getByTestId('aznet-select-vnet-network').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: t('Open VNet detail'), exact: true }).click()
    const detail = page.getByTestId('network-detail-dialog')
    const openFromDetail = async () => {
      await detail.locator('[data-subnet-id="app"] .detail-subnet-target').click({ button: 'right' })
      await detail.getByRole('menuitem', { name: '+ VM', exact: true }).click()
    }
    await openFromDetail()
    const form = page.getByTestId('add-workload-form')
    await expect(form.getByLabel(t('Workload name'), { exact: true })).toBeFocused()
    await expect(form.getByLabel(t('Subnet'), { exact: true })).toHaveValue('app')
    await expect(form.locator('input[name="address"]')).toHaveValue('10.1.1.9')
    expect(await read()).toEqual(topology)
    await form.getByLabel(t('Workload name'), { exact: true }).fill('Cancelled VM')
    await closeNetworkConfiguration(page, language)
    expect(await read()).toEqual(topology)
    await openFromDetail()
    await expect(form.getByLabel(t('Workload name'), { exact: true })).toHaveValue('')
    await expect(form.locator('input[name="address"]')).toHaveValue('10.1.1.9')
    await closeNetworkConfiguration(page, language)
    await detail.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await openSubnetVmFromInspector(page)
    await expect(form).toBeVisible()
    await form.getByLabel(t('Subnet'), { exact: true }).selectOption('second')
    await expect(form.locator('input[name="address"]')).toHaveValue('10.1.2.5')
    await form.getByLabel(t('Subnet'), { exact: true }).selectOption('app')
    await expect(form.locator('input[name="address"]')).toHaveValue('10.1.1.9')
    await form.getByLabel(t('Workload name'), { exact: true }).fill('New subnet VM')
    await form.locator('input[name="address"]').fill('10.1.1.4')
    await form.getByRole('button', { name: t('Add workload and NIC'), exact: true }).click()
    await expect(page.getByTestId('network-configuration-dialog').getByRole('alert')).toContainText('duplicate private address')
    expect(await read()).toEqual(topology)
    await form.locator('input[name="address"]').fill('10.1.1.9')
    await form.getByRole('button', { name: t('Add workload and NIC'), exact: true }).click()
    await expect(page.getByTestId('selected-workload-form')).toBeVisible()
    const saved = await read()
    expect(saved.inventory.workloads).toHaveLength(3)
    expect(saved.inventory.nics).toHaveLength(3)
    const created = saved.inventory.workloads.find((workload: { name: string }) => workload.name === 'New subnet VM')
    expect(saved.inventory.nics.find((nic: { id: string }) => created.nicIds.includes(nic.id))).toMatchObject({
      owner: { kind: 'vnet', id: 'network' },
      ipConfigurations: [{ subnetId: 'app', privateIp: '10.1.1.9', primary: true }],
    })
    await closeNetworkConfiguration(page, language)
    await detail.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await runWorkspaceHistory(page, 'Undo')
    await expect.poll(read).toEqual(topology)
  })
}

test('subnet + VM reports exhausted address space without inventing an allocation', async ({ page }) => {
  const topology = design('full')
  if (topology.version !== 2) throw new Error('Expected native Full Hybrid topology')
  topology.vnets[0].subnets[0].prefix = '10.1.1.0/29'
  topology.vnets[0].subnets.push({ id: 'free', name: 'Free subnet', prefix: '10.1.2.0/24' })
  topology.inventory!.nics[0].ipConfigurations.push({ id: 'last-ip', name: 'Secondary', subnetId: 'app', privateIp: '10.1.1.6' })
  await page.addInitScript(topology => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  await openSubnetVmFromInspector(page)
  const form = page.getByTestId('add-workload-form')
  await expect(form.getByRole('alert')).toHaveText('The subnet has no available usable IPv4 addresses.')
  await expect(form.getByRole('button', { name: 'Add workload and NIC', exact: true })).toBeDisabled()
  await expect(form.locator('input[name="address"]')).toHaveValue('')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(topology)
  await form.getByLabel('Subnet', { exact: true }).selectOption('free')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await expect(form.locator('input[name="address"]')).toHaveValue('10.1.2.4')
  await expect(form.getByRole('button', { name: 'Add workload and NIC', exact: true })).toBeEnabled()
})

function graphicalDesign(mode: string) {
  const topology = design(mode), owner = { kind: mode === 'vwan' ? 'spoke' as const : 'vnet' as const, id: 'network' }
  const subnets = topology.version === 1 ? topology.spokes[0].subnets! : topology.vnets[0].subnets
  subnets.push({ id: 'second', name: 'Second subnet', prefix: '10.1.2.0/24' })
  topology.inventory!.nics[0].ipConfigurations.push({ id: 'ip-second', name: 'Secondary', subnetId: 'second', privateIp: '10.1.2.4' })
  topology.inventory!.publicIps.push({ id: 'nat-pip', name: 'NAT public IP', address: '20.50.60.80', sku: 'Standard', allocation: 'Static' })
  topology.inventory!.natGateways = [{ id: 'nat-original', name: 'Shared NAT', owner, sku: 'Standard', subnetIds: ['app', 'second'], publicIpIds: ['nat-pip'] }]
  topology.inventory!.loadBalancers = [{ id: 'lb-original', name: 'Shared LB', owner, sku: 'Standard',
    frontends: [{ id: 'frontend', name: 'Private frontend', kind: 'private', subnetId: 'second', privateIp: '10.1.2.10' }],
    pools: [{ id: 'pool', name: 'Original backends', members: [{ workloadId: 'vm:a', nicId: 'nic-a', ipConfigurationId: 'ip-a' }] }],
    probes: [], rules: [], inboundNatRules: [], outboundRules: [] }]
  topology.application = { version: 1, services: [{ id: 'service-original', name: 'Declared application', kind: 'application-gateway', owner,
    references: [{ kind: 'subnet', owner, id: 'app' }], unsupportedFeatures: [] }], dnsProfiles: [] }
  if (topology.version === 2) {
    const vnet = topology.vnets[0]
    vnet.subnets[0].privateEndpoints = [{ id: 'pe-original', name: 'Storage endpoint', ipAddress: '10.1.1.9', serviceName: 'storage' }]
    vnet.subnets.push({ id: 'transit', name: 'VirtualNetworkApplianceSubnet', prefix: '10.1.3.0/24' },
      { id: 'ars-subnet', name: 'RouteServerSubnet', prefix: '10.1.4.0/27' },
      { id: 'firewall-subnet', name: 'AzureFirewallSubnet', prefix: '10.1.5.0/26' })
    vnet.appliances = [
      { id: 'nva-original', name: 'Original NVA', kind: 'nva-vm', subnetId: 'app', privateIp: '10.1.1.8', enableIpForwarding: true, staticRoutes: [] },
      { id: 'vnra-original', name: 'Original VNRA', kind: 'vnra', subnetId: 'transit', privateIp: '10.1.3.4', enableIpForwarding: true, staticRoutes: [] },
      { id: 'firewall-original', name: 'Original Firewall', kind: 'azure-firewall', subnetId: 'firewall-subnet', privateIp: '10.1.5.4', enableIpForwarding: true, staticRoutes: [] },
    ]
    vnet.gateways = [{ id: 'gateway-original', name: 'Original gateway', kind: 'ExpressRoute', asn: 65515, enabled: true, bgpEnabled: true }]
    vnet.routeServer = { id: 'ars-original', name: 'Original ARS', subnetId: 'ars-subnet', enabled: true, branchToBranchTraffic: false, hubRoutingPreference: 'ASPath', peerApplianceIds: [] }
  } else {
    topology.hubs = [{ id: 'hub', name: 'Hub', region: 'westeurope', preference: 'ExpressRoute', routingIntent: { private: false, internet: false, privatePrefixes: [] } }]
    topology.spokes[0].hubId = 'hub'
    topology.sites = [{ id: 'nva-original', name: 'Original NVA', role: 'spoke-nva', asn: 65001, prefixes: [] }]
    topology.connections = [{ id: 'nva-connection', name: 'Original NVA association', hubId: 'hub', siteId: 'nva-original', spokeId: 'network',
      transport: 'SpokeNVA', peerIp: '10.1.1.8', enabled: true, learnSiteRoutes: true, inbound: [], outbound: [] }]
  }
  return topology.version === 1 ? validateTopology(topology) : topology
}

for (const mode of ['full'] as const) {
  test(`graphical detail ${mode}: original attachment references, keyboard actions, edits and history`, async ({ page }) => {
    const topology = graphicalDesign(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
    await page.setViewportSize({ width: mode === 'hub-spoke' ? 390 : 1440, height: 1000 })
    await page.goto(`/?mode=${mode}`)
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption(mode === 'hub-spoke' ? 'dark' : 'light')
    await page.keyboard.press('Escape')
    const read = () => page.evaluate((key) => { const saved = JSON.parse(localStorage.getItem(key)!); return saved.topology ?? saved }, key)
    const node = mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')
    await node.locator('rect').nth(1).click()
    const opener = page.getByTestId('aznet-select-vnet-network')
    const before = await read()
    await openSelectedVnetDetail(page, 'network')
    const dialog = page.getByTestId('network-detail-dialog')
    const app = dialog.locator('[data-subnet-id="app"]'), second = dialog.locator('[data-subnet-id="second"]')
    for (const container of [app, second]) {
      await expect(container.locator('[data-entity-id="nic-a"]')).toHaveCount(1)
      await expect(container.locator('[data-entity-id="nat-original"]')).toHaveCount(1)
      await expect(container.locator('[data-entity-id="lb-original"]')).toHaveCount(container === second ? 1 : 0)
      for (const id of ['nic-a', 'nat-original']) {
        await expect(container.locator(`[data-entity-id="${id}"] .detail-device-target`))
          .toHaveAccessibleDescription(`${id} · Original entity; 2 declared subnet associations`)
      }
    }
    await expect(dialog.locator('[data-original-entity="load-balancer:lb-original"]')).toHaveCount(1)
    await expect(dialog.locator('[data-lb-id="lb-original"][data-lb-relationship="backend"]')).toHaveCount(1)
    await expect(dialog.locator('[data-lb-id="lb-original"][data-lb-relationship="frontend"]')).toHaveCount(1)
    await expect(app.locator('[data-entity-id="nic-a"]')).toContainText('10.1.1.4')
    await expect(app.locator('[data-entity-id="nic-a"]')).not.toContainText('10.1.2.4')
    await expect(second.locator('[data-entity-id="nic-a"]')).toContainText('10.1.2.4')
    await expect(second.locator('[data-entity-id="service-original"]')).toHaveCount(0)
    await expect(app.locator('[data-entity-id="service-original"]')).toHaveCount(1)
    if (mode !== 'vwan') {
      for (const [id, subnetId] of [['nva-original', 'app'], ['vnra-original', 'transit'], ['firewall-original', 'firewall-subnet'], ['ars-original', 'ars-subnet'], ['pe-original', 'app']]) {
        await expect(dialog.locator(`[data-subnet-id="${subnetId}"] [data-entity-id="${id}"]`)).toHaveCount(1)
      }
      await expect(dialog.getByRole('region', { name: 'Network-level associations', exact: true }).locator('[data-entity-id="gateway-original"]')).toHaveCount(1)
      await expect(dialog.locator('[data-subnet-id] [data-entity-id="gateway-original"]')).toHaveCount(0)
    } else await expect(dialog.getByRole('region', { name: 'Network-level associations', exact: true }).locator('[data-entity-id="nva-original"]')).toHaveCount(1)
    const subnetTarget = app.getByRole('button', { name: 'Subnet: App subnet 10.1.1.0/24', exact: true })
    await subnetTarget.focus()
    await page.keyboard.press('Shift+F10')
    const menu = dialog.getByRole('menu', { name: 'App subnet', exact: true })
    await expect(menu.getByRole('menuitem', { name: 'Subnet NSG', exact: true })).toBeVisible()
    if (mode !== 'vwan') await expect(menu.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(subnetTarget).toBeFocused()
    expect(await read()).toEqual(before)
    const nic = app.getByRole('button', { name: 'NIC: App NIC', exact: true })
    await nic.click({ button: 'right' })
    await dialog.getByRole('menuitem', { name: 'Edit workload: Application', exact: true }).click()
    const form = dialog.getByTestId('selected-workload-form')
    await expect(form.getByLabel('Workload name', { exact: true })).toBeFocused()
    await form.getByLabel('Workload name', { exact: true }).fill('Renamed original')
    await form.getByRole('button', { name: 'Save workload', exact: true }).click()
    await expect(app.locator('[data-entity-id="nic-a"]')).toContainText('Renamed original')
    await expect(second.locator('[data-entity-id="nic-a"]')).toContainText('Renamed original')
    expect((await read()).inventory.workloads[0]).toMatchObject({ id: 'vm:a', name: 'Renamed original', nicIds: ['nic-a'] })
    await closeNetworkConfiguration(page)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    await runWorkspaceHistory(page, 'Undo')
    await expect.poll(async () => (await read()).inventory.workloads[0].name).toBe('Application')
    await runWorkspaceHistory(page, 'Redo')
    await openSelectedVnetDetail(page, 'network')
    await openNetworkConfiguration(page)
    await expect(form.getByLabel('Workload name', { exact: true })).toHaveValue('Renamed original')
    await expect(dialog.getByRole('button', { name: 'Renamed original', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const persisted = await read()
    const expected = structuredClone(before)
    expected.inventory.workloads[0].name = 'Renamed original'
    expect(persisted).toEqual(expected)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await closeNetworkConfiguration(page)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
  })
}

test('graphical detail native shared actions release the modal for original subnet and appliance inspectors', async ({ page }) => {
  const topology = graphicalDesign('full')
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
  const dialog = page.getByTestId('network-detail-dialog')
  await openSelectedVnetDetail(page, 'network')
  const appliance = dialog.getByRole('button', { name: 'NVA: Original NVA', exact: true })
  await appliance.focus()
  await page.keyboard.press('ContextMenu')
  await dialog.getByRole('menuitem', { name: 'Disable NIC IP Forwarding', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  await expect.poll(async () => (await read()).vnets[0].appliances[0].enableIpForwarding).toBe(false)
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await read()).vnets[0].appliances[0].enableIpForwarding).toBe(true)
  await openSelectedVnetDetail(page, 'network')
  await appliance.click({ button: 'right' })
  await dialog.getByRole('menuitem', { name: 'Inspect Appliance Subnet Effective Routes', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('aznet-effective-route-table')).toBeVisible()
  await openSelectedVnetDetail(page, 'network')
  await dialog.getByRole('button', { name: 'Subnet: App subnet 10.1.1.0/24', exact: true }).focus()
  await page.keyboard.press('Shift+F10')
  await dialog.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const prefix = page.getByTestId('aznet-subnet-prefix-app')
  await expect(prefix).toBeVisible()
  await prefix.fill('10.1.1.0/25')
  await prefix.press('Tab')
  await expect.poll(async () => (await read()).vnets[0].subnets[0].prefix).toBe('10.1.1.0/25')
  await openSelectedVnetDetail(page, 'network')
  await expect(dialog.locator('[data-subnet-id="app"]').getByText('10.1.1.0/25', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await runWorkspaceHistory(page, 'Undo')
  await expect.poll(async () => (await read()).vnets[0].subnets[0].prefix).toBe('10.1.1.0/24')
})

for (const mode of ['full'] as const) {
  test(`graphical detail ${mode}: bounded attachment pages, search, collapsing and narrow keyboard return`, async ({ page }) => {
    const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    for (let index = 0; index < 140; index++) {
      topology.inventory!.workloads.push({ id: `late-${index}`, name: `Late workload ${index}`, nicIds: [`late-nic-${index}`] })
      topology.inventory!.nics.push({ id: `late-nic-${index}`, name: `Late NIC ${index}`, owner: { kind: mode === 'vwan' ? 'spoke' : 'vnet', id: 'network' },
        ipConfigurations: [{ id: 'primary', name: 'Primary', subnetId: 'app', privateIp: `10.1.1.${index + 10}` }] })
    }
    topology.inventory!.nics.push({ id: 'orphan', name: 'Orphan NIC', owner: { kind: mode === 'vwan' ? 'spoke' : 'vnet', id: 'network' },
      ipConfigurations: [{ id: 'primary', name: 'Primary', subnetId: 'app', privateIp: '10.1.1.250' }] })
    await page.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/?mode=${mode}`)
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption('dark')
    await page.keyboard.press('Escape')
    await page.locator(mode === 'vwan' ? '.spoke-node[data-node-id="network"]' : '[data-testid="aznet-select-vnet-network"]').locator('rect').nth(1).click()
    const opener = page.getByTestId('aznet-select-vnet-network')
    const before = await page.evaluate((key) => localStorage.getItem(key), key)
    await openSelectedVnetDetail(page, 'network')
    const dialog = page.getByTestId('network-detail-dialog')
    await expect(dialog.getByTestId('detail-device')).toHaveCount(12)
    await dialog.getByRole('button', { name: 'Next attachments', exact: true }).click()
    await expect(dialog.locator('[data-entity-id="nic-a"]')).toHaveCount(0)
    await expect(dialog.getByTestId('detail-device')).toHaveCount(12)
    await dialog.getByLabel('Search attached entities', { exact: true }).fill('late-139')
    await expect(dialog.getByTestId('detail-device')).toHaveCount(1)
    const nic = dialog.getByRole('button', { name: 'NIC: Late NIC 139', exact: true })
    await nic.focus()
    await page.keyboard.press('ContextMenu')
    await expect(dialog.getByRole('menuitem', { name: 'Edit workload: Late workload 139', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(nic).toBeFocused()
    await page.keyboard.press('ContextMenu')
    await dialog.getByRole('menuitem', { name: 'NIC NSG', exact: true }).click()
    const nsg = dialog.getByTestId('nsg-editor-nic-late-nic-139')
    await expect(nsg.locator('summary').first()).toBeFocused()
    await expect(dialog.getByTestId('selected-workload-form').getByLabel('Workload name', { exact: true })).toHaveValue('Late workload 139')
    await closeNetworkConfiguration(page)
    await dialog.getByLabel('Search attached entities', { exact: true }).fill('orphan')
    const orphan = dialog.getByRole('button', { name: 'NIC: Orphan NIC', exact: true })
    await orphan.focus()
    await page.keyboard.press('ContextMenu')
    await expect(dialog.getByRole('menuitem', { name: 'NIC NSG', exact: true })).toBeDisabled()
    await expect(dialog.getByTestId('nsg-editor-nic-orphan')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(orphan).toBeFocused()
    await openNetworkConfiguration(page)
    await dialog.locator('.detail-workload-inventory > summary').click()
    await expect(dialog.getByRole('button', { name: 'Late workload 139', exact: true })).not.toBeVisible()
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await closeNetworkConfiguration(page)
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(before)
    await openSelectedVnetDetail(page, 'network')
    await expect(dialog.getByTestId('detail-device')).toHaveCount(12)
    await expect(dialog.getByRole('button', { name: 'Previous attachments', exact: true })).toBeDisabled()
  })
}

for (const mode of ['full'] as const) {
  test(`scoped NSG ${mode}: original edits, intersection, stateful response and Japanese narrow evidence`, async ({ page }) => {
    const topology = design(mode), key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/?mode=${mode}`)
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption('dark')
    await page.keyboard.press('Escape')
    const node = mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')
    await node.locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const dialog = page.getByTestId('network-detail-dialog')
    const subnet = dialog.getByTestId('nsg-editor-subnet-app'), nic = dialog.getByTestId('nsg-editor-nic-nic-a')
    await openNetworkConfiguration(page)
    await dialog.locator('[data-configuration-subnet="app"] > summary').click()
    await subnet.locator('summary').first().click()
    await subnet.getByLabel('NSG name', { exact: true }).fill('Subnet policy')
    await subnet.getByRole('button', { name: 'Declare default-only NSG', exact: true }).click()
    await subnet.getByLabel('NSG rule name', { exact: true }).fill('DenyWeb')
    await subnet.getByLabel('NSG direction', { exact: true }).selectOption('outbound')
    await subnet.getByLabel('NSG action', { exact: true }).selectOption('deny')
    await subnet.getByLabel('NSG destination ports', { exact: true }).fill('443')
    await subnet.getByRole('button', { name: 'Save NSG rule', exact: true }).click()
    await nic.locator('summary').first().click()
    await nic.getByLabel('NSG name', { exact: true }).fill('NIC policy')
    await nic.getByRole('button', { name: 'Declare default-only NSG', exact: true }).click()
    await nic.getByLabel('NSG rule name', { exact: true }).fill('AllowWeb')
    await nic.getByLabel('NSG direction', { exact: true }).selectOption('outbound')
    await nic.getByLabel('NSG destination ports', { exact: true }).fill('443')
    await nic.getByRole('button', { name: 'Save NSG rule', exact: true }).click()
    const packet = await openPacketTrace(page)
    await packet.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
    await packet.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'vm-b', 'nic-b', 'ip-b']))
    await setExactTraffic(packet, 'en', { destinationPort: 443 })
    const trace = packet.getByRole('button', { name: 'Run', exact: true })
    await trace.click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
    await expect(packet.getByTestId('packet-nsg-result').getByRole('heading', { name: 'NSG filtering: denied', exact: true })).toBeVisible()
    await closePacketTrace(page)
    await subnet.getByRole('button', { name: 'Delete NSG rule', exact: true }).click()
    await expect(subnet.getByLabel('NSG rule name', { exact: true })).toHaveValue('')
    await openPacketTrace(page)
    await setExactTraffic(packet, 'en', { destinationPort: 443 })
    await trace.click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByTestId('packet-nsg-result').getByRole('heading', { name: 'NSG filtering: allowed', exact: true })).toBeVisible()
    const response = packet.getByTestId('packet-nsg-result').locator('details').last()
    await response.locator('summary').click()
    await expect(response.getByText('Conditional response uses the allowed flow record, not newly initiated reverse rules. No live session is observed.', { exact: true })).toBeVisible()
    const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
    const persisted = saved.topology ?? saved
    expect(persisted.inventory.networkSecurityGroups).toHaveLength(2)
    expect(persisted.inventory.nsgAssociations.map((binding: { target: { id: string } }) => binding.target.id).sort()).toEqual(['app', 'nic-a'])
    expect(persisted.version).toBe(mode === 'vwan' ? 1 : 2)
    expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    const input: PlatformRequest = {
      contractVersion: 1, operation: 'simulate', document: { mode, topology: persisted },
      packet: {
        source: { kind: 'workload', workloadId: 'vm:a', nicId: 'nic-a', ipConfigurationId: 'ip-a' },
        target: { kind: 'workload', workloadId: 'vm-b', nicId: 'nic-b', ipConfigurationId: 'ip-b' },
        protocol: 'tcp', sourcePort: 49152, destinationPort: 443
      }
    }
    expect(await page.evaluate(async (input) => {
      const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
      return module.runBrowserSimulation(input)
    }, input)).toEqual(executePlatform(input))
    await page.keyboard.press('Escape')
    await closeNetworkConfiguration(page)
    await page.keyboard.press('Escape')
    if (mode === 'full') await expect(page.getByTestId('aznet-subnet-nsg-pill').locator('text')).toHaveText('NSG 2')
    else await expect(page.getByTestId('vwan-spoke-nsg-pill').locator('text')).toHaveText('NSG 2')
    await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
    await page.reload()
    await node.locator('rect').nth(1).click()
    await openSelectedVnetDetail(page, 'network')
    await openNetworkConfiguration(page, 'ja')
    await dialog.locator('[data-configuration-subnet="app"] > summary').click()
    await subnet.locator('summary').first().click()
    await expect(subnet.getByLabel('NSG の関連付け', { exact: true })).toBeVisible()
    await expect(subnet.getByRole('button', { name: 'NSG ルールを保存', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'en'))
    await page.reload()
    await node.locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page)
    await dialog.getByRole('button', { name: 'Application', exact: true }).click()
    await dialog.getByRole('button', { name: 'Remove workload and NICs', exact: true }).click()
    const afterDelete = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
    const pruned = afterDelete.topology ?? afterDelete
    expect(pruned.inventory.workloads.map((workload: { id: string }) => workload.id)).toEqual(['vm-b'])
    expect(pruned.inventory.nics.map((nic: { id: string }) => nic.id)).toEqual(['nic-b'])
    expect(pruned.inventory.networkSecurityGroups).toHaveLength(2)
    expect(pruned.inventory.nsgAssociations.map((binding: { target: { id: string } }) => binding.target.id)).toEqual(['app'])
  })
}

for (const mode of ['full'] as const) {
  for (const narrow of [false, true]) {
    test(`${mode}: ${narrow ? 'narrow dark' : 'wide light'} detail edits original entities and preserves canvas state`, async ({ page }) => {
      const topology = design(mode)
      const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
      await page.addInitScript(({ key, value }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
      }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
      await page.setViewportSize({ width: narrow ? 390 : 1440, height: narrow ? 844 : 1000 })
      await page.goto(`/?mode=${mode}`)
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Theme', { exact: true }).selectOption(narrow ? 'dark' : 'light')
      await page.keyboard.press('Escape')
      const node = mode === 'vwan' ? page.locator('.spoke-node[data-node-id="network"]') : page.getByTestId('aznet-select-vnet-network')
      const focusNode = mode === 'vwan' ? node : page.getByTestId('aznet-select-vnet-network')
      await node.locator('rect').nth(1).click()
      const opener = page.getByTestId('aznet-select-vnet-network')
      await openSelectedVnetDetail(page, 'network')
      const dialog = page.getByTestId('network-detail-dialog')
      const svg = page.locator(mode === 'vwan' ? 'svg.diagram' : '[data-testid="aznet-diagram-svg"]')
      const viewBox = await svg.getAttribute('viewBox')
      await expect(dialog).toHaveAccessibleName('VNet detail: Network')
      const close = dialog.getByRole('button', { name: 'Close VNet detail', exact: true })
      await expect(close).toBeFocused()
      const contrast = await close.evaluate((button) => {
        const rgb = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number)
        const luminance = (color: string) => rgb(color).map((value) => {
          const c = value / 255
          return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
        }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0)
        const style = getComputedStyle(button), foreground = luminance(style.color), background = luminance(style.backgroundColor)
        return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)
      })
      expect(contrast).toBeGreaterThanOrEqual(4.5)
      await page.keyboard.press('Shift+Tab')
      expect(await dialog.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true)
      await page.keyboard.press('Tab')
      await expect(close).toBeFocused()
      expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
      const bounds = await dialog.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(narrow ? 391 : 1441)
      await openNetworkConfiguration(page)
      const form = dialog.getByTestId('add-workload-form')
      await form.getByLabel('Workload name', { exact: true }).fill('New VM')
      await form.getByLabel('Subnet', { exact: true }).selectOption('app')
      await form.getByLabel('Private IPv4 address (blank means unknown)', { exact: true }).fill('10.1.1.6')
      await expect(form.getByLabel('Public IPv4 address (blank means unknown)', { exact: true })).toBeDisabled()
      if (!narrow) {
        await form.getByLabel('Declare public IP association', { exact: true }).check()
        await form.getByLabel('Public IPv4 address (blank means unknown)', { exact: true }).fill('20.50.60.80')
      }
      await form.getByRole('button', { name: 'Add workload and NIC', exact: true }).click()
      await expect(dialog.getByRole('button', { name: 'New VM', exact: true })).toBeVisible()
      await expect.poll(async () => {
        const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
        return (saved.topology ?? saved).inventory.workloads.length
      }).toBe(3)
      if (!narrow) await expect(dialog.getByText('20.50.60.80', { exact: true })).toBeVisible()
      const packet = await openPacketTrace(page)
      await packet.getByLabel('Packet source', { exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
      await packet.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'vm-b', 'nic-b', 'ip-b']))
      await setExactTraffic(packet)
      await packet.getByRole('button', { name: 'Run', exact: true }).click()
      await packet.getByText('All evidence', { exact: true }).click()
      await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
      await expect(packet.getByRole('heading', { name: 'Reply routing: reachable', exact: true })).toBeVisible()
      await expect(packet.getByText('Delivery, security and translation readiness: not assessed', { exact: true })).toBeVisible()
      await closePacketTrace(page)
      await closeNetworkConfiguration(page)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()
      expect(await svg.getAttribute('viewBox')).toBe(viewBox)
      if (mode !== 'vwan') await expect(page.getByTestId('aznet-subnet-inventory-pill').locator('text')).toHaveText('VM 3 · NIC 3')
      const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), key))!)
      const persisted = saved.topology ?? saved
      expect(persisted.inventory.workloads.map((workload: { id: string }) => workload.id)).toContain('vm:a')
      expect(persisted.version === 2 ? persisted.vnets[0].x : undefined).toBe(mode === 'vwan' ? undefined : 200)
      await page.reload()
      await node.locator('rect').nth(1).click()
      await openSelectedVnetDetail(page, 'network')
      await openNetworkConfiguration(page)
      await expect(dialog.getByRole('button', { name: 'New VM', exact: true })).toBeVisible()
      await closeNetworkConfiguration(page)
      await close.click()
      await expect(dialog).toHaveCount(0)
      await focusNode.focus()
      await expect(focusNode).toBeFocused()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Open VNet detail', exact: true }).click()
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(focusNode).toBeFocused()
      const input: PlatformRequest = {
        contractVersion: 1, operation: 'simulate', document: { mode, topology: persisted },
        packet: { source: { kind: 'workload', workloadId: 'vm:a', nicId: 'nic-a', ipConfigurationId: 'ip-a' },
          target: { kind: 'workload', workloadId: 'vm-b', nicId: 'nic-b', ipConfigurationId: 'ip-b' },
          protocol: 'udp', sourcePort: 49152, destinationPort: 53 },
      }
      const actual = await page.evaluate(async (input) => {
        const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
        return module.runBrowserSimulation(input)
      }, input)
      expect(actual).toEqual(executePlatform(input))
      expect(actual.packet!.forward.routing).toBe('reachable')
      if (narrow) {
        await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
        await page.reload()
        await focusNode.focus()
        await page.keyboard.press('Shift+F10')
        await page.getByRole('menuitem', { name: 'VNet の詳細を開く', exact: true }).click()
        await expect(dialog).toHaveAccessibleName('VNet の詳細: Network')
        await openNetworkConfiguration(page, 'ja')
        await expect(dialog.getByRole('button', { name: 'Application', exact: true })).toBeVisible()
        const translatedPacket = await openPacketTrace(page, 'ja')
        await expect(translatedPacket.getByRole('heading', { name: translate('ja', 'Flow'), exact: true })).toBeVisible()
        await expect(translatedPacket.getByLabel('パケット送信元', { exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
      }

    })
  }
}

for (const narrow of [false, true]) {
  test(`explicit NAT Gateway: ${narrow ? 'narrow dark and Japanese' : 'wide light'} direct egress, tuple evidence and original-state persistence`, async ({ page }) => {
    const topology = design('full')
    if (topology.version !== 2) throw new Error('Mixed topology required')
    topology.vnets[0].subnets[0].defaultOutboundAccess = false
    await page.addInitScript((topology) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.setViewportSize({ width: narrow ? 390 : 1440, height: narrow ? 844 : 1000 })
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption(narrow ? 'dark' : 'light')
    await page.keyboard.press('Escape')
    const node = page.getByTestId('aznet-vnet-network')
    const focusNode = page.getByTestId('aznet-select-vnet-network')
    await node.locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const dialog = page.getByTestId('network-detail-dialog'), editor = dialog.getByTestId('nat-gateway-editor')
    const packet = await openPacketTrace(page)
    await packet.getByRole('combobox', { name: 'Packet source', exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
    await packet.getByRole('combobox', { name: 'Packet destination', exact: true }).selectOption('external')
    await packet.getByLabel('External IPv4 address', { exact: true }).fill('8.8.8.8')
    await setExactTraffic(packet)
    const trace = packet.getByRole('button', { name: 'Run', exact: true })
    await trace.click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByRole('heading', { name: 'Forward routing: unreachable', exact: true })).toBeVisible()
    await closePacketTrace(page)
    await openNetworkConfiguration(page)
    await dialog.locator('[data-configuration-subnet="app"] > summary').click()
    await editor.locator('summary').click()
    await editor.getByLabel('NAT Gateway name', { exact: true }).fill('Declared egress')
    await editor.getByRole('button', { name: 'Add NAT Gateway', exact: true }).click()
    await openPacketTrace(page)
    await setExactTraffic(packet)
    await trace.click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByRole('heading', { name: 'Forward routing: reachable', exact: true })).toBeVisible()
    await expect(packet.getByText('Delivery, security and translation readiness: not assessed', { exact: true })).toBeVisible()
    await closePacketTrace(page)
    await editor.getByLabel('Public IPv4 address (blank means unknown)', { exact: true }).fill('20.40.50.60')
    await editor.getByRole('button', { name: 'Save NAT Gateway', exact: true }).click()
    await openPacketTrace(page)
    await setExactTraffic(packet)
    await trace.click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByText('Conditional response, not a new Internet initiation', { exact: true }).first()).toBeVisible()
    await expect(packet.getByText('Illustrative SNAT configured; delivery and security readiness: not assessed', { exact: true })).toBeVisible()
    await packet.getByRole('region', { name: 'Forward routing', exact: true }).locator('summary').click()
    await expect(packet.getByTestId('packet-step-tuples').first()).toContainText('10.1.1.4:49152')
    await expect(packet.getByTestId('packet-step-tuples').first()).toContainText('20.40.50.60:')
    expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const persisted = await read()
    expect(persisted.vnets[0].subnets[0].defaultOutboundAccess).toBe(false)
    expect(persisted.inventory.natGateways[0]).toMatchObject({ owner: { kind: 'vnet', id: 'network' }, subnetIds: ['app'] })
    const input: PlatformRequest = { contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: persisted },
      packet: { source: { kind: 'workload', workloadId: 'vm:a', nicId: 'nic-a', ipConfigurationId: 'ip-a' },
        target: { kind: 'external', address: '8.8.8.8' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } }
    const worker = await page.evaluate(async (input) => {
      const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
      return module.runBrowserSimulation(input)
    }, input)
    expect(worker).toEqual(executePlatform(input))
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('aznet-subnet-nat-pill')).toHaveCount(1)
    await page.reload()
    await node.locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    await openNetworkConfiguration(page)
    await dialog.locator('[data-configuration-subnet="app"] > summary').click()
    await editor.locator('summary').click()
    await expect(editor.getByLabel('Public IPv4 address (blank means unknown)', { exact: true })).toHaveValue('20.40.50.60')
    await revealInDisclosures(editor.getByRole('button', { name: 'Remove NAT Gateway from all associated subnets', exact: true, includeHidden: true }))
    await editor.getByRole('button', { name: 'Remove NAT Gateway from all associated subnets', exact: true }).click()
    await closeNetworkConfiguration(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('aznet-subnet-nat-pill')).toHaveCount(0)
    await runWorkspaceHistory(page, 'Undo')
    await expect(page.getByTestId('aznet-subnet-nat-pill')).toHaveCount(1)
    expect((await read()).inventory.natGateways[0].id).toBe(persisted.inventory.natGateways[0].id)
    if (narrow) {
      await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
      await page.reload()
      await focusNode.focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'VNet の詳細を開く', exact: true }).click()
      await openNetworkConfiguration(page, 'ja')
      await dialog.locator('[data-configuration-subnet="app"] > summary').click()
      await editor.locator('summary').click()
      await expect(editor.getByLabel('NAT Gateway 名', { exact: true })).toBeVisible()
      await expect(editor.getByRole('button', { name: 'NAT Gateway を保存', exact: true })).toBeVisible()
      expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    }
  })
}

for (const kind of ['azure-firewall', 'nva-vm'] as const) {
  test(`${kind}: original-router SNAT and its own subnet NAT Gateway preserve translated tuples and conditional returns`, async ({ page }) => {
    const topology = design('full')
    if (topology.version !== 2) throw new Error('Mixed topology required')
    topology.vnets[0].subnets[0].defaultOutboundAccess = false
    topology.vnets[0].subnets[0].routeTableId = 'steering'
    topology.vnets[0].subnets.push({ id: 'router-subnet', name: kind === 'azure-firewall' ? 'AzureFirewallSubnet' : 'Router subnet', prefix: '10.1.2.0/24' })
    topology.vnets[0].appliances = [{ id: 'router', name: 'Original router', kind, subnetId: 'router-subnet',
      privateIp: '10.1.2.4', enableIpForwarding: true, staticRoutes: [] }]
    topology.udrTables = [{ id: 'steering', name: 'Steering', disableBgpRoutePropagation: false,
      routes: [{ id: 'default', name: 'Default', prefix: '0.0.0.0/0', nextHopType: 'VirtualAppliance', nextHopIp: '10.1.2.4', enabled: true }] }]
    await page.addInitScript((topology) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.setViewportSize({ width: kind === 'nva-vm' ? 390 : 1440, height: 1000 })
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption(kind === 'nva-vm' ? 'dark' : 'light')
    await page.keyboard.press('Escape')
    await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
    await openSelectedVnetDetail(page)
    const dialog = page.getByTestId('network-detail-dialog')
    const editor = dialog.getByTestId('router-snat-editor')
    await openNetworkConfiguration(page)
    await dialog.locator('[data-configuration-subnet="router-subnet"] > summary').click()
    if (kind === 'azure-firewall') {
      const policy = dialog.getByTestId('firewall-policy-editor')
      await policy.getByRole('button', { name: 'Create and attach policy', exact: true }).click()
      await policy.getByLabel('Router public IPv4 pool (comma-separated; ? means unknown; blank means no declared pool)', { exact: true }).fill('20.40.50.70')
      await policy.getByRole('button', { name: 'Save policy settings', exact: true }).click()
      const filters = policy.getByTestId('firewall-filter-collections')
      await filters.getByLabel('Collection ID', { exact: true }).fill('egress')
      await filters.getByRole('button', { name: 'Save collection', exact: true }).click()
      await filters.getByLabel('Rule ID', { exact: true }).fill('allow-egress')
      await filters.getByRole('button', { name: 'Save rule', exact: true }).click()
    } else {
      await editor.locator('summary').click()
      await editor.getByLabel('Router public IPv4 pool (comma-separated; ? means unknown; blank means no declared pool)', { exact: true }).fill('20.40.50.70')
      await editor.getByRole('button', { name: 'Save router SNAT', exact: true }).click()
    }
    const nat = dialog.locator('[data-configuration-subnet="router-subnet"]').getByTestId('nat-gateway-editor')
    await nat.locator('summary').click()
    await nat.getByLabel('NAT Gateway name', { exact: true }).fill('Router egress')
    await nat.getByLabel('Public IPv4 addresses (comma-separated; blank means unknown)', { exact: true }).fill('20.40.50.60')
    await nat.getByRole('button', { name: 'Add NAT Gateway', exact: true }).click()
    const packet = await openPacketTrace(page)
  await packet.getByRole('combobox', { name: 'Packet source', exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
    await packet.getByRole('combobox', { name: 'Packet destination', exact: true }).selectOption('external')
    await packet.getByLabel('External IPv4 address', { exact: true }).fill('8.8.8.8')
    await setExactTraffic(packet)
    await packet.getByRole('button', { name: 'Run', exact: true }).click()
    await packet.getByText('All evidence', { exact: true }).click()
    await expect(packet.getByRole('heading', { name: 'Reply routing: reachable', exact: true })).toBeVisible()
    await packet.getByRole('region', { name: 'Forward routing', exact: true }).locator('summary').click()
    const tuples = packet.getByRole('region', { name: 'Forward routing', exact: true }).getByTestId('packet-step-tuples')
    await expect(tuples).toHaveCount(2)
    await expect(tuples.nth(0)).toContainText('10.1.2.4:')
    await expect(tuples.nth(1)).toContainText('20.40.50.60:')
    const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    if (kind === 'azure-firewall') {
      expect(persisted.inventory.firewallPolicyAttachments).toEqual([{ applianceId: 'router', policyId: persisted.inventory.firewallPolicies[0].id }])
      expect(persisted.inventory.firewallPolicies[0].snat.publicIpIds).toHaveLength(1)
      expect(persisted.inventory.routerSnatPolicies ?? []).toHaveLength(0)
    } else expect(persisted.inventory.routerSnatPolicies[0]).toMatchObject({ owner: { kind: 'appliance', id: 'router' } })
    expect(persisted.inventory.natGateways[0].subnetIds).toEqual(['router-subnet'])
    const input: PlatformRequest = { contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: persisted },
      packet: { source: { kind: 'workload', workloadId: 'vm:a', nicId: 'nic-a', ipConfigurationId: 'ip-a' },
        target: { kind: 'external', address: '8.8.8.8' }, protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } }
    const worker = await page.evaluate(async (input) => {
      const module = await import(/* @vite-ignore */ '/src/platform/browser.ts')
      return module.runBrowserSimulation(input)
    }, input)
    expect(worker).toEqual(executePlatform(input))
    expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    if (kind === 'nva-vm') {
      await closePacketTrace(page)
      await closeNetworkConfiguration(page)
      await page.keyboard.press('Escape')
      await openWorkspaceMenu(page, 'View')
      await page.getByRole('combobox', { name: 'Language / 言語', exact: true }).selectOption('ja')
      await page.keyboard.press('Escape')
      await page.getByTestId('aznet-select-vnet-network').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'VNet の詳細を開く', exact: true }).click()
      await openNetworkConfiguration(page, 'ja')
      await dialog.locator('[data-configuration-subnet="router-subnet"] > summary').click()
      await editor.locator('summary').click()
      await expect(editor.getByRole('button', { name: 'ルーター SNAT を保存', exact: true })).toBeVisible()
      await expect(editor).toContainText('IP 転送だけでは NAT は有効になりません。')
      expect(await dialog.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true)
    }
  })
}

test('explicitly resolving an unknown captured association is required before claiming instance public egress', async ({ page }) => {
  const topology = design('full')
  if (topology.version !== 2) throw new Error('Mixed topology required')
  topology.vnets[0].subnets[0].defaultOutboundAccess = false
  topology.vnets[0].subnets[0].internetEgressStatus = 'unknown'
  topology.inventory!.publicIps.push({ id: 'pip', name: 'Instance IP', address: '20.40.50.60', sku: 'Standard', allocation: 'Static' })
  topology.inventory!.nics[0].ipConfigurations[0].publicIpId = 'pip'
  await page.addInitScript((topology) => localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology })), topology)
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
  await openSelectedVnetDetail(page)
  const dialog = page.getByTestId('network-detail-dialog'), editor = dialog.getByTestId('nat-gateway-editor')
  const packet = await openPacketTrace(page)
  await packet.getByRole('combobox', { name: 'Packet source', exact: true }).selectOption(JSON.stringify(['workload', 'vm:a', 'nic-a', 'ip-a']))
  await packet.getByRole('combobox', { name: 'Packet destination', exact: true }).selectOption('external')
  await packet.getByLabel('External IPv4 address', { exact: true }).fill('8.8.8.8')
  await setExactTraffic(packet)
  await packet.getByRole('button', { name: 'Run', exact: true }).click()
  await packet.getByText('All evidence', { exact: true }).click()
  await expect(packet.getByText('Delivery, security and translation readiness: not assessed', { exact: true })).toBeVisible()
  await closePacketTrace(page)
  await openNetworkConfiguration(page)
  await dialog.locator('[data-configuration-subnet="app"] > summary').click()
  await editor.locator('summary').click()
  await editor.getByRole('combobox', { name: 'NAT Gateway association', exact: true }).selectOption({ label: 'No explicit NAT Gateway' })
  await openPacketTrace(page)
  await packet.getByRole('button', { name: 'Run', exact: true }).click()
  await packet.getByText('All evidence', { exact: true }).click()
  await expect(packet.getByText('Illustrative SNAT configured; delivery and security readiness: not assessed', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].internetEgressStatus)).toBeUndefined()
})

test('mixed hub controls preserve association, expose a label-propagated custom RIB and render inter-hub transit', async ({ page }) => {
  const topology = design('full')
  if (topology.version !== 2) throw new Error('Mixed topology required')
  topology.vwanHubs = ['a', 'b'].map((suffix) => ({
    id: `hub-${suffix}`, name: `Hub ${suffix.toUpperCase()}`, region: 'westeurope', preference: 'ASPath',
    routingIntent: { private: false, internet: false },
  }))
  topology.vwanHubs[0].routeTablesStatus = 'unknown'
  topology.vnets[0].vwanHubAttachment = { hubId: 'hub-a', enabled: true }
  topology.vnets.push({ id: 'remote', name: 'Remote', role: 'spoke-vnet', region: 'westeurope', prefixes: ['10.2.0.0/16'],
    subnets: [{ id: 'remote-app', name: 'Remote app', prefix: '10.2.1.0/24' }], gateways: [], appliances: [],
    vwanHubAttachment: { hubId: 'hub-b', enabled: true, hubRouting: {
      status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['defaultRouteTable'], labels: ['blue'],
    } } })
  await page.addInitScript((topology) => {
    if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('aznet-inter-hub-edge')).toHaveCount(0)
  await page.getByTestId('aznet-vwanhub-hub-a').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-inter-hub-edge')).toHaveCount(1)
  const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
  await tools.getByRole('searchbox').fill('hub-a')
  await tools.getByRole('button', { name: 'Select Virtual WAN hub: Hub A', exact: true }).click()
  await tools.getByRole('button', { name: 'Configure virtual hub', exact: true }).click()
  const editor = page.getByTestId('aznet-hub-tables-editor')
  await revealInDisclosures(editor.getByRole('status', { includeHidden: true }))
  await expect(editor.getByRole('status')).toContainText('Hub table scope is unknown.')
  await editor.getByRole('button', { name: 'Add hub table', exact: true }).click()
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  await expect.poll(async () => (await read()).vwanHubs[0].routeTables?.length).toBe(1)
  expect((await read()).vwanHubs[0].routeTablesStatus).toBe('unknown')
  await editor.getByRole('button', { name: 'Use edited hub table scope', exact: true }).click()
  await expect.poll(async () => (await read()).vwanHubs[0].routeTablesStatus).toBeUndefined()
  const id = (await read()).vwanHubs[0].routeTables[0].id
  await editor.getByLabel(`Table name ${id}`, { exact: true }).fill('Blue')
  await editor.getByLabel(`Table labels ${id}`, { exact: true }).fill('blue')
  await editor.getByLabel(`Table labels ${id}`, { exact: true }).press('Tab')
  await revealInDisclosures(editor.getByLabel('Associated table Network', { exact: true }))
  await editor.getByLabel('Associated table Network', { exact: true }).selectOption(id)
  await expect.poll(async () => (await read()).vnets[0].vwanHubAttachment.hubRouting.associatedTableId).toBe(id)
  await tools.getByRole('button', { name: 'Inspect Virtual WAN Hub BGP table', exact: true }).click()
  await page.getByLabel('Hub routing table', { exact: true }).selectOption(id)
  await expect(page.getByRole('dialog')).toContainText('10.2.0.0/16')
  await page.reload()
  expect((await read()).vwanHubs[0].routeTables[0]).toMatchObject({ id, name: 'Blue', labels: ['blue'] })
})

test('large inventory remains searchable and rejected edits preserve the original graph and input draft', async ({ page }) => {
  const topology = design('full')
  topology.inventory!.workloads[0].name = 'LongImportedWorkloadName'.repeat(160)
  for (let index = 0; index < 150; index++) {
    topology.inventory!.workloads.push({ id: `late-${index}`, name: `Late ${index}`, nicIds: [`late-nic-${index}`] })
    topology.inventory!.nics.push({ id: `late-nic-${index}`, name: `NIC ${index}`, owner: { kind: 'vnet', id: 'network' },
      ipConfigurations: [{ id: 'primary', name: 'Primary', subnetId: 'app', privateIp: `10.1.1.${index + 10}` }] })
  }
  await page.addInitScript((topology) => localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology })), topology)
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-select-vnet-network').locator('rect').nth(1).click()
  await openSelectedVnetDetail(page)
  const dialog = page.getByTestId('network-detail-dialog')
  await openNetworkConfiguration(page)
  await expect(dialog.locator('.detail-workload')).toHaveCount(100)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await dialog.getByLabel('Search workloads', { exact: true }).fill('late-149')
  await expect(dialog.locator('.detail-workload')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Late 149', exact: true }).click()
  const form = dialog.locator('form').filter({ has: page.getByRole('heading', { name: 'Selected workload', exact: true }) })
  await form.getByLabel('Workload name', { exact: true }).fill('Changed draft')
  await form.getByLabel('Primary · Private IPv4 address (blank means unknown)', { exact: true }).fill('10.9.9.9')
  const before = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await form.getByRole('button', { name: 'Save workload', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('invalid, reserved or duplicate private address')
  await expect(form.getByLabel('Workload name', { exact: true })).toHaveValue('Changed draft')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(before)
  await form.getByLabel('Primary · Private IPv4 address (blank means unknown)', { exact: true }).fill('10.1.1.159')
  await form.getByRole('button', { name: 'Save workload', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Changed draft', exact: true })).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await closeNetworkConfiguration(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByTestId('aznet-subnet-app').focus()
  await expect(page.getByTestId('aznet-subnet-app')).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
  const prefix = page.getByTestId('aznet-subnet-prefix-app')
  const original = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await prefix.fill('')
  await prefix.pressSequentially('10.1.0.0/23')
  await expect(prefix).toHaveValue('10.1.0.0/23')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(original)
  await prefix.press('Tab')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].subnets[0].prefix)).toBe('10.1.0.0/23')
})

for (const mode of ['full']) {
  test(`${mode}: opening legacy detail does not invent workloads, NICs, public IPs or subnets`, async ({ page }) => {
    const topology = design(mode)
    delete topology.inventory
    if (topology.version === 1) delete topology.spokes[0].subnets
    const key = mode === 'vwan' ? 'vwan-visual-topology:v1' : 'aznet-visual-topology:v1'
    await page.addInitScript(({ key, value }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }, { key, value: mode === 'vwan' ? topology : { sampleId: '', topology } })
    await page.goto(`/?mode=${mode}`)
    await page.locator(mode === 'vwan' ? '.spoke-node[data-node-id="network"]' : '[data-testid="aznet-select-vnet-network"]').locator('rect').nth(1).click()
    const before = await page.evaluate((key) => localStorage.getItem(key), key)
    await openSelectedVnetDetail(page)
    const dialog = page.getByTestId('network-detail-dialog')
    await openNetworkConfiguration(page)
    await expect(dialog.getByText('No named workloads are declared. Legacy subnet probes remain available; they are not discovered VMs.', { exact: true })).toBeVisible()
    if (mode === 'vwan') await expect(dialog.getByRole('button', { name: 'Add workload and NIC', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(before)
  })
}
