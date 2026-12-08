import { t } from '../i18n'
import type { AzEffectiveRoute, AzFlowTrace, AzSubnetRouteTableResult } from './engine'
import type { AzSelectedEntity } from './AzureNetDiagram'
import type { AzNetTopology } from './model'
import './subnet-route-table.css'

export default function SubnetRouteTable({ table, topology, onInspectRoutes, lpmMatchedRouteId, forward, reverse, learningAnchor, prefixAnchor }: {
  table: AzSubnetRouteTableResult
  topology: AzNetTopology
  onInspectRoutes: (target: AzSelectedEntity) => void
  lpmMatchedRouteId?: string
  forward?: AzFlowTrace | null
  reverse?: AzFlowTrace | null
  learningAnchor?: string
  prefixAnchor?: (prefix: string) => string | undefined
}) {
  const evidenceByPrefix = new Map<string, AzEffectiveRoute[]>()
  for (const route of [...table.routes, ...table.suppressedBgpRoutes, ...table.suppressedPeeringRoutes]) {
    const evidence = evidenceByPrefix.get(route.prefix) ?? []
    evidence.push(route)
    evidenceByPrefix.set(route.prefix, evidence)
  }
  const groups = new Map<string, AzEffectiveRoute[]>()
  for (const route of table.routes) {
    if (route.controlPlaneAlternative) continue
    const propagated = route.source === 'VirtualNetworkGateway' || route.source === 'RouteServer'
    const key = JSON.stringify(propagated
      ? [route.prefix, route.source, route.nextHopType, route.nextHopIp, route.nextHopResourceId, route.active]
      : [route.id])
    const group = groups.get(key) ?? []
    group.push(route)
    groups.set(key, group)
  }
  const gateways = topology.vnets.flatMap(vnet => vnet.gateways.map(gateway => ({ gateway, vnetId: vnet.id })))
  return <div className="table-scroll" role="region" aria-label={t('Effective routes')} tabIndex={0}>
    <table className="aznet-route-table subnet-effective-routes" data-testid="aznet-effective-route-table" data-learning-anchor={learningAnchor}>
      <thead><tr>
        <th scope="col">{t('State')}</th><th scope="col">{t('Source')}</th><th scope="col">{t('Prefix')}</th>
        <th scope="col">{t('Next Hop')}</th><th scope="col">{t('Model evidence')}</th>
      </tr></thead>
      <tbody>{[...groups.values()].map(group => {
        const route = group[0]
        const ids = new Set(group.map(member => member.id))
        const isLpmWinner = Boolean(lpmMatchedRouteId && ids.has(lpmMatchedRouteId))
        const isFwdMatch = Boolean(forward?.hops.some(hop => hop.subnetId === table.subnetId && hop.matchedRoute && ids.has(hop.matchedRoute.id)))
        const isRetMatch = Boolean(reverse?.hops.some(hop => hop.subnetId === table.subnetId && hop.matchedRoute && ids.has(hop.matchedRoute.id)))
        const evidence = evidenceByPrefix.get(route.prefix) ?? []
        const hasSelectionEvidence = new Set(evidence.map(candidate => candidate.id)).size > 1
          || evidence.some(candidate => candidate.suppressedReason)
        const nextHopDetail = route.nextHopIp ?? (route.nextHopName !== route.nextHopType ? route.nextHopName : undefined)
        const routeGateways = gateways.filter(({ gateway }) => evidence.some(candidate => candidate.nextHopResourceId === gateway.id))
        return <tr key={route.id} data-learning-anchor={prefixAnchor?.(route.prefix)}
          className={`aznet-route-row ${route.active ? '' : 'suppressed'} ${isLpmWinner || isFwdMatch || isRetMatch ? 'lpm-winner' : ''}`}
          data-testid={`aznet-route-row-${route.prefix}-${route.source}`}>
          <td><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className={`aznet-badge ${route.active ? 'active' : 'suppressed'}`}>
              {isLpmWinner ? `★ ${t('LPM Winner')}` : t(route.active ? 'Active' : 'Invalid')}
            </span>
            {isFwdMatch && <span className="aznet-badge info" data-testid="aznet-route-trace-badge-fwd"
              title="Matched by active Forward Trace on this subnet">FWD</span>}
            {isRetMatch && <span className="aznet-badge warning" data-testid="aznet-route-trace-badge-ret"
              title="Matched by active Return Trace on this subnet">RET</span>}
          </div></td>
          <td>{route.source}</td>
          <td><code>{route.prefix}</code></td>
          <td><strong title={route.nextHopName}>{route.nextHopType}</strong>
            {nextHopDetail && <code className="subnet-route-ip">{nextHopDetail}</code>}
          </td>
          <td>{hasSelectionEvidence && <details className="subnet-route-disclosure">
            <summary aria-label={`${t('Why?')} · ${t('Model evidence')} · ${route.prefix} · ${route.id}`}>{t('Why?')}</summary>
            <div className="subnet-route-evidence">
              <p>{t('Model candidates and selection reasons, not an Azure NIC capture. AS paths and losing BGP candidates are model evidence; NIC visibility of alternatives is not qualified.')}</p>
              <table className="subnet-route-candidates" aria-label={`${t('Model evidence')} · ${route.prefix}`}>
                <thead><tr><th scope="col">{t('Candidate')}</th><th scope="col">{t('AS path')}</th><th scope="col">{t('Subnet selection')}</th></tr></thead>
                <tbody>{evidence.map(candidate => <tr key={candidate.id} data-model-route-id={candidate.id}>
                  <td>{candidate.nextHopName ?? candidate.nextHopType}<div>{candidate.originLabel}</div>
                    {candidate.suppressedReason && <div>{candidate.suppressedReason}</div>}</td>
                  <td className="as-path">{candidate.asPath.join(' ') || '—'}</td>
                  <td>{t(candidate.active ? 'Selected' : 'Not selected')}</td>
                </tr>)}</tbody>
              </table>
              {routeGateways.map(({ gateway, vnetId }) => <button key={gateway.id} type="button" className="aznet-btn"
                onClick={() => onInspectRoutes({ kind: 'gateway', vnetId, gatewayId: gateway.id })}>
                {t(gateway.kind === 'Vpn' && gateway.bgpEnabled === false ? 'View {0} routes' : 'View {0} BGP table', gateway.name)}
              </button>)}
            </div>
          </details>}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
