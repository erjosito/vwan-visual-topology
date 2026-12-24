import { openWorkspaceMenu, runWorkspaceHistory } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import { replaceActiveSavedTopology } from './workspace-storage-helpers'
import { createEmptyAzNetTopology, type AzNetTopology } from '../src/azure-net/model'
import { AZURE_NET_SAMPLES } from '../src/azure-net/samples'

for (const profile of [{ width: 1440, height: 1000, language: 'en' }, { width: 1280, height: 720, language: 'ja' }]) {
  test(`selected pair diagnostics lead with return bypass and retain global qualifications (${profile.language})`, async ({ page }) => {
    await page.setViewportSize(profile)
    await page.goto('/?mode=full&sample=hub-spoke-firewall-udr')
    await page.getByTestId('aznet-subnet-sub-data-db').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Inspect Subnet Effective Routes', exact: true }).click()
    await page.getByTestId('aznet-tab-tracer').click()
    await page.getByTestId('aznet-trace-source-select').selectOption('subnet:vnet-spoke-data:sub-data-db')
    await page.getByTestId('aznet-trace-dest-select').selectOption('site:site-munich-hq:172.16.10.0/24')
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Asymmetric')
    await page.getByTestId('aznet-tab-diagnostics').click()
    await expect(page.getByTestId('aznet-autofix-gateway-subnet-missing-udr')).toBeVisible()
    await expect(page.getByTestId('aznet-diagnostic-group-other')).toHaveCount(0)
    await page.getByTestId('aznet-analyze-connectivity').click()
    await expect(page.getByTestId('aznet-analysis-coverage')).toContainText('checked 1 of 1')
    const selected = page.getByTestId('aznet-diagnostic-group-selected')
    const other = page.getByTestId('aznet-diagnostic-group-other')
    const summary = other.locator(':scope > summary')
    const causal = selected.getByTestId('aznet-finding-asymmetric-firewall-bypass')
    await expect(causal).toBeVisible()
    await expect(causal.getByTestId('aznet-selected-bypass')).toContainText('Return bypasses AzFW-Hub-WEU')
    await expect(causal.getByTestId('aznet-inspection-repair')).toContainText('Proposed, unverified repair')
    await expect(causal.getByTestId('aznet-inspection-evidence').getByTestId('aznet-inspection-reverse')).toContainText('Bypasses AzFW-Hub-WEU')
    await expect(causal.getByTestId('aznet-inspection-route').first()).toBeVisible()
    await expect(page.getByTestId('aznet-autofix-gateway-subnet-missing-udr')).toHaveCount(0)
    await expect(other).not.toHaveAttribute('open')
    await expect(summary).toContainText('0 errors, 3 warnings, 4 info')
    await expect(summary).toContainText('unknown-metadata')
    await expect(summary).toContainText('Zero affected pairs does not establish safety')
    await expect(page.getByTestId('aznet-analysis-coverage')).toContainText('Not exhaustive address-space or ECMP coverage')
    const ordered = await page.locator('[data-finding-id]:visible').allTextContents()
    expect(ordered).toHaveLength(1)
    expect(ordered[0]).toContain('Asymmetric stateful inspection')

    await summary.focus()
    await page.keyboard.press('Enter')
    await expect(other).toHaveAttribute('open')
    const globalWarning = other.locator('[data-finding-id]').filter({ hasText: /Gateway "ER-GW-Hub-WEU" SKU is unknown/ })
    await expect(globalWarning).toBeVisible()
    await globalWarning.getByTestId('warning-acknowledgement').click()
    await expect(globalWarning.getByTestId('warning-acknowledged')).toHaveText('Acknowledged warning — not fixed')
    await expect(summary).toContainText('1 acknowledged')
    await expect(selected.locator('[data-finding-id]')).toHaveCount(1)
    await summary.focus()
    await page.keyboard.press('Space')
    await expect(other).not.toHaveAttribute('open')
    await expect(causal).toBeVisible()

    if (profile.language === 'ja') {
      await openWorkspaceMenu(page, 'View')
      await page.locator('header [data-language-selector]').selectOption('ja')
      await page.keyboard.press('Escape')
      await expect(summary).toContainText('不明なメタデータ')
      await expect(selected).toContainText('選択したペアの指摘')
      await expect(causal.getByTestId('aznet-selected-bypass')).toContainText('復路は AzFW-Hub-WEU を迂回します')
      await expect(page.getByTestId('aznet-analysis-source')).toHaveValue('subnet:vnet-spoke-data:sub-data-db')
      await expect(page.getByTestId('aznet-analysis-destination')).toHaveValue('site:site-munich-hq:172.16.10.0/24')
    }

    await causal.getByRole('button', { name: /VNet-Hub-WEU\/GatewaySubnet/ }).click()
    await expect(page.getByTestId('aznet-editor-scope-banner')).toContainText('GatewaySubnet')
    if (profile.language === 'ja') return
    await page.getByTestId('aznet-tab-diagnostics').click()
    await page.getByRole('button', { name: 'Clear analysis scope', exact: true }).click()
    await expect(page.getByTestId('aznet-diagnostic-group-other')).toHaveCount(0)
    await page.getByTestId('aznet-autofix-gateway-subnet-missing-udr').click()
    await page.getByTestId('aznet-tab-tracer').click()
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric')
    await page.getByTestId('aznet-tab-diagnostics').click()
    await page.getByTestId('aznet-analyze-connectivity').click()
    await expect(page.getByTestId('aznet-selected-pair-no-findings')).toBeVisible()
    await expect(summary).toContainText('3 warnings, 4 info')
    await expect(page.getByTestId('aznet-finding-asymmetric-firewall-bypass')).toHaveCount(0)
    await page.getByTestId('aznet-analysis-destination').selectOption('subnet:vnet-spoke-data:sub-data-db')
    await expect(page.getByTestId('aznet-analyze-connectivity')).toBeDisabled()
    await expect(selected).toHaveCount(0)
  })
}

function missingTransitTopology() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [
    { id: 'hub', name: 'Hub', role: 'hub', region: 'West Europe', prefixes: ['10.0.0.0/16'],
      subnets: [{ id: 'gateway-subnet', name: 'GatewaySubnet', prefix: '10.0.255.0/27' }],
      gateways: [{ id: 'gw', name: 'ER gateway', kind: 'ExpressRoute', enabled: true, bgpEnabled: true, asn: 65515 }],
      appliances: [] },
    { id: 'spoke', name: 'Spoke', role: 'spoke', region: 'West Europe', prefixes: ['10.1.0.0/16'],
      subnets: [{ id: 'work', name: 'Workload', prefix: '10.1.1.0/24' }], gateways: [], appliances: [] },
  ]
  const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
  topology.vnetPeerings = [{ id: 'peer', name: 'Gateway transit', vnetAId: 'hub', vnetBId: 'spoke', enabled: true,
    aToB: { ...flags, allowGatewayTransit: true }, bToA: { ...flags } }]
  topology.erLocations = [{ id: 'er', name: 'Amsterdam', peeringLocation: 'Amsterdam', sku: 'Standard' }]
  topology.sites = [{ id: 'dc', name: 'Datacenter', asn: 65001, prefixes: ['172.16.0.0/24'] }]
  topology.erLinks = [
    { id: 'er-gw', name: 'Gateway connection', locationId: 'er', targetKind: 'vnet-gateway', targetId: 'gw', enabled: true },
    { id: 'er-dc', name: 'Datacenter circuit', locationId: 'er', targetKind: 'site', targetId: 'dc', enabled: true },
  ]
  return topology
}

async function load(page: Page, topology: AzNetTopology, mode = 'full') {
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto(`/?mode=${mode}`)
}

function peeringTopology() {
  const topology = missingTransitTopology()
  topology.sites = []
  topology.erLocations = []
  topology.erLinks = []
  return topology
}

async function createPeering(page: Page) {
  await page.getByTestId('aznet-select-vnet-hub').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Peer with VNet', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spoke (West Europe)', exact: true }).click()
  await page.getByRole('button', { name: 'Fit view', exact: true }).click()
  await page.getByTestId('aznet-peering-pill-peer-hub-spoke').hover({ force: true })
  return page.getByTestId('aznet-peering-hover-card')
}

test('a role-only hub creates ordinary peering and cannot author gateway-sharing flags', async ({ page }) => {
  const topology = peeringTopology()
  topology.vnets[0].gateways = []
  topology.vnetPeerings = []
  await load(page, topology)
  const hover = await createPeering(page)
  for (const flag of ['Allow GW Transit', 'Use Remote GW']) {
    for (const checkbox of await hover.getByLabel(flag, { exact: true }).all()) {
      await expect(checkbox).not.toBeChecked()
      await expect(checkbox).toBeDisabled()
    }
  }
})

test('two gateway/ARS providers create no remote sharing and cannot consume each other', async ({ page }) => {
  const topology = peeringTopology()
  topology.vnets[1].routeServer = { id: 'ars', name: 'Spoke ARS', enabled: true,
    branchToBranchTraffic: false, hubRoutingPreference: 'ExpressRoute', peerApplianceIds: [] }
  topology.vnetPeerings = []
  await load(page, topology)
  const hover = await createPeering(page)
  for (const checkbox of await hover.getByLabel('Use Remote GW', { exact: true }).all()) {
    await expect(checkbox).not.toBeChecked()
    await expect(checkbox).toBeDisabled()
  }
  for (const checkbox of await hover.getByLabel('Allow GW Transit', { exact: true }).all()) {
    await expect(checkbox).not.toBeChecked()
    await expect(checkbox).toBeEnabled()
  }
})

test('hover sharing requires the remote provider and transit; disabling transit clears remote use with undo', async ({ page }) => {
  await load(page, peeringTopology())
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  const hover = page.getByTestId('aznet-peering-hover-card')
  const transit = hover.getByLabel('Allow GW Transit', { exact: true }).first()
  const remote = hover.getByLabel('Use Remote GW', { exact: true }).last()
  await expect(remote).toBeEnabled()
  await remote.check()
  await transit.uncheck()
  await expect(remote).not.toBeChecked()
  await expect(remote).toBeDisabled()
  await runWorkspaceHistory(page, 'Undo')
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  await expect(transit).toBeChecked()
  await expect(remote).toBeChecked()
  await page.reload()
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  await expect(transit).toBeChecked()
  await expect(remote).toBeChecked()
})

test('a second gateway peering cannot select remote gateways until the original selection is cleared', async ({ page }) => {
  const topology = peeringTopology()
  topology.vnetPeerings[0].bToA.useRemoteGateways = true
  const second = structuredClone(topology.vnets[0])
  Object.assign(second, { id: 'second', name: 'Second hub', prefixes: ['10.2.0.0/16'], subnets: [],
    gateways: [{ ...second.gateways[0], id: 'second-gateway' }], x: 700, y: 200 })
  topology.vnets.push(second)
  await load(page, topology)
  await page.getByTestId('aznet-select-vnet-second').focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Peer with VNet', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Spoke (West Europe)', exact: true }).click()
  const hover = page.getByTestId('aznet-peering-hover-card')
  const remote = hover.getByLabel('Use Remote GW', { exact: true }).last()
  await page.getByRole('button', { name: 'Fit view', exact: true }).click()
  await page.getByTestId('aznet-peering-pill-peer-second-spoke').hover({ force: true })
  await expect(remote).not.toBeChecked()
  await expect(remote).toBeDisabled()
  await expect(remote.locator('..')).toHaveAttribute('title', /only one peering/)
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  await remote.uncheck()
  await page.getByTestId('aznet-peering-pill-peer-second-spoke').hover({ force: true })
  await expect(remote).toBeEnabled()
  await remote.check()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
  expect(saved.vnetPeerings.map((peer: { bToA: { useRemoteGateways: boolean } }) => peer.bToA.useRemoteGateways))
    .toEqual([false, true])
})

test('invalid imported gateway flags remain visible and can be cleared without enabling new invalid flags', async ({ page }) => {
  const topology = peeringTopology()
  topology.vnets[0].gateways = []
  topology.vnetPeerings[0].bToA.useRemoteGateways = true
  await load(page, topology)
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  const hover = page.getByTestId('aznet-peering-hover-card')
  const transit = hover.getByLabel('Allow GW Transit', { exact: true }).first()
  const remote = hover.getByLabel('Use Remote GW', { exact: true }).last()
  await expect(transit).toBeChecked()
  await expect(transit).toBeEnabled()
  await expect(remote).toBeChecked()
  await expect(remote).toBeEnabled()
  await transit.uncheck()
  await expect(remote).not.toBeChecked()
  await expect(remote).toBeDisabled()
  await expect(transit).toBeDisabled()
})

test('Auto-Fix clears unshareable remote use rather than enabling transit on a resource-free VNet', async ({ page }) => {
  const topology = peeringTopology()
  topology.vnets[0].gateways = []
  topology.vnetPeerings[0].aToB.allowGatewayTransit = false
  topology.vnetPeerings[0].bToA.useRemoteGateways = true
  await load(page, topology)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByRole('button', { name: 'Check routing', exact: true }).click()
  await page.getByTestId('aznet-review-routing-issues').click()
  const finding = page.getByTestId('aznet-finding-remote-gateway-transit-mismatch')
  await finding.getByTestId('aznet-autofix-remote-gateway-transit-mismatch').click()
  await page.getByRole('button', { name: 'Close Topology analysis', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Close Topology analysis', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Fit view', exact: true }).click()
  await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
  const hover = page.getByTestId('aznet-peering-hover-card')
  await hover.hover()
  await expect(hover.getByLabel('Allow GW Transit', { exact: true }).first()).not.toBeChecked()
  await expect(hover.getByLabel('Use Remote GW', { exact: true }).last()).not.toBeChecked()
})

test('queued diagnosis replies cannot cross document owners and interrupted runs restore as cancelled', async ({ page }) => {
  await page.addInitScript(() => {
    const replies: (() => void)[] = []
    const NativeWorker = window.Worker
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        if (String(url).includes('diagnostics-worker')) Object.defineProperty(this, 'onmessage', {
          set: (handler: (event: MessageEvent) => void) => {
            this.addEventListener('message', event => replies.push(() => handler(event)))
          },
        })
      }
    }
    Object.assign(window, { pendingDiagnosisReplies: () => replies.length,
      flushDiagnosisReplies: () => replies.splice(0).forEach(deliver => deliver()) })
  })
  const first = missingTransitTopology()
  first.name = 'Diagnosis owner A'
  await load(page, first, 'full')
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  const pending = () => page.evaluate(() => (window as unknown as { pendingDiagnosisReplies: () => number }).pendingDiagnosisReplies())
  const flush = () => page.evaluate(() => (window as unknown as { flushDiagnosisReplies: () => void }).flushDiagnosisReplies())
  await expect.poll(pending).toBe(1)
  const second = structuredClone(first)
  second.name = 'Diagnosis owner B'
  second.sites[0].id = 'second-dc'
  second.erLinks[1].targetId = 'second-dc'
  await page.getByLabel('Import topology file', { exact: true }).setInputFiles({
    name: 'second.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(second)),
  })
  const tabs = page.getByRole('tablist', { name: 'Designs', exact: true })
  await expect(tabs.getByRole('tab', { name: second.name, exact: true })).toHaveAttribute('aria-selected', 'true')
  await flush()
  await expect(page.getByTestId('aznet-routing-check-status')).toHaveCount(0)
  await expect(page.locator('[data-testid^="aznet-finding-badge-"]')).toHaveCount(0)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect.poll(pending).toBe(1)
  await flush()
  await expect(page.getByTestId('aznet-finding-badge-site-second-dc')).toBeVisible()
  await tabs.getByRole('tab', { name: first.name, exact: true }).click()
  await expect(page.locator('.routing-check-status')).toContainText('Analysis cancelled')
  await expect(page.locator('[data-testid^="aznet-finding-badge-"]')).toHaveCount(0)
})

for (const mode of ['full']) {
  test(`${mode} checks the landscape in one click, navigates endpoint badges and refreshes repaired routing`, async ({ page }) => {
    await load(page, missingTransitTopology(), mode)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openWorkspaceMenu(page, 'Checks')
    await page.getByRole('button', { name: 'Check routing', exact: true }).click()
    const status = page.getByTestId('aznet-routing-check-status')
    await expect(status).toContainText('1 connectivity failures')
    await expect(status).toContainText('Checked 1 of 1 representative pairs (2 directional traces)')
    await expect(status).toContainText('intentional isolation may appear as disconnected pairs')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const spokeBadge = page.getByTestId('aznet-finding-badge-spoke')
    const siteBadge = page.getByTestId('aznet-finding-badge-site-dc')
    await expect(spokeBadge).toBeVisible()
    await expect(siteBadge).toBeVisible()
    await siteBadge.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Topology analysis', exact: true })).toBeVisible()
    await expect(page.getByTestId('aznet-review-finding-scope')).toContainText('selected canvas marker')
    await expect(page.getByTestId('aznet-analysis-scope')).toHaveValue('landscape')
    const failure = page.getByTestId('aznet-finding-connectivity-failure')
    await expect(failure).toContainText('useRemoteGateways / allowGatewayTransit')
    await failure.getByRole('button', { name: /Trace Flow/ }).click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Flow Blocked')
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await page.getByTestId('aznet-peering-pill-peer').hover({ force: true })
    await page.getByTestId('aznet-peering-hover-card').getByLabel('Use Remote GW', { exact: true }).last().check()
    await page.mouse.move(10, 10)
    await expect(status).toContainText('0 connectivity failures')
    await expect(status).toContainText('No routing issues found within the checked model scope')
    await expect(siteBadge).toHaveCount(0)
    await expect(spokeBadge).toHaveCount(0)
    await page.getByTestId('aznet-review-routing-issues').click()
    await expect(page.getByTestId('aznet-finding-connectivity-failure')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close Topology analysis', exact: true }).click()
    await page.getByRole('button', { name: 'Clear routing check', exact: true }).click()
    await expect(status).toHaveCount(0)
    await expect(page.locator('[data-testid^="aznet-finding-badge-"]')).toHaveCount(0)
  })
}

test('one-click checks expose stateful asymmetry and link its marker to independent path evidence', async ({ page }) => {
  await load(page, AZURE_NET_SAMPLES[0].topology)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(page.getByTestId('aznet-routing-check-status')).toContainText(/[1-9]\d* stateful asymmetries/)
  const badge = page.getByTestId('aznet-finding-badge-vnet-spoke-data')
  await badge.click()
  await expect(page.getByTestId('aznet-review-finding-scope')).toBeVisible()
  await page.getByTestId('aznet-finding-asymmetric-firewall-bypass').first().getByRole('button', { name: /Trace Flow/ }).click()
  await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Asymmetric')
  await page.getByText('All route evidence', { exact: true }).click()
  await expect(page.getByTestId('aznet-forward-hops')).toBeVisible()
  await expect(page.getByTestId('aznet-reverse-hops')).toBeVisible()
})

test('checks site-only landscapes and marks both disconnected sites without selecting endpoint combinations', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.sites = [
    { id: 'a', name: 'Site A', asn: 65001, prefixes: ['10.10.0.0/24', '10.11.0.0/24'] },
    { id: 'b', name: 'Site B', asn: 65002, prefixes: ['10.20.0.0/24'] },
  ]
  await load(page, topology)
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(page.getByTestId('aznet-routing-check-status')).toContainText('2 connectivity failures')
  await expect(page.getByTestId('aznet-routing-check-status')).toContainText('Checked 2 of 2')
  await expect(page.getByTestId('aznet-finding-badge-site-a')).toBeVisible()
  await page.getByTestId('aznet-finding-badge-site-b').click()
  await expect(page.getByTestId('aznet-finding-connectivity-failure')).toHaveCount(2)
  await page.getByTestId('aznet-finding-connectivity-failure').first().getByRole('button', { name: /Trace Flow/ }).click()
  await expect(page.getByTestId('aznet-trace-source-select')).toHaveValue('site:a:10.10.0.0/24')
  await expect(page.getByTestId('aznet-trace-dest-select')).toHaveValue('site:b:10.20.0.0/24')
  await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Flow Blocked')
})

test('never claims success for empty, invalid or pair-limited coverage', async ({ page }) => {
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  const status = page.getByTestId('aznet-routing-check-status')
  await expect(status).toContainText('No eligible endpoint pairs were checked')
  await expect(status).not.toContainText('No routing issues found')
  const topology = createEmptyAzNetTopology()
  topology.sites = Array.from({ length: 22 }, (_, i) => ({
    id: `site-${i}`, name: `Site ${i}`, asn: 65000 + i, prefixes: [`10.${i}.0.0/24`],
  }))
  await replaceActiveSavedTopology(page, 'azure-net', JSON.stringify({ sampleId: '', topology }))
  await page.reload()
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(status).toContainText('Routing check incomplete; unchecked pairs are not verified')
  await expect(status).toContainText('Checked 200 of 231')
  await expect(status).not.toContainText('No routing issues found')
  topology.sites = [{ id: 'invalid', name: 'Invalid site', asn: 65001, prefixes: ['not-a-prefix'] }]
  await replaceActiveSavedTopology(page, 'azure-net', JSON.stringify({ sampleId: '', topology }))
  await page.reload()
  await openWorkspaceMenu(page, 'Checks')
  await page.getByTestId('aznet-check-routing-btn').click()
  await expect(status).not.toContainText('No routing issues found')
  await expect(status).toContainText(/validation errors|No eligible endpoint pairs/)
})
