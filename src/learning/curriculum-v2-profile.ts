import type { CourseBundle } from './course-contract'
import { beltColors } from './belt-colors'

const lessons = ['peering', 'firewall', 'wan', 'secured-wan', 'static-vpn', 'bgp', 'expressroute', 'er-locations', 'vpn-backup', 'nva-ha', 'segmentation', 'handover'].map((id) => `v2-${id}`)
export const curriculumV2Assessments = lessons.map((id) => ({
  taskId: `${id}.checkpoint`, assessmentVersion: id === 'v2-handover' ? 2 : 1, checkId: `${id}.checkpoint.check`,
}))
const thresholds = [80, 225, 300, 390, 505, 625, 735, 845, 930, 1080, 1190, 1345]
const lessonOrder = [...lessons]
lessonOrder.splice(lessonOrder.indexOf('v2-nva-ha') + 1, 0, 'v2-ars-nva-ha')
export const curriculumV2Course: CourseBundle['course'] = {
  id: 'azure-routing-v2', contentVersion: 13, publication: 'complete', preparation: 'ungraded',
  title: { en: 'Azure routing: foundations to handover', ja: 'Azure ルーティング：基礎から引き継ぎまで' },
  lessonOrder,
  belts: [{ ...beltColors[0], pointsRequired: 0, checkpointTaskIds: [] }, ...thresholds.map((pointsRequired, index) => {
    const lower = beltColors[Math.floor(index / 2)], upper = beltColors[Math.floor(index / 2) + 1]
    const mixed = index % 2 === 0
    return {
      id: mixed ? `${lower.id}-${upper.id}` : upper.id,
      name: mixed ? { en: `${lower.name.en.replace(' belt', '')}/${upper.name.en}`, ja: `${lower.name.ja.replace('帯', '')}・${upper.name.ja}` } : upper.name,
      color: mixed ? lower.color : upper.color,
      ...(mixed ? { secondaryColor: upper.color } : {}),
      pointsRequired, checkpointTaskIds: curriculumV2Assessments.slice(0, index + 1).map((a) => a.taskId),
    }
  })],
}
