import type { KeyboardEvent } from 'react'
import { DiagramButton } from '../DiagramButton'
import { DiagramNodeText } from '../DiagramNodeLabels'
import { centerOfBox } from '../connection-geometry'
import { diagramCurve } from '../diagram-layout'
import { t } from '../i18n'
import { resolvedWanId, resolvedWans } from '../wan-scopes'
import type { AzNetTopology } from './model'
import type { AzContextMenuTarget, AzSelectedEntity } from './AzureNetDiagram'
import { azInterHubLinks } from './hub-routing'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

type WanMeshProps = {
  topology: AzNetTopology
  curves: Map<string, { curve: { d: string } }>
  selected?: AzSelectedEntity
  forwardEdges: Set<string>
  reverseEdges: Set<string>
  dimmedConnections: Set<string>
}

export function WanFabricScene(props: WanMeshProps | {
  topology: AzNetTopology
  wans: Record<string, Box>
  hubs: Record<string, Box>
  selected?: AzSelectedEntity
  readOnly: boolean
  onSelect: (entity: AzSelectedEntity) => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>, entity: AzSelectedEntity) => void
  onStartDrag: (state: { mode: 'node'; nodeKind: 'wan'; nodeId: string; startMouseX: number; startMouseY: number; origX: number; origY: number }) => void
  onMenu?: (target: AzContextMenuTarget) => void
}) {
  if ('curves' in props) return <WanMeshScene {...props} />
  const { topology, wans, hubs, selected, readOnly, onSelect, onKeyDown, onStartDrag, onMenu } = props
  return <>
    {topology.vwanHubs.map((hub) => {
      const owner = wans[resolvedWanId(hub)], box = hubs[hub.id]
      if (!owner || !box) return null
      const curve = diagramCurve(centerOfBox(owner), centerOfBox(box),
        { x: owner.width / 2, y: owner.height / 2 }, { x: box.width / 2, y: box.height / 2 }, 0)
      return <path key={`membership:${hub.id}`} className="wan-membership" data-testid="aznet-wan-membership"
        d={curve.d} fill="none" stroke="var(--info)" strokeWidth={1.5} strokeDasharray="4 5" pointerEvents="none">
        <title>{t('Membership links show ownership only. Packets travel directly between eligible hubs.')}</title>
      </path>
    })}
    {resolvedWans(topology.wans, topology.vwanHubs).map((wan) => {
      const box = wans[wan.id]
      const isSelected = selected?.kind === 'wan' && selected.wanId === wan.id
      const entity = { kind: 'wan' as const, wanId: wan.id }
      return <DiagramButton key={`wan:${wan.id}`} className="network-node" data-testid={`aznet-wan-${wan.id}`}
        role={readOnly ? undefined : 'button'} aria-label={readOnly ? wan.name : t('Select Virtual WAN {0}', wan.name)}
        aria-pressed={readOnly ? undefined : isSelected} tabIndex={readOnly ? undefined : 0}
        onKeyDown={readOnly ? undefined : (event) => onKeyDown(event, entity)}
        onClick={readOnly ? undefined : (event) => { event.stopPropagation(); onSelect(entity) }}
        onPointerDown={readOnly ? undefined : (event) => {
          if (event.button === 2) return
          event.stopPropagation()
          onStartDrag({ mode: 'node', nodeKind: 'wan', nodeId: wan.id,
            startMouseX: event.clientX, startMouseY: event.clientY, origX: box.x, origY: box.y })
        }}
        onContextMenu={readOnly ? undefined : (event) => {
          event.preventDefault(); event.stopPropagation(); onSelect(entity)
          onMenu?.({ kind: 'entity', entity, x: event.clientX, y: event.clientY })
        }} style={{ cursor: readOnly ? 'default' : 'grab' }}>
        <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={30}
          fill="var(--surface-muted)" stroke={isSelected ? 'var(--accent)' : 'var(--info)'} strokeWidth={isSelected ? 2.6 : 1.8} />
        <g aria-hidden="true" transform={`translate(${box.x + 23},${box.y + 23})`} fill="var(--info)" stroke="var(--info)">
          <path d="M0 0 L14 0 L7 13 Z" fill="none" />
          <circle r="3" /><circle cx="14" r="3" /><circle cx="7" cy="13" r="3" />
        </g>
        <DiagramNodeText text={wan.name} x={box.x + 48} y={box.y + 27} width={box.width - 62} weight={700} />
        <DiagramNodeText text={t('{0} member hubs', topology.vwanHubs.filter((hub) => resolvedWanId(hub) === wan.id).length)}
          x={box.x + 48} y={box.y + 46} width={box.width - 62} fontSize={10} />
      </DiagramButton>
    })}
  </>
}

function WanMeshScene({ topology, curves, selected, forwardEdges, reverseEdges, dimmedConnections }: WanMeshProps) {
  return azInterHubLinks(topology).map((link) => {
    const curve = curves.get(link.id)?.curve
    if (!curve) return null
    const forward = forwardEdges.has(link.id), reverse = reverseEdges.has(link.id)
    const revealed = selected?.kind === 'wan'
      ? topology.vwanHubs.some((hub) => resolvedWanId(hub) === selected.wanId && link.from === `vwan-hub:${hub.id}`)
      : selected?.kind === 'vwan-hub' && [link.from, link.to].includes(`vwan-hub:${selected.hubId}`)
    if (!forward && !reverse && !revealed) return null
    return <path key={link.id} data-canvas-connection-id={link.id}
      data-connection-dimmed={dimmedConnections.has(link.id) ? 'true' : undefined}
      data-testid="aznet-inter-hub-edge" className="aznet-edge-path" d={curve.d}
      fill="none" stroke={forward ? 'var(--forward)' : reverse ? 'var(--return)' : 'var(--link)'}
      strokeWidth={forward || reverse ? 4 : 2} strokeDasharray={forward ? undefined : '7 4'}>
      <title>{t('Virtual WAN inter-hub transit')}</title>
    </path>
  })
}
