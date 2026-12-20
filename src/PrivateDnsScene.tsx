import { DiagramButton } from './DiagramButton'
import { DiagramNodeText } from './DiagramNodeLabels'
import { centerOfBox } from './connection-geometry'
import { diagramCurve } from './diagram-layout'
import type { PrivateDnsWorkspace } from './dns-workspace-admission'
import { t } from './i18n'
import type { DnsCanvasBox } from './private-dns-layout'
import dnsZoneIcon from './assets/azure/dns-zone.svg'
import type { MouseEvent, PointerEvent } from 'react'

export default function PrivateDnsScene({ workspace, boxes, owners, layer, onOpenDns, onStartDrag, onMove, onCancelDrag }: {
  workspace: PrivateDnsWorkspace
  boxes: Record<string, DnsCanvasBox>
  owners: Record<string, DnsCanvasBox & { name: string }>
  layer: 'edges' | 'nodes'
  onOpenDns?: (zoneId: string, event?: MouseEvent<SVGGElement>) => void
  onStartDrag?: (event: PointerEvent<SVGGElement>, zoneId: string, box: DnsCanvasBox) => void
  onMove?: (zoneId: string, x: number, y: number) => void
  onCancelDrag?: () => void
}) {
  if (layer === 'edges') return workspace.configuration.links.map((link, index) => {
    const zone = workspace.configuration.zones.find((entry) => entry.id === link.zoneId)
    const a = boxes[link.zoneId], b = owners[link.owner.id]
    if (!zone || !a || !b) return null
    const curve = diagramCurve(centerOfBox(a), centerOfBox(b),
      { x: a.width / 2, y: a.height / 2 }, { x: b.width / 2, y: b.height / 2 }, (index % 3 - 1) * 24)
    const state = t(link.state === 'completed' ? 'Completed' : 'Unknown')
    const label = `${t('DNS link')} · ${state}`
    const description = t('Private DNS link from {0} to {1}. State: {2}. DNS visibility, not a packet path or proof of resolution.',
      zone.name, b.name, state)
    return <g key={link.id} data-testid={`private-dns-link-${link.id}`} data-zone-id={link.zoneId}
      data-owner-id={link.owner.id} data-link-state={link.state} role="img" aria-label={description}>
      <title>{description} {t('Resolution policy')}: {link.resolutionPolicy}. {t('Autoregistration')}: {t(workspace.registrationLinkIds.includes(link.id) ? 'Enabled' : 'Disabled')}.</title>
      <path d={curve.d} fill="none" stroke={link.state === 'unknown' ? 'var(--warning)' : 'var(--purple)'}
        strokeWidth={1.5} strokeDasharray={link.state === 'unknown' ? '2 7' : '6 5'} />
      <rect x={curve.label.x - 75} y={curve.label.y - 12} width={150} height={24} rx={6}
        fill="var(--surface)" stroke="var(--purple)" />
      <DiagramNodeText text={label} x={curve.label.x} y={curve.label.y + 4} width={140} fontSize={10} anchor="middle" />
    </g>
  })
  return <>
    {workspace.configuration.zones.map((zone) => {
      const box = boxes[zone.id]
      if (!box) return null
      const links = workspace.configuration.links.filter((link) => link.zoneId === zone.id)
      return <DiagramButton key={zone.id} data-testid={`private-dns-zone-${zone.id}`} data-zone-id={zone.id}
        role={onOpenDns ? 'button' : 'img'} tabIndex={onOpenDns ? 0 : undefined}
        aria-label={t('Private DNS zone {0}', zone.name)}
        onPointerDown={(event) => { event.stopPropagation(); if (event.button === 0) onStartDrag?.(event, zone.id, box) }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
        onClick={onOpenDns ? (event) => { event.stopPropagation(); onOpenDns(zone.id, event) } : undefined}
        onKeyDown={onOpenDns ? (event) => {
          if (event.key === 'Escape') { onCancelDrag?.(); return }
          if (onMove && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation()
            const step = event.shiftKey ? 20 : 5
            onMove(zone.id, box.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
              box.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0))
            return
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault(); event.stopPropagation(); onOpenDns(zone.id)
          }
        } : undefined} style={{ cursor: onStartDrag ? 'grab' : onOpenDns ? 'pointer' : 'default' }}>
        <title>{t('Global private DNS zone. Open DNS resources to manage records and VNet links.')}</title>
        <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={12}
          fill="var(--surface)" stroke="var(--purple)" strokeWidth={2} />
        <image href={dnsZoneIcon} x={box.x + 14} y={box.y + 8} width={24} height={24} aria-hidden="true" />
        <DiagramNodeText text={t('Private DNS zone')} x={box.x + 46} y={box.y + 24} width={box.width - 60} fontSize={10} fill="var(--purple)" />
        <DiagramNodeText text={zone.name} x={box.x + 14} y={box.y + 42} width={box.width - 28} />
        <DiagramNodeText text={`${t('Global')} · ${t('{0} VNet links', links.length)}`}
          x={box.x + 14} y={box.y + 65} width={box.width - 28} fontSize={10} />
      </DiagramButton>
    })}
  </>
}
