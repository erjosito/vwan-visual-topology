import { useState } from 'react'
import { DnatEditor } from './DnatEditor'
import type { FirewallPolicy } from './firewall-policy'
import type { InventoryTopology } from './inventory'
import { t } from './i18n'

export function FirewallDnatCollectionEditor({ topology, policy, applianceId, change }: {
  topology: InventoryTopology
  policy: FirewallPolicy
  applianceId: string
  change: (update: (draft: InventoryTopology) => void) => boolean
}) {
  const [selectedId, select] = useState('')
  const collections = policy.collections.filter(collection => collection.type === 'dnat')
  const selected = collections.find(collection => collection.id === selectedId)
  const currentPolicy = (draft: InventoryTopology) => {
    const current = draft.inventory?.firewallPolicies?.find(entry => entry.id === policy.id)
    if (!current) throw new Error(t('Select a policy'))
    return current
  }
  const projected = structuredClone(topology)
  const inventory = projected.inventory ??= { workloads: [], nics: [], publicIps: [] }
  inventory.routerDnatPolicies = selected ? [{ owner: { kind: 'appliance', id: applianceId }, kind: 'firewall-dnat',
    publicIpIds: [...new Set([...policy.snat.publicIpIds, ...selected.rules.map(rule => rule.publicIpId)])], rules: selected.rules }] : []
  return <section data-testid="firewall-dnat-collections">
    <h4>{t('DNAT collections')}</h4>
    <ul>{collections.map(collection => <li key={collection.id}>
      <code>{collection.groupPriority}/{collection.priority} · {collection.id}</code>{' '}
      <button type="button" onClick={() => select(collection.id)}>{t('Edit DNAT collection')}</button>{' '}
      <button type="button" onClick={() => {
        if (change(draft => {
          const current = currentPolicy(draft)
          current.collections = current.collections.filter(entry => entry.id !== collection.id)
          if (current.dnat !== 'unknown') current.dnat = current.collections.some(entry => entry.type === 'dnat' && entry.rules.length) ? 'declared' : 'none'
        })) select('')
      }}>{t('Delete DNAT collection')}</button>
    </li>)}</ul>
    <button type="button" onClick={() => select('')}>{t('New DNAT collection')}</button>
    <form key={`collection-${selectedId}`} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget), id = selected?.id ?? String(data.get('id'))
      if (change(draft => {
        const current = currentPolicy(draft)
        if (!selected && current.collections.some(collection => collection.id === id)) {
          throw new Error(t('Collection ID already exists. Select the existing collection to edit it.'))
        }
        current.collections = [...current.collections.filter(collection => collection.id !== id), {
          id, groupId: String(data.get('groupId')), groupPriority: Number(data.get('groupPriority')),
          priority: Number(data.get('priority')), type: 'dnat', action: 'dnat', rules: selected?.rules ?? [],
        }]
      })) select(id)
    }}>
      <label>{t('DNAT collection ID')}<input name="id" required maxLength={120} readOnly={!!selected} defaultValue={selected?.id ?? ''} /></label>
      <label>{t('Rule collection group ID')}<input name="groupId" required maxLength={120} defaultValue={selected?.groupId ?? policy.collections[0]?.groupId ?? 'default-group'} /></label>
      <label>{t('Group priority')}<input name="groupPriority" type="number" min={100} max={65000} required defaultValue={selected?.groupPriority ?? policy.collections[0]?.groupPriority ?? 100} /></label>
      <label>{t('Collection priority')}<input name="priority" type="number" min={100} max={65000} required
        defaultValue={selected?.priority ?? Math.min(65000, Math.max(0, ...policy.collections.map(collection => collection.priority)) + 100)} /></label>
      <button type="submit">{t('Save DNAT collection')}</button>
    </form>
    {selected && <DnatEditor key={`rules-${selected.id}`} topology={projected} owner={{ kind: 'appliance', id: applianceId }} name={selected.id}
      kind="firewall-dnat" change={mutate => change(draft => {
        const candidate = structuredClone(projected)
        mutate(candidate)
        const edited = candidate.inventory!.routerDnatPolicies?.find(entry => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
        const current = currentPolicy(draft)
        draft.inventory!.publicIps = candidate.inventory!.publicIps
        if (!edited) current.collections = current.collections.filter(collection => collection.id !== selected.id)
        else {
          const collection = current.collections.find(collection => collection.id === selected.id)
          if (collection?.type !== 'dnat') throw new Error(t('Select a DNAT collection.'))
          collection.rules = edited.rules
          current.snat.publicIpIds = [...new Set([...current.snat.publicIpIds, ...edited.publicIpIds])]
        }
        if (current.dnat !== 'unknown') current.dnat = current.collections.some(collection => collection.type === 'dnat' && collection.rules.length) ? 'declared' : 'none'
      })} />}
  </section>
}
