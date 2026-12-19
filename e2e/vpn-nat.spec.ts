import { openWorkspaceMenu, revealInDisclosures } from './document-action-helpers'
import { expect, test } from '@playwright/test'
import { vpnNatFixture } from '../tests/fixtures/vpn-nat'
import { executePlatform } from '../src/platform/service'
import type { PlatformRequest } from '../src/platform/contract'
import { openPacketTrace, closePacketTrace, setExactTraffic } from './packet-trace-helpers'
import { loadLanguage, translate } from '../src/messages'
import '../src/vpn-nat-messages-ja'
import AxeBuilder from '@axe-core/playwright'

for (const provider of ['classic', 'vwan'] as const) {
  for (const locale of ['en', 'ja'] as const) {
    test(`unified Flow VPN NAT ${provider} ${locale}: explicit owner/direction, stale evidence and bounded tuples`, async ({ page }) => {
      await loadLanguage(locale)
      const t = (message: string) => translate(locale, message)
      const topology = vpnNatFixture(provider)
      const dynamic = locale === 'ja'
      if (dynamic) Object.assign(topology.vpnConnections[0].nat!.rules[0], {
        type: 'Dynamic', externalMapping: '192.168.1.0/28', ipConfigurationId: provider === 'classic' ? 'default' : '0',
      })
      if (!dynamic) topology.vpnConnections.push({
        ...structuredClone(topology.vpnConnections[0]), id: 'other', name: 'Other VPN link', enabled: false,
      })
      topology.sites.push({ id: 'wrong-site', name: 'Wrong original site', asn: 65099, prefixes: ['10.0.0.0/24'] })
      await page.addInitScript(({ topology, locale }) => {
        localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
        localStorage.setItem('vwan-visual-topology:language:v1', locale)
      }, { topology, locale })
      await page.setViewportSize({ width: locale === 'ja' ? 390 : 1440, height: 1000 })
      await page.goto('/?mode=full')
      let panel = await openPacketTrace(page, locale, false)
      await panel.getByLabel(t('Packet source'), { exact: true }).selectOption('site:branch:10.0.0.0/24')
      await panel.getByLabel(t('Packet destination'), { exact: true }).selectOption('subnet:azure:work')
      await setExactTraffic(panel, locale)
      await panel.getByRole('checkbox', { name: t('Assess connection-owned VPN NAT'), exact: true }).check()
      const connection = () => panel.getByLabel(t('VPN NAT connection'), { exact: true })
      const direction = () => panel.getByLabel(t('VPN initiation direction'), { exact: true })
      const run = () => panel.getByRole('button', { name: t('Run'), exact: true })
      await expect(connection()).toHaveValue('')
      await expect(direction()).toHaveValue('')
      await expect(run()).toBeDisabled()
      await connection().selectOption('vpn')
      await direction().selectOption('ingress')
      await expect(run()).toBeDisabled()
      await panel.getByLabel(t('VPN source IPv4'), { exact: true }).fill('10.0.0.4')
      await panel.getByLabel(t('VPN destination IPv4'), { exact: true }).fill('192.168.2.5')
      await expect(panel.getByTestId('vpn-nat-packet-result')).toHaveCount(0)
      await run().click()
      const output = () => panel.getByTestId('vpn-nat-packet-result')
      await expect(output().getByTestId('vpn-nat-forward')).toContainText(t('reachable'))
      await expect(output().getByTestId('vpn-nat-reply')).toContainText(t('reachable'))
      await expect(output()).toContainText('10.0.0.4:49152 → 192.168.2.5:443')
      await expect(output()).toContainText(dynamic ? '192.168.1.0/28:1-65535' : '192.168.1.4:49152 → 10.0.0.5:443')
      await expect(output()).toContainText(t('Conditional VPN reply is paired with this request, not an independent reverse initiation.'))
      await expect(output().locator('.flow-path-hop')).toHaveCount(4)
      await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
      expect(await output().evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      await page.screenshot({ path: test.info().outputPath('vpn-flow.png'), fullPage: true })
      const accessibility = await new AxeBuilder({ page }).include('[data-testid="flow-explorer"]').analyze()
      expect(accessibility.violations).toEqual([])
      await direction().selectOption('egress')
      await expect(output()).toHaveCount(0)
      await direction().selectOption('ingress')
      await expect(output()).toHaveCount(0)
      await closePacketTrace(page, locale)
      panel = await openPacketTrace(page, locale, false)
      await expect(connection()).toHaveValue('vpn')
      await expect(direction()).toHaveValue('ingress')
      await expect(output()).toHaveCount(0)
      await run().click()
      await expect(output()).toBeVisible()
      if (provider === 'classic' && locale === 'en') {
        await closePacketTrace(page, locale)
        const tools = page.getByRole('complementary', { name: 'Workspace controls', exact: true })
        const toggle = page.getByRole('button', { name: 'Workspace controls', exact: true })
        if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
        await tools.getByRole('searchbox').fill('vpn')
        await tools.getByTitle('Object ID: vpn', { exact: true }).click()
        if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
        await tools.getByRole('button', { name: 'Configure VPN Connection', exact: true }).click()
        const editor = page.getByTestId('aznet-hybrid-connection-editor')
        await editor.getByLabel('Connection name', { exact: true }).fill('Edited original connection')
        await editor.getByRole('button', { name: 'Save connection routing', exact: true }).click()
        await expect(editor.getByRole('alert')).toHaveCount(0)
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vpnConnections[0].name))
          .toBe('Edited original connection')
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: '↶ Undo', exact: true }).click()
        panel = await openPacketTrace(page, locale, false)
        await expect(output()).toHaveCount(0)
        await run().click()
        await expect(output()).toBeVisible()
      }
      if (!dynamic) {
        await panel.getByLabel(t('Packet source'), { exact: true }).selectOption('site:wrong-site:10.0.0.0/24')
        await run().click()
        await expect(panel.getByRole('alert')).toHaveText(t('The selected site must belong to the original VPN connection and crossing direction.'))
        await expect(output()).toHaveCount(0)
        await panel.getByLabel(t('Packet source'), { exact: true }).selectOption('site:branch:10.0.0.0/24')
        await connection().selectOption('other')
        await expect(output()).toHaveCount(0)
        await run().click()
        await expect(output().getByTestId('vpn-nat-forward')).toContainText('disabled')
        await expect(output().getByTestId('vpn-nat-forward').locator('.packet-outcome')).toHaveText(t('not-assessed'))
      } else {
        await panel.getByLabel(t('Packet source'), { exact: true }).selectOption('subnet:azure:work')
        await panel.getByLabel(t('Packet destination'), { exact: true }).selectOption('site:branch:10.0.0.0/24')
        await panel.getByLabel(t('VPN source IPv4'), { exact: true }).fill('10.0.0.5')
        await panel.getByLabel(t('VPN destination IPv4'), { exact: true }).fill('192.168.1.0')
        await direction().selectOption('egress')
        await run().click()
        await expect(output().getByTestId('vpn-nat-forward').locator('.packet-outcome')).toHaveText(t('unreachable'))
        await expect(output().getByTestId('vpn-nat-reply').locator('.flow-path-hop')).toHaveCount(0)
      }
      await panel.getByRole('checkbox', { name: t('Assess connection-owned VPN NAT'), exact: true }).uncheck()
      await panel.getByLabel(t('Packet source'), { exact: true }).selectOption('subnet:azure:work')
      await panel.getByLabel(t('Packet destination'), { exact: true }).selectOption('subnet:azure:work')
      await panel.getByLabel(t('Assumed source IPv4 address'), { exact: true }).fill('10.0.0.4')
      await panel.getByLabel(t('Assumed destination IPv4 address'), { exact: true }).fill('10.0.0.5')
      await run().click()
      await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
      await expect(output()).toHaveCount(0)
      await expect(panel.getByText(t('Inputs or topology changed. Run Flow again for current evidence.'), { exact: true })).toHaveCount(0)
    })
  }
}

test('VPN Flow preserves an original workload and a blocked return, rejecting a translated endpoint mismatch', async ({ page }) => {
  const topology = vpnNatFixture()
  topology.inventory = { publicIps: [], workloads: [{ id: 'vm', name: 'Original VM', nicIds: ['nic'] }],
    nics: [{ id: 'nic', name: 'Original NIC', owner: { kind: 'vnet', id: 'azure' },
      ipConfigurations: [{ id: 'ip', name: 'Primary', subnetId: 'work', privateIp: '10.0.0.5' }] }] }
  topology.udrTables.push({ id: 'deny', name: 'Return blackhole', disableBgpRoutePropagation: false,
    routes: [{ id: 'deny-route', name: 'Deny reply', prefix: '192.168.1.0/24', nextHopType: 'None', enabled: true }] })
  topology.vnets[0].subnets[0].routeTableId = 'deny'
  await page.addInitScript((topology) => localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology })), topology)
  await page.goto('/?mode=full')
  const panel = await openPacketTrace(page, 'en', false)
  await panel.getByLabel('Packet source', { exact: true }).selectOption('site:branch:10.0.0.0/24')
  await panel.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'vm', 'nic', 'ip']))
  await setExactTraffic(panel)
  await panel.getByRole('checkbox', { name: 'Assess connection-owned VPN NAT', exact: true }).check()
  await panel.getByLabel('VPN NAT connection', { exact: true }).selectOption('vpn')
  await panel.getByLabel('VPN initiation direction', { exact: true }).selectOption('ingress')
  await panel.getByLabel('VPN source IPv4', { exact: true }).fill('10.0.0.4')
  await panel.getByLabel('VPN destination IPv4', { exact: true }).fill('192.168.2.5')
  const run = panel.getByRole('button', { name: 'Run', exact: true }), result = panel.getByTestId('vpn-nat-packet-result')
  await run.click()
  await expect(result.getByTestId('vpn-nat-forward').locator('.packet-outcome')).toHaveText('reachable')
  await expect(result.getByTestId('vpn-nat-reply').locator('.packet-outcome')).toHaveText('unreachable')
  await expect(result).toContainText('Original VM / Original NIC')
  await expect(result).toContainText('deny-route')
  await panel.getByLabel('Packet destination', { exact: true }).selectOption('subnet:azure:work')
  await run.click()
  await expect(panel.getByRole('alert')).toHaveText('This address is already declared in the VNet. Select its real identity or choose another hypothetical address.')
  await expect(result).toHaveCount(0)
  await panel.getByLabel('Packet destination', { exact: true }).selectOption(JSON.stringify(['workload', 'vm', 'nic', 'ip']))
  await panel.getByLabel('VPN destination IPv4', { exact: true }).fill('192.168.2.6')
  await run.click()
  await expect(panel.getByRole('alert')).toHaveText('The VPN tuple does not match the selected original Azure endpoint after translation.')
  await expect(result).toHaveCount(0)
})

for (const provider of ['classic'] as const) {
  test(`${provider}: author original VPN rules, assess both legs, reject dynamic external initiation, persist and localize`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const topology = vpnNatFixture(provider)
    delete topology.vpnConnections[0].nat
    topology.vnets[0].gateways.forEach((gateway) => { delete gateway.vpnNat })
    topology.vwanHubs.forEach((hub) => { delete hub.vpnNat })
    await page.addInitScript((topology) => {
      if (!localStorage.getItem('aznet-visual-topology:v1')) localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    }, topology)
    await page.setViewportSize({ width: provider === 'classic' ? 1440 : 390, height: 1000 })
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'View')
    await page.getByLabel('Theme', { exact: true }).selectOption(provider === 'classic' ? 'light' : 'dark')
    await page.keyboard.press('Escape')
    const configure = async () => {
      const [controls, configure] = await page.evaluate(async () => {
        const { t, loadLanguage, readLanguage } = await import('/src/i18n.ts')
        await loadLanguage(readLanguage())
        return [t('Workspace controls'), t('Configure VPN Connection')]
      })
      const tools = page.getByRole('complementary', { name: controls, exact: true })
      const toggle = page.getByTitle(controls, { exact: true })
      await expect(toggle).toBeVisible()
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
      await tools.getByRole('searchbox').fill('vpn')
      await tools.locator('.workspace-tools-objects button').filter({ hasText: 'VPN link' }).click()
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
      await tools.getByRole('button', { name: configure, exact: true }).click()
      await revealInDisclosures(page.getByTestId('vpn-nat-gateway-editor'))
    }
    await configure()
    await expect(page.getByLabel('Remote static VPN prefixes (BGP disabled)', { exact: true })).toBeVisible()
    const gateway = page.getByTestId('vpn-nat-gateway-editor')
    if (provider === 'classic') {
      await expect(gateway.getByRole('combobox', { name: 'Gateway SKU', exact: true })).toHaveValue('')
      await expect(gateway).toContainText('VpnGw1 and VpnGw1AZ do not support NAT')
      await expect(gateway.getByRole('combobox', { name: 'Classic VPN NAT SKU', exact: true })).toHaveCount(0)
      await gateway.getByRole('button', { name: 'Save VPN NAT gateway capability', exact: true }).click()
      await expect(gateway.getByRole('alert')).toContainText('Select a NAT-supported Gateway SKU above')
      await gateway.getByRole('combobox', { name: 'Gateway SKU', exact: true }).selectOption('VpnGw2AZ')
    }
    await gateway.getByLabel('Enable gateway BGP route translation', { exact: true }).check()
    await gateway.getByRole('button', { name: 'Save VPN NAT gateway capability', exact: true }).click()
    if (provider === 'classic') {
      await expect(gateway.getByRole('combobox', { name: 'Gateway SKU', exact: true })).toHaveValue('VpnGw2AZ')
      await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].gateways[0].sku)).toBe('VpnGw2AZ')
      await gateway.getByRole('combobox', { name: 'Gateway SKU', exact: true }).selectOption('VpnGw3AZ')
      await expect.poll(async () => page.evaluate(() => {
        const gateway = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vnets[0].gateways[0]
        return [gateway.sku, gateway.vpnNat.sku]
      })).toEqual(['VpnGw3AZ', 'VpnGw3AZ'])
      await expect(gateway.getByRole('combobox', { name: 'Gateway SKU', exact: true }).locator('option[value="VpnGw1AZ"]')).toHaveJSProperty('disabled', true)
    }
    const editor = page.getByTestId('vpn-nat-connection-editor')
    await expect(editor.getByRole('status')).toHaveCount(0)
    const addRule = async (name: string, mode: string, external: string) => {
      await editor.getByRole('button', { name: 'New VPN NAT rule', exact: true }).click()
      await editor.getByLabel('VPN NAT rule name', { exact: true }).fill(name)
      await editor.getByRole('combobox', { name: 'VPN NAT mode', exact: true }).selectOption(mode)
      await editor.getByLabel('Internal mapping (pre-NAT IPv4 CIDR)', { exact: true }).fill('10.0.0.0/24')
      await editor.getByLabel('External mapping (post-NAT IPv4 CIDR)', { exact: true }).fill(external)
      await editor.getByLabel('Original on-premises BGP peer IPv4', { exact: true }).fill('172.20.0.1')
      await editor.getByLabel('Configured post-NAT BGP peer IPv4', { exact: true }).fill('172.20.0.1')
      await editor.getByRole('button', { name: 'Save VPN NAT rule', exact: true }).click()
      await expect(editor.getByRole('alert')).toHaveCount(0)
    }
    await addRule('Branch ingress', 'IngressSNAT', '192.168.1.0/24')
    await addRule('Azure egress', 'EgressSNAT', '192.168.2.0/24')
    const packet = page.getByTestId('vpn-nat-packet-inspector')
    const assess = async (source: string, target: string, direction: 'ingress' | 'egress') => {
      await packet.getByRole('combobox', { name: 'VPN initiation direction', exact: true }).selectOption(direction)
      await packet.getByLabel('VPN source IPv4', { exact: true }).fill(source)
      await packet.getByLabel('VPN destination IPv4', { exact: true }).fill(target)
      await packet.getByRole('button', { name: 'Assess VPN NAT packet', exact: true }).click()
    }
    await assess('10.0.0.4', '192.168.2.5', 'ingress')
    await expect(packet.getByTestId('vpn-nat-forward')).toContainText('Forward VPN routing: reachable')
    await expect(packet.getByTestId('vpn-nat-forward')).toContainText('192.168.1.4:49152 → 10.0.0.5:443')
    await expect(packet.getByTestId('vpn-nat-reply')).toContainText('Conditional VPN reply: reachable')
    await expect(packet.getByTestId('vpn-nat-reply')).toContainText('192.168.2.5:443 → 10.0.0.4:49152')
    await editor.getByRole('button', { name: 'Edit VPN NAT rule Branch ingress', exact: true }).click()
    await editor.getByRole('combobox', { name: 'VPN NAT type', exact: true }).selectOption('Dynamic')
    await editor.getByLabel('External mapping (post-NAT IPv4 CIDR)', { exact: true }).fill('192.168.1.0/28')
    if (provider === 'vwan') await editor.getByRole('combobox', { name: 'VPN gateway instance', exact: true }).selectOption('0')
    await editor.getByRole('button', { name: 'Save VPN NAT rule', exact: true }).click()
    await assess('10.0.0.4', '192.168.2.5', 'ingress')
    await expect(packet.getByTestId('vpn-nat-reply')).toContainText('Conditional VPN reply: reachable')
    await assess('10.0.0.5', '192.168.1.0', 'egress')
    await expect(packet.getByTestId('vpn-nat-forward')).toContainText('Forward VPN routing: unreachable')
    await expect(packet.getByTestId('vpn-nat-forward')).toContainText('internal mapping')
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    const request: PlatformRequest = { contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology: saved },
      vpnPacket: { connectionId: 'vpn', direction: 'ingress', tuple: { sourceAddress: '10.0.0.4', destinationAddress: '192.168.2.5',
        protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } } }
    const workerResult = await page.evaluate(async (request) => {
      const { runBrowserSimulation } = await import('/src/platform/browser.ts')
      return await runBrowserSimulation(request)
    }, request)
    expect(workerResult).toEqual(executePlatform(request))
    await page.reload()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)).toEqual(saved)
    await page.evaluate(() => localStorage.setItem('vwan-visual-topology:language:v1', 'ja'))
    await page.reload()
    await configure()
    await expect(editor.getByRole('heading', { name: '接続所有の VPN 重複アドレス NAT', exact: true })).toBeVisible()
    await expect(gateway).toContainText('NAT64')
    await expect(editor).toContainText('別の DNAT ルールは不要です')
    await packet.getByLabel('VPN 送信元 IPv4', { exact: true }).fill('10.0.0.4')
    await packet.getByLabel('VPN 宛先 IPv4', { exact: true }).fill('192.168.2.5')
    await packet.getByRole('button', { name: 'VPN NAT パケットを評価', exact: true }).click()
    await expect(packet.getByTestId('vpn-nat-reply')).toContainText('条件付き VPN 応答')
    await expect(packet.getByTestId('vpn-nat-reply')).toContainText('192.168.2.5:443 → 10.0.0.4:49152')
    expect(errors).toEqual([])
  })
}
