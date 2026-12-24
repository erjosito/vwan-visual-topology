import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadLanguage, translate, type Language } from '../src/messages'
import { openWorkspaceMenu } from './document-action-helpers'
import { closeNetworkConfiguration, openNetworkConfiguration, openPacketTrace,
  openSelectedVnetDetail, setExactTraffic } from './packet-trace-helpers'
import '../src/network-detail-messages-ja'

async function loadGallery(page: Page, language: Language) {
  await loadLanguage(language)
  await page.addInitScript(language => localStorage.setItem('vwan-visual-topology:language:v1', language), language)
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'Learn')
  await page.getByTestId('aznet-open-sample-gallery-btn').click()
  const gallery = page.getByTestId('aznet-sample-gallery-modal')
  await gallery.getByRole('searchbox').fill('opnazure-active-active')
  await gallery.getByTestId('aznet-gallery-load-opnazure-active-active').click()
  const original = JSON.parse(await readFile(resolve('public', 'docs', 'samples', 'azure-net', 'opnazure-active-active.json'), 'utf8'))
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  await expect.poll(read).toEqual(original)
  return { original, read }
}

for (const language of ['en', 'ja'] as const) {
  test(`${language}: original Active-Active gallery, VM/NIC/LB associations, two-stage egress and guest DNAT`, async ({ page }) => {
    const t = (message: string) => translate(language, message)
    await loadGallery(page, language)
    await openSelectedVnetDetail(page, 'OPN-VNET')
    const detail = page.getByTestId('network-detail-dialog')
    for (const instance of ['Primary', 'Secondary']) {
      const vm = detail.locator(`[data-original-entity="appliance:OPNsense-${instance}-nva"]`)
      await expect(vm).toHaveCount(1)
      for (const side of ['Trusted', 'Untrusted']) {
        await expect(detail.locator(`[data-original-entity="nic:OPNsense-${instance}-${side}-NIC"]`)).toHaveCount(1)
        const nic = vm.locator(`[data-nic-reference="OPNsense-${instance}-${side}-NIC"]`)
        await expect(nic).toHaveCount(1)
        await expect(nic.getByTestId('nic-lb-membership')).toContainText(side === 'Trusted' ? 'OPNsense-Internal-LB' : 'OPNsense-External-LB')
      }
    }
    await detail.locator('[data-nic-reference="OPNsense-Primary-Trusted-NIC"] button').click()
    await expect(detail.locator('[data-original-entity="nic:OPNsense-Primary-Trusted-NIC"] > button.detail-device-target')).toBeFocused()
    await expect(detail.getByTestId('detail-lb-rule').filter({ hasText: t('Nonfloating') })).toHaveCount(1)
    await expect(detail.getByTestId('detail-lb-rule').filter({ hasText: t('Inbound NAT') })).toHaveCount(2)
    await expect(detail.getByTestId('detail-lb-rule').filter({ hasText: t('Outbound SNAT') })).toHaveCount(1)

    const packet = await openPacketTrace(page, language)
    const run = async (reply = 'reachable') => {
      await packet.getByRole('button', { name: t('Run'), exact: true }).click()
      await packet.getByText(t('All evidence'), { exact: true }).click()
      await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
      await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t(reply)}`, exact: true })).toBeVisible()
    }
    const outbound = async (reply = 'reachable') => {
      await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('["workload","Windows-VM","Windows-NIC","Windows-ipconfig1"]')
      await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('external')
      await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('8.8.8.8')
      await setExactTraffic(packet, language)
      await run(reply)
      const evidence = packet.locator('.flow-all-evidence')
      for (const summary of await evidence.locator('summary').filter({ hasText: t('Routing evidence') }).all()) await summary.click()
      await expect(evidence.getByTestId('packet-step-tuples').first()).toContainText('10.0.2.4')
      await expect(evidence.getByTestId('packet-step-tuples').first()).toContainText('10.0.0.4')
      await expect(evidence).toContainText('203.0.113.80')
    }
    await outbound()
    await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('external')
    await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('public:OPNsense-PublicIP')
    await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('198.51.100.20')
    await setExactTraffic(packet, language, { destinationPort: 3389 })
    await run()
    const nsg = packet.getByTestId('packet-nsg-result')
    await nsg.locator('summary').filter({ hasText: t('New-flow NSG checks') }).click()
    await expect(nsg.locator('li').filter({ hasText: /nic:.*Untrusted-NIC · inbound/ })).toContainText('203.0.113.80:3389')
    await expect(nsg.locator('li').filter({ hasText: /nic:.*-Trusted-NIC · outbound/ })).toContainText('10.0.2.4:3389')
    await setExactTraffic(packet, language, { destinationPort: 50443 })
    await run()
  })

  test(`${language}: original Active-Active independent guest return survives native save and reload`, async ({ page }) => {
    const t = (message: string) => translate(language, message)
    const { original, read } = await loadGallery(page, language)
    await openSelectedVnetDetail(page, 'OPN-VNET')
    const detail = page.getByTestId('network-detail-dialog')
    const configuration = await openNetworkConfiguration(page, language)
    const guest = configuration.getByTestId('nva-guest-routes').first()
    await guest.locator('summary').click()
    await guest.getByRole('checkbox', { name: `${t('Guest route')}: return-blackhole`, exact: true }).check()
    original.vnets[0].appliances[0].interfaceRouting.routes[2].enabled = true
    await expect.poll(read).toEqual(original)
    await closeNetworkConfiguration(page, language)
    await detail.getByRole('button', { name: t('Close VNet detail'), exact: true }).click()
    await page.reload()
    await expect.poll(read).toEqual(original)
    const packet = await openPacketTrace(page, language, false)
    await packet.getByLabel(t('Packet source'), { exact: true }).selectOption('["workload","Windows-VM","Windows-NIC","Windows-ipconfig1"]')
    await packet.getByLabel(t('Packet destination'), { exact: true }).selectOption('external')
    await packet.getByLabel(t('External IPv4 address'), { exact: true }).fill('8.8.8.8')
    await setExactTraffic(packet, language)
    await packet.getByRole('button', { name: t('Run'), exact: true }).click()
    await packet.getByText(t('All evidence'), { exact: true }).click()
    await expect(packet.getByRole('heading', { name: `${t('Forward routing')}: ${t('reachable')}`, exact: true })).toBeVisible()
    await expect(packet.getByRole('heading', { name: `${t('Reply routing')}: ${t('unreachable')}`, exact: true })).toBeVisible()
  })
}
