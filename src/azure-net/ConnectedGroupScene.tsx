import type { KeyboardEvent } from 'react'
import { DiagramButton } from '../DiagramButton'
import { DiagramNodeText } from '../DiagramNodeLabels'
import { centerOfBox } from '../connection-geometry'
import { diagramCurve } from '../diagram-layout'
import { t } from '../i18n'
import type { AzNetTopology } from './model'
import type { connectedGroupLinks } from './connected-group-links'
import type { AzContextMenuTarget, AzSelectedEntity } from './AzureNetDiagram'

interface Box { x: number; y: number; width: number; height: number }
type Props = {
  topology: AzNetTopology; groups: Record<string, Box>; vnets: Record<string, Box>; selected?: AzSelectedEntity
} & ({
  layer: 'edges'; links: ReturnType<typeof connectedGroupLinks>
  curves: Map<string, { curve: { d: string } }>
  forwardEdges: Set<string>; reverseEdges: Set<string>; dimmedConnections: Set<string>
} | {
  layer: 'nodes'; readOnly: boolean; onSelect: (entity: AzSelectedEntity) => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>, entity: AzSelectedEntity) => void
  onStartDrag: (state: { mode: 'node'; nodeKind: 'connected-group'; nodeId: string; startMouseX: number; startMouseY: number; origX: number; origY: number }) => void
  onMenu?: (target: AzContextMenuTarget) => void
})

export default function ConnectedGroupScene(props: Props) {
  const { topology, groups, vnets, selected } = props
  if (props.layer === 'edges') return <>
    {(topology.connectedGroups ?? []).flatMap((group) => group.memberVnetIds.map((id) => {
      const a = groups[group.id], b = vnets[id]
      if (!a || !b) return null
      const emphasized = selected?.kind === 'connected-group' ? selected.groupId === group.id
        : selected && 'vnetId' in selected && selected.vnetId === id
      const curve = diagramCurve(centerOfBox(a), centerOfBox(b), { x: a.width / 2, y: a.height / 2 }, { x: b.width / 2, y: b.height / 2 }, 0)
      return <path key={`${group.id}:${id}`} data-testid="aznet-connected-group-membership"
        data-connected-group-id={group.id} data-member-vnet-id={id} data-emphasized={emphasized ? 'true' : undefined} d={curve.d}
        fill="none" stroke="var(--info)" strokeWidth={emphasized ? 2.5 : 1} strokeDasharray="3 5" pointerEvents="none">
        <title>{t('Applied connectivity, not an AVNM network group. Membership links are not packet paths.')}</title>
      </path>
    }))}
    {props.links.map((link) => {
      const forward = props.forwardEdges.has(link.id), reverse = props.reverseEdges.has(link.id)
      const revealed = selected?.kind === 'connected-group' ? link.groupIds.includes(selected.groupId)
        : selected && 'vnetId' in selected && [link.from, link.to].includes(`vnet:${selected.vnetId}`)
      const curve = props.curves.get(link.id)?.curve
      if (!curve || !forward && !reverse && !revealed) return null
      return <path key={link.id} data-testid="aznet-connected-group-direct" data-canvas-connection-id={link.id}
        data-connected-group-ids={JSON.stringify(link.groupIds)}
        data-connection-dimmed={props.dimmedConnections.has(link.id) ? 'true' : undefined}
        className="aznet-edge-path" d={curve.d} fill="none"
        stroke={forward ? 'var(--forward)' : reverse ? 'var(--return)' : 'var(--info)'}
        strokeWidth={forward || reverse ? 4 : 1.5} strokeDasharray={forward || reverse ? undefined : '7 4'}>
        <title>{t('Direct connected-group connectivity')}: {link.groupIds.map((id) => topology.connectedGroups?.find((group) => group.id === id)?.name).join(', ')}</title>
      </path>
    })}
  </>
  const { readOnly, onSelect, onKeyDown, onStartDrag, onMenu } = props
  return (topology.connectedGroups ?? []).map((group) => {
    const box = groups[group.id]
    if (!box) return null
    const entity = { kind: 'connected-group' as const, groupId: group.id }
    const active = selected?.kind === 'connected-group' && selected.groupId === group.id
    return <DiagramButton key={group.id} className="network-node" data-testid={`aznet-connected-group-${group.id}`}
      role={readOnly ? undefined : 'button'} tabIndex={readOnly ? undefined : 0}
      aria-label={readOnly ? group.name : t('Select connected group {0}', group.name)} aria-pressed={readOnly ? undefined : active}
      onKeyDown={readOnly ? undefined : (event) => onKeyDown(event, entity)}
      onClick={readOnly ? undefined : (event) => { event.stopPropagation(); onSelect(entity) }}
      onPointerDown={readOnly ? undefined : (event) => {
        if (event.button !== 0) return
        event.stopPropagation()
        onStartDrag({ mode: 'node', nodeKind: 'connected-group', nodeId: group.id, startMouseX: event.clientX,
          startMouseY: event.clientY, origX: box.x, origY: box.y })
      }}
      onContextMenu={readOnly ? undefined : (event) => {
        event.preventDefault(); event.stopPropagation(); onSelect(entity)
        onMenu?.({ kind: 'entity', entity, x: event.clientX, y: event.clientY })
      }} style={{ cursor: readOnly ? 'default' : 'grab' }}>
      <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={10} fill="var(--surface-muted)"
        stroke={active ? 'var(--accent)' : 'var(--info)'} strokeWidth={active ? 2.6 : 1.5} />
      <g transform={`translate(${box.x + 14},${box.y + 21})`} aria-hidden="true" fill="var(--info)" stroke="var(--info)">
        <path d="M 0 0 L 18 0 L 9 16 Z" fill="none" /><circle r="3" /><circle cx="18" r="3" /><circle cx="9" cy="16" r="3" />
      </g>
      <DiagramNodeText text={group.name} x={box.x + 46} y={box.y + 25} width={box.width - 58} weight={700} />
      <DiagramNodeText text={`${t(group.scope === 'global' ? 'Global' : 'Regional')} · ${t('{0} member VNets', group.memberVnetIds.length)}`}
        x={box.x + 46} y={box.y + 44} width={box.width - 58} fontSize={10} />
    </DiagramButton>
  })
}
