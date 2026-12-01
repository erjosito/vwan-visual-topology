import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createEmptyAzNetTopology } from '../src/azure-net/model'

async function menu(page: Page, id: string) {
  await page.getByTestId(id).focus()
  await page.keyboard.press('Shift+F10')
}

test('Full Hybrid owns hubs through editable WAN fabrics without putting membership in packet paths', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.wans = [{ id: 'wan-a', name: 'WAN A' }, { id: 'wan-b', name: 'WAN B' }]
  topology.vwanHubs = ['a', 'b'].map((id, index) => ({
    id, name: `Hub ${id}`, wanId: 'wan-a', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, x: 120 + index * 400, y: 310,
  }))
  topology.sites = ['a', 'b'].map((id, index) => ({
    id: `site-${id}`, name: `Site ${id}`, asn: 65001 + index, prefixes: [`10.${index + 1}.0.0/16`],
  }))
  topology.vpnConnections = topology.sites.map((site, index) => ({
    id: `vpn-${index}`, name: `VPN ${index}`, siteId: site.id, targetKind: 'vwan-hub',
    targetId: topology.vwanHubs[index].id, enabled: true, bgpEnabled: true,
  }))
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto('/?mode=full')
  await expect(page.getByTestId('aznet-wan-wan-a')).toBeVisible()
  expect((await new AxeBuilder({ page }).include('[data-testid="aznet-wan-wan-a"]')
    .withRules(['label-content-name-mismatch']).analyze()).violations).toEqual([])
  await expect(page.getByTestId('aznet-wan-membership')).toHaveCount(2)
  await expect(page.getByTestId('aznet-inter-hub-edge')).toHaveCount(0)
  await page.getByTestId('aznet-wan-wan-a').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-inter-hub-edge')).toHaveCount(1)

  await menu(page, 'aznet-site-site-a')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('site:site-b:10.2.0.0/16')
  await page.getByTestId('aznet-run-trace-btn').click()
  const forward = page.locator('.path-flow[data-direction="forward"]')
  await expect(forward).toHaveCount(1)
  const segments = await forward.evaluate((node) => JSON.parse(node.getAttribute('data-segments')!))
  expect(segments).toContainEqual(expect.objectContaining({ from: 'vwan-hub:a', to: 'vwan-hub:b' }))
  expect(segments.some((segment: { id: string; from: string; to: string }) =>
    segment.id.startsWith('membership:') || segment.from.startsWith('wan:') || segment.to.startsWith('wan:'))).toBe(false)
  await page.keyboard.press('Escape')

  await menu(page, 'aznet-wan-wan-a')
  await page.getByRole('menuitem', { name: 'Configure Virtual WAN', exact: true }).click()
  await page.getByLabel('WAN name', { exact: true }).fill('Production WAN')
  await expect(page.getByTestId('aznet-wan-wan-a')).toContainText('Production WAN')
  await page.getByTestId('aznet-wan-config').getByRole('button', { name: 'Delete Virtual WAN', exact: true }).click()
  await expect(page.getByText('Move all hubs to another Virtual WAN before deleting this WAN.', { exact: true }).first()).toBeVisible()
  await expect(page.getByTestId('aznet-wan-wan-a')).toBeVisible()
  await page.getByTestId('aznet-wan-wan-b').focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.layout?.positions.layered?.['wan-b']?.x)).toBe(675)
  await menu(page, 'aznet-vwanhub-b')
  await page.getByRole('menuitem', { name: 'Configure Hub & Labels', exact: true }).click()
  await page.getByLabel('Virtual WAN membership', { exact: true }).selectOption('wan-b')
  await expect(page.getByRole('status').filter({ hasText: 'New WAN peers' })).toContainText('Moving changes automatic hub transit')
  await page.getByRole('button', { name: 'Move hub', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vwanHubs.find((hub: { id: string }) => hub.id === 'b').wanId)).toBe('wan-b')
  await menu(page, 'aznet-wan-wan-b')
  await page.getByRole('menuitem', { name: 'Add hub to this WAN', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vwanHubs.at(-1).wanId)).toBe('wan-b')
})

test('Full Hybrid creates the first WAN automatically and requires a choice once two WANs exist', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await page.addInitScript((topology) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, createEmptyAzNetTopology())
  await page.goto('/?mode=full')
  const canvas = page.getByTestId('aznet-diagram-svg')
  await expect(canvas).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(requests.some((url) => url.includes('WanFabricScene'))).toBe(false)
  expect(requests.some((url) => url.includes('/wan-fabric.'))).toBe(false)
  expect(requests.some((url) => url.includes('/fabric-context-actions'))).toBe(false)
  const openCanvasMenu = async () => {
    await page.keyboard.press('Escape')
    await canvas.click({ position: { x: 900, y: 80 }, button: 'right' })
  }
  await openCanvasMenu()
  await page.getByRole('menuitem', { name: 'Add Virtual WAN Hub here', exact: true }).click()
  await expect(page.getByTestId('aznet-vwanhub-vhub-custom-1')).toBeVisible()
  await expect(page.getByTestId('aznet-wan-wan-1')).toBeVisible()
  await openCanvasMenu()
  await page.getByRole('menuitem', { name: '+ Virtual WAN', exact: true }).click()
  await expect(page.getByTestId('aznet-wan-wan-2')).toBeVisible()
  await openCanvasMenu()
  await expect(page.getByRole('menuitem', { name: '+ Virtual WAN', exact: true })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Add Virtual WAN Hub here', exact: true }).click()
  const chooser = page.getByRole('dialog', { name: 'Select a Virtual WAN.', exact: true })
  await expect(chooser).toBeVisible()
  await expect(page.getByTestId('aznet-vwanhub-vhub-custom-2')).toHaveCount(0)
  await chooser.getByRole('button', { name: 'Virtual WAN 2', exact: true }).click()
  await expect(page.getByTestId('aznet-vwanhub-vhub-custom-2')).toBeVisible()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.vwanHubs[1].wanId)).toBe('wan-2')
})

test('Full Hybrid applies the first ArrowRight after movement loads without waiting for fabric context actions', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.vnets = [{
    id: 'a', name: 'VNet A', region: 'westeurope', prefixes: ['10.0.0.0/16'], role: 'spoke',
    subnets: [], gateways: [], appliances: [], x: 80, y: 45,
  }]
  topology.vwanHubs = [{
    id: 'hub-a', name: 'Hub A', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, x: 500, y: 310,
  }]
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  let releaseMovement = () => {}, releaseFabric = () => {}
  const movement = new Promise<void>((resolve) => { releaseMovement = resolve })
  const fabric = new Promise<void>((resolve) => { releaseFabric = resolve })
  let movementRequested = false, fabricRequested = false
  await page.route('**/wan-fabric*', async (route) => {
    movementRequested = true
    await movement
    await route.continue()
  })
  await page.route('**/fabric-context-actions*', async (route) => {
    fabricRequested = true
    await fabric
    await route.continue()
  })
  try {
    await page.goto('/?mode=full')
    const node = page.getByTestId('aznet-select-vnet-a')
    const frame = page.getByTestId('aznet-vnet-a').locator('.network-node-frame')
    await expect(frame).toHaveAttribute('x', '80')
    await page.getByTestId('aznet-vwanhub-hub-a').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => fabricRequested).toBe(true)
    expect(movementRequested).toBe(false)
    const original = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology)
    await node.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => movementRequested).toBe(true)
    expect(await frame.getAttribute('x')).toBe('80')
    await expect(node).toBeFocused()
    releaseMovement()
    await expect(frame).toHaveAttribute('x', '85')
    await expect(node).toBeFocused()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology))
      .toEqual({ ...original, vnets: [{ ...original.vnets[0], x: 85, y: 45 }] })
    const fabricLoaded = page.waitForResponse((response) => response.url().includes('/fabric-context-actions') && response.ok())
    releaseFabric()
    await fabricLoaded
    await expect(node).toBeFocused()
  } finally {
    releaseMovement()
    releaseFabric()
  }
})

for (const key of ['Delete', 'Shift+F10']) test(`Full Hybrid keeps the first ${key} interaction while fabric actions are loading`, async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.wans = [{ id: 'wan-a', name: 'WAN A' }]
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let requested = false
  await page.route('**/fabric-context-actions*', async (route) => {
    requested = true
    await held
    await route.continue()
  })
  try {
    await page.goto('/?mode=full')
    const wan = page.getByTestId('aznet-wan-wan-a')
    await wan.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => requested).toBe(true)
    await page.keyboard.press(key)
    await expect(page.getByRole('button', { name: 'Confirm deletion', exact: true })).toHaveCount(0)
    await expect(page.getByRole('menu')).toHaveCount(0)
    release()
    if (key === 'Shift+F10') {
      await expect(page.getByRole('menuitem', { name: 'Configure Virtual WAN', exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(wan).toBeFocused()
      return
    }
    await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await expect(wan).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.wans)).toEqual([])
  } finally {
    release()
  }
})

test('Full Hybrid separates an implicit WAN from an existing default-wan hub ID and materializes safely', async ({ page }) => {
  const topology = createEmptyAzNetTopology()
  topology.vwanHubs = [{
    id: 'default-wan', name: 'Existing hub', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, x: 310, y: 370,
  }]
  topology.layout = { mode: 'layered', positions: { layered: { 'default-wan': { x: 310, y: 370 } } } }
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto('/?mode=full')
  const hubFrame = page.getByTestId('aznet-vwanhub-default-wan').locator('rect').first()
  const wanFrame = page.getByTestId('aznet-wan-default-wan').locator('rect').first()
  await expect(hubFrame).toHaveAttribute('x', '310')
  await expect(hubFrame).toHaveAttribute('y', '370')
  await expect(wanFrame).toHaveAttribute('x', '190')
  await expect(wanFrame).toHaveAttribute('y', '195')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.wans === undefined)).toBe(true)
  await menu(page, 'aznet-wan-default-wan')
  await page.getByRole('menuitem', { name: 'Configure Virtual WAN', exact: true }).click()
  await page.getByLabel('WAN name', { exact: true }).fill('Materialized WAN')
  await expect(page.getByTestId('aznet-wan-default-wan-wan')).toContainText('Materialized WAN')
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology
    return [saved.wans[0].id, saved.vwanHubs[0].wanId, saved.layout.positions.layered['default-wan']]
  })).toEqual(['default-wan-wan', 'default-wan-wan', { x: 310, y: 370 }])
})
