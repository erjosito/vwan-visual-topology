import { t } from '../i18n'
import type { AzFlowTrace, AzSubnetRouteTableResult } from './engine'

export default function SubnetRouteTable({ table, lpmMatchedRouteId, forward, reverse, learningAnchor, prefixAnchor }: {
  table: AzSubnetRouteTableResult
  lpmMatchedRouteId?: string
  forward?: AzFlowTrace | null
  reverse?: AzFlowTrace | null
  learningAnchor?: string
  prefixAnchor?: (prefix: string) => string | undefined
}) {
  return <div className="table-scroll" role="region" aria-label={t('Effective routes')} tabIndex={0}>
    <table className="aznet-route-table" data-testid="aznet-effective-route-table" data-learning-anchor={learningAnchor}>
      <thead><tr>
        <th>State</th><th>Source</th><th>Prefix</th><th>Next Hop</th><th>AS path</th><th>Origin / Tie-Breaker</th>
      </tr></thead>
      <tbody>{table.routes.map(route => {
        const isLpmWinner = lpmMatchedRouteId === route.id
        const isFwdMatch = Boolean(forward?.hops.some(hop => hop.subnetId === table.subnetId && hop.matchedRoute?.id === route.id))
        const isRetMatch = Boolean(reverse?.hops.some(hop => hop.subnetId === table.subnetId && hop.matchedRoute?.id === route.id))
        return <tr key={route.id} data-learning-anchor={prefixAnchor?.(route.prefix)}
          className={`aznet-route-row ${route.active ? '' : 'suppressed'} ${isLpmWinner || isFwdMatch || isRetMatch ? 'lpm-winner' : ''}`}
          data-testid={`aznet-route-row-${route.prefix}-${route.source}`}>
          <td><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className={`aznet-badge ${route.active ? 'active' : 'suppressed'}`}>
              {isLpmWinner ? '★ LPM Winner' : route.active ? 'Active' : 'Invalid'}
            </span>
            {isFwdMatch && <span className="aznet-badge info" data-testid="aznet-route-trace-badge-fwd"
              title="Matched by active Forward Trace on this subnet">FWD</span>}
            {isRetMatch && <span className="aznet-badge warning" data-testid="aznet-route-trace-badge-ret"
              title="Matched by active Return Trace on this subnet">RET</span>}
          </div></td>
          <td>{route.source}</td>
          <td><code>{route.prefix}</code></td>
          <td><strong>{route.nextHopType}</strong>
            {route.nextHopName && route.nextHopName !== route.nextHopType
              ? <div style={{ fontSize: 10.5, color: 'var(--text)' }}>{route.nextHopName}</div> : null}
          </td>
          <td className="as-path">{route.asPath.join(' ') || '—'}</td>
          <td><div>{route.originLabel}</div>
            {route.suppressedReason && <div style={{ fontSize: 10.5, color: 'var(--error)' }}>{route.suppressedReason}</div>}
          </td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
