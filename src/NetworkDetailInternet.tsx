import { lazy, Suspense } from 'react'
import { t } from './i18n'
import type { InventoryOwner, InventoryTopology } from './inventory'
import { networkDetailInternetPosture } from './network-detail-projection'

const InternetPacketCheck = lazy(() => import('./NetworkDetailInternetCheck'))

export function NetworkDetailInternet({ topology, owner, subnetId, check, onToggleCheck }: {
  topology: InventoryTopology; owner: InventoryOwner; subnetId: string; check: boolean; onToggleCheck: () => void
}) {
  const posture = networkDetailInternetPosture(topology, owner, subnetId)
  const defaults = {
    disabled: 'Default outbound: disabled (private subnet). Explicit outbound is required for direct Internet egress.',
    enabled: 'Default outbound: explicitly enabled. Legacy implicit mapping is not a delivery guarantee.',
    legacy: 'Default outbound: unspecified (legacy). The omitted value is preserved, not treated as an explicit true or false.',
    'not-modeled': 'Default outbound: not modeled for this network type.',
  }
  const lbText = (candidates: typeof posture.sources[number]['tcp']) => candidates.length
    ? candidates.map(candidate => `${candidate.lb.name} / ${candidate.ruleId}${!candidate.primaryKnown || candidate.unsupported
      || candidate.lb.rulesStatus === 'unknown' || candidate.pool.membersStatus === 'unknown' || !candidate.frontends.length
      ? ` (${t('Not assessed')})` : ''}`).join(', ')
    : t('No declared LB SNAT candidate')
  return <section className="detail-internet-posture" aria-label={`${t('Internet egress')}: ${subnetId}`} data-testid="subnet-internet-posture">
    <strong>{t('Internet egress')}</strong>
    <p>{t(defaults[posture.defaultOutbound])}</p>
    <p>{posture.nat ? t('Subnet NAT Gateway: {0}', posture.nat.name)
      : posture.natUnknown ? t('Subnet NAT association: unknown.') : t('No subnet NAT Gateway declared.')}</p>
    {posture.captureIncomplete && <p>{t('Capture incomplete: missing configuration cannot prove access or isolation.')}</p>}
    {posture.natUnknown && posture.nat && <p>{t('Captured NAT association is unknown; the declared gateway is not proof of the captured mapping.')}</p>}
    {!posture.sources.length && <p>{t('No NIC IP configurations declared. Subnet posture only; no workload or packet permission is inferred.')}</p>}
    <details>
      <summary>{t('Outbound methods, routes and security')}</summary>
      <p>{t('Route selection comes first. Subnet NAT does not override a Firewall, NVA, gateway or managed-hub route. On a direct Internet route, NAT takes precedence over instance public IP, then matching LB SNAT.')}</p>
      {posture.sources.length > 0 && <ul className="detail-egress-sources">{posture.sources.map(source => <li key={JSON.stringify([source.nic.id, source.config.id])}>
        <strong>{source.nic.name} / {source.config.name}</strong>{' '}<code>{source.config.privateIp ?? t('IP address unknown')}</code>
        <p>{source.config.publicIpId ? t('Instance public IP: {0}', source.publicIp
          ? `${source.publicIp.name} (${source.publicIp.sku ?? t('Unknown')}, ${source.publicIp.allocation ?? t('Unknown')})`
          : `${source.config.publicIpId} (${t('Unknown')})`) : t('No instance public IP declared.')}</p>
        <p>{t('LB SNAT candidates for TCP: {0}', lbText(source.tcp))}<br />{t('LB SNAT candidates for UDP: {0}', lbText(source.udp))}</p>
        {!source.workload && <p>{t('No named workload owns this NIC. Packet source identity is unavailable.')}</p>}
      </li>)}</ul>}
      <p>{t('A public LB frontend, inbound NAT rule or NSG allow alone does not supply outbound SNAT. Candidates are declarations, not proof of a supported or allocated translation. Sources and protocols can differ.')}</p>
      {posture.routeTableId ? <div>
        <p>{t('Associated route table: {0}', posture.table?.name ?? `${posture.routeTableId} (${t('Unknown')})`)}</p>
        <ul>{posture.table?.routes.filter(route => route.enabled).map(route => <li key={route.id}>
          <code>{route.prefix} → {route.nextHopType} {route.nextHopIp}</code>
          {topology.version === 2 && topology.vnets.flatMap(vnet => vnet.appliances).filter(appliance => appliance.privateIp === route.nextHopIp)
            .map(appliance => <span key={appliance.id}> ({appliance.name})</span>)}
        </li>)}</ul>
      </div> : <p>{t('No subnet UDR table declared. Propagated and more-specific routes still require packet route selection.')}</p>}
      {posture.nsgs.length ? <ul>{posture.nsgs.map(({ binding, nsg }) => <li key={JSON.stringify(binding.target)}>
        {t(binding.target.kind === 'subnet' ? 'Subnet NSG' : 'NIC NSG')}: {nsg?.name ?? binding.nsgId ?? t('Unknown')}
        {' '}<code>{binding.target.id}</code>
        {(binding.status === 'unknown' || !nsg || nsg.rulesStatus === 'unknown') && ` (${t('Not assessed')})`}
      </li>)}</ul> : <p>{t('No subnet or NIC NSG association declared.')}</p>}
      <p>{t('Subnet and NIC NSGs and the selected Firewall policy can block traffic. Permission depends on the source, destination, protocol and port; it is not a subnet-wide yes/no property.')}</p>
    </details>
    <p className="detail-packet-permission">{t('Packet permission: not evaluated by configuration posture.')}</p>
    <button type="button" aria-expanded={check} onClick={onToggleCheck}>{t('Check an Internet packet')}</button>
    {check && <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
      <InternetPacketCheck topology={topology} owner={owner} subnetId={subnetId} />
    </Suspense>}
  </section>
}
