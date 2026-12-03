import { useState } from 'react'
import { t } from '../i18n'
import { resolvedWanId, resolvedWans } from '../wan-scopes'
import type { AzNetTopology, AzVwanHub } from './model'
import { assignAzHubWan, azWanBranchTransit, azWanPeers, normalizeAzWans } from './wan-fabric'

type Commit = (update: (draft: AzNetTopology) => void) => boolean

export function WanHubChooser({ topology, onChoose, onClose }: {
  topology: AzNetTopology; onChoose: (id: string) => void; onClose: () => void
}) {
  return <div role="dialog" aria-modal="true" aria-label={t('Select a Virtual WAN.')} className="aznet-card">
    <h3>{t('Select a Virtual WAN.')}</h3>
    {resolvedWans(topology.wans, topology.vwanHubs).map((wan) => <button key={wan.id} type="button" onClick={() => onChoose(wan.id)}>{wan.name}</button>)}
    <button type="button" onClick={onClose}>{t('Cancel')}</button>
  </div>
}

export function WanMembershipEditor({ topology, hub, commit }: { topology: AzNetTopology; hub: AzVwanHub; commit: Commit }) {
  const [target, setTarget] = useState(resolvedWanId(hub))
  const wans = resolvedWans(topology.wans, topology.vwanHubs)
  return <section className="aznet-card">
    <label className="field">{t('Virtual WAN membership')}<select aria-label={t('Virtual WAN membership')} value={target} onChange={(event) => setTarget(event.target.value)}>
      {wans.map((wan) => <option key={wan.id} value={wan.id}>{wan.name}</option>)}
    </select></label>
    <p>{t('Current WAN peers')}: {azWanPeers(topology, hub.id, resolvedWanId(hub)).join(', ') || t('None')}</p>
    {target !== resolvedWanId(hub) && <div role="status">
      <p>{t('New WAN peers')}: {azWanPeers(topology, hub.id, target).join(', ') || t('None')}</p>
      <p>{t('Moving changes automatic hub transit and route propagation. Explicit ExpressRoute connections remain unchanged.')}</p>
      <button type="button" onClick={() => commit((draft) => assignAzHubWan(draft, hub.id, target))}>{t('Move hub')}</button>
    </div>}
  </section>
}

export function WanFabricEditor(props: {
  topology: AzNetTopology; wanId: string; commit: Commit; onAddHub: () => void; onDelete: () => void
} | {
  topology: AzNetTopology; onChoose: (id: string) => void; onClose: () => void
}) {
  if ('onChoose' in props) return <WanHubChooser {...props} />
  const { topology, wanId, commit, onAddHub, onDelete } = props
  const wan = resolvedWans(topology.wans, topology.vwanHubs).find((entry) => entry.id === wanId)
  if (!wan) return null
  const hubs = topology.vwanHubs.filter((hub) => resolvedWanId(hub) === wanId)
  return <section className="aznet-card" data-testid="aznet-wan-config" data-learning-anchor={JSON.stringify(['wan-editor', wanId])}>
    <h3>{t('Virtual WAN fabric')}</h3>
    <label className="field">{t('WAN name')}<input value={wan.name} maxLength={120} onChange={(event) => {
      const name = event.target.value
      commit((draft) => {
        const legacy = draft.wans === undefined
        const wans = normalizeAzWans(draft)
        const target = legacy ? wans[0] : wans.find((entry) => entry.id === wanId)
        if (target) target.name = name
      })
    }} /></label>
    <p>{t('Standard Virtual WAN')}. {t('{0} member hubs', hubs.length)}</p>
    <label><input type="checkbox" checked={hubs[0] ? azWanBranchTransit(topology, hubs[0].id) : wan.allowBranchToBranchTraffic ?? topology.allowBranchToBranchTraffic ?? true}
      onChange={(event) => {
        const enabled = event.target.checked
        commit((draft) => {
          const legacy = draft.wans === undefined
          const wans = normalizeAzWans(draft)
          const target = legacy ? wans[0] : wans.find((entry) => entry.id === wanId)
          if (target) target.allowBranchToBranchTraffic = enabled
        })
      }} />{t('WAN branch-to-branch route propagation')}</label>
    <ul>{hubs.map((hub) => <li key={hub.id}>{hub.name}</li>)}</ul>
    <button type="button" onClick={onAddHub}>{t('Add hub to this WAN')}</button>
    <button type="button" onClick={onDelete}>{t('Delete Virtual WAN')}</button>
    {!!hubs.length && <p>{t('Move all hubs to another Virtual WAN before deleting this WAN.')}</p>}
    <p>{t('Membership links show ownership only. Packets travel directly between eligible hubs.')}</p>
  </section>
}
