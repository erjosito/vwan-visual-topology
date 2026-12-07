import { describe, expect, it, vi } from 'vitest'
import { executePlatform, validateRequest } from '../platform/service'
import { scenarioBundle } from './scenario-course'
import { validateCourse } from './course-validation'
import { scenarioTopologies } from './scenario-topologies'
import type { CourseCheck } from './course-contract'
import { hubFirewallTopology } from '../../tests/fixtures/hub-firewall'
import { hybridLessonRequirements, hybridLessonTopology } from './hybrid-scenario'
import { simulateAzNet } from '../azure-net/engine'
import { multihubLessonRequirements, multihubLessonTopology } from './multihub-scenario'
import { prepareCourseScenario } from './course-transition'
import type { PracticeWorkspace } from './practice-workspace'
import { transferLessonRequirements, transferLessonTopology } from './transfer-scenario'
import { createCourseRunner, orderedTasks, type LearningWorkspace } from './runner'
import { beltProgress, recordCompletion, type ProgressLedger } from './progress-ledger'
import { scenarioAssessments } from './scenario-course'

const check = (id: string) => scenarioBundle.checks.find((entry) => entry.id === `${id}.repair-check`)! as Extract<CourseCheck, { kind: 'requirements.satisfied' }>
const document = (id: string) => ({ mode: 'full' as const, topology: structuredClone(scenarioTopologies[id]) })
const assess = (id: string, input = document(id)) => executePlatform({ contractVersion: 1, operation: 'evaluate', document: input, requirements: check(id).params.requirements })

function repaired(id: string) {
  const input = document(id), topology = input.topology
  if (id === 'private-link') topology.vnetPeerings.push({
    id: 'learner-link', name: 'Application to Partner', vnetAId: 'a', vnetBId: 'b', enabled: true,
    aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
    bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
  })
  if (id === 'inspection-bypass') {
    const connected = document('colocated-chain').topology.vnetPeerings
    topology.vnetPeerings.push(...connected)
    for (const [index, prefix] of ['10.22.0.0/16', '10.21.0.0/16'].entries()) {
      topology.udrTables[index].routes.push({ id: `learner-specific-${index}`, name: 'Partner inspection',
        prefix, nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true })
    }
  }
  if (id === 'colocated-chain') topology.udrTables.find((table) => table.id === 'inspection-onward')!.routes[0].enabled = true
  if (id === 'dedicated-chain') topology.vnets.find((vnet) => vnet.id === 'transport')!.appliances[0].enableIpForwarding = true
  if (id === 'branch-advertisement') topology.udrTables[0].disableBgpRoutePropagation = false
  if (id === 'wan-isolation') topology.vnets.find((vnet) => vnet.id === 'b')!.vwanHubAttachment!.hubRouting!.propagatedTableIds = ['defaultRouteTable']
  if (id === 'tiered-incident') {
    topology.udrTables.find((table) => table.id === 'indirect-egress')!.routes[0].enabled = true
    topology.udrTables.find((table) => table.id === 'inspection-onward')!.routes[1].nextHopIp = '10.21.3.4'
  }
  if (id === 'ha-return-path') topology.udrTables.find((table) => table.id === 'remote-steering')!.routes[0].nextHopIp = '10.80.1.10'
  return input
}

describe('scenario edition routing qualification', () => {
  it('requires a fresh exact inspection before the first scenario earns its five points', async () => {
    vi.useFakeTimers()
    const live: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
      returnProvider: 'azure-net', courseId: scenarioBundle.course.id, scenarioId: 'private-link', document: document('private-link') } }
    const runner = createCourseRunner(scenarioBundle, { workspace: () => live, changed: () => {},
      evaluate: async (request) => executePlatform(request) })
    try {
      runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(2000)
      expect(runner.getSnapshot().completions).toEqual([])
      expect(runner.getSnapshot().awaitingNext).toBe(false)
      await runner.assess()
      expect(runner.getSnapshot().feedback).toBe('inspect')
      const stale = runner.getSnapshot().observation!
      live.revision++
      runner.workspaceChanged()
      runner.observe(stale)
      runner.observe({ ...runner.getSnapshot().observation!, prefix: '10.22.0.0/16' })
      await runner.assess()
      expect(runner.getSnapshot().completions).toEqual([])
      expect(runner.getSnapshot().feedback).toBe('inspect')
      runner.observe(runner.getSnapshot().observation!)
      await runner.assess()
      await vi.advanceTimersByTimeAsync(1000)
      expect(runner.getSnapshot().awaitingNext).toBe(true)
      expect(runner.getSnapshot().celebration?.points).toBe(5)
      expect(runner.getSnapshot().completions[0]).toMatchObject({ taskId: 'private-link.load', assessmentVersion: 2, points: 5 })
    } finally {
      runner.setAutomatic(false)
      vi.useRealTimers()
    }
  })
  it('grounds the new private-default and two-destination predictions in native route selection', () => {
    const starter = simulateAzNet(document('private-link').topology)
    expect(starter.subnetTables['a-work'].routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '10.0.0.0/8', source: 'System', nextHopType: 'None', active: true }),
      expect.objectContaining({ prefix: '0.0.0.0/0', nextHopType: 'Internet', active: true }),
    ]))
    expect(assess('private-link').assessments[0]).toMatchObject({
      outcome: 'violated', evidence: { forward: { status: 'dropped-blackhole', hops: expect.arrayContaining([
        expect.objectContaining({ matchedRoute: expect.objectContaining({ prefix: '10.0.0.0/8', nextHopType: 'None' }) }),
      ]) } },
    })
    const input = repaired('inspection-bypass')
    input.topology.udrTables[0].routes = [
      { id: 'summary', name: 'Summary', prefix: '10.0.0.0/8', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true },
    ]
    input.topology.udrTables[1].routes = []
    const requirements = [
      ...check('private-link').params.requirements.slice(0, 2),
      { ...check('private-link').params.requirements[0], id: 'batch', target: { kind: 'subnet' as const, vnetId: 'b', subnetId: 'b-batch' }, destinationAddress: '10.22.2.4' },
    ]
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate', document: input, requirements })
    const before = evaluate()
    expect(before.assessments.map((entry) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied'])
    expect(before.assessments[0].evidence).toMatchObject({ forward: { hops: expect.arrayContaining([
      expect.objectContaining({ matchedRoute: expect.objectContaining({ prefix: '10.22.0.0/16', nextHopType: 'VNetPeering' }) }),
    ]) } })
  })

  it('reopens the revised permission quiz without repaying its historical award', async () => {
    const tasks = orderedTasks(scenarioBundle), taskId = 'inspection-bypass.predict-subnet'
    const position = tasks.findIndex(({ task }) => task.id === taskId)
    let ledger: ProgressLedger = { version: 1, policyVersion: 1, completions: tasks.slice(0, position + 1).map(({ lesson, task }, revision) => ({
      courseId: scenarioBundle.course.id, contentVersion: task.id === taskId ? 8 : scenarioBundle.course.contentVersion, lessonId: lesson.id,
      taskId: task.id, assessmentVersion: task.id === taskId ? 1 : task.assessmentVersion, checkId: task.checkId,
      awardId: task.awardId, points: task.points, title: task.title, sessionId: 'prior-quiz', revision, scope: 1,
      engineVersion: 'prior', completedAt: '2026-11-19T10:00:00.000Z',
    })) }
    const before = beltProgress(ledger, scenarioBundle.course, scenarioAssessments)
    const live: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
      returnProvider: 'azure-net', courseId: scenarioBundle.course.id, scenarioId: 'inspection-bypass', document: document('inspection-bypass') } }
    const runner = createCourseRunner(scenarioBundle, { workspace: () => live, completions: ledger.completions, changed: () => {},
      evaluate: async (request) => executePlatform(request), completed: (completion) => { ledger = recordCompletion(ledger, completion) } })
    expect(runner.getSnapshot().taskId).toBe(taskId)
    await runner.assess('workload-only')
    expect(runner.getSnapshot().feedback).toBe('answer')
    await runner.assess('policy-separate')
    expect(runner.advance()).toBe(true)
    expect(runner.getSnapshot().celebration?.points).toBe(0)
    expect(ledger.completions.at(-1)).toMatchObject({ taskId, assessmentVersion: 2 })
    expect(beltProgress(ledger, scenarioBundle.course, scenarioAssessments)).toEqual(before)
  })

  it.each(['inspection-bypass.forward', 'tiered-incident.entry'])('awards staged %s without claiming the still-unmet full repair', async (taskId) => {
    const tasks = orderedTasks(scenarioBundle), position = tasks.findIndex(({ task }) => task.id === taskId)
    let ledger: ProgressLedger = { version: 1, policyVersion: 1, completions: tasks.slice(0, position).map(({ lesson, task }, revision) => ({
      courseId: scenarioBundle.course.id, contentVersion: scenarioBundle.course.contentVersion, lessonId: lesson.id,
      taskId: task.id, assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'prior-tasks', revision, scope: 1, engineVersion: 'prior',
      completedAt: '2026-11-19T10:00:00.000Z',
    })) }
    const { lesson, task } = tasks[position], input = document(lesson.scenarioId)
    if (lesson.id === 'inspection-bypass') {
      input.topology.vnetPeerings.push(...document('colocated-chain').topology.vnetPeerings)
      for (const table of input.topology.udrTables) table.routes.push({
        id: `summary-${table.id}`, name: 'Summary', prefix: '10.0.0.0/8', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true,
      })
    }
    const live: LearningWorkspace = { scope: 1, revision: 1, practice: { version: 1, active: true,
      courseId: scenarioBundle.course.id, scenarioId: lesson.scenarioId, returnProvider: 'azure-net', document: input } }
    const runner = createCourseRunner(scenarioBundle, { workspace: () => live, completions: ledger.completions, changed: () => {},
      evaluate: async (request) => executePlatform(request), completed: (completion) => { ledger = recordCompletion(ledger, completion) } })
    expect(runner.getSnapshot().taskId).toBe(taskId)
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('requirements')
    if (lesson.id === 'inspection-bypass') input.topology.udrTables[0].routes.push({
      id: 'specific', name: 'Specific', prefix: '10.22.0.0/16', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true,
    })
    else input.topology.udrTables.find((table) => table.id === 'indirect-egress')!.routes[0].enabled = true
    live.revision++; runner.workspaceChanged()
    await runner.assess()
    expect(runner.getSnapshot().feedback).toBe('passed')
    expect(assess(lesson.id, input).assessments[0].outcome).toBe('violated')
    expect(runner.advance()).toBe(true)
    expect(ledger.completions.at(-1)?.awardId).toBe(task.awardId)
    expect(runner.getSnapshot().taskId).toBe(`${lesson.id}.repair`)
  })

  it.each(['disable-rule', 'remove-rule', 'remove-association'])('qualifies the changed-prefix return diagnosis and %s alternative', (repair) => {
    const topology = transferLessonTopology()
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: transferLessonRequirements })
    const starter = evaluate()
    expect(starter).toMatchObject({ status: 'complete', errors: [] })
    expect(starter.assessments.map((entry) => entry.outcome)).toEqual(['violated', 'satisfied', 'satisfied', 'satisfied', 'satisfied'])
    expect(starter.assessments[0].evidence).toMatchObject({
      forward: { status: 'delivered' }, reverse: { status: 'dropped-blackhole', hops: expect.arrayContaining([
        expect.objectContaining({ matchedRoute: expect.objectContaining({ prefix: '10.141.3.0/24', nextHopType: 'None' }) }),
      ]) },
    })
    if (repair === 'disable-rule') topology.udrTables[1].routes[0].enabled = false
    if (repair === 'remove-rule') topology.udrTables[1].routes = []
    if (repair === 'remove-association') delete topology.vnets[1].subnets[0].routeTableId
    expect(evaluate().assessments.map((entry) => entry.outcome)).toEqual(transferLessonRequirements.map(() => 'satisfied'))
  })

  it.each(['wrong-source', 'broken-operations', 'tenant-leak', 'changed-owner'])('rejects the handover %s non-fix', (change) => {
    const topology = transferLessonTopology()
    if (change !== 'wrong-source') topology.udrTables[1].routes[0].enabled = false
    if (change === 'wrong-source') delete topology.vnets[0].subnets[0].routeTableId
    if (change === 'broken-operations') topology.udrTables[0].routes.push({
      id: 'ops-drop', name: 'Broken witness', prefix: '10.141.4.0/24', nextHopType: 'None', enabled: true,
    })
    if (change === 'tenant-leak') topology.vnetPeerings.push({ ...structuredClone(topology.vnetPeerings[0]),
      id: 'bad-tenant-link', name: 'Tenant leak', vnetBId: 'tenant' })
    if (change === 'changed-owner') topology.vnets[1].subnets[0].prefix = '10.142.8.0/24'
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology }, requirements: transferLessonRequirements })
    expect(result.errors).toEqual([])
    expect(result.assessments.some((entry) => entry.outcome !== 'satisfied')).toBe(true)
    if (change === 'changed-owner') expect(result.assessments[0].outcome).toBe('not assessed')
  })

  it('retains historical black belts and rechecks revised loading without announcing or awarding duplicate XP', async () => {
    const inserted = new Set(['private-link.address-range', 'private-link.default-route', 'private-link.predict-default',
      'inspection-bypass.predict', 'inspection-bypass.predict-subnet', 'inspection-bypass.forward', 'tiered-incident.entry'])
    const completions = orderedTasks(scenarioBundle).filter(({ lesson, task }) => lesson.id !== 'routing-handover' && !inserted.has(task.id))
      .map(({ lesson, task }, revision) => ({
        courseId: scenarioBundle.course.id, contentVersion: 6, lessonId: lesson.id, taskId: task.id,
        assessmentVersion: task.id === 'private-link.load' ? 1 : task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
        title: task.title, sessionId: 'historical-journey', revision, scope: 1, engineVersion: 'historical',
        completedAt: '2026-11-19T10:00:00.000Z',
      }))
    let ledger: ProgressLedger = { version: 1, policyVersion: 1, completions }
    expect(beltProgress(ledger, scenarioBundle.course, scenarioAssessments)).toMatchObject({ belt: { id: 'black' }, points: 2120 })
    const before = structuredClone(ledger)
    const live: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
      returnProvider: 'azure-net', courseId: scenarioBundle.course.id, scenarioId: 'private-link', document: document('private-link') } }
    const runner = createCourseRunner(scenarioBundle, { workspace: () => live, completions,
      changed: () => {}, evaluate: async (request) => executePlatform(request),
      completed: (completion) => { ledger = recordCompletion(ledger, completion); return true } })
    expect(runner.getSnapshot().taskId).toBe('private-link.load')
    expect(ledger).toEqual(before)
    runner.observe(runner.getSnapshot().observation!)
    await runner.assess()
    expect(runner.advance()).toBe(true)
    expect(runner.getSnapshot().celebration?.points).toBe(0)
    expect(beltProgress(ledger, scenarioBundle.course, scenarioAssessments)).toMatchObject({ belt: { id: 'black' }, points: 2120 })
    expect(ledger.completions.slice(0, completions.length)).toEqual(before.completions)
  })

  it('extends the learner network into the hub exercise without replacing edits or creating its peerings and UDRs', () => {
    const previous: PracticeWorkspace = { version: 1, active: true, returnProvider: 'azure-net', courseId: scenarioBundle.course.id,
      scenarioId: 'private-link', document: repaired('private-link') }
    if (previous.document.mode === 'vwan') throw new Error('Mixed fixture required')
    previous.document.topology.vnets[0].name = 'Learner application'
    const before = structuredClone(previous)
    const next = prepareCourseScenario(scenarioBundle, 'inspection-bypass', previous)
    if (next.mode === 'vwan') throw new Error('Mixed fixture required')
    expect(next.topology.vnets[0].name).toBe('Learner application')
    expect(next.topology.vnetPeerings).toEqual(previous.document.topology.vnetPeerings)
    expect(next.topology.vnets).toHaveLength(4)
    expect(next.topology.vnets[3].appliances[0].id).toBe('fw')
    expect(next.topology.udrTables.map((table) => table.routes)).toEqual([[], []])
    expect(previous).toEqual(before)
    previous.document.topology.vnets.push(structuredClone(next.topology.vnets[3]))
    expect(() => prepareCourseScenario(scenarioBundle, 'inspection-bypass', previous)).toThrow('conflicts')
  })

  it('does not extend a normal design, another course or an unrelated scenario', () => {
    const previous: PracticeWorkspace = { version: 1, active: true, returnProvider: 'azure-net', courseId: scenarioBundle.course.id,
      scenarioId: 'private-link', document: repaired('private-link') }
    for (const change of [{ active: false }, { courseId: 'another-course' }, { scenarioId: 'another-scenario' }]) {
      expect(prepareCourseScenario(scenarioBundle, 'inspection-bypass', { ...previous, ...change })).toEqual(document('inspection-bypass'))
    }
  })

  it('qualifies multi-hub destination labels, independent return tables and two native repair alternatives', () => {
    const topology = multihubLessonTopology()
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: multihubLessonRequirements })
    const starter = evaluate()
    expect(starter.errors).toEqual([])
    expect(starter.status).toBe('complete')
    expect(starter.assessments.map((entry) => entry.outcome)).toEqual([
      'violated', 'satisfied', 'satisfied', 'satisfied', 'violated', 'satisfied', 'satisfied', 'satisfied', 'satisfied',
    ])
    expect(starter.assessments[0].evidence).toMatchObject({ reverse: { status: 'delivered' } })
    topology.vwanHubs[0].routeTables![0].labels = ['shared']
    expect(evaluate().assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    topology.vwanHubs[0].routeTables![0].labels = ['Shared']
    topology.vnets[1].vwanHubAttachment!.hubRouting!.labels.push('Shared')
    expect(evaluate().assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    topology.vnets[0].vwanHubAttachment!.hubRouting!.labels = []
    expect(evaluate().assessments[0]).toMatchObject({ outcome: 'violated', evidence: { forward: { status: 'delivered' } } })
  })
  it.each(['local-id', 'local-only', 'source-default', 'broken-operations', 'tenant-leak'])('does not accept the multi-hub %s non-fix', (change) => {
    const topology = multihubLessonTopology()
    topology.vwanHubs[0].routeTables![0].labels = ['shared']
    if (change === 'local-id') topology.vwanHubs[0].routeTables![0].labels = ['east-services']
    if (change === 'local-only') topology.vnets[1].vwanHubAttachment!.hubRouting!.labels = []
    if (change === 'source-default') topology.vnets[0].vwanHubAttachment!.hubRouting!.associatedTableId = 'defaultRouteTable'
    if (change === 'broken-operations') topology.vnets[3].vwanHubAttachment!.enabled = false
    if (change === 'tenant-leak') topology.vnets[2].vwanHubAttachment!.hubRouting!.labels = ['shared']
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: multihubLessonRequirements })
    expect(result.status).toBe('complete')
    expect(result.assessments.some((entry) => entry.outcome !== 'satisfied')).toBe(true)
    if (change === 'tenant-leak') expect(result.assessments[2].outcome).toBe('violated')
  })
  it.each(['unknown', 'remote-only', 'secured-custom'])('keeps multi-hub %s coverage explicitly unassessed', (change) => {
    const topology = multihubLessonTopology()
    topology.vwanHubs[0].routeTables![0].labels = ['shared']
    if (change === 'unknown') topology.vnets[2].vwanHubAttachment!.hubRouting!.status = 'unknown'
    if (change === 'secured-custom') topology.vwanHubs[0].routingIntent.private = true
    if (change === 'remote-only') {
      topology.vnets[1].vwanHubAttachment!.hubRouting!.propagatedTableIds = []
      topology.vnets[1].vwanHubAttachment!.hubRouting!.labels = ['remote-only']
      topology.vwanHubs[0].routeTables![0].labels = ['remote-only']
    }
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: multihubLessonRequirements })
    expect(result.status).toBe('not assessed')
    expect(result.assessments.some((entry) => entry.outcome === 'not assessed')).toBe(true)
    expect(result.assessments[2].outcome).toBe('not assessed')
  })
  it('qualifies independent ER/VPN preference, specificity, summary contributors and declared withdrawal', () => {
    const topology = hybridLessonTopology()
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: hybridLessonRequirements })
    expect(evaluate()).toMatchObject({ status: 'complete', errors: [], assessments: [
      { outcome: 'violated' }, { outcome: 'satisfied' }, { outcome: 'satisfied' }, { outcome: 'satisfied' }, { outcome: 'satisfied' },
    ] })
    topology.vpnConnections[0].enabled = true
    const both = simulateAzNet(topology)
    expect(both.warnings).toEqual([])
    expect(both.subnetTables.work.routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.28.20.0/24', active: true, nextHopResourceId: 'primary-er' }),
      expect.objectContaining({ prefix: '172.28.10.0/24', active: true, nextHopResourceId: 'backup-vpn' }),
    ]))
    expect(evaluate().assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    topology.erLinks.find((link) => link.id === 'branch-er')!.enabled = false
    const fallback = simulateAzNet(topology)
    expect(fallback.subnetTables.work.routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ prefix: '172.28.20.0/24', active: true, nextHopResourceId: 'backup-vpn' }),
    ]))
    expect(evaluate().assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    topology.vpnConnections[0].enabled = false
    expect(evaluate().assessments.slice(0, 3).every((entry) => entry.outcome === 'violated')).toBe(true)
  })
  it('validates every owned native scenario and all check/guidance scopes', () => {
    expect(validateCourse(scenarioBundle)).toEqual(scenarioBundle)
  })
  it.each(['foreign-vnet', 'wrong-hub', 'foreign-table', 'duplicate-vnet', 'wrong-return-guide'])('rejects multi-hub authoring with %s scope', (change) => {
    const bundle = structuredClone(scenarioBundle)
    const check = bundle.checks.find((entry) => entry.id === 'multihub-labels.repair-check')!
    if (check.kind !== 'hub-associations.configured') throw new Error('Association check required')
    if (change === 'foreign-vnet') check.params.associations[0].vnetId = 'not-owned'
    if (change === 'wrong-hub') check.params.associations[0].hubId = 'east-hub'
    if (change === 'foreign-table') check.params.associations[0].tableId = 'east-services'
    if (change === 'duplicate-vnet') check.params.associations.push(check.params.associations[0])
    if (change === 'wrong-return-guide') {
      const guide = bundle.guidance.find((entry) => entry.id === 'multihub-labels.return-guide')!
      if (guide.action !== 'hub-routes.open') throw new Error('Hub routes guidance required')
      guide.params = { ...guide.params, tableId: 'tenant-only' }
    }
    expect(() => validateCourse(bundle)).toThrow()
  })
  it.each(['foreign-connection', 'foreign-gateway', 'foreign-return', 'mismatched-return'])('rejects hybrid content with %s scope', (change) => {
    const bundle = structuredClone(scenarioBundle)
    const configuration = bundle.checks.find((check) => check.id === 'hybrid-preference.repair-check')!
    const observation = bundle.checks.find((check) => check.id === 'hybrid-preference.return')!
    if (configuration.kind !== 'connections.configured' || observation.kind !== 'control-routes.inspected'
      || !('siteId' in observation.params)) throw new Error('Hybrid checks required')
    if (change === 'foreign-connection') configuration.params.connections[0].connectionId = 'another-link'
    if (change === 'foreign-gateway') configuration.params.selectedRoutes[0].nextHopResourceId = 'another-gateway'
    if (change === 'foreign-return') observation.params.siteId = 'another-branch'
    if (change === 'mismatched-return') observation.params = { ...observation.params, prefix: '10.90.0.0/16' }
    expect(() => validateCourse(bundle)).toThrow()
  })
  it('does not confuse hybrid forward delivery, summary holes or a broken witness with a valid repair', () => {
    const topology = hybridLessonTopology()
    topology.vpnConnections[0].enabled = true
    const evaluate = () => executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology }, requirements: hybridLessonRequirements })
    topology.routeMaps!.push({ id: 'return-drop', name: 'Missing application return', siteId: 'hybrid-branch', rules: [
      { id: 'drop-application', prefixes: ['10.91.0.0/16'], match: 'equals', action: 'drop', summaryPrefixes: [], prepend: [], nextStep: 'terminate' },
      { id: 'permit-rest', prefixes: [], match: 'contains', action: 'permit', summaryPrefixes: [], prepend: [], nextStep: 'terminate' },
    ] })
    topology.sites[0].routeMapAssignments = [
      { connectionId: 'branch-er', outboundMapId: 'branch-er-summary', inboundMapId: 'return-drop' },
      { connectionId: 'branch-vpn', inboundMapId: 'return-drop' },
    ]
    const filtered = evaluate()
    expect(filtered.assessments[1].outcome).toBe('violated')
    expect(filtered.routingLimitations).toContainEqual(expect.objectContaining({
      code: 'SITE_ROUTE_MAP_FILTERED', completeness: 'complete',
    }))
    topology.sites[0].routeMapAssignments.forEach((assignment) => { delete assignment.inboundMapId })
    expect(evaluate().assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    topology.udrTables.push({ id: 'bad-repair', name: 'Broken Operations', disableBgpRoutePropagation: false, routes: [
      { id: 'drop-ops', name: 'Operations drop', prefix: '10.91.2.0/24', enabled: true, nextHopType: 'None' },
    ] })
    topology.vnets[1].subnets[0].routeTableId = 'bad-repair'
    expect(evaluate().assessments.map((entry) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'satisfied', 'violated', 'satisfied'])
    const flow = hybridLessonRequirements[1]
    if (flow.kind !== 'flow') throw new Error('Flow required')
    const hole = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: [{ ...flow, destinationAddress: '172.28.99.10' }] })
    expect(hole.assessments[0].outcome).toBe('not assessed')
  })
  it.each(Object.keys(scenarioTopologies))('qualifies the starter, real repair and witness for %s', (id) => {
    const starter = assess(id)
    expect(starter.errors).toEqual([])
    expect(starter.status).toBe('complete')
    expect(starter.assessments[0].outcome).toBe('violated')
    expect(starter.assessments.slice(1).every((entry) => entry.outcome === 'satisfied')).toBe(!['wan-isolation', 'ha-return-path'].includes(id))
    const result = assess(id, repaired(id))
    expect(result.errors).toEqual([])
    expect(result.status).toBe('complete')
    expect(result.assessments.map((entry) => entry.outcome)).toEqual(check(id).params.requirements.map(() => 'satisfied'))
  })
  it('rejects delivered bypasses and the wrong order even when both appliances appear', () => {
    const input = repaired('colocated-chain')
    const requirements = structuredClone(check('colocated-chain').params.requirements)
    const chain = requirements[0]
    if (chain.kind !== 'flow') throw new Error('Flow required')
    chain.applianceChain!.forward.reverse()
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: input, requirements })
    expect(result.assessments[0].outcome).toBe('violated')
    expect(result.assessments[0].evidence).toMatchObject({
      forward: { status: 'delivered', traversedApplianceIds: ['fw', 'sdwan'] },
      reverse: { status: 'delivered', traversedApplianceIds: ['sdwan', 'fw'] },
    })
    chain.applianceChain!.forward.reverse()
    chain.applianceChain!.reverse.reverse()
    expect(executePlatform({ contractVersion: 1, operation: 'evaluate', document: input, requirements }).assessments[0].outcome).toBe('violated')
  })
  it('grades HA symmetry, original packet/backend bindings and Operations independently', () => {
    const starter = assess('ha-return-path')
    expect(starter.assessments.map((entry) => entry.outcome)).toEqual(['violated', 'violated', 'satisfied'])
    expect(starter.assessments[0].evidence).toMatchObject({
      forward: { routing: 'reachable', tuple: { sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', sourcePort: 49152, destinationPort: 443 } },
      reply: { routing: 'reachable' }, haPorts: { symmetry: 'asymmetric', forward: [{
        loadBalancerId: 'transit-lb', frontendId: 'transit-vip', ruleId: 'transit-rule', poolId: 'transit-pool',
        selected: { workloadId: 'primary-vm', nicId: 'primary-nic', ipConfigurationId: 'primary-ip' },
      }] },
    })
    const input = repaired('ha-return-path')
    const result = assess('ha-return-path', input)
    expect(result.assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    expect(result.assessments[0].evidence).toMatchObject({ haPorts: { symmetry: 'symmetric' } })
    input.topology.udrTables[1].routes[0].nextHopIp = '10.80.1.4'
    expect(assess('ha-return-path', input).assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    input.topology.udrTables[0].routes[0].nextHopIp = '10.80.1.4'
    expect(assess('ha-return-path', input).assessments[0].outcome).not.toBe('satisfied')
    const brokenWitness = repaired('ha-return-path')
    brokenWitness.topology.udrTables[0].routes.push({ id: 'ops-drop', name: 'Invalid repair', prefix: '10.81.2.0/24', enabled: true, nextHopType: 'None' })
    expect(assess('ha-return-path', brokenWitness).assessments.map((entry) => entry.outcome)).toEqual(['satisfied', 'satisfied', 'violated'])
  })
  it('never awards HA success for unknown health, ownership or altered original addresses', () => {
    for (const change of [
      (input: ReturnType<typeof document>) => { input.topology.inventory!.loadBalancers![0].probes[0].health[0].status = 'unknown' },
      (input: ReturnType<typeof document>) => {
        input.topology.inventory!.nics[0].ipConfigurations[0].privateIp = '10.80.1.6'
        input.topology.vnets[0].appliances[0].privateIp = '10.80.1.6'
      },
      (input: ReturnType<typeof document>) => { input.topology.inventory!.nics[2].ipConfigurations[0].privateIp = '10.81.1.11' },
      (input: ReturnType<typeof document>) => { delete input.topology.inventory!.loadBalancers![0].rules[0].haPortsForwarding },
    ]) {
      const input = repaired('ha-return-path')
      change(input)
      const result = assess('ha-return-path', input)
      expect(result.errors).toEqual([])
      expect(result.assessments[0].outcome).not.toBe('satisfied')
      expect(result.assessments.at(-1)?.outcome).toBe('satisfied')
    }
  })
  it('preserves independent capstone faults and the pre-existing partner conversation', () => {
    const input = document('tiered-incident')
    input.topology.udrTables.find((table) => table.id === 'indirect-egress')!.routes[0].enabled = true
    const partial = assess('tiered-incident', input)
    expect(partial.assessments[0]).toMatchObject({ outcome: 'violated', evidence: { forward: { status: 'delivered' } } })
    expect(partial.assessments[1].outcome).toBe('satisfied')
    const returnOnly = document('tiered-incident')
    returnOnly.topology.udrTables.find((table) => table.id === 'inspection-onward')!.routes[1].nextHopIp = '10.21.3.4'
    expect(assess('tiered-incident', returnOnly).assessments[0].outcome).toBe('violated')
  })
  it('accepts a second supported gateway repair and refuses unknown chain owners', () => {
    const input = document('branch-advertisement')
    delete input.topology.vnets[0].subnets[0].routeTableId
    expect(assess('branch-advertisement', input).assessments.every((entry) => entry.outcome === 'satisfied')).toBe(true)
    const requirements = structuredClone(check('colocated-chain').params.requirements)
    const flow = requirements[0]
    if (flow.kind !== 'flow') throw new Error('Flow required')
    flow.applianceChain!.forward[0] = 'unowned'
    expect(executePlatform({ contractVersion: 1, operation: 'evaluate', document: repaired('colocated-chain'), requirements }).assessments[0].outcome).toBe('not assessed')
    flow.applianceChain!.forward = ['fw', 'fw']
    expect(() => validateRequest({ contractVersion: 1, operation: 'evaluate', document: repaired('colocated-chain'), requirements })).toThrow()
  })
  it('rejects malformed, deny and mixed-policy chains before evaluation', () => {
    const flow = check('colocated-chain').params.requirements[0]
    for (const patch of [
      { applianceChain: { forward: [], reverse: ['sdwan', 'fw'] } },
      { applianceChain: { forward: ['fw', 'sdwan'] } },
      { applianceChain: { forward: ['fw', 'sdwan'], reverse: ['fw', 'fw'] } },
      { expectation: 'deny' }, { requiredApplianceId: 'fw' }, { requiredFirewallHubId: 'wan' },
    ]) expect(() => validateRequest({ contractVersion: 1, operation: 'evaluate',
      document: repaired('colocated-chain'), requirements: [{ ...flow, ...patch }] })).toThrow()
    const unsupported = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'vwan', topology: hubFirewallTopology() },
      requirements: [{ ...flow, source: { kind: 'spoke', id: 'trusted-a' }, target: { kind: 'spoke', id: 'trusted-b' },
        sourceAddress: '10.10.0.4', destinationAddress: '10.20.0.4' }] })
    expect(unsupported.errors).toEqual([])
    expect(unsupported.status).toBe('not assessed')
    expect(unsupported.assessments).toHaveLength(1)
    expect(unsupported.assessments[0].outcome).toBe('not assessed')
  })
})
