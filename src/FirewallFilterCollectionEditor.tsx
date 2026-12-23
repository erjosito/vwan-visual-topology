import { useState } from 'react'
import type { FirewallProxyConfiguration } from './application'
import { t } from './i18n'

type Collection = FirewallProxyConfiguration['collections'][number]
const split = (value: FormDataEntryValue | null) => String(value ?? '').split(',').map(value => value.trim()).filter(Boolean)

export function FirewallFilterCollectionEditor({ collections, defaultGroup, nextPriority, save, premium = false }: {
  premium?: boolean
  collections: Collection[]
  defaultGroup?: { groupId: string; groupPriority: number }
  nextPriority: number
  save: (collections: Collection[]) => boolean
}) {
  const [selectedId, select] = useState('')
  const [error, setError] = useState('')
  const [type, setType] = useState<'network' | 'application'>('network')
  const selected = collections.find(collection => collection.id === selectedId)
  const [ruleId, selectRule] = useState('')
  const rule = selected?.rules.find(rule => rule.id === ruleId)
  return <section data-testid="firewall-filter-collections">
    <h4>{t('Network and application collections')}</h4>
    <p>{t('DNAT is evaluated first, then network rules, then application rules. Group priority, collection priority and rule order select the first match within each type.')}</p>
    <ul>{collections.map(collection => <li key={collection.id}>
      <code>{collection.type} · {collection.groupPriority}/{collection.priority} · {collection.id} · {collection.action}</code>{' '}
      <button type="button" onClick={() => { select(collection.id); setType(collection.type); selectRule('') }}>{t('Edit collection')}</button>{' '}
      <button type="button" onClick={() => {
        if (save(collections.filter(entry => entry.id !== collection.id))) { select(''); selectRule('') }
      }}>{t('Delete collection')}</button>
    </li>)}</ul>
    <button type="button" onClick={() => { select(''); selectRule(''); setType('network') }}>{t('New collection')}</button>
    <form key={`collection-${selectedId}`} onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      if (!selected && collections.some(collection => collection.id === String(data.get('id')))) {
        setError(t('Collection ID already exists. Select the existing collection to edit it.'))
        return
      }
      setError('')
      const base = { id: selected?.id ?? String(data.get('id')), groupId: String(data.get('groupId')),
        groupPriority: Number(data.get('groupPriority')), priority: Number(data.get('priority')),
        action: data.get('action') === 'deny' ? 'deny' as const : 'allow' as const }
      const next: Collection = selected ? { ...selected, ...base }
        : type === 'network' ? { ...base, type, rules: [] } : { ...base, type, rules: [] }
      if (save([...collections.filter(entry => entry.id !== next.id), next])) select(next.id)
    }}>
      <label>{t('Collection ID')}<input name="id" required maxLength={120} readOnly={!!selected} defaultValue={selected?.id ?? ''} /></label>
      <label>{t('Collection type')}<select value={selected?.type ?? type} disabled={!!selected}
        onChange={event => setType(event.target.value === 'application' ? 'application' : 'network')}>
        <option value="network">{t('Network')}</option><option value="application">{t('Application')}</option>
      </select></label>
      <label>{t('Rule collection group ID')}<input name="groupId" required maxLength={120} defaultValue={selected?.groupId ?? defaultGroup?.groupId ?? 'default-group'} /></label>
      <label>{t('Group priority')}<input name="groupPriority" type="number" min={100} max={65000} required defaultValue={selected?.groupPriority ?? defaultGroup?.groupPriority ?? 100} /></label>
      <label>{t('Collection priority')}<input name="priority" type="number" min={100} max={65000} required
        defaultValue={selected?.priority ?? nextPriority} /></label>
      <label>{t('Collection action')}<select name="action" defaultValue={selected?.action ?? 'allow'}>
        <option value="allow">{t('Allow')}</option><option value="deny">{t('Deny')}</option>
      </select></label>
      <button type="submit">{t('Save collection')}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {selected && <>
      <h4>{t('Rules in {0}', selected.id)}</h4>
      <ol>{selected.rules.map((entry, index) => <li key={entry.id}>
        <code>{entry.id}</code>{' '}
        <button type="button" onClick={() => selectRule(entry.id)}>{t('Edit rule')}</button>{' '}
        <button type="button" disabled={index === 0} onClick={() => {
          const next = structuredClone(selected)
          ;[next.rules[index - 1], next.rules[index]] = [next.rules[index], next.rules[index - 1]]
          save(collections.map(collection => collection.id === next.id ? next : collection))
        }}>{t('Move rule up')}</button>{' '}
        <button type="button" onClick={() => {
          const next = structuredClone(selected)
          if (next.type === 'network') next.rules = next.rules.filter(rule => rule.id !== entry.id)
          else next.rules = next.rules.filter(rule => rule.id !== entry.id)
          if (save(collections.map(collection => collection.id === next.id ? next : collection))) selectRule('')
        }}>{t('Delete rule')}</button>
      </li>)}</ol>
      <button type="button" onClick={() => selectRule('')}>{t('New rule')}</button>
      <form key={`rule-${selected.id}-${ruleId}`} onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget), next = structuredClone(selected)
        const base = { id: rule?.id ?? String(data.get('id')), sourcePrefixes: split(data.get('sources')) }
        if (next.type === 'network') {
          const edited: typeof next.rules[number] = { ...base,
            destinationPrefixes: split(data.get('destinations')),
            destinationPorts: split(data.get('ports')).map(port => port === '*' ? '*' : Number(port)),
            protocol: data.get('protocol') === 'tcp' ? 'tcp' : data.get('protocol') === 'udp' ? 'udp' : 'any' }
          next.rules = rule ? next.rules.map(entry => entry.id === base.id ? edited : entry) : [...next.rules, edited]
        } else {
          const edited: typeof next.rules[number] = { ...base,
            targetFqdns: split(data.get('hosts')), port: Number(data.get('port')),
            protocol: data.get('protocol') === 'http' ? 'http' : 'https',
            ...(data.has('terminateTls') && data.get('terminateTls') !== 'omitted'
              ? { terminateTls: data.get('terminateTls') === 'true' ? true : data.get('terminateTls') === 'false' ? false : 'unknown' } : {}) }
          next.rules = rule ? next.rules.map(entry => entry.id === base.id ? edited : entry) : [...next.rules, edited]
        }
        if (save(collections.map(collection => collection.id === next.id ? next : collection))) selectRule(base.id)
      }}>
        <label>{t('Rule ID')}<input name="id" required maxLength={120} readOnly={!!rule} defaultValue={rule?.id ?? ''} /></label>
        <label>{t('Source IPv4 prefixes')}<input name="sources" required defaultValue={rule?.sourcePrefixes.join(', ') ?? '0.0.0.0/0'} /></label>
        {selected.type === 'network' ? <>
          <label>{t('Destination IPv4 prefixes')}<input name="destinations" required defaultValue={rule && 'destinationPrefixes' in rule ? rule.destinationPrefixes.join(', ') : '0.0.0.0/0'} /></label>
          <label>{t('Destination ports (comma-separated or *)')}<input name="ports" required defaultValue={rule && 'destinationPorts' in rule ? rule.destinationPorts.join(', ') : '*'} /></label>
          <label>{t('Rule protocol')}<select name="protocol" defaultValue={rule && 'destinationPorts' in rule ? rule.protocol : 'any'}>
            <option value="any">TCP / UDP</option><option value="tcp">TCP</option><option value="udp">UDP</option>
          </select></label>
        </> : <>
          <label>{t('Target FQDNs (comma-separated)')}<input name="hosts" required defaultValue={rule && 'targetFqdns' in rule ? rule.targetFqdns.join(', ') : ''} /></label>
          <label>{t('Rule protocol')}<select name="protocol" defaultValue={rule && 'targetFqdns' in rule ? rule.protocol : 'https'}>
            <option value="https">HTTPS</option><option value="http">HTTP</option>
          </select></label>
          <label>{t('Destination port')}<input name="port" type="number" required min={1} max={65535} defaultValue={rule && 'port' in rule ? rule.port : 443} /></label>
          {(premium || rule && 'terminateTls' in rule) && <label>{t('Application-rule TLS inspection')}<select name="terminateTls"
            defaultValue={rule && 'terminateTls' in rule ? String(rule.terminateTls) : 'omitted'}>
            <option value="omitted">{t('Not declared')}</option><option value="false">{t('off')}</option>
            <option value="true">{t('Enabled')}</option><option value="unknown">{t('unknown')}</option>
          </select></label>}
        </>}
        <button type="submit">{t('Save rule')}</button>
      </form>
    </>}
  </section>
}
