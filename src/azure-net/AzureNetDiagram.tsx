import { lazy, Suspense, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useWorkspaceEditorState } from '../workspace-context'
import { diagramCurve } from '../diagram-layout'
import { t } from '../i18n'
import { CanvasBackground, CanvasControls, CanvasEdgeSelection } from '../CanvasPresentation'
import { centerOfBox, connectionBend, fitDiagram } from '../connection-geometry'
import { NetworkNodeIcon } from '../NetworkNodeIcon'
import { DiagramNodeBadge, DiagramNodeText } from '../DiagramNodeLabels'
import { DiagramButton } from '../DiagramButton'
import { normalizeAzureRegionName } from '../er-locations-catalog'
import { azHubGatewayConnections, hubGatewayLabel } from '../hub-gateways'
import { useCanvasPresentation } from '../useCanvasPresentation'
import { useCanvasZoom } from '../useCanvasZoom'
import type { RouteMapDirection } from '../model'
import { azArsPolicyLinks } from './ars-route-maps'
import { CanvasVisualBoundary } from './CanvasVisualBoundary'
import type { AzureNetPolicySceneHandle } from './AzureNetPolicyScene'
import { azInterHubLinks } from './hub-routing'
import { inventoryCounts } from '../inventory'
import { azFindingFlows, type AzDiagnosticFinding } from './diagnostics'
import { subnetAddressError, vnetAddressError } from './addressing'
import type { AzFlowTrace, AzSimulationResult } from './engine'
import type { AzNetTopology, AzPeeringDirectionFlags, AzUdrTable, AzVNet } from './model'
import { resolvedWans } from '../wan-scopes'
import { privateDnsZoneBoxes } from '../private-dns-layout'
import { groupAzNetSites, groupAzNetSpokes, isHubVnetRole, spokeGroupProjection } from '../spoke-groups'
import { PresentationNodeGroup } from '../PresentationNodeGroup'

const zoomLimits = { minZoom: 0.65, maxZoom: 1.6, zoomStep: 0.15 }
const WanFabricScene = lazy(() => import('./WanFabricScene').then((module) => ({ default: module.WanFabricScene })))
const ConnectedGroupScene = lazy(() => import('./ConnectedGroupScene'))
const AzureNetPathMotion = lazy(() => import('./AzureNetPathMotion'))
const AzureNetHoverEditor = lazy(() => import('./AzureNetHoverEditor'))
const AzureNetPolicyScene = lazy(() => import('./AzureNetPolicyScene'))
const PrivateDnsScene = lazy(() => import('../PrivateDnsScene'))
const P2sScene = lazy(() => import('./P2sScene'))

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
  | { kind: 'inter-wan-vpn'; linkId: string }
  | { kind: 'p2s-client'; clientId: string }
  | { kind: 'p2s-gateway'; gatewayId: string }
  | { kind: 'vpn-connection'; connectionId: string }
  | { kind: 'site-link'; siteLinkId: string }
  | { kind: 'vwan-hub'; hubId: string }
  | { kind: 'er-location'; locationId: string }
  | { kind: 'site'; siteId: string }

export type AzContextMenuTarget =
  | { kind: 'canvas'; x: number; y: number; svgX: number; svgY: number }
  | { kind: 'entity'; x: number; y: number; entity: AzSelectedEntity; routeMap?: AzRouteMapSelection; regroup?: { label: string; run: () => void } }

export interface AzRouteMapSelection {
  owner: Extract<AzSelectedEntity, { kind: 'site' | 'route-server' | 'vwan-hub' }>
  connectionId: string
  direction: RouteMapDirection
}

interface AzureNetDiagramProps {
  emptyActions?: ReactNode
  selectionActions?: ReactNode
  status?: ReactNode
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
    nodeKind: 'private-dns-zone' | 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site',
    nodeId: string,
    x: number,
    y: number,
    members?: { id: string; x: number; y: number }[],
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
  onOpenDns?: (zoneId: string) => void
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
    wans[wan.id] = { x: saved?.x ?? 190 + index * 480, y: saved?.y ?? 195, width: 180, height: 52 }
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
  status,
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
  onContextMenu: onEntityContextMenu,
  onMoveNode,
  onResetLayout,
  onTogglePeeringEnabled,
  onUpdatePeeringFlag,
  onUpdateRouteTable,
  onAssociateSubnetRouteTable,
  onOpenEditorForEntity,
  onOpenVnetConnection,
  onOpenDns,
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
  const { connectionStyle, groupEquivalentSpokes } = useCanvasPresentation()
  const [expandedSpokes, setExpandedSpokes] = useState<Set<string>>(() => new Set())
  const [expandedSites, setExpandedSites] = useState<Set<string>>(() => new Set())
  const [wasGrouping, setWasGrouping] = useState(groupEquivalentSpokes)
  if (wasGrouping !== groupEquivalentSpokes) {
    setWasGrouping(groupEquivalentSpokes)
    if (!groupEquivalentSpokes) {
      setExpandedSpokes(new Set())
      setExpandedSites(new Set())
    }
  }
  const shellRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const tooltipId = useId()
  const policyScene = useRef<AzureNetPolicySceneHandle>(null)
  const closePolicyPreview = () => policyScene.current?.close()
  useEffect(() => () => {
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
        nodeKind: 'private-dns-zone' | 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site'
        nodeId: string
        startMouseX: number
        startMouseY: number
        origX: number
        origY: number
        members?: { id: string; x: number; y: number }[]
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

  const [preview, setPreview] = useState<{ kind: 'private-dns-zone' | 'connected-group' | 'wan' | 'vnet' | 'vwan-hub' | 'er-location' | 'site'; id: string; x: number; y: number } | null>(null)
  const dragPointerId = useRef<number | null>(null)
  const suppressBackgroundClick = useRef(false)
  const clearDrag = (event?: { pointerId: number }) => {
    if (event && event.pointerId !== dragPointerId.current) return
    if (event && dragState?.mode === 'node' && dragState.members) suppressBackgroundClick.current = true
    dragPointerId.current = null
    setPreview(null)
    setDragState(null)
  }
  useEffect(() => {
    if (!dragState) return
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        suppressBackgroundClick.current = true
        dragPointerId.current = null; setPreview(null); setDragState(null)
      }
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
  const selectedPeering = selected?.kind === 'peering' ? topology.vnetPeerings.find(link => link.id === selected.peeringId) : undefined
  const focusedPeering = focusSelection?.kind === 'peering' ? topology.vnetPeerings.find(link => link.id === focusSelection.peeringId) : undefined
  const excludedSpokes = new Set(groupEquivalentSpokes ? [
    ...expandedSpokes,
    ...topology.vnets.filter(vnet => faults[vnet.id] || risks[vnet.id] || vnetAddressError(vnet)
      || vnet.subnets.some(subnet => faults[subnet.id] || risks[subnet.id] || subnetAddressError(vnet.prefixes, subnet.prefix))).map(vnet => vnet.id),
    ...(selected && 'vnetId' in selected ? [selected.vnetId] : []),
    ...(focusSelection && 'vnetId' in focusSelection ? [focusSelection.vnetId] : []),
    ...[selectedPeering, focusedPeering].flatMap(link => link ? [link.vnetAId, link.vnetBId] : []),
    ...topology.vnetPeerings.filter(link => faults[link.id] || risks[link.id]).flatMap(link => [link.vnetAId, link.vnetBId]),
  ] : [])
  const canGroup = groupEquivalentSpokes && !forwardTrace && !reverseTrace
    && !additionalForwardTraces.length && !additionalReverseTraces.length
    && !(showDiagnosticBadges && diagnostics.some(finding => finding.severity !== 'info'))
  const spokeGroups = canGroup ? groupAzNetSpokes(topology, excludedSpokes) : []
  const excludedSites = new Set([
    ...expandedSites,
    ...topology.sites.filter(site => faults[site.id] || risks[site.id]).map(site => site.id),
    ...[selected, focusSelection].flatMap(entity => {
      if (entity?.kind === 'site') return [entity.siteId]
      if (entity?.kind === 'er-link') {
        const link = topology.erLinks.find(link => link.id === entity.linkId)
        return link?.targetKind === 'site' ? [link.targetId] : []
      }
      if (entity?.kind === 'vpn-connection') return topology.vpnConnections.filter(link => link.id === entity.connectionId).map(link => link.siteId)
      return []
    }),
    ...topology.erLinks.filter(link => link.targetKind === 'site' && (faults[link.id] || risks[link.id])).map(link => link.targetId),
    ...topology.vpnConnections.filter(link => faults[link.id] || risks[link.id]).map(link => link.siteId),
  ])
  const siteGroups = canGroup ? groupAzNetSites(topology, excludedSites) : []
  const eligibleSpokeGroups = groupEquivalentSpokes ? groupAzNetSpokes(topology) : []
  const eligibleSiteGroups = groupEquivalentSpokes ? groupAzNetSites(topology) : []
  const regroup = (kind?: 'spoke' | 'site', members?: { id: string }[]) => {
    const ids = members && new Set(members.map(member => member.id))
    if (kind !== 'site') setExpandedSpokes(previous => new Set([...previous].filter(id => ids && !ids.has(id))))
    if (kind !== 'spoke') setExpandedSites(previous => new Set([...previous].filter(id => ids && !ids.has(id))))
    setFocusSelection(undefined)
    onClearSelection()
    requestAnimationFrame(() => svgRef.current?.querySelector<SVGGElement>(
      members ? `[data-representative-id="${CSS.escape(members[0].id)}"]` : '.presentation-node-group',
    )?.focus())
  }
  const onContextMenu = onEntityContextMenu && ((target: AzContextMenuTarget) => {
    if (target.kind !== 'entity' || !canGroup) { onEntityContextMenu(target); return }
    const entity = target.entity
    const kind = entity.kind === 'vnet' ? 'spoke' : entity.kind === 'site' ? 'site' : undefined
    const id = entity.kind === 'vnet' ? entity.vnetId : entity.kind === 'site' ? entity.siteId : undefined
    const group = (kind === 'spoke' ? eligibleSpokeGroups : eligibleSiteGroups).find(group => group.members.some(member => member.id === id))
    onEntityContextMenu(group && kind ? { ...target, regroup: {
      label: t(kind === 'spoke' ? 'Group with similar spokes' : 'Group with similar sites'),
      run: () => regroup(kind, group.members),
    } } : target)
  })
  const { visible: visualVnets, hidden: hiddenSpokes, byRepresentative: groupedSpokes } = spokeGroupProjection(topology.vnets, spokeGroups)
  const { visible: visualSites, hidden: hiddenSites, byRepresentative: groupedSites } = spokeGroupProjection(topology.sites, siteGroups)
  const visualErLinks = topology.erLinks.filter(link => link.targetKind !== 'site' || !hiddenSites.has(link.targetId))
  const visualVpnConnections = topology.vpnConnections.filter(link => !hiddenSites.has(link.siteId))
  const positions = computePositions({ ...topology, vnets: visualVnets, sites: visualSites })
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
  for (const group of spokeGroups) for (const member of group.members) positions.vnets[member.id] = positions.vnets[group.representative.id]
  for (const group of siteGroups) for (const member of group.members) positions.sites[member.id] = positions.sites[group.representative.id]
  const startGroupDrag = (event: React.PointerEvent<SVGGElement>, nodeKind: 'vnet' | 'site',
    nodeId: string, box: BoxPosition, members: { id: string }[]) => {
    if (event.button !== 0 || readOnly) return
    event.stopPropagation()
    const expandedPositions = computePositions(topology)
    const collection = nodeKind === 'vnet' ? expandedPositions.vnets : expandedPositions.sites
    setDragState({
      mode: 'node', nodeKind, nodeId, startMouseX: event.clientX, startMouseY: event.clientY,
      origX: box.x, origY: box.y,
      members: members.map(member => ({ id: member.id, x: collection[member.id].x, y: collection[member.id].y })),
    })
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
          endpoints.some((ref) => (ref?.kind === 'subnet' || ref?.kind === 'vnet') && ref.vnetId === id)
      }
      if (kind === 'site') return endpoints.some((ref) => ref?.kind === 'site' && ref.siteId === id)
      if (kind === 'vwan-hub') return endpoints.some((ref) => ref?.kind === 'vwanHub' && ref.hubId === id)
      return finding.erLocationId === id
    }) : []

  const diagnosticNodes = [
    ...topology.vnets.map((node) => ({ kind: 'vnet' as const, id: node.id, name: node.name, box: positions.vnets[node.id] })),
    ...topology.vwanHubs.map((node) => ({ kind: 'vwan-hub' as const, id: node.id, name: node.name, box: positions.vwanHubs[node.id] })),
    ...topology.erLocations.map((node) => ({ kind: 'er-location' as const, id: node.id, name: node.name, box: positions.erLocations[node.id] })),
    ...visualSites.map((node) => ({ kind: 'site' as const, id: node.id, name: node.name, box: positions.sites[node.id] })),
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
      if (dragState.members || dragState.nodeKind === 'private-dns-zone') {
        if (!suppressBackgroundClick.current && Math.hypot(e.clientX - dragState.startMouseX, e.clientY - dragState.startMouseY) < 4) return
        suppressBackgroundClick.current = true
      }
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
      const moved = suppressBackgroundClick.current || Math.hypot(event.clientX - dragState.startMouseX, event.clientY - dragState.startMouseY) >= 4
      if ((dragState.members || dragState.nodeKind === 'private-dns-zone') && !moved) { clearDrag(); return }
      const { dx, dy } = clientToSvgDelta(event.clientX - dragState.startMouseX, event.clientY - dragState.startMouseY)
      const x = Math.round(dragState.origX + dx), y = Math.round(dragState.origY + dy)
      if (dragState.members || dragState.nodeKind === 'private-dns-zone') suppressBackgroundClick.current = true
      if (x !== dragState.origX || y !== dragState.origY) onMoveNode(dragState.nodeKind, dragState.nodeId, x, y,
        dragState.members?.map(member => ({ id: member.id,
          x: Math.round(member.x + dx), y: Math.round(member.y + dy) })))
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
  const p2sY = Math.max(400, ...[...motionBoxes.values()].map(box => box.y + box.height)) + 80
  for (const [index, gateway] of (topology.p2sGateways ?? []).entries()) {
    const saved = topology.layout?.positions[topology.layout.mode]?.[gateway.id]
    motionBoxes.set(`p2s-gateway:${gateway.id}`, { x: saved?.x ?? 100 + index * 300, y: saved?.y ?? p2sY, width: 240, height: 72 })
    for (const [clientIndex, client] of (topology.p2sClients ?? []).filter(client => client.gatewayId === gateway.id).entries()) {
      const saved = topology.layout?.positions[topology.layout.mode]?.[client.id]
      motionBoxes.set(`p2s-client:${client.id}`, { x: saved?.x ?? 100 + index * 300, y: saved?.y ?? p2sY + 120 + clientIndex * 110, width: 240, height: 72 })
    }
  }
  const deviceOwners = new Map(topology.vnets.flatMap((vnet) =>
    [...vnet.gateways, ...vnet.appliances].map((device) => [device.id, `vnet:${vnet.id}`] as const),
  ))
  const targetKey = (kind: string, id: string) =>
    kind === 'site' || kind === 'vwan-hub' ? `${kind}:${id}` : deviceOwners.get(id)
  const groupLinks = useMemo(() => groupScene?.connectedGroupLinks(topology) ?? [], [groupScene, topology])
  const selectedGroup = selected?.kind === 'connected-group'
    ? topology.connectedGroups?.find((group) => group.id === selected.groupId) : undefined
  const selectedGroupMembers = new Set(selectedGroup?.memberVnetIds)
  const visibleGroupLinks = groupLinks.filter((link) => forwardEdges.has(link.id) || reverseEdges.has(link.id) ||
    (selected?.kind === 'connected-group' ? link.groupIds.includes(selected.groupId)
      : selected && 'vnetId' in selected && [link.from, link.to].includes(`vnet:${selected.vnetId}`)))
  const connections = [
    ...visibleGroupLinks,
    ...azInterHubLinks(topology),
    ...(topology.interWanVpns ?? []).map((link) => ({ id: link.id, from: `vwan-hub:${link.aHubId}`, to: `vwan-hub:${link.bHubId}` })),
    ...(topology.p2sGateways ?? []).map(gateway => ({ id: `p2s-gateway:${gateway.id}`, from: `p2s-gateway:${gateway.id}`, to: `vwan-hub:${gateway.hubId}` })),
    ...(topology.p2sClients ?? []).map(client => ({ id: `p2s-client:${client.id}`, from: `p2s-client:${client.id}`, to: `p2s-gateway:${client.gatewayId}` })),
    ...topology.vnetPeerings.filter(link => !hiddenSpokes.has(link.vnetAId) && !hiddenSpokes.has(link.vnetBId))
      .map((link) => ({ id: link.id, from: `vnet:${link.vnetAId}`, to: `vnet:${link.vnetBId}` })),
    ...visualVnets.flatMap((vnet) => vnet.vwanHubAttachment ? [{
      id: `vhub-attach:${vnet.id}:${vnet.vwanHubAttachment.hubId}`, from: `vnet:${vnet.id}`, to: `vwan-hub:${vnet.vwanHubAttachment.hubId}`,
    }] : []),
    ...visualErLinks.map((link) => ({ id: link.id, from: `er-location:${link.locationId}`, to: targetKey(link.targetKind, link.targetId) })),
    ...(topology.erGlobalReachLinks ?? []).map((link) => ({ id: link.id, from: `er-location:${link.locationAId}`, to: `er-location:${link.locationBId}` })),
    ...visualVpnConnections.map((link) => ({ id: link.id, from: `site:${link.siteId}`, to: targetKey(link.targetKind, link.targetId) })),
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
  const networkBoxes = [...motionBoxes.values(), ...Object.values(positions.wans), ...Object.values(positions.connectedGroups)]
  const privateDns = topology.application?.privateDns
  const dnsBoxes = privateDnsZoneBoxes(privateDns?.configuration.zones ?? [], networkBoxes,
    topology.layout?.positions[topology.layout.mode])
  if (preview?.kind === 'private-dns-zone' && dnsBoxes[preview.id]) Object.assign(dnsBoxes[preview.id], { x: preview.x, y: preview.y })
  const dnsOwners = Object.fromEntries(topology.vnets.map((vnet) => [vnet.id, { ...positions.vnets[vnet.id], name: vnet.name }]))
  const fitBounds = fitDiagram([...networkBoxes, ...Object.values(dnsBoxes)], 1180 / 790)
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
    ...topology.vnets.flatMap((vnet) => vnet.vwanHubAttachment && !vnet.vwanHubAttachment.enabled
      ? [`vhub-attach:${vnet.id}:${vnet.vwanHubAttachment.hubId}`] : []),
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
  const connectionAttributes = (id: string, enabled: boolean, detail?: string) => {
    const edge = connectionCurves.get(id)
    const target = [...topology.erLinks, ...topology.vpnConnections].find((link) => link.id === id)?.targetId
    const failures = [...new Set([id, target, edge?.from.slice(edge.from.indexOf(':') + 1), edge?.to.slice(edge.to.indexOf(':') + 1)]
      .flatMap((nodeId) => nodeId ? (faults[nodeId] ?? []).map((fault) => fault.name) : []))]
    return {
      ...focusAttributes(id),
      'data-configured-enabled': String(enabled),
      'data-flow-direction': forwardEdges.has(id) ? reverseEdges.has(id) ? 'both' : 'forward' : reverseEdges.has(id) ? 'return' : undefined,
      'aria-description': [
        t(enabled ? 'Configured enabled (solid). This is not a live health check.' : 'Configured disabled (dotted).'),
        forwardEdges.has(id) ? t('Forward flow.') : '',
        reverseEdges.has(id) ? t('Return flow.') : '',
        detail,
        failures.length ? t('Simulated failure: {0}', failures.join(', ')) : '',
      ].filter(Boolean).join(' '),
    }
  }
  const hasRouteMapPolicies = !!topology.routeMaps?.length || topology.vnets.some((vnet) => !!vnet.routeServer?.routeMaps?.length)
  const viewW = 1180 / zoom
  const viewH = 790 / zoom
  const unavailableVisual = t('Optional canvas visual unavailable. Reconnect and reload to retry; routing results remain available.')

  return (
    <div ref={shellRef} className="aznet-canvas-shell" data-testid="aznet-canvas-shell">
      {!readOnly && selectionActions}
      {!readOnly && !topology.vnets.length && !topology.vwanHubs.length && !topology.sites.length && !topology.erLocations.length && !privateDns?.configuration.zones.length && emptyActions}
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
          if (!event.currentTarget.contains(event.target as Node)) return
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
          if (!e.currentTarget.contains(e.target as Node)) return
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
          if (!e.currentTarget.contains(e.target as Node)) return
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

        {!!privateDns?.configuration.zones.length && <Suspense fallback={null}><PrivateDnsScene layer="edges"
          workspace={privateDns} boxes={dnsBoxes} owners={dnsOwners} /></Suspense>}
        {/* 1. VNet Peerings */}
        {!!topology.connectedGroups?.length && <Suspense fallback={null}><ConnectedGroupScene layer="edges"
          topology={topology} groups={positions.connectedGroups} vnets={positions.vnets} selected={selected}
          links={visibleGroupLinks} curves={connectionCurves} forwardEdges={forwardEdges} reverseEdges={reverseEdges}
          dimmedConnections={dimmedConnections} /></Suspense>}
        {topology.vnetPeerings.map((peering) => {
          if (hiddenSpokes.has(peering.vnetAId) || hiddenSpokes.has(peering.vnetBId)) return null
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
          if (!peering.enabled) flagsSummary.push('OFF')
          if (!peering.aToB.allowVirtualNetworkAccess || !peering.bToA.allowVirtualNetworkAccess) {
            flagsSummary.push('VNetAccess:OFF')
          }

          return (
            <DiagramButton
              key={peering.id}
              {...connectionAttributes(peering.id, peering.enabled, !peering.aToB.allowVirtualNetworkAccess || !peering.bToA.allowVirtualNetworkAccess
                ? t('VNet access is restricted by peering flags.') : undefined)}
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
              <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!peering.enabled} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4 : 2.5}
                strokeDasharray={peering.enabled ? undefined : '2 7'}
                strokeLinecap={peering.enabled ? undefined : 'round'}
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
        {(topology.interWanVpns ?? []).map((link) => {
          const curve = connectionCurves.get(link.id)?.curve
          if (!curve) return null
          const entity: AzSelectedEntity = { kind: 'inter-wan-vpn', linkId: link.id }
          const isSelected = selected?.kind === 'inter-wan-vpn' && selected.linkId === link.id
          const stroke = faults[link.id] ? 'var(--error)' : forwardEdges.has(link.id) ? 'var(--forward)'
            : reverseEdges.has(link.id) ? 'var(--return)' : isSelected ? 'var(--accent)' : 'var(--link)'
          return <DiagramButton key={link.id} {...connectionAttributes(link.id, link.enabled)}
            className="aznet-edge-group" data-testid={`aznet-interwan-${link.id}`}
            role="button" tabIndex={0}
            aria-label={t('Select inter-WAN VPN {0}', link.name)} aria-pressed={isSelected}
            onKeyDown={(event) => openKeyboardContext(event, entity)}
            onClick={(event) => { event.stopPropagation(); onSelect(entity) }}
            onContextMenu={(event) => {
              event.preventDefault(); event.stopPropagation(); onSelect(entity)
              onContextMenu?.({ kind: 'entity', x: event.clientX, y: event.clientY, entity })
            }}>
            <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!link.enabled} />
            <path className="aznet-edge-path" d={curve.d} fill="none" stroke={stroke} strokeWidth={3}
              strokeDasharray={link.enabled ? undefined : '2 7'} strokeLinecap={link.enabled ? undefined : 'round'} />
            <text x={curve.label.x} y={curve.label.y - 8} textAnchor="middle" fill="var(--text)" fontSize={10}>
              {t('Inter-WAN VPN')}{!link.enabled ? ` · ${t('OFF')}` : ''}{link.status === 'unknown' ? ` · ${t('Unknown')}` : ''}
            </text>
          </DiagramButton>
        })}
        {!!topology.p2sGateways?.length && <Suspense fallback={null}><P2sScene topology={topology} boxes={motionBoxes}
          curves={connectionCurves} selected={selected} onSelect={onSelect} onContextMenu={onContextMenu}
          onKeyDown={openKeyboardContext} forwardEdges={forwardEdges} reverseEdges={reverseEdges}
          failedIds={new Set(Object.keys(faults))} /></Suspense>}
        {/* 2. VNet-to-vWAN Hub Attachments */}
        {visualVnets.map((vnet) => {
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
          return <DiagramButton key={edgeId} {...connectionAttributes(edgeId, att.enabled)}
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
            <CanvasEdgeSelection selected={selected?.kind === 'vnet' && selected.vnetId === vnet.id} path={curve.d} dotted={!att.enabled} />
            <path className="aznet-edge-path" d={curve.d} fill="none"
              stroke={inForward ? 'var(--forward)' : inReverse ? 'var(--return)' : 'var(--info)'}
              strokeWidth={inForward || inReverse ? 4 : 2.5}
              strokeDasharray={att.enabled ? undefined : '2 7'} strokeLinecap={att.enabled ? undefined : 'round'} />
            <rect x={curve.label.x - 62} y={curve.label.y - 11} width={124} height={22} rx={6}
              fill="var(--surface)" stroke="var(--info)" />
            <text x={curve.label.x} y={curve.label.y + 4} textAnchor="middle" fontSize={10} fill="var(--text)">
              {t('VNet connection')}{!att.enabled ? ' · OFF' : ''}
            </text>
          </DiagramButton>
        })}

        {/* 3. ExpressRoute Links (via MSEE Locations) */}
        {visualErLinks.map((link) => {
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
              {...connectionAttributes(link.id, link.enabled, hasSkuMismatch ? t('ExpressRoute SKU mismatch.') : undefined)}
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
              <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!link.enabled} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4.2 : 2.8}
                strokeDasharray={link.enabled ? undefined : '2 7'}
                strokeLinecap={link.enabled ? undefined : 'round'}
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
              {...connectionAttributes(grLink.id, grLink.enabled)}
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
              <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!grLink.enabled} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 4 : 2.6}
                strokeDasharray={grLink.enabled ? undefined : '2 7'}
                strokeLinecap={grLink.enabled ? undefined : 'round'}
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
        {visualVpnConnections.map((conn) => {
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
              {...connectionAttributes(conn.id, conn.enabled, unavailable
                ? t('VPN underlay {0}: {1}', underlay.state, underlay.reason) : undefined)}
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
              <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!conn.enabled} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 3.8 : 2.2}
                strokeDasharray={conn.enabled ? undefined : '2 7'}
                strokeLinecap={conn.enabled ? undefined : 'round'}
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
              {...connectionAttributes(sLink.id, sLink.enabled)}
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
              <CanvasEdgeSelection selected={isSelected} path={curve.d} dotted={!sLink.enabled} />
              <path className="aznet-edge-path" d={curve.d} fill="none"
                stroke={stroke}
                strokeWidth={inForward || inReverse || isSelected ? 3.6 : 2}
                strokeDasharray={sLink.enabled ? undefined : '2 7'}
                strokeLinecap={sLink.enabled ? undefined : 'round'}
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

        {!!(forwardTraces.length || reverseTraces.length) && <CanvasVisualBoundary fallback={<text role="status" x={pan.x + 12} y={pan.y + 24}
          fill="var(--warning)" fontSize={12}>{unavailableVisual}</text>}>
          <Suspense fallback={<text role="status" data-testid="aznet-path-motion-loading" x={pan.x + 12} y={pan.y + 24}
            fill="var(--text)" fontSize={12} pointerEvents="none">{t('Loading flow animation…')}</text>}><AzureNetPathMotion topology={topology} groupLinks={groupLinks} connectionCurves={connectionCurves}
            targetKey={targetKey} forwardTraces={forwardTraces} reverseTraces={reverseTraces} pixelsPerUnit={pixelsPerUnit} /></Suspense>
        </CanvasVisualBoundary>}

        {/* 6. Compound VNet Cards */}
        {visualVnets.map((vnet, vnetIndex) => {
          const box = positions.vnets[vnet.id]
          if (!box) return null
          const group = groupedSpokes.get(vnet.id)
          if (group) return <PresentationNodeGroup key={vnet.id} members={group.members} kind="spoke" {...box}
            onPointerDown={event => startGroupDrag(event, 'vnet', vnet.id, box, group.members)}
            onExpand={event => {
              if (event.type === 'click' && suppressBackgroundClick.current) return
              setExpandedSpokes(previous => new Set([...previous, ...group.members.map(member => member.id)]))
              requestAnimationFrame(() => svgRef.current?.querySelector<SVGGElement>(`[data-testid="aznet-vnet-${CSS.escape(vnet.id)}"] [role="button"]`)?.focus())
            }} />
          const isVnetSelected = selected?.kind === 'vnet' && selected.vnetId === vnet.id
          const membershipDescription = selectedGroup && selectedGroupMembers.has(vnet.id)
            ? `${t('Connected group {0}', selectedGroup.name)}. ${t('Applied connectivity, not an AVNM network group. Membership links are not packet paths.')}`
            : undefined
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
              aria-description={membershipDescription}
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
              {selectedGroup && membershipDescription && <rect
                data-testid="aznet-connected-group-member-highlight" data-connected-group-id={selectedGroup.id}
                x={box.x - 5} y={box.y - 5} width={box.width + 10} height={box.height + 10} rx={16}
                fill="none" stroke="var(--info)" strokeWidth={2.5} strokeDasharray="5 3"
                pointerEvents="none" aria-hidden="true" />}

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
                    aria-label={readOnly ? `${visibleSubnetLabel} · Subnet ${vnet.name} (${subnet.prefix})` : `${visibleSubnetLabel} · Subnet ${vnet.name} / ${subnet.name} (${subnet.prefix})${inventory.nics ? ` · VM ${inventory.workloads} · NIC ${inventory.nics} · Public IP ${inventory.publicIps}` : ''}${inventory.natGateways ? ` · NAT Gateway ${inventory.natGateways}` : ''}${inventory.loadBalancers ? ` · LB ${inventory.loadBalancers}` : ''}`}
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
        {visualSites.map((site) => {
          const box = positions.sites[site.id]
          if (!box) return null
          const group = groupedSites.get(site.id)
          if (group) return <PresentationNodeGroup key={site.id} members={group.members} kind="site" {...box}
            onPointerDown={event => startGroupDrag(event, 'site', site.id, box, group.members)}
            onExpand={event => {
              if (event.type === 'click' && suppressBackgroundClick.current) return
              setExpandedSites(previous => new Set([...previous, ...group.members.map(member => member.id)]))
              requestAnimationFrame(() => svgRef.current?.querySelector<SVGGElement>(`[data-testid="aznet-site-${CSS.escape(site.id)}"]`)?.focus())
            }} />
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
        {!!privateDns?.configuration.zones.length && <Suspense fallback={null}><PrivateDnsScene layer="nodes"
          workspace={privateDns} boxes={dnsBoxes} owners={dnsOwners}
          onOpenDns={readOnly ? undefined : (zoneId, event) => { if (!event || !suppressBackgroundClick.current) onOpenDns?.(zoneId) }}
          onMove={readOnly ? undefined : (id, x, y) => onMoveNode('private-dns-zone', id, x, y)}
          onCancelDrag={clearDrag}
          onStartDrag={readOnly ? undefined : (event, id, box) => setDragState({
            mode: 'node', nodeKind: 'private-dns-zone', nodeId: id,
            startMouseX: event.clientX, startMouseY: event.clientY, origX: box.x, origY: box.y,
          })} /></Suspense>}
        {hasRouteMapPolicies && <CanvasVisualBoundary fallback={<text role="status" x={pan.x + 12} y={pan.y + 24}
          fill="var(--warning)" fontSize={12}>{unavailableVisual}</text>}>
          <Suspense fallback={null}><AzureNetPolicyScene ref={policyScene} topology={topology} vnetBoxes={positions.vnets}
            motionBoxes={motionBoxes} connectionCurves={connectionCurves} targetKey={targetKey} mappedArsLinks={mappedArsLinks}
            faults={faults} pan={pan} onClearHover={() => setHoverPopover(null)} onContextMenu={onContextMenu}
            onShowRouteMapRules={onShowRouteMapRules} /></Suspense>
        </CanvasVisualBoundary>}
      </svg>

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

      {hoverPopover && hoverPopover.kind !== 'subnet' &&
        !faults[hoverPopover.kind === 'peering' ? hoverPopover.peeringId : hoverPopover.vnetId] &&
        <CanvasVisualBoundary fallback={<p role="status">{unavailableVisual}</p>}>
          <Suspense fallback={null}><AzureNetHoverEditor topology={topology} hoverPopover={hoverPopover}
            onSelect={onSelect} onTogglePeeringEnabled={onTogglePeeringEnabled} onUpdatePeeringFlag={onUpdatePeeringFlag}
            onOpenEditorForEntity={onOpenEditorForEntity} onUpdateRouteTable={onUpdateRouteTable}
            onAssociateSubnetRouteTable={onAssociateSubnetRouteTable} clearHoverTimer={clearHoverTimer}
            scheduleClosePopover={scheduleClosePopover} onClose={() => setHoverPopover(null)} /></Suspense>
        </CanvasVisualBoundary>}

      <details className="aznet-link-legend">
        <summary>{t('Link states')}</summary>
        <p>{t('Connection lines: solid = configured enabled; dotted + OFF = configured disabled. Labels identify transport. Configuration is not live health.')}</p>
        <p>{t('Flow direction uses moving markers and Forward/Return labels, not base-line dashes. Ownership and placement lines are separate.')}</p>
      </details>
      <CanvasControls zoom={zoom} onZoom={setZoom} {...availableZoomLimits}
        status={<>{status}{focusSelection && <div className="connection-focus-status" role="status" data-testid="connection-focus-status">
          <p>{focusTarget
            ? t('Focus: {0}. {1} rendered connections: {2} emphasized, {3} dimmed, 0 hidden.',
              focusTarget.name, connectionCurves.size, connectionCurves.size - dimmedConnections.size, dimmedConnections.size)
            : t('The focus target no longer exists. All {0} rendered connections are emphasized.', connectionCurves.size)}</p>
          <p>{t('View only, not a routed path. Inactive, failed and highlighted links stay prominent. Labels and policies stay visible; hover or focus a dimmed link to emphasize it.')}</p>
        </div>}</>}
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
        {groupEquivalentSpokes && (eligibleSpokeGroups.length > 0 || eligibleSiteGroups.length > 0) &&
          <button type="button" disabled={!canGroup} onClick={() => regroup()}
            title={t('Visually aggregate sites and VNets that have the same connectivity pattern. Clear selection and connection focus; traces, issues and failures remain expanded.')}>
            {t('Regroup spokes and sites')}
          </button>}
        {groupEquivalentSpokes && (hiddenSpokes.size > 0 || hiddenSites.size > 0) && <span role="status">{t('Visual group only. Original resources, prefixes and routing are unchanged.')}</span>}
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
