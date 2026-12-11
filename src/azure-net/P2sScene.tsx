import type { KeyboardEvent } from 'react'
import { DiagramButton } from '../DiagramButton'
import { DiagramNodeText } from '../DiagramNodeLabels'
import { t } from '../i18n'
import type { diagramCurve } from '../diagram-layout'
import type { AzNetTopology } from './model'
import type { AzContextMenuTarget, AzSelectedEntity } from './AzureNetDiagram'

type Box = { x: number; y: number; width: number; height: number }

export default function P2sScene({ topology, boxes, curves, selected, onSelect, onContextMenu, onKeyDown,
  forwardEdges, reverseEdges, failedIds }: {
  topology: AzNetTopology; boxes: ReadonlyMap<string, Box>
  curves: ReadonlyMap<string, { curve: ReturnType<typeof diagramCurve> }>
  selected?: AzSelectedEntity; onSelect: (entity: AzSelectedEntity) => void
  onContextMenu?: (target: AzContextMenuTarget) => void
  onKeyDown: (event: KeyboardEvent<SVGGElement>, entity: AzSelectedEntity) => void
  forwardEdges: ReadonlySet<string>; reverseEdges: ReadonlySet<string>; failedIds: ReadonlySet<string>
}) {
  const nodes = [
    ...(topology.p2sGateways ?? []).map(gateway => ({
      id: gateway.id, name: gateway.name, kind: 'p2s-gateway' as const, enabled: gateway.enabled,
      detail: gateway.status, entity: { kind: 'p2s-gateway' as const, gatewayId: gateway.id },
    })),
    ...(topology.p2sClients ?? []).map(client => ({
      id: client.id, name: client.name, kind: 'p2s-client' as const, enabled: client.connected,
      detail: `${client.address} / ${client.routes.status}`, entity: { kind: 'p2s-client' as const, clientId: client.id },
    })),
  ]
  return <g data-testid="aznet-p2s-scene">
    {nodes.map(node => {
      const id = `${node.kind}:${node.id}`, edge = curves.get(id)
      const gateway = node.kind === 'p2s-client' ? topology.p2sGateways?.find(gateway =>
        gateway.id === topology.p2sClients?.find(client => client.id === node.id)?.gatewayId) : undefined
      const enabled = node.enabled && gateway?.enabled !== false
      return edge && <g key={`edge:${id}`} data-testid={`aznet-${node.kind}-${node.id}-edge`} data-configured-enabled={String(enabled)}
        aria-label={`${node.name}: ${t(enabled ? 'Configured link enabled' : 'Configured link disabled')}`}>
        <path className="aznet-edge-path" d={edge.curve.d} fill="none" strokeWidth={2}
          stroke={failedIds.has(node.id) ? 'var(--error)' : forwardEdges.has(id) ? 'var(--forward)' : reverseEdges.has(id) ? 'var(--return)' : 'var(--link)'}
          strokeDasharray={enabled ? undefined : '2 7'} strokeLinecap={enabled ? undefined : 'round'} />
      </g>
    })}
    {nodes.map(node => {
      const box = boxes.get(`${node.kind}:${node.id}`)
      if (!box) return null
      const active = selected?.kind === node.entity.kind && (selected.kind === 'p2s-client'
        ? selected.clientId === node.id : selected.kind === 'p2s-gateway' && selected.gatewayId === node.id)
      return <DiagramButton key={node.id} className="network-node" role="button" tabIndex={0}
        data-testid={`aznet-${node.kind}-${node.id}`} transform={`translate(${box.x},${box.y})`}
        aria-pressed={active} aria-label={`${t(node.kind === 'p2s-client' ? 'P2S client' : 'P2S gateway')} ${node.name}`}
        data-simulated-failed={failedIds.has(node.id) ? 'true' : undefined}
        onKeyDown={event => onKeyDown(event, node.entity)}
        onClick={event => { event.stopPropagation(); onSelect(node.entity) }}
        onContextMenu={event => {
          event.preventDefault(); event.stopPropagation(); onSelect(node.entity)
          onContextMenu?.({ kind: 'entity', entity: node.entity, x: event.clientX, y: event.clientY })
        }}>
        <rect width={box.width} height={box.height} rx={10} fill="var(--surface)"
          stroke={failedIds.has(node.id) ? 'var(--error)' : active ? 'var(--accent)' : 'var(--link)'} strokeWidth={active ? 3 : 1.5} />
        <DiagramNodeText x={12} y={22} width={box.width - 24} fill="var(--text)" fontSize={12} text={node.name} />
        <DiagramNodeText x={12} y={41} width={box.width - 24} fill="var(--text-muted)" fontSize={10} text={node.detail} />
        <text x={12} y={60} fill="var(--text-muted)" fontSize={10}>{t(node.kind === 'p2s-client' ? 'P2S client' : 'P2S gateway')}{node.enabled ? '' : ` / ${t('OFF')}`}</text>
      </DiagramButton>
    })}
  </g>
}
