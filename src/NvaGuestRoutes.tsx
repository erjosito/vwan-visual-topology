import type { AzAppliance } from './azure-net/model'
import { t } from './i18n'

type GuestRouting = NonNullable<AzAppliance['interfaceRouting']>

export function NvaGuestRoutes({ routing, onChange }: {
  routing: GuestRouting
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
    <p>{t('Guest translation')}: {t(routing.guestTranslation === 'none' ? 'Declared no NAT' : 'Unknown')}</p>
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
