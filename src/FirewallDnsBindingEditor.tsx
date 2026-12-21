import { useState } from 'react'
import type { FirewallProxyConfiguration } from './application'
import type { InventoryTopology } from './inventory'
import { packetEndpointOptions } from './packet-flow'
import { t } from './i18n'
import { isFirewallWorkloadBackend } from './firewall-proxy-endpoint'

type Binding = FirewallProxyConfiguration['dnsBindings'][number]
export function FirewallDnsBindingEditor({ topology, bindings, save }: {
  topology: InventoryTopology
  bindings: Binding[]
  save: (bindings: Binding[]) => boolean
}) {
  const [selectedId, select] = useState('')
  const [error, setError] = useState('')
  const [kind, setKind] = useState<'workload' | 'external' | 'site' | 'application-frontend'>('workload')
  const selected = bindings.find(binding => binding.id === selectedId)
  const endpoints = packetEndpointOptions(topology)
  const backend = selected?.backend
  const frontends = topology.application?.services.flatMap(service => service.kind === 'application-gateway' && service.owner?.kind === 'vnet'
    ? service.httpProxy?.frontends.flatMap(frontend => frontend.kind === 'private'
      ? [{ key: JSON.stringify([service.id, frontend.id]), serviceId: service.id, frontendId: frontend.id, label: `${service.name} (${service.id}/${frontend.id})` }] : []) ?? [] : []) ?? []
  const selectedEndpoint = backend && isFirewallWorkloadBackend(backend) ? endpoints.find(endpoint => endpoint.ref.workloadId === backend.workloadId
    && endpoint.ref.nicId === backend.nicId && endpoint.ref.ipConfigurationId === backend.ipConfigurationId) : undefined
  return <section data-testid="firewall-dns-bindings">
    <h4>{t('Declared DNS bindings')}</h4>
    <p>{t('Bindings declare one workload, unowned public IPv4 or original site endpoint. They are not DNS queries, remote filtering evidence or proof that configured DNS servers answer.')}</p>
    <p>{t('Original AppGW frontend bindings are only for bounded HTTP composition; they do not enable standalone Firewall forwarding.')}</p>
    <ul>{bindings.map(binding => <li key={binding.id}>
      <code>{binding.host}</code>{' '}
      <button type="button" onClick={() => { select(binding.id); setKind(isFirewallWorkloadBackend(binding.backend) ? 'workload' : binding.backend.kind) }}>{t('Edit DNS binding')}</button>{' '}
      <button type="button" onClick={() => {
        if (save(bindings.filter(entry => entry.id !== binding.id))) { select(''); setKind('workload') }
      }}>{t('Delete DNS binding')}</button>
    </li>)}</ul>
    <button type="button" onClick={() => { select(''); setKind('workload') }}>{t('New DNS binding')}</button>
    <form key={JSON.stringify(selected)} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      if (!selected && bindings.some(binding => binding.id === String(data.get('id')))) {
        setError(t('DNS binding ID already exists. Select the existing binding to edit it.'))
        return
      }
      const endpoint = endpoints.find(endpoint => endpoint.key === data.get('backend'))
      const frontend = frontends.find(frontend => frontend.key === data.get('frontend'))
      if (kind === 'workload' && !endpoint) { setError(t('Select an original workload IP configuration.')); return }
      if (kind === 'application-frontend' && !frontend) { setError(t('Select an original private AppGW frontend.')); return }
      const next: Binding = { id: selected?.id ?? String(data.get('id')), host: String(data.get('host')),
        backend: kind === 'external' ? { kind, address: String(data.get('address')) }
          : kind === 'site' ? { kind, siteId: String(data.get('site')), address: String(data.get('address')) }
            : kind === 'application-frontend' ? { kind, serviceId: frontend!.serviceId, frontendId: frontend!.frontendId }
            : { workloadId: endpoint!.ref.workloadId, nicId: endpoint!.ref.nicId, ipConfigurationId: endpoint!.ref.ipConfigurationId } }
      if (save([...bindings.filter(binding => binding.id !== next.id), next])) { select(next.id); setError('') }
    }}>
      <label>{t('DNS binding ID')}<input name="id" required maxLength={120} readOnly={!!selected} defaultValue={selected?.id ?? ''} /></label>
      <label>{t('DNS hostname')}<input name="host" required maxLength={253} defaultValue={selected?.host ?? ''} /></label>
      <label>{t('DNS backend kind')}<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
        <option value="workload">{t('Original workload')}</option><option value="external">{t('Declared public IPv4')}</option>
        <option value="site">{t('Original hybrid site')}</option>
        <option value="application-frontend">{t('Original private AppGW frontend')}</option>
      </select></label>
      {kind === 'workload' ? <label>{t('DNS backend workload')}<select name="backend" required defaultValue={selectedEndpoint?.key ?? ''}>
        <option value="">{t('Select an IP configuration')}</option>
        {endpoints.map(endpoint => <option key={endpoint.key} value={endpoint.key}>{endpoint.label}</option>)}
      </select></label> : kind === 'application-frontend' ? <label>{t('Original private AppGW frontend')}<select name="frontend" required
        defaultValue={backend && 'kind' in backend && backend.kind === 'application-frontend' ? JSON.stringify([backend.serviceId, backend.frontendId]) : ''}>
        <option value="">{t('Select an original private AppGW frontend.')}</option>
        {frontends.map(frontend => <option key={frontend.key} value={frontend.key}>{frontend.label}</option>)}
      </select></label> : <>
        {kind === 'site' && <label>{t('Original backend site')}<select name="site" required defaultValue={backend && !isFirewallWorkloadBackend(backend) && backend.kind === 'site' ? backend.siteId : ''}>
          <option value="">{t('Select original site')}</option>{topology.sites.map(site => <option key={site.id} value={site.id}>{site.name} ({site.id})</option>)}
        </select></label>}
        <label>{t('Declared backend IPv4')}<input name="address" required maxLength={15} defaultValue={backend && 'address' in backend ? backend.address : ''} /></label>
      </>}
      <button type="submit">{t('Save DNS binding')}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </section>
}
