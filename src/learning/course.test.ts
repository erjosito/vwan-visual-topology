import { describe, expect, it } from 'vitest'
import { executePlatform } from '../platform/service'
import type { CourseBundle, CourseCheck } from './course-contract'
import { exampleCourse } from './course-examples'
import { scenarioBundle } from './scenario-course'
import { curriculumV2Bundle } from './curriculum-v2'
import { teachCourse } from './course-teaching'
import { courseOutline } from './course-outline'
import { validateCourse } from './course-validation'
import { renderQuizReview } from './quiz-review'

function outcome(bundle: CourseBundle, lessonIndex: number) {
  const lesson = bundle.lessons[lessonIndex]
  const document = bundle.scenarios.find((scenario) => scenario.id === lesson.scenarioId)!.document
  const checkId = lesson.tasks.find((task) => bundle.checks.find((check) =>
    check.id === task.checkId)?.kind === 'requirements.satisfied')!.checkId
  const check = bundle.checks.find((check) => check.id === checkId)! as Extract<CourseCheck, { kind: 'requirements.satisfied' }>
  return executePlatform({ contractVersion: 1, operation: 'evaluate', document, requirements: check.params.requirements })
}

describe('declarative guided course content', () => {
  it('rejects future chapter introduction versions without making legacy metadata mandatory', () => {
    const bundle = structuredClone(curriculumV2Bundle)
    bundle.lessons[0].introducedInVersion = bundle.course.contentVersion + 1
    expect(() => validateCourse(bundle)).toThrow(/future introduction version/)
    bundle.lessons[0].introducedInVersion = bundle.course.contentVersion
    expect(() => validateCourse(bundle)).not.toThrow()
    delete bundle.lessons[0].introducedInVersion
    expect(() => validateCourse(bundle)).not.toThrow()
  })

  it.each(['endpoint', 'address', 'return-owner', 'return-prefix'])('rejects an invalid native evidence scope: %s', (mutation) => {
    const bundle = structuredClone(curriculumV2Bundle)
    const check = bundle.checks.find((entry) => 'path' in entry.params && entry.params.path)!
    if (!('path' in check.params) || !check.params.path) throw new Error('Expected native path')
    if (mutation === 'endpoint') check.params.path.destinationKey = 'subnet:missing:missing'
    else if (mutation === 'address') check.params.path.sourceAddress = '203.0.113.10'
    else check.params.returnRoute = { siteId: mutation === 'return-owner' ? 'missing' : 'warehouse',
      prefix: mutation === 'return-prefix' ? 'not-a-prefix' : '10.21.0.0/16' }
    expect(() => validateCourse(bundle)).toThrow(/owned native path|supplemental return-route/)
  })

  it('exports every shipped EN/JA quiz with scenario facts and answer-separated feedback without mutating courses', () => {
    const bundles = [exampleCourse, scenarioBundle, curriculumV2Bundle]
    const before = structuredClone(bundles)
    const html = renderQuizReview(bundles, 'review-revision')
    let count = 0
    for (const bundle of bundles) for (const lesson of bundle.lessons) {
      expect(html).toContain(lesson.context!.en.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'))
      for (const task of lesson.tasks) {
        const check = bundle.checks.find((entry) => entry.id === task.checkId)!
        if (check.kind !== 'quiz.answered') continue
        count += 2
        for (const language of ['en', 'ja']) {
          expect(html).toContain(`id="${bundle.course.id}-${language}-${task.id}"`)
        }
      }
    }
    expect(html.match(/data-quiz=/g)).toHaveLength(count)
    expect(html.match(/<details class="answer">/g)).toHaveLength(count)
    expect(html).not.toMatch(/<script|<form|<iframe|<details[^>]*\bopen\b|localStorage|sessionStorage/)
    expect(bundles).toEqual(before)
  })

  it('keeps mnemonic answer IDs and explanations inside the closed reveal and escapes authored HTML', () => {
    const bundle = structuredClone(exampleCourse)
    const check = bundle.checks.find((entry) => entry.kind === 'quiz.answered')!
    if (check.kind !== 'quiz.answered') throw new Error('Expected quiz')
    check.params.question.en = '<script>alert("review")</script>'
    if (check.params.correctChoiceId === check.params.choices[0].id) check.params.correctChoiceId = 'mnemonic-answer'
    check.params.choices[0].id = 'mnemonic-answer'
    check.params.choices[0].feedback.en = 'Answer-specific explanation'
    const html = renderQuizReview([bundle], 'revision')
    const quiz = html.split('data-quiz=')[1].split('</details>')[0]
    const [blind, reveal] = quiz.split('<details class="answer">')
    expect(blind).not.toContain('mnemonic-answer')
    expect(blind).not.toContain('Answer-specific explanation')
    expect(reveal).toContain('mnemonic-answer')
    expect(reveal).toContain('Answer-specific explanation')
    expect(html).toContain('&lt;script&gt;alert(&quot;review&quot;)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('requires explicit connection saving only for connection-editing tasks, not quizzes or immediate edits', () => {
    for (const lesson of curriculumV2Bundle.lessons) for (const task of lesson.tasks) {
      const check = curriculumV2Bundle.checks.find((check) => check.id === task.checkId)!
      const editsConnection = check.kind === 'topology.configured' && task.guidanceIds.some((id) =>
        curriculumV2Bundle.guidance.find((cue) => cue.id === id)!.action === 'connection.configure')
      expect(task.instruction.en.includes('Save connection routing'), task.id).toBe(editsConnection)
      expect(task.instruction.ja.includes('接続のルーティングを保存'), task.id).toBe(editsConnection)
    }
  })

  it.each([exampleCourse, scenarioBundle, curriculumV2Bundle])('uses explicit Azure resource types in $course.id learner prose', (bundle) => {
    const prose = [
      ...bundle.guidance.map((cue) => cue.instruction),
      ...bundle.lessons.flatMap((lesson) => [
        lesson.context,
        ...lesson.tasks.flatMap((task) => [task.instruction, ...task.hints, ...(task.debrief?.paragraphs ?? [])]),
      ]),
      ...bundle.checks.flatMap((check) => check.kind === 'quiz.answered'
        ? [check.params.question, ...check.params.choices.flatMap((choice) => [choice.text, choice.feedback])] : []),
    ]
    for (const language of ['en', 'ja'] as const) {
      const text = prose.map((entry) => entry?.[language]).join('\n')
      expect(text).not.toContain(language === 'en' ? 'routing policy attached' : '関連付いたルーティング ポリシーを開く')
      for (const line of text.split('\n').filter((line) => /(?:app|partner) inspection policy/.test(line))) {
        expect(line).toContain(language === 'en' ? 'route table' : 'ルート テーブル')
      }
      for (const { document } of bundle.scenarios) {
        for (const vnet of document.topology.vnets) for (const subnet of vnet.subnets) {
          for (const owner of [vnet.name, vnet.id]) for (const child of [subnet.name, subnet.id]) {
            for (const scope of [`${owner} / ${child}`, `${owner}/${child}`]) {
              expect(text.includes(scope), `${language}: ${scope}`).toBe(false)
            }
          }
        }
      }
    }
  })

  it.each([exampleCourse, scenarioBundle])('provides scenario context, native route instructions and bilingual teaching for every published task in $course.id', (bundle) => {
    expect(() => validateCourse(bundle)).not.toThrow()
    for (const lesson of bundle.lessons) for (const task of lesson.tasks) {
      expect(lesson.context?.en).toBeTruthy()
      expect(lesson.context?.ja).toBeTruthy()
      expect(task.instruction.en).not.toContain('Record the inspection')
      const check = bundle.checks.find((entry) => entry.id === task.checkId)!
      if (check.kind === 'routes.inspected') expect(task.instruction.en).toContain('Effective routes')
      expect(task.debrief?.paragraphs.every((paragraph) => paragraph.en && paragraph.ja)).toBe(true)
      expect(task.debrief?.references.every((reference) => new URL(reference.url).hostname === 'learn.microsoft.com' && new URL(reference.url).hash)).toBe(true)
    }
  })

  it('admits complete representative lessons without grading unsupported starters as valid content', () => {
    expect(validateCourse(exampleCourse)).toEqual(exampleCourse)
    for (const index of [0, 1]) {
      const result = outcome(exampleCourse, index)
      expect(result.status).toBe('complete')
      expect(result.assessments.some((assessment) => assessment.outcome === 'violated')).toBe(true)
      expect(result.assessments.some((assessment) => assessment.outcome === 'not assessed')).toBe(false)
    }
  })

  it('grounds the peering lesson in exact-route and bidirectional shared-engine evidence', () => {
    const bundle = structuredClone(exampleCourse)
    const document = bundle.scenarios[0].document
    document.topology.vnetPeerings.push({
      id: 'learner-peering', name: 'Learner connection', vnetAId: 'a', vnetBId: 'b', enabled: true,
      aToB: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
      bToA: { allowVirtualNetworkAccess: true, allowForwardedTraffic: true, allowGatewayTransit: false, useRemoteGateways: false },
    })
    expect(outcome(bundle, 0).assessments.map((assessment) => assessment.outcome)).toEqual(['satisfied', 'satisfied'])
    document.topology.vnetPeerings[0].bToA.allowVirtualNetworkAccess = false
    const reverseDenied = outcome(bundle, 0).assessments
    expect(reverseDenied[0].outcome).toBe('satisfied')
    expect(reverseDenied[1].outcome).toBe('violated')
  })

  it.each(['disable-route', 'remove-association'])('accepts supported advanced repair: %s', (repair) => {
    const bundle = structuredClone(exampleCourse)
    const document = bundle.scenarios[1].document
    if (repair === 'disable-route') document.topology.udrTables[0].routes[0].enabled = false
    else delete document.topology.vnets[0].subnets[0].routeTableId
    expect(outcome(bundle, 1).assessments.map((assessment) => assessment.outcome)).toEqual(['satisfied'])
  })

  it('supports adding/reordering lessons, revising quizzes and tuning thresholds through content only', () => {
    const bundle = structuredClone(exampleCourse)
    const extra = structuredClone(bundle.lessons[0])
    extra.id = 'peering-review'
    extra.prerequisites = []
    const newIds = new Map(extra.tasks.map((task) => [task.id, `review.${task.id}`]))
    extra.taskOrder = extra.taskOrder.map((id) => newIds.get(id)!)
    for (const task of extra.tasks) {
      task.id = newIds.get(task.id)!
      task.awardId = task.id
      task.points += 1
      task.title = { en: 'Review the networking evidence', ja: 'ネットワークの根拠を復習する' }
    }
    bundle.lessons.push(extra)
    bundle.course.lessonOrder = [extra.id, ...bundle.course.lessonOrder]
    bundle.course.belts[1].pointsRequired = 150
    const quiz = bundle.checks.find((check) => check.kind === 'quiz.answered')!
    if (quiz.kind !== 'quiz.answered') throw new Error('Quiz required')
    quiz.params.question = { en: 'Predict whether a private connecting path exists.', ja: 'プライベート接続経路の有無を予測してください。' }
    teachCourse(bundle)
    expect(validateCourse(bundle)).toEqual(bundle)
    expect(bundle.lessons[0].tasks[0].awardId).toBe(exampleCourse.lessons[0].tasks[0].awardId)
  })

  it('resolves semantic guidance independent of parameter property order', () => {
    const bundle = structuredClone(exampleCourse)
    bundle.guidance[0].params = { prefix: '10.2.0.0/16', subnetId: 'work-a', vnetId: 'a' }
    expect(() => validateCourse(bundle)).not.toThrow()
  })

  const invalidCases: [string, (bundle: CourseBundle) => void][] = [
    ['missing scenario context', (bundle) => { delete bundle.lessons[0].context }],
    ['missing teaching explanation', (bundle) => { delete bundle.lessons[0].tasks[0].debrief }],
    ['untranslated teaching', (bundle) => { bundle.lessons[0].tasks[0].debrief!.paragraphs[0].ja = '' }],
    ['nonofficial teaching reference', (bundle) => { bundle.lessons[0].tasks[0].debrief!.references[0].url = 'https://example.com/#routing' }],
    ['reference without a topic section', (bundle) => { bundle.lessons[0].tasks[0].debrief!.references[0].url = 'https://learn.microsoft.com/' }],
    ['missing translation', (bundle) => { bundle.lessons[0].objective.ja = '' }],
    ['unknown lesson reference', (bundle) => { bundle.course.lessonOrder[0] = 'missing' }],
    ['duplicate lesson reference', (bundle) => { bundle.course.lessonOrder.push(bundle.course.lessonOrder[0]) }],
    ['missing task reference', (bundle) => { bundle.lessons[0].taskOrder.pop() }],
    ['duplicate task identity', (bundle) => { bundle.lessons[1].tasks[0].id = bundle.lessons[0].tasks[0].id }],
    ['missing prerequisite', (bundle) => { bundle.lessons[1].prerequisites = ['missing'] }],
    ['prerequisite cycle', (bundle) => { bundle.lessons[0].prerequisites = [bundle.lessons[1].id] }],
    ['wrong dependency order', (bundle) => { bundle.course.lessonOrder.reverse() }],
    ['unknown check', (bundle) => { bundle.lessons[0].tasks[0].checkId = 'missing' }],
    ['unknown guidance', (bundle) => { bundle.lessons[0].tasks[2].guidanceIds = ['missing'] }],
    ['missing command guidance', (bundle) => { bundle.lessons[0].tasks[3].guidanceIds = [] }],
    ['wrong guidance scope', (bundle) => { bundle.lessons[0].tasks[2].guidanceIds = ['peer-command'] }],
    ['duplicate award', (bundle) => { bundle.lessons[1].tasks[0].awardId = bundle.lessons[0].tasks[0].awardId }],
    ['zero completion points', (bundle) => { bundle.lessons[0].tasks[0].points = 0 }],
    ['unattainable threshold', (bundle) => { bundle.course.belts[1].pointsRequired = Number.MAX_SAFE_INTEGER }],
    ['nonincreasing thresholds', (bundle) => { bundle.course.belts[1].pointsRequired = 0 }],
    ['unknown checkpoint', (bundle) => { bundle.course.belts[1].checkpointTaskIds = ['missing'] }],
    ['missing checkpoint', (bundle) => { bundle.course.belts[1].checkpointTaskIds = [] }],
    ['starting belt checkpoint', (bundle) => { bundle.course.belts[0].checkpointTaskIds = ['peering.explain'] }],
    ['unreferenced definition', (bundle) => { bundle.checks.push({ id: 'orphan', kind: 'scenario.loaded', params: { scenarioId: 'two-vnets' } }) }],
    ['wrong scenario load', (bundle) => { bundle.lessons[1].tasks[0].checkId = 'load-peering' }],
    ['implicit starter loading', (bundle) => { bundle.lessons[0].taskOrder.reverse() }],
  ]
  it.each(invalidCases)('rejects %s', (_name, change) => {
    const bundle = structuredClone(exampleCourse)
    change(bundle)
    expect(() => validateCourse(bundle)).toThrow()
  })

  it('rejects unknown task/check/action parameters and embedded executable lesson code', () => {
    for (const change of [
      (bundle: CourseBundle) => Object.assign(bundle.checks[0], { kind: 'arbitrary-script' }),
      (bundle: CourseBundle) => Object.assign(bundle.guidance[0].params, { selector: 'button:nth-child(2)' }),
      (bundle: CourseBundle) => Object.assign(bundle.lessons[0].tasks[0], { execute: () => true }),
    ]) {
      const bundle = structuredClone(exampleCourse)
      change(bundle)
      expect(() => validateCourse(bundle)).toThrow()
    }
  })

  it('rejects malformed, unowned and unsupported assessment bindings', () => {
    for (const change of [
      (bundle: CourseBundle) => { Object.assign(bundle.checks.find((check) => check.id === 'inspect-a')!.params, { prefix: '10.2.1.1/16' }) },
      (bundle: CourseBundle) => { Object.assign(bundle.checks.find((check) => check.id === 'peer-a-b')!.params, { vnetBId: 'missing' }) },
      (bundle: CourseBundle) => { Object.assign(bundle.guidance.find((target) => target.id === 'repair-drop')!.params, { routeId: 'missing' }) },
      (bundle: CourseBundle) => {
        const check = bundle.checks.find((check) => check.id === 'connected')!
        if (check.kind === 'requirements.satisfied') Object.assign(check.params.requirements[0], { table: 'missing' })
      },
      (bundle: CourseBundle) => {
        const check = bundle.checks.find((check) => check.id === 'connected')!
        if (check.kind === 'requirements.satisfied') Object.assign(check.params.requirements[1], { sourceAddress: 'invalid' })
      },
      (bundle: CourseBundle) => { Object.assign(bundle.scenarios[0].document, { topology: {} }) },
    ]) {
      const bundle = structuredClone(exampleCourse)
      change(bundle)
      expect(() => validateCourse(bundle)).toThrow()
    }
  })

  it('rejects missing quiz answers, duplicate choices and untranslated answer-specific feedback', () => {
    for (const change of [
      (check: Extract<CourseCheck, { kind: 'quiz.answered' }>) => { check.params.correctChoiceId = 'missing' },
      (check: Extract<CourseCheck, { kind: 'quiz.answered' }>) => { check.params.choices[1].id = check.params.choices[0].id },
      (check: Extract<CourseCheck, { kind: 'quiz.answered' }>) => { check.params.choices[0].feedback.ja = '' },
    ]) {
      const bundle = structuredClone(exampleCourse)
      const check = bundle.checks.find((item) => item.kind === 'quiz.answered')!
      if (check.kind === 'quiz.answered') change(check)
      expect(() => validateCourse(bundle)).toThrow()
    }
  })

  it('backs every reviewed belt allocation with the actual sequential task budget', () => {
    let budget = 0
    for (const belt of courseOutline) {
      expect(belt.pointsRequired).toBe(budget)
      budget += belt.plannedTaskPoints
    }
    expect(exampleCourse.course.publication).toBe('complete')
    let available = 0
    for (const [index, id] of exampleCourse.course.lessonOrder.entries()) {
      const lesson = exampleCourse.lessons.find((item) => item.id === id)!
      const points = lesson.tasks.reduce((total, task) => total + task.points, 0)
      expect(points).toBe(courseOutline[index].plannedTaskPoints)
      available += points
      expect(exampleCourse.course.belts[index + 1].pointsRequired).toBe(available)
    }
    expect(available).toBe(courseOutline.at(-1)!.pointsRequired)
  })
})
