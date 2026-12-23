import { expect, it } from 'vitest'
import { executePlatform } from '../platform/service'
import { simulateAzNet, lookupSubnetEffectiveRoute } from '../azure-net/engine'
import { parseAzNetJson } from '../azure-net/admission'
import { hybridCapstoneRequirements, hybridCapstoneTopology, hybridCapstoneExpected, hybridCapstoneScenarioId } from './hybrid-capstone-scenario'
import { curriculumV2Bundle } from './curriculum-v2'
import { curriculumV2Assessments } from './curriculum-v2-profile'
import { createCourseRunner, lessonHistory, orderedTasks, taskCompleted, type LearningWorkspace, type TaskCompletion } from './runner'
import { matchesConfiguration } from './configuration-check'
import { beltProgress, earnedAwards, recordCompletion } from './progress-ledger'
import { readPracticeWorkspace } from './practice-workspace'

it('qualifies the original SD-WAN/ER endpoints and ordered Firewall paths with the native engine', () => {
  for (const [exchange, forward, reverse] of [[false, false, false], [true, false, false], [true, true, false], [true, false, true], [true, true, true]]) {
    const topology = hybridCapstoneTopology(exchange, forward, reverse)
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: hybridCapstoneRequirements() })
    expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
    expect(result.errors).toEqual([])
    expect(result.assessments.map(assessment => assessment.outcome)).toEqual(Array(2).fill(exchange && forward && reverse ? 'satisfied' : 'violated'))
    const simulation = simulateAzNet(topology)
    expect(simulation.erLocationRibs['er-location'].some(route =>
      route.prefix === '172.22.1.0/24' && route.nextHopId === 'er-gateway')).toBe(exchange)
    if (exchange) {
      expect(lookupSubnetEffectiveRoute(simulation.subnetTables['sdwan-subnet'], '172.21.1.10'))
        .toMatchObject({ nextHopResourceId: forward ? 'azure-firewall' : 'er-gateway' })
      expect(lookupSubnetEffectiveRoute(simulation.subnetTables.gateway, '172.22.1.10'))
        .toMatchObject({ nextHopResourceId: reverse ? 'azure-firewall' : 'sdwan-edge' })
    }
  }
  for (const phase of ['none', 'forward', 'both'] as const) {
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate',
      document: { mode: 'full', topology: hybridCapstoneTopology(true, true, true) },
      requirements: hybridCapstoneRequirements(phase) })
    expect(result.assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(true)
  }
})

const lesson = curriculumV2Bundle.lessons.find(lesson => lesson.id === 'v2-handover')!
const completion = (task = lesson.tasks.at(-1)!): TaskCompletion => ({
  courseId: curriculumV2Bundle.course.id, contentVersion: 12, lessonId: lesson.id, lessonVersion: 1,
  lessonCompleted: task.id === lesson.tasks.at(-1)!.id, taskId: task.id, assessmentVersion: 1,
  checkId: task.checkId, awardId: task.awardId, points: task.points, title: { en: 'Historical handover', ja: '過去の引き継ぎ' },
  sessionId: 'historical', revision: 1, scope: 1, engineVersion: 'historical', completedAt: '2026-12-20T12:00:00Z',
})

it('preserves historical checkpoint and XP without crediting replacement assessments or repaying old awards', () => {
  const old = completion(), checkpoint = lesson.tasks.at(-1)!
  expect(lessonHistory(curriculumV2Bundle, [old], lesson)).toMatchObject({ completed: true, version: 1, status: 'updated' })
  expect(taskCompleted(curriculumV2Bundle, [old], checkpoint)).toBe(false)
  let ledger = recordCompletion({ version: 1, policyVersion: 1, completions: [] }, old)
  ledger = recordCompletion(ledger, { ...old, contentVersion: 13, lessonVersion: 2, assessmentVersion: 2 })
  expect(ledger.completions).toHaveLength(2)
  expect(earnedAwards(ledger, curriculumV2Bundle.course.id).reduce((sum, entry) => sum + entry.points, 0)).toBe(50)
  expect(lesson.tasks.every(task => !taskCompleted(curriculumV2Bundle, [old], task))).toBe(true)
  const legacy = { ...old }
  delete legacy.lessonVersion
  delete legacy.lessonCompleted
  expect(lessonHistory(curriculumV2Bundle, [legacy], lesson)).toMatchObject({ completed: true, status: 'legacy' })
  expect(taskCompleted(curriculumV2Bundle, [legacy], checkpoint)).toBe(false)
  const history = orderedTasks(curriculumV2Bundle)
    .filter(({ task }) => !['v2-handover.exchange', 'v2-handover.verify'].includes(task.id))
    .map(({ lesson, task }) => ({ ...completion(task), lessonId: lesson.id, lessonVersion: lesson.id === 'v2-handover' ? 1 : lesson.contentVersion,
      lessonCompleted: task.id === lesson.taskOrder.at(-1), assessmentVersion: lesson.id === 'v2-handover' ? 1 : task.assessmentVersion }))
  expect(beltProgress({ version: 1, policyVersion: 1, completions: history }, curriculumV2Bundle.course, curriculumV2Assessments))
    .toMatchObject({ points: 1680, belt: { id: 'black' } })
})

it('requires fresh original scoped route and both Flow observations, rejecting one-sided and stale repairs', async () => {
  const task = lesson.tasks.find(task => task.id.endsWith('.verify'))!
  const tasks = orderedTasks(curriculumV2Bundle), index = tasks.findIndex(entry => entry.task.id === task.id)
  const workspace: LearningWorkspace = { revision: 1, scope: 1, practice: { version: 1, active: true,
    returnProvider: 'azure-net', courseId: curriculumV2Bundle.course.id, scenarioId: hybridCapstoneScenarioId,
    document: { mode: 'full', topology: hybridCapstoneTopology(true, true, false) } } }
  const runner = createCourseRunner(curriculumV2Bundle, { workspace: () => workspace, changed: () => {},
    completions: tasks.slice(0, index).map(({ lesson, task }) => ({
      ...completion(task), lessonId: lesson.id, lessonVersion: lesson.contentVersion, lessonCompleted: false,
      contentVersion: 13, assessmentVersion: task.assessmentVersion,
    })), evaluate: async request => executePlatform(request) })
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('inspect')
  const stale = runner.getSnapshot()
  runner.observe({ ...stale.observation!, locationId: 'wrong-location' })
  for (const observation of stale.nativeObservations!) runner.observe(observation)
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('inspect')
  runner.observe(runner.getSnapshot().observation!)
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('requirements')
  workspace.practice.document.topology.udrTables[1].routes[0].enabled = true
  workspace.revision++
  runner.workspaceChanged()
  runner.observe(stale.observation!)
  for (const observation of stale.nativeObservations!) runner.observe(observation)
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('inspect')
  runner.observe(runner.getSnapshot().observation!)
  runner.observe(runner.getSnapshot().nativeObservations![0])
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('inspect')
  runner.observe(runner.getSnapshot().nativeObservations![1])
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('passed')
})

it('requires unrepaired route and Flow evidence before the first repair and keeps old drafts outside the new scope', async () => {
  const tasks = orderedTasks(curriculumV2Bundle), index = tasks.findIndex(entry => entry.lesson.id === lesson.id)
  const topology = hybridCapstoneTopology()
  topology.name = 'Saved historical edits'
  const oldDraft = { version: 1 as const, active: true, returnProvider: 'azure-net' as const,
    courseId: curriculumV2Bundle.course.id, scenarioId: 'v2-handover', lessonVersion: 1,
    document: { mode: 'full' as const, topology } }
  const raw = JSON.stringify(oldDraft)
  expect(await readPracticeWorkspace(raw)).toEqual(oldDraft)
  const workspace: LearningWorkspace = { revision: 1, scope: 1, practice: structuredClone(oldDraft) }
  const runner = createCourseRunner(curriculumV2Bundle, { workspace: () => workspace, changed: () => {},
    completions: tasks.slice(0, index).map(({ lesson, task }) => ({
      ...completion(task), lessonId: lesson.id, lessonVersion: lesson.contentVersion, lessonCompleted: false,
      contentVersion: 13, assessmentVersion: task.assessmentVersion,
    })), evaluate: async request => executePlatform(request) })
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('scope')
  expect(JSON.stringify(workspace.practice)).toBe(raw)
  workspace.practice.scenarioId = hybridCapstoneScenarioId
  runner.workspaceChanged()
  runner.observe(runner.getSnapshot().observation!)
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('inspect')
  for (const observation of runner.getSnapshot().nativeObservations!) runner.observe(observation)
  await runner.assess()
  expect(runner.getSnapshot().feedback).toBe('passed')
})

it('does not accept original-identity substitution or disabled route export as an integrated repair', () => {
  for (const damage of [
    (topology: ReturnType<typeof hybridCapstoneTopology>) => { topology.sites[0].prefixes = ['172.21.2.0/24'] },
    (topology: ReturnType<typeof hybridCapstoneTopology>) => { topology.vpnConnections[0].targetId = 'azure-firewall' },
    (topology: ReturnType<typeof hybridCapstoneTopology>) => { topology.vnets[0].routeServer!.branchToBranchTraffic = false },
  ]) {
    const topology = hybridCapstoneTopology(true, true, true)
    damage(topology)
    expect(matchesConfiguration(topology, hybridCapstoneExpected(true))).toBe(false)
    const result = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
      requirements: hybridCapstoneRequirements() })
    expect(result.assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(false)
  }
})
