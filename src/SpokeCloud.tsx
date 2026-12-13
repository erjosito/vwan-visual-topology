import { useId } from 'react'
import { DiagramButton } from './DiagramButton'
import { DiagramNodeText } from './DiagramNodeLabels'
import { t } from './i18n'

export function SpokeCloud({ members, x, y, onExpand }: {
  members: { id: string; name: string; prefixes: string[] }[]
  x: number
  y: number
  onExpand: () => void
}) {
  const descriptionId = useId()
  return <DiagramButton data-testid="spoke-group-cloud" data-member-count={members.length}
    className="spoke-group-cloud" role="button" tabIndex={0} transform={`translate(${x},${y})`}
    aria-label={t('Expand {0} equivalent spokes', members.length)} aria-describedby={descriptionId}
    onPointerDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); onExpand() }}
    onKeyDown={event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onExpand() }
    }}>
    <title>{members.map(member => `${member.name}: ${member.prefixes.join(', ')}`).join('\n')}</title>
    <desc id={descriptionId}>{t('Visual group only. Original VNets, prefixes and routing are unchanged.')}
      {' '}{members.map(member => member.name).join(', ')}</desc>
    <path d="M -70 43 C -119 43 -125 -15 -88 -25 C -84 -62 -31 -66 -9 -43 C 18 -77 76 -59 80 -25 C 126 -21 127 43 79 43 Z"
      fill="var(--surface)" stroke="var(--info)" strokeWidth="2" />
    <DiagramNodeText text={t('{0} spokes', members.length)} x={0} y={0} width={176} fontSize={16} anchor="middle" />
    <DiagramNodeText text={t('Same hub and configuration')} x={0} y={19} width={176} fontSize={10} anchor="middle" />
    <DiagramNodeText text={t('Click to expand')} x={0} y={34} width={176} fontSize={10} anchor="middle" />
  </DiagramButton>
}
