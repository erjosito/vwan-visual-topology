import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { DiagramButton } from '../DiagramButton'
import { DiagramNodeText } from '../DiagramNodeLabels'
import { centerOfBox } from '../connection-geometry'
import { diagramCurve } from '../diagram-layout'
import { t } from '../i18n'
import { resolvedWanId, resolvedWans } from '../wan-scopes'
import type { AzNetTopology } from './model'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

export function WanFabricScene({ topology, wans, hubs, selectedWanId, readOnly, onSelect, onKeyDown, onStartDrag, onMenu }: {
  topology: AzNetTopology
  wans: Record<string, Box>
  hubs: Record<string, Box>
  selectedWanId?: string
  readOnly: boolean
  onSelect: (id: string) => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>, id: string) => void
  onStartDrag: (event: PointerEvent<SVGGElement>, id: string, box: Box) => void
  onMenu: (event: MouseEvent<SVGGElement>, id: string) => void
}) {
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
      const isSelected = selectedWanId === wan.id
      return <DiagramButton key={`wan:${wan.id}`} className="network-node" data-testid={`aznet-wan-${wan.id}`}
        role={readOnly ? undefined : 'button'} aria-label={readOnly ? wan.name : t('Select Virtual WAN {0}', wan.name)}
        aria-pressed={readOnly ? undefined : isSelected} tabIndex={readOnly ? undefined : 0}
        onKeyDown={readOnly ? undefined : (event) => onKeyDown(event, wan.id)}
        onClick={readOnly ? undefined : (event) => { event.stopPropagation(); onSelect(wan.id) }}
        onPointerDown={readOnly ? undefined : (event) => {
          if (event.button === 2) return
          event.stopPropagation()
          onStartDrag(event, wan.id, box)
        }}
        onContextMenu={readOnly ? undefined : (event) => {
          event.preventDefault(); event.stopPropagation(); onSelect(wan.id)
          onMenu(event, wan.id)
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
