import { describe, expect, it } from 'vitest'
import { executePlatform } from '../platform/service'
import type { AzNetTopology, AzVnetPeering } from '../azure-net/model'
import { lookupSubnetEffectiveRoute, simulateAzNet } from '../azure-net/engine'
import { applyAzRoutingIntentEdit } from '../azure-net/routing-intent'
import { applyAzWanAction } from '../azure-net/wan-fabric'
import { curriculumV2Bundle } from './curriculum-v2'
import { curriculumV2Assessments } from './curriculum-v2-profile'
import { curriculumV2Stages } from './curriculum-v2-stages'
import { validateCourse } from './course-validation'
import { matchesConfiguration } from './configuration-check'
import { projectAzFailures, type FailureDomain } from '../failures'
import { createCourseRunner, orderedTasks, type LearningWorkspace } from './runner'
import {
  curriculumV2LessonIds, curriculumV2Topologies, curriculumV2Requirements,
  curriculumV2HaRequirements, curriculumV2Packet, curriculumV2Segments, curriculumV2IsolationRequirements, type CurriculumV2LessonId,
} from './curriculum-v2-topologies'

/** Reference recipes are test fixtures, not runtime course mutations. Native journeys must execute the corresponding controls. */
export type CurriculumV2Repair = { task: string; apply: (topology: AzNetTopology) => void; failures?: FailureDomain[] }
const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
const peer = (a: string, b: string): AzVnetPeering => ({
  id: `peer-${a}-${b}`, name: `${a} — ${b}`, vnetAId: a, vnetBId: b, enabled: true,
  scope: { type: 'whole-vnet' }, aToB: { ...flags }, bToA: { ...flags },
})
const toggleLink = (id: string, enabled: boolean, task: string): CurriculumV2Repair => ({
  task, apply: (t) => { t.erLinks.find((l) => l.id === id)!.enabled = enabled },
})
const vpnState = (state: Record<string, unknown>, task: string): CurriculumV2Repair => ({
  task, apply: (t) => { Object.assign(t.vpnConnections[0], structuredClone(state)) },
})
const policy = (table: string, route: string, task: string): CurriculumV2Repair => ({
  task, apply: (t) => { t.udrTables.find((u) => u.id === table)!.routes.find((r) => r.id === route)!.enabled = true },
})
const attach = (id: string, task: string): CurriculumV2Repair => ({
  task, apply: (t) => {
    applyAzWanAction({ kind: 'attach-vnet', vnetId: id, hubId: 'wan-hub' }, t, (mutate) => {
      const before = structuredClone(t)
      mutate(t)
      applyAzRoutingIntentEdit(before, t)
      return true
    }, () => {}, () => {})
  },
})
const publish = (id: string, property: 'labels' | 'propagatedTableIds', values: string[], task: string): CurriculumV2Repair => ({
  task, apply: (t) => { t.vnets.find((v) => v.id === id)!.vwanHubAttachment!.hubRouting![property] = [...values] },
})
export const curriculumV2Repairs: Record<CurriculumV2LessonId, CurriculumV2Repair[]> = {
  'v2-peering': [{ task: 'connect', apply: (t) => { t.vnetPeerings.push(peer('app', 'partner'), peer('partner', 'tenant')) } }],
  'v2-firewall': [
    { task: 'connect-hub', apply: (t) => { t.vnetPeerings.push(peer('app', 'hub')) } },
    policy('app-policy', 'private-summary', 'summary'), policy('app-policy', 'partner-inspection', 'forward'),
    policy('partner-policy', 'application-return', 'return'),
  ],
  'v2-wan': [attach('app', 'attach-application'), {
    task: 'create-regional-hub', apply: (t) => {
      applyAzWanAction({ kind: 'add-hub', wanId: 'retail-wan' }, t, (mutate) => { mutate(t); return true }, () => {}, () => {})
      Object.assign(t.vwanHubs.at(-1)!, { name: 'Western regional hub', region: 'westeurope' })
    },
  }, {
    task: 'connect-regional-spokes', apply: (t) => {
      const hubId = t.vwanHubs.find((hub) => hub.name === 'Western regional hub')!.id
      for (const vnetId of ['regional-app', 'regional-data']) applyAzWanAction({ kind: 'attach-vnet', vnetId, hubId }, t,
        (mutate) => { mutate(t); return true }, () => {}, () => {})
    },
  }, attach('shared', 'checkpoint')],
  'v2-secured-wan': [{ task: 'private-intent', apply: (t) => {
    const before = structuredClone(t)
    t.vwanHubs[0].routingIntent.private = true
    applyAzRoutingIntentEdit(before, t)
  } }, attach('shared', 'attach-service')],
  'v2-static-vpn': [
    vpnState({ staticPrefixes: ['172.22.0.0/24'], bgpEnabled: false }, 'prefix'),
    vpnState({ enabled: true, bgpEnabled: false }, 'enable'),
    { task: 'share-gateway', apply: (t) => { t.vnetPeerings[0].bToA.useRemoteGateways = true } },
  ],
  'v2-bgp': [vpnState({ enabled: true, bgpEnabled: true }, 'enable-bgp'),
    { task: 'propagate', apply: (t) => { t.udrTables[0].disableBgpRoutePropagation = false } }],
  'v2-expressroute': [toggleLink('warehouse-er-a', true, 'attach-warehouse'), toggleLink('azure-er-a', true, 'attach-azure')],
  'v2-er-locations': [toggleLink('warehouse-er-b', true, 'attach-location-b'),
    { task: 'withdraw-warehouse-a', apply: () => {}, failures: [{ kind: 'er-location', id: 'location-a', name: 'Amsterdam' }] }],
  'v2-vpn-backup': [vpnState({ enabled: true, bgpEnabled: true }, 'enable-backup'),
    { task: 'withdraw-er', apply: () => {}, failures: [{ kind: 'er-location', id: 'location-a', name: 'Amsterdam' }] }],
  'v2-nva-ha': [
    { task: 'repair-return', apply: (t) => { t.udrTables[1].routes[0].nextHopIp = '10.80.1.10' } },
    { task: 'standby-snapshot', apply: (t) => { const health = t.inventory!.loadBalancers![0].probes[0].health!
      health[0].status = 'unhealthy'; health[1].status = 'healthy' } },
  ],
  'v2-segmentation': [publish('red-east', 'labels', ['red'], 'publish-local'),
    { task: 'add-shared-service', apply: (t) => {
      t.vnets.find((vnet) => vnet.id === 'shared-service')!.vwanHubAttachment = {
        hubId: 'west-hub', enabled: true, hubRouting: { status: 'configured', associatedTableId: 'shared-services',
          propagatedTableIds: ['shared-services', 'red', 'blue'], labels: ['red', 'blue'] },
      }
    } },
    { task: 'regional-label', apply: (t) => {
      for (const segment of curriculumV2Segments) t.vnets.find((vnet) => vnet.id === segment.id)!.vwanHubAttachment!.hubRouting!.labels = [segment.color, 'shared']
    } }],
  'v2-handover': [publish('east-service', 'labels', ['shared'], 'repair-forward'), publish('west-app', 'labels', ['shared'], 'repair-reply')],
}
export function curriculumV2Reference(id: CurriculumV2LessonId, throughTask?: string): AzNetTopology {
  if (throughTask && !curriculumV2Repairs[id].some((repair) => repair.task === throughTask)) throw new Error(`Unknown reference repair ${id}.${throughTask}`)
  const topology = structuredClone(curriculumV2Topologies[id])
  let failures: FailureDomain[] = []
  for (const repair of curriculumV2Repairs[id]) {
    repair.apply(topology)
    if (repair.failures) failures = repair.failures
    if (repair.task === throughTask) break
  }
  return projectAzFailures(topology, failures).active
}

describe('curriculum v2 native routing references', () => {
  it('publishes all four managed-transit spokes to every peer subnet through the same WAN', () => {
    const topology = curriculumV2Reference('v2-wan', 'connect-regional-spokes')
    const connected = topology.vnets.filter((vnet) => vnet.vwanHubAttachment?.enabled)
    expect(connected).toHaveLength(4)
    const simulation = simulateAzNet(topology)
    for (const vnet of connected) {
      const expected = connected.filter((peer) => peer.id !== vnet.id).flatMap((peer) => peer.prefixes).sort()
      for (const subnet of vnet.subnets) {
        const routes = simulation.subnetTables[subnet.id].routes
          .filter((route) => route.active && route.source === 'VirtualNetworkGateway')
        expect(routes.map((route) => route.prefix).sort(), `${vnet.name}/${subnet.name}`).toEqual(expected)
        expect(routes.every((route) => route.nextHopResourceId === vnet.vwanHubAttachment!.hubId)).toBe(true)
      }
    }
  })

  it('requires a distinct same-WAN hub while accepting native Azure region display names', () => {
    const check = curriculumV2Bundle.checks.find((check) => check.id === 'v2-wan.create-regional-hub.check')!
    if (check.kind !== 'topology.configured') throw new Error('Configuration required')
    const topology = curriculumV2Reference('v2-wan', 'create-regional-hub')
    topology.vwanHubs[1].region = 'West Europe'
    expect(matchesConfiguration(topology, check.params.expected)).toBe(true)
    topology.vwanHubs[1].region = 'East US'
    expect(matchesConfiguration(topology, check.params.expected)).toBe(false)
    topology.vwanHubs.splice(1)
    Object.assign(topology.vwanHubs[0], { name: 'Western regional hub', region: 'West Europe' })
    expect(matchesConfiguration(topology, check.params.expected)).toBe(false)
  })
  it.each(['foreign-wan', 'foreign-spoke', 'duplicate-spoke', 'undeclared-hub'])('rejects regional authoring with %s ownership', (change) => {
    const bundle = structuredClone(curriculumV2Bundle)
    const check = bundle.checks.find((check) => check.id === 'v2-wan.connect-regional-spokes.check')!
    if (check.kind !== 'topology.configured') throw new Error('Configuration required')
    const scope = check.params.hubConnections![0]
    if (change === 'foreign-wan') scope.wanId = 'foreign-wan'
    if (change === 'foreign-spoke') scope.vnetIds[0] = 'foreign-spoke'
    if (change === 'duplicate-spoke') scope.vnetIds[1] = scope.vnetIds[0]
    if (change === 'undeclared-hub') {
      const cue = bundle.guidance.find((cue) => cue.id === 'v2-wan.connect-regional-spokes.guide-1')!
      if (cue.action !== 'hub.configure') throw new Error('Hub guidance required')
      cue.params = { hubName: 'Not an authored hub' }
    }
    expect(() => validateCourse(bundle)).toThrow(/original WAN|declared created hub/)
  })
  it('describes cross-scenario comparisons without requiring memorized chapter codes', () => {
    for (const lesson of curriculumV2Bundle.lessons) {
      for (const language of ['en', 'ja'] as const) {
        expect(lesson.context?.[language]).not.toMatch(/\bC\d{2}\b/)
        for (const task of lesson.tasks) {
          expect(task.instruction[language]).not.toMatch(/\bC\d{2}\b/)
          expect(task.hints.map((hint) => hint[language]).join(' ')).not.toMatch(/\bC\d{2}\b/)
          expect(task.debrief?.paragraphs.map((paragraph) => paragraph[language]).join(' ')).not.toMatch(/\bC\d{2}\b/)
          const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
          if (check.kind === 'quiz.answered') {
            expect(check.params.question[language]).not.toMatch(/\bC\d{2}\b/)
            for (const choice of check.params.choices) {
              expect(choice.text[language]).not.toMatch(/\bC\d{2}\b/)
              expect(choice.feedback[language]).not.toMatch(/\bC\d{2}\b/)
            }
          }
        }
      }
    }
  })

  it.each(['v2-wan', 'v2-secured-wan'] as const)('starts %s with only active existing connections and creates the missing spokes', (id) => {
    const starter = curriculumV2Topologies[id]
    expect(starter.vnets.find((vnet) => vnet.id === 'shared')!.vwanHubAttachment).toBeUndefined()
    expect(starter.vnets.find((vnet) => vnet.id === 'app')!.vwanHubAttachment?.enabled)
      .toBe(id === 'v2-secured-wan' ? true : undefined)
    expect(starter.vnets.filter((vnet) => vnet.vwanHubAttachment).every((vnet) => vnet.vwanHubAttachment!.enabled)).toBe(true)
    const repaired = curriculumV2Reference(id)
    expect(repaired.vnets.filter((vnet) => vnet.vwanHubAttachment).map((vnet) => vnet.id))
      .toEqual(id === 'v2-wan' ? ['app', 'partner', 'shared', 'regional-app', 'regional-data'] : ['app', 'partner', 'shared'])
    expect(repaired.vnets.find((vnet) => vnet.id === 'shared')!.vwanHubAttachment).toMatchObject({
      hubId: 'wan-hub', enabled: true,
    })
    if (id === 'v2-secured-wan') expect(repaired.vnets.find((vnet) => vnet.id === 'shared')!.vwanHubAttachment!.hubRouting)
      .toMatchObject({ associatedTableId: 'defaultRouteTable', propagatedTableIds: ['noneRouteTable'] })
    for (const repair of curriculumV2Repairs[id].filter((repair) => ['attach-application', 'checkpoint', 'attach-service'].includes(repair.task))) {
      const task = curriculumV2Bundle.lessons.find((lesson) => lesson.id === id)!.tasks.find((task) => task.id === `${id}.${repair.task}`)!
      const cue = curriculumV2Bundle.guidance.find((cue) => cue.id === task.guidanceIds[0])!
      expect(cue).toMatchObject({ action: 'hub.configure', params: { hubId: 'wan-hub' } })
      expect(task.instruction.en).toContain('Create a VNet connection')
      expect(task.instruction.ja).toContain('VNet 接続を作成')
    }
  })

  it('cannot clear every quiz by always choosing one position or alternating positions', () => {
    const quizzes = curriculumV2Bundle.checks.filter((check) => check.kind === 'quiz.answered')
    for (const position of [() => 0, () => 1, (index: number) => index % 2, (index: number) => (index + 1) % 2]) {
      expect(quizzes.every((check, index) => check.params.choices[position(index)].id === check.params.correctChoiceId))
        .toBe(false)
    }
  })

  it('uses a covering private-intent route', () => {
    const secured = simulateAzNet(curriculumV2Reference('v2-secured-wan', 'private-intent'))
    expect(lookupSubnetEffectiveRoute(secured.subnetTables['app-work'], '10.22.1.10'))
      .toMatchObject({ prefix: '10.0.0.0/8', nextHopResourceId: 'wan-hub' })
  })

  it('establishes Red/Blue isolation across two hubs before connecting shared services and independent replies', () => {
    const starter = curriculumV2Topologies['v2-segmentation']
    const evaluate = (topology: AzNetTopology, requirements = curriculumV2Requirements['v2-segmentation']) =>
      executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements })
    expect(starter.vnets.find((vnet) => vnet.id === 'shared-service')!.vwanHubAttachment).toBeUndefined()
    const original = simulateAzNet(starter).vwanHubTables
    expect(original['west-hub'].red.map((route) => route.prefix)).toContain('10.102.0.0/16')
    expect(original['west-hub'].red.map((route) => route.prefix)).not.toContain('10.103.0.0/16')
    expect(original['east-hub'].red.map((route) => route.prefix)).toContain('10.101.0.0/16')
    const isolated = curriculumV2Reference('v2-segmentation', 'publish-local')
    expect(evaluate(isolated, curriculumV2IsolationRequirements).assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    expect(evaluate(isolated).assessments.filter((a) => a.id.includes('shared-service')).every((a) => a.outcome === 'violated')).toBe(true)
    const forwardOnly = curriculumV2Reference('v2-segmentation', 'add-shared-service')
    const forward = evaluate(forwardOnly)
    expect(forward.assessments.filter((a) => a.id.startsWith('shared-reply-')).map((a) => a.outcome)).toEqual(Array(6).fill('violated'))
    expect(forward.assessments.filter((a) => /-hub-(red|blue)-shared-service$/.test(a.id)).map((a) => a.outcome)).toEqual(Array(4).fill('satisfied'))
    const complete = curriculumV2Reference('v2-segmentation')
    expect(evaluate(complete).assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    expect(complete.vwanHubs).toEqual(starter.vwanHubs)
    expect(complete.vnetPeerings).toEqual([])
    expect(complete.udrTables).toEqual([])
    for (const segment of curriculumV2Segments) {
      const damaged = structuredClone(complete)
      damaged.vnets.find((vnet) => vnet.id === segment.id)!.vwanHubAttachment!.hubRouting!.labels = [segment.color]
      expect(evaluate(damaged).assessments.find((a) => a.id === `shared-reply-${segment.id}`)?.outcome).toBe('violated')
    }
    for (const color of ['red', 'blue']) {
      const leaked = structuredClone(complete)
      leaked.vwanHubs[0].routeTables!.find((table) => table.id === color)!.labels.push('shared')
      expect(evaluate(leaked).assessments.some((a) => a.id.startsWith('west-hub-excludes-') && a.outcome === 'violated')).toBe(true)
      const check = curriculumV2Bundle.checks.find((check) => check.id === 'v2-segmentation.regional-label.check')!
      if (check.kind !== 'topology.configured') throw new Error('Configuration check required')
      expect(matchesConfiguration(leaked, check.params.expected)).toBe(true)
      expect(evaluate(leaked, check.params.requirements).assessments.every((a) => a.outcome === 'satisfied')).toBe(false)
    }
  })

  it('requires a fresh exact shared-service inspection and independently qualified replies', async () => {
    const taskId = 'v2-segmentation.inspect-shared-blue', tasks = orderedTasks(curriculumV2Bundle)
    const position = tasks.findIndex(({ task }) => task.id === taskId)
    const topology = curriculumV2Reference('v2-segmentation')
    const workspace: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
      returnProvider: 'azure-net', courseId: curriculumV2Bundle.course.id, scenarioId: 'v2-segmentation',
      document: { mode: 'full', topology } } }
    const runner = createCourseRunner(curriculumV2Bundle, { workspace: () => workspace, changed: () => {},
      completions: tasks.slice(0, position).map(({ lesson, task }, revision) => ({
        courseId: curriculumV2Bundle.course.id, contentVersion: 10, lessonId: lesson.id, taskId: task.id,
        assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
        title: task.title, sessionId: 'earlier', revision, scope: 1, engineVersion: 'earlier', completedAt: '2026-12-18T12:00:00Z',
      })), evaluate: async (request) => executePlatform(request) })
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    runner.observe({ ...runner.getSnapshot().observation!, tableId: 'red' })
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    const reply = topology.vnets.find((vnet) => vnet.id === 'red-east')!.vwanHubAttachment!.hubRouting!
    reply.labels = ['red']
    workspace.revision++
    runner.workspaceChanged()
    runner.observe(runner.getSnapshot().observation!)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('requirements')
    expect(runner.getSnapshot().unmet).toContain('shared-reply-red-east')
    const stale = runner.getSnapshot().observation!
    reply.labels.push('shared')
    workspace.revision++
    runner.workspaceChanged()
    runner.observe(stale)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    runner.observe(runner.getSnapshot().observation!)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('passed')
  })

  it('requires a fresh exact C04 inspection before evaluating the already-working private paths', async () => {
    const taskId = 'v2-secured-wan.verify-original', tasks = orderedTasks(curriculumV2Bundle)
    const position = tasks.findIndex(({ task }) => task.id === taskId)
    const topology = curriculumV2Reference('v2-secured-wan', 'private-intent')
    const workspace: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
      returnProvider: 'azure-net', courseId: curriculumV2Bundle.course.id, scenarioId: 'v2-secured-wan',
      document: { mode: 'full', topology } } }
    const runner = createCourseRunner(curriculumV2Bundle, { workspace: () => workspace, changed: () => {},
      completions: tasks.slice(0, position).map(({ lesson, task }, revision) => ({
        courseId: curriculumV2Bundle.course.id, contentVersion: 1, lessonId: lesson.id, taskId: task.id,
        assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
        title: task.title, sessionId: 'prior-v2-steps', revision, scope: 1, engineVersion: '2026.11.20.1',
        completedAt: '2026-11-22T18:00:00.000Z',
      })), evaluate: async (request) => executePlatform(request) })
    expect(runner.getSnapshot().taskId).toBe(taskId)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    expect(runner.getSnapshot().completions).toHaveLength(position)
    const stale = runner.getSnapshot().observation!
    workspace.revision++
    runner.workspaceChanged()
    runner.observe(stale)
    runner.observe({ ...runner.getSnapshot().observation!, prefix: '10.24.0.0/16' })
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    topology.vwanHubs[0].routingIntent.private = false
    workspace.revision++
    runner.workspaceChanged()
    runner.observe(runner.getSnapshot().observation!)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('requirements')
    topology.vwanHubs[0].routingIntent.private = true
    workspace.revision++
    runner.workspaceChanged()
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('inspect')
    runner.observe(runner.getSnapshot().observation!)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('passed')
    expect(runner.advance()).toBe(true)
    expect(runner.getSnapshot().completions.at(-1)?.taskId).toBe(taskId)
  })
  it('extends the bilingual tasks while retaining twelve historical checkpoint prices and identities', () => {
    const bundle = validateCourse(curriculumV2Bundle)
    expect(bundle.course.preparation).toBe('ungraded')
    const historicalLessons = bundle.lessons.filter(lesson => curriculumV2LessonIds.some(id => id === lesson.id))
    expect(historicalLessons.map((lesson) => lesson.id)).toEqual([...curriculumV2LessonIds])
    expect(bundle.lessons.map(lesson => lesson.id)).toEqual(bundle.course.lessonOrder)
    const tasks = historicalLessons.flatMap((lesson) => lesson.tasks)
    expect(tasks).toHaveLength(81)
    expect(bundle.checks.some((check) => check.kind === 'scenario.loaded')).toBe(false)
    expect(new Set(tasks.map((t) => t.awardId)).size).toBe(81)
    let xp = 0
    for (const [index, lesson] of historicalLessons.entries()) {
      const checkpoint = lesson.tasks.at(-1)!
      expect(curriculumV2Assessments[index]).toEqual({ taskId: checkpoint.id, checkId: checkpoint.checkId, assessmentVersion: checkpoint.assessmentVersion })
      expect(curriculumV2Stages[index].lessonIds).toEqual([lesson.id])
      expect(curriculumV2Stages[index].beltId).toBe(bundle.course.belts[index + 1].id)
      xp += lesson.tasks.reduce((sum, t) => sum + t.points, 0)
      expect(bundle.course.belts[index + 1].pointsRequired).toBeLessThanOrEqual(xp)
      for (const t of lesson.tasks) {
        expect(t.points).toBeGreaterThan(0)
        expect(t.debrief?.paragraphs[0].en.length).toBeGreaterThan(40)
        expect(t.debrief?.paragraphs[0].ja.length).toBeGreaterThan(20)
      }
    }
    expect(xp).toBe(1480)
    expect(bundle.course.belts.map((belt) => belt.pointsRequired)).toEqual([0, 80, 225, 300, 390, 505, 625, 735, 845, 930, 1080, 1190, 1345])
  })
  it.each(curriculumV2LessonIds)('qualifies every staged native check, rejecting the preceding wrong state in %s', (id) => {
    const lesson = curriculumV2Bundle.lessons.find((l) => l.id === id)!
    const topology = structuredClone(curriculumV2Topologies[id])
    let failures: FailureDomain[] = []
    for (const task of lesson.tasks) {
      const check = curriculumV2Bundle.checks.find((c) => c.id === task.checkId)!
      const repair = curriculumV2Repairs[id].find((r) => `${id}.${r.task}` === task.id)
      if (repair) {
        if (check.kind === 'topology.configured' && !check.params.hubConnections && !repair.failures) expect(matchesConfiguration(topology, check.params.expected), task.id).toBe(false)
        repair.apply(topology)
        if (repair.failures) failures = repair.failures
      }
      if (check.kind === 'topology.configured') expect(matchesConfiguration(topology, check.params.expected), task.id).toBe(true)
      if ('selectedRoutes' in check.params && check.params.selectedRoutes) {
        const simulation = simulateAzNet(projectAzFailures(topology, failures).active)
        for (const scope of check.params.selectedRoutes) expect(lookupSubnetEffectiveRoute(simulation.subnetTables[scope.subnetId],
          scope.destinationAddress ?? scope.prefix.split('/')[0]), task.id).toMatchObject({
          prefix: scope.prefix, nextHopResourceId: scope.nextHopResourceId,
        })
      }
      if ('requirements' in check.params && check.params.requirements) {
        const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: projectAzFailures(topology, failures).active }, requirements: check.params.requirements })
        expect(result.errors, task.id).toEqual([])
        expect(result.assessments.map((a) => [a.id, a.outcome]), task.id).toEqual(check.params.requirements.map((r) => [r.id, 'satisfied']))
      }
    }
  })
  it.each(curriculumV2LessonIds)('admits starter and qualifies original repaired conversations for %s', (id) => {
    const evaluate = (topology = curriculumV2Topologies[id]) => executePlatform({
      contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements: curriculumV2Requirements[id],
    })
    const starter = evaluate()
    expect(starter.errors).toEqual([])
    expect(starter.status).toBe('complete')
    expect(starter.assessments.every((a) => a.outcome !== 'not assessed')).toBe(true)
    if (!['v2-er-locations', 'v2-vpn-backup'].includes(id)) expect(starter.assessments.some((a) => a.outcome === 'violated')).toBe(true)
    const repaired = evaluate(curriculumV2Reference(id))
    expect(repaired.errors).toEqual([])
    expect(repaired.assessments.map((a) => [a.id, a.outcome])).toEqual(
      curriculumV2Requirements[id].map((r) => [r.id, 'satisfied']),
    )
  })
  it('rejects peering-only guidance or inspecting the wrong subnet for the peering-chain task', () => {
    const bundle = structuredClone(curriculumV2Bundle)
    const task = bundle.lessons[0].tasks.find((task) => task.id === 'v2-peering.connect')!
    const cue = bundle.guidance.find((cue) => cue.id === task.guidanceIds.at(-1))!
    if (cue.action !== 'routes.open') throw new Error('Expected route inspection guidance')
    cue.params.vnetId = 'partner'
    cue.params.subnetId = 'partner-work'
    expect(() => validateCourse(bundle)).toThrow('mismatched guidance scope')
    task.guidanceIds.pop()
    expect(() => validateCourse(bundle)).toThrow('missing inspection guidance')
  })
  it('demonstrates non-transitivity only with both working direct peerings and preserved isolation', () => {
    const topology = curriculumV2Reference('v2-peering')
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: curriculumV2Requirements['v2-peering'] })
    expect(evaluate().assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    const routes = simulateAzNet(topology).subnetTables
    expect(lookupSubnetEffectiveRoute(routes['app-work'], '10.22.1.10')).toMatchObject({
      prefix: '10.22.0.0/16', nextHopType: 'VNetPeering',
    })
    expect(lookupSubnetEffectiveRoute(routes['partner-work'], '10.23.1.10')).toMatchObject({
      prefix: '10.23.0.0/16', nextHopType: 'VNetPeering',
    })
    expect(lookupSubnetEffectiveRoute(routes['app-work'], '10.23.1.10')).toMatchObject({ nextHopType: 'None' })
    topology.vnetPeerings[1].enabled = false
    expect(evaluate().assessments.find((a) => a.id === 'partner-to-tenant')?.outcome).toBe('violated')
    topology.vnetPeerings[1].enabled = true
    topology.vnetPeerings.push(peer('app', 'tenant'))
    const shortcut = evaluate()
    for (const id of ['application-to-tenant', 'tenant-to-application', 'no-transitive-tenant-route']) {
      expect(shortcut.assessments.find((a) => a.id === id)?.outcome, id).toBe('violated')
    }
  })
  it.each([
    { language: 'en', symmetry: /flow-symmetric hashing/, reverse: /reverse/, healthy: /healthy NVA/, scope: /single internal Standard LB/, limit: /not guaranteed across/, model: /stable-ID selection/ },
    { language: 'ja', symmetry: /フロー対称ハッシュ/, reverse: /逆方向/, healthy: /正常な NVA/, scope: /単一の内部 Standard LB/, limit: /またぐ対称性は保証されません/, model: /安定 ID/ },
  ] as const)('teaches the scoped Azure symmetry mechanism, not health alone, in $language', ({ language, symmetry, reverse, healthy, scope, limit, model }) => {
    const lesson = curriculumV2Bundle.lessons.find((lesson) => lesson.id === 'v2-nva-ha')!
    const repair = lesson.tasks.find((task) => task.id === 'v2-nva-ha.repair-return')!
    const explanation = repair.debrief!.paragraphs.map((paragraph) => paragraph[language]).join(' ')
    for (const concept of [symmetry, reverse, healthy, scope, limit, model]) expect(explanation).toMatch(concept)
    const check = curriculumV2Bundle.checks.find((check) => check.id === 'v2-nva-ha.checkpoint.check')!
    if (check.kind !== 'quiz.answered') throw new Error('Expected the symmetry checkpoint quiz')
    const correct = check.params.choices.find((choice) => choice.id === check.params.correctChoiceId)!
    for (const text of [correct.text[language], correct.feedback[language]]) {
      for (const concept of [symmetry, reverse, healthy]) expect(text).toMatch(concept)
    }
    expect(lesson.tasks.find((task) => task.id === 'v2-nva-ha.checkpoint')!.debrief!.references)
      .toContainEqual(expect.objectContaining({ url: 'https://learn.microsoft.com/en-us/azure/load-balancer/load-balancer-ha-ports-overview#flow-symmetry' }))
  })
  it('starts active/active with both NVAs eligible, then qualifies the unchanged steering with one unhealthy', () => {
    const primary = curriculumV2Reference('v2-nva-ha', 'repair-return'), standby = curriculumV2Reference('v2-nva-ha')
    const starter = curriculumV2Topologies['v2-nva-ha']
    expect(starter.inventory!.loadBalancers![0].probes[0].health!.map(state => state.status)).toEqual(['healthy', 'healthy'])
    expect(starter.vnets[0].appliances.map(device => device.name)).toEqual(['NVA 1', 'NVA 2'])
    expect(standby.udrTables).toEqual(primary.udrTables)
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology: primary }, requirements: curriculumV2HaRequirements('primary') })
    expect(result.assessments.map((a) => [a.id, a.outcome])).toEqual(curriculumV2HaRequirements('primary').map((r) => [r.id, 'satisfied']))
    const trace = executePlatform({ contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology: primary }, packet: curriculumV2Packet })
    expect(trace.packet?.haPorts?.forward[0].eligible.map(target => target.workloadId)).toEqual(['primary-vm', 'standby-vm'])
    primary.inventory!.loadBalancers![0].probes[0].health![1].status = 'unhealthy'
    const check = curriculumV2Bundle.checks.find(check => check.id === 'v2-nva-ha.repair-return.check')!
    if (check.kind !== 'topology.configured') throw new Error('Expected native configuration check')
    expect(matchesConfiguration(primary, check.params.expected)).toBe(false)
  })
  it.each(['repair-return', 'standby-snapshot'] as const)('keeps private HA and independent NVA TCP/UDP outbound qualified together at %s', (step) => {
    const topology = curriculumV2Reference('v2-nva-ha', step), backend = step === 'repair-return' ? 'primary' : 'standby'
    const hub = topology.vnets.find((vnet) => vnet.id === 'hub')!
    expect(hub.subnets).toEqual([
      { id: 'nva-subnet', name: 'NVA transit', prefix: '10.80.1.0/24', defaultOutboundAccess: false },
      { id: 'gateway-subnet', name: 'GatewaySubnet', prefix: '10.80.255.0/27' },
    ])
    const configured = curriculumV2Bundle.checks.find((check) => check.id === `v2-nva-ha.${step}.check`)!
    if (configured.kind !== 'topology.configured') throw new Error('Expected the original HA configuration check')
    expect(matchesConfiguration(topology, configured.params.expected)).toBe(true)
    const privateResult = executePlatform({ contractVersion: 2, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: curriculumV2HaRequirements(backend) })
    expect(privateResult.errors).toEqual([])
    expect(privateResult.assessments.map((entry) => entry.outcome)).toEqual(curriculumV2HaRequirements(backend).map(() => 'satisfied'))
    for (const id of ['primary', 'standby']) for (const protocol of ['tcp', 'udp'] as const) {
      const request = { source: { kind: 'workload' as const, workloadId: `${id}-vm`, nicId: `${id}-nic`, ipConfigurationId: `${id}-ip` },
        target: { kind: 'external' as const, address: '8.8.8.8' }, protocol, sourcePort: 49152, destinationPort: 443 }
      const evaluate = () => executePlatform({ contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology }, packet: request })
      const result = evaluate()
      expect(result.errors).toEqual([])
      expect(result.packet).toMatchObject({ translation: 'snat', egress: 'configured',
        forward: { routing: 'reachable', steps: expect.arrayContaining([expect.objectContaining({
          entity: { kind: 'load-balancer', id: 'nva-outbound-lb' }, after: expect.objectContaining({ sourceAddress: '203.0.113.80' }),
          routeId: 'nva-outbound-rule',
        })]) }, reply: { routing: 'reachable', session: 'conditional-response' } })
      const outbound = topology.inventory!.loadBalancers!.find((lb) => lb.id === 'nva-outbound-lb')!, rules = outbound.outboundRules
      outbound.outboundRules = []
      expect(evaluate().packet).toMatchObject({ egress: 'blocked', translation: 'not-assessed' })
      outbound.outboundRules = rules
    }
    hub.appliances.find((device) => device.id !== backend)!.privateIp = '10.80.1.6'
    expect(matchesConfiguration(topology, configured.params.expected)).toBe(false)
  })
  it('grounds the sole prefix lesson and subsequent equal-prefix transport lesson in native selection', () => {
    const broad = simulateAzNet(curriculumV2Reference('v2-firewall', 'summary'))
    expect(lookupSubnetEffectiveRoute(broad.subnetTables['app-work'], '10.22.1.10')).toMatchObject({
      prefix: '10.22.0.0/16', nextHopType: 'VNetPeering',
    })
    const specific = simulateAzNet(curriculumV2Reference('v2-firewall', 'forward'))
    expect(lookupSubnetEffectiveRoute(specific.subnetTables['app-work'], '10.22.1.10')).toMatchObject({
      prefix: '10.22.0.0/16', source: 'User', nextHopIp: '10.20.1.4',
    })
    const primary = simulateAzNet(curriculumV2Reference('v2-vpn-backup', 'enable-backup'))
    expect(lookupSubnetEffectiveRoute(primary.subnetTables['app-work'], '172.22.0.10')).toMatchObject({
      prefix: '172.22.0.0/24', nextHopResourceId: 'er-gateway',
    })
    const backup = simulateAzNet(curriculumV2Reference('v2-vpn-backup'))
    expect(lookupSubnetEffectiveRoute(backup.subnetTables['app-work'], '172.22.0.10')).toMatchObject({
      prefix: '172.22.0.0/24', nextHopResourceId: 'vpn-gateway',
    })
  })
  it('distinguishes static VPN origin, learned gateway routes and suppressed workload publication', () => {
    const statics = simulateAzNet(curriculumV2Reference('v2-static-vpn'))
    expect(statics.gatewayRibs['vpn-gateway']).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.22.0.0/24', id: expect.stringContaining('vpn-static:warehouse-vpn:'), asPath: [], nextHopId: 'warehouse' }),
    ]))
    const learned = simulateAzNet(curriculumV2Reference('v2-bgp', 'enable-bgp'))
    expect(learned.gatewayRibs['vpn-gateway']).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.22.1.0/24', nextHopId: 'warehouse' }),
    ]))
    expect(learned.subnetTables['app-work'].suppressedBgpRoutes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.22.1.0/24' }),
    ]))
    expect(lookupSubnetEffectiveRoute(learned.subnetTables['app-work'], '172.22.1.10')?.prefix).not.toBe('172.22.1.0/24')
    const published = simulateAzNet(curriculumV2Reference('v2-bgp'))
    expect(lookupSubnetEffectiveRoute(published.subnetTables['app-work'], '172.22.1.10')).toMatchObject({ prefix: '172.22.1.0/24', nextHopResourceId: 'vpn-gateway' })
  })
  it('uses prepared gateway BGP capability and edits only connection BGP in C06', () => {
    const topology = structuredClone(curriculumV2Topologies['v2-bgp'])
    const originalGateways = structuredClone(topology.vnets.find((vnet) => vnet.id === 'hybrid-hub')!.gateways)
    curriculumV2Repairs['v2-bgp'][0].apply(topology)
    expect(topology.vnets.find((vnet) => vnet.id === 'hybrid-hub')!.gateways).toEqual(originalGateways)
    const check = curriculumV2Bundle.checks.find((entry) => entry.id === 'v2-bgp.enable-bgp.check')!
    if (check.kind !== 'topology.configured') throw new Error('Expected connection configuration qualification')
    expect(matchesConfiguration(topology, check.params.expected)).toBe(true)
    topology.vnets.find((vnet) => vnet.id === 'hybrid-hub')!.gateways[0].bgpEnabled = false
    expect(matchesConfiguration(topology, check.params.expected)).toBe(false)
    const task = curriculumV2Bundle.lessons.find((lesson) => lesson.id === 'v2-bgp')!.tasks[0]
    expect(task.guidanceIds.map((id) => curriculumV2Bundle.guidance.find((guide) => guide.id === id))).toEqual([
      expect.objectContaining({ action: 'connection.configure', params: { kind: 'vpn-connection', connectionId: 'warehouse-vpn' } }),
    ])
  })
  it('walks the original prefix through aggregate location and gateway scopes and retains only B after declaration', () => {
    const first = simulateAzNet(curriculumV2Reference('v2-expressroute'))
    expect(first.erLocationRibs['location-a']).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.22.0.0/24', nextHopId: 'warehouse' }),
      expect.objectContaining({ prefix: '10.21.0.0/16', nextHopId: 'er-gateway' }),
    ]))
    expect(first.gatewayRibs['er-gateway']).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.22.0.0/24', connectionId: 'azure-er-a', nextHopId: 'warehouse' }),
    ]))
    const dual = simulateAzNet(curriculumV2Reference('v2-er-locations', 'attach-location-b'))
    expect(dual.gatewayRibs['er-gateway'].filter((r) => r.prefix === '172.22.0.0/24').map((r) => r.connectionId).sort()).toEqual(['azure-er-a', 'azure-er-b'])
    const surviving = simulateAzNet(curriculumV2Reference('v2-er-locations'))
    expect(surviving.gatewayRibs['er-gateway'].filter((r) => r.prefix === '172.22.0.0/24').map((r) => r.connectionId)).toEqual(['azure-er-b'])
    expect(surviving.erLocationRibs['location-a']).toBeUndefined()
  })
  it('rejects a primary reply IP pin in the second HA state and retains original packet identities', () => {
    const topology = curriculumV2Reference('v2-nva-ha', 'repair-return')
    topology.udrTables[1].routes[0].nextHopIp = '10.80.1.4'
    const evaluate = (backend: 'primary' | 'standby') => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: curriculumV2HaRequirements(backend) })
    expect(evaluate('primary').assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    curriculumV2Repairs['v2-nva-ha'][1].apply(topology)
    const wrong = evaluate('standby')
    expect(wrong.errors).toEqual([])
    expect(wrong.assessments.find((a) => a.id === 'same-backend-both-directions')?.outcome).toBe('violated')
    const secondCheck = curriculumV2Bundle.checks.find((c) => c.id === 'v2-nva-ha.standby-snapshot.check')!
    if (secondCheck.kind !== 'topology.configured') throw new Error('Expected a native configuration check')
    expect(matchesConfiguration(topology, secondCheck.params.expected)).toBe(false)
    topology.udrTables[1].routes[0].nextHopIp = '10.80.1.10'
    expect(evaluate('standby').assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    const fresh = executePlatform({ contractVersion: 1, operation: 'simulate', document: { mode: 'full', topology }, packet: curriculumV2Packet })
    expect(fresh.errors).toEqual([])
    expect(fresh.packet).toMatchObject({ source: curriculumV2Packet.source, target: curriculumV2Packet.target,
      forward: { tuple: { sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', protocol: 'tcp', sourcePort: 49152, destinationPort: 443 } },
      haPorts: { symmetry: 'symmetric', forward: [expect.objectContaining({ applianceId: 'standby' })], reply: [expect.objectContaining({ applianceId: 'standby' })] } })
    expect(topology.inventory!.workloads!.find((w) => w.id === 'client')?.nicIds).toEqual(['client-nic'])
    expect(topology.inventory!.nics!.find((n) => n.id === 'server-nic')?.ipConfigurations[0]).toMatchObject({
      id: 'server-ip', subnetId: 'remote-work', privateIp: '10.82.1.10',
    })
  })
  it('does not qualify replacing the original packet endpoint address', () => {
    const topology = curriculumV2Reference('v2-nva-ha')
    topology.inventory!.nics!.find((nic) => nic.id === 'server-nic')!.ipConfigurations[0].privateIp = '10.82.1.11'
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: curriculumV2HaRequirements('standby') })
    expect(result.assessments.find((a) => a.id === 'original-ha-packet')).toMatchObject({ outcome: 'not assessed',
      reasons: ['Original packet endpoint identity/address binding is missing or changed; no passing or isolation assessment.'] })
  })
  it('rejects each capstone fault independently and preserves working service witnesses', () => {
    const topology = structuredClone(curriculumV2Topologies['v2-handover'])
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: curriculumV2Requirements['v2-handover'] })
    const original = evaluate()
    expect(original.assessments.filter((a) => ['operations', 'local-service', 'working-warehouse', 'application-to-tenant', 'tenant-to-application'].includes(a.id))
      .every((a) => a.outcome === 'satisfied')).toBe(true)
    curriculumV2Repairs['v2-handover'][0].apply(topology)
    const forwardOnly = evaluate()
    expect(forwardOnly.assessments.find((a) => a.id === 'source-regional-route')?.outcome).toBe('satisfied')
    expect(forwardOnly.assessments.find((a) => a.id === 'independent-reply-route')?.outcome).toBe('violated')
    expect(forwardOnly.assessments.find((a) => a.id === 'original-regional-service')?.outcome).toBe('violated')
    curriculumV2Repairs['v2-handover'][1].apply(topology)
    expect(evaluate().assessments.every((a) => a.outcome === 'satisfied')).toBe(true)
    topology.vnets.find((v) => v.id === 'east-service')!.vwanHubAttachment!.hubRouting!.labels = []
    expect(evaluate().assessments.find((a) => a.id === 'source-regional-route')?.outcome).toBe('violated')
    expect(evaluate().assessments.find((a) => a.id === 'independent-reply-route')?.outcome).toBe('satisfied')
  })
})
