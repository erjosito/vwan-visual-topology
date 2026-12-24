import type { AzAppliance } from './azure-net/model'
import { t } from './i18n'
import type { RouterSnatPolicy, RouterDnatPolicy } from './inventory'

type GuestRouting = NonNullable<AzAppliance['interfaceRouting']>

export function NvaGuestRoutes({ routing, snat, dnat, onChange }: {
  routing: GuestRouting
  snat?: RouterSnatPolicy
  dnat?: RouterDnatPolicy
  onChange?: (update: (draft: GuestRouting) => void) => void
}) {
  return <details data-testid="nva-guest-routes">
    <summary>{t('NVA guest routes')}</summary>
    <p>{t('Guest routes select an egress NIC; Azure routes and NSGs apply afterward. These are not UDRs or BGP advertisements.')}</p>
    <label>{t('Guest IP forwarding')}{onChange ? <select value={routing.guestForwarding}
      onChange={event => {
        const value = event.target.value
        if (value === 'enabled' || value === 'disabled' || value === 'unknown') onChange(draft => { draft.guestForwarding = value })
      }}>
      <option value="enabled">{t('Enabled')}</option><option value="disabled">{t('Disabled')}</option><option value="unknown">{t('Unknown')}</option>
    </select> : <strong>{t(routing.guestForwarding === 'enabled' ? 'Enabled' : routing.guestForwarding === 'disabled' ? 'Disabled' : 'Unknown')}</strong>}</label>
    <p>{t('Guest translation')}: {t(routing.guestTranslation === 'none' ? 'Declared no NAT'
      : routing.guestTranslation === 'declared' ? 'Explicit interface-bound NAT' : 'Unknown')}</p>
    {(snat || dnat || routing.guestTranslation === 'declared') && <div data-testid="nva-guest-nat">
      <p>{t('Interface-bound NAT is authored in native JSON. These declarations do not establish guest policy, readiness or live sessions.')}</p>
      {snat?.kind === 'nva-snat' && <p><strong>SNAT</strong>: <code>{snat.sourcePrefixes.join(', ')} → {snat.destinationPrefixes.join(', ')}</code>
        {' · '}{snat.protocol.toUpperCase()}{' · '}{t('Egress interface')}: <code>{snat.egressInterfaceId}</code>
        {' · '}{t('Public IP')}: <code>{snat.publicIpIds.join(', ')}</code></p>}
      {dnat?.kind === 'nva-dnat' && <><p><strong>DNAT</strong>: {t('Ingress interface')}: <code>{dnat.ingressInterfaceId}</code>
        {' · '}{t('Guest DNAT source translation')}: <code>{dnat.sourceTranslation === 'interface' ? dnat.sourceTranslationInterfaceId : t('Preserve Internet client source')}</code>
        {dnat.rulesStatus === 'unknown' && <> · {t('Unknown')}</>}</p>
        <ul>{dnat.rules.map(rule => <li key={rule.id}><code>{rule.id}: {rule.protocol.toUpperCase()} {rule.publicIpId}:{rule.frontendPort}
          {' → '}{'workloadId' in rule.target ? rule.target.workloadId : rule.target.serviceId}:{rule.translatedPort}</code></li>)}</ul></>}
    </div>}
    <table><thead><tr><th>{t('Prefix')}</th><th>{t('Egress interface')}</th><th>{t('Enabled')}</th></tr></thead>
      <tbody>{routing.routes.map(route => {
        const egress = routing.interfaces.find(ref => ref.id === route.egressInterfaceId)
        return <tr key={route.id}>
          <td><code title={route.id}>{route.prefix}</code></td>
          <td>{route.nextHopKind === 'drop' ? t('Drop') : <span title={`${egress?.nicId} / ${egress?.ipConfigurationId}`}>{egress?.id ?? t('Unknown')}{egress?.role ? ` (${egress.role.toUpperCase()})` : ''}</span>}</td>
          <td>{onChange ? <input type="checkbox" aria-label={`${t('Guest route')}: ${route.id}`} checked={route.enabled}
            onChange={event => { const enabled = event.target.checked; onChange(draft => { draft.routes.find(entry => entry.id === route.id)!.enabled = enabled }) }} />
            : t(route.enabled ? 'Enabled' : 'Disabled')}</td>
        </tr>
      })}</tbody>
    </table>
  </details>
}
