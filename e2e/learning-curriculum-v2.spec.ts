import { openWorkspaceMenu } from './document-action-helpers'
import { openSelectedVnetDetail } from './packet-trace-helpers'
import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { AzNetTopology } from '../src/azure-net/model'
import type { CourseBundle, CourseCheck, CourseGuidance } from '../src/learning/course-contract'
import { curriculumV2Bundle } from '../src/learning/curriculum-v2'
import { matchesConfiguration } from '../src/learning/configuration-check'
import { guidedProgressKey } from '../src/learning/progress-ledger'
import { practiceWorkspaceKey } from '../src/learning/practice-workspace'
import { sidebarLabels } from '../src/learning/sidebar-content'
import { runnerLabels } from '../src/learning/runner-content'
import { orderedTasks } from '../src/learning/runner'
import { loadLanguage, translate } from '../src/messages'
import { hubRouteTables, hubRouteTableLabel } from '../src/hub-routing'
import { curriculumV2Segments } from '../src/learning/curriculum-v2-topologies'
import { simulateAzNet } from '../src/azure-net/engine'
import '../src/packet-messages-ja'
import '../src/route-map-messages-ja'
import '../src/network-detail-messages-ja'
import '../src/flow-explorer-messages-ja'
import '../src/azure-net/vpn-er-messages-ja'
import { advanceLearningTask, completeLearningTasks, completionFixture, createLessonPeering, learningAnchor, learningOptions, learningSidebar, loadLearningNetwork, openLearning, seedCurrentTask, traceNativeLearningPath } from './learning-helpers'

type Language = 'en' | 'ja'
type CourseTask = CourseBundle['lessons'][number]['tasks'][number]
test.use({ actionTimeout: 15_000 })

for (const language of ['en', 'ja'] as const) for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 1000 }]) {
  test(`${language}: compact curriculum entry layout at ${viewport.width}x${viewport.height}`, async ({ browser }) => {
    test.setTimeout(240_000)
    const samples = [...curriculumV2Bundle.lessons.map(lesson => lesson.taskOrder[0]),
      'v2-peering.connect', 'v2-segmentation.regional-label', 'v2-handover.repair-reply']
    const measurements = []
    for (const taskId of samples) {
      const context = await browser.newContext({ viewport, colorScheme: language === 'ja' ? 'dark' : 'light' })
      const page = await context.newPage()
      try {
        await seedCurrentTask(page, taskId, language)
        await page.goto('/?mode=full')
        await openLearning(page)
        await loadLearningNetwork(page, language)
        const sidebar = learningSidebar(page), task = sidebar.getByTestId('learning-task')
        await expect(task).toHaveAttribute('data-task-id', taskId)
        await expect(sidebar.getByTestId('learning-situation')).toBeVisible()
        await expect(sidebar.getByTestId('learning-historical-recovery')).toHaveCount(0)
        const background = sidebar.locator('.learning-scenario-background')
        await expect(background).not.toHaveAttribute('open', '')
        await sidebar.evaluate(element => { element.scrollTop = 0 })
        const measure = () => task.locator('h4').evaluate(element => {
          const box = element.getBoundingClientRect()
          return { y: box.y, bottom: box.bottom, visible: document.elementFromPoint(box.x + 8, box.y + 8)?.closest('h4') === element }
        })
        const collapsed = await measure()
        expect(collapsed.visible, taskId).toBe(true)
        expect(collapsed.bottom, taskId).toBeLessThan(viewport.height - 32)
        const instruction = sidebar.getByTestId('learning-task-instruction')
        if (await instruction.count()) expect(await instruction.evaluate(element => {
          const range = document.createRange()
          range.setStart(element.firstChild!, 0)
          range.setEnd(element.firstChild!, Math.min(20, element.firstChild!.textContent!.length))
          const box = range.getBoundingClientRect()
          return box.top >= 0 && box.bottom < innerHeight
        }), taskId).toBe(true)
        if (taskId === 'v2-peering.inspect-local') {
          const guide = sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true })
          const box = (await guide.boundingBox())!
          expect(box.y + box.height).toBeLessThan(viewport.height - 8)
          expect(await guide.evaluate(element => {
            const box = element.getBoundingClientRect()
            return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
          })).toBe(true)
        }
        const screenshot = test.info().outputPath(`layout-${language}-${viewport.width}-${taskId}.png`)
        await page.screenshot({ path: screenshot })
        await test.info().attach(`${taskId}-collapsed`, { path: screenshot, contentType: 'image/png' })
        await background.locator('summary').focus()
        await page.keyboard.press('Enter')
        await expect(background.locator('[data-testid="learning-scenario-context"]')).toBeVisible()
        await sidebar.evaluate(element => { element.scrollTop = 0 })
        measurements.push({ taskId, collapsed, expanded: await measure() })
        await background.locator('summary').focus()
        await page.keyboard.press('Enter')
        await expect(background).not.toHaveAttribute('open', '')
      } finally { await context.close() }
    }
    await test.info().attach('entry-geometry', { body: JSON.stringify({ language, viewport, fixture: 'synthetic prior completions and lesson starter; layout only', measurements }, null, 2), contentType: 'application/json' })
  })
}

type PartialTree<T> = T extends (infer Item)[] ? PartialTree<Item>[] : T extends object ? { [Key in keyof T]?: PartialTree<T[Key]> } : T
const topology = (page: Page): Promise<AzNetTopology> => page.evaluate((key) =>
  JSON.parse(localStorage.getItem(key)!).document.topology, practiceWorkspaceKey)

async function show(page: Page, task: CourseTask, language: Language, accepts: (cue: CourseGuidance) => boolean) {
  await page.bringToFront()
  const cue = task.guidanceIds.map((id) => curriculumV2Bundle.guidance.find((cue) => cue.id === id)!).find(accepts)
  if (!cue) throw new Error(`No native guidance for ${task.id}`)
  const panel = learningSidebar(page), button = panel.getByTestId(`learning-guide-${cue.id}`)
  if (task.guidanceIds.length === 1) await expect(button).toBeVisible()
  else if (!await button.isVisible()) {
    await learningOptions(page, language)
    const navigation = panel.getByText(sidebarLabels.navigationHelp[language], { exact: true })
    if (!await navigation.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) await navigation.click()
  }
  await button.click()
  if (cue.action === 'er-routes.open') {
    const card = page.getByTestId('aznet-control-rib-card')
    await expect(card).toBeVisible()
    const row = learningAnchor(page, 'er-effective-prefix', cue.params.locationId, cue.params.prefix)
    await (await row.count() ? row : card).scrollIntoViewIfNeeded()
  }
  return cue
}

async function nativeEvidence(page: Page, task: CourseTask, check: CourseCheck, language: Language) {
  if ('failures' in check.params && check.params.failures?.length
    && task.guidanceIds.some((id) => curriculumV2Bundle.guidance.find((cue) => cue.id === id)?.action === 'failure.open')) {
    await show(page, task, language, (cue) => cue.action === 'failure.open')
    const button = learningAnchor(page, 'failure-action', 'location-a')
    if (!/Restore/.test(await button.innerText())) await button.click()
    else await page.keyboard.press('Escape')
  }
  if ('path' in check.params && check.params.path) await traceNativeLearningPath(page, check.params.path, language,
    task.id.startsWith('v2-handover.') ? 'sdwan-subnet' : 'app-work')
  if ('diagnostic' in check.params && check.params.diagnostic) {
    await show(page, task, language, (cue) => cue.action === 'diagnostics.open')
    const finding = learningAnchor(page, 'diagnostic', check.params.diagnostic.findingId)
    await finding.scrollIntoViewIfNeeded()
    await expect(finding).toBeVisible()
    await page.waitForTimeout(950)
  }
  if ('returnRoute' in check.params && check.params.returnRoute) {
    const scope = check.params.returnRoute
    await show(page, task, language, (cue) => cue.action === 'site-routes.open' && cue.params.siteId === scope.siteId)
    const row = learningAnchor(page, 'site-effective-prefix', scope.siteId, scope.prefix)
    await row.scrollIntoViewIfNeeded()
    await expect(row).toBeVisible()
    await page.waitForTimeout(950)
  }
}

async function configure(page: Page, task: CourseTask, check: Extract<CourseCheck, { kind: 'topology.configured' }>, language: Language) {
  if (task.id.startsWith('v2-ars-nva-ha.')) {
    await configureArsHa(page, task, language)
    return
  }
  const expected = check.params.expected as PartialTree<AzNetTopology>, before = await topology(page)
  for (const link of expected.erLinks ?? []) {
    if (matchesConfiguration(before.erLinks.find((item) => item.id === link.id), link)) continue
    await show(page, task, language, (cue) => cue.action === 'connection.configure' && cue.params.connectionId === link.id)
    const editor = page.getByTestId('aznet-hybrid-connection-editor')
    await editor.locator('input[name="enabled"]').setChecked(link.enabled!)
    await editor.getByRole('button', { name: translate(language, 'Save connection routing'), exact: true }).click()
  }
  for (const connection of expected.vpnConnections ?? []) {
    if (matchesConfiguration(before.vpnConnections.find((item) => item.id === connection.id), connection)) continue
    await show(page, task, language, (cue) => cue.action === 'connection.configure' && cue.params.connectionId === connection.id)
    const editor = page.getByTestId('aznet-hybrid-connection-editor')
    if (connection.enabled !== undefined) await editor.locator('input[name="enabled"]').setChecked(connection.enabled)
    if (connection.bgpEnabled !== undefined) await editor.locator('input[name="bgp"]').setChecked(connection.bgpEnabled)
    if (connection.staticPrefixes) await editor.locator('textarea[name="prefixes"]').fill(connection.staticPrefixes.join('\n'))
    await editor.getByRole('button', { name: translate(language, 'Save connection routing'), exact: true }).click()
  }
  for (const hub of expected.vwanHubs ?? []) {
    const original = before.vwanHubs.find((item) => hub.id ? item.id === hub.id : item.name === hub.name)
    if (matchesConfiguration(original, hub)) continue
    let hubId = original?.id
    if (!hubId) {
      await show(page, task, language, (cue) => cue.action === 'wan.configure')
      await page.getByTestId('aznet-wan-config').getByRole('button', { name: translate(language, 'Add hub to this WAN'), exact: true }).click()
      await expect.poll(async () => (await topology(page)).vwanHubs.length).toBe(before.vwanHubs.length + 1)
      hubId = (await topology(page)).vwanHubs.at(-1)!.id
      const editor = page.getByTestId(`aznet-vwanhub-config-${hubId}`)
      await editor.getByLabel(translate(language, 'Hub name'), { exact: true }).fill(hub.name!)
      await editor.getByRole('combobox', { name: translate(language, 'Azure Region'), exact: true }).selectOption({ label: hub.region! })
    } else await show(page, task, language, (cue) => cue.action === 'hub.configure' && 'hubId' in cue.params && cue.params.hubId === hubId)
    if (hub.routingIntent?.private !== undefined) await page.getByTestId(`aznet-private-routing-intent-${hubId}`).setChecked(hub.routingIntent.private)
    for (const table of hub.routeTables ?? []) {
      const labels = page.getByTestId('aznet-hub-tables-editor').getByLabel(`${translate(language, 'Table labels')} ${table.id}`, { exact: true })
      const original = before.vwanHubs.find((item) => item.id === hub.id)!.routeTables!.find((item) => item.id === table.id)!
      await labels.fill([...new Set([...original.labels, ...table.labels!])].join(', '))
      await labels.press('Tab')
    }
  }
  for (const scope of check.params.hubConnections ?? []) {
    await show(page, task, language, (cue) => cue.action === 'hub.configure' && 'hubName' in cue.params && cue.params.hubName === scope.hubName)
    for (const vnetId of scope.vnetIds) {
      const vnet = (await topology(page)).vnets.find((vnet) => vnet.id === vnetId)!
      await page.getByTestId('aznet-hub-tables-editor').getByRole('button', { name: translate(language, 'Connect {0}', vnet.name), exact: true }).click()
    }
  }
  for (const vnet of expected.vnets ?? []) {
    const original = (await topology(page)).vnets.find((item) => item.id === vnet.id)!
    if (matchesConfiguration(original, vnet)) continue
    const attachment = vnet.vwanHubAttachment
    if (attachment && !original.vwanHubAttachment) {
      await show(page, task, language, (cue) => cue.action === 'hub.configure' && 'hubId' in cue.params && cue.params.hubId === attachment.hubId)
      await page.getByTestId('aznet-hub-tables-editor').getByRole('button', {
        name: translate(language, 'Connect {0}', original.name), exact: true,
      }).click()
      await expect.poll(async () => (await topology(page)).vnets.find((item) => item.id === vnet.id)!.vwanHubAttachment?.enabled).toBe(true)
    }
    const connected = (await topology(page)).vnets.find((item) => item.id === vnet.id)!
    if (attachment?.hubRouting && !matchesConfiguration(connected.vwanHubAttachment?.hubRouting, attachment.hubRouting)) {
      const hub = before.vwanHubs.find((hub) => hub.id === connected.vwanHubAttachment!.hubId)!
      const cue = await show(page, task, language, (cue) =>
        (cue.action === 'hub.configure' && 'hubId' in cue.params && cue.params.hubId === hub.id)
        || (cue.action === 'connection-routing.open' && cue.params.hubId === hub.id && cue.params.vnetId === vnet.id))
      const group = cue.action === 'connection-routing.open' ? page.getByTestId('vwan-vnet-connection-panel')
        : learningAnchor(page, 'connection-routing', hub.id, original.id)
      if (attachment.hubRouting.associatedTableId) {
        await group.getByRole('combobox', { name: new RegExp(`^${translate(language, 'Associated table')}`) })
          .selectOption(attachment.hubRouting.associatedTableId)
      }
      if (attachment.hubRouting.propagatedTableIds) {
        for (const table of hubRouteTables(hub)) await group.getByRole('checkbox', { name: hubRouteTableLabel(hub.name, table), exact: true })
          .setChecked(attachment.hubRouting.propagatedTableIds.includes(table.id))
      }
      if (attachment.hubRouting.labels) {
        const labels = group.getByLabel(translate(language, 'Propagation labels'))
        await labels.fill(attachment.hubRouting.labels.join(', '))
        await labels.press('Tab')
      }
    }
  }
  for (const peering of expected.vnetPeerings ?? []) {
    const original = before.vnetPeerings.find((item) => item.id === peering.id)!
    if (matchesConfiguration(original, peering)) continue
    await show(page, task, language, (cue) => cue.action === 'peering.configure' && cue.params.peeringId === peering.id)
    const card = page.getByTestId(`aznet-peering-card-${peering.id}`)
    for (const direction of ['aToB', 'bToA'] as const) {
      const fields = peering[direction]
      if (!fields) continue
      const from = before.vnets.find((vnet) => vnet.id === (direction === 'aToB' ? original.vnetAId : original.vnetBId))!
      const to = before.vnets.find((vnet) => vnet.id === (direction === 'aToB' ? original.vnetBId : original.vnetAId))!
      const group = card.locator('.aznet-field-grid > div').filter({ has: page.getByText(`${from.name} → ${to.name}`, { exact: true }) })
      for (const [field, label] of [['allowGatewayTransit', 'Allow Gateway Transit'], ['useRemoteGateways', 'Use Remote Gateways']] as const) {
        if (fields[field] !== undefined && fields[field] !== original[direction][field]) await group.getByRole('checkbox', { name: label, exact: true }).setChecked(fields[field]!)
      }
    }
  }
  for (const table of expected.udrTables ?? []) {
    if (matchesConfiguration(before.udrTables.find((item) => item.id === table.id), table)) continue
    const cue = await show(page, task, language, (cue) => cue.action === 'route-table.configure' && cue.params.routeTableId === table.id)
    if (cue.action !== 'route-table.configure') throw new Error('Original UDR guidance required')
    if (table.disableBgpRoutePropagation !== undefined) await page.getByTestId(`aznet-rt-disable-bgp-${table.id}`).setChecked(table.disableBgpRoutePropagation)
    for (const route of table.routes ?? []) {
      const row = learningAnchor(page, 'udr-route', cue.params.vnetId, cue.params.subnetId, table.id!, route.id!)
      if (route.enabled !== undefined) await row.getByRole('checkbox').setChecked(route.enabled)
      if (route.nextHopIp !== undefined) {
        await row.locator('input[type="text"]').nth(2).fill(route.nextHopIp)
        await row.locator('input[type="text"]').nth(2).press('Tab')
      }
    }
  }
  for (const lb of expected.inventory?.loadBalancers ?? []) {
    const original = before.inventory!.loadBalancers!.find((item) => item.id === lb.id)!
    if (matchesConfiguration(original, lb)) continue
    await show(page, task, language, (cue) => cue.action === 'load-balancer.configure' && cue.params.loadBalancerId === lb.id)
    const section = learningAnchor(page, 'load-balancer-health', original.owner.id, original.id)
    await expect(section).toBeVisible()
    for (const probe of lb.probes ?? []) for (const health of probe.health ?? []) {
      const workload = before.inventory!.workloads.find((item) => item.id === health.target!.workloadId)!
      await section.locator('label').filter({ hasText: `${workload.name} /` }).getByRole('combobox').selectOption(health.status!)
    }
    await page.getByTestId('network-configuration-dialog').getByRole('button', { name: translate(language, 'Close configuration'), exact: true }).click()
    await page.getByTestId('network-detail-dialog').getByRole('button', { name: translate(language, 'Close VNet detail'), exact: true }).click()
  }
  await expect.poll(async () => matchesConfiguration(await topology(page), check.params.expected), { message: task.id }).toBe(true)
}

async function configureHybridCapstone(page: Page, task: CourseTask, language: Language) {
  if (task.id.endsWith('.exchange')) {
    await show(page, task, language, cue => cue.action === 'network.configure')
    await page.getByRole('checkbox', { name: 'ARS Branch-to-Branch (ER ↔ VPN ↔ NVA)', exact: true }).check()
    await page.keyboard.press('Escape')
  } else if (task.id.endsWith('.repair-forward')) {
    const cue = await show(page, task, language, cue => cue.action === 'route-table.configure')
    if (cue.action !== 'route-table.configure') throw new Error('Expected native route table')
    await learningAnchor(page, 'udr-route', cue.params.vnetId, cue.params.subnetId, cue.params.routeTableId, cue.params.routeId!)
      .getByRole('checkbox').check()
    await page.keyboard.press('Escape')
  } else if (task.id.endsWith('.repair-reply')) {
    await page.getByTestId('aznet-subnet-gateway').focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Configure Subnet/ }).click()
    const routeTables = page.locator('details.presentation-inspector-section').filter({ has: page.getByTestId('aznet-udr-editor') })
    if (await routeTables.getAttribute('open') === null) await routeTables.locator(':scope > summary').click()
    await learningAnchor(page, 'udr-route', 'transit', 'gateway', 'gateway-inspection', 'branch-inspection')
      .getByRole('checkbox').check()
    await page.keyboard.press('Escape')
  }
}

async function configureArsHa(page: Page, task: CourseTask, language: Language) {
  const suffix = task.id.replace('v2-ars-nva-ha.', '')
  if (suffix === 'prefer-primary') {
    await show(page, task, language, cue => cue.action === 'network.configure')
    await page.getByTestId('aznet-chip-standby').click()
    const editor = page.getByTestId('aznet-hybrid-nva-editor')
    const attributes = editor.locator('details').filter({ has: page.getByText(translate(language, 'Advertised route attributes · {0}', 'NVA 2'), { exact: true }) })
    await attributes.locator(':scope > summary').click()
    for (const prefix of ['10.81.0.0/16', '10.82.0.0/16'])
      await attributes.getByLabel(`NVA 2 ${prefix} ${translate(language, 'AS-path suffix')}`, { exact: true }).fill('65080 65080')
    await attributes.getByRole('button', { name: translate(language, 'Save peer route attributes'), exact: true }).click()
    return
  }
  if (['pin-primary', 'repair-pin'].includes(suffix)) {
    await show(page, task, language, cue => cue.action === 'network.configure')
    await page.getByTestId('aznet-subnet-work').click()
    const association = page.getByTestId('aznet-subnet-rt-select-work')
    if (!await association.isVisible()) {
      const section = association.locator('xpath=ancestor::details[1]')
      await section.locator(':scope > summary').click()
    }
    await association.selectOption('ars-direct-pin')
    const card = page.getByTestId('aznet-rt-card-ars-direct-pin')
    if (!await card.isVisible()) {
      const section = page.locator('details.presentation-inspector-section').filter({ has: card })
      await section.locator(':scope > summary').click()
    }
    await card.locator('tbody tr').getByRole('checkbox').setChecked(suffix === 'pin-primary')
    return
  }
  await openSelectedVnetDetail(page, 'hub')
  const dialog = page.getByTestId('network-detail-dialog')
  const nva = dialog.getByRole('button', { name: 'NVA: NVA 1', exact: true })
  await nva.focus()
  await nva.press('Shift+F10')
  const restore = ['restore-primary', 'checkpoint'].includes(suffix)
  await dialog.getByRole('menuitem', {
    name: translate(language, restore ? 'Restore VM {0}' : 'Simulate VM failure of {0}', 'NVA 1'), exact: true,
  }).click()
  await dialog.getByRole('button', { name: translate(language, 'Close VNet detail'), exact: true }).click()
}

async function traceLearningPacket(page: Page, check: Extract<CourseCheck, { kind: 'packet.inspected' }>, language: Language) {
  const panel = page.getByTestId('flow-explorer').getByTestId('packet-flow-panel')
  const trafficDetails = panel.getByRole('checkbox', { name: translate(language, 'Add traffic details') })
  if (!await trafficDetails.isChecked()) await trafficDetails.check()
  for (const [endpoint, label] of [[check.params.packet.source, 'Packet source'], [check.params.packet.target, 'Packet destination']] as const) {
    if (endpoint.kind !== 'workload') throw new Error('Original workload packet required')
    await panel.getByLabel(translate(language, label), { exact: true })
      .selectOption(JSON.stringify(['workload', endpoint.workloadId, endpoint.nicId, endpoint.ipConfigurationId]))
  }
  await panel.getByLabel(translate(language, 'Protocol'), { exact: true }).selectOption(check.params.packet.protocol)
  await panel.getByLabel(translate(language, 'Source port'), { exact: true }).fill(String(check.params.packet.sourcePort))
  await panel.getByLabel(translate(language, 'Destination port'), { exact: true }).fill(String(check.params.packet.destinationPort))
  await panel.getByRole('button', { name: translate(language, 'Run'), exact: true }).click()
  await expect(panel.getByTestId('packet-flow-result')).toBeVisible()
}

async function inspectPacket(page: Page, task: CourseTask, check: Extract<CourseCheck, { kind: 'packet.inspected' }>, language: Language) {
  await show(page, task, language, (cue) => cue.action === 'packet-probe.open')
  await traceLearningPacket(page, check, language)
  await expect(learningSidebar(page).getByTestId('learning-debrief')).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('flow-explorer').getByRole('button', { name: translate(language, 'Back to topology'), exact: true }).click()
}

async function resumeC04(page: Page, saved = curriculumV2Bundle.scenarios.find((scenario) => scenario.id === 'v2-wan')!) {
  await page.setViewportSize({ width: 1836, height: 913 })
  const tasks = orderedTasks(curriculumV2Bundle)
  const index = tasks.findIndex(({ task }) => task.id === 'v2-secured-wan.inspect-unsecured')
  const completions = tasks.slice(0, index).map(({ task, lesson }) => ({
    courseId: curriculumV2Bundle.course.id, contentVersion: curriculumV2Bundle.course.contentVersion,
    lessonId: lesson.id, taskId: task.id, assessmentVersion: task.assessmentVersion, checkId: task.checkId,
    awardId: task.awardId, points: task.points, title: task.title, sessionId: 'earlier',
    revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-12-01T12:00:00Z',
  }))
  expect(completions).toHaveLength(21)
  expect(completions.reduce((sum, entry) => sum + entry.points, 0)).toBe(380)
  await page.addInitScript(({ key, courseId, completions, practiceKey, saved }) => {
    localStorage.setItem('aznet-ui-preview:v1', 'true')
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, policyVersion: 1, enrollment: courseId, completions,
    }))
    if (!localStorage.getItem(practiceKey)) localStorage.setItem(practiceKey, JSON.stringify({
      version: 1, active: true, returnProvider: 'azure-net', courseId, scenarioId: saved.id, document: saved.document,
    }))
  }, { key: guidedProgressKey, courseId: curriculumV2Bundle.course.id, completions,
    practiceKey: practiceWorkspaceKey, saved })
  await page.goto('/')
  await openLearning(page)
}

test('C04 explains an unmet restored configuration even when the exact Partner route is visible', async ({ page }) => {
  const saved = structuredClone(curriculumV2Bundle.scenarios.find((scenario) => scenario.id === 'v2-secured-wan')!)
  if (saved.document.mode === 'vwan') throw new Error('Mixed topology required')
  saved.document.topology.udrTables.push({ id: 'unused-table', name: 'Unused saved table', disableBgpRoutePropagation: false, routes: [] })
  await resumeC04(page, saved)
  const sidebar = learningSidebar(page)
  await sidebar.getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  await expect(learningAnchor(page, 'effective-prefix', 'app', 'app-work', '10.22.0.0/16')).toContainText('Managed regional virtual hub')
  await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.configuration.en)
  await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.inspectionBlocked.en)
  await expect(sidebar.getByTestId('learning-feedback')).toContainText('This scenario requires no custom UDR tables.')
  await expect(sidebar.getByTestId('learning-feedback')).toContainText('Unused saved table (unused-table)')
  await expect(sidebar.getByTestId('learning-feedback')).toContainText('Open the route-table library to remove them')
  await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
  await expect(sidebar.getByTestId('learning-completion-count')).toHaveText(`21 / ${orderedTasks(curriculumV2Bundle).length} Completed`)
})

test('C04 recognizes the visible Partner route after resuming at 21 completed tasks', async ({ page }) => {
  await resumeC04(page)
  const sidebar = learningSidebar(page)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).scenarioId, practiceWorkspaceKey))
    .toBe('v2-secured-wan')
  await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-secured-wan.inspect-unsecured')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await sidebar.getByRole('button', { name: sidebarLabels.show.en, exact: true }).click()
  const route = learningAnchor(page, 'effective-prefix', 'app', 'app-work', '10.22.0.0/16')
  await expect(route).toContainText('VirtualNetworkGateway')
  await expect(route).toContainText('Managed regional virtual hub')
  await expect(route.locator('details')).toHaveCount(0)
  await expect(route.locator('.as-path')).toHaveCount(0)
  await page.waitForTimeout(1800)
  await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
  await page.getByTestId('aznet-subnet-selector').selectOption('app-ops')
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(learningAnchor(page, 'effective-prefix', 'app', 'app-ops', '10.22.0.0/16')).toBeVisible()
  await page.waitForTimeout(1800)
  await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
  await page.getByTestId('aznet-subnet-selector').selectOption('app-work')
  await route.evaluate((element) => {
    const bounds = element.getBoundingClientRect(), cover = document.createElement('div')
    cover.id = 'c04-evidence-cover'
    Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '999999', background: '#fff' })
    document.body.append(cover)
  })
  await page.waitForTimeout(1800)
  await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
  await page.evaluate(() => document.getElementById('c04-evidence-cover')!.remove())
  await expect(sidebar.getByTestId('learning-debrief')).toBeVisible({ timeout: 15_000 })
  await expect(sidebar.getByTestId('learning-completion-count')).toHaveText(`22 / ${orderedTasks(curriculumV2Bundle).length} Completed`)
  await expect(page.getByTestId('learning-status')).toHaveAccessibleName(/390 points/)
  await page.reload()
  await openLearning(page)
  await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-secured-wan.private-intent')
  await expect(page.getByTestId('learning-status')).toHaveAccessibleName(/390 points/)
})

for (const language of ['en', 'ja'] as const) {
  test(`${language}: C10b ARS NVA HA qualifies original VM failure, standby and direct-pin repair through native controls`, async ({ page }) => {
    test.setTimeout(240_000)
    await loadLanguage(language)
    await page.setViewportSize({ width: 1836, height: 1000 })
    const { lesson } = await seedCurrentTask(page, 'v2-ars-nva-ha.boundary', language)
    await page.goto('/')
    await openLearning(page)
    const sidebar = learningSidebar(page), initial = await topology(page)
    expect(initial.vnets[0].appliances.map(nva => [nva.id, nva.privateIp])).toEqual([
      ['primary', '10.80.1.4'], ['standby', '10.80.2.4'],
    ])
    expect(initial.inventory!.loadBalancers).toEqual([])
    for (const task of lesson.tasks) {
      console.info(`Native ARS ${language}: ${task.id}`)
      await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
      const check = curriculumV2Bundle.checks.find(check => check.id === task.checkId)!
      if (check.kind === 'quiz.answered') {
        const choice = check.params.choices.find(choice => choice.id === check.params.correctChoiceId)!
        await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
        await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
      } else if (check.kind === 'topology.configured') await configureArsHa(page, task, language)
      else if (check.kind === 'packet.inspected') await inspectPacket(page, task, check, language)
      else if (check.kind === 'routes.inspected') await show(page, task, language, cue => cue.action === 'routes.open')
      else throw new Error(`Unexpected ARS check ${check.kind}`)
      await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
      if (task.id === 'v2-ars-nva-ha.fail-primary') {
        const failed = await topology(page)
        expect(failed.vnets[0].appliances[0].simulatedVmFailure).toBe(true)
        expect(failed.inventory).toEqual(initial.inventory)
        await advanceLearningTask(page, language)
        await page.reload()
        await openLearning(page)
        expect((await topology(page)).vnets[0].appliances[0].simulatedVmFailure).toBe(true)
        continue
      }
      await advanceLearningTask(page, language)
    }
    const final = await topology(page)
    expect(final.vnets[0].appliances[0].simulatedVmFailure).toBeUndefined()
    expect(final.udrTables[0].routes[0].enabled).toBe(false)
    expect(final.inventory).toEqual(initial.inventory)
    const record = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)
    expect(record.completions.filter((entry: { lessonId: string }) => entry.lessonId === lesson.id)
      .map((entry: { taskId: string }) => entry.taskId)).toEqual(lesson.taskOrder)
  })

  test(`${language}: C12 diagnoses and repairs original SD-WAN ER Firewall transit through native controls`, async ({ page }) => {
    test.setTimeout(180_000)
    await loadLanguage(language)
    await page.setViewportSize({ width: 1844, height: 904 })
    if (language === 'ja') await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => localStorage.setItem('aznet-ui-preview:v1', 'true'))
    const { lesson } = await seedCurrentTask(page, 'v2-handover.inspect-source', language)
    await page.goto('/')
    await openLearning(page)
    const sidebar = learningSidebar(page), initial = await topology(page)
    for (const task of lesson.tasks) {
      await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
      const check = curriculumV2Bundle.checks.find(check => check.id === task.checkId)!
      if (check.kind === 'quiz.answered') {
        await sidebar.getByRole('radio', { name: check.params.choices.find(choice => choice.id === check.params.correctChoiceId)!.text[language], exact: true }).check()
        await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
      } else {
        await configureHybridCapstone(page, task, language)
        await nativeEvidence(page, task, check, language)
        if (check.kind === 'control-routes.inspected') await show(page, task, language, cue => cue.action === 'er-routes.open')
        if (check.kind === 'routes.inspected') await show(page, task, language, cue => cue.action === 'routes.open')
      }
      await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
      if (task.id.endsWith('.inspect-source')) {
        expect(await topology(page)).toEqual(initial)
        await expect(page.getByTestId('aznet-control-rib-card').locator('[data-prefix="172.22.1.0/24"]')).toHaveCount(0)
      }
      await advanceLearningTask(page, language)
      if (task.id.endsWith('.repair-forward')) {
        await page.reload()
        await openLearning(page)
        expect((await topology(page)).udrTables[0].routes[0].enabled).toBe(true)
        expect((await topology(page)).udrTables[1].routes[0].enabled).toBe(false)
      }
    }
    const final = await topology(page)
    expect(final.sites).toEqual(initial.sites)
    expect(final.vpnConnections).toEqual(initial.vpnConnections)
    expect(final.erLinks).toEqual(initial.erLinks)
    expect(final.udrTables.map(table => table.routes[0].enabled)).toEqual([true, true])
    const records = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).completions, guidedProgressKey)
    expect(records.filter((entry: { lessonId: string }) => entry.lessonId === lesson.id)
      .map((entry: { taskId: string }) => entry.taskId)).toEqual(lesson.taskOrder)
  })

  test(`${language}: C12 preserves historical practice until replacement is explicitly confirmed`, async ({ page }) => {
    const lesson = curriculumV2Bundle.lessons.find(lesson => lesson.id === 'v2-handover')!
    const index = orderedTasks(curriculumV2Bundle).findIndex(({ task }) => task.id === lesson.taskOrder[0])
    const document = structuredClone(curriculumV2Bundle.scenarios.find(scenario => scenario.id === 'v2-segmentation')!.document)
    document.topology.name = 'Saved historical C12 edits'
    const historical = JSON.stringify({ version: 1, active: true, returnProvider: 'azure-net',
      courseId: curriculumV2Bundle.course.id, scenarioId: 'v2-handover', document })
    await page.addInitScript(({ key, historical, language, completions, progressKey }) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
      if (!sessionStorage.getItem('historical-c12-fixture')) {
        localStorage.setItem(progressKey, JSON.stringify({ version: 1, policyVersion: 1, completions }))
        localStorage.setItem(key, historical)
        sessionStorage.setItem('historical-c12-fixture', 'true')
      }
    }, { key: practiceWorkspaceKey, historical, language, completions: completionFixture(curriculumV2Bundle, index), progressKey: guidedProgressKey })
    await page.goto('/')
    await openLearning(page)
    const sidebar = learningSidebar(page)
    const savedPractice = () => page.evaluate(key => localStorage.getItem(key), practiceWorkspaceKey)
    const normal = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', lesson.taskOrder[0])
    await expect(sidebar.getByTestId('learning-historical-recovery')).toContainText(language === 'ja' ? 'エクスポート' : 'Export edits')
    expect(await savedPractice()).toBe(historical)
    await sidebar.getByRole('button', { name: sidebarLabels.load[language], exact: true }).click()
    await expect(sidebar.locator('[data-learning-confirm]')).toBeVisible()
    expect(await savedPractice()).toBe(historical)
    await sidebar.getByRole('button', { name: sidebarLabels.cancel[language], exact: true }).click()
    expect(await savedPractice()).toBe(historical)
    await page.reload()
    await openLearning(page)
    expect(await savedPractice()).toBe(historical)
    await loadLearningNetwork(page, language)
    const replacement = JSON.parse((await savedPractice())!)
    await expect(sidebar.getByTestId('learning-historical-recovery')).toHaveCount(0)
    expect(replacement.scenarioId).toBe(lesson.scenarioId)
    expect(replacement.document.topology).toEqual(curriculumV2Bundle.scenarios.find(scenario => scenario.id === lesson.scenarioId)!.document.topology)
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(normal)
  })

  test(`${language}: C11 establishes two-hub color isolation before shared access and independent replies`, async ({ page }) => {
    test.setTimeout(180_000)
    await loadLanguage(language)
    if (language === 'ja') {
      await page.setViewportSize({ width: 1100, height: 850 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.addInitScript(() => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('aznet-theme', 'dark')
      })
    }
    const { lesson } = await seedCurrentTask(page, 'v2-segmentation.inspect-source', language)
    await page.goto('/')
    await openLearning(page)
    const sidebar = learningSidebar(page), initial = await topology(page)
    let completedTopology = initial
    const normal = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    const earlier = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).completions, guidedProgressKey)
    expect(initial.vwanHubs).toHaveLength(2)
    expect(initial.vnets.find((vnet) => vnet.id === 'shared-service')!.vwanHubAttachment).toBeUndefined()
    for (const task of lesson.tasks) {
      await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
      const check = curriculumV2Bundle.checks.find((entry) => entry.id === task.checkId)!
      if (task.id === 'v2-segmentation.regional-label') {
        const routes = simulateAzNet(await topology(page)).vwanHubTables
        expect(routes['east-hub'].blue.map((route) => route.prefix)).toContain('10.107.0.0/16')
        expect(routes['west-hub']['shared-services'].map((route) => route.prefix)).not.toContain('10.103.0.0/16')
        await show(page, task, language, (cue) => cue.action === 'hub.configure' && 'hubId' in cue.params && cue.params.hubId === 'west-hub')
        const labels = page.getByLabel(`${translate(language, 'Table labels')} blue`, { exact: true })
        await labels.fill('blue, shared')
        await labels.press('Tab')
      }
      if (check.kind === 'quiz.answered') {
        const choice = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
        await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
        await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
      } else if (check.kind === 'topology.configured') {
        await configure(page, task, check, language)
        if (task.id === 'v2-segmentation.regional-label') {
          await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.requirements[language])
          await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
          await show(page, task, language, (cue) => cue.action === 'hub.configure' && 'hubId' in cue.params && cue.params.hubId === 'west-hub')
          const labels = page.getByLabel(`${translate(language, 'Table labels')} blue`, { exact: true })
          await labels.fill('blue')
          await labels.press('Tab')
        }
      } else if (check.kind === 'control-routes.inspected') {
        await show(page, task, language, (cue) => cue.action === 'hub-routes.open')
        const reference = page.getByTestId('hub-routing-reference')
        if (!await reference.evaluate((element) => (element as HTMLDetailsElement).open)) await reference.locator('summary').click()
        await expect(reference.getByRole('table')).toBeVisible()
        expect((await new AxeBuilder({ page }).include('[data-testid="aznet-control-rib-card"]').analyze()).violations).toEqual([])
        await reference.locator('summary').click()
        if (!('hubId' in check.params)) throw new Error('Hub table required')
        const row = learningAnchor(page, 'hub-effective-prefix', check.params.hubId, check.params.tableId, check.params.prefix)
        const target = await row.count() ? row.first() : learningAnchor(page, 'hub-effective-table', check.params.hubId, check.params.tableId)
        await target.scrollIntoViewIfNeeded()
      } else throw new Error(`Unexpected C11 check ${check.kind}`)
      await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
      if (task.id === 'v2-segmentation.inspect-local') {
        expect((await topology(page)).vnets.find((vnet) => vnet.id === 'shared-service')!.vwanHubAttachment).toBeUndefined()
      }
      if (task.id === 'v2-segmentation.checkpoint') completedTopology = await topology(page)
      await advanceLearningTask(page, language)
    }
    const final = completedTopology
    expect(final.vwanHubs).toEqual(initial.vwanHubs)
    for (const segment of curriculumV2Segments) {
      expect(final.vnets.find((vnet) => vnet.id === segment.id)!.vwanHubAttachment!.hubRouting)
        .toMatchObject({ associatedTableId: segment.color, labels: [segment.color, 'shared'] })
    }
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)
    expect(record.completions.slice(0, earlier.length)).toEqual(earlier)
    expect(record.completions.filter((entry: { lessonId: string }) => entry.lessonId === lesson.id)).toHaveLength(9)
    expect(record.completions.at(-1)).toMatchObject({ lessonVersion: lesson.contentVersion, lessonCompleted: true })
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(normal)
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-handover.inspect-source')
    await page.reload()
    await openLearning(page)
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-handover.inspect-source')
    await learningOptions(page, language)
    const history = page.getByTestId(`learning-challenge-history-${lesson.id}`)
    await expect(history).toContainText(language === 'ja' ? '第 2 版を完了' : 'Edition 2 completed')
    await expect(history.locator('time')).toHaveAttribute('dateTime', record.completions.at(-1).completedAt)
  })

  test(`${language}: C10 combined HA starter qualifies both snapshots through native controls`, async ({ page }) => {
    test.setTimeout(180_000)
    await loadLanguage(language)
    const { lesson } = await seedCurrentTask(page, 'v2-nva-ha.responsibilities', language)
    await page.goto('/')
    await openLearning(page)
    const initial = await topology(page), hub = initial.vnets.find((vnet) => vnet.id === 'hub')!
    expect(hub.subnets.map((subnet) => subnet.id)).toEqual(['nva-subnet', 'gateway-subnet'])
    expect(hub.appliances.map((device) => [device.id, device.subnetId, device.privateIp])).toEqual([
      ['primary', 'nva-subnet', '10.80.1.4'], ['standby', 'nva-subnet', '10.80.1.5'],
    ])
    const outbound = initial.inventory!.loadBalancers!.find((lb) => lb.id === 'nva-outbound-lb')!
    expect(initial.inventory!.loadBalancers).toHaveLength(2)
    expect(initial.inventory!.loadBalancers![0].probes[0].health!.map(state => state.status)).toEqual(['healthy', 'healthy'])
    expect(outbound).toMatchObject({ frontends: [{ kind: 'public', publicIpId: 'nva-outbound-ip' }],
      probes: [], rules: [], inboundNatRules: [], outboundRules: [{ protocol: 'any' }] })
    const sidebar = learningSidebar(page)
    for (const task of lesson.tasks) {
      await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
      const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
      if (check.kind === 'quiz.answered') {
        const choice = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
        await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
        await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
      } else if (check.kind === 'packet.inspected') await inspectPacket(page, task, check, language)
      else if (check.kind === 'topology.configured') await configure(page, task, check, language)
      else throw new Error(`Unexpected C10 check ${check.kind}`)
      await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
      await advanceLearningTask(page, language)
    }
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)
    expect(record.completions.filter((entry: { lessonId: string }) => entry.lessonId === lesson.id)
      .map((entry: { taskId: string }) => entry.taskId)).toEqual(lesson.taskOrder)
  })

  test(`${language}: original packet inspection counts from another VNet detail without accepting a changed or unsubmitted tuple`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    const { task } = await seedCurrentTask(page, 'v2-nva-ha.inspect-packet', language)
    const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
    if (check.kind !== 'packet.inspected') throw new Error('Native packet inspection required')
    await page.goto('/')
    await openLearning(page)
    await page.getByTestId('aznet-vnet-remote').click()
    await openSelectedVnetDetail(page)
    await page.getByTestId('network-detail-dialog').getByRole('button', { name: translate(language, 'Packet tracing'), exact: true }).click()
    const panel = page.getByTestId('flow-explorer').getByTestId('packet-flow-panel')
    const debrief = learningSidebar(page).getByTestId('learning-debrief')
    await traceLearningPacket(page, { ...check, params: { ...check.params,
      packet: { ...check.params.packet, destinationPort: 444 } } }, language)
    await page.waitForTimeout(1200)
    await expect(debrief).toHaveCount(0)
    await panel.getByLabel(translate(language, 'Destination port'), { exact: true }).fill('443')
    await expect(panel.getByTestId('packet-flow-result')).toHaveCount(0)
    await page.waitForTimeout(1200)
    await expect(debrief).toHaveCount(0)
    await traceLearningPacket(page, check, language)
    await expect(debrief).toBeVisible({ timeout: 15_000 })
  })

  test(`${language}: static VPN task explains saving and checks only saved static prefixes`, async ({ page }) => {
    await loadLanguage(language)
    await seedCurrentTask(page, 'v2-static-vpn.prefix', language)
    await page.goto('/')
    await openLearning(page)
    const sidebar = learningSidebar(page)
    const saveName = translate(language, 'Save connection routing')
    await expect(sidebar.getByTestId('learning-task-instruction')).toContainText(saveName)
    await expect(sidebar.getByTestId('learning-task-instruction'))
      .toContainText(translate(language, 'Remote static VPN prefixes (BGP disabled)'))
    await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
    const editor = page.getByTestId('aznet-hybrid-connection-editor')
    const save = editor.getByRole('button', { name: saveName, exact: true })
    const restrict = editor.getByRole('checkbox', {
      name: translate(language, 'Select on-premises prefixes advertised to Azure on this transport'), exact: true,
    })
    await expect(restrict).toHaveCount(0)
    const bgp = editor.locator('input[name="bgp"]')
    await bgp.check()
    await restrict.check()
    await editor.locator('textarea[name="advertised"]').fill('172.22.0.0/24')
    await save.click()
    await expect.poll(async () => (await topology(page)).vpnConnections.find((vpn) => vpn.id === 'warehouse-vpn')!.advertisedPrefixes)
      .toEqual(['172.22.0.0/24'])
    await bgp.uncheck()
    await save.click()
    await expect.poll(async () => (await topology(page)).vpnConnections.find((vpn) => vpn.id === 'warehouse-vpn'))
      .toMatchObject({ advertisedPrefixes: ['172.22.0.0/24'], staticPrefixes: ['172.22.99.0/24'], enabled: false, bgpEnabled: false })
    await expect(restrict).toHaveCount(0)
    await page.waitForTimeout(1200)
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await editor.locator('textarea[name="prefixes"]').fill('172.22.0.0/24')
    await page.waitForTimeout(1200)
    expect((await topology(page)).vpnConnections.find((vpn) => vpn.id === 'warehouse-vpn')!.staticPrefixes).toEqual(['172.22.99.0/24'])
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await save.click()
    await expect(sidebar.getByTestId('learning-debrief')).toBeVisible()
    expect((await topology(page)).vpnConnections.find((vpn) => vpn.id === 'warehouse-vpn'))
      .toMatchObject({ staticPrefixes: ['172.22.0.0/24'], enabled: false, bgpEnabled: false })
  })

  test(`${language}: C04 recognizes connection-inspector evidence opened directly from the canvas`, async ({ page }) => {
    test.setTimeout(90_000)
    await loadLanguage(language)
    await page.addInitScript(language => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, language)
    await resumeC04(page)
    const sidebar = learningSidebar(page)
    const lesson = curriculumV2Bundle.lessons.find((lesson) => lesson.id === 'v2-secured-wan')!
    for (const task of lesson.tasks.slice(0, 3)) {
      const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
      if (check.kind === 'topology.configured') await configure(page, task, check, language)
      else await show(page, task, language, cue => cue.action === 'routes.open')
      await advanceLearningTask(page, language)
    }
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-secured-wan.inspect-publication')
    await page.locator('.canvas-overlay').last().press('Escape')
    await page.getByTestId('aznet-vnet-connection-partner').locator('text').click()
    const inspector = page.getByTestId('vwan-vnet-connection-panel')
    await inspector.locator('[data-learning-evidence]').first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(1500)
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await page.locator('.canvas-overlay').last().press('Escape')
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.getByTestId('aznet-vnet-connection-app').locator('text').click()
    await inspector.locator('[data-learning-evidence]').first().scrollIntoViewIfNeeded()
    await expect(inspector.getByRole('combobox', { name: translate(language, 'Associated table'), exact: true }))
      .toHaveValue('defaultRouteTable')
    await expect(inspector.locator('input[type="checkbox"][aria-description="noneRouteTable"]')).toBeChecked()
    await inspector.locator('[data-learning-evidence]').first().evaluate(element => {
      const bounds = element.getBoundingClientRect(), cover = document.createElement('div')
      cover.id = 'connection-evidence-cover'
      Object.assign(cover.style, { position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
        width: `${bounds.width}px`, height: `${bounds.height}px`, zIndex: '999999', background: '#fff' })
      document.body.append(cover)
    })
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'visibilityState')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForTimeout(1500)
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await page.evaluate(() => document.getElementById('connection-evidence-cover')!.remove())
    await expect(sidebar.getByTestId('learning-debrief')).toBeVisible({ timeout: 15_000 })
    await expect(sidebar.getByTestId('learning-completion-count')).toHaveText(`25 / ${orderedTasks(curriculumV2Bundle).length} ${language === 'en' ? 'Completed' : '完了'}`)
  })

  test(`${language}: early native paired paths require exact endpoints and related route evidence`, async ({ page }) => {
    test.setTimeout(60_000)
    await loadLanguage(language)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.addInitScript((language) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, language)
    await page.goto('/?mode=full')
    await openLearning(page)
    await loadLearningNetwork(page, language)
    const sidebar = learningSidebar(page)
    const orientation = sidebar.getByTestId('learning-orientation')
    const primaryGuideId = () => sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).getAttribute('data-testid')
    const initialTask = curriculumV2Bundle.lessons[0].tasks[0]
    expect(await primaryGuideId()).toBe(`learning-guide-${initialTask.guidanceIds[0]}`)
    await expect(orientation).toHaveCount(0)
    await expect(sidebar.getByTestId('learning-task-instruction')).toContainText('10.21.2.10')
    const progress = () => page.evaluate((key) => localStorage.getItem(key), guidedProgressKey)
    const before = await progress()
    const explore = async (subnetId: string, address: RegExp) => {
      await page.getByTestId('aznet-subnet-app-work').focus()
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Open path explorer', exact: true }).click()
      await page.getByTestId('aznet-trace-dest-select').selectOption(subnetId)
      await expect(page.getByTestId('flow-explorer').getByLabel(translate(language, 'Assumed destination IPv4 address'), { exact: true }))
        .toHaveValue(address)
      await page.getByTestId('aznet-run-trace-btn').click()
      await expect(page.getByTestId('flow-routing-result')).toContainText(translate(language, 'Inspection symmetry'))
    }
    await explore('subnet:app:app-ops', /^10\.21\.2\.\d+$/)
    await expect(page.getByTestId('flow-routing-result')).toContainText('10.21.2.')
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    expect(await progress()).toBe(before)
    const check = curriculumV2Bundle.checks.find((check) => check.id === 'v2-peering.inspect-local.check')!
    if (check.kind !== 'routes.inspected' || !check.params.path) throw new Error('Native paired path required')
    await traceNativeLearningPath(page, check.params.path, language)
    expect(await primaryGuideId()).toBe(`learning-guide-${initialTask.guidanceIds[1]}`)
    await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
    await advanceLearningTask(page, language)
    await completeLearningTasks(page, 2, language)
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', 'v2-peering.connect')
    await expect(orientation).toContainText(curriculumV2Bundle.lessons[0].tasks[3].orientation![language])
    await expect(orientation).not.toHaveAttribute('open', '')
    expect(await orientation.evaluate(element => element.compareDocumentPosition(document.querySelector('[data-testid="learning-task-instruction"]')!) & Node.DOCUMENT_POSITION_PRECEDING)).toBeTruthy()
    await orientation.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(orientation.locator('p')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(orientation.locator('p')).toBeHidden()
    await createLessonPeering(page, language, 'app', 'partner')
    const peering = (await topology(page)).vnetPeerings.find((item) =>
      [item.vnetAId, item.vnetBId].includes('app') && [item.vnetAId, item.vnetBId].includes('partner'))!
    const peeredProgress = await progress()
    await explore('subnet:partner:partner-work', /^10\.22\.1\.\d+$/)
    await page.getByTestId('flow-explorer').press('Escape')
    const path = page.getByTestId(`aznet-peering-${peering.id}`).locator('.aznet-edge-path')
    await expect(path).toBeVisible()
    await expect(path).toHaveAttribute('stroke', 'var(--forward)')
    await expect(path).toHaveAttribute('stroke-width', '4')
    expect(await path.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      const foreground = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      return foreground?.closest('.aznet-edge-group') === element.closest('.aznet-edge-group')
    })).toBe(true)
    await expect(page.locator('.path-flow-circle')).toHaveCount(0)
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    expect(await progress()).toBe(peeredProgress)
    const screenshot = test.info().outputPath(`early-native-path-${language}.png`)
    await page.screenshot({ path: screenshot })
    await test.info().attach(`early-native-path-${language}`, { path: screenshot, contentType: 'image/png' })
    await createLessonPeering(page, language, 'partner', 'tenant')
    await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
    await expect(sidebar.getByTestId('learning-debrief')).toBeVisible()
    await expect(orientation).toHaveCount(0)
  })

  test(`${language}: C02 distinguishes a prepared disabled UDR from an enabled route`, async ({ page }) => {
    test.setTimeout(180_000)
    await loadLanguage(language)
    await page.addInitScript((language) => {
      localStorage.setItem('vwan-visual-topology:language:v1', language)
    }, language)
    await page.goto('/?mode=full')
    await openLearning(page)
    await loadLearningNetwork(page, language)
    await completeLearningTasks(page, 5, language)
    await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).scenarioId, practiceWorkspaceKey))
      .toBe('v2-firewall')
    await completeLearningTasks(page, 2, language)
    const sidebar = learningSidebar(page)
    const task = curriculumV2Bundle.lessons.find((lesson) => lesson.id === 'v2-firewall')!
      .tasks.find((task) => task.id === 'v2-firewall.summary')!
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
    await expect(sidebar.getByTestId('learning-task-instruction')).toHaveText(task.instruction[language])
    const appHub = (await topology(page)).vnetPeerings.find((peering) =>
      [peering.vnetAId, peering.vnetBId].includes('app') && [peering.vnetAId, peering.vnetBId].includes('hub'))!
    await page.getByTestId(`aznet-peering-pill-${appHub.id}`).hover({ force: true })
    await page.getByTestId('aznet-peering-hover-card').getByRole('checkbox').first().uncheck()
    await page.mouse.move(0, 0)
    await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.peering[language])
    await sidebar.getByRole('button', { name: sidebarLabels.show[language], exact: true }).click()
    const peeringCard = page.getByTestId(`aznet-peering-card-${appHub.id}`)
    await expect(peeringCard).toBeVisible()
    await peeringCard.getByRole('checkbox').first().check()
    await page.getByTestId(`aznet-delete-peering-${appHub.id}`).click()
    await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.peering[language])
    await createLessonPeering(page, language, 'app', 'hub')
    await expect.poll(async () => (await topology(page)).vnetPeerings.some((peering) =>
      peering.enabled && [peering.vnetAId, peering.vnetBId].includes('app') && [peering.vnetAId, peering.vnetBId].includes('hub'))).toBe(true)
    await page.reload()
    await openLearning(page)
    await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
    const badge = page.getByTestId('aznet-subnet-rt-badge-app-work')
    await badge.hover({ force: true })
    const hover = page.getByTestId('aznet-rt-hover-card')
    await expect(hover.getByTestId('aznet-hover-route-private-summary')).toContainText(translate(language, 'Disabled'))
    await expect(hover.getByTestId('aznet-hover-route-private-summary').locator('code')).toHaveCSS('text-decoration-line', 'line-through')
    await expect(hover.getByTestId('aznet-hover-route-partner-inspection')).toContainText(translate(language, 'Disabled'))
    await page.mouse.move(0, 0)
    await show(page, task, language, (cue) => cue.action === 'route-table.configure')
    const row = learningAnchor(page, 'udr-route', 'app', 'app-work', 'app-policy', 'private-summary')
    await expect(row.getByRole('checkbox')).not.toBeChecked()
    await expect(row.getByRole('textbox').first()).toHaveCSS('text-decoration-line', 'line-through')
    const toggleHelp = translate(language, 'Simulator-only: include or exclude this route when testing. Azure UDRs have no enabled/disabled setting. New routes are enabled by default.')
    await expect(row.getByRole('checkbox')).toHaveAttribute('title', toggleHelp)
    const ip = row.getByRole('textbox', { name: translate(language, 'Route next-hop IP {0}', 'private-summary'), exact: true })
    await ip.fill('10.20.1.5')
    await ip.press('Tab')
    await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.configuration[language])
    await expect(sidebar.getByTestId('learning-feedback')).not.toContainText(runnerLabels.requirements[language])
    await row.getByRole('checkbox').check()
    await expect(row.getByRole('textbox').first()).toHaveCSS('text-decoration-line', 'none')
    await expect(sidebar.getByTestId('learning-feedback')).toContainText(runnerLabels.configuration[language])
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await ip.fill('10.20.1.4')
    await ip.press('Tab')
    await expect(sidebar.getByTestId('learning-debrief')).toBeVisible()
    const table = page.getByTestId('aznet-rt-card-app-policy')
    await table.getByRole('button', { name: '+ Add UDR Row', exact: true }).click()
    await expect(table.locator('tbody tr').last().getByRole('checkbox')).toBeChecked()
    await page.reload()
    await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
    await badge.hover({ force: true })
    await expect(hover.getByTestId('aznet-hover-route-private-summary')).toContainText(translate(language, 'Enabled'))
    await expect(hover.getByTestId('aznet-hover-route-private-summary').locator('code')).toHaveCSS('text-decoration-line', 'none')
    await expect(hover.getByTestId('aznet-hover-route-partner-inspection')).toContainText(translate(language, 'Disabled'))
  })
}

for (const language of ['en', 'ja'] as const) for (const firstChapterOnly of [true, false]) {
  test(`${language}: ${firstChapterOnly ? 'peering chain demonstrates non-transitivity' : 'all revised chapters qualify'} through native actions and fresh evidence`, async ({ page }) => {
    test.setTimeout(900_000)
    await loadLanguage(language)
    if (language === 'ja') {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.addInitScript(() => {
        localStorage.setItem('aznet-ui-preview:v1', 'true')
        localStorage.setItem('aznet-theme', 'dark')
        localStorage.setItem('vwan-visual-topology:language:v1', 'ja')
      })
    }

    await page.goto('/?mode=full')
    await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
    await openWorkspaceMenu(page, 'View')
    if (language === 'en') await page.locator('header [data-language-selector]').selectOption(language)
    await page.keyboard.press('Escape')
    const normal = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await openLearning(page)
    const sidebar = learningSidebar(page)
    await loadLearningNetwork(page, language)
    await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(language === 'en' ? '0 points' : '0 ポイント'))
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    const hint = sidebar.getByTestId('learning-hint-1')
    await hint.locator('summary').click()
    await expect(hint.locator('p')).toHaveText(curriculumV2Bundle.lessons[0].tasks[0].hints[0][language])
    await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(language === 'en' ? '0 points' : '0 ポイント'))
    await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
    await hint.locator('summary').click()
    let points = 0
    if (firstChapterOnly) {
      await completeLearningTasks(page, curriculumV2Bundle.lessons[0].tasks.length, language)
      points = 80
    }
    const lessons = firstChapterOnly ? [] : curriculumV2Bundle.lessons
    for (const lesson of lessons) {
      for (const task of lesson.tasks) {
        console.info(`Native ${language}: ${task.id}`)
        await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
        await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).scenarioId, practiceWorkspaceKey)).toBe(lesson.scenarioId)
        const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
        if (check.kind === 'quiz.answered') {
          if (task.guidanceIds.some((id) => curriculumV2Bundle.guidance.find((cue) => cue.id === id)?.action === 'routes.open')) {
            const cue = await show(page, task, language, (cue) => cue.action === 'routes.open')
            if (cue.action !== 'routes.open') throw new Error('Subnet route guidance required')
            await expect(learningAnchor(page, 'effective-table', cue.params.vnetId, cue.params.subnetId)).toBeVisible()
            await expect(sidebar.getByTestId('learning-debrief')).toHaveCount(0)
            await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(language === 'en' ? `${points} points` : `${points} ポイント`))
          }
          const choice = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
          await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
          await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
        } else if (task.id.startsWith('v2-handover.')) {
          await configureHybridCapstone(page, task, language)
        } else if (check.kind === 'vnet.peered') {
          await createLessonPeering(page, language, check.params.vnetAId, check.params.vnetBId)
        } else if (check.kind === 'topology.configured') {
          await configure(page, task, check, language)
        } else if (check.kind === 'packet.inspected') {
          await inspectPacket(page, task, check, language)
        } else if (check.kind === 'configuration.inspected') {
          await show(page, task, language, (cue) => cue.action === 'connection-routing.open')
          const connection = learningAnchor(page, 'connection-routing', check.params.hubId, check.params.vnetId)
          await connection.locator('[data-learning-evidence]').first().scrollIntoViewIfNeeded()
          await expect(connection.getByRole('combobox', { name: translate(language, 'Associated table'), exact: true }))
            .toHaveValue('defaultRouteTable')
          await expect(connection.locator('input[type="checkbox"][aria-description="noneRouteTable"]')).toBeChecked()
        } else if (check.kind === 'routes.inspected' || check.kind === 'control-routes.inspected') {
          for (const id of task.guidanceIds) {
            const cue = curriculumV2Bundle.guidance.find((cue) => cue.id === id)!
            if (cue.action === 'peering.command') await createLessonPeering(page, language, cue.params.vnetAId, cue.params.vnetBId)
          }
        } else throw new Error(`No native journey action for ${task.id}: ${check.kind}`)
        await nativeEvidence(page, task, check, language)
        if (check.kind === 'routes.inspected' || check.kind === 'control-routes.inspected')
          await show(page, task, language, (cue) => ['routes.open', 'site-routes.open', 'gateway-routes.open', 'er-routes.open', 'hub-routes.open'].includes(cue.action))
        await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
        if (check.kind === 'quiz.answered' && task.instruction[language] === check.params.question[language])
          await expect(sidebar.getByTestId('learning-completed-answer').locator('p').first()).toHaveText(check.params.question[language])
        else await expect(sidebar.getByTestId('learning-task-instruction')).toHaveText(task.instruction[language])
        if (['v2-er-locations.inspect-survivor', 'v2-vpn-backup.inspect-backup'].includes(task.id))
          await page.getByRole('button', { name: 'Restore ER location Amsterdam', exact: true }).click()
        points += task.points
        await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(language === 'en' ? `${points} points` : `${points} ポイント`))
        await expect(sidebar.locator('pre')).toHaveCount(0)
        const belt = curriculumV2Bundle.course.belts.find(belt => belt.checkpointTaskIds.at(-1) === task.id)
        if (belt && task.id === lesson.taskOrder.at(-1)) {
          await expect(sidebar.getByTestId('learning-belt-earned')).toContainText(belt.name[language])
          if (belt.secondaryColor) await expect(page.getByTestId('learning-belt-dialog')).toHaveCount(0)
          else {
            const dialog = page.getByTestId('learning-belt-dialog')
            await expect(dialog).toBeVisible()
            expect((await new AxeBuilder({ page }).include('.belt-achievement-dialog').analyze()).violations).toEqual([])
            await dialog.getByRole('button', { name: language === 'ja' ? '学習に戻る' : 'Continue learning', exact: true }).click()
          }
        }
        await advanceLearningTask(page, language)
      }
    }
    const record = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), guidedProgressKey)
    expect(record.completions).toHaveLength(firstChapterOnly ? curriculumV2Bundle.lessons[0].tasks.length : orderedTasks(curriculumV2Bundle).length)
    expect(record.completions.every((entry: { courseId: string }) => entry.courseId === curriculumV2Bundle.course.id)).toBe(true)
    expect(points).toBe((firstChapterOnly ? curriculumV2Bundle.lessons.slice(0, 1) : curriculumV2Bundle.lessons)
      .flatMap(lesson => lesson.tasks).reduce((sum, task) => sum + task.points, 0))
    await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(language === 'en' ? `${points} points` : `${points} ポイント`))
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(normal)
    await page.reload()
    await expect(page.getByTestId('learning-status')).toHaveAccessibleName(new RegExp(curriculumV2Bundle.course.belts[firstChapterOnly ? 1 : curriculumV2Bundle.course.belts.length - 1].name[language]))
    await expect(page.getByTestId('learning-belt-dialog')).toHaveCount(0)
  })
}

for (const delayed of [false, true]) {
  test(`native path helper waits for accepted evidence with delayed sampling ${delayed}`, async ({ page }) => {
    const accepted = new Set<string>()
    await page.exposeFunction('recordNativeAcceptance', (id: string) => { accepted.add(id) })
    await page.addInitScript((delayed) => {
      const reported = new Set<string>()
      new MutationObserver(() => {
        for (const element of document.querySelectorAll('[data-learning-observation="accepted"]')) {
          const id = element.getAttribute('data-testid')
          if (!id || reported.has(id)) continue
          reported.add(id)
          void (window as Window & { recordNativeAcceptance: (id: string) => Promise<void> }).recordNativeAcceptance(id)
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-learning-observation'] })
      if (!delayed) return
      const schedule = window.setInterval.bind(window)
      window.setInterval = (handler, delay, ...args) => {
        if (delay !== 150 || typeof handler !== 'function') return schedule(handler, delay, ...args)
        const started = performance.now()
        return schedule(() => {
          if (performance.now() - started >= 2000) handler(...args)
        }, delay)
      }
    }, delayed)
    const { task } = await seedCurrentTask(page, 'v2-er-locations.withdraw-warehouse-a')
    await page.goto('/?mode=full')
    await openLearning(page)
    await loadLearningNetwork(page)
    await expect(learningSidebar(page).getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
    const check = curriculumV2Bundle.checks.find((entry) => entry.id === task.checkId)!
    await nativeEvidence(page, task, check, 'en')
    await expect.poll(() => [...accepted].sort()).toEqual(['aznet-forward-hops', 'aznet-reverse-hops'])
    await expect(learningSidebar(page).getByTestId('learning-debrief')).toHaveCount(0)
    await expect(page.getByTestId('flow-explorer')).toHaveCount(0)
  })
}

for (const language of ['en', 'ja'] as const) for (const lessonId of ['v2-bgp', 'v2-er-locations', 'v2-vpn-backup']) {
  test(`${language}: native troubleshooting bundle ${lessonId} preserves baseline and exact evidence`, async ({ page }) => {
    test.setTimeout(180_000)
    await loadLanguage(language)
    await page.setViewportSize({ width: 1280, height: 720 })
    const lesson = curriculumV2Bundle.lessons.find((lesson) => lesson.id === lessonId)!
    await seedCurrentTask(page, lesson.taskOrder[0], language)
    await page.goto('/?mode=full')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).not.toBeNull()
    const normal = await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))
    await openLearning(page)
    await loadLearningNetwork(page, language)
    const sidebar = learningSidebar(page)
    for (const task of lesson.tasks) {
      await expect(sidebar.getByTestId('learning-task')).toHaveAttribute('data-task-id', task.id)
      const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
      if (check.kind === 'quiz.answered') {
        const choice = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
        await sidebar.getByRole('radio', { name: choice.text[language], exact: true }).check()
        await sidebar.getByRole('button', { name: runnerLabels.submit[language], exact: true }).click()
      } else {
        if (check.kind === 'topology.configured') await configure(page, task, check, language)
        await nativeEvidence(page, task, check, language)
        if (check.kind === 'routes.inspected' || check.kind === 'control-routes.inspected')
          await show(page, task, language, (cue) => ['routes.open', 'site-routes.open', 'gateway-routes.open', 'er-routes.open'].includes(cue.action))
      }
      await expect(sidebar.getByTestId('learning-debrief'), task.id).toBeVisible({ timeout: 15_000 })
      if (['v2-er-locations.inspect-survivor', 'v2-vpn-backup.inspect-backup'].includes(task.id)) {
        expect((await topology(page)).erLinks.every((link) => link.enabled)).toBe(true)
        await page.getByRole('button', { name: 'Restore ER location Amsterdam', exact: true }).click()
        await expect(page.getByTestId('aznet-diagram-svg')).toBeVisible()
        expect((await topology(page)).erLinks.every((link) => link.enabled)).toBe(true)
      }
      await advanceLearningTask(page, language)
    }
    expect(await page.evaluate(() => localStorage.getItem('aznet-visual-topology:v1'))).toBe(normal)
  })
}
