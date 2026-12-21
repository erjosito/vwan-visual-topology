import { z } from 'zod'
import type { PlatformDocument, Requirement } from '../platform/contract'
import type { PacketRequest } from '../packet-flow'
import type { Localized } from './content'

const id = z.string().regex(/^[a-z][a-z0-9.-]{0,119}$/)
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const localized = z.strictObject({ en: z.string().trim().min(1), ja: z.string().trim().min(1) })
const reference = z.strictObject({
  title: localized,
  url: z.string().url().refine((value) => {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'learn.microsoft.com' && !url.username && !url.password && !!url.hash
  }, 'Use an official Microsoft Learn section'),
})
const entityId = z.string().min(1).max(120)
const subnet = z.strictObject({ vnetId: entityId, subnetId: entityId })
const routeScope = subnet.extend({ prefix: z.string() })
const selectedRouteScope = routeScope.extend({ nextHopResourceId: entityId, destinationAddress: z.string().optional() })
const peering = z.strictObject({ vnetAId: entityId, vnetBId: entityId })
const inspectedRequirements = z.array(z.custom<Requirement>()).min(1).max(64).optional()
const expectedConfiguration = z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0)
const nativeEvidence = {
  failures: z.array(z.strictObject({ kind: z.literal('er-location'), id: entityId })).max(16).optional(),
  path: z.strictObject({ sourceKey: entityId, destinationKey: entityId, sourceAddress: z.string(), destinationAddress: z.string() }).optional(),
  diagnostic: z.strictObject({ findingId: entityId, state: z.enum(['present', 'cleared']) }).optional(),
  returnRoute: z.strictObject({ siteId: entityId, prefix: z.string() }).optional(),
  baseline: expectedConfiguration.optional(),
}
const hubTarget = z.union([z.strictObject({ hubId: entityId }), z.strictObject({ hubName: entityId })])
const hubConnections = z.array(z.strictObject({
  hubName: entityId, wanId: entityId, vnetIds: z.array(entityId).min(1).max(16),
})).min(1).max(16).optional()
const controlRouteScope = z.union([
  z.strictObject({ siteId: entityId, prefix: z.string(), requirements: inspectedRequirements, ...nativeEvidence }),
  z.strictObject({ hubId: entityId, tableId: entityId, prefix: z.string(), requirements: inspectedRequirements, ...nativeEvidence }),
  z.strictObject({ vnetId: entityId, gatewayId: entityId, prefix: z.string(), requirements: inspectedRequirements, ...nativeEvidence }),
  z.strictObject({ locationId: entityId, prefix: z.string(), requirements: inspectedRequirements, ...nativeEvidence }),
])
const connectionState = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('er-link'), connectionId: entityId, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('vpn-connection'), connectionId: entityId, enabled: z.boolean(), bgpEnabled: z.boolean() }),
])

export const courseCheckSchema = z.discriminatedUnion('kind', [
  z.strictObject({ id, kind: z.literal('scenario.loaded'), params: z.strictObject({ scenarioId: id, inspection: routeScope.optional() }) }),
  z.strictObject({ id, kind: z.literal('routes.inspected'), params: routeScope.extend({
    requirements: inspectedRequirements, expected: expectedConfiguration.optional(),
    selectedRoutes: z.array(selectedRouteScope).min(1).max(16).optional(),
    hubConnections,
    ...nativeEvidence,
  }) }),
  z.strictObject({ id, kind: z.literal('configuration.inspected'), params: z.strictObject({
    hubId: entityId, vnetId: entityId, expected: expectedConfiguration,
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
  }) }),
  z.strictObject({ id, kind: z.literal('control-routes.inspected'), params: controlRouteScope }),
  z.strictObject({ id, kind: z.literal('packet.inspected'), params: z.strictObject({
    vnetId: entityId, packet: z.custom<PacketRequest>(),
    expected: expectedConfiguration.optional(),
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
  }) }),
  z.strictObject({ id, kind: z.literal('topology.configured'), params: z.strictObject({
    expected: expectedConfiguration,
    hubConnections,
    peerings: z.array(peering).min(1).max(16).optional(),
    selectedRoutes: z.array(selectedRouteScope).min(1).max(16).optional(),
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
    ...nativeEvidence,
  }) }),
  z.strictObject({ id, kind: z.literal('hub-associations.configured'), params: z.strictObject({
    associations: z.array(z.strictObject({ vnetId: entityId, hubId: entityId, tableId: entityId })).min(1).max(16),
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
  }) }),
  z.strictObject({ id, kind: z.literal('connections.configured'), params: z.strictObject({
    connections: z.array(connectionState).min(1).max(16),
    selectedRoutes: z.array(selectedRouteScope).min(1).max(16),
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
  }) }),
  z.strictObject({ id, kind: z.literal('vnet.peered'),
    params: peering.extend({ requirements: z.array(z.custom<Requirement>()).min(1).max(64) }) }),
  z.strictObject({ id, kind: z.literal('peerings.configured'), params: z.strictObject({
    peerings: z.array(peering).min(1).max(16),
    requirements: z.array(z.custom<Requirement>()).min(1).max(64),
  }) }),
  z.strictObject({
    id, kind: z.literal('udrs.configured'),
    params: z.strictObject({
      routes: z.array(routeScope.extend({ nextHopIp: z.string() })).min(1).max(16),
      requirements: z.array(z.custom<Requirement>()).min(1).max(64),
    }),
  }),
  z.strictObject({
    id, kind: z.literal('requirements.satisfied'),
    params: z.strictObject({ requirements: z.array(z.custom<Requirement>()).min(1).max(64) }),
  }),
  z.strictObject({
    id, kind: z.literal('quiz.answered'),
    params: z.strictObject({
      question: localized,
      choices: z.array(z.strictObject({ id, text: localized, feedback: localized })).min(2),
      correctChoiceId: id,
    }),
  }),
])

export const courseGuidanceSchema = z.discriminatedUnion('action', [
  z.strictObject({ id, action: z.literal('failure.open'),
    params: z.strictObject({ locationId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('path.open'),
    params: z.strictObject({ vnetId: entityId, subnetId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('diagnostics.open'),
    params: z.strictObject({ findingId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('connection.configure'),
    params: z.strictObject({ kind: z.enum(['er-link', 'vpn-connection']), connectionId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('site-routes.open'),
    params: z.strictObject({ siteId: entityId, prefix: z.string() }), instruction: localized }),
  z.strictObject({ id, action: z.literal('gateway-routes.open'),
    params: z.strictObject({ vnetId: entityId, gatewayId: entityId, prefix: z.string() }), instruction: localized }),
  z.strictObject({ id, action: z.literal('er-routes.open'),
    params: z.strictObject({ locationId: entityId, prefix: z.string() }), instruction: localized }),
  z.strictObject({ id, action: z.literal('packet-probe.open'), params: z.strictObject({ vnetId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('network.configure'), params: z.strictObject({ vnetId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('peering.configure'), params: z.strictObject({ peeringId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('load-balancer.configure'),
    params: z.strictObject({ vnetId: entityId, loadBalancerId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('hub.configure'), params: hubTarget, instruction: localized }),
  z.strictObject({ id, action: z.literal('wan.configure'), params: z.strictObject({ wanId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('connection-routing.open'),
    params: z.strictObject({ hubId: entityId, vnetId: entityId }), instruction: localized }),
  z.strictObject({ id, action: z.literal('hub-routes.open'), params: z.strictObject({ hubId: entityId, tableId: entityId, prefix: z.string().optional() }), instruction: localized }),
  z.strictObject({ id, action: z.literal('routes.open'), params: routeScope, instruction: localized }),
  z.strictObject({ id, action: z.literal('peering.command'), params: peering, instruction: localized }),
  z.strictObject({
    id, action: z.literal('route-table.configure'),
    params: subnet.extend({ routeTableId: entityId, routeId: entityId.optional() }),
    instruction: localized,
  }),
])

export const courseTaskSchema = z.strictObject({
  id,
  assessmentVersion: version,
  awardId: id,
  points: z.number().int().positive().max(10_000),
  title: localized,
  instruction: localized,
  orientation: localized.optional(),
  debrief: z.strictObject({ paragraphs: z.array(localized).min(1).max(3), references: z.array(reference).min(1).max(3) }).optional(),
  hints: z.array(localized),
  checkId: id,
  guidanceIds: z.array(id),
})

export const courseLessonSchema = z.strictObject({
  id,
  contentVersion: version,
  introducedInVersion: version.optional(),
  reassessmentPolicy: z.enum(['optional', 'required']).optional(),
  title: localized,
  objective: localized,
  context: localized.optional(),
  scenarioId: id,
  prerequisites: z.array(id),
  taskOrder: z.array(id).min(1),
  tasks: z.array(courseTaskSchema).min(1),
})

export const courseBundleSchema = z.strictObject({
  schemaVersion: z.literal(1),
  course: z.strictObject({
    id,
    contentVersion: version,
    publication: z.enum(['preview', 'complete']),
    preparation: z.literal('ungraded').optional(),
    title: localized,
    lessonOrder: z.array(id).min(1),
    belts: z.array(z.strictObject({
      id, name: localized, color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      secondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      pointsRequired: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      checkpointTaskIds: z.array(id),
    })).min(2),
  }),
  lessons: z.array(courseLessonSchema).min(1),
  scenarios: z.array(z.strictObject({
    id,
    extendsScenarioId: id.optional(),
    // The existing platform admission validates these native documents and requirements.
    document: z.custom<PlatformDocument>(),
  })).min(1),
  checks: z.array(courseCheckSchema).min(1),
  guidance: z.array(courseGuidanceSchema),
})

export type CourseBundle = z.infer<typeof courseBundleSchema>
export type CourseTask = z.infer<typeof courseTaskSchema>
export type CourseLesson = z.infer<typeof courseLessonSchema>
export type CourseCheck = z.infer<typeof courseCheckSchema>
export type CourseGuidance = z.infer<typeof courseGuidanceSchema>

export type BeltPlan = {
  id: string
  name: Localized
  color: string
  pointsRequired: number
  plannedTaskPoints: number
  objective: Localized
}

export const courseCompatibilityPolicy = {
  presentation: 'Keep task IDs, assessment versions and award IDs for wording, localization and reordering.',
  assessment: 'Increment assessmentVersion for changed grading, bindings, answers or starter assumptions.',
  awards: 'Store points at first award by course ID and award ID; never reprice or re-award historical points.',
  newCredit: 'New credit requires a new award ID and an explicit content migration, never a version bump alone.',
  insertion: 'Keep completed challenge history and later access; offer updated editions as optional replay unless reassessmentPolicy is explicitly required.',
  retirement: 'Archive removed tasks and their awards; never map their completion to replacement tasks automatically.',
  legacy: 'Retain existing practice v1 drafts and achievements as legacy history; they grant no guided-task credit.',
} as const
