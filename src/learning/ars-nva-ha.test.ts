import { describe, expect, it } from 'vitest'
import { executePlatform } from '../platform/service'
import { lookupSubnetEffectiveRoute, simulateAzNet } from '../azure-net/engine'
import { setNvaBackendFailure, setNvaVmFailure } from '../nva-backend-failure'
import { parseAzNetJson } from '../azure-net/admission'
import { arsNvaHaTopology } from '../../tests/fixtures/ars-nva-ha'
import { haPortsTopology } from '../../tests/fixtures/ha-ports'
import { arsNvaHaChapter } from './ars-nva-ha-course'
import { arsNvaHaExpected, arsNvaHaLessonRequirements, arsNvaHaLessonTopology, arsNvaHaPhase } from './ars-nva-ha-scenario'
import { matchesConfiguration } from './configuration-check'
import { tracePacket } from '../packet-flow'
import { curriculumV2Bundle } from './curriculum-v2'
import { validateCourse } from './course-validation'

const owner = { kind: 'vnet' as const, id: 'hub' }
function evaluate(topology: ReturnType<typeof arsNvaHaLessonTopology>, appliance?: 'primary' | 'standby') {
  return executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology },
    requirements: arsNvaHaLessonRequirements(appliance) })
}

describe('guided Azure Route Server NVA HA', () => {
  it('publishes an assessed bilingual extension without renumbering or adding belt gates', () => {
    const bundle = validateCourse(curriculumV2Bundle)
    const ids = bundle.course.lessonOrder
    const index = ids.indexOf('v2-ars-nva-ha')
    expect(ids.slice(index - 1, index + 2)).toEqual(['v2-nva-ha', 'v2-ars-nva-ha', 'v2-segmentation'])
    const lesson = bundle.lessons.find(lesson => lesson.id === ids[index])!
    expect(lesson.introducedInVersion).toBe(12)
    expect(lesson.tasks).toHaveLength(20)
    expect(lesson.tasks.every(task => task.points > 0 && task.instruction.en && task.instruction.ja)).toBe(true)
    expect(bundle.lessons.find(lesson => lesson.id === 'v2-segmentation')!.title.en).toMatch(/^C11/)
    expect(bundle.lessons.find(lesson => lesson.id === 'v2-handover')!.title.en).toMatch(/^C12/)
    expect(bundle.course.belts.flatMap(belt => belt.checkpointTaskIds).some(id => id.startsWith('v2-ars-'))).toBe(false)
    expect(bundle.course.belts.map(belt => belt.pointsRequired)).toEqual([0, 80, 225, 300, 390, 505, 625, 735, 845, 930, 1080, 1190, 1345])
  })

  it('distinguishes pre-action teaching from debriefs and identifies repeated inspection phases in both languages', () => {
    const { lesson, checks } = arsNvaHaChapter(12)
    for (const locale of ['en', 'ja'] as const) {
      const hints = lesson.tasks.map(task => {
        expect(task.hints?.length).toBeGreaterThan(0)
        const hint = task.hints![0][locale]
        expect(hint.trim()).not.toBe('')
        expect(task.debrief!.paragraphs.map(paragraph => paragraph[locale])).not.toContain(hint)
        expect(hint).not.toBe(task.instruction[locale])
        return hint
      })
      expect(new Set(hints).size).toBe(lesson.tasks.length)
      for (const kind of ['routes.inspected', 'packet.inspected'] as const) {
        const repeated = lesson.tasks.filter(task => checks.find(check => check.id === task.checkId)?.kind === kind)
        expect(new Set(repeated.map(task => task.title[locale])).size).toBe(repeated.length)
        expect(new Set(repeated.map(task => task.instruction[locale])).size).toBe(repeated.length)
        expect(new Set(repeated.map(task => task.debrief!.paragraphs[0][locale])).size).toBe(repeated.length)
      }
      const [essential, background] = lesson.context![locale].split('\n\n')
      expect(essential).toMatch(/ARS/)
      expect(background).toMatch(/10\.81\.1\.10/)
    }
  })

  it('teaches SNAT and stateless tradeoffs before the final assessment and synthesizes restored evidence', () => {
    const { lesson } = arsNvaHaChapter(12)
    const restored = lesson.tasks.findIndex(task => task.id.endsWith('.inspect-restored-packet'))
    const finalQuiz = lesson.tasks.findIndex(task => task.id.endsWith('.stateful-boundary'))
    expect(restored).toBeLessThan(finalQuiz)
    const teaching = lesson.tasks[restored].debrief!.paragraphs[0]
    const checkpoint = lesson.tasks.find(task => task.id.endsWith('.checkpoint'))!.debrief!.paragraphs[0]
    for (const [locale, rewrite, stateless, disabled, independent] of [
      ['en', /rewrites.*source/, /stateless.*asymmetric/, /override stays disabled/, /independent/],
      ['ja', /送信元.*書き換え/, /ステートレス.*非対称/, /上書きは無効/, /独立/],
    ] as const) {
      expect(teaching[locale]).toMatch(rewrite)
      expect(teaching[locale]).toMatch(stateless)
      expect(lesson.tasks[finalQuiz].instruction[locale]).toMatch(rewrite)
      expect(checkpoint[locale]).toMatch(/NVA 1/)
      expect(checkpoint[locale]).toMatch(disabled)
      expect(checkpoint[locale]).toMatch(independent)
      expect(checkpoint[locale]).toMatch(/Application Operations/)
    }
  })

  it.each(['active-active', 'active-standby'] as const)('preserves the native fixture conversation in %s without fixture mutation', mode => {
    const fixture = arsNvaHaTopology(mode), before = structuredClone(fixture)
    const topology = arsNvaHaLessonTopology(mode)
    expect(parseAzNetJson(JSON.stringify(topology))).toEqual(topology)
    const result = evaluate(topology, mode === 'active-standby' ? 'primary' : undefined)
    expect(result.errors).toEqual([])
    expect(result.assessments.map(assessment => assessment.outcome)).toEqual(['satisfied', 'satisfied'])
    const native = simulateAzNet(fixture), product = simulateAzNet(topology)
    for (const [subnet, address] of [['work', '10.82.1.10'], ['remote-work', '10.81.1.10']]) {
      expect(lookupSubnetEffectiveRoute(product.subnetTables[subnet], address))
        .toMatchObject({ source: 'RouteServer', nextHopIp: lookupSubnetEffectiveRoute(native.subnetTables[subnet], address)!.nextHopIp })
    }
    expect(fixture).toEqual(before)
  })

  it('qualifies exact original standby paths only after original primary whole-VM failure and restores absent flags', () => {
    const topology = arsNvaHaLessonTopology('active-standby'), before = structuredClone(topology)
    setNvaVmFailure(topology, owner, 'primary', true)
    const saved = parseAzNetJson(JSON.stringify(topology))
    expect(evaluate(saved, 'standby').assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(true)
    const packetCheck = arsNvaHaChapter(12).checks.find(check => check.kind === 'packet.inspected')!
    for (const id of ['standby', 'primary']) {
      if (id === 'primary') setNvaVmFailure(saved, owner, 'primary', false)
      const packet = tracePacket(saved, packetCheck.params.packet)
      expect(packet.forward.routing).toBe('reachable')
      expect(packet.reply.routing).toBe('reachable')
      expect(packet.forward.steps.filter(step => step.entity.kind === 'appliance').map(step => step.entity.id)).toContain(id)
      expect(packet.reply.steps.filter(step => step.entity.kind === 'appliance').map(step => step.entity.id)).toContain(id)
    }
    setNvaVmFailure(saved, owner, 'primary', true)
    expect(evaluate(saved, 'primary').assessments[0].outcome).toBe('violated')
    expect(matchesConfiguration(saved, arsNvaHaExpected(arsNvaHaPhase('active-standby', true)))).toBe(true)
    const simulation = simulateAzNet(saved)
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables.work, '10.82.1.10')).toMatchObject({ nextHopResourceId: 'standby', nextHopIp: '10.80.2.4' })
    expect(lookupSubnetEffectiveRoute(simulation.subnetTables['remote-work'], '10.81.1.10')).toMatchObject({ nextHopResourceId: 'standby', nextHopIp: '10.80.2.4' })
    setNvaVmFailure(saved, owner, 'primary', false)
    expect(saved.vnets[0].appliances[0].simulatedVmFailure).toBeUndefined()
    expect(matchesConfiguration(saved, arsNvaHaExpected(arsNvaHaPhase('active-standby')))).toBe(true)
    expect(evaluate(saved, 'primary').assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(true)
    expect(topology.vnets[0].appliances[0].advertisedPrefixes).toEqual(before.vnets[0].appliances[0].advertisedPrefixes)
    expect(topology.inventory).toEqual(before.inventory)
  })

  it('rejects wrong-appliance and probe-only faults, one-prefix preference, and altered endpoints', () => {
    const expected = arsNvaHaExpected(arsNvaHaPhase('active-standby', true))
    const wrong = arsNvaHaLessonTopology('active-standby')
    setNvaVmFailure(wrong, owner, 'standby', true)
    expect(matchesConfiguration(wrong, expected)).toBe(false)
    expect(evaluate(wrong, 'standby').assessments[0].outcome).toBe('violated')
    const probeOnly = arsNvaHaLessonTopology('active-standby')
    probeOnly.inventory!.loadBalancers = haPortsTopology().inventory!.loadBalancers
    const frontend = probeOnly.inventory!.loadBalancers![0].frontends[0]
    if (frontend.kind !== 'private') throw new Error('Expected original private frontend')
    frontend.subnetId = 'primary-subnet'
    frontend.privateIp = '10.80.1.10'
    setNvaBackendFailure(probeOnly, owner, 'primary', true)
    expect(probeOnly.vnets[0].appliances[0].simulatedVmFailure).toBeUndefined()
    expect(matchesConfiguration(probeOnly, expected)).toBe(false)
    expect(evaluate(probeOnly, 'standby').assessments[0].outcome).toBe('violated')
    const onePrefix = arsNvaHaLessonTopology('active-standby')
    onePrefix.vnets[0].appliances[1].advertisedRouteAttributes!.pop()
    expect(matchesConfiguration(onePrefix, arsNvaHaExpected(arsNvaHaPhase('active-standby')))).toBe(false)
    const moved = arsNvaHaLessonTopology('active-standby')
    moved.inventory!.nics.find(nic => nic.id === 'client-nic')!.ipConfigurations[0].privateIp = '10.81.1.11'
    const packetCheck = arsNvaHaChapter(12).checks.find(check => check.id === 'v2-ars-nva-ha.inspect-primary-packet.check')!
    if (packetCheck.kind !== 'packet.inspected') throw new Error('Expected packet inspection check')
    expect(matchesConfiguration(moved, packetCheck.params.expected)).toBe(false)
    expect(matchesConfiguration(arsNvaHaLessonTopology('active-standby'), packetCheck.params.expected)).toBe(true)
    const failed = arsNvaHaPhase('active-standby', true)
    expect(matchesConfiguration(failed, packetCheck.params.expected)).toBe(false)
    const packet = tracePacket(arsNvaHaLessonTopology('active-standby'), arsNvaHaChapter(12).checks.find(check => check.kind === 'packet.inspected')!.params.packet)
    expect(packet.forward.tuple).toMatchObject({ sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10' })
  })

  it('keeps a direct-primary pin blocked until the steering override is disabled, then restores', () => {
    const chapter = arsNvaHaChapter(12)
    const check = chapter.checks.find(check => check.id === 'v2-ars-nva-ha.fail-pinned-primary.check')!
    if (check.kind !== 'topology.configured') throw new Error('Expected native configuration check')
    const pinned = arsNvaHaPhase('active-standby', true, 'enabled')
    const blocked = executePlatform({ contractVersion: 1, operation: 'evaluate', document: { mode: 'full', topology: pinned },
      requirements: check.params.requirements })
    expect(blocked.errors).toEqual([])
    expect(blocked.assessments[0].outcome).toBe('satisfied')
    expect(evaluate(pinned, 'standby').assessments[0].outcome).toBe('violated')
    pinned.udrTables[0].routes[0].enabled = false
    expect(evaluate(pinned, 'standby').assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(true)
    setNvaVmFailure(pinned, owner, 'primary', false)
    expect(matchesConfiguration(pinned, arsNvaHaExpected(arsNvaHaPhase('active-standby', false, 'disabled')))).toBe(true)
    expect(evaluate(pinned, 'primary').assessments.every(assessment => assessment.outcome === 'satisfied')).toBe(true)
  })
})
