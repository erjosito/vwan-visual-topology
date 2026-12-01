import { Fragment, lazy, Suspense, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { diagramCurve } from '../diagram-layout'
import { reverseCurve } from '../connection-geometry'
import { DiagramButton } from '../DiagramButton'
import { t } from '../i18n'
import type { RouteMap, RouteMapAssignment } from '../model'
import type { FaultMap } from '../failures'
import type { AzVNet, AzNetTopology } from './model'
import type { AzContextMenuTarget, AzRouteMapSelection } from './AzureNetDiagram'
import type { azArsPolicyLinks } from './ars-route-maps'
import { azHubPolicyLinks, azSitePolicyLinks } from './route-maps'
import { CanvasVisualBoundary } from './CanvasVisualBoundary'

const RouteMapPreview = lazy(() => import('../RouteMapPreview').then((module) => ({ default: module.RouteMapPreview })))
type Box = { x: number; y: number; width: number; height: number }
export interface AzureNetPolicySceneHandle { close: () => void }

export default function AzureNetPolicyScene({
  ref, topology, vnetBoxes, motionBoxes, connectionCurves, targetKey, mappedArsLinks, faults, pan, onClearHover,
  onContextMenu, onShowRouteMapRules,
}: {
  ref: Ref<AzureNetPolicySceneHandle>
  topology: AzNetTopology
  vnetBoxes: Readonly<Record<string, Box>>
  motionBoxes: ReadonlyMap<string, Box>
  connectionCurves: ReadonlyMap<string, { from: string; to: string; curve: ReturnType<typeof diagramCurve> }>
  targetKey: (kind: string, id: string) => string | undefined
  mappedArsLinks: (vnet: AzVNet, topology: AzNetTopology) => ReturnType<typeof azArsPolicyLinks>
  faults: FaultMap
  pan: { x: number; y: number }
  onClearHover: () => void
  onContextMenu?: (target: AzContextMenuTarget) => void
  onShowRouteMapRules?: (selection: AzRouteMapSelection) => void
}) {
  const policyPreviewId = useId()
  const policyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [policyPreview, setPolicyPreview] = useState<{ id: string; anchor: SVGGElement }>()
  const cancelPolicyClose = () => clearTimeout(policyTimer.current)
  const closePolicyPreview = () => { cancelPolicyClose(); setPolicyPreview(undefined) }
  const leavePolicyPreview = () => {
    if (policyPreview?.anchor === document.activeElement) return
    cancelPolicyClose()
    policyTimer.current = setTimeout(() => setPolicyPreview(undefined), 150)
  }
  useImperativeHandle(ref, () => ({ close: closePolicyPreview }))
  useEffect(() => () => clearTimeout(policyTimer.current), [])
  const policyMarkers: {
    id: string; selection: AzRouteMapSelection; ownerName: string; connectionName: string; map: RouteMap; enabled: boolean
    point: { x: number; y: number }; position: { x: number; y: number }; angle: number
  }[] = []
  const addPolicyMarkers = (
    owner: AzRouteMapSelection['owner'], ownerName: string, connectionId: string, connectionName: string,
    maps: RouteMap[], bindings: RouteMapAssignment[], enabled: boolean,
    curve: ReturnType<typeof diagramCurve>, offset = 28, internal = false,
  ) => {
    const ownerId = owner.kind === 'site' ? owner.siteId : owner.kind === 'vwan-hub' ? owner.hubId : owner.routeServerId
    const binding = bindings.find((assignment) => assignment.connectionId === connectionId)
    const directions = (['inbound', 'outbound'] as const).filter((direction) => maps.some((map) => map.id === binding?.[`${direction}MapId`]))
    directions.forEach((direction, index) => {
      const map = maps.find((map) => map.id === binding?.[`${direction}MapId`])!
      const point = curve.at(0.2 + index * (internal ? 0.4 : 0.18))
      const length = Math.hypot(point.dx, point.dy) || 1
      policyMarkers.push({
        id: `${ownerId}:${connectionId}:${direction}`, selection: { owner, connectionId, direction },
        ownerName, connectionName, map, enabled: enabled && !faults[ownerId] && !faults[connectionId],
        point, position: { x: point.x - point.dy / length * offset, y: point.y + point.dx / length * offset },
        angle: Math.atan2(point.dy, point.dx) * 180 / Math.PI + (direction === 'inbound' ? 180 : 0),
      })
    })
  }
  for (const site of topology.sites) {
    const slots = new Map<string, number>()
    for (const link of azSitePolicyLinks(topology, site.id)) {
      if (!site.routeMapAssignments?.some((assignment) => assignment.connectionId === link.id)) continue
      const vpn = topology.vpnConnections.find((connection) => connection.id === link.id)
      const er = topology.erLinks.find((connection) => connection.id === link.id)
      const wan = topology.siteLinks.find((connection) => connection.id === link.id)
      const target = vpn ? targetKey(vpn.targetKind, vpn.targetId) : er ? `er-location:${er.locationId}`
        : wan ? `site:${wan.siteAId === site.id ? wan.siteBId : wan.siteAId}` : undefined
      const other = target && motionBoxes.get(target)
      if (!other || !target) continue
      const slot = slots.get(target) ?? 0
      slots.set(target, slot + 1)
      const edge = connectionCurves.get(link.id)
      if (!edge) continue
      const curve = edge.from === `site:${site.id}` ? edge.curve : reverseCurve(edge.curve)
      const gateway = vpn?.targetKind === 'vnet-gateway' ? topology.vnets.flatMap((vnet) => vnet.gateways).find((gateway) => gateway.id === vpn.targetId) : undefined
      addPolicyMarkers({ kind: 'site', siteId: site.id }, site.name, link.id, link.name,
        topology.routeMaps?.filter((map) => map.siteId === site.id) ?? [], site.routeMapAssignments ?? [],
        Boolean((vpn ?? er ?? wan)?.enabled && link.bgp && (!gateway || gateway.enabled) && !faults[target.slice(target.indexOf(':') + 1)]),
        curve, 28 + slot * 52)
    }
  }
  for (const hub of topology.vwanHubs) {
    for (const link of azHubPolicyLinks(topology, hub.id)) {
      const vnet = topology.vnets.find((vnet) => vnet.id === link.id)
      const edgeId = vnet ? `vhub-attach:${vnet.id}:${hub.id}` : link.id
      const edge = connectionCurves.get(edgeId)
      if (!edge) continue
      const connection = topology.vpnConnections.find((connection) => connection.id === link.id)
        ?? topology.erLinks.find((connection) => connection.id === link.id)
      addPolicyMarkers({ kind: 'vwan-hub', hubId: hub.id }, hub.name, link.id, link.name,
        topology.routeMaps?.filter((map) => map.hubId === hub.id) ?? [], hub.routeMapAssignments ?? [],
        Boolean(link.bgp && (vnet ? vnet.vwanHubAttachment?.enabled : connection?.enabled) && !faults[vnet?.id ?? '']),
        edge.from === `vwan-hub:${hub.id}` ? edge.curve : reverseCurve(edge.curve))
    }
  }
  for (const vnet of topology.vnets) {
    const ars = vnet.routeServer
    if (!ars) continue
    const box = vnetBoxes[vnet.id]
    mappedArsLinks(vnet, topology).forEach((link, index) => {
      const y = box.y + 82 + index * 44
      const peer = vnet.appliances.find((app) => app.id === link.targetId)
      const gateway = vnet.gateways.find((gateway) => gateway.id === link.targetId)
      addPolicyMarkers({ kind: 'route-server', vnetId: vnet.id, routeServerId: ars.id }, ars.name, link.id, link.name,
        ars.routeMaps ?? [], ars.routeMapAssignments ?? [],
        Boolean(ars.enabled && link.bgp && !faults[vnet.id] && !faults[link.targetId] &&
          (link.id.startsWith('vnet:') ? true : peer ? peer.enableIpForwarding && peer.asn !== 65515 && peer.asn !== 12076 : gateway?.enabled && ars.branchToBranchTraffic)),
        diagramCurve({ x: box.x + 40, y }, { x: box.x + box.width - 106, y }, { x: 1, y: 1 }, { x: 1, y: 1 }, 0), 18, true)
    })
  }
  const previewMarker = policyMarkers.find((marker) => marker.id === policyPreview?.id)
  const renderPolicyMarker = (marker: typeof policyMarkers[number]) => {
    const { direction, owner, connectionId } = marker.selection
    const ownerId = owner.kind === 'site' ? owner.siteId : owner.kind === 'vwan-hub' ? owner.hubId : owner.routeServerId
    const label = t("{0} route map rules for {1} on {2}", t(direction === 'inbound' ? 'Inbound' : 'Outbound'), marker.ownerName, marker.connectionName)
    const activate = () => { closePolicyPreview(); onClearHover(); onShowRouteMapRules?.(marker.selection) }
    return <Fragment key={marker.id}>
      <g className={`policy-guide ${direction} ${marker.enabled ? '' : 'is-down'}`} aria-hidden="true">
        <path d={`M ${marker.point.x} ${marker.point.y} L ${marker.position.x} ${marker.position.y}`} className="policy-leader" />
        <path transform={`translate(${marker.point.x},${marker.point.y}) rotate(${marker.angle})`} d="M -9 0 H 9 M 4 -4 L 9 0 L 4 4" className="policy-arrow-halo" />
        <path transform={`translate(${marker.point.x},${marker.point.y}) rotate(${marker.angle})`} d="M -9 0 H 9 M 4 -4 L 9 0 L 4 4" className="policy-arrow" />
      </g>
      <DiagramButton className={`policy-marker ${direction} ${marker.enabled ? '' : 'is-down'}`} role="button" tabIndex={0} aria-label={label}
        data-connection-id={connectionId} data-router-id={ownerId} data-direction={direction}
        aria-describedby={policyPreview?.id === marker.id ? policyPreviewId : undefined}
        transform={`translate(${marker.position.x},${marker.position.y})`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); activate() }}
        onContextMenu={(event) => {
          event.preventDefault(); event.stopPropagation(); closePolicyPreview()
          onContextMenu?.({ kind: 'entity', entity: owner, routeMap: marker.selection, x: event.clientX, y: event.clientY })
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); activate() }
          else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
            event.preventDefault(); event.stopPropagation(); closePolicyPreview()
            const bounds = event.currentTarget.getBoundingClientRect()
            onContextMenu?.({ kind: 'entity', entity: owner, routeMap: marker.selection, x: bounds.left, y: bounds.bottom })
          }
        }}
        onPointerEnter={(event) => { cancelPolicyClose(); onClearHover(); setPolicyPreview({ id: marker.id, anchor: event.currentTarget }) }}
        onPointerLeave={leavePolicyPreview}
        onFocus={(event) => { cancelPolicyClose(); setPolicyPreview({ id: marker.id, anchor: event.currentTarget }) }}
        onBlur={closePolicyPreview}>
        <rect x="-23" y="-11" width="46" height="22" rx="7" />
        <path className="policy-filter" d="M -17 -5 H -7 L -10 0 V 5 L -14 3 V 0 Z" />
        <text x="7" y="4">{t(direction === 'inbound' ? 'IN' : 'OUT')}</text>
      </DiagramButton>
    </Fragment>
  }
  return <>
    {policyMarkers.map(renderPolicyMarker)}
    {policyPreview && previewMarker && <CanvasVisualBoundary fallback={<text role="status" x={pan.x + 12} y={pan.y + 24}
      fill="var(--warning)" fontSize={12}>{t('Optional canvas visual unavailable. Reconnect and reload to retry; routing results remain available.')}</text>}>
      <Suspense fallback={null}><RouteMapPreview id={policyPreviewId} anchor={policyPreview.anchor}
        map={previewMarker.map} owner={previewMarker.ownerName} connection={previewMarker.connectionName}
        direction={previewMarker.selection.direction} enabled={previewMarker.enabled}
        inactiveReason="BGP exchange inactive (connection, peer, gateway, Branch-to-Branch or simulated failure); policy remains configured."
        onEnter={cancelPolicyClose} onLeave={leavePolicyPreview} onClose={closePolicyPreview} /></Suspense>
    </CanvasVisualBoundary>}
  </>
}
