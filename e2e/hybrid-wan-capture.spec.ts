import { openWorkspaceMenu } from './document-action-helpers'
import { expect, test, type Page } from '@playwright/test'
import { contextObservationFixture, azureBase } from '../tests/azure-observation-fixture'
import { readDiscrepancyBundle } from '../src/discrepancy-bundle'
import { createEmptyAzNetTopology } from '../src/azure-net/model'

function hybridCapture() {
  const capture = contextObservationFixture(), hub = capture.hubs[0]
  const erGateway = `${azureBase}/expressRouteGateways/er`, vpnGateway = `${azureBase}/vpnGateways/vpn`
  const er = `${erGateway}/expressRouteConnections/branch`, vpn = `${vpnGateway}/vpnConnections/branch`
  const routing = { status: 'captured', associatedTableId: `${hub.id}/hubRouteTables/defaultRouteTable`,
    propagatedTableIds: [`${hub.id}/hubRouteTables/defaultRouteTable`], labels: ['default'] }
  return {
    ...capture, hubs: [{ ...hub, hubRoutingPreference: 'ExpressRoute', gatewayTypes: ['ExpressRoute', 'VPN'],
      expressRouteGateway: { allowNonVirtualWanTraffic: false }, branchRoutingStatus: 'captured',
      branchConnections: { status: 'captured', connections: [
        { id: er, protocol: 'ExpressRoute', gatewayId: erGateway, circuitId: `${azureBase}/expressRouteCircuits/circuit`,
          enableBgp: true, routingConfiguration: routing, unsupportedControls: [] },
        { id: vpn, protocol: 'VPN', gatewayId: vpnGateway, siteId: `${azureBase}/vpnSites/branch`,
          enableBgp: true, routingConfiguration: routing, unsupportedControls: [] },
      ] } }],
    observations: { ...capture.observations, tables: [{ ...capture.observations.tables[0], status: 'complete',
      routes: [{ addressPrefixes: ['172.30.100.0/24'], nextHopType: 'ExpressRouteGateway',
        nextHops: [erGateway], routeOrigin: '', asPath: '12076-133937-16550' }] }] },
    externalAdvertisements: {
      version: 1, complete: true, provenance: { kind: 'external-device-runtime',
        source: 'reviewed-router-export-manifest.json', capturedAt: capture.capturedAt, independentOfAzureSelectedRoutes: true },
      connections: [
        { connectionId: er, asn: 16550, prefixes: ['172.30.100.0/24', '172.30.101.0/24'], prepend: [133937] },
        { connectionId: vpn, asn: 65020, prefixes: ['172.30.100.0/24', '172.30.102.0/24'], prepend: [] },
      ],
    },
  }
}

function jsonFile(name: string, value: unknown) {
  return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) }
}

async function compareFile(page: Page, capture: unknown) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '🔍 Compare Capture Against Current Topology', exact: true }).click()
  await (await chooser).setFiles(jsonFile('original-capture.json', capture))
}

test('independent hybrid capture import compares original evidence, preserves differences and unknowns, and replays its issue ZIP', async ({ page }) => {
  test.setTimeout(90000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const augmented = hybridCapture()
  const { externalAdvertisements: supplement, ...original } = structuredClone(augmented)
  const originalBefore = structuredClone(original)
  await page.goto('/?mode=full')
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import Azure as a new design', exact: true }).click()
  await (await chooser).setFiles(jsonFile('reviewed-independent-hybrid.json', augmented))
  const report = page.getByTestId('aznet-comparison-report')
  await expect(report).toContainText('1 matched, 0 different, 0 unassessed')
  await expect(report.locator('tbody tr')).toContainText(['172.30.100.0/24'])
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const imported = JSON.parse(saved!).topology
  expect(imported.sites).toHaveLength(2)
  expect(imported.azureImport.externalAdvertisementProvenance).toEqual({ ...supplement.provenance, complete: true })
  expect(imported.azureImport.tables).toBeUndefined()
  expect(imported.sites.flatMap((site: { prefixes: string[] }) => site.prefixes)).toContain('172.30.101.0/24')

  await compareFile(page, original)
  await expect(report).toContainText('1 matched, 0 different, 0 unassessed')
  await expect(report).toContainText('original branch identity, protocol and AS path')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  expect(original).toEqual(originalBefore)

  const changedPath = structuredClone(original)
  changedPath.observations.tables[0].routes[0].asPath = '12076-999-16550'
  await compareFile(page, changedPath)
  await expect(report).toContainText('0 matched, 1 different, 0 unassessed')
  await expect(report).toContainText('12076-999-16550')
  await expect(report).toContainText('12076 133937 16550')

  const changedProtocol = structuredClone(original)
  Object.assign(changedProtocol.observations.tables[0].routes[0], {
    nextHopType: 'VPN_S2S_Gateway', nextHops: [augmented.hubs[0].branchConnections.connections[1].gatewayId], asPath: '65020',
  })
  await compareFile(page, changedProtocol)
  await expect(report).toContainText('0 matched, 1 different, 0 unassessed')
  await expect(report).toContainText('VPN')
  await expect(report).toContainText('ExpressRoute')

  const missingPath = structuredClone(original)
  missingPath.observations.tables[0].routes[0].asPath = ''
  const partial = structuredClone(original)
  partial.observations.tables[0].status = 'truncated'
  const unmapped = structuredClone(original)
  unmapped.observations.tables[0].routes[0].nextHops = [`${azureBase}/expressRouteGateways/not-captured`]
  for (const capture of [partial, unmapped, missingPath]) {
    await compareFile(page, capture)
    await expect(report).toContainText('0 matched, 0 different, 1 unassessed')
    await expect(report.locator('tbody tr').getByRole('cell', { name: 'unknown', exact: true })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  }

  await page.getByText('Report a discrepancy', { exact: true }).click()
  await page.getByLabel('Summary', { exact: true }).fill('Independent hybrid evidence with missing observed AS path')
  await page.getByLabel('Expected result', { exact: true }).fill('Preserve the independent model and leave the incomplete comparison unknown.')
  await page.getByLabel('Actual result', { exact: true }).fill('A missing AS path is unassessed, never a successful match.')
  await page.getByRole('checkbox', { name: /I reviewed the contents and understand/ }).check()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download issue bundle', exact: true }).click()
  const download = await pending, chunks: Buffer[] = []
  expect(download.suggestedFilename()).toBe('aznetsim-discrepancy.zip')
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  const exported = await readDiscrepancyBundle(bytes)
  expect(exported.source.capture).toEqual(missingPath)
  expect(exported.source.topology.azureImport?.externalAdvertisementProvenance).toEqual(imported.azureImport.externalAdvertisementProvenance)
  expect(exported.source.comparison).toMatchObject({ totalMatchedRoutes: 0, totalMismatchedRoutes: 0, totalUnknownRoutes: 1 })

  await page.getByRole('dialog').press('Escape')
  const empty = createEmptyAzNetTopology()
  empty.name = 'Replacement before explicit issue replay'
  await page.locator('input[data-desktop-import]').setInputFiles(jsonFile('replacement-native.json', empty))
  await expect.poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1')))!).topology.name).toBe(empty.name)
  await openWorkspaceMenu(page, 'File')
  await page.getByTestId('workspace-azure-button').click()
  await page.getByText('Report a discrepancy', { exact: true }).click()
  await page.getByLabel('Issue bundle ZIP file', { exact: true }).setInputFiles({
    name: 'aznetsim-discrepancy.zip', mimeType: 'application/zip', buffer: bytes,
  })
  await page.getByRole('checkbox', { name: /I understand this replaces the current workspace/ }).check()
  await page.getByRole('button', { name: 'Replace workspace and replay bundle', exact: true }).click()
  await expect(report).toContainText('0 matched, 0 different, 1 unassessed')
  await expect(page.getByText('Imported historical evidence from app', { exact: false })).toBeVisible()
  const replayed = JSON.parse((await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1')))!).topology
  expect(replayed).toEqual(imported)
  expect(errors).toEqual([])
})
