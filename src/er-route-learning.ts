export interface ErGatewayRouteLearning {
  allowRemoteVnetTraffic?: boolean
  allowVirtualWanTraffic?: boolean
}

export interface ErHubRouteLearning {
  allowNonVirtualWanTraffic?: boolean
  erVnetRouteTagging?: 'legacy' | 'upgraded' | 'unknown'
}

export const erRouteLearningHelp = 'These are receiving ExpressRoute gateway route-learning controls, not packet ACLs. Omitted legacy settings retain enabled behavior; uncaptured settings are unknown. New gateways default to disabled.'
export const erRouteTaggingHelp = 'Upgraded VWAN hubs can bypass the standalone remote-VWAN filter. With unknown upgrade status, filtering is not assessed. These controls do not override Azure transit restrictions or change hub routing preference.'

export function capturedErControls(properties: Record<string, unknown>, fields: readonly string[]): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  for (const field of fields) {
    if (properties[field] === undefined) continue
    if (typeof properties[field] !== 'boolean') throw new Error(`Invalid ExpressRoute ${field}; expected a boolean.`)
    result[field] = properties[field]
  }
  return result
}
