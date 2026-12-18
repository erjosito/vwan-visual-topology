import { t } from '../i18n'
import { InspectorSection } from '../WorkspacePresentation'
import type { AzNetTopology } from './model'

export default function InterWanVpnEditor({ topology, linkId, hubId, commit }: {
  topology: AzNetTopology
  linkId?: string
  hubId?: string
  commit: (update: (draft: AzNetTopology) => void) => boolean
}) {
  const links = (topology.interWanVpns ?? []).filter((link) => linkId ? link.id === linkId : link.aHubId === hubId || link.bHubId === hubId)
  return <InspectorSection title={t('Inter-WAN VPN')} summary={t('Explicit static IPv4 route exports')} initialOpen>
    <p className="muted">{t('Selected Default-table routes only. Empty exports advertise nothing. No managed-gateway BGP negotiation or default-route export. Check the return direction independently.')}</p>
    {links.length ? links.map((link) => <form key={JSON.stringify(link)} data-testid="aznet-interwan-editor" onSubmit={(event) => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      commit((draft) => Object.assign(draft.interWanVpns!.find((candidate) => candidate.id === link.id)!, {
        name: String(data.get('name')), enabled: data.has('enabled'), status: String(data.get('status')),
        aToB: String(data.get('aToB')).split(/[,\s]+/).filter(Boolean),
        bToA: String(data.get('bToA')).split(/[,\s]+/).filter(Boolean),
      }))
    }}>
      <label className="field">{t('VPN name')}<input name="name" defaultValue={link.name} required maxLength={120} /></label>
      <p>{topology.vwanHubs.find((hub) => hub.id === link.aHubId)?.name} / {topology.vwanHubs.find((hub) => hub.id === link.bHubId)?.name}</p>
      <label className="field"><input name="enabled" type="checkbox" defaultChecked={link.enabled} />{t('Enabled')}</label>
      <label className="field">{t('Route evidence')}<select name="status" defaultValue={link.status}>
        <option value="configured">{t('Configured')}</option><option value="unknown">{t('Unknown')}</option>
      </select></label>
      <label className="field">{t('A to B export prefixes')}<textarea name="aToB" defaultValue={link.aToB.join('\n')} /></label>
      <label className="field">{t('B to A export prefixes')}<textarea name="bToA" defaultValue={link.bToA.join('\n')} /></label>
      <button type="submit">{t('Save inter-WAN VPN')}</button>
      <button type="button" onClick={() => commit((draft) => {
        draft.interWanVpns = draft.interWanVpns?.filter((candidate) => candidate.id !== link.id)
      })}>{t('Delete inter-WAN VPN')}</button>
    </form>) : <p>{t('Create an inter-WAN VPN from a hub context menu after creating a second WAN.')}</p>}
  </InspectorSection>
}
