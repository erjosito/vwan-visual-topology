import type { ComponentProps } from 'react'
import type { AzureNetDiagram, AzSelectedEntity } from './AzureNetDiagram'
import { peeringFlagUnavailableReason } from './model'
import { t } from '../i18n'
import './udr-tables.css'

type Props = Pick<ComponentProps<typeof AzureNetDiagram>,
  'topology' | 'onSelect' | 'onTogglePeeringEnabled' | 'onUpdatePeeringFlag' | 'onOpenEditorForEntity' |
  'onUpdateRouteTable' | 'onAssociateSubnetRouteTable'> & {
    hoverPopover: { kind: 'peering'; peeringId: string; x: number; y: number }
      | { kind: 'route-table'; vnetId: string; subnetId: string; routeTableId: string; x: number; y: number }
    clearHoverTimer: () => void
    scheduleClosePopover: () => void
    onClose: () => void
  }

export default function AzureNetHoverEditor({
  topology, hoverPopover, onSelect, onTogglePeeringEnabled, onUpdatePeeringFlag, onOpenEditorForEntity,
  onUpdateRouteTable, onAssociateSubnetRouteTable, clearHoverTimer, scheduleClosePopover, onClose,
}: Props) {
  if (hoverPopover.kind === 'peering') {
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
                <label key={flag} className="aznet-hover-check" title={disabledReason}
                  style={disabledReason ? { opacity: 0.55 } : undefined}>
                  <input type="checkbox" checked={peering.aToB[flag]}
                    disabled={!onUpdatePeeringFlag || Boolean(disabledReason && !peering.aToB[flag])}
                    onChange={(e) => onUpdatePeeringFlag?.(peering.id, 'aToB', flag, e.target.checked)} />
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
                <label key={flag} className="aznet-hover-check" title={disabledReason}
                  style={disabledReason ? { opacity: 0.55 } : undefined}>
                  <input type="checkbox" checked={peering.bToA[flag]}
                    disabled={!onUpdatePeeringFlag || Boolean(disabledReason && !peering.bToA[flag])}
                    onChange={(e) => onUpdatePeeringFlag?.(peering.id, 'bToA', flag, e.target.checked)} />
                  {label}
                </label>
              )
            })}
          </div>
        </div>
        <div className="aznet-hover-popover-footer">
          <button type="button" className="aznet-mini-btn" disabled={!onOpenEditorForEntity}
            onClick={() => {
              const entity: AzSelectedEntity = { kind: 'peering', peeringId: peering.id }
              onSelect(entity)
              onOpenEditorForEntity?.(entity)
              onClose()
            }}>Configure Peering…</button>
          <button type="button" className="aznet-mini-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    )
  }
  const rt = topology.udrTables.find((t) => t.id === hoverPopover.routeTableId)
  const vnet = topology.vnets.find((v) => v.id === hoverPopover.vnetId)
  const subnet = vnet?.subnets.find((s) => s.id === hoverPopover.subnetId)
  if (!rt || !vnet || !subnet) return null
  return (
    <div className="aznet-hover-popover" data-testid="aznet-rt-hover-card"
      style={{ left: hoverPopover.x, top: hoverPopover.y }}
      onMouseEnter={clearHoverTimer} onMouseLeave={scheduleClosePopover}>
      <div className="aznet-hover-popover-header">
        <strong>🗂️ {rt.name}</strong>
        <span className="aznet-hover-subtitle">{vnet.name} / {subnet.name}</span>
      </div>
      <div className="aznet-hover-checks-stack">
        <label className="aznet-hover-check">
          <input type="checkbox" checked={!rt.disableBgpRoutePropagation} disabled={!onUpdateRouteTable}
            onChange={(e) => onUpdateRouteTable?.(rt.id, { disableBgpRoutePropagation: !e.target.checked })} />
          Propagate Gateway Routes (GWroutes)
        </label>
        <label className="aznet-hover-check">
          <input type="checkbox" checked={!rt.disablePeeringRoutePropagation} disabled={!onUpdateRouteTable}
            onChange={(e) => onUpdateRouteTable?.(rt.id, { disablePeeringRoutePropagation: !e.target.checked })} />
          Propagate Peering Routes
        </label>
      </div>
      <div className="aznet-hover-routes-list">
        <div className="aznet-hover-col-title">UDR Routes ({rt.routes.length})</div>
        {rt.routes.length === 0 ? (
          <div className="aznet-hover-empty">No static UDR routes configured.</div>
        ) : rt.routes.slice(0, 5).map((r) => (
          <div key={r.id} className={r.enabled ? undefined : 'aznet-hover-route-disabled'} data-testid={`aznet-hover-route-${r.id}`}>
            <div className="aznet-hover-route-row">
              <span>{r.name}</span>
              <strong>{t(r.enabled ? 'Enabled' : 'Disabled')}</strong>
            </div>
            <div className="aznet-hover-route-row">
              <code>{r.prefix}</code>
              <span>→ {r.nextHopType}{r.nextHopIp ? ` (${r.nextHopIp})` : ''}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="aznet-hover-popover-footer">
        <button type="button" className="aznet-mini-btn" disabled={!onOpenEditorForEntity}
          onClick={() => {
            const entity: AzSelectedEntity = { kind: 'subnet', vnetId: vnet.id, subnetId: subnet.id }
            onOpenEditorForEntity?.(entity, 'routes')
            onClose()
          }}>Edit Route Table…</button>
        <button type="button" className="aznet-mini-btn aznet-danger-btn" disabled={!onAssociateSubnetRouteTable}
          onClick={() => {
            onAssociateSubnetRouteTable?.(vnet.id, subnet.id, undefined)
            onClose()
          }}>Detach</button>
      </div>
    </div>
  )
}
