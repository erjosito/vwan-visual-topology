import { Component, Fragment, lazy, Suspense, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useWorkspaceEditorState } from '../workspace-context'
import { diagramCurve } from '../diagram-layout'
import { t } from '../i18n'
import { CanvasBackground, CanvasControls, CanvasEdgeSelection } from '../CanvasPresentation'
import { centerOfBox, connectionBend, fitDiagram, reverseCurve } from '../connection-geometry'
import { NetworkNodeIcon } from '../NetworkNodeIcon'
import { DiagramNodeBadge, DiagramNodeText } from '../DiagramNodeLabels'
import { DiagramButton } from '../DiagramButton'
import { normalizeAzureRegionName } from '../er-locations-catalog'
import { azHubGatewayConnections, hubGatewayLabel } from '../hub-gateways'
import { useCanvasPresentation } from '../useCanvasPresentation'
import { useCanvasZoom } from '../useCanvasZoom'
import type { RouteMap, RouteMapAssignment, RouteMapDirection } from '../model'
import type { MotionFlow, MotionSegment } from '../PathMotion'
import { azArsPolicyLinks } from './ars-route-maps'
import { azHubPolicyLinks, azSitePolicyLinks } from './route-maps'
import { azInterHubLinks } from './hub-routing'
import { inventoryCounts } from '../inventory'
import { azFindingFlows, type AzDiagnosticFinding } from './diagnostics'
import { subnetAddressError, vnetAddressError } from './addressing'
import type { AzFlowTrace, AzSimulationResult } from './engine'
import type { AzNetTopology, AzPeeringDirectionFlags, AzUdrTable, AzVNet } from './model'
import { peeringFlagUnavailableReason } from './model'
import { resolvedWans } from '../wan-scopes'

const zoomLimits = { minZoom: 0.65, maxZoom: 1.6, zoomStep: 0.15 }
const WanFabricScene = lazy(() => import('./WanFabricScene').then((module) => ({ default: module.WanFabricScene })))
const ConnectedGroupScene = lazy(() => import('./ConnectedGroupScene'))
const PathMotion = lazy(() => import('../PathMotion').then((module) => ({ default: module.PathMotion })))
const RouteMapPreview = lazy(() => import('../RouteMapPreview').then((module) => ({ default: module.RouteMapPreview })))

class CanvasVisualBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export type AzSelectedEntity =
  | { kind: 'connected-group'; groupId: string }
  | { kind: 'wan'; wanId: string }
  | { kind: 'subnet'; vnetId: string; subnetId: string }
  | { kind: 'vnet'; vnetId: string }
  | { kind: 'gateway'; vnetId: string; gatewayId: string }
  | { kind: 'route-server'; vnetId: string; routeServerId: string }
  | { kind: 'appliance'; vnetId: string; applianceId: string }
  | { kind: 'peering'; peeringId: string }
  | { kind: 'er-link'; linkId: string }
  | { kind: 'er-global-reach-link'; linkId: string }
  | { kind: 'vpn-connection'; connectionId: string }
  | { kind: 'site-link'; siteLinkId: string }
  | { kind: 'vwan-hub'; hubId: string }
  | { kind: 'er-location'; locationId: string }
  | { kind: 'site'; siteId: string }

export type AzContextMenuTarget =
  | { kind: 'canvas'; x: number; y: number; svgX: number; svgY: number }
  | { kind: 'entity'; x: number; y: number; entity: AzSelectedEntity; routeMap?: AzRouteMapSelection }

export interface AzRouteMapSelection {
  owner: Extract<AzSelectedEntity, { kind: 'site' | 'route-server' | 'vwan-hub' }>
  connectionId: string
  direction: RouteMapDirection
}

interface AzureNetDiagramProps {
  emptyActions?: ReactNode
  selectionActions?: ReactNode
  readOnly?: boolean
  frameRequest?: { vnetId: string; revision: number }
  faults?: import('../failures').FaultMap
  risks?: Record<string, number>
  onRisk?: (id: string) => void
  topology: AzNetTopology
  vpnUnderlays?: AzSimulationResult['vpnUnderlays']
  selected?: AzSelectedEntity
  onSelect: (entity: AzSelectedEntity) => void
  onClearSelection: () => void
  onContextMenu?: (target: AzContextMenuTarget) => void
  onMoveNode: (
    nodeKind: 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site',
    nodeId: string,
    x: number,
    y: number,
  ) => void
  onResetLayout?: () => void
  onTogglePeeringEnabled?: (peeringId: string, enabled: boolean) => void
  onUpdatePeeringFlag?: (
    peeringId: string,
    direction: 'aToB' | 'bToA',
    flag: keyof AzPeeringDirectionFlags,
    value: boolean,
  ) => void
  onUpdateRouteTable?: (
    routeTableId: string,
    patch: Partial<Pick<AzUdrTable, 'disableBgpRoutePropagation' | 'disablePeeringRoutePropagation'>>,
  ) => void
  onAssociateSubnetRouteTable?: (
    vnetId: string,
    subnetId: string,
    routeTableId: string | undefined,
  ) => void
  onOpenEditorForEntity?: (entity: AzSelectedEntity, section?: 'routes') => void
  onOpenVnetConnection?: (vnetId: string) => void
  onShowRouteMapRules?: (selection: AzRouteMapSelection) => void
  forwardTrace?: AzFlowTrace | null
  reverseTrace?: AzFlowTrace | null
  additionalForwardTraces?: AzFlowTrace[]
  additionalReverseTraces?: AzFlowTrace[]
  diagnostics: AzDiagnosticFinding[]
  showDiagnosticBadges: boolean
  onShowIssues: (findings: AzDiagnosticFinding[]) => void
  onClearHighlights: () => void
}

interface BoxPosition {
  x: number
  y: number
  width: number
  height: number
}

function mappedArsLinks(vnet: AzVNet, topology: AzNetTopology) {
  return azArsPolicyLinks(vnet, topology).filter((link) => {
    const binding = vnet.routeServer?.routeMapAssignments?.find((assignment) => assignment.connectionId === link.id)
    return [binding?.inboundMapId, binding?.outboundMapId].some((id) => id && vnet.routeServer?.routeMaps?.some((map) => map.id === id))
  })
}

function deviceChips(vnet: AzVNet, width: number) {
  const chips: { key: string; label: string; title: string; disabled: boolean; tone: 'warning' | 'purple' | 'success' | 'info'; entity: AzSelectedEntity }[] = [
    ...vnet.gateways.map((gw) => ({
      key: gw.id,
      label: `${gw.kind === 'ExpressRoute' ? 'ER GW' : 'VPN GW'}${gw.enabled ? '' : ' · OFF'}`,
      title: `${gw.name} · ASN ${gw.asn} · ${gw.enabled ? 'Enabled' : 'Disabled'}`,
      disabled: !gw.enabled,
      tone: gw.kind === 'ExpressRoute' ? 'warning' as const : 'purple' as const,
      entity: { kind: 'gateway' as const, vnetId: vnet.id, gatewayId: gw.id },
    })),
    ...(vnet.routeServer ? [{
      key: vnet.routeServer.id,
      label: `ARS 65515${vnet.routeServer.enabled ? vnet.routeServer.branchToBranchTraffic ? ' · B2B' : '' : ' · OFF'}`,
      title: `${vnet.routeServer.name} · ASN 65515 · ${vnet.routeServer.enabled ? 'Enabled' : 'Disabled'}`,
      disabled: !vnet.routeServer.enabled,
      tone: 'success' as const,
      entity: { kind: 'route-server' as const, vnetId: vnet.id, routeServerId: vnet.routeServer.id },
    }] : []),
    ...vnet.appliances.map((app) => ({
      key: app.id,
      label: app.kind === 'azure-firewall' ? 'AzFirewall' : app.kind === 'vnra' ? 'VNRA' : `NVA (${app.privateIp})`,
      title: `${app.name} · ${app.privateIp} · ${app.kind === 'vnra' ? 'Managed VNRA' : `IP forwarding ${app.enableIpForwarding ? 'On' : 'Off'}`}`,
      disabled: false,
      tone: app.kind === 'azure-firewall' ? 'warning' as const : app.kind === 'vnra' ? 'info' as const : 'purple' as const,
      entity: { kind: 'appliance' as const, vnetId: vnet.id, applianceId: app.id },
    })),
  ]
  let x = 10, y = 0
  return chips.map((chip) => {
    const chipWidth = Math.min(108, Math.max(58, chip.label.length * 5.7 + 12))
    if (x + chipWidth > width - 10) { x = 10; y += 26 }
    const position = { x, y, width: chipWidth }
    x += chipWidth + 5
    return { ...chip, ...position }
  })
}

function getVnetBoxHeight(vnet: AzVNet, topology: AzNetTopology): number {
  const headerH = 44
  const chips = deviceChips(vnet, isHubVnetRole(vnet.role) ? 315 : 285)
  const controlStripH = chips.length ? chips[chips.length - 1].y + 30 : 0
  const subnetsH = Math.max(1, vnet.subnets.length) * 28 + 14
  return headerH + controlStripH + mappedArsLinks(vnet, topology).length * 44 + subnetsH
}

function isHubVnetRole(role: string): boolean {
  return role === 'hub' || role === 'hub-vnet' || role === 'transit' || role === 'transit-vnet'
}

function computePositions(topology: AzNetTopology): {
  connectedGroups: Record<string, BoxPosition>
  wans: Record<string, BoxPosition>
  vnets: Record<string, BoxPosition>
  vwanHubs: Record<string, BoxPosition>
  erLocations: Record<string, BoxPosition>
  sites: Record<string, BoxPosition>
} {
  const vnets: Record<string, BoxPosition> = {}
  const vwanHubs: Record<string, BoxPosition> = {}
  const erLocations: Record<string, BoxPosition> = {}
  const sites: Record<string, BoxPosition> = {}
  const wans: Record<string, BoxPosition> = {}
  const connectedGroups: Record<string, BoxPosition> = {}
  resolvedWans(topology.wans, topology.vwanHubs).forEach((wan, index) => {
    const saved = topology.wans ? topology.layout?.positions[topology.layout.mode]?.[wan.id] : undefined
    wans[wan.id] = { x: saved?.x ?? 190 + index * 480, y: saved?.y ?? 195, width: 250, height: 66 }
  })

  const spokes = topology.vnets.filter((v) => !isHubVnetRole(v.role))
  const hubs = topology.vnets.filter((v) => isHubVnetRole(v.role))

  spokes.forEach((v, idx) => {
    const w = 285
    const h = getVnetBoxHeight(v, topology)
    vnets[v.id] = {
      x: v.x ?? 80 + idx * 330,
      y: v.y ?? 45,
      width: w,
      height: h,
    }
  })

  hubs.forEach((v, idx) => {
    const w = 315
    const h = getVnetBoxHeight(v, topology)
    vnets[v.id] = {
      x: v.x ?? 260 + idx * 380,
      y: v.y ?? 275,
      width: w,
      height: h,
    }
  })

  topology.vwanHubs.forEach((h, idx) => {
    vwanHubs[h.id] = {
      x: h.x ?? 180 + idx * 340,
      y: h.y ?? 295,
      width: 240,
      height: 82,
    }
  })

  topology.erLocations.forEach((loc, idx) => {
    erLocations[loc.id] = {
      x: loc.x ?? 380 + idx * 320,
      y: loc.y ?? 530,
      width: 225,
      height: 82,
    }
  })

  topology.sites.forEach((s, idx) => {
    sites[s.id] = {
      x: s.x ?? 220 + idx * 360,
      y: s.y ?? 665,
      width: 235,
      height: 76,
    }
  })

  return { connectedGroups, wans, vnets, vwanHubs, erLocations, sites }
}

export function AzureNetDiagram({
  emptyActions,
  selectionActions,
  readOnly = false,
  topology,
  vpnUnderlays,
  frameRequest,
  faults = {},
  risks = {},
  onRisk,
  selected,
  onSelect,
  onClearSelection,
  onContextMenu,
  onMoveNode,
  onResetLayout,
  onTogglePeeringEnabled,
  onUpdatePeeringFlag,
  onUpdateRouteTable,
  onAssociateSubnetRouteTable,
  onOpenEditorForEntity,
  onOpenVnetConnection,
  onShowRouteMapRules,
  forwardTrace,
  reverseTrace,
  additionalForwardTraces = [],
  additionalReverseTraces = [],
  diagnostics,
  showDiagnosticBadges,
  onShowIssues,
  onClearHighlights,
}: AzureNetDiagramProps) {
  const { connectionStyle } = useCanvasPresentation()
  const shellRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const tooltipId = useId()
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
  useEffect(() => () => {
    clearTimeout(policyTimer.current)
    if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current)
  }, [])
  const [zoom, setZoom] = useWorkspaceEditorState('aznet.zoom', 1)
  const [pan, setPan] = useWorkspaceEditorState('aznet.pan', { x: 0, y: 0 })
  const [focusSelection, setFocusSelection] = useState<AzSelectedEntity>()
  const [hoverPopover, setHoverPopover] = useState<
    | { kind: 'peering'; peeringId: string; x: number; y: number }
    | { kind: 'route-table'; vnetId: string; subnetId: string; routeTableId: string; x: number; y: number }
    | { kind: 'subnet'; vnetId: string; subnetId: string; x: number; y: number }
    | null
  >(null)

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }

  const scheduleClosePopover = () => {
    clearHoverTimer()
    hoverTimerRef.current = window.setTimeout(() => {
      setHoverPopover(null)
    }, 180)
  }

  const getRelativePopoverPosition = (clientX: number, clientY: number) => {
    const shell = shellRef.current
    if (!shell) return { x: 24, y: 24 }
    const rect = shell.getBoundingClientRect()
    const x = Math.min(Math.max(12, clientX - rect.left + 10), Math.max(12, rect.width - 335))
    const y = Math.min(Math.max(12, clientY - rect.top + 10), Math.max(12, rect.height - 260))
    return { x, y }
  }
  const [dragState, setDragState] = useState<
    | {
        mode: 'node'
        nodeKind: 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site'
        nodeId: string
        startMouseX: number
        startMouseY: number
        origX: number
        origY: number
      }
    | {
        mode: 'pan'
        startMouseX: number
        startMouseY: number
        origPanX: number
        origPanY: number
      }
    | null
  >(null)

  const [preview, setPreview] = useState<{ kind: 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site'; id: string; x: number; y: number } | null>(null)
  const dragPointerId = useRef<number | null>(null)
  const suppressBackgroundClick = useRef(false)
  const clearDrag = (event?: { pointerId: number }) => {
    if (event && event.pointerId !== dragPointerId.current) return
    dragPointerId.current = null
    setPreview(null)
    setDragState(null)
  }
  useEffect(() => {
    if (!dragState) return
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { dragPointerId.current = null; setPreview(null); setDragState(null) }
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [dragState])
  const [groupScene, setGroupScene] = useState<typeof import('./connected-group-links')>()
  const hasGroups = !!topology.connectedGroups?.length
  useEffect(() => {
    if (!hasGroups || groupScene) return
    let active = true
    void import('./connected-group-links').then((module) => { if (active) setGroupScene(module) })
    return () => { active = false }
  }, [hasGroups, groupScene])
  const positions = computePositions(topology)
  positions.connectedGroups = groupScene?.connectedGroupBoxes(topology) ?? {}
  const frameGuidance = useEffectEvent(() => {
    const box = frameRequest && positions.vnets[frameRequest.vnetId]
    if (box) { setZoom(1); setPan({ x: box.x - 100, y: box.y - 100 }) }
  })
  useEffect(() => {
    if (!frameRequest) return
    const frame = requestAnimationFrame(() => frameGuidance())
    return () => cancelAnimationFrame(frame)
  }, [frameRequest])
  if (preview) {
    const collection = preview.kind === 'connected-group' ? positions.connectedGroups : preview.kind === 'wan' ? positions.wans : preview.kind === 'vnet' ? positions.vnets : preview.kind === 'vwan-hub' ? positions.vwanHubs : preview.kind === 'er-location' ? positions.erLocations : positions.sites
    if (collection[preview.id]) collection[preview.id] = { ...collection[preview.id], x: preview.x, y: preview.y }
  }
  const openKeyboardContext = (event: KeyboardEvent<SVGGElement>, entity: AzSelectedEntity, onActivate?: () => void) => {
    if (event.key === 'Escape' && dragState) {
      event.preventDefault()
      clearDrag()
      return
    }
    if (!onActivate && event.target === event.currentTarget && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      if (readOnly) return
      const node = entity.kind === 'connected-group' ? { kind: 'connected-group' as const, id: entity.groupId, box: positions.connectedGroups[entity.groupId] }
        : entity.kind === 'wan' ? { kind: 'wan' as const, id: entity.wanId, box: positions.wans[entity.wanId] }
        : entity.kind === 'vnet' ? { kind: 'vnet' as const, id: entity.vnetId, box: positions.vnets[entity.vnetId] }
        : entity.kind === 'vwan-hub' ? { kind: 'vwan-hub' as const, id: entity.hubId, box: positions.vwanHubs[entity.hubId] }
          : entity.kind === 'er-location' ? { kind: 'er-location' as const, id: entity.locationId, box: positions.erLocations[entity.locationId] }
            : entity.kind === 'site' ? { kind: 'site' as const, id: entity.siteId, box: positions.sites[entity.siteId] } : null
      if (node && !dragState) {
        event.preventDefault()
        event.stopPropagation()
        const step = event.shiftKey ? 20 : 5
        onMoveNode(node.kind, node.id, node.box.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
          node.box.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0))
      }
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (onActivate) onActivate()
      else onSelect(entity)
      return
    }
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    onSelect(entity)
    onContextMenu?.({ kind: 'entity', entity, x: rect.left + 20, y: rect.top + 20 })
  }

  const forwardTraces = [...(forwardTrace ? [forwardTrace] : []), ...additionalForwardTraces]
  const reverseTraces = [...(reverseTrace ? [reverseTrace] : []), ...additionalReverseTraces]
  const forwardEdges = new Set(forwardTraces.flatMap((trace) => trace.traversedEdgeIds))
  const reverseEdges = new Set(reverseTraces.flatMap((trace) => trace.traversedEdgeIds))
  const forwardSubnets = new Set(
    forwardTraces.flatMap((trace) => trace.hops).map((h) => h.subnetId).filter((s): s is string => Boolean(s)),
  )
  const reverseSubnets = new Set(
    reverseTraces.flatMap((trace) => trace.hops).map((h) => h.subnetId).filter((s): s is string => Boolean(s)),
  )

  const hasActiveHighlights =
    Boolean(selected) || forwardTraces.length > 0 || reverseTraces.length > 0 ||
    (showDiagnosticBadges && diagnostics.some((d) => d.severity !== 'info'))
  const selectedDeviceId = selected?.kind === 'gateway' ? selected.gatewayId
    : selected?.kind === 'route-server' ? selected.routeServerId
      : selected?.kind === 'appliance' ? selected.applianceId : undefined

  const findingsForNode = (kind: 'vnet' | 'vwan-hub' | 'er-location' | 'site', id: string) =>
    showDiagnosticBadges ? diagnostics.filter((finding) => {
      if (finding.severity === 'info') return false
      const members = finding.occurrences ?? [finding]
      const endpoints = members.flatMap((entry) => [entry.sampleFlow?.source, entry.sampleFlow?.destination])
      if (kind === 'vnet') {
        const peering = finding.peeringId && topology.vnetPeerings.find((p) => p.id === finding.peeringId)
        return members.some((entry) => entry.vnetId === id) || (peering && (peering.vnetAId === id || peering.vnetBId === id)) ||
          endpoints.some((ref) => ref?.kind === 'subnet' && ref.vnetId === id)
      }
      if (kind === 'site') return endpoints.some((ref) => ref?.kind === 'site' && ref.siteId === id)
      if (kind === 'vwan-hub') return endpoints.some((ref) => ref?.kind === 'vwanHub' && ref.hubId === id)
      return finding.erLocationId === id
    }) : []

  const diagnosticNodes = [
    ...topology.vnets.map((node) => ({ kind: 'vnet' as const, id: node.id, name: node.name, box: positions.vnets[node.id] })),
    ...topology.vwanHubs.map((node) => ({ kind: 'vwan-hub' as const, id: node.id, name: node.name, box: positions.vwanHubs[node.id] })),
    ...topology.erLocations.map((node) => ({ kind: 'er-location' as const, id: node.id, name: node.name, box: positions.erLocations[node.id] })),
    ...topology.sites.map((node) => ({ kind: 'site' as const, id: node.id, name: node.name, box: positions.sites[node.id] })),
  ]

  const clientToSvgDelta = (dx: number, dy: number) => {
    const svg = svgRef.current
    if (!svg) return { dx, dy }
    const rect = svg.getBoundingClientRect()
    const scaleX = (1180 / zoom) / Math.max(rect.width, 1)
    const scaleY = (790 / zoom) / Math.max(rect.height, 1)
    return { dx: dx * scaleX, dy: dy * scaleY }
  }

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || e.pointerId !== dragPointerId.current) return
    if (dragState.mode === 'pan') {
      if (Math.hypot(e.clientX - dragState.startMouseX, e.clientY - dragState.startMouseY) >= 4) suppressBackgroundClick.current = true
      const { dx, dy } = clientToSvgDelta(
        e.clientX - dragState.startMouseX,
        e.clientY - dragState.startMouseY,
      )
      setPan({ x: dragState.origPanX - dx, y: dragState.origPanY - dy })
    } else {
      const { dx, dy } = clientToSvgDelta(
        e.clientX - dragState.startMouseX,
        e.clientY - dragState.startMouseY,
      )
      const next = { kind: dragState.nodeKind, id: dragState.nodeId, x: Math.round(dragState.origX + dx), y: Math.round(dragState.origY + dy) }
      setPreview(next)
    }
  }

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== dragPointerId.current) return
    if (dragState?.mode === 'pan' && Math.hypot(event.clientX - dragState.startMouseX, event.clientY - dragState.startMouseY) >= 4) suppressBackgroundClick.current = true
    // Include the completion event, even when the browser coalesced the last pointermove.
    if (dragState?.mode === 'node') {
      const { dx, dy } = clientToSvgDelta(event.clientX - dragState.startMouseX, event.clientY - dragState.startMouseY)
      const x = Math.round(dragState.origX + dx), y = Math.round(dragState.origY + dy)
      if (x !== dragState.origX || y !== dragState.origY) onMoveNode(dragState.nodeKind, dragState.nodeId, x, y)
    }
    clearDrag()
  }

  const [pixelsPerUnit, setPixelsPerUnit] = useState(1)
  useLayoutEffect(() => {
    const svg = svgRef.current!
    const updateScale = () => {
      const matrix = svg.getScreenCTM()
      if (matrix) setPixelsPerUnit(Math.hypot(matrix.a, matrix.b))
    }
    updateScale()
    const observer = new ResizeObserver(updateScale)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [zoom])

  const motionBoxes = new Map<string, BoxPosition>([
    ...Object.entries(positions.vnets).map(([id, box]) => [`vnet:${id}`, box] as const),
    ...Object.entries(positions.vwanHubs).map(([id, box]) => [`vwan-hub:${id}`, box] as const),
    ...Object.entries(positions.erLocations).map(([id, box]) => [`er-location:${id}`, box] as const),
    ...Object.entries(positions.sites).map(([id, box]) => [`site:${id}`, box] as const),
  ])
  const deviceOwners = new Map(topology.vnets.flatMap((vnet) =>
    [...vnet.gateways, ...vnet.appliances].map((device) => [device.id, `vnet:${vnet.id}`] as const),
  ))
  const targetKey = (kind: string, id: string) =>
    kind === 'site' || kind === 'vwan-hub' ? `${kind}:${id}` : deviceOwners.get(id)
  const groupLinks = useMemo(() => groupScene?.connectedGroupLinks(topology) ?? [], [groupScene, topology])
  const visibleGroupLinks = groupLinks.filter((link) => forwardEdges.has(link.id) || reverseEdges.has(link.id) ||
    (selected?.kind === 'connected-group' ? link.groupIds.includes(selected.groupId)
      : selected && 'vnetId' in selected && [link.from, link.to].includes(`vnet:${selected.vnetId}`)))
  const connections = [
    ...visibleGroupLinks,
    ...azInterHubLinks(topology),
    ...topology.vnetPeerings.map((link) => ({ id: link.id, from: `vnet:${link.vnetAId}`, to: `vnet:${link.vnetBId}` })),
    ...topology.vnets.flatMap((vnet) => vnet.vwanHubAttachment ? [{
      id: `vhub-attach:${vnet.id}:${vnet.vwanHubAttachment.hubId}`, from: `vnet:${vnet.id}`, to: `vwan-hub:${vnet.vwanHubAttachment.hubId}`,
    }] : []),
    ...topology.erLinks.map((link) => ({ id: link.id, from: `er-location:${link.locationId}`, to: targetKey(link.targetKind, link.targetId) })),
    ...(topology.erGlobalReachLinks ?? []).map((link) => ({ id: link.id, from: `er-location:${link.locationAId}`, to: `er-location:${link.locationBId}` })),
    ...topology.vpnConnections.map((link) => ({ id: link.id, from: `site:${link.siteId}`, to: targetKey(link.targetKind, link.targetId) })),
    ...topology.siteLinks.map((link) => ({ id: link.id, from: `site:${link.siteAId}`, to: `site:${link.siteBId}` })),
  ]
  const pairKey = (from: string, to?: string) => JSON.stringify([from, to].sort())
  const connectionCurves = new Map(connections.flatMap((link) => {
    const a = motionBoxes.get(link.from), b = link.to && motionBoxes.get(link.to)
    if (!a || !b || !link.to) return []
    const siblings = connections.filter((other) => pairKey(other.from, other.to) === pairKey(link.from, link.to))
    const index = siblings.indexOf(link)
    const parallelBend = siblings.length > 1 ? (index - (siblings.length - 1) / 2) * 70 : 0
    const bend = connectionBend(connectionStyle, parallelBend, index, siblings.length) * (link.from < link.to ? 1 : -1)
    return [[link.id, { from: link.from, to: link.to, curve: diagramCurve(centerOfBox(a), centerOfBox(b),
      { x: a.width / 2, y: a.height / 2 }, { x: b.width / 2, y: b.height / 2 }, bend) }] as const]
  }))
  for (const connection of topology.vpnConnections) {
    const path = connection.underlay
    const current = connectionCurves.get(connection.id)
    const er = topology.erLinks.find((link) => link.id === path?.azureLinkId)
    const location = er && positions.erLocations[er.locationId]
    const site = positions.sites[connection.siteId]
    const target = current && motionBoxes.get(current.to)
    if (!path || !current || !location || !site || !target) continue
    const waypoint = { x: location.x + location.width + 22, y: location.y + location.height / 2 }
    const first = diagramCurve(centerOfBox(site), waypoint, { x: site.width / 2, y: site.height / 2 }, { x: 1, y: 1 }, 28)
    const second = diagramCurve(waypoint, centerOfBox(target), { x: 1, y: 1 }, { x: target.width / 2, y: target.height / 2 }, 28)
    connectionCurves.set(connection.id, { ...current, curve: {
      ...first, end: second.end, d: `${first.d} L ${second.start.x} ${second.start.y} ${second.d.replace(/^M [^Q]+/, '')}`,
      label: { x: waypoint.x + 12, y: waypoint.y },
      at: (t: number) => t < 0.5 ? first.at(t * 2) : second.at((t - 0.5) * 2),
    } })
  }
  const occupied = [...motionBoxes.values(), ...[...connectionCurves.values()].map(({ curve }) => ({
    x: curve.label.x - 80, y: curve.label.y - 18, width: 160, height: 36,
  }))]
  for (const [id, box] of Object.entries(positions.wans)) {
    if (topology.wans && topology.layout?.positions[topology.layout.mode]?.[id] || preview?.kind === 'wan' && preview.id === id) continue
    for (let attempt = 0; attempt < 20 && occupied.some((other) =>
      box.x < other.x + other.width + 8 && box.x + box.width + 8 > other.x
      && box.y < other.y + other.height + 8 && box.y + box.height + 8 > other.y); attempt++) box.x += box.width + 30
    occupied.push(box)
  }
  groupScene?.placeConnectedGroupBoxes(topology, positions.connectedGroups, occupied, preview?.kind === 'connected-group' ? preview.id : undefined)
  const fitBounds = fitDiagram([...motionBoxes.values(), ...Object.values(positions.wans), ...Object.values(positions.connectedGroups)], 1180 / 790)
  const fitZoom = 1180 / fitBounds.width
  const availableZoomLimits = { ...zoomLimits, minZoom: Math.min(zoomLimits.minZoom, fitZoom, zoom) }
  useCanvasZoom({
    svgRef, zoom, onZoom: (next) => { closePolicyPreview(); setHoverPopover(null); setZoom(next) }, ...availableZoomLimits,
    onPan: (delta) => setPan((value) => ({ x: value.x + delta.x, y: value.y + delta.y })),
    isDragging: () => dragPointerId.current !== null,
  })
  const resolveFocus = (entity?: AzSelectedEntity): { name: string; node?: string; connectionId?: string } | undefined => {
    if (!entity) return
    const nodeKey = 'vnetId' in entity ? `vnet:${entity.vnetId}`
      : entity.kind === 'vwan-hub' ? `vwan-hub:${entity.hubId}`
        : entity.kind === 'er-location' ? `er-location:${entity.locationId}`
          : entity.kind === 'site' ? `site:${entity.siteId}` : undefined
    if (nodeKey) {
      const node = diagnosticNodes.find((node) => `${node.kind}:${node.id}` === nodeKey)
      return node ? { name: node.name, node: nodeKey } : undefined
    }
    const id = entity.kind === 'peering' ? entity.peeringId
      : entity.kind === 'er-link' || entity.kind === 'er-global-reach-link' ? entity.linkId
        : entity.kind === 'vpn-connection' ? entity.connectionId
          : entity.kind === 'site-link' ? entity.siteLinkId : undefined
    const link = [...topology.vnetPeerings, ...topology.erLinks, ...(topology.erGlobalReachLinks ?? []),
      ...topology.vpnConnections, ...topology.siteLinks].find((link) => link.id === id)
    return link && connectionCurves.has(link.id) ? { name: link.name, connectionId: link.id } : undefined
  }
  const focusCandidate = resolveFocus(selected)
  const focusTarget = resolveFocus(focusSelection)
  const disabledDevices = new Set(topology.vnets.flatMap((vnet) => vnet.gateways.filter((gateway) => !gateway.enabled).map((gateway) => gateway.id)))
  const prominent = new Set([
    ...forwardEdges, ...reverseEdges, ...Object.keys(faults),
    ...topology.vnetPeerings.filter((link) => !link.enabled || !link.aToB.allowVirtualNetworkAccess || !link.bToA.allowVirtualNetworkAccess).map((link) => link.id),
    ...[...topology.erLinks, ...topology.vpnConnections].filter((link) => !link.enabled || disabledDevices.has(link.targetId) || faults[link.targetId]).map((link) => link.id),
    ...[...(topology.erGlobalReachLinks ?? []), ...topology.siteLinks].filter((link) => !link.enabled).map((link) => link.id),
    ...(showDiagnosticBadges ? diagnostics.flatMap((finding) => (finding.occurrences ?? [finding])
      .filter((finding) => finding.severity !== 'info').flatMap((finding) => [finding.peeringId, finding.erLinkId]).filter((id): id is string => !!id)) : []),
    ...(focusCandidate?.connectionId ? [focusCandidate.connectionId] : []),
  ])
  const dimmedConnections = new Set([...connectionCurves].filter(([id, edge]) => focusTarget
    && id !== focusTarget.connectionId && edge.from !== focusTarget.node && edge.to !== focusTarget.node
    && !prominent.has(id) && !faults[edge.from.slice(edge.from.indexOf(':') + 1)] && !faults[edge.to.slice(edge.to.indexOf(':') + 1)])
    .map(([id]) => id))
  const focusAttributes = (id: string) => ({
    'data-canvas-connection-id': id,
    'data-connection-dimmed': dimmedConnections.has(id) ? 'true' : undefined,
  })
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
    const box = positions.vnets[vnet.id]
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
    const activate = () => { closePolicyPreview(); setHoverPopover(null); onShowRouteMapRules?.(marker.selection) }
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
        onPointerEnter={(event) => { cancelPolicyClose(); setHoverPopover(null); setPolicyPreview({ id: marker.id, anchor: event.currentTarget }) }}
        onPointerLeave={leavePolicyPreview}
        onFocus={(event) => { cancelPolicyClose(); setPolicyPreview({ id: marker.id, anchor: event.currentTarget }) }}
        onBlur={closePolicyPreview}>
        <rect x="-23" y="-11" width="46" height="22" rx="7" />
        <path className="policy-filter" d="M -17 -5 H -7 L -10 0 V 5 L -14 3 V 0 Z" />
        <text x="7" y="4">{t(direction === 'inbound' ? 'IN' : 'OUT')}</text>
      </DiagramButton>
    </Fragment>
  }
  const motionEdges = new Map<string, MotionSegment>()
  const addMotionEdge = (id: string, from: string | undefined, to: string | undefined) => {
    const edge = connectionCurves.get(id)
    if (!edge || !from || !to) return
    const curve = edge.from === from ? edge.curve : reverseCurve(edge.curve)
    motionEdges.set(id, { id, from, to, start: curve.start, end: curve.end, control: curve.control })
  }
  for (const link of azInterHubLinks(topology)) addMotionEdge(link.id, link.from, link.to)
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

  const viewW = 1180 / zoom
  const viewH = 790 / zoom
  const unavailableVisual = t('Optional canvas visual unavailable. Reconnect and reload to retry; routing results remain available.')

  return (
    <div ref={shellRef} className="aznet-canvas-shell" data-testid="aznet-canvas-shell">
      {!readOnly && selectionActions}
      {!readOnly && !topology.vnets.length && !topology.vwanHubs.length && !topology.sites.length && !topology.erLocations.length && emptyActions}
      <svg
        ref={svgRef}
        className="aznet-diagram-svg"
        data-testid="aznet-diagram-svg"
        data-learning-canvas
        role="group"
        tabIndex={0}
        aria-label={t('Interactive Azure networking topology')}
        aria-description={t('Canvas zoom shortcuts: Ctrl+plus/minus or mouse wheel. Gestures apply only inside the canvas.')}
        viewBox={`${pan.x} ${pan.y} ${viewW} ${viewH}`}
        onPointerDownCapture={(event) => {
          closePolicyPreview()
          if (readOnly && event.target !== event.currentTarget) { event.stopPropagation(); return }
          if (event.button !== 0 || dragPointerId.current !== null) {
            if (event.button !== 2) { event.preventDefault(); event.stopPropagation() }
            return
          }
          suppressBackgroundClick.current = false
          dragPointerId.current = event.pointerId
          if (event.target instanceof Element) event.target.setPointerCapture(event.pointerId)
        }}
        onPointerDown={(e) => {
          setHoverPopover(null)
          if (e.button === 0 && e.target === svgRef.current) {
            setDragState({
              mode: 'pan',
              startMouseX: e.clientX,
              startMouseY: e.clientY,
              origPanX: pan.x,
              origPanY: pan.y,
            })
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={clearDrag}
        onLostPointerCapture={clearDrag}
        onClick={(event) => {
          if (event.target === event.currentTarget && !suppressBackgroundClick.current) onClearSelection()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
          event.preventDefault()
          event.stopPropagation()
          if (dragState) { clearDrag(); suppressBackgroundClick.current = true; return }
          closePolicyPreview()
          setHoverPopover(null)
          onClearSelection()
        }}
        onContextMenu={(e) => {
          if (!onContextMenu) return
          e.preventDefault()
          const svg = svgRef.current
          let svgX = 320
          let svgY = 180
          if (svg) {
            const rect = svg.getBoundingClientRect()
            const scaleX = (1180 / zoom) / Math.max(rect.width, 1)
            const scaleY = (790 / zoom) / Math.max(rect.height, 1)
            svgX = Math.round(pan.x + (e.clientX - rect.left) * scaleX)
            svgY = Math.round(pan.y + (e.clientY - rect.top) * scaleY)
          }
          onContextMenu({
            kind: 'canvas',
            x: e.clientX,
            y: e.clientY,
            svgX,
            svgY,
          })
        }}
      >
        <CanvasBackground
          x={pan.x - 1000}
          y={pan.y - 1000}
          width={viewW + 2000}
          height={viewH + 2000}
        />

        {/* 1. VNet Peerings */}
        {!!topology.connectedGroups?.length && <Suspense fallback={null}><ConnectedGroupScene layer="edges"
          topology={topology} groups={positions.connectedGroups} vnets={positions.vnets} selected={selected}
          links={visibleGroupLinks} curves={connectionCurves} forwardEdges={forwardEdges} reverseEdges={reverseEdges}
          dimmedConnections={dimmedConnections} /></Suspense>}
        {topology.vnetPeerings.map((peering) => {
          const boxA = positions.vnets[peering.vnetAId]
          const boxB = positions.vnets[peering.vnetBId]
          if (!boxA || !boxB) return null
          const curve = connectionCurves.get(peering.id)!.curve
          const { x: midX, y: midY } = curve.label
          const isSelected = selected?.kind === 'peering' && selected.peeringId === peering.id
          const inForward = forwardEdges.has(peering.id)
          const inReverse = reverseEdges.has(peering.id)
          const hasFinding =
            showDiagnosticBadges && diagnostics.some((d) => d.peeringId === peering.id && d.severity !== 'info')
          const brokenAccess =
            !peering.enabled ||
            !peering.aToB.allowVirtualNetworkAccess ||
            !peering.bToA.allowVirtualNetworkAccess

          let stroke = 'var(--info)'
          if (brokenAccess || hasFinding) stroke = 'var(--error)'
          if (inReverse) stroke = 'var(--return)'
          if (inForward) stroke = 'var(--forward)'

          const flagsSummary: string[] = []
          if (peering.aToB.allowGatewayTransit || peering.bToA.allowGatewayTransit) {
            flagsSummary.push('GW-Transit')
          }
          if (peering.aToB.allowForwardedTraffic && peering.bToA.allowForwardedTraffic) {
            flagsSummary.push('Fwd:✓')
          } else {
            flagsSummary.push('Fwd:Partial/Off')
          }
          if (brokenAccess) {
            flagsSummary.push('VNetAccess:OFF')
          }

          return (
            <DiagramButton
              key={peering.id}
              {...focusAttributes(peering.id)}
              className="aznet-edge-group"
              data-testid={`aznet-peering-${peering.id}`}
              role="button"
              tabIndex={0}
              aria-label={`Select peering ${peering.name}`}
              aria-pressed={isSelected}
              onKeyDown={(event) => openKeyboardContext(event, { kind: 'peering', peeringId: peering.id })}
              onMouseEnter={(e) => {
                clearHoverTimer()
                const pos = getRelativePopoverPosition(e.clientX, e.clientY)
                setHoverPopover({
                  kind: 'peering',
                  peeringId: peering.id,
                  x: pos.x,
                  y: pos.y,
                })
              }}
              onMouseLeave={scheduleClosePopover}
              onClick={(e) => {
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'peering', peeringId: peering.id }
                onSelect(entity)
                const pos = getRelativePopoverPosition(e.clientX, e.clientY)
                setHoverPopover({
                  kind: 'peering',
                  peeringId: peering.id,
                  x: pos.x,
                  y: pos.y,
                })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setHoverPopover(null)
                onSelect({ kind: 'peering', peeringId: peering.id })
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity: { kind: 'peering', peeringId: peering.id },
                })
              }}
              style={{ cursor: 'pointer' }}
            >
              <CanvasEdgeSelection selected={isSelected} path={curve.d} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4 : 2.5}
                strokeDasharray={brokenAccess ? '6 5' : inReverse && !inForward ? '7 4' : undefined}
              />
              <rect
                data-testid={`aznet-peering-pill-${peering.id}`}
                x={midX - 66}
                y={midY - 11}
                width={132}
                height={22}
                rx={6}
                fill={brokenAccess || hasFinding ? 'var(--error-surface)' : 'var(--surface)'}
                stroke={stroke}
                strokeWidth={1.3}
              />
              <text
                x={midX}
                y={midY + 4}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill="var(--text)"
              >
                Peer · {flagsSummary.join(' · ')}
              </text>
            </DiagramButton>
          )
        })}

        {topology.vwanHubs.length > 1 && <Suspense fallback={null}><WanFabricScene topology={topology}
          curves={connectionCurves} selected={selected} forwardEdges={forwardEdges} reverseEdges={reverseEdges}
          dimmedConnections={dimmedConnections} /></Suspense>}
        {/* 2. VNet-to-vWAN Hub Attachments */}
        {topology.vnets.map((vnet) => {
          const att = vnet.vwanHubAttachment
          if (!att) return null
          const edgeId = `vhub-attach:${vnet.id}:${att.hubId}`
          const curve = connectionCurves.get(edgeId)?.curve
          if (!curve) return null
          const inForward = forwardEdges.has(edgeId)
          const inReverse = reverseEdges.has(edgeId)
          const entity = { kind: 'vnet' as const, vnetId: vnet.id }
          const activate = () => {
            if (!readOnly && onOpenVnetConnection) onOpenVnetConnection(vnet.id)
            else onSelect(entity)
          }
          return <DiagramButton key={edgeId} {...focusAttributes(edgeId)}
            className="aznet-edge-group" data-testid={`aznet-vnet-connection-${vnet.id}`}
            role="button" tabIndex={0} aria-label={t('Configure virtual hub connection') + ` ${vnet.name}`}
            aria-pressed={selected?.kind === 'vnet' && selected.vnetId === vnet.id}
            onClick={(event) => { event.stopPropagation(); activate() }}
            onKeyDown={(event) => openKeyboardContext(event, entity, activate)}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onContextMenu?.({ kind: 'entity', entity, x: event.clientX, y: event.clientY })
            }}>
            <CanvasEdgeSelection selected={selected?.kind === 'vnet' && selected.vnetId === vnet.id} path={curve.d} />
            <path className="aznet-edge-path" d={curve.d} fill="none"
              stroke={inForward ? 'var(--forward)' : inReverse ? 'var(--return)' : 'var(--info)'}
              strokeWidth={inForward || inReverse ? 4 : 2.5}
              strokeDasharray={!att.enabled ? '6 5' : inReverse && !inForward ? '7 4' : undefined} />
            <rect x={curve.label.x - 62} y={curve.label.y - 11} width={124} height={22} rx={6}
              fill="var(--surface)" stroke="var(--info)" />
            <text x={curve.label.x} y={curve.label.y + 4} textAnchor="middle" fontSize={10} fill="var(--text)">
              {t('VNet connection')}{!att.enabled ? t(' (down)') : ''}
            </text>
          </DiagramButton>
        })}

        {/* 3. ExpressRoute Links (via MSEE Locations) */}
        {topology.erLinks.map((link) => {
          const locBox = positions.erLocations[link.locationId]
          if (!locBox) return null
          let targetBox: BoxPosition | undefined
          if (link.targetKind === 'site') {
            targetBox = positions.sites[link.targetId]
          } else if (link.targetKind === 'vwan-hub') {
            targetBox = positions.vwanHubs[link.targetId]
          } else {
            const ownerVnet = topology.vnets.find((v) =>
              v.gateways.some((g) => g.id === link.targetId),
            )
            if (ownerVnet) targetBox = positions.vnets[ownerVnet.id]
          }
          if (!targetBox) return null
          const curve = connectionCurves.get(link.id)!.curve
          const { x: midX, y: midY } = curve.label
          const inForward = forwardEdges.has(link.id)
          const inReverse = reverseEdges.has(link.id)
          const isSelected = selected?.kind === 'er-link' && selected.linkId === link.id
          const hasSkuMismatch =
            showDiagnosticBadges &&
            diagnostics.some((d) => d.category === 'er-sku-regional-mismatch' && d.erLinkId === link.id)
          const stroke = !link.enabled
            ? 'var(--link)'
            : hasSkuMismatch
              ? 'var(--error)'
              : inForward
                  ? 'var(--forward)'
                  : inReverse
                    ? 'var(--return)'
                    : 'var(--warning)'
          return (
            <DiagramButton
              key={link.id}
              {...focusAttributes(link.id)}
              className="aznet-edge-group"
              data-testid={`aznet-erlink-${link.id}`}
              role="button"
              tabIndex={0}
              aria-label={`Select ${link.targetKind === 'site' ? 'ExpressRoute link' : 'ER connection'} ${link.name}`}
              aria-pressed={isSelected}
              onKeyDown={(e) => openKeyboardContext(e, { kind: 'er-link', linkId: link.id })}
              onClick={(e) => {
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'er-link', linkId: link.id }
                onSelect(entity)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'er-link', linkId: link.id }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'pointer' }}
            >
              <CanvasEdgeSelection selected={isSelected} path={curve.d} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4.2 : 2.8}
                strokeDasharray={!link.enabled || hasSkuMismatch ? '5 4' : inReverse && !inForward ? '7 4' : undefined}
              />
              <rect
                x={midX - 48}
                y={midY - 9}
                width={96}
                height={18}
                rx={5}
                fill={hasSkuMismatch ? 'var(--error-surface)' : 'var(--warning-surface)'}
                stroke={stroke}
                strokeWidth={1.1}
              />
              <text
                x={midX}
                y={midY + 3.5}
                textAnchor="middle"
                fontSize={9}
                fontWeight={600}
                fill={hasSkuMismatch ? 'var(--error)' : 'var(--warning)'}
              >
                ER{link.weight ? ` · W:${link.weight}` : ''}
                {link.prepend?.length ? ` · +${link.prepend.length}AS` : ''}
                {hasSkuMismatch ? ' · ! SKU' : ''}
                {!link.enabled ? ' · OFF' : ''}
              </text>
            </DiagramButton>
          )
        })}

        {/* 3b. ExpressRoute Global Reach Links between ER Locations (#45) */}
        {(topology.erGlobalReachLinks ?? []).map((grLink) => {
          const boxA = positions.erLocations[grLink.locationAId]
          const boxB = positions.erLocations[grLink.locationBId]
          if (!boxA || !boxB) return null
          const curve = connectionCurves.get(grLink.id)!.curve
          const { x: midX, y: midY } = curve.label
          const inForward = forwardEdges.has(grLink.id)
          const inReverse = reverseEdges.has(grLink.id)
          const isSelected =
            selected?.kind === 'er-global-reach-link' && selected.linkId === grLink.id
          const stroke = !grLink.enabled
            ? 'var(--link)'
            : inForward
                ? 'var(--forward)'
                : inReverse
                  ? 'var(--return)'
                  : 'var(--info)'
          return (
            <DiagramButton
              key={grLink.id}
              {...focusAttributes(grLink.id)}
              className="aznet-edge-group"
              data-testid={`aznet-ergrlink-${grLink.id}`}
              role="button"
              tabIndex={0}
              aria-label={`Select Global Reach link ${grLink.name}`}
              aria-pressed={isSelected}
              onKeyDown={(event) => openKeyboardContext(event, { kind: 'er-global-reach-link', linkId: grLink.id })}
              onClick={(e) => {
                e.stopPropagation()
                const entity: AzSelectedEntity = {
                  kind: 'er-global-reach-link',
                  linkId: grLink.id,
                }
                onSelect(entity)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = {
                  kind: 'er-global-reach-link',
                  linkId: grLink.id,
                }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'pointer' }}
            >
              <CanvasEdgeSelection selected={isSelected} path={curve.d} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4 : 2.6}
                strokeDasharray="6 3"
              />
              <rect
                x={midX - 50}
                y={midY - 9}
                width={100}
                height={18}
                rx={5}
                fill="var(--surface-muted)"
                stroke={stroke}
                strokeWidth={1.1}
              />
              <text
                x={midX}
                y={midY + 3.5}
                textAnchor="middle"
                fontSize={8.5}
                fontWeight={700}
                fill="var(--info)"
              >
                🌐 Global Reach{!grLink.enabled ? ' · OFF' : ''}
              </text>
            </DiagramButton>
          )
        })}

        {/* 4. S2S VPN / SD-WAN Overlay Connections */}
        {topology.vpnConnections.map((conn) => {
          const siteBox = positions.sites[conn.siteId]
          if (!siteBox) return null
          let targetBox: BoxPosition | undefined
          if (conn.targetKind === 'vwan-hub') {
            targetBox = positions.vwanHubs[conn.targetId]
          } else if (conn.targetKind === 'vnet-gateway') {
            const ownerVnet = topology.vnets.find((v) =>
              v.gateways.some((g) => g.id === conn.targetId),
            )
            if (ownerVnet) targetBox = positions.vnets[ownerVnet.id]
          } else {
            const ownerVnet = topology.vnets.find((v) =>
              v.appliances.some((a) => a.id === conn.targetId),
            )
            if (ownerVnet) targetBox = positions.vnets[ownerVnet.id]
          }
          if (!targetBox) return null
          const curve = connectionCurves.get(conn.id)!.curve
          const { x: midX, y: midY } = curve.label
          const inForward = forwardEdges.has(conn.id)
          const inReverse = reverseEdges.has(conn.id)
          const isSelected =
            selected?.kind === 'vpn-connection' && selected.connectionId === conn.id
          const underlay = vpnUnderlays?.[conn.id]
          const unavailable = underlay && underlay.state !== 'available'
          const stroke = !conn.enabled || unavailable
            ? 'var(--link)'
            : inForward
                ? 'var(--forward)'
                : inReverse
                  ? 'var(--return)'
                  : 'var(--purple)'
          return (
            <DiagramButton
              key={conn.id}
              {...focusAttributes(conn.id)}
              className="aznet-edge-group"
              data-testid={`aznet-vpnconn-${conn.id}`}
              role="button"
              tabIndex={0}
              aria-label={`Select ${conn.underlay || conn.useLocalAzureIpAddress ? 'VPN over ER' : conn.transport === 'SDWAN' ? 'SD-WAN' : 'VPN'} connection ${conn.name}`}
              aria-pressed={isSelected}
              onKeyDown={(event) => openKeyboardContext(event, { kind: 'vpn-connection', connectionId: conn.id })}
              onClick={(e) => {
                e.stopPropagation()
                const entity: AzSelectedEntity = {
                  kind: 'vpn-connection',
                  connectionId: conn.id,
                }
                onSelect(entity)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = {
                  kind: 'vpn-connection',
                  connectionId: conn.id,
                }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'pointer' }}
            >
              <CanvasEdgeSelection selected={isSelected} path={curve.d} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 3.8 : 2.2}
                strokeDasharray="6 4"
              />
              <rect
                x={midX - (unavailable ? 96 : conn.underlay ? 66 : 42)}
                y={midY - 9}
                width={unavailable ? 192 : conn.underlay ? 132 : 84}
                height={18}
                rx={5}
                fill="var(--surface-muted)"
                stroke={stroke}
                strokeWidth={1.1}
              />
              <text
                x={midX}
                y={midY + 3.5}
                textAnchor="middle"
                fontSize={9}
                fontWeight={600}
                fill="var(--purple)"
              >
                {conn.underlay || conn.useLocalAzureIpAddress ? 'VPN over ER' : conn.transport === 'SDWAN' ? 'SD-WAN' : 'VPN'} · {conn.bgpEnabled ? 'BGP' : 'Static'}
                {!conn.enabled ? ' · OFF' : ''}
                {conn.enabled && unavailable ? underlay.state === 'not-assessed' ? ' · NOT ASSESSED' : ' · UNDERLAY OFF' : ''}
              </text>
            </DiagramButton>
          )
        })}

        {/* 5. Site-to-Site Links */}
        {topology.siteLinks.map((sLink) => {
          const boxA = positions.sites[sLink.siteAId]
          const boxB = positions.sites[sLink.siteBId]
          if (!boxA || !boxB) return null
          const curve = connectionCurves.get(sLink.id)!.curve
          const { x: midX, y: midY } = curve.label
          const inForward = forwardEdges.has(sLink.id)
          const inReverse = reverseEdges.has(sLink.id)
          const isSelected = selected?.kind === 'site-link' && selected.siteLinkId === sLink.id
          const stroke = !sLink.enabled
            ? 'var(--link)'
            : inForward
                ? 'var(--forward)'
                : inReverse
                  ? 'var(--return)'
                  : 'var(--link)'
          return (
            <DiagramButton
              key={sLink.id}
              {...focusAttributes(sLink.id)}
              className="aznet-edge-group"
              data-testid={`aznet-sitelink-${sLink.id}`}
              role="button"
              tabIndex={0}
              aria-label={`Select site link ${sLink.name}`}
              aria-pressed={isSelected}
              onKeyDown={(event) => openKeyboardContext(event, { kind: 'site-link', siteLinkId: sLink.id })}
              onClick={(e) => {
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'site-link', siteLinkId: sLink.id }
                onSelect(entity)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'site-link', siteLinkId: sLink.id }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'pointer' }}
            >
              <CanvasEdgeSelection selected={isSelected} path={curve.d} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 3.6 : 2}
                strokeDasharray="4 4"
              />
              <rect
                x={midX - 38}
                y={midY - 9}
                width={76}
                height={18}
                rx={5}
                fill="var(--surface)"
                stroke={stroke}
                strokeWidth={1.1}
              />
              <text
                x={midX}
                y={midY + 3.5}
                textAnchor="middle"
                fontSize={8.5}
                fontWeight={600}
                fill="var(--text)"
              >
                WAN Link{!sLink.enabled ? ' · OFF' : ''}
              </text>
            </DiagramButton>
          )
        })}

        {!!motionFlows.length && <CanvasVisualBoundary fallback={<text role="status" x={pan.x + 12} y={pan.y + 24}
          fill="var(--warning)" fontSize={12}>{unavailableVisual}</text>}>
          <Suspense fallback={null}><PathMotion flows={motionFlows} pixelsPerUnit={pixelsPerUnit} colors={motionColors} /></Suspense>
        </CanvasVisualBoundary>}

        {/* 6. Compound VNet Cards */}
        {topology.vnets.map((vnet, vnetIndex) => {
          const box = positions.vnets[vnet.id]
          if (!box) return null
          const isVnetSelected = selected?.kind === 'vnet' && selected.vnetId === vnet.id
          const vnetFindings = findingsForNode('vnet', vnet.id)
          const addressError = vnetAddressError(vnet)
          const hasError = !!addressError || vnetFindings.some((f) => f.severity === 'error')
          const hasWarning = vnetFindings.some((f) => f.severity === 'warning')

          const chips = deviceChips(vnet, box.width)
          const controlStripH = chips.length ? chips[chips.length - 1].y + 30 : 0
          const arsLinks = mappedArsLinks(vnet, topology)
          const subnetStartY = box.y + 44 + controlStripH + arsLinks.length * 44 + 6

          return (
            <g
              key={vnet.id}
              data-testid={`aznet-vnet-${vnet.id}`}
              data-simulated-failed={faults[vnet.id] ? 'true' : undefined}
              role="group"
              aria-label={`VNet ${vnet.name}`}
              onPointerDown={(e) => {
                if (e.button === 2) return
                e.stopPropagation()
                setDragState({
                  mode: 'node',
                  nodeKind: 'vnet',
                  nodeId: vnet.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: box.x,
                  origY: box.y,
                })
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect({ kind: 'vnet', vnetId: vnet.id })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onSelect({ kind: 'vnet', vnetId: vnet.id })
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity: { kind: 'vnet', vnetId: vnet.id },
                })
              }}
              style={{ cursor: 'grab' }}
            >
            <DiagramButton
              data-testid={`aznet-select-vnet-${vnet.id}`}
              tabIndex={0}
              role="button"
              className="network-node"
              aria-pressed={isVnetSelected}
              aria-label={`VNet ${vnet.name}${faults[vnet.id] ? ` — Simulated failure: ${faults[vnet.id].map((f) => f.name).join(', ')}` : ''}`}
              onKeyDown={(e) => openKeyboardContext(e, { kind: 'vnet', vnetId: vnet.id })}
            >
              <rect
                className="network-node-frame"
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                rx={12}
                fill="var(--surface)"
                stroke={
                  isVnetSelected
                    ? 'var(--accent)'
                    : hasError
                      ? 'var(--error)'
                      : hasWarning
                        ? 'var(--warning)'
                        : isHubVnetRole(vnet.role)
                          ? 'var(--info)'
                          : 'var(--link)'
                }
                strokeWidth={isVnetSelected || hasError ? 2.6 : 1.8}
              />

              {/* VNet Header */}
              <rect
                x={box.x + 2}
                y={box.y + 2}
                width={box.width - 4}
                height={42}
                rx={12}
                fill={
                  isHubVnetRole(vnet.role)
                    ? 'var(--surface-muted)'
                    : 'var(--surface-muted)'
                }
              />
              <NetworkNodeIcon kind="spoke" x={box.x + 23} y={box.y + 17} size={22} />
              <DiagramNodeText text={vnet.name} x={box.x + 40} y={box.y + 18} width={box.width - 52} weight={700} />
              <DiagramNodeText className="aznet-vnet-prefix" fill={addressError ? 'var(--error)' : undefined}
                text={`${vnet.prefixes.join(', ')} · ${vnet.region}`} title={addressError ? t(addressError) : undefined}
                x={box.x + 12} y={box.y + 34} width={box.width - 24} fontSize={10.5} weight={400} />
            </DiagramButton>

              {/* Control Plane / Appliances Strip */}
              {chips.length > 0 && (
                <g>
                  {chips.map((chip) => {
                      return (
                        <g
                          key={chip.key}
                          data-testid={`aznet-chip-${chip.key}`}
                          className="network-device-chip"
                          aria-pressed={selectedDeviceId === chip.key}
                          data-disabled={chip.disabled ? 'true' : undefined}
                          role="button"
                          tabIndex={0}
                          aria-label={`Select ${chip.label} · ${chip.title}`}
                          onKeyDown={(event) => openKeyboardContext(event, chip.entity)}
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelect(chip.entity)
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            onSelect(chip.entity)
                            onContextMenu?.({
                              kind: 'entity',
                              x: e.clientX,
                              y: e.clientY,
                              entity: chip.entity,
                            })
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          <DiagramNodeBadge label={chip.label} title={chip.title} x={box.x + chip.x} y={box.y + 47 + chip.y} width={chip.width} tone={chip.disabled ? 'muted' : chip.tone} />
                        </g>
                      )
                  })}
                </g>
              )}

              {arsLinks.map((link, index) => {
                const y = box.y + 44 + controlStripH + 8 + index * 44
                return <g key={link.id} data-testid={`aznet-ars-session-${vnet.routeServer!.id}-${link.id}`}>
                  <title>{vnet.routeServer!.name} · {link.name}</title>
                  <line x1={box.x + 40} y1={y} x2={box.x + box.width - 106} y2={y} stroke="var(--link)" strokeDasharray="3 3" />
                  <text x={box.x + 10} y={y + 3} fontSize={9} fill="var(--success)">ARS</text>
                  <text x={box.x + box.width - 10} y={y + 3} textAnchor="end" fontSize={9} fill="var(--text)">
                    {link.name.length > 16 ? `${link.name.slice(0, 15)}…` : link.name}
                  </text>
                </g>
              })}

              {/* Clickable Subnet Rows */}
              {vnet.subnets.map((subnet, sIdx) => {
                const addressError = subnetAddressError(vnet.prefixes, subnet.prefix)
                const rowY = subnetStartY + sIdx * 28
                const isSubSelected =
                  selected?.kind === 'subnet' && selected.subnetId === subnet.id
                const inFwd = forwardSubnets.has(subnet.id)
                const inRev = reverseSubnets.has(subnet.id)
                const rt = subnet.routeTableId
                  ? topology.udrTables.find((t) => t.id === subnet.routeTableId)
                  : undefined
                const hasPe = (subnet.privateEndpoints?.length ?? 0) > 0
                const badgeText = rt ? `RT: ${rt.name.length > 10 ? `${rt.name.slice(0, 9)}…` : rt.name}` : ''
                const inventory = inventoryCounts(topology, { kind: 'vnet', id: vnet.id }, subnet.id)
                const hasNat = inventory.natGateways > 0 || subnet.internetEgressStatus === 'unknown'
                const visibleSubnetLabel = [subnet.name, hasNat ? subnet.internetEgressStatus ? 'NAT?' : 'NAT' : '',
                  inventory.nsgs ? `NSG ${inventory.nsgs}` : '', inventory.loadBalancers ? `LB ${inventory.loadBalancers}` : '',
                  inventory.nics ? `VM ${inventory.workloads} · NIC ${inventory.nics}` : '', badgeText, hasPe ? 'PE' : ''].filter(Boolean).join('')
                const inventoryWidth = (inventory.nics ? 90 : 0) + (hasNat ? 38 : 0) + (inventory.nsgs ? 42 : 0) + (inventory.loadBalancers ? 38 : 0)
                const badgeW = rt ? Math.min(88, Math.max(42, badgeText.length * 4.8 + 10)) : 0
                const badgeX = box.x + box.width - (hasPe ? 42 : 12) - badgeW - inventoryWidth
                const labelClipId = `${tooltipId}-subnet-${vnetIndex}-${sIdx}`
                const showSubnet = (x: number, y: number) => {
                  clearHoverTimer()
                  setHoverPopover({ kind: 'subnet', vnetId: vnet.id, subnetId: subnet.id, ...getRelativePopoverPosition(x, y) })
                }

                let rowFill = 'var(--surface-muted)'
                let rowStroke = 'var(--link)'
                if (inRev) {
                  rowFill = 'var(--warning-surface)'
                  rowStroke = 'var(--return)'
                }
                if (inFwd) {
                  rowFill = 'var(--success-surface)'
                  rowStroke = 'var(--forward)'
                }
                if (isSubSelected) {
                  rowFill = 'var(--selection)'
                  rowStroke = 'var(--accent)'
                }

                return (
                  <g
                    key={subnet.id}
                    aria-pressed={isSubSelected}
                    data-testid={`aznet-subnet-${subnet.id}`}
                    data-address-invalid={!!addressError}
                    tabIndex={0}
                    role="button"
                    aria-label={readOnly ? `${visibleSubnetLabel} · Subnet ${vnet.name} (${subnet.prefix})` : `Subnet ${vnet.name} / ${subnet.name} (${subnet.prefix})${inventory.nics ? ` · VM ${inventory.workloads} · NIC ${inventory.nics} · Public IP ${inventory.publicIps}` : ''}${inventory.natGateways ? ` · NAT Gateway ${inventory.natGateways}` : ''}${inventory.loadBalancers ? ` · LB ${inventory.loadBalancers}` : ''}`}
                    aria-describedby={hoverPopover?.kind === 'subnet' && hoverPopover.subnetId === subnet.id ? tooltipId : undefined}
                    onMouseEnter={(e) => showSubnet(e.clientX, e.clientY)}
                    onMouseLeave={scheduleClosePopover}
                    onFocus={(e) => {
                      if (e.target !== e.currentTarget) return
                      const bounds = e.currentTarget.getBoundingClientRect()
                      showSubnet(bounds.left, bounds.bottom)
                    }}
                    onBlur={scheduleClosePopover}
                    onKeyDown={(e) => openKeyboardContext(e, { kind: 'subnet', vnetId: vnet.id, subnetId: subnet.id })}
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelect({ kind: 'subnet', vnetId: vnet.id, subnetId: subnet.id })
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      const entity: AzSelectedEntity = {
                        kind: 'subnet',
                        vnetId: vnet.id,
                        subnetId: subnet.id,
                      }
                      onSelect(entity)
                      onContextMenu?.({
                        kind: 'entity',
                        x: e.clientX,
                        y: e.clientY,
                        entity,
                      })
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <rect
                      x={box.x + 8}
                      y={rowY}
                      width={box.width - 16}
                      height={24}
                      rx={6}
                      fill={rowFill}
                      stroke={addressError ? 'var(--error)' : rowStroke}
                      strokeWidth={isSubSelected || inFwd || inRev ? 1.8 : 1}
                    />
                    <defs><clipPath id={labelClipId}><rect x={box.x + 15} y={rowY} width={Math.max(0, badgeX - box.x - 22)} height={24} /></clipPath></defs>
                    <text
                      clipPath={`url(#${labelClipId})`}
                      x={box.x + 15}
                      y={rowY + 15}
                      fontSize={10.5}
                      fontWeight={isSubSelected ? 700 : 600}
                      fill={addressError ? 'var(--error)' : 'var(--text)'}
                    >
                      {subnet.name}
                    </text>
                    {hasNat && <g data-testid="aznet-subnet-nat-pill">
                      <title>{t(subnet.internetEgressStatus ? 'Unknown captured association' : 'NAT Gateway association; open VNet detail')}</title>
                      <rect x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - 36} y={rowY + 3} width={33} height={18} rx={6} fill="var(--surface)" stroke="var(--border)" />
                      <text x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - 20} y={rowY + 16} textAnchor="middle" fontSize={9} fill="var(--text)">{subnet.internetEgressStatus ? 'NAT?' : 'NAT'}</text>
                    </g>}
                    {inventory.nsgs > 0 && <g data-testid="aznet-subnet-nsg-pill">
                      <title>NSG {inventory.nsgs}</title>
                      <rect x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - (hasNat ? 38 : 0) - 40} y={rowY + 3} width={37} height={18} rx={6} fill="var(--surface)" stroke="var(--border)" />
                      <text x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - (hasNat ? 38 : 0) - 21} y={rowY + 16} textAnchor="middle" fontSize={9} fill="var(--text)">NSG {inventory.nsgs}</text>
                    </g>}
                    {inventory.loadBalancers > 0 && <g data-testid="aznet-subnet-lb-pill">
                      <title>{t('Standard Load Balancers')}: {inventory.loadBalancers}</title>
                      <rect x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - (hasNat ? 38 : 0) - (inventory.nsgs ? 42 : 0) - 36} y={rowY + 3} width={33} height={18} rx={6} fill="var(--surface)" stroke="var(--border)" />
                      <text x={box.x + box.width - (hasPe ? 42 : 12) - (inventory.nics ? 90 : 0) - (hasNat ? 38 : 0) - (inventory.nsgs ? 42 : 0) - 20} y={rowY + 16} textAnchor="middle" fontSize={9} fill="var(--text)">LB {inventory.loadBalancers}</text>
                    </g>}
                    {inventory.nics > 0 && <g data-testid="aznet-subnet-inventory-pill">
                      <title>{t('{0} workloads, {1} NICs, {2} public IP associations. Open VNet detail for the original entities.', inventory.workloads, inventory.nics, inventory.publicIps)}</title>
                      <rect x={box.x + box.width - (hasPe ? 42 : 12) - 87} y={rowY + 3} width={84} height={18} rx={6} fill="var(--surface)" stroke="var(--border)" />
                      <text x={box.x + box.width - (hasPe ? 42 : 12) - 45} y={rowY + 16} textAnchor="middle" fontSize={9} fill="var(--text)">VM {inventory.workloads} · NIC {inventory.nics}</text>
                    </g>}
                    {rt && (() => {
                      return (
                        <g
                          data-testid={`aznet-subnet-rt-badge-${subnet.id}`}
                          onMouseEnter={(e) => {
                            clearHoverTimer()
                            const pos = getRelativePopoverPosition(e.clientX, e.clientY)
                            setHoverPopover({
                              kind: 'route-table',
                              vnetId: vnet.id,
                              subnetId: subnet.id,
                              routeTableId: rt.id,
                              x: pos.x,
                              y: pos.y,
                            })
                          }}
                          onMouseLeave={scheduleClosePopover}
                          onClick={(e) => {
                            e.stopPropagation()
                            const entity: AzSelectedEntity = {
                              kind: 'subnet',
                              vnetId: vnet.id,
                              subnetId: subnet.id,
                            }
                            onSelect(entity)
                            const pos = getRelativePopoverPosition(e.clientX, e.clientY)
                            setHoverPopover({
                              kind: 'route-table',
                              vnetId: vnet.id,
                              subnetId: subnet.id,
                              routeTableId: rt.id,
                              x: pos.x,
                              y: pos.y,
                            })
                          }}
                        >
                          <rect
                            x={badgeX}
                            y={rowY + 4}
                            width={badgeW}
                            height={16}
                            rx={4}
                            fill="var(--surface-muted)"
                            stroke="var(--link)"
                            strokeWidth={0.8}
                          />
                          <text
                            x={badgeX + badgeW / 2}
                            y={rowY + 15}
                            textAnchor="middle"
                            fontSize={8}
                            fontWeight={700}
                            fill={
                              rt.disableBgpRoutePropagation || rt.disablePeeringRoutePropagation
                                ? 'var(--text)'
                                : 'var(--accent)'
                            }
                          >
                            {badgeText}
                          </text>
                        </g>
                      )
                    })()}
                    {hasPe && (
                      <g>
                        <rect
                          x={box.x + box.width - 36}
                          y={rowY + 4}
                          width={26}
                          height={16}
                          rx={4}
                          fill="var(--surface-muted)"
                        />
                        <text
                          x={box.x + box.width - 23}
                          y={rowY + 15}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={700}
                          fill="var(--info)"
                        >
                          PE
                        </text>
                      </g>
                    )}
                  </g>
                )
              })}
              {vnet.label?.trim() ? (
                <g
                  data-testid={`aznet-node-label-${vnet.id}`}
                  transform={`translate(${box.x + box.width / 2}, ${box.y + box.height + 15})`}
                  style={{ pointerEvents: 'none' }}
                >
                  <rect
                    x={-Math.min(Math.max(vnet.label.trim().length * 5.8 + 18, 64), box.width - 8) / 2}
                    y={-10}
                    width={Math.min(Math.max(vnet.label.trim().length * 5.8 + 18, 64), box.width - 8)}
                    height={19}
                    rx={9.5}
                    fill="var(--warning-surface)"
                    stroke="var(--warning)"
                    strokeWidth={1.1}
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    fill="var(--warning)"
                  >
                    {vnet.label.trim().length > 36 ? `${vnet.label.trim().slice(0, 35)}…` : vnet.label.trim()}
                  </text>
                </g>
              ) : null}
            </g>
          )
        })}

        {!!topology.connectedGroups?.length && <Suspense fallback={null}><ConnectedGroupScene layer="nodes"
          topology={topology} groups={positions.connectedGroups} vnets={positions.vnets} selected={selected}
          readOnly={readOnly} onSelect={onSelect} onKeyDown={openKeyboardContext}
          onStartDrag={setDragState} onMenu={onContextMenu} /></Suspense>}
        {!!Object.keys(positions.wans).length && <Suspense fallback={null}><WanFabricScene topology={topology}
          wans={positions.wans} hubs={positions.vwanHubs} selected={selected}
          readOnly={readOnly} onSelect={onSelect} onKeyDown={openKeyboardContext}
          onStartDrag={setDragState} onMenu={onContextMenu}
        /></Suspense>}
        {/* 7. Virtual WAN Hubs (Hybrid Mode) */}
        {topology.vwanHubs.map((hub) => {
          const box = positions.vwanHubs[hub.id]
          if (!box) return null
          const isSelected = selected?.kind === 'vwan-hub' && selected.hubId === hub.id
          const inspected = [...forwardTraces, ...reverseTraces].some((trace) => trace.hops.some((hop) =>
            hop.nodeId === hub.id && hop.action === 'inspect-firewall'))
          return (
            <DiagramButton
              key={hub.id}
              data-testid={`aznet-vwanhub-${hub.id}`}
              data-firewall-traversed={inspected ? 'true' : undefined}
              className="network-node"
              aria-pressed={isSelected}
              data-simulated-failed={faults[hub.id] ? 'true' : undefined}
              role="button"
              tabIndex={0}
              aria-label={`Select Virtual WAN Hub ${hub.name}${faults[hub.id] ? ` — Simulated failure: ${faults[hub.id].map((f) => f.name).join(', ')}` : ''}`}
              onKeyDown={(e) => openKeyboardContext(e, { kind: 'vwan-hub', hubId: hub.id })}
              onPointerDown={(e) => {
                if (e.button === 2) return
                e.stopPropagation()
                setDragState({
                  mode: 'node',
                  nodeKind: 'vwan-hub',
                  nodeId: hub.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: box.x,
                  origY: box.y,
                })
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect({ kind: 'vwan-hub', hubId: hub.id })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'vwan-hub', hubId: hub.id }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'grab' }}
            >
              <rect
                className="network-node-frame"
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                rx={12}
                fill="var(--surface-muted)"
                stroke={inspected ? 'var(--warning)' : isSelected ? 'var(--accent)' : 'var(--info)'}
                strokeWidth={isSelected ? 2.6 : 1.8}
              />
              <title>{inspected ? t('Selected route traverses the local Firewall; this is not delivery or policy proof.') : hub.name}</title>
              <NetworkNodeIcon kind="hub" secured={Boolean(hub.firewall) || hub.routingIntent.private || hub.routingIntent.internet} x={box.x + 25} y={box.y + 20} size={24} />
              <DiagramNodeText text={hub.name} x={box.x + 43} y={box.y + 24} width={box.width - 55} weight={700} />
              <DiagramNodeText className="aznet-hub-region"
                text={`${normalizeAzureRegionName(hub.region) || t('Unknown region')}${hub.prefix ? ` · ${hub.prefix}` : ''}`}
                title={`${t('Azure Region')}: ${normalizeAzureRegionName(hub.region) || t('Unknown region')}${hub.prefix ? ` · ${hub.prefix}` : ''}`}
                x={box.x + 14} y={box.y + 42} width={box.width - 28} fontSize={10.5} weight={500} />
              <DiagramNodeText text={`Private: ${hub.routingIntent.private ? 'On' : 'Off'} · Internet: ${hub.routingIntent.internet ? 'On' : 'Off'}`} title={`Routing Intent: Private ${hub.routingIntent.private ? 'On' : 'Off'} / Internet ${hub.routingIntent.internet ? 'On' : 'Off'}`} x={box.x + 14} y={box.y + 60} width={box.width - 28} fontSize={10} fill="var(--info)" />
              <DiagramNodeText text={hubGatewayLabel(azHubGatewayConnections(topology, hub.id))} title={t('Enabled/defined modeled connections')} x={box.x + 14} y={box.y + 75} width={box.width - 28} fontSize={9} weight={400} />
              {hub.label?.trim() ? (
                <g
                  data-testid={`aznet-node-label-${hub.id}`}
                  transform={`translate(${box.x + box.width / 2}, ${box.y + box.height + 15})`}
                  style={{ pointerEvents: 'none' }}
                >
                  <rect
                    x={-Math.min(Math.max(hub.label.trim().length * 5.8 + 18, 64), box.width - 8) / 2}
                    y={-10}
                    width={Math.min(Math.max(hub.label.trim().length * 5.8 + 18, 64), box.width - 8)}
                    height={19}
                    rx={9.5}
                    fill="var(--warning-surface)"
                    stroke="var(--warning)"
                    strokeWidth={1.1}
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    fill="var(--warning)"
                  >
                    {hub.label.trim().length > 36 ? `${hub.label.trim().slice(0, 35)}…` : hub.label.trim()}
                  </text>
                </g>
              ) : null}
            </DiagramButton>
          )
        })}

        {/* 8. ExpressRoute Locations (MSEE) */}
        {topology.erLocations.map((loc) => {
          const box = positions.erLocations[loc.id]
          if (!box) return null
          const isSelected = selected?.kind === 'er-location' && selected.locationId === loc.id
          return (
            <DiagramButton
              key={loc.id}
              data-testid={`aznet-erloc-${loc.id}`}
              className="network-node"
              aria-pressed={isSelected}
              data-simulated-failed={faults[loc.id] ? 'true' : undefined}
              role="button"
              tabIndex={0}
              aria-label={`ExpressRoute location ${loc.name}${faults[loc.id] ? ` — Simulated failure: ${faults[loc.id].map((f) => f.name).join(', ')}` : ''}`}
              onKeyDown={(e) => openKeyboardContext(e, { kind: 'er-location', locationId: loc.id })}
              onPointerDown={(e) => {
                if (e.button === 2) return
                e.stopPropagation()
                setDragState({
                  mode: 'node',
                  nodeKind: 'er-location',
                  nodeId: loc.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: box.x,
                  origY: box.y,
                })
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect({ kind: 'er-location', locationId: loc.id })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'er-location', locationId: loc.id }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'grab' }}
            >
              <rect
                className="network-node-frame"
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                rx={12}
                fill="var(--surface-muted)"
                stroke={isSelected ? 'var(--accent)' : 'var(--warning)'}
                strokeWidth={isSelected ? 2.5 : 1.8}
              />
              <NetworkNodeIcon kind="erLocation" x={box.x + 25} y={box.y + 20} size={24} />
              <DiagramNodeText text={loc.name} x={box.x + 43} y={box.y + 24} width={box.width - 55} fontSize={12} weight={700} fill="var(--warning)" />
              <DiagramNodeText text={`ASN 12076 · ${loc.sku ?? 'Standard'} · GR: ${loc.globalReachEnabled ? 'On' : 'Off'}`} x={box.x + 12} y={box.y + 44} width={box.width - 24} fontSize={10} fill="var(--warning)" weight={400} />
              <DiagramNodeBadge label="ER LOCATION" x={box.x + 12} y={box.y + 52} width={86} tone="purple" />
              {loc.label?.trim() ? (
                <g
                  data-testid={`aznet-node-label-${loc.id}`}
                  transform={`translate(${box.x + box.width / 2}, ${box.y + box.height + 15})`}
                  style={{ pointerEvents: 'none' }}
                >
                  <rect
                    x={-Math.min(Math.max(loc.label.trim().length * 5.8 + 18, 64), box.width - 8) / 2}
                    y={-10}
                    width={Math.min(Math.max(loc.label.trim().length * 5.8 + 18, 64), box.width - 8)}
                    height={19}
                    rx={9.5}
                    fill="var(--warning-surface)"
                    stroke="var(--warning)"
                    strokeWidth={1.1}
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    fill="var(--warning)"
                  >
                    {loc.label.trim().length > 36 ? `${loc.label.trim().slice(0, 35)}…` : loc.label.trim()}
                  </text>
                </g>
              ) : null}
            </DiagramButton>
          )
        })}

        {/* 9. On-Premises Sites */}
        {topology.sites.map((site) => {
          const box = positions.sites[site.id]
          if (!box) return null
          const isSelected = selected?.kind === 'site' && selected.siteId === site.id
          return (
            <DiagramButton
              key={site.id}
              data-testid={`aznet-site-${site.id}`}
              className="network-node"
              aria-pressed={isSelected}
              data-simulated-failed={faults[site.id] ? 'true' : undefined}
              tabIndex={0}
              role="button"
              aria-label={`On-premises site ${site.name}${faults[site.id] ? ` — Simulated failure: ${faults[site.id].map((f) => f.name).join(', ')}` : ''}`}
              onKeyDown={(e) => openKeyboardContext(e, { kind: 'site', siteId: site.id })}
              onPointerDown={(e) => {
                if (e.button === 2) return
                e.stopPropagation()
                setDragState({
                  mode: 'node',
                  nodeKind: 'site',
                  nodeId: site.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origX: box.x,
                  origY: box.y,
                })
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect({ kind: 'site', siteId: site.id })
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const entity: AzSelectedEntity = { kind: 'site', siteId: site.id }
                onSelect(entity)
                onContextMenu?.({
                  kind: 'entity',
                  x: e.clientX,
                  y: e.clientY,
                  entity,
                })
              }}
              style={{ cursor: 'grab' }}
            >
              <rect
                className="network-node-frame"
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                rx={12}
                fill="var(--surface)"
                stroke={isSelected ? 'var(--accent)' : 'var(--link)'}
                strokeWidth={isSelected ? 2.5 : 1.8}
              />
              <NetworkNodeIcon kind="site" x={box.x + 25} y={box.y + 20} size={24} />
              <DiagramNodeText text={site.name} x={box.x + 43} y={box.y + 24} width={box.width - 55} fontSize={12} weight={700} />
              <DiagramNodeText text={`ASN ${site.asn} · ${site.prefixes.join(', ')}`} x={box.x + 12} y={box.y + 42} width={box.width - 24} fontSize={10.5} weight={400} />
              <DiagramNodeBadge label="ON-PREMISES" title="On-Premises Branch / Datacenter" x={box.x + 12} y={box.y + 48} width={108} />
              {site.label?.trim() ? (
                <g
                  data-testid={`aznet-node-label-${site.id}`}
                  transform={`translate(${box.x + box.width / 2}, ${box.y + box.height + 15})`}
                  style={{ pointerEvents: 'none' }}
                >
                  <rect
                    x={-Math.min(Math.max(site.label.trim().length * 5.8 + 18, 64), box.width - 8) / 2}
                    y={-10}
                    width={Math.min(Math.max(site.label.trim().length * 5.8 + 18, 64), box.width - 8)}
                    height={19}
                    rx={9.5}
                    fill="var(--warning-surface)"
                    stroke="var(--warning)"
                    strokeWidth={1.1}
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    fontSize={10.5}
                    fontWeight={600}
                    fill="var(--warning)"
                  >
                    {site.label.trim().length > 36 ? `${site.label.trim().slice(0, 35)}…` : site.label.trim()}
                  </text>
                </g>
              ) : null}
            </DiagramButton>
          )
        })}
        {diagnosticNodes.filter(({ id, box }) => risks[id] && !faults[id] && box).map(({ id, box }) => <g key={`risk:${id}`}
          role="button" tabIndex={0} data-root-count={risks[id]} aria-label={`Review ${risks[id]} N-1 failure scenarios for ${id}`}
          transform={`translate(${box.x + box.width / 2},${box.y + box.height + 5})`}
          onClick={() => onRisk?.(id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onRisk?.(id) } }}>
          <rect className="resilience-gap-badge" x="-80" y="-10" width="160" height="22" rx="3" />
          <text className="resilience-gap-text" textAnchor="middle" y="6">△ {risks[id]} N-1 scenarios</text>
        </g>)}
        {diagnosticNodes.filter(({ id, box }) => faults[id] && box).map(({ id, box }) => <g key={`fault:${id}`}
          role="img" aria-label={`Simulated failure: ${faults[id].map((f) => f.name).join(', ')}`}
          transform={`translate(${box.x + box.width / 2},${box.y})`}>
          <rect className="simulated-fault-badge" x="-88" y="-19" width="176" height="22" rx="3" />
          <text className="simulated-fault-text" textAnchor="middle" y="-3">× SIMULATED FAILURE</text>
        </g>)}
        {diagnosticNodes.map(({ kind, id, name, box }) => {
          const findings = findingsForNode(kind, id)
          if (!box || !findings.length) return null
          const affectedPairs = azFindingFlows(findings).length
          const label = `Review ${findings.length} routing issues for ${name}: ${findings.length} root-cause issues, ${affectedPairs} affected flow pairs`
          return <g key={`${kind}:${id}`}
            data-testid={`aznet-finding-badge-${kind === 'vnet' ? id : `${kind}-${id}`}`}
            data-root-count={findings.length} data-affected-pairs={affectedPairs}
            role="button" tabIndex={0} aria-label={label} style={{ cursor: 'pointer' }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => { event.stopPropagation(); onShowIssues(findings) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                onShowIssues(findings)
              }
            }}>
            <title>{label}: {findings.map((finding) => finding.title).join('; ')}</title>
            <circle cx={box.x + box.width - 8} cy={box.y + 6} r={11}
              fill={findings.some((finding) => finding.severity === 'error') ? 'var(--error)' : 'var(--warning)'}
              stroke="var(--link)" strokeWidth={2} />
            <text x={box.x + box.width - 8} y={box.y + 10} textAnchor="middle"
              fontSize={9} fontWeight={800} fill="var(--on-accent)">
              {findings.length > 99 ? '99+' : findings.length}
            </text>
          </g>
        })}
        {policyMarkers.map(renderPolicyMarker)}
      </svg>

      {policyPreview && previewMarker && <CanvasVisualBoundary fallback={<p role="status">{unavailableVisual}</p>}>
        <Suspense fallback={null}><RouteMapPreview id={policyPreviewId} anchor={policyPreview.anchor}
        map={previewMarker.map} owner={previewMarker.ownerName} connection={previewMarker.connectionName}
        direction={previewMarker.selection.direction} enabled={previewMarker.enabled}
        inactiveReason="BGP exchange inactive (connection, peer, gateway, Branch-to-Branch or simulated failure); policy remains configured."
        onEnter={cancelPolicyClose} onLeave={leavePolicyPreview} onClose={closePolicyPreview} /></Suspense>
      </CanvasVisualBoundary>}

      {hoverPopover?.kind === 'subnet' && (() => {
        const vnet = topology.vnets.find((entry) => entry.id === hoverPopover.vnetId)
        const subnet = vnet?.subnets.find((entry) => entry.id === hoverPopover.subnetId)
        if (!vnet || !subnet) return null
        const addressError = subnetAddressError(vnet.prefixes, subnet.prefix)
        return <div id={tooltipId} role="tooltip" className="aznet-hover-popover aznet-subnet-tooltip"
          data-testid="aznet-subnet-hover-card" style={{ left: hoverPopover.x, top: hoverPopover.y }}>
          <strong>{subnet.name}</strong><p><code style={{ color: addressError ? 'var(--error)' : undefined }}>{subnet.prefix}</code></p>
          {addressError && <p style={{ color: 'var(--error)' }}>{t(addressError)}</p>}
        </div>
      })()}

      {/* Interactive Peering Hover Popover (#38, #48) */}
      {hoverPopover?.kind === 'peering' && !faults[hoverPopover.peeringId] && (() => {
        const peering = topology.vnetPeerings.find((p) => p.id === hoverPopover.peeringId)
        if (!peering) return null
        const vnetA = topology.vnets.find((v) => v.id === peering.vnetAId)
        const vnetB = topology.vnets.find((v) => v.id === peering.vnetBId)
        return (
          <div
            className="aznet-hover-popover"
            data-testid="aznet-peering-hover-card"
            style={{ left: hoverPopover.x, top: hoverPopover.y }}
            onMouseEnter={clearHoverTimer}
            onMouseLeave={scheduleClosePopover}
          >
            <div className="aznet-hover-popover-header">
              <strong>🔗 {peering.name}</strong>
              <label className="aznet-hover-toggle">
                <input
                  type="checkbox"
                  checked={peering.enabled}
                  disabled={!onTogglePeeringEnabled}
                  onChange={(e) => onTogglePeeringEnabled?.(peering.id, e.target.checked)}
                />
                Enabled
              </label>
            </div>
            <div className="aznet-hover-popover-grid">
              <div className="aznet-hover-popover-col">
                <div className="aznet-hover-col-title">
                  {vnetA?.name ?? peering.vnetAId} → {vnetB?.name ?? peering.vnetBId}
                </div>
                {(
                  [
                    ['allowVirtualNetworkAccess', 'VNet Access'],
                    ['allowForwardedTraffic', 'Forwarded Traffic'],
                    ['allowGatewayTransit', 'Allow GW Transit'],
                    ['useRemoteGateways', 'Use Remote GW'],
                  ] as const
                ).map(([flag, label]) => {
                  const disabledReason = peeringFlagUnavailableReason(vnetA, vnetB, peering.bToA, flag, topology.vnetPeerings, peering.id)
                  return (
                    <label
                      key={flag}
                      className="aznet-hover-check"
                      title={disabledReason}
                      style={disabledReason ? { opacity: 0.55 } : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={peering.aToB[flag]}
                        disabled={!onUpdatePeeringFlag || Boolean(disabledReason && !peering.aToB[flag])}
                        onChange={(e) =>
                          onUpdatePeeringFlag?.(peering.id, 'aToB', flag, e.target.checked)
                        }
                      />
                      {label}
                    </label>
                  )
                })}
              </div>
              <div className="aznet-hover-popover-col">
                <div className="aznet-hover-col-title">
                  {vnetB?.name ?? peering.vnetBId} → {vnetA?.name ?? peering.vnetAId}
                </div>
                {(
                  [
                    ['allowVirtualNetworkAccess', 'VNet Access'],
                    ['allowForwardedTraffic', 'Forwarded Traffic'],
                    ['allowGatewayTransit', 'Allow GW Transit'],
                    ['useRemoteGateways', 'Use Remote GW'],
                  ] as const
                ).map(([flag, label]) => {
                  const disabledReason = peeringFlagUnavailableReason(vnetB, vnetA, peering.aToB, flag, topology.vnetPeerings, peering.id)
                  return (
                    <label
                      key={flag}
                      className="aznet-hover-check"
                      title={disabledReason}
                      style={disabledReason ? { opacity: 0.55 } : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={peering.bToA[flag]}
                        disabled={!onUpdatePeeringFlag || Boolean(disabledReason && !peering.bToA[flag])}
                        onChange={(e) =>
                          onUpdatePeeringFlag?.(peering.id, 'bToA', flag, e.target.checked)
                        }
                      />
                      {label}
                    </label>
                  )
                })}
              </div>
            </div>
            <div className="aznet-hover-popover-footer">
              <button
                type="button"
                className="aznet-mini-btn"
                disabled={!onOpenEditorForEntity}
                onClick={() => {
                  const entity: AzSelectedEntity = { kind: 'peering', peeringId: peering.id }
                  onSelect(entity)
                  onOpenEditorForEntity?.(entity)
                  setHoverPopover(null)
                }}
              >
                Configure Peering…
              </button>
              <button
                type="button"
                className="aznet-mini-btn"
                onClick={() => setHoverPopover(null)}
              >
                Close
              </button>
            </div>
          </div>
        )
      })()}

      {/* Interactive Subnet Route Table Hover Popover (#41) */}
      {hoverPopover?.kind === 'route-table' && !faults[hoverPopover.vnetId] && (() => {
        const rt = topology.udrTables.find((t) => t.id === hoverPopover.routeTableId)
        const vnet = topology.vnets.find((v) => v.id === hoverPopover.vnetId)
        const subnet = vnet?.subnets.find((s) => s.id === hoverPopover.subnetId)
        if (!rt || !vnet || !subnet) return null
        return (
          <div
            className="aznet-hover-popover"
            data-testid="aznet-rt-hover-card"
            style={{ left: hoverPopover.x, top: hoverPopover.y }}
            onMouseEnter={clearHoverTimer}
            onMouseLeave={scheduleClosePopover}
          >
            <div className="aznet-hover-popover-header">
              <strong>🗂️ {rt.name}</strong>
              <span className="aznet-hover-subtitle">
                {vnet.name} / {subnet.name}
              </span>
            </div>
            <div className="aznet-hover-checks-stack">
              <label className="aznet-hover-check">
                <input
                  type="checkbox"
                  checked={!rt.disableBgpRoutePropagation}
                  disabled={!onUpdateRouteTable}
                  onChange={(e) =>
                    onUpdateRouteTable?.(rt.id, {
                      disableBgpRoutePropagation: !e.target.checked,
                    })
                  }
                />
                Propagate Gateway Routes (GWroutes)
              </label>
              <label className="aznet-hover-check">
                <input
                  type="checkbox"
                  checked={!rt.disablePeeringRoutePropagation}
                  disabled={!onUpdateRouteTable}
                  onChange={(e) =>
                    onUpdateRouteTable?.(rt.id, {
                      disablePeeringRoutePropagation: !e.target.checked,
                    })
                  }
                />
                Propagate Peering Routes
              </label>
            </div>
            <div className="aznet-hover-routes-list">
              <div className="aznet-hover-col-title">
                UDR Routes ({rt.routes.length})
              </div>
              {rt.routes.length === 0 ? (
                <div className="aznet-hover-empty">No static UDR routes configured.</div>
              ) : (
                rt.routes.slice(0, 5).map((r) => (
                  <div key={r.id} className="aznet-hover-route-row">
                    <code>{r.prefix}</code>
                    <span>
                      → {r.nextHopType}
                      {r.nextHopIp ? ` (${r.nextHopIp})` : ''}
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="aznet-hover-popover-footer">
              <button
                type="button"
                className="aznet-mini-btn"
                disabled={!onOpenEditorForEntity}
                onClick={() => {
                  const entity: AzSelectedEntity = {
                    kind: 'subnet',
                    vnetId: vnet.id,
                    subnetId: subnet.id,
                  }
                  onOpenEditorForEntity?.(entity, 'routes')
                  setHoverPopover(null)
                }}
              >
                Edit Route Table…
              </button>
              <button
                type="button"
                className="aznet-mini-btn aznet-danger-btn"
                disabled={!onAssociateSubnetRouteTable}
                onClick={() => {
                  onAssociateSubnetRouteTable?.(vnet.id, subnet.id, undefined)
                  setHoverPopover(null)
                }}
              >
                Detach
              </button>
            </div>
          </div>
        )
      })()}

      <CanvasControls zoom={zoom} onZoom={setZoom} {...availableZoomLimits}
        status={focusSelection && <div className="connection-focus-status" role="status" data-testid="connection-focus-status">
          <p>{focusTarget
            ? t('Focus: {0}. {1} rendered connections: {2} emphasized, {3} dimmed, 0 hidden.',
              focusTarget.name, connectionCurves.size, connectionCurves.size - dimmedConnections.size, dimmedConnections.size)
            : t('The focus target no longer exists. All {0} rendered connections are emphasized.', connectionCurves.size)}</p>
          <p>{t('View only, not a routed path. Inactive, failed and highlighted links stay prominent. Labels and policies stay visible; hover or focus a dimmed link to emphasize it.')}</p>
        </div>}
        onFitView={() => {
          setZoom(fitZoom); setPan({ x: fitBounds.x, y: fitBounds.y })
        }}
        onResetView={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>
        <button type="button" disabled={!focusCandidate} onClick={() => setFocusSelection(selected)}
          title={t('Emphasize direct connections for the selected node or the selected connection. Device selections use their parent VNet.')}>
          {t('Focus selected connections')}
        </button>
        {focusSelection && <button type="button" onClick={() => setFocusSelection(undefined)}>{t('Restore all connections')}</button>}
        {onResetLayout && <button type="button" onClick={onResetLayout}>{t('Reset layout')}</button>}
        {hasActiveHighlights && (
          <button
            type="button"
            className="aznet-clear-highlights-btn"
            data-testid="aznet-clear-highlights-btn"
            onClick={() => { setFocusSelection(undefined); onClearHighlights() }}
          >
            ✕ Clear highlights & icons
          </button>
        )}
      </CanvasControls>
    </div>
  )
}
