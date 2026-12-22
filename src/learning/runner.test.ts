import { describe, expect, it, vi } from 'vitest'
import { executePlatform } from '../platform/service'
import type { PlatformDocument, PlatformRequest, PlatformResult } from '../platform/contract'
import { exampleCourse } from './course-examples'
import { scenarioAssessments, scenarioBundle } from './scenario-course'
import type { CourseBundle, CourseCheck } from './course-contract'
import type { AzSimulationResult } from '../azure-net/engine'
import { applyAzWanAction } from '../azure-net/wan-fabric'
import { applyAzRoutingIntentEdit } from '../azure-net/routing-intent'
import { requirementDescription } from './runner-content'
import { createCourseRunner, lessonCanBeStarted, lessonHistory, orderedTasks, type LearningWorkspace, type RunnerOptions, type TaskCompletion } from './runner'
import { createProgressLedger, guidedProgressKey } from './progress-ledger'
import { newBeltAchievement } from './belt-achievement'
import { achievedStages } from './belt-stages'
import { beltStages } from './legacy-belt-stages'
import { haLessonPacket, haLessonRequirements, haLessonTopology } from './ha-scenario'
import { hybridLessonRequirements, hybridLessonTopology } from './hybrid-scenario'
import { packetObservationKey } from './task-guidance'
import { curriculumV2Bundle } from './curriculum-v2'
import { curriculumV2Assessments } from './curriculum-v2-profile'
import { beltProgress, earnedAwards } from './progress-ledger'

function harness(overrides: Partial<RunnerOptions> = {}, course = exampleCourse) {
  const bundle = structuredClone(course)
  let live: LearningWorkspace | undefined
  const completed = vi.fn()
  const evaluate = vi.fn(async (request: PlatformRequest) => executePlatform(request))
  const runner = createCourseRunner(bundle, { workspace: () => live, changed: () => {}, evaluate, completed, ...overrides })
  const state = () => runner.getSnapshot()
  const load = (index = 0) => {
    live = { scope: (live?.scope ?? 0) + 1, revision: (live?.revision ?? 0) + 1, practice: {
      version: 1, active: true, returnProvider: 'azure-net', courseId: bundle.course.id,
      scenarioId: bundle.scenarios[index].id, document: structuredClone(bundle.scenarios[index].document),
    } }
    runner.workspaceChanged()
  }
  const edit = (change: (document: LearningWorkspace['practice']['document']) => void) => {
    change(live!.practice.document); live!.revision++; runner.workspaceChanged()
  }
  const pass = async (answer?: string) => {
    await runner.assess(answer)
    expect(state().feedback).toBe('passed')
    expect(runner.advance()).toBe(true)
  }
  const inspect = async () => { runner.observe(state().observation!); await pass() }
  const toObservation = async () => { load(); await pass(); await pass('no-connection') }
  const toPeering = async () => { await toObservation(); await inspect() }
  const peer = () => edit((document) => {
    document.topology.vnetPeerings.push({
      id: 'learner', name: 'Learner', vnetAId: 'b', vnetBId: 'a', enabled: true,
      aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
      bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
    })
  })
  const finishPeering = async () => {
    await toPeering(); peer(); await pass(); await inspect(); await pass(); await pass('not-transitive')
  }
  return { bundle, runner, state, load, edit, pass, inspect, toObservation, toPeering, peer, finishPeering,
    evaluate, completed, live: () => live }
}

function beforeTask(bundle: CourseBundle, taskId: string): TaskCompletion[] {
  const tasks = orderedTasks(bundle)
  return tasks.slice(0, tasks.findIndex(({ task }) => task.id === taskId)).map(({ task, lesson }) => ({
    courseId: bundle.course.id, contentVersion: bundle.course.contentVersion, lessonId: lesson.id, taskId: task.id,
    assessmentVersion: task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
    title: task.title, sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00Z',
  }))
}

function checkHarness(check: CourseCheck, document: PlatformDocument, count = 1) {
  const bundle = structuredClone(scenarioBundle)
  const lesson = bundle.lessons[0]
  lesson.tasks = lesson.tasks.slice(0, count)
  lesson.taskOrder = lesson.tasks.map((task) => task.id)
  bundle.course.lessonOrder = [lesson.id]
  bundle.checks = lesson.tasks.map((task) => ({ ...structuredClone(check), id: task.checkId }))
  bundle.scenarios[0].document = document
  return harness({}, bundle)
}

describe('evidence-gated course runner', () => {
  const observeNative = (h: ReturnType<typeof harness>) => {
    if (h.state().observation) h.runner.observe(h.state().observation!)
    for (const event of h.state().nativeObservations ?? []) h.runner.observe(event)
  }
  const failure = (h: ReturnType<typeof harness>, id?: string) => {
    const live = h.live()!
    live.failures = { revision: (live.failures?.revision ?? 0) + 1,
      domains: id ? [{ kind: 'er-location', id, name: id === 'location-a' ? 'Amsterdam' : 'London' }] : [] }
    h.runner.workspaceChanged()
  }
  const outageHarness = (lessonId: 'v2-er-locations' | 'v2-vpn-backup', overrides: Partial<RunnerOptions> = {}) => {
    const task = `${lessonId}.${lessonId === 'v2-er-locations' ? 'withdraw-warehouse-a' : 'withdraw-er'}`
    const h = harness({ completions: beforeTask(curriculumV2Bundle, task), ...overrides }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === lessonId))
    h.edit((document) => {
      if (lessonId === 'v2-er-locations') document.topology.erLinks.find((link) => link.id === 'warehouse-er-b')!.enabled = true
      else Object.assign(document.topology.vpnConnections[0], { enabled: true, bgpEnabled: true })
    })
    return h
  }
  it.each(['v2-er-locations', 'v2-vpn-backup'] as const)('requires exact native outage and fresh paired path evidence in %s without baseline mutation', async (id) => {
    const h = outageHarness(id)
    const baseline = structuredClone(h.live()!.practice.document)
    observeNative(h)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    failure(h, 'location-b')
    observeNative(h)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    failure(h, 'location-a')
    const [forward, reverse] = h.state().nativeObservations!
    h.runner.observe({ ...forward, prefix: 'wrong-endpoints' })
    h.runner.observe(reverse)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(forward)
    await h.runner.assess()
    expect(h.state().feedback).toBe('passed')
    expect(h.live()!.practice.document).toEqual(baseline)
    failure(h)
    expect(h.runner.advance()).toBe(false)
    failure(h, 'location-a')
    h.runner.observe(forward); h.runner.observe(reverse)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    observeNative(h)
    await h.pass()
    expect(h.completed).toHaveBeenCalledTimes(1)
    expect(h.live()!.practice.document).toEqual(baseline)
  })
  it('exposes only accepted current native tokens and clears them after fault, workspace, session, pause and task changes', async () => {
    const h = outageHarness('v2-er-locations')
    failure(h, 'location-a')
    const [forward, reverse] = h.state().nativeObservations!
    expect(h.state().nativeObservedTokens).toEqual([])
    h.runner.observe({ ...forward, prefix: 'wrong-path' })
    expect(h.state().nativeObservedTokens).toEqual([])
    h.runner.observe(forward)
    const accepted = h.state().nativeObservedTokens
    expect(accepted).toEqual([forward.token])
    h.runner.observe(reverse)
    expect(h.state().nativeObservedTokens).toEqual([forward.token, reverse.token])
    expect(accepted).toEqual([forward.token])
    failure(h, 'location-b')
    h.runner.observe(forward)
    expect(h.state().nativeObservedTokens).toEqual([])
    observeNative(h)
    h.edit(() => {})
    expect(h.state().nativeObservedTokens).toEqual([])
    observeNative(h)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-er-locations'))
    h.runner.observe(forward)
    expect(h.state().nativeObservedTokens).toEqual([])
    observeNative(h)
    h.runner.replaceProgress(beforeTask(curriculumV2Bundle, 'v2-er-locations.withdraw-warehouse-a'))
    h.runner.observe(reverse)
    expect(h.state().nativeObservedTokens).toEqual([])
    observeNative(h)
    h.runner.setAutomatic(true)
    h.runner.setAutomatic(false)
    expect(h.state().nativeObservedTokens).toEqual([])
    h.edit((document) => { document.topology.erLinks.find((link) => link.id === 'warehouse-er-b')!.enabled = true })
    failure(h, 'location-a')
    observeNative(h)
    await h.pass()
    expect(h.state().nativeObservedTokens).toEqual([])
  })
  it.each(['v2-er-locations', 'v2-vpn-backup'] as const)('rejects manual attachment withdrawal as a substitute for %s location failure', async (id) => {
    const h = outageHarness(id)
    failure(h, 'location-a')
    h.edit((document) => { document.topology.erLinks.find((link) => link.id === 'warehouse-er-a')!.enabled = false })
    observeNative(h)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.runner.advance()).toBe(false)
  })
  it.each(['v2-er-locations.withdraw-azure-a', 'v2-er-locations.inspect-survivor', 'v2-vpn-backup.inspect-backup'])(
    'rejects wrong or restored failure overlays for the independent outage inspection %s', async (task) => {
      const lessonId = task.split('.')[0]
      const h = harness({ completions: beforeTask(curriculumV2Bundle, task) }, curriculumV2Bundle)
      h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === lessonId))
      h.edit((document) => {
        if (lessonId === 'v2-er-locations') document.topology.erLinks.find((link) => link.id === 'warehouse-er-b')!.enabled = true
        else Object.assign(document.topology.vpnConnections[0], { enabled: true, bgpEnabled: true })
      })
      failure(h, 'location-b'); observeNative(h)
      await h.runner.assess()
      expect(h.state().feedback).toBe('requirements')
      failure(h, 'location-a'); observeNative(h)
      await h.runner.assess()
      expect(h.state().feedback).toBe('passed')
      failure(h)
      expect(h.runner.advance()).toBe(false)
      observeNative(h); await h.runner.assess()
      expect(h.state().feedback).toBe('requirements')
      expect(h.completed).not.toHaveBeenCalled()
    })
  it('rejects a late async outage evaluation after restoration and overlay loss on reload', async () => {
    let finish!: (result: PlatformResult) => void
    let request!: PlatformRequest
    const h = outageHarness('v2-er-locations', { evaluate: async (value) => {
      request = value
      return new Promise((resolve) => { finish = resolve })
    } })
    failure(h, 'location-a'); observeNative(h)
    const pending = h.runner.assess()
    expect(request.document.topology.erLocations.map((location) => location.id)).toEqual(['location-b'])
    failure(h)
    finish(executePlatform(request)); await pending
    expect(h.state().canContinue).toBe(false)
    expect(h.completed).not.toHaveBeenCalled()
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-er-locations'))
    expect(h.live()!.failures).toBeUndefined()
    expect(h.state().canContinue).toBe(false)
  })
  it('requires both native local path directions and the related route, not panel-open or wrong endpoints', async () => {
    const h = harness({}, curriculumV2Bundle)
    h.load()
    h.runner.observe(h.state().observation!)
    const [forward, reverse] = h.state().nativeObservations!
    h.runner.observe({ ...forward, prefix: 'other-path' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(forward)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(reverse)
    await h.pass()
    expect(h.state().completions[0].assessmentVersion).toBe(2)
  })
  it('binds exact diagnostic finding, native propagation repair and fresh clearance without badge-count credit', async () => {
    const h = harness({ completions: beforeTask(curriculumV2Bundle, 'v2-bgp.inspect-workload') }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-bgp'))
    h.edit((document) => { document.topology.vpnConnections[0].bgpEnabled = true })
    h.runner.observe(h.state().observation!)
    const diagnostic = h.state().nativeObservations![0]
    h.runner.observe({ ...diagnostic, prefix: 'bgp-suppressed:partner-work' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(diagnostic); await h.pass()
    const quiz = h.bundle.checks.find((check) => check.id === 'v2-bgp.diagnose.check')!
    if (quiz.kind !== 'quiz.answered') throw new Error('Diagnosis quiz required')
    await h.pass(quiz.params.correctChoiceId)
    const stale = h.state().nativeObservations![0]
    h.edit((document) => { document.topology.udrTables[0].disableBgpRoutePropagation = false })
    h.runner.observe(stale); await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    observeNative(h); await h.pass()
    expect(h.state().completions.at(-1)?.taskId).toBe('v2-bgp.propagate')
  })
  it('cannot award a pre-repaired diagnostic without an observed cause in this practice session', async () => {
    const h = harness({ completions: beforeTask(curriculumV2Bundle, 'v2-bgp.propagate') }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-bgp'))
    h.edit((document) => {
      document.topology.vpnConnections[0].bgpEnabled = true
      document.topology.udrTables[0].disableBgpRoutePropagation = false
    })
    observeNative(h); await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.runner.advance()).toBe(false)
  })
  it('records a newer challenge edition only after replaying all its tasks, then resumes the later challenge', async () => {
    const h = harness()
    await h.finishPeering()
    const original = structuredClone(h.state().completions)
    const lesson = h.bundle.lessons[0]
    expect(lessonHistory(h.bundle, original, lesson)).toMatchObject({ status: 'current', version: 1 })
    lesson.contentVersion = 2
    expect(lessonHistory(h.bundle, original, lesson)).toMatchObject({ status: 'updated', version: 1 })
    h.runner.replaceProgress(original)
    expect(h.state().taskId).toBe('override.load')
    h.runner.replayLesson(lesson.id)
    await h.toPeering()
    expect(lessonHistory(h.bundle, h.state().completions, lesson).status).toBe('updated')
    h.peer(); await h.pass(); await h.inspect(); await h.pass(); await h.pass('not-transitive')
    expect(h.state().taskId).toBe('override.load')
    expect(h.state().celebration?.points).toBe(0)
    expect(lessonHistory(h.bundle, h.state().completions, lesson)).toMatchObject({ status: 'current', version: 2 })
    expect(h.state().completions.slice(0, original.length)).toEqual(original)
    expect(earnedAwards({ version: 1, policyVersion: 1, completions: [...h.state().completions] }, h.bundle.course.id))
      .toEqual(original)
    h.runner.replayLesson(lesson.id)
    await h.finishPeering()
    expect(h.state().completions).toHaveLength(original.length * 2)
  })

  it('offers inserted challenges without interrupting returning progress and keeps first-time progression sequential', async () => {
    const old = harness()
    await old.finishPeering()
    const original = structuredClone([...old.state().completions])
    const bundle = structuredClone(old.bundle)
    bundle.course.contentVersion++
    const prior = bundle.lessons[0]
    const task = { ...prior.tasks[1], id: 'inserted.predict', awardId: 'inserted.predict.award' }
    const added: CourseBundle['lessons'][number] = { ...prior, id: 'inserted', introducedInVersion: bundle.course.contentVersion, taskOrder: [task.id], tasks: [task],
      prerequisites: [prior.id] }
    bundle.lessons.splice(1, 0, added)
    bundle.course.lessonOrder.splice(1, 0, added.id)
    const h = harness({ completions: original }, bundle)
    expect(h.state().taskId).toBe('override.load')
    expect(lessonCanBeStarted(bundle, original, added.id)).toBe(true)
    h.runner.replayLesson(added.id)
    expect(h.state().taskId).toBe(task.id)
    h.load()
    await h.pass('no-connection')
    expect(h.state().taskId).toBe('override.load')
    expect(h.state().completions.slice(0, original.length)).toEqual(original)
    expect(h.state().completions.at(-1)).toMatchObject({ lessonId: added.id, lessonVersion: 1, lessonCompleted: true })
    expect(lessonHistory(bundle, h.state().completions, added).status).toBe('current')
    h.runner.replayLesson(added.id)
    await h.pass('no-connection')
    expect(h.state().celebration?.points).toBe(0)
    expect(h.state().completions).toHaveLength(original.length + 1)

    const newCompletions = original.map((entry) => ({ ...entry, contentVersion: bundle.course.contentVersion }))
    const firstTime = harness({ completions: newCompletions }, bundle)
    expect(firstTime.state().taskId).toBe(task.id)
    expect(lessonCanBeStarted(bundle, newCompletions, 'route-override')).toBe(false)
    expect(lessonCanBeStarted(bundle, [], added.id)).toBe(false)
    firstTime.runner.replayLesson('route-override')
    expect(firstTime.state().replayLessonId).toBeUndefined()
    added.reassessmentPolicy = 'required'
    expect(harness({ completions: original }, bundle).state().taskId).toBe(task.id)
  })

  it('keeps C12 accessible after a historical C11 pass and offers optional updated replay without rewriting history', async () => {
    const added = new Set(['v2-segmentation.add-shared-service', 'v2-segmentation.inspect-shared-blue', 'v2-handover.exchange', 'v2-handover.verify'])
    const completions = orderedTasks(curriculumV2Bundle).filter(({ lesson, task }) => !lesson.introducedInVersion && !added.has(task.id)).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: 9, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: lesson.id === 'v2-segmentation' ? 1 : task.assessmentVersion,
      checkId: task.checkId, awardId: task.awardId, points: task.points, title: task.title,
      sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-12-17T12:00:00Z',
    }))
    const history = structuredClone(completions), ledger = { version: 1 as const, policyVersion: 1 as const, completions }
    expect(completions).toHaveLength(79)
    expect(beltProgress(ledger, curriculumV2Bundle.course, curriculumV2Assessments))
      .toMatchObject({ points: 1445, belt: { id: 'black' } })
    const h = harness({ completions: completions.filter((entry) => entry.lessonId !== 'v2-handover') }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-segmentation'))
    h.edit((document) => { document.topology.vnets[0].name = 'Retained practice edit' })
    const saved = structuredClone(h.live()!.practice)
    expect(h.state().taskId).toBe('v2-handover.inspect-source')
    expect(lessonHistory(h.bundle, completions, h.bundle.lessons.find((lesson) => lesson.id === 'v2-segmentation')!)).toMatchObject({ completed: true, status: 'legacy' })
    h.runner.replayLesson('v2-segmentation')
    expect(h.state().taskId).toBe('v2-segmentation.inspect-source')
    await h.inspect()
    expect(h.state().taskId).toBe('v2-segmentation.lookup-export')
    expect(h.state().celebration?.points).toBe(0)
    const revised = h.completed.mock.calls[0][0] as TaskCompletion
    expect(revised).toMatchObject({ taskId: 'v2-segmentation.inspect-source', assessmentVersion: 2,
      awardId: 'v2-segmentation.inspect-source.award', points: 10, lessonVersion: 2, lessonCompleted: false })
    expect(earnedAwards({ ...ledger, completions: [...completions, revised] }, curriculumV2Bundle.course.id)
      .reduce((sum, entry) => sum + entry.points, 0)).toBe(1445)
    expect(h.live()!.practice).toEqual(saved)
    expect(completions).toEqual(history)
  })

  it('identifies unexpected saved UDR tables only after a genuine current C04 inspection', async () => {
    const taskId = 'v2-secured-wan.inspect-unsecured'
    const h = harness({ completions: beforeTask(curriculumV2Bundle, taskId) }, curriculumV2Bundle)
    const scenario = h.bundle.scenarios.findIndex((entry) => entry.id === 'v2-secured-wan')
    const document = h.bundle.scenarios[scenario].document
    document.topology.udrTables.push({ id: 'unused-table', name: 'Unused saved table', disableBgpRoutePropagation: false, routes: [] })
    h.load(scenario)
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'inspect', explanation: undefined })
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    for (const language of ['en', 'ja'] as const) {
      expect(h.state().explanation?.[language]).toContain('Unused saved table (unused-table)')
    }
    expect(h.state().explanation?.en).toContain('Open the route-table library to remove them')
    expect(h.runner.advance()).toBe(false)
    expect(h.completed).not.toHaveBeenCalled()
  })

  it('recognizes C04 Partner evidence only for the fresh Workload scope with private intent still off', async () => {
    const taskId = 'v2-secured-wan.inspect-unsecured'
    const completions = beforeTask(curriculumV2Bundle, taskId)
    expect(completions).toHaveLength(21)
    expect(completions.reduce((sum, entry) => sum + entry.points, 0)).toBe(380)
    const h = harness({ completions }, curriculumV2Bundle)
    const scenario = h.bundle.scenarios.findIndex((entry) => entry.id === 'v2-secured-wan')
    h.load(scenario)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    const stale = h.state().observation!
    h.load(scenario)
    h.runner.observe(stale)
    h.runner.observe({ ...h.state().observation!, subnetId: 'app-ops' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('passed')
    h.edit((document) => {
      const before = structuredClone(document.topology)
      document.topology.vwanHubs[0].routingIntent.private = true
      applyAzRoutingIntentEdit(before, document.topology)
    })
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.completed).not.toHaveBeenCalled()
    h.load(scenario)
    await h.inspect()
    expect(h.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskId, points: 10 }))
  })

  it('requires both regional connections on the uniquely named same-WAN hub, without assuming generated hub identity', async () => {
    const taskId = 'v2-wan.connect-regional-spokes'
    const h = harness({ completions: beforeTask(curriculumV2Bundle, taskId) }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-wan'))
    h.edit((document) => {
      const topology = document.topology
      const commit = (mutate: (draft: typeof topology) => void) => { mutate(topology); return true }
      applyAzWanAction({ kind: 'add-hub', wanId: 'retail-wan' }, topology, commit, () => {}, () => {})
      const hub = topology.vwanHubs.at(-1)!
      Object.assign(hub, { id: 'learner-selected-regional-identity', name: 'Western regional hub', region: 'westeurope' })
      for (const vnetId of ['app', 'regional-app', 'regional-data']) applyAzWanAction({
        kind: 'attach-vnet', vnetId, hubId: vnetId === 'regional-data' ? hub.id : 'wan-hub',
      }, topology, commit, () => {}, () => {})
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      document.topology.vnets.find((vnet) => vnet.id === 'regional-app')!.vwanHubAttachment!.hubId = 'learner-selected-regional-identity'
      document.topology.vwanHubs.find((hub) => hub.name === 'Western regional hub')!.wanId = 'different-wan'
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      document.topology.vwanHubs.find((hub) => hub.name === 'Western regional hub')!.wanId = 'retail-wan'
    })
    await h.pass()
    expect(h.completed).toHaveBeenCalledOnce()
  })

  it('binds managed-connection observations to the original connection and live policy revision', async () => {
    const taskId = 'v2-secured-wan.inspect-publication'
    const h = harness({ completions: beforeTask(curriculumV2Bundle, taskId) }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-secured-wan'))
    h.edit((document) => {
      const before = structuredClone(document.topology)
      document.topology.vwanHubs[0].routingIntent.private = true
      applyAzRoutingIntentEdit(before, document.topology)
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    const stale = h.state().observation!
    h.edit((document) => {
      document.topology.vnets.find((vnet) => vnet.id === 'app')!.vwanHubAttachment!.hubRouting!.propagatedTableIds = ['defaultRouteTable']
    })
    h.runner.observe(stale)
    h.runner.observe({ ...h.state().observation!, vnetId: 'partner' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      document.topology.vnets.find((vnet) => vnet.id === 'app')!.vwanHubAttachment!.hubRouting!.propagatedTableIds = ['noneRouteTable']
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    await h.inspect()
  })

  it.each([
    ['v2-wan', 'attach-application', 'app', 1],
    ['v2-secured-wan', 'attach-service', 'shared', 2],
  ] as const)('rechecks %s connection onboarding without repeating XP or revoking belts', async (scenarioId, step, vnetId, oldVersion) => {
    const taskId = `${scenarioId}.${step}`
    const completions = orderedTasks(curriculumV2Bundle).filter(({ lesson, task }) => !lesson.introducedInVersion
      && !['v2-handover.exchange', 'v2-handover.verify'].includes(task.id)).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: 3, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: task.id === taskId ? oldVersion : task.assessmentVersion,
      checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00Z',
    }))
    const history = structuredClone(completions)
    expect(beltProgress({ version: 1, policyVersion: 1, completions }, curriculumV2Bundle.course, curriculumV2Assessments))
      .toMatchObject({ points: 1480, belt: { id: 'black' } })
    const h = harness({ completions }, curriculumV2Bundle)
    h.bundle.lessons.find((lesson) => lesson.id === scenarioId)!.reassessmentPolicy = 'required'
    h.runner.replaceProgress(completions)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === scenarioId))
    expect(h.state().taskId).toBe(taskId)
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => {
      const topology = document.topology, before = structuredClone(topology)
      if (scenarioId === 'v2-secured-wan') topology.vwanHubs[0].routingIntent.private = true
      applyAzWanAction({ kind: 'attach-vnet', vnetId, hubId: 'wan-hub' }, topology, (mutate) => {
        mutate(topology)
        applyAzRoutingIntentEdit(before, topology)
        return true
      }, () => {}, () => {})
    })
    await h.pass()
    expect(h.state().taskId).toBeUndefined()
    expect(h.state().celebration?.points).toBe(0)
    expect(h.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskId, assessmentVersion: oldVersion + 1 }))
    expect(completions).toEqual(history)
  })

  it.each([
    { course: curriculumV2Bundle, assessments: curriculumV2Assessments, taskId: 'v2-nva-ha.repair-return', scenarioId: 'v2-nva-ha' },
    { course: scenarioBundle, assessments: scenarioAssessments, taskId: 'ha-return-path.repair', scenarioId: 'ha-return-path' },
  ])('reassesses revised $taskId bindings without repeating awards or resetting conceptual checkpoints', async ({ course, assessments, taskId, scenarioId }) => {
    const completions = orderedTasks(course).map(({ task, lesson }) => ({
      courseId: course.course.id, contentVersion: course.course.contentVersion - 1, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: task.id === taskId ? 1 : task.assessmentVersion, checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'historical-ha', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-12-01T12:00:00Z',
    }))
    const before = beltProgress({ version: 1, policyVersion: 1, completions }, course.course, assessments)
    const h = harness({ completions }, course)
    h.bundle.lessons.find((lesson) => lesson.id === scenarioId)!.reassessmentPolicy = 'required'
    h.runner.replaceProgress(completions)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === scenarioId))
    expect(h.state().taskId).toBe(taskId)
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => {
      document.topology.udrTables.find((table) => table.id === 'remote-steering')!.routes[0].nextHopIp = '10.80.1.10'
    })
    await h.pass()
    expect(h.state().taskId).toBeUndefined()
    expect(h.state().celebration?.points).toBe(0)
    expect(h.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskId,
      assessmentVersion: orderedTasks(course).find(entry => entry.task.id === taskId)!.task.assessmentVersion }))
    expect(beltProgress({ version: 1, policyVersion: 1, completions: [...h.state().completions] }, course.course, assessments)).toEqual(before)
  })

  it('reopens historical C02 UDR assessments without repeating awards or completed checkpoints', async () => {
    const steps = ['summary', 'forward', 'return'].map((step) => `v2-firewall.${step}`)
    const completions = orderedTasks(curriculumV2Bundle).filter(({ lesson, task }) => !lesson.introducedInVersion
      && !['v2-handover.exchange', 'v2-handover.verify'].includes(task.id)).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: 3, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: steps.includes(task.id) ? 1 : task.assessmentVersion,
      checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00Z',
    }))
    const historical = structuredClone(completions)
    const h = harness({ completions }, curriculumV2Bundle)
    h.bundle.lessons.find((lesson) => lesson.id === 'v2-firewall')!.reassessmentPolicy = 'required'
    h.runner.replaceProgress(completions)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-firewall'))
    await h.runner.assess()
    expect(h.state()).toMatchObject({ taskId: steps[0], feedback: 'peering', canContinue: false })
    h.edit((document) => {
      const original = document.topology.vnetPeerings.find((peering) => peering.vnetBId === 'hub')!
      document.topology.vnetPeerings.push({ ...structuredClone(original), id: 'learner-hub', vnetAId: 'app' })
      for (const table of document.topology.udrTables) for (const route of table.routes) route.enabled = true
    })
    for (const taskId of steps) {
      expect(h.state().taskId).toBe(taskId)
      await h.pass()
      expect(h.state().celebration?.points).toBe(0)
    }
    expect(h.state().taskId).toBeUndefined()
    const revised = h.completed.mock.calls.map(([completion]) => completion as TaskCompletion)
    expect(revised.map((completion) => completion.taskId)).toEqual(steps)
    expect(earnedAwards({ version: 1, policyVersion: 1, completions: [...completions, ...revised] }, curriculumV2Bundle.course.id)
      .reduce((sum, entry) => sum + entry.points, 0)).toBe(1480)
    expect(completions).toEqual(historical)
  })

  it.each(['summary', 'forward', 'return'])('rechecks live C02 peering prerequisites during the %s UDR task', async (step) => {
    const h = harness({ completions: beforeTask(curriculumV2Bundle, `v2-firewall.${step}`) }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-firewall'))
    h.edit((document) => {
      for (const table of document.topology.udrTables) for (const route of table.routes) route.enabled = true
    })
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'peering', canContinue: false })
    expect(h.evaluate).not.toHaveBeenCalled()
    expect(h.completed).not.toHaveBeenCalled()
    h.edit((document) => {
      const original = document.topology.vnetPeerings.find((peering) => peering.vnetBId === 'hub')!
      document.topology.vnetPeerings.push({ ...structuredClone(original), id: 'learner-hub', vnetAId: 'hub', vnetBId: 'app' })
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('passed')
    h.edit((document) => {
      document.topology.vnetPeerings.find((peering) => peering.id === 'learner-hub')!.bToA.allowVirtualNetworkAccess = false
    })
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'peering', canContinue: false })
    expect(h.completed).not.toHaveBeenCalled()
  })

  it('requires C02 private-summary in Application’s table, not a matching route in Partner’s table', async () => {
    const h = harness({ completions: beforeTask(curriculumV2Bundle, 'v2-firewall.summary') }, curriculumV2Bundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-firewall'))
    h.edit((document) => {
      const original = document.topology.vnetPeerings.find((peering) => peering.vnetBId === 'hub')!
      document.topology.vnetPeerings.push({ ...structuredClone(original), id: 'learner-hub', vnetAId: 'app' })
    })
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'requirements', unmet: [], canContinue: false })
    expect(h.completed).not.toHaveBeenCalled()
    h.edit((document) => {
      const partner = document.topology.udrTables.find((table) => table.id === 'partner-policy')!
      const app = document.topology.udrTables.find((table) => table.id === 'app-policy')!
      partner.routes.push({ ...structuredClone(app.routes.find((route) => route.id === 'private-summary')!), enabled: true })
    })
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'requirements', unmet: [], canContinue: false })
    expect(h.evaluate).not.toHaveBeenCalled()
    expect(h.runner.advance()).toBe(false)
    expect(h.completed).not.toHaveBeenCalled()
    h.edit((document) => {
      document.topology.udrTables.find((table) => table.id === 'app-policy')!
        .routes.find((route) => route.id === 'private-summary')!.enabled = true
    })
    await h.pass()
    expect(h.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskId: 'v2-firewall.summary' }))
  })

  it.each([
    ['v2-peering.address', 'choice-a'], ['v2-peering.predict', 'choice-b'], ['v2-peering.checkpoint', 'choice-a'],
    ['v2-firewall.role', 'choice-b'], ['v2-firewall.predict-prefix', 'choice-a'], ['v2-firewall.checkpoint', 'choice-b'],
    ['v2-wan.transit', 'choice-a'], ['v2-secured-wan.placement', 'choice-b'], ['v2-secured-wan.checkpoint', 'choice-a'],
    ['v2-static-vpn.roles', 'choice-b'], ['v2-static-vpn.checkpoint', 'choice-a'], ['v2-bgp.diagnose', 'choice-b'],
    ['v2-bgp.checkpoint', 'choice-a'], ['v2-expressroute.architecture', 'choice-b'], ['v2-expressroute.checkpoint', 'choice-a'],
    ['v2-er-locations.checkpoint', 'choice-b'], ['v2-vpn-backup.checkpoint', 'choice-a'],
    ['v2-nva-ha.responsibilities', 'choice-b'], ['v2-nva-ha.predict-reply', 'choice-a'], ['v2-nva-ha.diagnose', 'choice-b'],
    ['v2-nva-ha.checkpoint', 'choice-a'], ['v2-segmentation.lookup-export', 'choice-b'],
    ['v2-segmentation.checkpoint', 'choice-a'],
  ])('grades the historical answer identity and current feedback for %s', async (taskId, originalCorrectId) => {
    const completions = beforeTask(curriculumV2Bundle, taskId).map((entry) => ({ ...entry, contentVersion: 2 }))
    const history = structuredClone(completions)
    const h = harness({ completions }, curriculumV2Bundle)
    const { lesson, task } = orderedTasks(h.bundle).find(({ task }) => task.id === taskId)!
    const check = h.bundle.checks.find((check) => check.id === task.checkId)!
    if (check.kind !== 'quiz.answered') throw new Error('Quiz required')
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === lesson.scenarioId))
    expect(h.state().taskId).toBe(taskId)
    expect(check.params.correctChoiceId).toBe(originalCorrectId)
    const wrong = check.params.choices.find((choice) => choice.id !== originalCorrectId)!
    await h.runner.assess(wrong.id)
    expect(h.state()).toMatchObject({ feedback: 'incorrect', explanation: wrong.feedback })
    expect(h.completed).not.toHaveBeenCalled()
    await h.runner.assess(originalCorrectId)
    expect(h.state()).toMatchObject({ feedback: 'passed',
      explanation: check.params.choices.find((choice) => choice.id === originalCorrectId)!.feedback })
    expect(h.runner.advance()).toBe(true)
    expect(h.completed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      taskId, assessmentVersion: task.assessmentVersion, awardId: task.awardId, points: task.points,
    }))
    expect(completions).toEqual(history)
  })

  it('retains the historical black belt and 1345 XP while leaving new tasks in completed lessons optional', () => {
    const newTasks = new Set(['inspect-local-spoke', 'create-regional-hub', 'connect-regional-spokes', 'inspect-regional-local',
      'inspect-cross-hub'].map((step) => `v2-wan.${step}`).concat(['v2-secured-wan.inspect-unsecured', 'v2-secured-wan.inspect-publication',
        'v2-segmentation.add-shared-service', 'v2-segmentation.inspect-shared-blue', 'v2-handover.exchange', 'v2-handover.verify']))
    const completions = orderedTasks(curriculumV2Bundle).filter(({ lesson, task }) => !lesson.introducedInVersion && !newTasks.has(task.id)).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: 4, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: task.id === 'v2-secured-wan.verify-original' ? 1 : task.assessmentVersion,
      checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00Z',
    }))
    const history = structuredClone(completions), h = harness({ completions }, curriculumV2Bundle)
    expect(h.state().taskId).toBeUndefined()
    expect(h.state().completions).toHaveLength(72)
    expect(beltProgress({ version: 1, policyVersion: 1, completions }, h.bundle.course, curriculumV2Assessments))
      .toMatchObject({ points: 1345, belt: { id: 'black' } })
    expect(h.completed).not.toHaveBeenCalled()
    expect(completions).toEqual(history)
  })

  it('requires the real peering chain and fresh Application inspection without revoking historical belts or re-awarding XP', async () => {
    const completions = orderedTasks(curriculumV2Bundle).filter(({ lesson, task }) => !lesson.introducedInVersion
      && !['v2-handover.exchange', 'v2-handover.verify'].includes(task.id)).map(({ task, lesson }) => ({
      courseId: curriculumV2Bundle.course.id, contentVersion: 1, lessonId: lesson.id, taskId: task.id,
      assessmentVersion: task.id === 'v2-peering.inspect-local' ? task.assessmentVersion : 1, checkId: task.checkId, awardId: task.awardId, points: task.points,
      title: task.title, sessionId: 'earlier', revision: 1, scope: 1, engineVersion: 'earlier', completedAt: '2026-11-18T12:00:00Z',
    }))
    const historical = structuredClone(completions)
    const ledger = { version: 1 as const, policyVersion: 1 as const, completions }
    expect(beltProgress(ledger, curriculumV2Bundle.course, curriculumV2Assessments))
      .toMatchObject({ points: 1480, belt: { id: 'black' } })
    const h = harness({ completions }, curriculumV2Bundle)
    h.bundle.lessons[0].reassessmentPolicy = 'required'
    h.runner.replaceProgress(completions)
    h.load()
    expect(h.state().taskId).toBe('v2-peering.connect')
    const flags = { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false }
    const peer = (a: string, b: string) => h.edit((document) => {
      document.topology.vnetPeerings.push({ id: `${a}-${b}`, name: 'Learner', vnetAId: a, vnetBId: b,
        enabled: true, aToB: { ...flags }, bToA: { ...flags } })
    })
    peer('app', 'partner')
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    const stale = h.state().observation!
    peer('partner', 'tenant')
    h.runner.observe(stale)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe({ ...h.state().observation!, vnetId: 'partner', subnetId: 'partner-work' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state()).toMatchObject({ feedback: 'passed' })
    expect(h.runner.advance()).toBe(true)
    expect(h.state().celebration?.points).toBe(0)
    const revised = h.completed.mock.calls[0][0] as TaskCompletion
    expect(revised).toMatchObject({ taskId: 'v2-peering.connect', assessmentVersion: 2, awardId: 'v2-peering.connect.award' })
    expect(earnedAwards({ ...ledger, completions: [...completions, revised] }, curriculumV2Bundle.course.id)
      .reduce((sum, entry) => sum + entry.points, 0)).toBe(1480)
    expect(completions).toEqual(historical)
  })
  it('requires fresh native inspection and satisfied model requirements for a verification task', async () => {
    const h = checkHarness({ id: 'inspected-verification', kind: 'routes.inspected', params: {
      vnetId: 'hybrid-app', subnetId: 'work', prefix: '172.28.0.0/16',
      requirements: [hybridLessonRequirements[0]],
    } }, { mode: 'full', topology: hybridLessonTopology() })
    h.load()
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    expect(h.evaluate).not.toHaveBeenCalled()
    h.runner.observe(h.state().observation!)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.completed).not.toHaveBeenCalled()
    h.edit((document) => {
      document.topology.vpnConnections[0].enabled = true
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(h.state().observation!)
    await h.pass()
  })
  it.each([
    { vnetId: 'hybrid-hub', gatewayId: 'primary-er', prefix: '172.28.0.0/16' },
    { locationId: 'hybrid-location', prefix: '172.28.0.0/16' },
  ])('requires the original native gateway/location and current revision for $prefix inspection ($gatewayId / $locationId)', async (params) => {
    const h = checkHarness({ id: 'native-control-check', kind: 'control-routes.inspected', params },
      { mode: 'full', topology: hybridLessonTopology() })
    h.load()
    const first = h.state().observation!
    h.runner.observe({ ...first, ...('gatewayId' in params ? { vnetId: 'another-vnet' } : { locationId: 'another-location' }) })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    expect(h.evaluate).not.toHaveBeenCalled()
    h.edit(() => {})
    h.runner.observe(first)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.runner.observe(h.state().observation!)
    await h.pass()
    expect(h.completed).toHaveBeenCalledOnce()
  })

  it('requires declarative fields on the original connection, not a passing unrelated flow or a replacement ID', async () => {
    const h = checkHarness({ id: 'native-config-check', kind: 'topology.configured', params: {
      expected: { vpnConnections: [{ id: 'branch-vpn', targetId: 'backup-vpn', enabled: true, bgpEnabled: true }] },
      requirements: [hybridLessonRequirements.find((entry) => entry.id === 'hybrid-operations')!],
    } }, { mode: 'full', topology: hybridLessonTopology() })
    h.load()
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.evaluate).not.toHaveBeenCalled()
    h.edit((document) => {
      document.topology.vpnConnections[0].enabled = true
      document.topology.vpnConnections[0].id = 'replacement'
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      document.topology.vpnConnections[0].id = 'branch-vpn'
    })
    await h.pass()
    expect(h.completed).toHaveBeenCalledOnce()
  })

  it('checks the native destination lookup as well as the exact preferred row when grading transport selection', async () => {
    const topology = hybridLessonTopology()
    topology.vpnConnections[0].enabled = true
    const h = checkHarness({ id: 'transport-selection-check', kind: 'topology.configured', params: {
      expected: { vpnConnections: [{ id: 'branch-vpn', enabled: true }] },
      selectedRoutes: [{ vnetId: 'hybrid-app', subnetId: 'work', prefix: '172.28.0.0/16',
        nextHopResourceId: 'primary-er', destinationAddress: '172.28.10.10' }],
      requirements: [hybridLessonRequirements.find((entry) => entry.id === 'hybrid-operations')!],
    } }, { mode: 'full', topology })
    h.load()
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.completed).not.toHaveBeenCalled()
    h.edit((document) => {
      document.topology.vpnConnections[0].advertisedPrefixes = ['172.28.0.0/16']
    })
    await h.pass()
  })

  it.each(['protocol', 'sourcePort', 'destinationPort', 'target', 'hypothetical-source'] as const)('rejects a native packet observation with the wrong %s and cannot reuse a prior trace', async (field) => {
    const topology = haLessonTopology()
    topology.udrTables[1].routes[0].nextHopIp = '10.80.1.10'
    const h = checkHarness({ id: 'native-packet-check', kind: 'packet.inspected', params: {
      vnetId: 'hub', packet: haLessonPacket, requirements: haLessonRequirements,
    } }, { mode: 'full', topology }, 2)
    h.load()
    const first = h.state().observation!
    const wrong: import('../packet-flow').PacketRequest = { ...haLessonPacket }
    if (field === 'protocol') wrong.protocol = 'udp'
    else if (field === 'hypothetical-source') wrong.source = { kind: 'subnet-host', owner: { kind: 'vnet', id: 'application' }, subnetId: 'work', address: '10.81.1.10' }
    else if (field === 'target') wrong.target = haLessonPacket.source
    else wrong[field]++
    h.runner.observe({ ...first, prefix: packetObservationKey(wrong) })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    expect(h.evaluate).not.toHaveBeenCalled()
    const { workloadId, nicId, ipConfigurationId } = haLessonPacket.source as Extract<typeof haLessonPacket.source, { kind: 'workload' }>
    h.runner.observe({ ...first, prefix: packetObservationKey({
      ...haLessonPacket, source: { ipConfigurationId, nicId, workloadId, kind: 'workload' },
    }) })
    await h.pass()
    h.runner.observe(first)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    expect(h.completed).toHaveBeenCalledOnce()
    h.runner.observe(h.state().observation!)
    await h.pass()
    expect(h.completed).toHaveBeenCalledTimes(2)
  })

  it.each(['saved', 'session', 'conflict'] as const)('celebrates only accepted upward belt awards, preserving the held debrief: %s', async (mode) => {
    vi.useFakeTimers()
    const ledger = { version: 1, policyVersion: 1, completions: beforeTask(exampleCourse, 'peering.explain') }
    const data = new Map([[guidedProgressKey, JSON.stringify(ledger)]])
    const store = createProgressLedger(() => ({
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => { if (mode === 'session') throw new Error('quota'); data.set(key, value) },
      removeItem: (key) => { data.delete(key) },
    }))
    if (mode === 'conflict') data.set(guidedProgressKey, 'preserve conflicting bytes')
    const h = harness({ completions: ledger.completions, completed: (completion) => store.record(completion, true) })
    try {
      expect(h.state().celebration).toBeUndefined()
      h.load(); h.runner.setAutomatic(true)
      await h.runner.assess('not-transitive')
      await vi.advanceTimersByTimeAsync(2000)
      expect(store.getSnapshot().status).toBe(mode)
      if (mode === 'conflict') {
        expect(h.state().celebration).toBeUndefined()
        expect(h.state().awaitingNext).toBe(false)
        expect(data.get(guidedProgressKey)).toBe('preserve conflicting bytes')
      } else {
        expect(h.state().celebration?.belt).toEqual({ courseId: exampleCourse.course.id, previousBeltId: 'white', beltId: 'yellow' })
        expect(h.state().awaitingNext).toBe(true)
        const accepted = store.backup(false)
        h.runner.dismissBelt(); h.runner.cancel()
        expect(h.state().celebration?.beltDismissed).toBe(true)
        expect(h.state().taskId).toBe('peering.explain')
        expect(h.state().awaitingNext).toBe(true)
        h.runner.review('peering.inspect')
        h.runner.review()
        expect(h.state().celebration?.beltDismissed).toBe(true)
        expect(store.backup(false)).toBe(accepted)
        expect(h.runner.advance()).toBe(true)
        expect(h.state().taskId).toBe('override.load')
      }
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it('does not celebrate restored, externally replaced or replayed historical achievements', async () => {
    const historical = beforeTask(exampleCourse, 'override.load')
    const h = harness({ completions: historical })
    expect(h.state().celebration).toBeUndefined()
    h.runner.replaceProgress(historical)
    expect(h.state().celebration).toBeUndefined()
    h.runner.replayLesson('direct-peering')
    await h.finishPeering()
    expect(h.completed).toHaveBeenCalledTimes(7)
    expect(h.state().celebration?.belt).toBeUndefined()
    expect(h.state().celebration?.points).toBe(0)
    expect(h.state().completions.slice(0, historical.length)).toEqual(historical)
    expect(lessonHistory(h.bundle, h.state().completions, h.bundle.lessons[0])).toMatchObject({ status: 'current', version: 1 })
  })

  it('summarizes every newly crossed stage when one missing checkpoint unlocks several historical XP thresholds', () => {
    const { lesson, task } = orderedTasks(curriculumV2Bundle).at(-1)!
    const all = beforeTask(curriculumV2Bundle, task.id)
    all.push({ ...all[0], lessonId: lesson.id, taskId: task.id, checkId: task.checkId, awardId: task.awardId, points: task.points })
    const before = all.filter((entry) => entry.taskId !== curriculumV2Assessments[0].taskId)
    const achievement = newBeltAchievement(curriculumV2Bundle, before, all)!
    expect(achievement).toMatchObject({ previousBeltId: 'white', beltId: 'black' })
    expect(achievedStages(achievement).map((stage) => stage.lessonIds)).toEqual(curriculumV2Bundle.course.lessonOrder
      .filter((id) => curriculumV2Bundle.lessons.find((lesson) => lesson.id === id)?.introducedInVersion === undefined).map((id) => [id]))
    expect(newBeltAchievement(curriculumV2Bundle, all, before)).toBeUndefined()
    expect(newBeltAchievement(curriculumV2Bundle, all, all)).toBeUndefined()
  })

  it.each([exampleCourse, scenarioBundle])('aligns authored stages with actual opening debriefs and existing terminal checkpoints: $course.id', (bundle) => {
    const stages = beltStages[bundle.course.id]
    const covered = stages.flatMap((stage) => stage.lessonIds)
    expect(covered).toEqual(bundle.course.lessonOrder.slice(0, bundle.course.id === scenarioBundle.course.id ? 8 : 6))
    expect(new Set(covered).size).toBe(covered.length)
    for (const [index, stage] of stages.entries()) {
      const first = bundle.lessons.find((lesson) => lesson.id === stage.lessonIds[0])!
      const last = bundle.lessons.find((lesson) => lesson.id === stage.lessonIds.at(-1))!
      expect(bundle.course.belts[index + 1].id).toBe(stage.beltId)
      expect(bundle.course.belts[index + 1].checkpointTaskIds.at(-1)).toBe(last.taskOrder.at(-1))
      const opening = first.tasks.find((task) => task.id === first.taskOrder[0])!.debrief!
      for (const language of ['en', 'ja'] as const) {
        expect(opening.paragraphs[0][language]).toContain(stage.introduction[language])
        expect(stage.topics.every((topic) => topic[language].length > 0)).toBe(true)
      }
    }
  })

  it.each([false, true])('grades stable quiz IDs and feedback after authored choice reversal: %s', async (reverse) => {
    const h = harness({ completions: beforeTask(exampleCourse, 'override.explain') })
    const check = h.bundle.checks.find((entry) => entry.id === 'explain-udr')!
    if (check.kind !== 'quiz.answered') throw new Error('Quiz required')
    if (reverse) check.params.choices.reverse()
    h.load(1)
    const wrong = check.params.choices.find((choice) => choice.id !== check.params.correctChoiceId)!
    await h.runner.assess(wrong.id)
    expect(h.state().feedback).toBe('incorrect')
    expect(h.state().explanation).toEqual(wrong.feedback)
    expect(h.completed).not.toHaveBeenCalled()
    await h.pass(check.params.correctChoiceId)
    expect(h.completed).toHaveBeenCalledOnce()
    expect(h.completed).toHaveBeenCalledWith(expect.objectContaining({ awardId: 'override.explain', assessmentVersion: 1, points: 25 }))
  })

  it('requires both hub peerings and enabled access, not just the first connection', async () => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'inspection-bypass.connect') }, scenarioBundle)
    h.load(1)
    const connect = (vnetAId: string) => h.edit((document) => {
      document.topology.vnetPeerings.push({ ...structuredClone(document.topology.vnetPeerings[0]), id: `learner-${vnetAId}`, vnetAId, vnetBId: 'hub' })
    })
    connect('a')
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    connect('b')
    await h.runner.assess()
    expect(h.state().feedback).toBe('passed')
    h.edit((document) => {
      document.topology.vnetPeerings[2].bToA.allowVirtualNetworkAccess = false
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.completed).not.toHaveBeenCalled()
  })

  it('requires enabled appliance UDRs on each owned subnet association before completing the introductory policy task', async () => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'inspection-bypass.summary') }, scenarioBundle)
    h.load(1)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      for (const table of document.topology.udrTables) table.routes.push({
        id: 'learner-summary', name: 'Private inspection', prefix: '10.0.0.0/8', nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true,
      })
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('passed')
    h.edit((document) => {
      delete document.topology.vnets[1].subnets[0].routeTableId
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.completed).not.toHaveBeenCalled()
  })

  it('automatically verifies and awards once, then waits for Next after each task including committed quizzes and exact inspections', async () => {
    vi.useFakeTimers()
    const h = harness()
    try {
      h.load()
      h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(h.state().canContinue).toBe(true)
      expect(h.completed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.completed).toHaveBeenCalledTimes(1)
      expect(h.state().celebration?.points).toBe(h.bundle.lessons[0].tasks[0].points)
      expect(h.state().awaitingNext).toBe(true)
      expect(h.state().taskId).toBe('peering.load')
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.state().taskId).toBe('peering.load')
      expect(h.runner.advance()).toBe(true)
      const quiz = h.state().taskId
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.state().taskId).toBe(quiz)
      await h.runner.assess('no-connection')
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.completed).toHaveBeenCalledTimes(2)
      expect(h.state().celebration?.explanation).toBeTruthy()
      expect(h.state().taskId).toBe(quiz)
      expect(h.runner.advance()).toBe(true)
      const observation = h.state().observation!
      h.runner.observe({ ...observation, subnetId: 'work-b' })
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(2)
      h.runner.observe(observation)
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(3)
      expect(h.state().taskId).toBe('peering.inspect-before')
      expect(h.state().awaitingNext).toBe(true)
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.completed).toHaveBeenCalledTimes(3)
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it('keeps an awarded teaching step across documentation-tab pauses, edits and historical review without reusing proof or awarding again', async () => {
    vi.useFakeTimers()
    const h = harness()
    try {
      h.load(); h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(2600)
      const celebration = h.state().celebration
      h.runner.setAutomatic(false)
      h.edit(() => {})
      h.runner.review('peering.load')
      expect(h.runner.advance()).toBe(false)
      h.runner.review()
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.state().celebration).toBe(celebration)
      expect(h.state().taskId).toBe('peering.load')
      expect(h.state().awaitingNext).toBe(true)
      expect(h.state().observation).toBeUndefined()
      expect(h.completed).toHaveBeenCalledTimes(1)
      expect(h.runner.advance()).toBe(true)
      expect(h.state().taskId).toBe('peering.predict')
      expect(h.state().awaitingNext).toBe(false)
      expect(h.state().canContinue).toBe(false)
      expect(h.completed).toHaveBeenCalledTimes(1)
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it('retains the final task explanation until Next before showing course completion', async () => {
    vi.useFakeTimers()
    const last = orderedTasks(exampleCourse).at(-1)!
    const h = harness({ completions: beforeTask(exampleCourse, last.task.id) })
    try {
      h.load(exampleCourse.scenarios.findIndex((entry) => entry.id === last.lesson.scenarioId))
      h.runner.setAutomatic(true)
      const check = exampleCourse.checks.find((entry) => entry.id === last.task.checkId)!
      if (check.kind !== 'quiz.answered') throw new Error('Final quiz expected')
      await h.runner.assess(check.params.correctChoiceId)
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.state().completions).toHaveLength(40)
      expect(h.state().taskId).toBe(last.task.id)
      expect(h.state().awaitingNext).toBe(true)
      expect(h.runner.advance()).toBe(true)
      expect(h.state().taskId).toBeUndefined()
      expect(h.completed).toHaveBeenCalledTimes(1)
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it('debounces native edits and rejects an automatic pass after undo, pause, or review', async () => {
    vi.useFakeTimers()
    const h = harness()
    try {
      await h.toPeering()
      h.runner.setAutomatic(true)
      h.peer()
      await vi.advanceTimersByTimeAsync(200)
      h.edit(() => {})
      await vi.advanceTimersByTimeAsync(300)
      expect(h.state().canContinue).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      expect(h.state().canContinue).toBe(true)
      const awards = h.completed.mock.calls.length
      h.edit((document) => { document.topology.vnetPeerings = [] })
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(awards)
      h.peer()
      await vi.advanceTimersByTimeAsync(500)
      h.runner.setAutomatic(false)
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(awards)
      h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(500)
      h.runner.review(h.bundle.lessons[0].tasks[0].id)
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(awards)
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it('does not spin on unassessed results or unlock when the award cannot be recorded', async () => {
    vi.useFakeTimers()
    const completed = vi.fn(() => false)
    const h = harness({ completed })
    try {
      h.load()
      h.evaluate.mockImplementation(async (request) => ({ ...executePlatform(request), status: 'not assessed' }))
      h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(8000)
      expect(h.evaluate).toHaveBeenCalledTimes(1)
      expect(completed).not.toHaveBeenCalled()
      h.evaluate.mockImplementation(async (request) => executePlatform(request))
      h.edit(() => {})
      await vi.advanceTimersByTimeAsync(8000)
      expect(h.state().feedback).toBe('progress')
      expect(completed).toHaveBeenCalledTimes(1)
      expect(h.state().completions).toHaveLength(0)
      expect(h.state().celebration).toBeUndefined()
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it.each(['TIME_LIMIT', 'WORKER_FAILURE', 'INVALID_WORKER_RESULT', 'INVALID_REQUEST_OR_TOPOLOGY'])(
    'exposes %s after an accepted C12 inspection without changing practice or awarding credit', async (code) => {
      const taskId = 'v2-handover.inspect-source'
      const h = harness({ completions: beforeTask(curriculumV2Bundle, taskId) }, curriculumV2Bundle)
      h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'v2-handover-ars-firewall'))
      const practice = structuredClone(h.live()!.practice)
      const completions = [...h.state().completions]
      h.evaluate.mockImplementationOnce(async (request) => ({
        ...executePlatform(request), status: code === 'INVALID_REQUEST_OR_TOPOLOGY' ? 'invalid' : 'not assessed',
        errors: [{ code, message: 'Verification failure detail' }],
      }))
      h.runner.observe(h.state().observation!)
      for (const observation of h.state().nativeObservations!) h.runner.observe(observation)
      await h.runner.assess()
      expect(h.state().feedback).toBe('unassessed')
      expect(h.state().explanation?.en).toContain(`${code}: Verification failure detail`)
      expect(h.state().explanation?.ja).toContain(`${code}: Verification failure detail`)
      expect(h.state().canContinue).toBe(false)
      expect(h.state().completions).toEqual(completions)
      expect(h.completed).not.toHaveBeenCalled()
      expect(h.live()!.practice).toEqual(practice)
      await h.runner.assess()
      expect(h.state().feedback).toBe('passed')
      expect(h.state().explanation).toBeUndefined()
      expect(h.runner.advance()).toBe(true)
      expect(h.state().completions).toHaveLength(completions.length + 1)
      expect(h.live()!.practice).toEqual(practice)
    })

  it('aborts pending automatic work on pause and ignores a late result on resume', async () => {
    vi.useFakeTimers()
    const h = harness()
    let finish!: (result: PlatformResult) => void
    try {
      h.load()
      h.evaluate.mockImplementationOnce(() => new Promise<PlatformResult>((resolve) => { finish = resolve }))
      h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(h.state().running).toBe(true)
      const request = h.evaluate.mock.calls[0][0]
      h.runner.setAutomatic(false)
      finish(executePlatform(request))
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.completed).not.toHaveBeenCalled()
      expect(h.state().canContinue).toBe(false)
      h.runner.setAutomatic(true)
      await vi.advanceTimersByTimeAsync(3000)
      expect(h.completed).toHaveBeenCalledTimes(1)
    } finally { h.runner.setAutomatic(false); vi.useRealTimers() }
  })

  it.each(['disabled', 'different-hub', 'different-table', 'unknown', 'removed'])('retains the original multi-hub tenant attachment and association: %s', async (change) => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'multihub-labels.repair') }, scenarioBundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'multihub-labels'))
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => {
      document.topology.vwanHubs[0].routeTables![0].labels = ['shared']
    })
    await h.runner.assess()
    expect(h.state().canContinue).toBe(true)
    h.evaluate.mockClear()
    h.edit((document) => {
      const tenant = document.topology.vnets[2]
      if (change === 'disabled') tenant.vwanHubAttachment!.enabled = false
      if (change === 'different-hub') tenant.vwanHubAttachment!.hubId = 'west-hub'
      if (change === 'different-table') tenant.vwanHubAttachment!.hubRouting!.associatedTableId = 'defaultRouteTable'
      if (change === 'unknown') tenant.vwanHubAttachment!.hubRouting!.status = 'unknown'
      if (change === 'removed') delete tenant.vwanHubAttachment
    })
    expect(h.runner.advance()).toBe(false)
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.state().canContinue).toBe(false)
    expect(h.evaluate).not.toHaveBeenCalled()
  })

  it('requires exact multi-hub table observations and fresh source/return evidence after task or revision changes', async () => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'multihub-labels.inspect') }, scenarioBundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'multihub-labels'))
    const original = h.state().observation!
    for (const change of [{ hubId: 'east-hub' }, { tableId: 'defaultRouteTable' }, { prefix: '10.101.0.0/16' }]) {
      h.runner.observe({ ...original, ...change })
      await h.runner.assess()
      expect(h.state().feedback).toBe('inspect')
    }
    await h.inspect()
    expect(h.state().taskId).toBe('multihub-labels.compare')
    h.runner.observe(original)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    const reply = h.state().observation!
    h.edit(() => {})
    h.runner.observe(reply)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    await h.inspect()
    expect(h.state().taskId).toBe('multihub-labels.diagnose')
  })

  it('requires original hybrid connection state and actual selected gateways in addition to shared outcomes', async () => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'hybrid-preference.repair') }, scenarioBundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'hybrid-preference'))
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => {
      document.topology.vpnConnections[0].enabled = true
    })
    h.evaluate.mockImplementation(async (request) => {
      const result = executePlatform(request)
      const simulation = result.simulation as AzSimulationResult
      simulation.subnetTables.work.routes.forEach((route) => {
        if (route.prefix === '172.28.20.0/24') route.nextHopResourceId = 'backup-vpn'
      })
      return result
    })
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    expect(h.state().feedback).toBe('requirements')
    h.evaluate.mockImplementation(async (request) => executePlatform(request))
    h.edit((document) => { document.topology.vpnConnections[0].bgpEnabled = false })
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => { document.topology.vpnConnections[0].bgpEnabled = true })
    await h.runner.assess()
    expect(h.state().canContinue).toBe(true)
    h.edit((document) => { document.topology.erLinks[1].enabled = false })
    expect(h.runner.advance()).toBe(false)
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    h.edit((document) => { document.topology.erLinks[1].enabled = true })
    await h.pass()
  })

  it('requires the exact independent branch observation and invalidates it on edits and task changes', async () => {
    const h = harness({ completions: beforeTask(scenarioBundle, 'hybrid-preference.return') }, scenarioBundle)
    h.load(h.bundle.scenarios.findIndex((scenario) => scenario.id === 'hybrid-preference'))
    const observation = h.state().observation!
    h.runner.observe({ ...observation, siteId: 'another-branch' })
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    h.edit(() => {})
    h.runner.observe(observation)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    await h.inspect()
    expect(h.state().taskId).toBe('hybrid-preference.explain')
  })
  it.each(['refused', 'throws'])('does not advance or reuse proof when completion recording %s', async (failure) => {
    let accepted = false
    const h = harness({ completed: () => {
      if (!accepted && failure === 'throws') throw new Error('Storage conflict')
      return accepted
    } })
    h.load()
    await h.runner.assess()
    expect(h.runner.advance()).toBe(false)
    expect(h.state()).toMatchObject({ taskId: 'peering.load', feedback: 'progress', canContinue: false, completions: [] })
    accepted = true
    expect(h.runner.advance()).toBe(false)
    await h.pass()
    expect(h.state().completions).toHaveLength(1)
    h.runner.replaceProgress([])
    expect(h.state()).toMatchObject({ taskId: 'peering.load', canContinue: false, completions: [] })
  })

  it('only advances after an explicit passing check on the matching protected practice canvas', async () => {
    const h = harness()
    expect(h.runner.advance()).toBe(false)
    await h.runner.assess()
    expect(h.state().feedback).toBe('scope')
    h.load(1)
    await h.runner.assess()
    expect(h.state().feedback).toBe('scope')
    h.load()
    await h.runner.assess()
    expect(h.state().completions).toHaveLength(0)
    expect(h.state().canContinue).toBe(true)
    h.runner.advance()
    expect(h.state().taskId).toBe('peering.predict')
    expect(h.completed).toHaveBeenCalledOnce()
    expect(h.completed.mock.calls[0][0]).toMatchObject({
      courseId: h.bundle.course.id, taskId: 'peering.load', awardId: 'peering.load',
      assessmentVersion: 1, points: 5, revision: h.live()!.revision, scope: h.live()!.scope,
    })
    expect(h.runner.advance()).toBe(false)
    h.runner.review('override.repair')
    expect(h.state().reviewId).toBeUndefined()
    h.runner.replayLesson('route-override')
    expect(h.state().taskId).toBe('peering.predict')
  })

  it('gives answer-specific retry feedback, without awarding wrong or missing quiz answers', async () => {
    const h = harness(); h.load(); await h.pass()
    await h.runner.assess()
    expect(h.state().feedback).toBe('answer')
    await h.runner.assess('same-region')
    expect(h.state().feedback).toBe('incorrect')
    expect(h.state().explanation?.en).toContain('does not establish')
    expect(h.state().canContinue).toBe(false)
    expect(h.completed).toHaveBeenCalledTimes(1)
    await h.pass('no-connection')
    expect(h.state().taskId).toBe('peering.inspect-before')
  })

  it('requires exact task/revision-scoped observation rather than assistance or an earlier inspection', async () => {
    const h = harness(); await h.toObservation()
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    const old = { ...h.state().observation! }
    for (const wrong of [{ ...old, subnetId: 'work-b' }, { ...old, prefix: '0.0.0.0/0' }, { ...old, token: 'old-task' }]) {
      h.runner.observe(wrong)
      await h.runner.assess()
      expect(h.state().canContinue).toBe(false)
    }
    h.edit((document) => { document.topology.name = 'Edited network' })
    h.runner.observe(old)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    await h.inspect()
    h.peer(); await h.pass()
    expect(h.state().taskId).toBe('peering.inspect-after')
    h.runner.observe(old)
    await h.runner.assess()
    expect(h.state().feedback).toBe('inspect')
    await h.inspect()
    expect(h.state().taskId).toBe('peering.verify')
  })

  it('checks the exact direct peering in either orientation, both access flags and shared-engine outcome', async () => {
    const h = harness(); await h.toPeering()
    await h.runner.assess()
    expect(h.state().feedback).toBe('peering')
    h.peer()
    h.edit((document) => { document.topology.vnetPeerings[0].bToA.allowVirtualNetworkAccess = false })
    await h.runner.assess()
    expect(h.state().feedback).toBe('peering')
    h.edit((document) => {
      document.topology.vnetPeerings[0].bToA.allowVirtualNetworkAccess = true
      document.topology.udrTables.push({ id: 'block', name: 'Block', disableBgpRoutePropagation: false, routes: [
        { id: 'drop', name: 'Drop', prefix: '10.2.0.0/16', nextHopType: 'None', enabled: true },
      ] })
      document.topology.vnets[0].subnets[0].routeTableId = 'block'
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    expect(h.state().unmet).toContain('direct-flow')
    h.edit((document) => { document.topology.udrTables[0].routes[0].enabled = false })
    await h.pass()
  })

  it.each(['disable-route', 'remove-association'])('completes the original lessons and unlocks the next incident with supported repair %s', async (repair) => {
    const h = harness(); await h.finishPeering()
    expect(h.state().taskId).toBe('override.load')
    await h.runner.assess()
    expect(h.state().feedback).toBe('scope')
    h.load(1); await h.pass(); await h.inspect()
    await h.runner.assess()
    expect(h.state().feedback).toBe('requirements')
    h.edit((document) => {
      if (repair === 'disable-route') document.topology.udrTables[0].routes[0].enabled = false
      else delete document.topology.vnets[0].subnets[0].routeTableId
    })
    await h.pass(); await h.pass('same-prefix')
    expect(h.state().taskId).toBe('prefix.load')
    expect(h.state().completions).toHaveLength(11)
    expect(h.completed).toHaveBeenCalledTimes(11)
  })

  it('invalidates an already passing candidate after edits, undo, reset or suspension', async () => {
    const h = harness(); h.load()
    await h.runner.assess()
    h.edit(() => {})
    expect(h.state().feedback).toBe('stale')
    expect(h.runner.advance()).toBe(false)
    await h.runner.assess()
    h.runner.cancel()
    expect(h.runner.advance()).toBe(false)
    await h.runner.assess()
    h.load()
    expect(h.runner.advance()).toBe(false)
    expect(h.completed).not.toHaveBeenCalled()
  })

  it.each(['edit', 'pause', 'replay', 'scope', 'assessment-version', 'content-version'])('discards delayed worker success after %s', async (change) => {
    let finish!: (result: PlatformResult) => void
    let captured!: PlatformRequest
    let signal!: AbortSignal
    const h = harness({ evaluate: (request, incoming) => {
      captured = request; signal = incoming
      return new Promise((resolve) => { finish = resolve })
    } })
    h.load()
    const pending = h.runner.assess()
    expect(h.state().running).toBe(true)
    if (change === 'edit') h.edit(() => {})
    if (change === 'pause') h.runner.cancel()
    if (change === 'replay') h.runner.replayLesson('direct-peering')
    if (change === 'scope') h.live()!.scope++
    if (change === 'assessment-version') h.bundle.lessons[0].tasks[0].assessmentVersion++
    if (change === 'content-version') h.bundle.course.contentVersion++
    if (['edit', 'pause', 'replay'].includes(change)) expect(signal.aborted).toBe(true)
    finish(executePlatform(captured))
    await pending
    expect(h.state().running).toBe(false)
    expect(h.state().canContinue).toBe(false)
    expect(h.state().completions).toHaveLength(0)
  })

  it.each(['not assessed', 'invalid', 'missing', 'unknown', 'duplicate', 'throw'])('never converts %s evidence to a pass', async (failure) => {
    const h = harness(); await h.toPeering(); h.peer()
    h.evaluate.mockImplementation(async (request) => {
      const result = executePlatform(request)
      if (failure === 'throw') throw new Error('worker stopped')
      if (failure === 'not assessed' || failure === 'invalid') result.status = failure
      if (failure === 'missing') result.assessments.pop()
      if (failure === 'duplicate') result.assessments[1] = result.assessments[0]
      if (failure === 'unknown') result.assessments[0].outcome = 'not assessed'
      return result
    })
    await h.runner.assess()
    expect(h.state().feedback).toBe('unassessed')
    if (failure === 'throw') expect(h.state().explanation?.en).toContain('worker stopped')
    expect(h.state().canContinue).toBe(false)
    expect(h.state().taskId).toBe('peering.connect')
  })

  it('keeps historical completion separate from current configuration, review and replay', async () => {
    const h = harness(); await h.finishPeering()
    const history = h.state().completions
    h.runner.review('peering.connect')
    expect(h.state().reviewId).toBe('peering.connect')
    h.edit((document) => { document.topology.vnetPeerings = [] })
    await h.runner.assess()
    expect(h.state().canContinue).toBe(false)
    expect(h.state().completions).toEqual(history)
    h.runner.replayLesson('direct-peering')
    expect(h.state().taskId).toBe('peering.load')
    h.load(); await h.pass(); await h.pass('no-connection'); await h.inspect(); h.peer()
    await h.pass(); await h.inspect(); await h.pass(); await h.pass('not-transitive')
    expect(h.state().taskId).toBe('override.load')
    expect(h.completed).toHaveBeenCalledTimes(7)
    expect(h.state().completions).toEqual(history)
  })

  it('resumes stable identities after reordering, but requires inserted and revised tasks without granting legacy credit', async () => {
    const h = harness(); h.load(); await h.pass(); await h.pass('no-connection')
    const completions = [...h.state().completions]
    const resume = () => createCourseRunner(h.bundle, { workspace: h.live, changed: () => {}, evaluate: h.evaluate, completions }).getSnapshot()
    h.bundle.lessons[0].taskOrder.splice(1, 2, 'peering.inspect-before', 'peering.predict')
    expect(resume().taskId).toBe('peering.inspect-before')
    const inserted = { ...h.bundle.lessons[0].tasks[1], id: 'peering.new-question', awardId: 'peering.new-question' }
    h.bundle.lessons[0].tasks.push(inserted)
    h.bundle.lessons[0].taskOrder.splice(1, 0, inserted.id)
    expect(resume().taskId).toBe(inserted.id)
    h.bundle.lessons[0].tasks[0].assessmentVersion++
    expect(resume().taskId).toBe('peering.load')
    expect(completions).toHaveLength(2)
    expect(orderedTasks(h.bundle)).toHaveLength(orderedTasks(exampleCourse).length + 1)
    expect(createCourseRunner(h.bundle, {
      workspace: h.live, changed: () => {}, evaluate: h.evaluate, completions: [] as TaskCompletion[],
    }).getSnapshot().taskId).toBe('peering.load')
  })
})

describe('learner-facing unmet flow conditions', () => {
  const flow = {
    id: 'inspected-pair', kind: 'flow' as const,
    source: { kind: 'subnet' as const, vnetId: 'a', subnetId: 'work-a' },
    target: { kind: 'subnet' as const, vnetId: 'b', subnetId: 'work-b' },
    sourceAddress: '10.1.1.4', destinationAddress: '10.2.1.4', expectation: 'allow' as const,
  }
  it.each([{ requiredApplianceId: 'vhub-fw:wan' }, { requiredFirewallHubId: 'wan' }])('explains both-direction inspection for %o without exposing engine IDs', (waypoint) => {
    const description = requirementDescription({ ...flow, ...waypoint })
    expect(description.en).toContain('Both directions must also traverse the required inspection waypoint.')
    expect(description.ja).toContain('往路と復路の両方が、指定された検査の通過点も経由する必要があります。')
    expect(description.en).not.toContain('vhub-fw:')
    expect(description.ja).not.toContain('vhub-fw:')
  })

  it('does not imply an inspection condition for ordinary allow/deny or exact-route checks', () => {
    const allow = requirementDescription(flow)
    const deny = requirementDescription({ ...flow, expectation: 'deny' })
    expect(allow.en).toContain('allow traffic')
    expect(deny.en).toContain('demonstrate the requested block')
    const route = requirementDescription({ id: 'route', kind: 'route', table: 'wan', prefix: '10.2.0.0/16', expectation: 'present' })
    for (const description of [allow, deny, route]) {
      expect(description.en).not.toContain('inspection waypoint')
      expect(description.ja).not.toContain('検査の通過点')
    }
  })
})
