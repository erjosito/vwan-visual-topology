import { useState } from 'react'
import { t } from './i18n'
import './application-messages-ja'
import { sameInventoryOwner, type InventoryOwner, type InventoryTopology } from './inventory'
import { packetEndpointOptions } from './packet-flow'
import type { HttpFrontend, HttpPathMap, HttpProxyConfiguration } from './application'

function PathMapEditor({ config, endpoints, defaultPoolId }: {
  config?: HttpPathMap; endpoints: ReturnType<typeof packetEndpointOptions>; defaultPoolId: string
}) {
  const [enabled, setEnabled] = useState(!!config)
  const [backends, setBackends] = useState(() => (config?.backends ?? []).map((backend) => ({ key: crypto.randomUUID(), ...backend })))
  const [rules, setRules] = useState(() => (config?.rules ?? []).map((rule) => ({ key: crypto.randomUUID(), ...rule })))
  return <details>
    <summary>{t('Ordered URL-path routing')}</summary>
    <p>{t('First matching rule wins in array order, not longest prefix or outer rule priority. Use exact ASCII paths or a terminal *. Supply only the absolute path, without query or fragment; the complete request path is unchanged. No rewrites, redirects or WAF inspection.')}</p>
    <label><input name="pathMapEnabled" type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />{t('Enable ordered path map')}</label>
    {enabled && <>
      <label>{t('Original path map ID')}<input name="pathMapId" required maxLength={120} defaultValue={config?.id ?? `path-map-${crypto.randomUUID()}`} /></label>
      <p>{t('Default backend pool')}: <code>{defaultPoolId}</code>. {t('The main backend fields define the default. Unknown or unhealthy selected backends never fall through.')}</p>
      {backends.map((backend) => <fieldset key={backend.key} data-http-path-backend={backend.key}>
        <legend>{t('Additional original backend')}</legend>
        <label>{t('Original backend pool ID')}<input name={`${backend.key}-id`} required maxLength={120} value={backend.poolId}
          onChange={(event) => setBackends(backends.map((entry) => entry.key === backend.key ? { ...entry, poolId: event.target.value } : entry))} /></label>
        <label>{t('Original backend endpoint')}<select name={`${backend.key}-endpoint`} aria-label={t('Original backend endpoint')} required defaultValue={endpoints.find((entry) => entry.ref.workloadId === backend.backend.workloadId
          && entry.ref.nicId === backend.backend.nicId && entry.ref.ipConfigurationId === backend.backend.ipConfigurationId)?.key ?? ''}>
          <option value="">{t('Select original endpoint')}</option>
          {endpoints.map((endpoint) => <option key={endpoint.key} value={endpoint.key}>{endpoint.label}</option>)}
        </select></label>
        <label>{t('Backend HTTP scheme')}<select name={`${backend.key}-scheme`} aria-label={t('Backend HTTP scheme')} defaultValue={backend.backendScheme}><option value="http">HTTP</option><option value="https">HTTPS</option></select></label>
        <label>{t('Backend HTTP port')}<input name={`${backend.key}-port`} type="number" min={1} max={65535} required defaultValue={backend.backendPort} /></label>
        <label>{t('Declared HTTP backend health')}<select name={`${backend.key}-health`} aria-label={t('Declared HTTP backend health')} defaultValue={backend.declaredHealth}>
          {(['unknown', 'healthy', 'unhealthy'] as const).map((state) => <option key={state} value={state}>{t(state)}</option>)}
        </select></label>
        <button type="button" onClick={() => setBackends(backends.filter((entry) => entry.key !== backend.key))}>{t('Remove additional backend')}</button>
      </fieldset>)}
      <button type="button" disabled={backends.length >= 32 || !endpoints.length} onClick={() => setBackends([...backends, {
        key: crypto.randomUUID(), poolId: `pool-${crypto.randomUUID()}`, backend: endpoints[0].ref,
        backendScheme: 'http', backendPort: 80, declaredHealth: 'unknown',
      }])}>{t('Add original backend')}</button>
      <p>{t('At most 32 additional backends and 32 ordered rules; 16 patterns per rule, one per line. Pool references and original IDs are validated when saving.')}</p>
      {rules.map((rule, index) => <fieldset key={rule.key} data-http-path-rule={rule.key}>
        <legend>{t('Ordered path rule')} {index + 1}</legend>
        <label>{t('Original path rule ID')}<input name={`${rule.key}-id`} required maxLength={120} defaultValue={rule.id} /></label>
        <label>{t('Path patterns (one per line)')}<textarea name={`${rule.key}-paths`} aria-label={t('Path patterns (one per line)')} required defaultValue={rule.paths.join('\n')} /></label>
        <label>{t('Selected original pool ID')}<input name={`${rule.key}-pool`} required maxLength={120} defaultValue={rule.poolId} list="http-path-pools" /></label>
        <button type="button" aria-label={`${t('Move path rule up')} ${index + 1}`} disabled={index === 0} onClick={() => setRules((current) => {
          const next = [...current]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next
        })}>{t('Move up')}</button>
        <button type="button" aria-label={`${t('Move path rule down')} ${index + 1}`} disabled={index === rules.length - 1} onClick={() => setRules((current) => {
          const next = [...current]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next
        })}>{t('Move down')}</button>
        <button type="button" onClick={() => setRules(rules.filter((entry) => entry.key !== rule.key))}>{t('Remove path rule')}</button>
      </fieldset>)}
      <datalist id="http-path-pools"><option value={defaultPoolId} />{backends.map((backend) => <option key={backend.key} value={backend.poolId} />)}</datalist>
      <button type="button" disabled={rules.length >= 32} onClick={() => setRules([...rules, {
        key: crypto.randomUUID(), id: `path-rule-${crypto.randomUUID()}`, paths: ['/'], poolId: defaultPoolId,
      }])}>{t('Add path rule')}</button>
    </>}
  </details>
}

export function HttpProxyEditor({ topology, owner, change }: {
  topology: InventoryTopology; owner: InventoryOwner; change: (update: (draft: InventoryTopology) => void) => boolean
}) {
  const [selectedId, select] = useState('')
  const [newPoolId] = useState(() => `pool-${crypto.randomUUID()}`)
  const [error, setError] = useState(false)
  if (topology.version !== 2 || owner.kind !== 'vnet') return null
  const services = (topology.application?.services ?? []).filter((service) => service.kind === 'application-gateway' && service.owner && sameInventoryOwner(service.owner, owner))
  const selected = services.find((service) => service.id === selectedId), config = selected?.httpProxy
  const subnets = topology.vnets.find((vnet) => vnet.id === owner.id)!.subnets
  const endpoints = packetEndpointOptions(topology, t('Address unknown'))
  const publicIps = topology.inventory?.publicIps ?? []
  const privateFrontend = config?.frontends.find((entry) => entry.kind === 'private')
  const publicFrontend = config?.frontends.find((entry) => entry.kind === 'public')
  const selectedBackend = config && endpoints.find((entry) => entry.ref.workloadId === config.backend.workloadId
    && entry.ref.nicId === config.backend.nicId && entry.ref.ipConfigurationId === config.backend.ipConfigurationId)
  return <details data-testid="http-proxy-editor">
    <summary>{t('Application Gateway basic HTTP(S) proxy')}</summary>
    <p>{t('Declare original HTTP(S) identities and provisioned deployment capability. No live TLS, WAF inspection, health or availability is verified. Public frontends require an existing public IP inventory reference.')}</p>
    <label>{t('Original HTTP gateway')}<select aria-label={t('Original HTTP gateway')} value={selected?.id ?? ''} onChange={(event) => select(event.target.value)}>
      <option value="">{t('New original gateway')}</option>
      {services.map((service) => <option key={service.id} value={service.id}>{service.name} ({service.id})</option>)}
    </select></label>
    <form key={JSON.stringify([selected, selectedId])} data-testid="http-proxy-form" onSubmit={(event) => {
      event.preventDefault()
      const form = event.currentTarget, data = new FormData(form), backend = endpoints.find((entry) => entry.key === data.get('backend'))
      if (!backend) return
      const id = selected?.id ?? `appgw-${crypto.randomUUID()}`
      const pathMap: HttpPathMap | undefined = data.get('pathMapEnabled') === 'on' ? {
        id: String(data.get('pathMapId')),
        backends: Array.from(form.querySelectorAll<HTMLElement>('[data-http-path-backend]')).map((row) => {
          const key = row.dataset.httpPathBackend!, endpoint = endpoints.find((entry) => entry.key === data.get(`${key}-endpoint`))!
          return { poolId: String(data.get(`${key}-id`)), backend: { workloadId: endpoint.ref.workloadId, nicId: endpoint.ref.nicId, ipConfigurationId: endpoint.ref.ipConfigurationId },
            backendScheme: data.get(`${key}-scheme`) === 'https' ? 'https' : 'http',
            backendPort: Number(data.get(`${key}-port`)), declaredHealth: String(data.get(`${key}-health`)) as HttpProxyConfiguration['declaredHealth'] }
        }),
        rules: Array.from(form.querySelectorAll<HTMLElement>('[data-http-path-rule]')).map((row) => {
          const key = row.dataset.httpPathRule!
          return { id: String(data.get(`${key}-id`)), paths: String(data.get(`${key}-paths`)).split(/\r?\n/), poolId: String(data.get(`${key}-pool`)) }
        }),
      } : undefined
      const saved = change((draft) => {
        const application = draft.application ??= { version: 1, services: [], dnsProfiles: [] }
        let service = application.services.find((service) => service.id === id)
        if (!service) { service = { id, name: String(data.get('name')), kind: 'application-gateway', owner, references: [], unsupportedFeatures: [] }; application.services.push(service) }
        service.name = String(data.get('name'))
        const subnetId = String(data.get('subnet')), instanceAddress = String(data.get('instance')).trim(), host = String(data.get('host')).trim().toLowerCase()
        const frontends: HttpFrontend[] = []
        if (data.get('private') === 'on') {
          const address = String(data.get('privateAddress')).trim()
          frontends.push({ id: privateFrontend?.id ?? `frontend-${crypto.randomUUID()}`, kind: 'private', ...(address ? { address } : {}) })
        }
        if (data.get('public') === 'on') frontends.push({ id: publicFrontend?.id ?? `frontend-${crypto.randomUUID()}`, kind: 'public', publicIpId: String(data.get('publicIp')) })
        const listenerFrontend = frontends.find((entry) => entry.kind === data.get('listenerFrontend'))
        service.httpProxy = {
          sku: String(data.get('sku')) as HttpProxyConfiguration['sku'], deployment: String(data.get('deployment')) as HttpProxyConfiguration['deployment'],
          subnetId, ...(instanceAddress ? { instanceAddress } : {}), frontends,
          listener: { id: config?.listener.id ?? `listener-${crypto.randomUUID()}`, frontendId: listenerFrontend?.id ?? '',
            scheme: data.get('scheme') === 'http' ? 'http' : 'https', port: Number(data.get('port')), ...(host ? { host } : {}) },
          ruleId: config?.ruleId ?? `rule-${crypto.randomUUID()}`, rulePriority: Number(data.get('priority')), poolId: config?.poolId ?? newPoolId,
          backend: { workloadId: backend.ref.workloadId, nicId: backend.ref.nicId, ipConfigurationId: backend.ref.ipConfigurationId },
          backendScheme: data.get('backendScheme') === 'https' ? 'https' : 'http', backendPort: Number(data.get('backendPort')),
          declaredHealth: String(data.get('health')) as HttpProxyConfiguration['declaredHealth'],
          provisioningState: data.get('provisioned') === 'on' ? 'succeeded' : 'unknown', waf: data.get('waf') === 'disabled' ? 'disabled' : 'unknown',
          ...(pathMap ? { pathMap } : {}),
        }
        service.references = service.references.filter((ref) => {
          if (ref.kind === 'subnet' && sameInventoryOwner(ref.owner, owner) && ref.id === config?.subnetId
            && ref.id !== subnetId && ref.id !== service.tcpProxy?.subnetId) return false
          return ref.kind !== 'public-ip' || !config?.frontends.some((entry) => entry.kind === 'public' && entry.publicIpId === ref.id)
            || frontends.some((entry) => entry.kind === 'public' && entry.publicIpId === ref.id)
        })
        if (!service.references.some((ref) => ref.kind === 'subnet' && sameInventoryOwner(ref.owner, owner) && ref.id === subnetId)) service.references.push({ kind: 'subnet', owner, id: subnetId })
        for (const frontend of frontends) if (frontend.kind === 'public' && !service.references.some((ref) => ref.kind === 'public-ip' && ref.id === frontend.publicIpId)) service.references.push({ kind: 'public-ip', id: frontend.publicIpId })
      })
      setError(!saved)
      if (saved) select(id)
    }}>
      <label>{t('HTTP gateway name')}<input name="name" required maxLength={120} defaultValue={selected?.name} /></label>
      <label>{t('Gateway SKU')}<select name="sku" aria-label={t('Gateway SKU')} defaultValue={config?.sku ?? 'Standard_v2'}><option>Standard_v2</option><option>WAF_v2</option></select></label>
      <label>{t('Provisioned deployment capability')}<select name="deployment" aria-label={t('Provisioned deployment capability')} defaultValue={config?.deployment ?? 'unknown'}>
        {(['unknown', 'traditional', 'enhanced'] as const).map((value) => <option key={value} value={value}>{t(value)}</option>)}
      </select></label>
      <label>{t('Dedicated gateway subnet')}<select name="subnet" aria-label={t('Dedicated gateway subnet')} defaultValue={config?.subnetId}>{subnets.map((subnet) => <option key={subnet.id} value={subnet.id}>{subnet.name} · {subnet.prefix}</option>)}</select></label>
      <label>{t('Serving instance IPv4 (blank means unknown)')}<input name="instance" defaultValue={config?.instanceAddress} /></label>
      <label><input name="private" type="checkbox" defaultChecked={!config || !!privateFrontend} />{t('Declare private HTTP frontend')}</label>
      <label>{t('Private frontend IPv4 (blank means unknown)')}<input name="privateAddress" defaultValue={privateFrontend?.address} /></label>
      <label><input name="public" type="checkbox" defaultChecked={!!publicFrontend} disabled={!publicIps.length} />{t('Declare public HTTP frontend')}</label>
      <label>{t('Original public IP reference')}<select name="publicIp" aria-label={t('Original public IP reference')} defaultValue={publicFrontend?.publicIpId}>
        {publicIps.map((ip) => <option key={ip.id} value={ip.id}>{ip.name} ({ip.id}) · {ip.address ?? t('Address unknown')}</option>)}
      </select></label>
      <label>{t('Listener frontend kind')}<select name="listenerFrontend" aria-label={t('Listener frontend kind')} defaultValue={config?.frontends.find((entry) => entry.id === config.listener.frontendId)?.kind ?? 'private'}>
        <option value="private">{t('private')}</option><option value="public">{t('public')}</option>
      </select></label>
      <label>{t('Listener HTTP scheme')}<select name="scheme" aria-label={t('Listener HTTP scheme')} defaultValue={config?.listener.scheme ?? 'https'}><option value="https">HTTPS</option><option value="http">HTTP</option></select></label>
      <label>{t('HTTP listener port')}<input name="port" type="number" min={1} max={65535} required defaultValue={config?.listener.port ?? 443} /></label>
      <label>{t('Exact listener hostname (optional)')}<input name="host" maxLength={253} defaultValue={config?.listener.host} /></label>
      <label>{t('Original rule priority')}<input name="priority" type="number" min={1} max={20000} required defaultValue={config?.rulePriority ?? 100} /></label>
      <label>{t('Original HTTP backend')}<select name="backend" aria-label={t('Original HTTP backend')} required defaultValue={selectedBackend?.key}>{endpoints.map((endpoint) => <option key={endpoint.key} value={endpoint.key}>{endpoint.label}</option>)}</select></label>
      <label>{t('Backend HTTP scheme')}<select name="backendScheme" aria-label={t('Backend HTTP scheme')} defaultValue={config?.backendScheme ?? 'http'}><option value="http">HTTP</option><option value="https">HTTPS</option></select></label>
      <label>{t('Backend HTTP port')}<input name="backendPort" type="number" min={1} max={65535} required defaultValue={config?.backendPort ?? 80} /></label>
      <label>{t('Declared HTTP backend health')}<select name="health" aria-label={t('Declared HTTP backend health')} defaultValue={config?.declaredHealth ?? 'unknown'}>
        {(['unknown', 'healthy', 'unhealthy'] as const).map((state) => <option key={state} value={state}>{t(state)}</option>)}
      </select></label>
      <label><input name="provisioned" type="checkbox" defaultChecked={config?.provisioningState === 'succeeded'} />{t('Declare successful service provisioning (unverified)')}</label>
      <label>{t('WAF policy state (unknown cannot qualify WAF_v2)')}<select name="waf" aria-label={t('WAF policy state (unknown cannot qualify WAF_v2)')} defaultValue={config?.waf ?? 'unknown'}>
        <option value="unknown">{t('unknown')}</option><option value="disabled">{t('disabled')}</option>
      </select></label>
      <PathMapEditor config={config?.pathMap} endpoints={endpoints} defaultPoolId={config?.poolId ?? newPoolId} />
      <button type="submit" disabled={!endpoints.length || !subnets.length}>{t('Save original HTTP proxy')}</button>
      {error && <p role="alert">{t('HTTP proxy was not saved. Check original IDs, pool and endpoint references, path patterns and bounds.')}</p>}
    </form>
    {config && <button type="button" onClick={() => change((draft) => { delete draft.application!.services.find((service) => service.id === selected!.id)!.httpProxy })}>{t('Remove HTTP provider configuration')}</button>}
  </details>
}
