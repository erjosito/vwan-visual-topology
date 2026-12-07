import type { beltProgress } from './progress-ledger'
import { translate } from '../messages'

export function nextBeltLabel(progress: ReturnType<typeof beltProgress>, language: 'en' | 'ja') {
  if (!progress.next) return translate(language, 'Core belts completed')
  return progress.pointsRemaining === 0 && progress.checkpointsRemaining.length
    ? translate(language, 'Points target reached. Complete this stage to earn {0}.', progress.next.name[language])
    : translate(language, '{0} points to {1}', progress.pointsRemaining, progress.next.name[language])
}
