import { PathMotion, type MotionFlow, type MotionSegment } from '../PathMotion'
import type { diagramCurve } from '../diagram-layout'
import { reverseCurve } from '../connection-geometry'
import { azInterHubLinks } from './hub-routing'
import type { AzFlowTrace } from './engine'
import type { AzNetTopology } from './model'

export default function AzureNetPathMotion({ topology, groupLinks, connectionCurves, targetKey, forwardTraces, reverseTraces, pixelsPerUnit }: {
  topology: AzNetTopology
  groupLinks: readonly { id: string; from: string; to: string }[]
  connectionCurves: ReadonlyMap<string, { from: string; to: string; curve: ReturnType<typeof diagramCurve> }>
  targetKey: (kind: string, id: string) => string | undefined
  forwardTraces: readonly AzFlowTrace[]
  reverseTraces: readonly AzFlowTrace[]
  pixelsPerUnit: number
}) {
  const motionEdges = new Map<string, MotionSegment>()
  const addMotionEdge = (id: string, from: string | undefined, to: string | undefined) => {
    const edge = connectionCurves.get(id)
    if (!edge || !from || !to) return
    const curve = edge.from === from ? edge.curve : reverseCurve(edge.curve)
    motionEdges.set(id, { id, from, to, start: curve.start, end: curve.end, control: curve.control })
  }
  for (const link of azInterHubLinks(topology)) addMotionEdge(link.id, link.from, link.to)
  for (const link of topology.interWanVpns ?? []) {
    if (link.enabled && link.status === 'configured') addMotionEdge(link.id, `vwan-hub:${link.aHubId}`, `vwan-hub:${link.bHubId}`)
  }
  for (const gateway of topology.p2sGateways ?? []) {
    if (!gateway.enabled || gateway.status === 'unknown') continue
    addMotionEdge(`p2s-gateway:${gateway.id}`, `p2s-gateway:${gateway.id}`, `vwan-hub:${gateway.hubId}`)
    for (const client of (topology.p2sClients ?? []).filter(client => client.gatewayId === gateway.id && client.connected)) {
      addMotionEdge(`p2s-client:${client.id}`, `p2s-client:${client.id}`, `p2s-gateway:${gateway.id}`)
    }
  }
  for (const link of groupLinks) addMotionEdge(link.id, link.from, link.to)
  for (const peering of topology.vnetPeerings) {
    if (peering.enabled) addMotionEdge(peering.id, `vnet:${peering.vnetAId}`, `vnet:${peering.vnetBId}`)
  }
  for (const vnet of topology.vnets) {
    const attachment = vnet.vwanHubAttachment
    if (attachment?.enabled) addMotionEdge(`vhub-attach:${vnet.id}:${attachment.hubId}`, `vnet:${vnet.id}`, `vwan-hub:${attachment.hubId}`)
  }
  for (const link of topology.erLinks) {
    if (link.enabled) addMotionEdge(link.id, `er-location:${link.locationId}`, targetKey(link.targetKind, link.targetId))
  }
  for (const link of topology.erGlobalReachLinks ?? []) {
    if (link.enabled) addMotionEdge(link.id, `er-location:${link.locationAId}`, `er-location:${link.locationBId}`)
  }
  for (const connection of topology.vpnConnections) {
    if (connection.enabled) addMotionEdge(connection.id, `site:${connection.siteId}`, targetKey(connection.targetKind, connection.targetId))
  }
  for (const link of topology.siteLinks) {
    if (link.enabled) addMotionEdge(link.id, `site:${link.siteAId}`, `site:${link.siteBId}`)
  }
  const motionFlows: MotionFlow[] = []
  const motionColors = new Map<string, string>()
  for (const [direction, traces] of [['forward', forwardTraces], ['return', reverseTraces]] as const) {
    for (const trace of traces) {
      const destinationId = `${direction}:${trace.destinationIp}`
      motionColors.set(destinationId, direction === 'forward' ? 'var(--forward)' : 'var(--return)')
      let segments: MotionSegment[] = []
      const finish = (stopped = false) => {
        if (segments.length) motionFlows.push({ segments, destinationId, direction, stopped })
        segments = []
      }
      for (const hop of trace.hops) {
        if (hop.action === 'dropped' || hop.action === 'loop') break
        if (!hop.edgeId) continue
        const edge = motionEdges.get(hop.edgeId)
        const from = hop.vnetId ? `vnet:${hop.vnetId}` : `${hop.nodeKind}:${hop.nodeId}`
        if (!edge || (from !== edge.from && from !== edge.to)) { finish(); continue }
        const segment = from === edge.from ? edge : { ...edge, from, to: edge.from, start: edge.end, end: edge.start }
        if (segments.length && segments.at(-1)!.to !== from) finish()
        segments.push(segment)
      }
      finish(trace.status !== 'delivered')
    }
  }
  return <PathMotion flows={motionFlows} pixelsPerUnit={pixelsPerUnit} colors={motionColors} />
}
