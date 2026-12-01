import { t } from '../i18n'
import { MAX_CONNECTED_GROUP_MEMBERS, MAX_CONNECTED_GROUPS } from './connected-groups'
import type { AzNetTopology } from './model'
import './connected-group.css'

type Props = {
  topology: AzNetTopology
  commit: (update: (draft: AzNetTopology) => void) => boolean
} & ({ groupId: string; onDelete: () => void } | { vnetId: string; onCreate: () => void })

export default function ConnectedGroupEditor(props: Props) {
  const { topology, commit } = props
  const groups = topology.connectedGroups ?? []
  const group = 'groupId' in props ? groups.find((entry) => entry.id === props.groupId) : undefined
  const vnet = 'vnetId' in props ? topology.vnets.find((entry) => entry.id === props.vnetId) : undefined
  if (!group && !vnet) return null
  const toggle = (groupId: string, vnetId: string, checked: boolean) => commit((draft) => {
    const target = draft.connectedGroups?.find((entry) => entry.id === groupId)
    if (target) target.memberVnetIds = checked
      ? [...new Set([...target.memberVnetIds, vnetId])]
      : target.memberVnetIds.filter((id) => id !== vnetId)
  })
  return <section className="aznet-card connected-group-editor" data-testid="aznet-connected-group-config">
    <h3>{t(group ? 'Connected group' : 'Connected group memberships')}</h3>
    <p>{t('Applied connectivity, not an AVNM network group. Membership links are not packet paths.')}</p>
    {group && <>
      <label className="field">{t('Connected group name')}<input maxLength={120} value={group.name}
        onChange={(event) => {
          const name = event.target.value
          commit((draft) => { const target = draft.connectedGroups?.find((entry) => entry.id === group.id); if (target) target.name = name })
        }} /></label>
      <label className="field">{t('Connectivity scope')}<select aria-label={t('Connectivity scope')} value={group.scope ?? 'regional'} onChange={(event) => {
        const scope = event.target.value as 'regional' | 'global'
        commit((draft) => { const target = draft.connectedGroups?.find((entry) => entry.id === group.id); if (target) target.scope = scope })
      }}>
        <option value="regional">{t('Regional')}</option>
        <option value="global">{t('Global')}</option>
      </select></label>
      <p>{t('Regional connects members in the same recognized region. Global also connects members across regions. Groups do not provide transitive connectivity.')}</p>
      <p>{t('Overlapping VNet address spaces withdraw affected mesh routes, even when member subnets do not overlap.')}</p>
      <fieldset><legend>{t('Member VNets')}</legend>
        {topology.vnets.map((member) => {
          const checked = group.memberVnetIds.includes(member.id)
          const limit = !checked && (groups.filter((entry) => entry.memberVnetIds.includes(member.id)).length >= 2 ||
            group.memberVnetIds.length >= MAX_CONNECTED_GROUP_MEMBERS)
          return <label key={member.id} className="connected-group-member">
            <input type="checkbox" checked={checked} disabled={limit}
              onChange={(event) => toggle(group.id, member.id, event.target.checked)} /><span>{member.name} ({member.region || t('Unknown region')})
            {limit && <small> {t('Membership limit reached')}</small>}</span>
          </label>
        })}
      </fieldset>
      {'onDelete' in props && <button type="button" onClick={props.onDelete}>{t('Delete connected group')}</button>}
      <p>{t('Deleting a group preserves its VNets, peerings and hub attachments.')}</p>
    </>}
    {vnet && <>
      <p>{t('A VNet can belong to at most two connected groups. Existing peerings and hub attachments are preserved.')}</p>
      <fieldset><legend>{t('Connected groups for {0}', vnet.name)}</legend>
        {groups.map((entry) => {
          const checked = entry.memberVnetIds.includes(vnet.id)
          const limit = !checked && (groups.filter((item) => item.memberVnetIds.includes(vnet.id)).length >= 2 ||
            entry.memberVnetIds.length >= MAX_CONNECTED_GROUP_MEMBERS)
          return <label key={entry.id} className="connected-group-member">
            <input type="checkbox" checked={checked} disabled={limit}
              onChange={(event) => toggle(entry.id, vnet.id, event.target.checked)} /><span>{entry.name} ({t(entry.scope === 'global' ? 'Global' : 'Regional')})
            {limit && <small> {t('Membership limit reached')}</small>}</span>
          </label>
        })}
        {!groups.length && <p>{t('No connected groups yet.')}</p>}
      </fieldset>
      {'onCreate' in props && <button type="button" disabled={groups.length >= MAX_CONNECTED_GROUPS ||
        groups.filter((entry) => entry.memberVnetIds.includes(vnet.id)).length >= 2} onClick={props.onCreate}>{t('+ Connected group')}</button>}
    </>}
  </section>
}
