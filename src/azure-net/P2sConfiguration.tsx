import { useState } from 'react'
import type { P2sClient } from '../model'
import { t } from '../i18n'
import { InspectorSection } from '../WorkspacePresentation'
import P2sGatewayEditor from '../P2sGatewayEditor'
import { p2sLimitation } from '../p2s'
import type { AzNetTopology } from './model'
import { azP2sClientRoutes } from './p2s'
import type { AzSimulationResult } from './engine'

type Commit = (update: (draft: AzNetTopology) => void) => boolean

export function P2sGatewayConfiguration({ topology, hubId, commit, onSelectClient }: {
  topology: AzNetTopology; hubId: string; commit: Commit; onSelectClient?: (id: string) => void
}) {
  const saved = topology.p2sGateways?.find(gateway => gateway.hubId === hubId)
  const [addingClient, setAddingClient] = useState(false)
  return <InspectorSection title={t('P2S remote access')} summary={saved?.name ?? t('No P2S gateway')} initialOpen={!!saved}>
    <GatewayForm key={JSON.stringify(saved) ?? hubId} topology={topology} hubId={hubId} commit={commit} />
    {saved && <>
      {(topology.p2sClients ?? []).filter(client => client.gatewayId === saved.id).map(client =>
        <button type="button" key={client.id} onClick={() => onSelectClient?.(client.id)}>{client.name} ({client.address})</button>)}
      {addingClient ? <P2sClientConfiguration key={`${saved.id}:${topology.p2sClients?.length ?? 0}`}
        topology={topology} gatewayId={saved.id} commit={commit} onSaved={() => setAddingClient(false)}
        onCancel={() => setAddingClient(false)} /> : <button type="button" disabled={!saved.configurations.length}
          onClick={() => setAddingClient(true)}>{t('Add representative P2S client')}</button>}
    </>}
  </InspectorSection>
}

function GatewayForm({ topology, hubId, commit }: { topology: AzNetTopology; hubId: string; commit: Commit }) {
  const original = topology.p2sGateways?.find(gateway => gateway.hubId === hubId)
  const [gateway, setGateway] = useState(original)
  const dirty = JSON.stringify(gateway) !== JSON.stringify(original)
  return <form data-testid="aznet-p2s-gateway-editor" data-configuration-tracked data-configuration-pending={dirty ? 'true' : 'false'} onSubmit={event => {
    event.preventDefault()
    commit(draft => { draft.p2sGateways = [...(draft.p2sGateways ?? []).filter(value => value.hubId !== hubId), ...(gateway ? [gateway] : [])] })
  }}>
    <P2sGatewayEditor hubId={hubId} gateway={gateway} onChange={setGateway}
      clientHelp="Save the P2S gateway, then add a representative client below. Removing configurations also removes their clients." />
    <button type="submit" disabled={!dirty}>{t('Save P2S gateway')}</button>
  </form>
}

export function P2sClientConfiguration({ topology, clientId, gatewayId, commit, onSaved, onCancel, simulation }: {
  topology: AzNetTopology; clientId?: string; gatewayId?: string; commit: Commit; onSaved?: (id: string) => void; onCancel?: () => void; simulation?: AzSimulationResult
}) {
  const client = topology.p2sClients?.find(value => value.id === clientId)
  const [routeStatus, setRouteStatus] = useState<P2sClient['routes']['status']>(client?.routes.status ?? 'predicted')
  const gateway = topology.p2sGateways?.find(value => value.id === (client?.gatewayId ?? gatewayId))
  if (!gateway) return null
  const evidence = client && simulation ? azP2sClientRoutes(topology, simulation, client) : undefined
  return <form data-testid="aznet-p2s-client-editor" onSubmit={event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget), id = client?.id ?? crypto.randomUUID()
    const text = (name: string) => String(data.get(name) ?? '').trim()
    const value: P2sClient = {
      ...client, id, gatewayId: gateway.id, configurationId: text('configurationId'), name: text('name'),
      address: text('address'), connected: data.has('connected'),
      routes: { ...client?.routes, status: routeStatus,
        prefixes: routeStatus === 'predicted' ? [] : text('prefixes').split(/[,\s]+/).filter(Boolean),
        capturedAt: routeStatus === 'observed' ? text('capturedAt') : undefined },
    }
    if (commit(draft => { draft.p2sClients = [...(draft.p2sClients ?? []).filter(value => value.id !== id), value] })) onSaved?.(id)
  }}>
    <h3>{t(client ? 'Configure P2S client' : 'Add representative P2S client')}</h3>
    <p>{gateway.name}</p>
    <label className="field">{t('Client name')}<input name="name" required maxLength={120} defaultValue={client?.name ?? ''} /></label>
    <label className="field">{t('P2S connection configuration')}<select name="configurationId" required defaultValue={client?.configurationId}
      data-configuration-saved={client?.configurationId ?? gateway.configurations[0]?.id ?? ''}>
      {gateway.configurations.map(config => <option key={config.id} value={config.id}>{config.name} ({config.pools.join(', ')})</option>)}
    </select></label>
    <label className="field">{t('Assigned client IPv4')}<input name="address" required defaultValue={client?.address ?? ''} /></label>
    <label><input name="connected" type="checkbox" defaultChecked={client?.connected ?? true} />{t('Declared connected client')}</label>
    <label className="field">{t('Client route evidence')}<select value={routeStatus} data-configuration-saved={client?.routes.status ?? 'predicted'}
      onChange={event => setRouteStatus(event.target.value as P2sClient['routes']['status'])}>
      <option value="predicted">{t('Predicted from hub routes (assumption)')}</option>
      <option value="configured">{t('Manually declared installed routes')}</option>
      <option value="observed">{t('Observed installed routes')}</option><option value="unknown">{t('Unknown / not assessed')}</option>
    </select></label>
    {routeStatus !== 'predicted' && <label className="field">{t('Client installed IPv4 routes')}<textarea name="prefixes" defaultValue={client?.routes.prefixes.join('\n') ?? ''} /></label>}
    {routeStatus === 'observed' && <label className="field">{t('Client route capture timestamp')}<input name="capturedAt" required defaultValue={client?.routes.capturedAt ?? ''} /></label>}
    <p className="muted">{t(p2sLimitation)}</p>
    {evidence && <p data-testid="aznet-p2s-client-routes">{evidence.complete ? evidence.prefixes.join(', ') || t('No client routes') : t('Unknown / not assessed')}</p>}
    <button type="submit">{t('Save P2S client')}</button>
    {onCancel && <button type="button" onClick={onCancel}>{t('Cancel')}</button>}
    {client && <button type="button" onClick={() => commit(draft => {
      draft.p2sClients = draft.p2sClients?.filter(value => value.id !== client.id)
    })}>{t('Delete P2S client')}</button>}
  </form>
}
