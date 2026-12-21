import { useState } from 'react'
import type { FirewallProxyConfiguration } from './application'
import type { InventoryTopology } from './inventory'
import { packetEndpointOptions } from './packet-flow'
import { t } from './i18n'

type Binding = FirewallProxyConfiguration['dnsBindings'][number]
export function FirewallDnsBindingEditor({ topology, bindings, save }: {
  topology: InventoryTopology
  bindings: Binding[]
  save: (bindings: Binding[]) => boolean
}) {
  const [selectedId, select] = useState('')
  const [error, setError] = useState('')
  const selected = bindings.find(binding => binding.id === selectedId)
  const endpoints = packetEndpointOptions(topology)
  const selectedEndpoint = endpoints.find(endpoint => endpoint.ref.workloadId === selected?.backend.workloadId
    && endpoint.ref.nicId === selected.backend.nicId && endpoint.ref.ipConfigurationId === selected.backend.ipConfigurationId)
  return <section data-testid="firewall-dns-bindings">
    <h4>{t('Declared DNS bindings')}</h4>
    <p>{t('Bindings are explicit hostname-to-workload evidence for application-rule evaluation, not DNS queries or proof that the configured DNS servers answer.')}</p>
    <ul>{bindings.map(binding => <li key={binding.id}>
      <code>{binding.host}</code>{' '}
      <button type="button" onClick={() => select(binding.id)}>{t('Edit DNS binding')}</button>{' '}
      <button type="button" onClick={() => {
        if (save(bindings.filter(entry => entry.id !== binding.id))) select('')
      }}>{t('Delete DNS binding')}</button>
    </li>)}</ul>
    <button type="button" onClick={() => select('')}>{t('New DNS binding')}</button>
    <form key={JSON.stringify(selected)} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      if (!selected && bindings.some(binding => binding.id === String(data.get('id')))) {
        setError(t('DNS binding ID already exists. Select the existing binding to edit it.'))
        return
      }
      const endpoint = endpoints.find(endpoint => endpoint.key === data.get('backend'))
      if (!endpoint) { setError(t('Select an original workload IP configuration.')); return }
      const next: Binding = { id: selected?.id ?? String(data.get('id')), host: String(data.get('host')),
        backend: { workloadId: endpoint.ref.workloadId, nicId: endpoint.ref.nicId, ipConfigurationId: endpoint.ref.ipConfigurationId } }
      if (save([...bindings.filter(binding => binding.id !== next.id), next])) { select(next.id); setError('') }
    }}>
      <label>{t('DNS binding ID')}<input name="id" required maxLength={120} readOnly={!!selected} defaultValue={selected?.id ?? ''} /></label>
      <label>{t('DNS hostname')}<input name="host" required maxLength={253} defaultValue={selected?.host ?? ''} /></label>
      <label>{t('DNS backend workload')}<select name="backend" required defaultValue={selectedEndpoint?.key ?? ''}>
        <option value="">{t('Select an IP configuration')}</option>
        {endpoints.map(endpoint => <option key={endpoint.key} value={endpoint.key}>{endpoint.label}</option>)}
      </select></label>
      <button type="submit">{t('Save DNS binding')}</button>
    </form>
    {error && <p role="alert">{error}</p>}
  </section>
}
