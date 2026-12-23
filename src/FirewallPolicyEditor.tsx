import { useState } from 'react'
import { resolveFirewallPolicy, type FirewallPolicy } from './firewall-policy'
import { attachFirewallPolicy, cloneFirewallPolicy, createFirewallPolicy, detachFirewallPolicy, firewallPolicyDiagnostics, migrateFirewallPolicy } from './firewall-policy-edit'
import type { InventoryTopology } from './inventory'
import { FirewallFilterCollectionEditor } from './FirewallFilterCollectionEditor'
import { FirewallDnsBindingEditor } from './FirewallDnsBindingEditor'
import { FirewallDnatCollectionEditor } from './FirewallDnatCollectionEditor'
import { t } from './i18n'
import './firewall-policy-messages-ja'
import './firewall-control-messages-ja'

const split = (value: FormDataEntryValue | null) => String(value ?? '').split(',').map(value => value.trim()).filter(Boolean)

export function FirewallPolicyEditor({ topology, applianceId, change }: {
  topology: InventoryTopology
  applianceId: string
  change: (update: (draft: InventoryTopology) => void) => boolean
}) {
  const [reuseId, setReuseId] = useState('')
  const [selectedId, select] = useState('')
  const attached = resolveFirewallPolicy(topology, applianceId)
  const policies = topology.inventory?.firewallPolicies ?? []
  const policy = policies.find(entry => entry.id === selectedId) ?? attached
  const legacy = topology.application?.services.some(service => service.firewallProxy?.applianceId === applianceId)
    || topology.inventory?.routerSnatPolicies?.some(entry => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
    || topology.inventory?.routerDnatPolicies?.some(entry => entry.owner.kind === 'appliance' && entry.owner.id === applianceId)
  const appliance = topology.version === 2 ? topology.vnets.flatMap(vnet => vnet.appliances).find(device => device.id === applianceId) : undefined
  const update = (mutate: (policy: FirewallPolicy, draft: InventoryTopology) => void) => change(draft => {
    const current = draft.inventory?.firewallPolicies?.find(entry => entry.id === policy?.id)
    if (!current) throw new Error(t('Select a policy'))
    mutate(current, draft)
  })
  return <section data-testid="firewall-policy-editor">
    <h3>{t('Azure Firewall Policy')}: {appliance?.name}</h3>
    <p data-testid="firewall-policy-attached">{t('Attached policy')}: <strong>{attached?.name ?? t('No attached policy')}</strong>{attached && <> (<code>{attached.id}</code>)</>}</p>
    {firewallPolicyDiagnostics(topology, applianceId).map(message => <p role="alert" key={message}>{message}</p>)}
    {policies.length > 0 && <label>{t('Policy to edit')}<select value={policy?.id ?? ''} onChange={event => select(event.target.value)}>
      <option value="">{t('Select a policy')}</option>
      {policies.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.id})</option>)}
    </select></label>}
    {!attached && <>
      {legacy ? <>
        <p>{t('Existing NAT and proxy declarations must be migrated together before attaching a policy. Original rules and unknown controls are preserved.')}</p>
        <button type="button" onClick={() => change(draft => Object.assign(draft, migrateFirewallPolicy(draft, applianceId)))}>
          {t('Migrate existing Firewall configuration')}
        </button>
      </> : <>
        <form onSubmit={event => {
          event.preventDefault()
          const name = String(new FormData(event.currentTarget).get('name'))
          const id = `firewall-policy-${crypto.randomUUID()}`
          if (change(draft => {
            const inventory = draft.inventory ??= { workloads: [], nics: [], publicIps: [] }
            const next = createFirewallPolicy(id, name)
            ;(inventory.firewallPolicies ??= []).push(next)
            Object.assign(draft, attachFirewallPolicy(draft, applianceId, next.id))
          })) select(id)
        }}>
          <label>{t('Policy name')}<input name="name" required maxLength={120} defaultValue={`${appliance?.name ?? 'Firewall'} policy`} /></label>
          <button type="submit">{t('Create and attach policy')}</button>
        </form>
        <form onSubmit={event => {
          event.preventDefault()
          if (change(draft => Object.assign(draft, attachFirewallPolicy(draft, applianceId, reuseId)))) select(reuseId)
        }}>
          <label>{t('Reuse existing policy')}<select required value={reuseId} onChange={event => setReuseId(event.target.value)}>
            <option value="">{t('Select a policy')}</option>
            {topology.inventory?.firewallPolicies?.map(entry => <option key={entry.id} value={entry.id}>{entry.name} ({entry.id})</option>)}
          </select></label>
          <button type="submit">{t('Attach policy')}</button>
        </form>
      </>}
    </>}
    {policy && <div key={policy.id}>
      <p data-testid="firewall-policy-selected">{t('Editing policy')}: <strong>{policy.name}</strong> (<code>{policy.id}</code>)</p>
      <p>{t(topology.inventory?.firewallPolicyAttachments?.some(entry => entry.policyId === policy.id)
        ? 'Changes affect every Firewall attached to this policy.' : 'This policy is unattached. Editing it does not change any Firewall attachment.')}</p>
      <button type="button" onClick={() => {
        const id = `firewall-policy-${crypto.randomUUID()}`
        const baseName = t('Copy of {0}', policy.name).slice(0, 110)
        let name = baseName, suffix = 2
        while (policies.some(entry => entry.name === name)) name = `${baseName} (${suffix++})`
        if (change(draft => Object.assign(draft, cloneFirewallPolicy(draft, policy.id, id, name)))) select(id)
      }}>{t('Clone policy')}</button>
      <p>{t('Cloning copies saved settings into an independent, unattached policy. Resource references and unknown controls are preserved; attachment compatibility is checked separately.')}</p>
      {attached?.id === policy.id ? <>
        <p>{t('Detach keeps the policy and its rules for later reuse, but removes its application and packet assessment binding from this Firewall.')}</p>
        <button type="button" onClick={() => {
          if (change(draft => Object.assign(draft, detachFirewallPolicy(draft, applianceId)))) select('')
        }}>{t('Detach policy')}</button>
      </> : <button type="button" onClick={() => change(draft => Object.assign(draft, attachFirewallPolicy(draft, applianceId, policy.id)))}>
        {t('Attach selected policy')}
      </button>}
      <form data-testid="firewall-policy-settings" key={JSON.stringify([policy, topology.inventory?.publicIps])} onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        update((next, draft) => {
          next.name = String(data.get('name'))
          next.sku = data.get('sku') === 'Premium' ? 'Premium' : 'Standard'
          next.configuration = data.has('complete') ? 'complete' : 'unknown'
          next.parentPolicy = data.has('parentNone') ? 'none' : 'unknown'
          next.threatIntelligence = data.get('threatMode') === 'off' ? 'off' : data.get('threatMode') === 'alert' ? 'alert' : data.get('threatMode') === 'deny' ? 'deny' : 'unknown'
          next.idps = data.get('idpsMode') === 'off' ? 'off' : data.get('idpsMode') === 'alert' ? 'alert' : data.get('idpsMode') === 'deny' ? 'deny' : 'unknown'
          next.tlsInspection = data.get('tlsMode') === 'off' ? 'off' : data.get('tlsMode') === 'enabled' ? 'enabled' : 'unknown'
          if (next.assessment || data.get('tiAllowlist') === 'none' || data.get('idpsBypass') === 'none') {
            next.assessment = { threatIntelligenceAllowlist: data.get('tiAllowlist') === 'none' ? 'none' : 'unknown',
              idpsBypass: data.get('idpsBypass') === 'none' ? 'none' : 'unknown' }
          }
          next.provisioningState = data.has('provisioned') ? 'succeeded' : 'unknown'
          next.explicitProxy = { enabled: data.has('explicit'), httpPort: Number(data.get('proxyPort')) }
          next.dnat = data.has('dnatKnown') ? next.collections.some(collection => collection.type === 'dnat' && collection.rules.length) ? 'declared' : 'none' : 'unknown'
          next.dnsProxy = { enabled: data.get('dnsEnabled') === 'enabled' ? true : data.get('dnsEnabled') === 'disabled' ? false : 'unknown',
            configuration: data.get('dnsConfiguration') === 'complete' ? 'complete' : 'unknown', servers: split(data.get('servers')) }
          const publicIps = draft.inventory!.publicIps
          const ids = split(data.get('addresses')).map((address, index) => {
            const existing = publicIps.find(ip => ip.address === address)
              ?? (address === '?' ? publicIps.find(ip => ip.id === next.snat.publicIpIds[index] && !ip.address) : undefined)
            if (existing) return existing.id
            const id = `pip-${crypto.randomUUID()}`
            publicIps.push({ id, name: `${next.name} public IP ${index + 1}`, sku: 'Standard', allocation: 'Static',
              ...(address === '?' ? {} : { address }) })
            return id
          })
          next.snat = { configuration: data.get('snatConfiguration') === 'complete' ? 'complete' : 'unknown',
            publicIpIds: ids, ...(split(data.get('ranges')).length ? { privateRanges: split(data.get('ranges')) } : {}),
            zoneRedundant: data.has('zoneRedundant') }
        })
      }}>
        <h4>{t('Policy settings')}</h4>
        <label>{t('Policy name')}<input name="name" required maxLength={120} defaultValue={policy.name} /></label>
        <label>{t('Firewall SKU')}<select name="sku" defaultValue={policy.sku}><option>Standard</option><option>Premium</option></select></label>
        <label><input name="complete" type="checkbox" defaultChecked={policy.configuration === 'complete'} />{t('Declare complete policy configuration')}</label>
        <label><input name="parentNone" type="checkbox" defaultChecked={policy.parentPolicy === 'none'} />{t('Declare no inherited policy')}</label>
        {([['threatMode', 'Threat intelligence mode', policy.threatIntelligence], ['idpsMode', 'IDPS mode', policy.idps]] as const).map(([name, label, value]) =>
          <label key={name}>{t(label)}<select name={name} defaultValue={value}>
            <option value="unknown">{t('unknown')}</option><option value="off">{t('off')}</option>
            <option value="alert">{t('alert')}</option><option value="deny">{t('deny')}</option>
          </select></label>)}
        <label>{t('TLS inspection mode')}<select name="tlsMode" defaultValue={policy.tlsInspection}>
          <option value="unknown">{t('unknown')}</option><option value="off">{t('off')}</option><option value="enabled">{t('Enabled')}</option>
        </select></label>
        <p>{t('TLS inspection and IDPS require Premium; threat intelligence supports Standard and Premium. TLS declarations require no CA or trust import. Actual inspection, trust and handshakes remain not assessed.')}</p>
        {([['tiAllowlist', 'Threat intelligence allowlist state', policy.assessment?.threatIntelligenceAllowlist],
          ['idpsBypass', 'IDPS bypass state', policy.assessment?.idpsBypass]] as const).map(([name, label, value]) =>
          <label key={name}>{t(label)}<select name={name} defaultValue={value ?? 'unknown'}>
            <option value="unknown">{t('Unknown or unsupported exclusions')}</option><option value="none">{t('Explicitly empty')}</option>
          </select></label>)}
        <label><input name="provisioned" type="checkbox" defaultChecked={policy.provisioningState === 'succeeded'} />{t('Declare successful service provisioning (unverified)')}</label>
        <label><input name="dnatKnown" type="checkbox" defaultChecked={policy.dnat !== 'unknown'} />{t('Declare DNAT collections complete')}</label>
        <label><input name="explicit" type="checkbox" defaultChecked={policy.explicitProxy.enabled} />{t('Enable explicit proxy in the declared policy')}</label>
        <label>{t('Firewall proxy port')}<input name="proxyPort" type="number" min={1} max={65535} required defaultValue={policy.explicitProxy.httpPort} /></label>
        <h4>{t('DNS proxy configuration')}</h4>
        <label>{t('DNS proxy state')}<select name="dnsEnabled" defaultValue={policy.dnsProxy.enabled === 'unknown' ? 'unknown' : policy.dnsProxy.enabled ? 'enabled' : 'disabled'}>
          <option value="unknown">{t('unknown')}</option><option value="enabled">{t('Enabled')}</option><option value="disabled">{t('Disabled')}</option>
        </select></label>
        <label>{t('DNS server configuration')}<select name="dnsConfiguration" defaultValue={policy.dnsProxy.configuration}>
          <option value="unknown">{t('unknown')}</option><option value="complete">{t('Declared')}</option>
        </select></label>
        <label>{t('DNS servers (comma-separated IPv4; blank uses Azure DNS)')}<input name="servers" defaultValue={policy.dnsProxy.servers.join(', ')} /></label>
        <p>{t('DNS proxy transport and upstream reachability are not assessed. Declared DNS bindings remain separate evidence.')}</p>
        <h4>{t('SNAT policy')}</h4>
        <label>{t('SNAT configuration')}<select name="snatConfiguration" defaultValue={policy.snat.configuration}>
          <option value="unknown">{t('unknown')}</option><option value="complete">{t('Declared')}</option>
        </select></label>
        <label>{t('Router public IPv4 pool (comma-separated; ? means unknown; blank means no declared pool)')}<input name="addresses"
          defaultValue={policy.snat.publicIpIds.map(id => topology.inventory?.publicIps.find(ip => ip.id === id)?.address ?? '?').join(', ')} /></label>
        <label>{t('Firewall private/shared SNAT exclusions')}<input name="ranges" defaultValue={policy.snat.privateRanges?.join(', ') ?? ''} placeholder="IANAPrivateRanges" /></label>
        <label><input name="zoneRedundant" type="checkbox" defaultChecked={policy.snat.zoneRedundant} />{t('Zone-redundant Firewall (not supported with Standard NAT Gateway)')}</label>
        <p>{t('Network-rule private ranges do not disable application-proxy source translation.')}</p>
        <button type="submit">{t('Save policy settings')}</button>
      </form>
      <FirewallFilterCollectionEditor premium={policy.sku === 'Premium'} collections={policy.collections.filter(collection => collection.type !== 'dnat')}
        defaultGroup={policy.collections[0]} nextPriority={Math.min(65000, Math.max(0, ...policy.collections.map(collection => collection.priority)) + 100)}
        save={collections => update(next => { next.collections = [...next.collections.filter(collection => collection.type === 'dnat'), ...collections] })} />
      <FirewallDnatCollectionEditor topology={topology} policy={policy} applianceId={applianceId} change={change} />
      <FirewallDnsBindingEditor topology={topology} bindings={policy.dnsBindings}
        save={bindings => update(next => { next.dnsBindings = bindings })} />
    </div>}
  </section>
}
