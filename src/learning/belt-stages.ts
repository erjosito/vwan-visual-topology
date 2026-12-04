import type { BeltAchievement } from './belt-achievement'
import type { Localized } from './content'
import { curriculumV2Stages } from './curriculum-v2-stages'

type BeltStage = { beltId: string; lessonIds: string[]; title: Localized; introduction: Localized; topics: Localized[] }
export const beltStages: Record<string, BeltStage[]> = {
  'azure-routing-v2': curriculumV2Stages,
}

export function stageForLesson(courseId: string, lessonId: string) {
  return beltStages[courseId]?.find((stage) => stage.lessonIds.includes(lessonId))
}

export function achievedStages(achievement: BeltAchievement) {
  const stages = beltStages[achievement.courseId] ?? []
  const previous = stages.findIndex((stage) => stage.beltId === achievement.previousBeltId)
  const next = stages.findIndex((stage) => stage.beltId === achievement.beltId)
  return stages.slice(previous + 1, next + 1)
}
