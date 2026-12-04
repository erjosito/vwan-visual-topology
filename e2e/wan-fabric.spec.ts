import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createEmptyAzNetTopology } from '../src/azure-net/model'
import { connectedGroupEdgeId } from '../src/azure-net/connected-groups'

async function menu(page: Page, id: string) {
  await page.getByTestId(id).focus()
  await page.keyboard.press('Shift+F10')
}

function connectedGroupTopology() {
  const topology = createEmptyAzNetTopology()
  topology.vnets = ['a', 'b', 'c'].map((id, index) => ({
    id, name: `VNet ${id.toUpperCase()}`, region: index === 1 ? 'eastus' : 'westeurope',
    role: 'spoke', prefixes: [`10.${index + 1}.0.0/16`],
    subnets: [{ id: `${id}-work`, name: 'workload', prefix: `10.${index + 1}.1.0/24` }],
    gateways: [], appliances: [], x: 40 + index * 350, y: 40,
  }))
  const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
  topology.vnetPeerings = [{
    id: 'existing-peering', name: 'Existing peering', vnetAId: 'a', vnetBId: 'c', enabled: true,
    aToB: { ...flags }, bToA: { ...flags },
  }]
  return topology
}

for (const mode of ['hub-spoke', 'full']) for (const profile of [
  { width: 1440, theme: 'light', ja: false, preview: false },
  { width: 390, theme: 'dark', ja: true, preview: true },
]) test(`Connected group selection emphasizes declared members, not route eligibility (${mode}, ${profile.theme})`, async ({ page }) => {
  const topology = connectedGroupTopology()
  topology.vnets.push({ ...structuredClone(topology.vnets[2]), id: 'outside', name: 'Nonmember',
    prefixes: ['10.4.0.0/16'], subnets: [], x: 1090 })
  topology.vnets.push({ ...structuredClone(topology.vnets[2]), id: 'unknown', name: 'Unknown region',
    region: '', prefixes: ['10.5.0.0/16'], subnets: [], x: 1090, y: 380 })
  topology.vnets[0].subnets[0].prefix = '10.99.0.0/24'
  topology.connectedGroups = [
    { id: 'regional', name: 'Regional members', scope: 'regional', memberVnetIds: ['a', 'b', 'unknown'] },
    { id: 'global', name: 'Global members', scope: 'global', memberVnetIds: ['a', 'b', 'c'] },
  ]
  topology.vnets[2].prefixes = ['10.2.0.0/16']
  topology.vnets[2].subnets[0].prefix = '10.2.2.0/24'
  await page.setViewportSize({ width: profile.width, height: 900 })
  await page.addInitScript(({ topology, profile }) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', String(profile.preview))
    localStorage.setItem('aznet-theme', profile.theme)
    localStorage.setItem('aznet-workspace-tools:v1', 'closed')
    localStorage.setItem('vwan-visual-topology:language:v1', profile.ja ? 'ja' : 'en')
  }, { topology, profile })
  await page.goto(`/?mode=${mode}`)
  const read = () => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const original = await read()
  const activate = async (id: string) => {
    const node = page.getByTestId(id)
    await node.focus()
    await node.press('Enter')
    await expect(node).toHaveAttribute('aria-pressed', 'true')
    await expect(node).toBeFocused()
    await expect(node).toHaveCSS('outline-style', 'solid')
  }
  const highlights = page.getByTestId('aznet-connected-group-member-highlight')
  const members = async (ids: string[]) => {
    await expect(highlights).toHaveCount(ids.length)
    for (const id of ['a', 'b', 'c', 'outside', 'unknown']) {
      const node = page.getByTestId(`aznet-select-vnet-${id}`)
      await expect(node.getByTestId('aznet-connected-group-member-highlight')).toHaveCount(ids.includes(id) ? 1 : 0)
      await expect(node).toHaveAttribute('aria-pressed', 'false')
      if (ids.includes(id)) {
        await expect(node).toHaveAttribute('aria-description', /Regional members|Global members/)
        const halo = node.getByTestId('aznet-connected-group-member-highlight')
        await expect(halo).toHaveAttribute('stroke-dasharray', '5 3')
        await expect(halo).toHaveCSS('pointer-events', 'none')
        await expect(halo).not.toHaveCSS('stroke', 'none')
      }
    }
  }
  await activate('aznet-connected-group-regional')
  await members(['a', 'b', 'unknown'])
  for (const halo of await highlights.all()) await expect(halo).toHaveAttribute('data-connected-group-id', 'regional')
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCount(0)
  await expect(page.locator('[data-testid="aznet-connected-group-membership"][data-emphasized="true"]')).toHaveCount(3)
  await expect(page.getByTestId('aznet-select-vnet-a').locator('.network-node-frame')).toHaveAttribute('stroke', 'var(--error)')
  await activate('aznet-connected-group-global')
  await members(['a', 'b', 'c'])
  const direct = page.getByTestId('aznet-connected-group-direct')
  await expect(direct).toHaveCount(2)
  expect(await direct.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-canvas-connection-id'))))
    .not.toContain(connectedGroupEdgeId('b', 'c'))
  for (const edge of await direct.all()) await expect(edge).toHaveAttribute('data-connected-group-ids', '["global"]')
  expect((await new AxeBuilder({ page }).include('[data-testid="aznet-select-vnet-a"]')
    .withRules(['label-content-name-mismatch']).analyze()).violations).toEqual([])
  await activate('aznet-select-vnet-a')
  await expect(highlights).toHaveCount(0)
  const memberships = page.locator('[data-testid="aznet-connected-group-membership"][data-emphasized="true"]')
  await expect(memberships).toHaveCount(2)
  expect(await memberships.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-connected-group-id')).sort()))
    .toEqual(['global', 'regional'])
  await page.getByTestId('aznet-diagram-svg').press('Escape')
  await expect(memberships).toHaveCount(0)
  await expect(page.getByTestId('aznet-select-vnet-a')).toHaveAttribute('aria-pressed', 'false')
  expect(await read()).toBe(original)
  if (!profile.ja) {
    await menu(page, 'aznet-select-vnet-a')
    await page.getByRole('menuitem', { name: /Simulate failure of Azure region/ }).click()
    await expect(page.getByTestId('aznet-vnet-a')).toHaveAttribute('data-simulated-failed', 'true')
    await activate('aznet-connected-group-global')
    await members(['a', 'b', 'c'])
    await expect(page.getByTestId('aznet-vnet-a')).toHaveAttribute('data-simulated-failed', 'true')
    await expect(page.getByTestId('aznet-vnet-a')).toHaveCSS('opacity', '0.6')
    await expect(page.getByTestId('aznet-select-vnet-a').locator('.network-node-frame')).toHaveAttribute('stroke', 'var(--error)')
  }
  await activate('aznet-connected-group-global')
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: profile.ja ? '削除を確定' : 'Confirm deletion', exact: true }).click()
  await expect(highlights).toHaveCount(0)
  await expect(page.getByTestId('aznet-select-vnet-a')).not.toHaveAttribute('aria-description', /Global members/)
  await activate('aznet-connected-group-regional')
  await members(['a', 'b', 'unknown'])
})

for (const profile of [
  { mode: 'hub-spoke', preview: false, ja: false },
  { mode: 'full', preview: true, ja: true },
]) test(`Connected groups author membership, scope, history and safe deletion (${profile.mode})`, async ({ page }) => {
  const text = (en: string, ja: string) => profile.ja ? ja : en
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.addInitScript(({ topology, profile }) => {
    if (!localStorage.getItem('aznet-visual-topology:v1'))
      localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
    localStorage.setItem('aznet-ui-preview:v1', String(profile.preview))
    localStorage.setItem('vwan-visual-topology:language:v1', profile.ja ? 'ja' : 'en')
  }, { topology: connectedGroupTopology(), profile })
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(`/?mode=${profile.mode}`)
  const canvas = page.getByTestId('aznet-diagram-svg')
  await expect(canvas).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(requests.some((url) => /ConnectedGroup(Editor|Scene)|connected-group-(actions|links)|PathMotion|AzureNet(?:HoverEditor|PolicyScene)|RouteMapPreview/.test(url))).toBe(false)
  await canvas.click({ position: { x: 500, y: 330 }, button: 'right' })
  await page.getByRole('menuitem', { name: text('Add connected group here', 'ここに接続グループを追加'), exact: true }).click()
  const editor = page.getByTestId('aznet-connected-group-config')
  await editor.getByLabel(text('Connected group name', '接続グループ名'), { exact: true }).fill('Application fabric')
  await editor.getByRole('checkbox', { name: /VNet A/ }).check()
  await editor.getByRole('checkbox', { name: /VNet B/ }).check()
  await expect(page.getByTestId('aznet-connected-group-membership')).toHaveCount(2)
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCount(0)
  await editor.getByLabel(text('Connectivity scope', '接続スコープ'), { exact: true }).selectOption('global')
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveCount(0)
  const groupId = await page.evaluate(() => JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.connectedGroups[0].id as string)
  const group = page.getByTestId(`aznet-connected-group-${groupId}`)
  const moved = String(Number(await group.locator('rect').first().getAttribute('x')) + 5)
  await group.focus()
  await page.keyboard.press('ArrowRight')
  await expect(group.locator('rect').first()).toHaveAttribute('x', moved)
  await expect.poll(() => page.evaluate((id) =>
    JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology.layout.positions.layered[id].x, groupId)).toBe(Number(moved))
  await page.reload()
  await expect(group.locator('rect').first()).toHaveAttribute('x', moved!)
  expect((await new AxeBuilder({ page }).include(`[data-testid="aznet-connected-group-${groupId}"]`)
    .withRules(['label-content-name-mismatch']).analyze()).violations).toEqual([])
  if (profile.preview) {
    await page.setViewportSize({ width: 390, height: 844 })
    await menu(page, `aznet-connected-group-${groupId}`)
    await page.getByRole('menuitem', { name: text('Configure connected group', '接続グループを構成'), exact: true }).click()
    await expect(editor).toBeVisible()
    expect(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1440, height: 1000 })
  }
  await menu(page, 'aznet-select-vnet-a')
  await page.getByRole('menuitem', { name: text('Connected group memberships', '接続グループのメンバーシップ'), exact: true }).click()
  await expect(editor.getByRole('checkbox', { name: /Application fabric/ })).toBeChecked()
  await editor.getByRole('checkbox', { name: /Application fabric/ }).uncheck()
  await expect(page.getByTestId('aznet-connected-group-membership')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Undo|元に戻す/ }).click()
  await expect(page.getByTestId('aznet-connected-group-membership')).toHaveCount(2)
  await group.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: text('Confirm deletion', '削除を確定'), exact: true }).click()
  await expect(group).toHaveCount(0)
  await expect.poll(() => page.evaluate((id) => {
    const topology = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology
    return [topology.connectedGroups.length, topology.vnets.length, topology.vnetPeerings.length, topology.layout.positions.layered[id]]
  }, groupId)).toEqual([0, 3, 1, undefined])
})

test('Connected groups deduplicate direct trace paths and prune deleted VNet membership atomically', async ({ page }) => {
  const topology = connectedGroupTopology()
  topology.connectedGroups = [
    { id: 'group-one', name: 'First group', scope: 'global', memberVnetIds: ['a', 'b'] },
    { id: 'group-two', name: 'Second group', scope: 'global', memberVnetIds: ['a', 'b'] },
    { id: 'group-three', name: 'Third group', memberVnetIds: [] },
  ]
  topology.vwanHubs = [{
    id: 'hub', name: 'Existing hub', preference: 'ExpressRoute',
    routingIntent: { private: false, internet: false }, x: 500, y: 400,
  }]
  topology.vnets[0].vwanHubAttachment = { hubId: 'hub', enabled: true }
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto('/?mode=full')
  await menu(page, 'aznet-select-vnet-a')
  await page.getByRole('menuitem', { name: 'Connected group memberships', exact: true }).click()
  const editor = page.getByTestId('aznet-connected-group-config')
  await expect(editor.getByRole('checkbox', { name: /First group/ })).toBeChecked()
  await expect(editor.getByRole('checkbox', { name: /Second group/ })).toBeChecked()
  await expect(editor.getByRole('checkbox', { name: /Third group/ })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByTestId('aznet-connected-group-group-one').focus()
  await page.keyboard.press('Enter')
  const direct = page.getByTestId('aznet-connected-group-direct')
  await expect(direct).toHaveCount(1)
  await expect(direct).toHaveAttribute('data-connected-group-ids', JSON.stringify(['group-one', 'group-two']))
  await menu(page, 'aznet-select-vnet-a')
  await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
  await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:b:b-work')
  await page.getByTestId('aznet-run-trace-btn').click()
  await expect(direct).toHaveAttribute('stroke', 'var(--forward)')
  const forward = page.locator('.path-flow[data-direction="forward"]')
  await expect(forward).toHaveCount(1)
  const segments = await forward.evaluate((node) => JSON.parse(node.getAttribute('data-segments')!))
  expect(segments).toContainEqual(expect.objectContaining({ id: connectedGroupEdgeId('a', 'b'), from: 'vnet:a', to: 'vnet:b' }))
  expect(segments.some((segment: { id: string; from: string; to: string }) =>
    /membership|group-one|group-two/.test(`${segment.id} ${segment.from} ${segment.to}`))).toBe(false)
  await page.keyboard.press('Escape')
  await page.getByTestId('aznet-connected-group-group-one').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology
    return [saved.vnets[0].vwanHubAttachment, saved.vnetPeerings.length, saved.connectedGroups.map((group: { id: string }) => group.id)]
  })).toEqual([{ hubId: 'hub', enabled: true }, 1, ['group-two', 'group-three']])
  await page.getByTestId('aznet-select-vnet-b').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('aznet-visual-topology:v1')!).topology
    return [saved.vnets.map((vnet: { id: string }) => vnet.id), saved.connectedGroups[0].memberVnetIds]
  })).toEqual([['a', 'c'], ['a']])
  await page.getByTestId('aznet-connected-group-group-two').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-connected-group-member-highlight')).toHaveCount(1)
  await expect(page.getByTestId('aznet-select-vnet-a').getByTestId('aznet-connected-group-member-highlight')).toBeVisible()
  await expect(page.locator('[data-testid="aznet-connected-group-membership"][data-member-vnet-id="b"]')).toHaveCount(0)
})

test('Connected groups retain membership links when overlapping VNet spaces withdraw a direct pair', async ({ page }) => {
  const topology = connectedGroupTopology()
  topology.vnets[2].prefixes = ['10.2.0.0/16']
  topology.vnets[2].subnets[0].prefix = '10.2.2.0/24'
  topology.connectedGroups = [{ id: 'overlap-group', name: 'Overlapping members', scope: 'global', memberVnetIds: ['a', 'b', 'c'] }]
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.goto('/?mode=full')
  await page.getByTestId('aznet-connected-group-overlap-group').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('aznet-connected-group-membership')).toHaveCount(3)
  const direct = page.getByTestId('aznet-connected-group-direct')
  await expect(direct).toHaveCount(2)
  expect(await direct.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-canvas-connection-id'))))
    .not.toContain(connectedGroupEdgeId('b', 'c'))
})

test('Connected groups keep routing and the saved design usable when optional trace animation cannot load', async ({ page }) => {
  const topology = connectedGroupTopology()
  topology.connectedGroups = [{ id: 'group', name: 'Application group', scope: 'global', memberVnetIds: ['a', 'b'] }]
  await page.addInitScript((value) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology: value }))
  }, topology)
  await page.route('**/PathMotion*', (route) => route.abort())
  await page.goto('/?mode=full')
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  const runTrace = async () => {
    await menu(page, 'aznet-select-vnet-a')
    await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
    await page.getByTestId('aznet-trace-dest-select').selectOption('subnet:b:b-work')
    await page.getByTestId('aznet-run-trace-btn').click()
    await expect(page.getByTestId('aznet-symmetry-verdict')).toBeVisible()
  }
  await runTrace()
  await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toBeVisible()
  await expect(page.getByTestId('aznet-connected-group-direct')).toHaveAttribute('stroke', 'var(--forward)')
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  await page.unroute('**/PathMotion*')
  await page.reload()
  await runTrace()
  await expect(page.locator('.path-flow[data-direction="forward"]')).toHaveCount(1)
  await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toHaveCount(0)
})

test('Connected groups keep the workspace usable when an optional hover editor cannot load', async ({ page }) => {
  const topology = connectedGroupTopology()
  topology.vnets = topology.vnets.filter((vnet) => vnet.id !== 'b')
  await page.addInitScript((topology) => {
    localStorage.setItem('aznet-visual-topology:v1', JSON.stringify({ sampleId: '', topology }))
  }, topology)
  await page.route('**/AzureNetHoverEditor*', (route) => route.abort())
  await page.goto('/?mode=hub-spoke')
  const saved = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
  await page.getByTestId('aznet-peering-pill-existing-peering').hover()
  await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toBeVisible()
  await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(saved)
  await page.unroute('**/AzureNetHoverEditor*')
  await page.reload()
  await page.getByTestId('aznet-peering-pill-existing-peering').hover()
  await expect(page.getByTestId('aznet-peering-hover-card')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Optional canvas visual unavailable.' })).toHaveCount(0)
})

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
  const fabric = page.getByTestId('aznet-wan-wan-a')
  await expect(fabric.locator(':scope > rect')).toHaveAttribute('width', '180')
  await expect(fabric.locator(':scope > rect')).toHaveAttribute('height', '52')
  const icon = fabric.locator('.node-icon.wan image')
  await expect(icon).toHaveAttribute('preserveAspectRatio', 'xMidYMid meet')
  expect(await icon.evaluate(async element => {
    const image = new Image()
    image.src = element.getAttribute('href')!
    await image.decode()
    return [image.naturalWidth, image.naturalHeight]
  })).toEqual([18, 18])
  const size = await icon.evaluate(element => {
    const box = element.getBoundingClientRect()
    const scale = (element.closest('svg') as SVGSVGElement).getScreenCTM()!.a
    return [box.width / scale, box.height / scale]
  })
  expect(size[0]).toBeCloseTo(24)
  expect(size[1]).toBeCloseTo(24)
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
      await expect(page.getByRole('menuitem', { name: 'Association and propagation', exact: true })).toBeFocused()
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
