export const guidanceAnchor = (...scope: string[]) => JSON.stringify(scope)
export type GuidanceReason = 'provider' | 'entity' | 'association' | 'peered' | 'capture'
export type GuidancePlan = { anchors: string[]; reason?: undefined } | { reason: GuidanceReason; anchors?: undefined }
