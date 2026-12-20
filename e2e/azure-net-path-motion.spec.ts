import { openWorkspaceMenu, revealInDisclosures } from './document-action-helpers'
import { openSelectedVnetDetail } from './packet-trace-helpers'
import { expect, test, type Page } from '@playwright/test'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { learningAnchor, loadLearningNetwork, openLearning } from './learning-helpers'

function topology(blockPeering = false) {
  const result = createEmptyAzNetTopology()
  result.vnets = [
    { id: 'hub', name: 'Hub', role: 'hub', region: 'West Europe', prefixes: ['10.0.0.0/16'],
      subnets: [{ id: 'hub-workload', name: 'Hub workload', prefix: '10.0.1.0/24' }],
      gateways: [{ id: 'gateway', name: 'ER gateway', kind: 'ExpressRoute', enabled: true, bgpEnabled: true, asn: 65515 }],
      appliances: [] },
    { id: 'spoke', name: 'Spoke', role: 'spoke', region: 'West Europe', prefixes: ['10.1.0.0/16'],
      subnets: [{ id: 'workload', name: 'Workload', prefix: '10.1.1.0/24' }], gateways: [], appliances: [] },
  ]
  const flags = { allowVirtualNetworkAccess: !blockPeering, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
  result.vnetPeerings = [{ id: 'peer', name: 'Gateway transit', vnetAId: 'hub', vnetBId: 'spoke', enabled: true,
    aToB: { ...flags, allowGatewayTransit: true }, bToA: { ...flags, useRemoteGateways: true } }]
  result.erLocations = [{ id: 'location', name: 'ER location' }]
  result.sites = [{ id: 'dc', name: 'Datacenter', asn: 65001, prefixes: ['172.16.0.0/24'] }]
  result.erLinks = [
    { id: 'er-gateway', name: 'Gateway connection', locationId: 'location', targetKind: 'vnet-gateway', targetId: 'gateway', enabled: true },
    { id: 'er-site', name: 'Site connection', locationId: 'location', targetKind: 'site', targetId: 'dc', enabled: true },
  ]
  return result
}

async function openMenu(page: Page, id: string) {
  await page.getByTestId(id).focus()
  await page.keyboard.press('Shift+F10')
}

async function trace(page: Page, mode: string, blockPeering = false) {
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology(blockPeering))
  await page.goto(`/?mode=${mode}`)
  await expect(page.locator('.path-flow-circle')).toHaveCount(0)
  await openMenu(page, 'aznet-subnet-workload')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('site:dc:172.16.0.0/24')
  await page.getByTestId('aznet-run-trace-btn').click()
}

async function speeds(page: Page) {
  return page.locator('.path-flow').evaluateAll((flows) => flows.map((flow) => {
    const track = flow.querySelector<SVGPathElement>('.path-flow-track')!
    const matrix = track.getScreenCTM()!
    return track.getTotalLength() * Math.hypot(matrix.a, matrix.b) / flow.querySelector('animateMotion')!.getSimpleDuration()
  }))
}

test('delayed optional canvas chunks do not revert a drag or conceal pending flow visuals', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const held = new Set<string>()
  await page.route(/\/(?:AzureNetPathMotion|FlowExportControls|wan-fabric|CanvasSelectionActions)[.-]/, async route => {
    held.add(route.request().url())
    await pending
    await route.continue()
  })
  try {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await trace(page, 'full')
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric Path')
    await expect.poll(() => [...held].some(url => url.includes('AzureNetPathMotion'))).toBe(true)
    await expect(page.getByRole('status').filter({ hasText: 'Loading flow export controls…' })).toBeVisible()
    const lanes = page.locator('.packet-flow-lane')
    await expect(lanes).toHaveCount(2)
    for (const lane of await lanes.all()) await expect(lane).toHaveCSS('border-top-style', 'solid')
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    const node = page.getByTestId('aznet-vnet-hub')
    const frame = node.locator('.network-node-frame')
    const previous = await frame.getAttribute('x')
    const box = await node.boundingBox()
    await page.mouse.move(box!.x + 25, box!.y + 18)
    await page.mouse.down()
    await page.mouse.move(box!.x + 105, box!.y + 48, { steps: 4 })
    await page.mouse.up()
    await expect(frame).not.toHaveAttribute('x', previous!, { timeout: 2000 })
    const moved = await frame.getAttribute('x')
    await expect(page.getByTestId('aznet-path-motion-loading')).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const topology = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology
      return topology.vnets.find((node: { id: string }) => node.id === 'hub').x
    })).toBe(Number(moved))
    release()
    await expect(page.locator('.path-flow')).toHaveCount(2)
    await expect(page.getByTestId('aznet-path-motion-loading')).toHaveCount(0)
    await expect(frame).toHaveAttribute('x', moved!)
  } finally { release() }
})

for (const mode of ['full']) {
  test(`${mode} keeps active flow evidence and dialogs independent of canvas selection`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await trace(page, mode)
    const svg = page.getByTestId('aznet-diagram-svg')
    const edge = page.getByTestId('aznet-erlink-er-gateway')
    const path = edge.locator('.aznet-edge-path')
    const flowEvidence = () => page.locator('.path-flow').evaluateAll((flows) => flows.map((flow) => ({
      direction: flow.getAttribute('data-direction'), segments: flow.getAttribute('data-segments'),
      track: flow.querySelector('path')!.getAttribute('d'),
    })))
    await expect(page.locator('.path-flow')).toHaveCount(2)
    const evidence = await flowEvidence()
    await expect(path).toHaveAttribute('stroke', 'var(--forward)')
    await edge.focus()
    await page.keyboard.press('Enter')
    await expect(edge).toHaveAttribute('aria-pressed', 'true')
    await expect(path).toHaveAttribute('stroke', 'var(--forward)')
    await svg.click({ position: { x: 12, y: 12 } })
    await expect(edge).toHaveAttribute('aria-pressed', 'false')
    expect(await flowEvidence()).toEqual(evidence)
    await expect(page.getByRole('dialog', { name: 'Flow explorer', exact: true })).toBeVisible()
    await edge.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await expect(edge).toHaveAttribute('aria-pressed', 'false')
    await expect(path).toHaveAttribute('stroke', 'var(--forward)')
    expect(await flowEvidence()).toEqual(evidence)
    const node = page.getByTestId('aznet-select-vnet-hub')
    await node.focus()
    await page.keyboard.press('Enter')
    await openSelectedVnetDetail(page)
    await expect(page.locator('dialog[open]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(node).toHaveAttribute('aria-pressed', 'true')
    expect(await flowEvidence()).toEqual(evidence)
  })

  test(`${mode} streams filled circles along independent forward/return paths and keeps motion aligned`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await trace(page, mode)
    await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric Path')
    await expect(page.locator('.path-flow')).toHaveCount(2)
    const forward = page.locator('.path-flow[data-direction="forward"]')
    const reverse = page.locator('.path-flow[data-direction="return"]')
    expect(await forward.evaluate((node) => JSON.parse(node.getAttribute('data-segments')!))).toEqual([
      { id: 'peer', from: 'vnet:spoke', to: 'vnet:hub' },
      { id: 'er-gateway', from: 'vnet:hub', to: 'er-location:location' },
      { id: 'er-site', from: 'er-location:location', to: 'site:dc' },
    ])
    expect(await reverse.evaluate((node) => JSON.parse(node.getAttribute('data-segments')!))).toEqual([
      { id: 'er-site', from: 'site:dc', to: 'er-location:location' },
      { id: 'er-gateway', from: 'er-location:location', to: 'vnet:hub' },
      { id: 'peer', from: 'vnet:hub', to: 'vnet:spoke' },
    ])
    expect(await page.locator('.path-flow-circle').count()).toBeGreaterThan(2)
    for (const style of ['default', 'curved', 'straight']) {
      await openWorkspaceMenu(page, 'View')
      await page.getByLabel('Connection style', { exact: true }).selectOption(style)
      await page.keyboard.press('Escape')
      const motion = await forward.evaluate(async (flow) => {
      const svg = flow.ownerSVGElement!
      const track = flow.querySelector<SVGPathElement>('.path-flow-track')!
      const circle = flow.querySelector('circle')!
      const animation = circle.querySelector('animateMotion')!
      svg.pauseAnimations()
      const duration = animation.getSimpleDuration(), start = animation.getStartTime()
      const errors = []
      for (const fraction of [0.2, 0.6]) {
        svg.setCurrentTime(start + duration * fraction)
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        const actual = new DOMPoint().matrixTransform(circle.getScreenCTM()!)
        const expected = track.getPointAtLength(track.getTotalLength() * fraction).matrixTransform(track.getScreenCTM()!)
        errors.push(Math.hypot(actual.x - expected.x, actual.y - expected.y))
      }
      const edges = ['aznet-peering-peer', 'aznet-erlink-er-gateway', 'aznet-erlink-er-site'].map((id) =>
        svg.querySelector<SVGPathElement>(`[data-testid="${id}"] .aznet-edge-path`)!)
      let previous: DOMPoint | undefined
      const distance = edges.reduce((sum, edge, index) => {
        const length = edge.getTotalLength()
        const from = edge.getPointAtLength(index < 2 ? length : 0)
        const to = edge.getPointAtLength(index < 2 ? 0 : length)
        const join = previous ? Math.hypot(previous.x - from.x, previous.y - from.y) : 0
        previous = to
        return sum + length + join
      }, 0)
      svg.unpauseAnimations()
      return { errors, distance, trackLength: track.getTotalLength(), fill: getComputedStyle(circle).fill, pointerEvents: getComputedStyle(circle).pointerEvents }
    })
    expect(Math.max(...motion.errors)).toBeLessThan(2)
    expect(motion.trackLength).toBeCloseTo(motion.distance, 0)
    expect(motion.fill).toBe(await page.locator('.path-flow-circle').first().evaluate(() => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--forward)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }))
    expect(motion.pointerEvents).toBe('none')
    }
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await page.getByTitle('Zoom in', { exact: true }).click()
    await expect.poll(async () => (await speeds(page)).every((speed) => Math.abs(speed - 200) < 0.01)).toBe(true)
    const oldTrack = await forward.locator('path').getAttribute('d')
    const box = await page.getByTestId('aznet-vnet-hub').boundingBox()
    await page.mouse.move(box!.x + 25, box!.y + 18)
    await page.mouse.down()
    await page.mouse.move(box!.x + 95, box!.y + 48, { steps: 4 })
    await page.mouse.up()
    await expect(forward.locator('path')).not.toHaveAttribute('d', oldTrack!)
    await expect.poll(async () => (await speeds(page)).every((speed) => Math.abs(speed - 200) < 0.01)).toBe(true)
    await page.setViewportSize({ width: 1100, height: 800 })
    await expect.poll(async () => (await speeds(page)).every((speed) => Math.abs(speed - 200) < 0.01)).toBe(true)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
    await expect(page.getByTestId('aznet-erlink-er-site').locator('.aznet-edge-path')).toHaveAttribute('stroke', 'var(--forward)')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(page.locator('.path-flow')).toHaveCount(2)
    await page.getByTestId('aznet-clear-highlights-btn').click()
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
    await openMenu(page, 'aznet-subnet-workload')
    await page.getByRole('menuitem', { name: 'Show path to', exact: true }).click()
    await page.getByRole('menuitem', { name: 'All workload endpoints', exact: true }).click()
    await page.getByTestId('flow-group-pair').filter({ hasText: 'Hub workload' }).click()
    await expect(page.locator('.path-flow')).toHaveCount(2)
    expect(await forward.evaluate((node) => JSON.parse(node.getAttribute('data-segments')!))).toEqual([
      { id: 'peer', from: 'vnet:spoke', to: 'vnet:hub' },
    ])
    await page.getByTestId('aznet-select-vnet-spoke').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Delete')
    await page.getByRole('dialog', { name: 'Delete VNet', exact: true }).getByRole('button', { name: 'Confirm deletion', exact: true }).click()
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
  })
}

test('failed peering crossings never animate an untraversed link', async ({ page }) => {
  await trace(page, 'hub-spoke', true)
  await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Flow Blocked')
  const segments = await page.locator('.path-flow').evaluateAll((flows) =>
    flows.flatMap((flow) => JSON.parse(flow.getAttribute('data-segments')!) as { id: string }[]))
  expect(segments.some((segment) => segment.id === 'peer')).toBe(false)
})

test('flags a bad default next hop even when BGP bypasses it, and stops the trace when it wins', async ({ page }) => {
  const design = topology()
  design.vnets[1].subnets[0].routeTableId = 'bad-default'
  design.udrTables = [{
    id: 'bad-default', name: 'Spoke default', region: 'West Europe', disableBgpRoutePropagation: false,
    routes: [{ id: 'default', name: 'default', prefix: '0.0.0.0/0',
      nextHopType: 'VirtualAppliance', nextHopIp: '10.0.1.69', enabled: true }],
  }]
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, design)
  await page.goto('/?mode=full')
  await openMenu(page, 'aznet-subnet-workload')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('site:dc:172.16.0.0/24')
  await page.getByTestId('aznet-run-trace-btn').click()
  await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Symmetric Path')
  await expect(page.locator('.path-flow[data-direction="forward"]')).toHaveAttribute('data-segments', /er-gateway/)
  await page.getByTestId('aznet-tab-diagnostics').click()
  const finding = page.getByTestId('aznet-finding-udr-next-hop-unresolved')
  await expect(finding).toContainText('10.0.1.69')
  await expect(finding).toContainText('more-specific route can still succeed')
  await expect(page.getByTestId('aznet-autofix-udr-next-hop-unresolved')).toHaveCount(0)
  await openMenu(page, 'aznet-subnet-workload')
  await page.getByRole('menuitem', { name: 'Configure Subnet (Name, Prefix, Route Table, PE Policies)...', exact: true }).click()
  await revealInDisclosures(page.getByTestId('aznet-rt-disable-bgp-bad-default'))
  await page.getByTestId('aznet-rt-disable-bgp-bad-default').check()
  await page.getByTestId('aznet-tab-tracer').click()
  await page.getByTestId('aznet-run-trace-btn').click()
  await expect(page.getByTestId('aznet-symmetry-verdict')).toContainText('Flow Blocked')
  await expect(page.locator('.path-flow[data-direction="forward"]')).toHaveCount(0)
  await expect(page.locator('.path-flow[data-direction="return"]')).toHaveCount(1)
  await expect(page.getByTestId('aznet-forward-hops')).toContainText('10.0.1.69')
})

for (const preview of [true]) {
  test(`${preview ? 'default' : 'legacy'} presentation preserves native path motion in protected practice`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.addInitScript((value) => localStorage.setItem('aznet-ui-preview:v1', String(value)), preview)
    await trace(page, 'full')
    await expect(page.locator('.path-flow')).toHaveCount(2)
    const normalSegments = await page.locator('.path-flow').evaluateAll(flows => flows.map(flow => flow.getAttribute('data-segments')))
    const normal = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await openLearning(page)
    await loadLearningNetwork(page)
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
    await openMenu(page, 'aznet-select-vnet-app')
    await learningAnchor(page, 'peer-menu', 'app').click()
    await learningAnchor(page, 'peer-target', 'app', 'partner').click()
    await openMenu(page, 'aznet-subnet-app-work')
    await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
    await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:partner:partner-work')
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.locator('.path-flow')).toHaveCount(2)
    const forward = page.locator('.path-flow[data-direction="forward"]')
    const reverse = page.locator('.path-flow[data-direction="return"]')
    await expect(forward).toHaveAttribute('data-segments', /"from":"vnet:app","to":"vnet:partner"/)
    await expect(reverse).toHaveAttribute('data-segments', /"from":"vnet:partner","to":"vnet:app"/)
    const circle = forward.locator('circle').first()
    const position = () => circle.evaluate((node) => {
      const { e: x, f: y } = node.getScreenCTM()!
      return { x, y }
    })
    const start = await position()
    await expect.poll(async () => {
      const current = await position()
      return Math.hypot(current.x - start.x, current.y - start.y)
    }).toBeGreaterThan(5)
    const peering = page.locator('[data-testid^="aznet-peering-"]').locator('.aznet-edge-path')
    await expect(peering).toHaveAttribute('stroke', 'var(--forward)')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
    await expect(peering).toHaveAttribute('stroke', 'var(--forward)')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(page.locator('.path-flow')).toHaveCount(2)
    await page.getByTestId('aznet-clear-highlights-btn').click()
    await expect(page.locator('.path-flow')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close Flow explorer', exact: true }).click()
    await page.getByTestId('practice-workspace-bar').getByRole('button', { name: 'Return to my design', exact: true }).click()
    await expect(page.getByTestId('aznet-subnet-workload')).toBeVisible()
    await expect(page.locator('.path-flow')).toHaveCount(2)
    expect(await page.locator('.path-flow').evaluateAll(flows => flows.map(flow => flow.getAttribute('data-segments')))).toEqual(normalSegments)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(normal)
  })
}
