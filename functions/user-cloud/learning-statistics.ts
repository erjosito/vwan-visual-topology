import { curriculum } from '../../src/learning/curriculum'
import { beltProgress, parseProgressLedger } from '../../src/learning/progress-ledger'
import type { CloudStore } from './http'

export const learningConsentPrefix = 'learning-statistics/'
export const learningConsent = JSON.stringify({ version: 1, consent: true })

export async function collectLearningStatistics(store: Pick<CloudStore, 'get'>, names: AsyncIterable<string>) {
  let participants = 0, completedChallenge = 0, blackBelt = 0
  for await (const name of names) {
    const match = /^learning-statistics\/([0-9a-f]{64})\.json$/.exec(name)
    if (!match) throw new Error('Invalid learning statistics consent record.')
    if (++participants > 10000) throw new Error('Learning statistics participant limit exceeded.')
    const consent = await store.get(name)
    if (!consent) { participants--; continue }
    if (consent.raw !== learningConsent) throw new Error('Invalid learning statistics consent.')
    const saved = await store.get(`users/${match[1]}/progress.json`)
    if (!saved) continue
    const ledger = parseProgressLedger(saved.raw)
    const course = curriculum.course
    if (ledger.completions.some((entry) => entry.courseId === course.id && course.lessonOrder.includes(entry.lessonId)
      && (entry.lessonCompleted === true || entry.lessonVersion === undefined
        && entry.taskId === `${entry.lessonId}.checkpoint`))) completedChallenge++
    if (beltProgress(ledger, course, curriculum.assessments).belt.id === 'black') blackBelt++
  }
  return { version: 1, participants, completedChallenge, blackBelt }
}
