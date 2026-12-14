import { useId, type KeyboardEvent, type MouseEvent, type PointerEventHandler } from 'react'
import { DiagramButton } from './DiagramButton'
import { DiagramNodeText } from './DiagramNodeLabels'
import { t } from './i18n'
import { NetworkNodeIcon } from './NetworkNodeIcon'

export function PresentationNodeGroup({ members, kind, x, y, width, height, onPointerDown, onExpand }: {
  members: { id: string; name: string; prefixes: string[] }[]
  kind: 'spoke' | 'site'
  x: number
  y: number
  width: number
  height: number
  onPointerDown: PointerEventHandler<SVGGElement>
  onExpand: (event: MouseEvent<SVGGElement> | KeyboardEvent<SVGGElement>) => void
}) {
  const descriptionId = useId()
  return <DiagramButton data-testid={`${kind}-presentation-group`} data-member-count={members.length}
    data-representative-id={members[0].id}
    className="presentation-node-group network-node" role="button" tabIndex={0} transform={`translate(${x},${y})`}
    aria-label={t(kind === 'spoke' ? 'Expand {0} equivalent spokes' : 'Expand {0} equivalent sites', members.length)} aria-describedby={descriptionId}
    onPointerDown={onPointerDown}
    onClick={event => { event.stopPropagation(); onExpand(event) }}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onExpand(event) }
    }}>
    <title>{members.map(member => `${member.name}: ${member.prefixes.join(', ')}`).join('\n')}</title>
    <desc id={descriptionId}>{t('Visual group only. Original resources, prefixes and routing are unchanged.')}
      {' '}{members.map(member => member.name).join(', ')}</desc>
    {[16, 8, 0].map(offset => <rect key={offset} className={offset === 0 ? 'network-node-frame' : undefined}
      data-group-layer={offset === 0 ? 'front' : 'back'} x={offset} y={-offset} width={width} height={height} rx={12}
      fill="var(--surface)" stroke="var(--link)" strokeWidth="1.8" />)}
    <NetworkNodeIcon kind={kind} x={25} y={20} size={24} />
    <DiagramNodeText text={t(kind === 'spoke' ? '{0} spokes' : '{0} sites', members.length)} x={43} y={24} width={width - 55} fontSize={12} weight={700} />
    <DiagramNodeText text={t(kind === 'spoke' ? 'Same hub and configuration' : 'Same connectivity and settings')} x={12} y={44} width={width - 24} fontSize={10} />
    <DiagramNodeText text={t('Click to expand')} x={12} y={height - 12} width={width - 24} fontSize={10} />
  </DiagramButton>
}
