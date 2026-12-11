import type { P2sGateway } from './model'
import { t } from './i18n'
import { p2sLimitation } from './p2s'
import { useState } from 'react'

function ListField({ title, values, onChange }: { title: string; values: string[]; onChange: (values: string[]) => void }) {
  const [draft, setDraft] = useState(values.join(', '))
  return <label>{t(title)}<input aria-label={t(title)} value={draft}
    onChange={event => { setDraft(event.target.value); onChange(event.target.value.split(/[\s,]+/).filter(Boolean)) }}
    onBlur={() => setDraft(values.join(', '))} /></label>
}

export default function P2sGatewayEditor({ hubId, gateway, onChange,
  clientHelp = 'Save the hub first, then add a representative P2S client from its context menu. Removing configurations also removes their clients.' }: {
  hubId: string; gateway?: P2sGateway; onChange: (gateway: P2sGateway | undefined) => void; clientHelp?: string
}) {
  const addConfig = () => {
    const config = { id: crypto.randomUUID(), name: 'Remote users', pools: [`172.30.${240 + (gateway?.configurations.length ?? 0)}.0/24`],
      hubRouting: { status: 'configured' as const, associatedTableId: 'defaultRouteTable', propagatedTableIds: ['defaultRouteTable'], labels: ['default'] } }
    onChange(gateway ? { ...gateway, configurations: [...gateway.configurations, config] }
      : { id: crypto.randomUUID(), name: 'User VPN', hubId, enabled: true, status: 'configured', configurations: [config] })
  }
  return <fieldset>
    <legend>{t('P2S remote access')}</legend>
    <p className="muted">{t(p2sLimitation)}</p>
    {!gateway ? <button type="button" onClick={addConfig}>{t('Add P2S gateway')}</button> : <>
      <label>{t('P2S gateway name')}<input aria-label={t('P2S gateway name')} value={gateway.name} onChange={event => onChange({ ...gateway, name: event.target.value })} /></label>
      <label className="checkbox-field"><input type="checkbox" checked={gateway.enabled} onChange={event => onChange({ ...gateway, enabled: event.target.checked })} />{t('P2S gateway enabled')}</label>
      <label>{t('P2S gateway provenance')}<select aria-label={t('P2S gateway provenance')} value={gateway.status} onChange={event => onChange({ ...gateway, status: event.target.value as P2sGateway['status'] })}>
        <option value="configured">{t('Manually configured assumptions')}</option><option value="captured">{t('Captured configuration')}</option><option value="unknown">{t('Unknown / not assessed')}</option>
      </select></label>
      {gateway.configurations.map(config => {
        const change = (update: Partial<typeof config>) => onChange({ ...gateway, configurations: gateway.configurations.map(entry => entry.id === config.id ? { ...config, ...update } : entry) })
        return <fieldset key={config.id}>
          <legend>{t('P2S connection configuration')}</legend>
          <label>{t('Configuration name')}<input aria-label={t('Configuration name')} value={config.name} onChange={event => change({ name: event.target.value })} /></label>
          <ListField title="Client address pools" values={config.pools} onChange={pools => change({ pools })} />
          <ListField title="Propagated hub route tables" values={config.hubRouting.propagatedTableIds} onChange={propagatedTableIds => change({ hubRouting: { ...config.hubRouting, propagatedTableIds } })} />
          <ListField title="Propagation labels" values={config.hubRouting.labels} onChange={labels => change({ hubRouting: { ...config.hubRouting, labels } })} />
          <p className="muted">{t('P2S associates with Default. Branch propagations must agree. Empty propagation labels with an explicit None table withdraw pool routes.')}</p>
          <button type="button" onClick={() => onChange({ ...gateway, configurations: gateway.configurations.filter(entry => entry.id !== config.id) })}>{t('Remove P2S configuration')}</button>
        </fieldset>
      })}
      <button type="button" disabled={gateway.configurations.length >= 8} onClick={addConfig}>{t('Add P2S configuration')}</button>
      <button type="button" onClick={() => onChange(undefined)}>{t('Remove P2S gateway')}</button>
      <p className="muted">{t(clientHelp)}</p>
    </>}
  </fieldset>
}
