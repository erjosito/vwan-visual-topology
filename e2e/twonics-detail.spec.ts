import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadLanguage, translate } from '../src/messages'
import { openWorkspaceMenu } from './document-action-helpers'
import { closeNetworkConfiguration, closePacketTrace, openNetworkConfiguration, openPacketTrace,
  openSelectedVnetDetail, setExactTraffic } from './packet-trace-helpers'
import '../src/network-detail-messages-ja'

for (const language of ['en', 'ja'] as const) {
  test(`${language}: TwoNics gallery detail, translated workload and independent reply survive native save/reload`, async ({ page }) => {
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full')
    await openWorkspaceMenu(page, 'Learn')
    await page.getByTestId('aznet-open-sample-gallery-btn').click()
    const gallery = page.getByTestId('aznet-sample-gallery-modal')
    await gallery.getByRole('searchbox').fill('opnazure-twonics')
    await gallery.getByTestId('aznet-gallery-load-opnazure-twonics').click()
    const original = JSON.parse(await readFile(resolve('public', 'docs', 'samples', 'azure-net', 'opnazure-twonics.json'), 'utf8'))
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await expect.poll(read).toEqual(original)
    await openSelectedVnetDetail(page, 'vnet-opn')
    const detail = page.getByTestId('network-detail-dialog')
    const appliance = detail.locator('[data-original-entity="appliance:opnsense"]')
    await expect(appliance).toHaveCount(1)
    await expect(detail.locator('[data-original-entity="nic:nic-wan"]')).toHaveCount(1)
    await expect(detail.locator('[data-original-entity="nic:nic-lan"]')).toHaveCount(1)
    await expect(detail.getByTestId('nva-interface-role')).toHaveText([
      `${t('NVA interface')}: wan (WAN)`, `${t('NVA interface')}: lan (LAN)`,
    ])
    await appliance.getByTestId('nva-guest-routes').locator('summary').click()
    const nat = appliance.getByTestId('nva-guest-nat')
    await expect(nat).toContainText('SNAT')
    await expect(nat).toContainText('DNAT')
    await expect(nat).toContainText('manual-rdp')
    await expect(nat).toContainText(t('Interface-bound NAT is authored in native JSON. These declarations do not establish guest policy, readiness or live sessions.'))

    let packet = await openPacketTrace(page, language)
    const outbound = async (reply: 'reachable' | 'unreachable') => {
      await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('["workload","vm-windows","nic-windows","ip-windows"]')
      await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('external')
      await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('8.8.8.8')
      await setExactTraffic(packet, language)
      await packet.getByRole('button', { name: t('Run'), exact: true }).click()
      await packet.getByText(t('All evidence'), { exact: true }).click()
      await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
      await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t(reply)}`, exact: true })).toBeVisible()
      const evidence = packet.locator('.flow-all-evidence')
      for (const summary of await evidence.locator('summary').filter({ hasText: t('Routing evidence') }).all()) await summary.click()
      await expect(evidence.getByTestId('packet-step-tuples').first()).toContainText('10.0.2.4')
      await expect(evidence.getByTestId('packet-step-tuples').first()).toContainText('10.0.0.4')
      await expect(evidence).toContainText('20.80.0.10')
      await expect(evidence.getByTestId('packet-nva-interfaces').first()).toContainText('lan · nic-lan/ip-lan')
      await expect(evidence.getByTestId('packet-nva-interfaces').first()).toContainText('wan · nic-wan/ip-wan')
      const nsg = packet.getByTestId('packet-nsg-result')
      await nsg.locator('summary').filter({ hasText: t('New-flow NSG checks') }).click()
      await expect(nsg.locator('li').filter({ hasText: 'nic: nic-lan · inbound' })).toContainText('10.0.2.4:49152')
      await expect(nsg.locator('li').filter({ hasText: 'nic: nic-wan · outbound' })).toContainText('10.0.0.4:')
    }
    await outbound('reachable')
    await closePacketTrace(page, language)
    if (!await detail.isVisible()) await openSelectedVnetDetail(page, 'vnet-opn')
    const configuration = await openNetworkConfiguration(page, language)
    const guest = configuration.getByTestId('nva-guest-routes')
    await guest.locator('summary').click()
    await guest.getByRole('checkbox', { name: `${t('Guest route')}: guest-return-blackhole`, exact: true }).check()
    original.vnets[0].appliances[0].interfaceRouting.routes[3].enabled = true
    await expect.poll(read).toEqual(original)
    await closeNetworkConfiguration(page, language)
    await detail.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()

    const downloading = page.waitForEvent('download')
    await openWorkspaceMenu(page, 'File')
    const saveAs = language === 'ja' ? '名前を付けて保存' : 'Save As'
    await page.getByRole('button', { name: saveAs, exact: true }).click()
    const chooser = page.getByRole('dialog', { name: saveAs, exact: true })
    await chooser.getByRole('combobox', { name: language === 'ja' ? '保存先' : 'Destination', exact: true }).selectOption('download')
    await chooser.getByRole('button', { name: language === 'ja' ? '保存' : 'Save', exact: true }).click()
    const stream = await (await downloading).createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
    const saved = Buffer.concat(chunks)
    expect(JSON.parse(saved.toString())).toEqual(original)
    await page.locator('input[data-desktop-import]').setInputFiles({ name: 'twonics-roundtrip.json', mimeType: 'application/json', buffer: saved })
    await page.reload()
    await expect.poll(read).toEqual(original)
    packet = await openPacketTrace(page, language, false)
    await outbound('unreachable')
    await expect(packet).toContainText('guest-return-blackhole')
  })

  test(`${language}: TwoNics guest DNAT retains WAN/LAN NSG tuples and does not assume management-bypass return symmetry`, async ({ page }) => {
    await loadLanguage(language)
    const t = (message: string) => translate(language, message)
    await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
    await page.goto('/?mode=full&sample=opnazure-twonics')
    const packet = await openPacketTrace(page, language, false)
    await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('external')
    await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('public:pip-opn')
    await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('198.51.100.20')
    await setExactTraffic(packet, language, { destinationPort: 3389 })
    const run = async (reply: 'reachable' | 'unreachable') => {
      await packet.getByRole('button', { name: t('Run'), exact: true }).click()
      await packet.getByText(t('All evidence'), { exact: true }).click()
      await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
      await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t(reply)}`, exact: true })).toBeVisible()
    }
    await run('reachable')
    const nsg = packet.getByTestId('packet-nsg-result')
    await nsg.locator('summary').filter({ hasText: t('New-flow NSG checks') }).click()
    await expect(nsg.locator('li').filter({ hasText: 'nic: nic-wan · inbound' })).toContainText('10.0.0.4:3389')
    await expect(nsg.locator('li').filter({ hasText: 'nic: nic-lan · outbound' })).toContainText('10.0.2.4:3389')
    await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('203.0.113.10')
    await run('unreachable')
  })
}
