import { useEffect, useId, useRef, useState } from 'react'
import { applicationDecisionLabels, applicationOffline, applicationUnavailable, validateApplicationRequest } from './application'
import type { ApplicationReference, ApplicationRequest, ApplicationResult } from './application'
import type { InventoryOwner } from './inventory'
import type { AzNetTopology } from './azure-net/model'
import { sameInventoryOwner } from './inventory'
import { packetEndpointOptions, packetStepBeforeUncertainty } from './packet-flow'
import { runBrowserSimulation } from './platform/browser'
import { createPlatformRequest } from './platform/request'
import { t } from './i18n'
import { assessmentStatusDescriptions } from './status-descriptions'
import { FlowPath, FlowPathEvidence, FlowPathHop, FlowPathLane } from './FlowPath'
import type { FiveTuple } from './packet-flow'
import type { NsgCheck, TupleUncertainty } from './packet-security'
import './application-messages-ja'
import { resolveFirewallPolicyTopology } from './firewall-policy'
import { FirewallPolicyMatch } from './FirewallPolicyMatch'
import { FirewallControlAssessment, FirewallControlScenario } from './FirewallControlAssessment'
import { firewallControlSubject } from './application-firewall-controls'
import { validateFirewallControlEvidence } from './firewall-control-assessment'

export function ApplicationFlowPanel({ topology, owner, result, onResult, serviceId, onServiceChange, kind, onKindChange }: {
  topology: AzNetTopology
  owner: InventoryOwner
  result?: ApplicationResult
  onResult: (result: ApplicationResult | undefined) => void
  serviceId: string
  onServiceChange: (id: string) => void
  kind: ApplicationRequest['kind']
  onKindChange: (kind: ApplicationRequest['kind']) => void
}) {
  const [proxyMode, setProxyMode] = useState<'explicit' | 'transparent'>('explicit')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const controlId = useId()
  const job = useRef<AbortController | null>(null)
  const invalidate = () => { job.current?.abort(); job.current = null; setRunning(false); setError(''); onResult(undefined) }
  const sources = packetEndpointOptions(topology, t('Address unknown'))
  const resolved = resolveFirewallPolicyTopology(topology)
  const services = (resolved.application?.services ?? []).filter((service) => !service.owner || sameInventoryOwner(service.owner, owner))
  const profiles = resolved.application?.dnsProfiles ?? []
  const applianceKinds = new Map(topology.vnets.flatMap((vnet) => vnet.appliances.map(({ id, kind }) => [id, kind] as const)))
  const selectedService = services.find((service) => service.id === serviceId) ?? services[0]
  const isApplicationGateway = kind === 'http' && selectedService?.kind === 'application-gateway'
  const title = isApplicationGateway ? 'Application Gateway HTTP(S) flow' : 'Application and DNS testing'
  const frontends = selectedService?.httpProxy?.frontends ?? []
  const ingressIds = new Set((resolved.inventory?.routerDnatPolicies ?? []).filter((policy) => policy.kind === 'firewall-dnat').flatMap((policy) => policy.publicIpIds))
  const ingressIps = (topology.inventory?.publicIps ?? []).filter((ip) => ingressIds.has(ip.id))
  useEffect(() => () => { job.current?.abort(); job.current = null }, [])
  if (!resolved.application) return null
  const originalId = (ref: ApplicationReference) => ref.kind === 'external' ? ref.address : ref.kind === 'site' ? `${ref.id} / ${ref.address}` : ref.kind === 'workload'
    ? `${ref.workloadId} / ${ref.nicId} / ${ref.ipConfigurationId}`
    : ref.kind === 'load-balancer-frontend' || ref.kind === 'load-balancer-pool' ? `${ref.loadBalancerId} / ${ref.id}` : ref.id
  return <section className="packet-panel" aria-label={t(title)} data-testid="application-flow-panel">
    <h3>{t(title)}</h3>
    {!services.some((service) => service.tcpProxy || service.httpProxy || service.firewallProxy) && <p>{t(applicationUnavailable)}</p>}<p>{t(applicationOffline)}</p>
    <p>{t(isApplicationGateway
      ? 'Application Gateway accepts the client connection on a listener and opens a separate connection to a backend pool member. Each connection and its return path are evaluated independently.'
      : 'HTTP(S), TCP and DNS tests evaluate different operations. Unsupported operations remain not assessed.')}</p>
    <ul>{[...services, ...profiles].map((entry) => <li key={entry.id}>
      <strong>{entry.name}</strong>{' · '}<code>{entry.id}</code>{' · '}{t('firewallProxy' in entry && entry.firewallProxy ? 'Declared Firewall proxy provider'
        : 'httpProxy' in entry && entry.httpProxy ? 'HTTP(S) listeners and backend pools'
        : 'tcpProxy' in entry && entry.tcpProxy ? 'Declared private TCP provider' : 'Provider unavailable')}
      {entry.unsupportedFeatures.length > 0 && <p>{t('Unsupported declarations')}: {entry.unsupportedFeatures.join(', ')}</p>}
    </li>)}</ul>
    <form onChange={invalidate} onSubmit={async (event) => {
      event.preventDefault()
      job.current?.abort()
      const controller = new AbortController()
      job.current = controller
      const form = new FormData(event.currentTarget)
      const sourceKey = String(form.get('source'))
      const source = sources.find((entry) => entry.key === sourceKey)?.ref
        ?? { kind: 'external' as const, address: String(form.get('address')) }
      const application: ApplicationRequest = kind === 'tcp'
        ? { version: 1, kind, serviceId: String(form.get('service')), client: source, sourcePort: Number(form.get('sourcePort')), port: Number(form.get('port')) }
        : kind === 'firewall-proxy'
        ? { version: 1, kind, serviceId: String(form.get('service')), client: source,
          sourcePort: Number(form.get('sourcePort')), scheme: form.get('scheme') === 'http' ? 'http' : 'https',
          host: String(form.get('host')), port: Number(form.get('port')),
          ...(proxyMode === 'explicit' ? { mode: 'explicit', proxyPort: Number(form.get('proxyPort')) }
            : { mode: 'transparent', destinationAddress: String(form.get('destinationAddress')) }) }
        : kind === 'http'
        ? { version: 1, kind, serviceId: String(form.get('service')), client: source, scheme: String(form.get('scheme')) as 'http' | 'https',
          host: String(form.get('host')), port: Number(form.get('port')), path: String(form.get('path')), sourcePort: Number(form.get('sourcePort')),
          ...(form.get('frontend') ? { frontendId: String(form.get('frontend')) } : {}),
          ...(form.get('ingress') ? { ingressPublicIpId: String(form.get('ingress')) } : {}) }
        : { version: 1, kind, profileId: String(form.get('profile')), resolver: source, name: String(form.get('name')),
          evaluatedAt: String(form.get('time')), cache: 'fresh' }
      setRunning(true); setError(''); onResult(undefined)
      try {
        if (application.kind === 'firewall-proxy' && form.get('controlEvidence')) {
          application.controlEvidence = validateFirewallControlEvidence(JSON.parse(String(form.get('controlEvidence'))))
        }
        const response = await runBrowserSimulation(createPlatformRequest({
          contractVersion: 2, operation: 'application', application,
          document: { mode: 'full', topology },
        }), controller.signal)
        if (job.current !== controller) return
        if (response.errors.length) setError('The request could not be assessed. Check the original identities, hostname, path and explicit evaluation time.')
        else onResult(response.application)
      } catch {
        if (job.current === controller) setError('The request could not be assessed. Check the original identities, hostname, path and explicit evaluation time.')
      } finally {
        if (job.current === controller) { job.current = null; setRunning(false) }
      }
    }}>
      <label htmlFor={`${controlId}-operation`}>{t('Application operation')}</label><select id={`${controlId}-operation`} value={kind} onChange={(event) => onKindChange(event.target.value as ApplicationRequest['kind'])}>
        <option value="http">{t('HTTP(S) request')}</option><option value="dns">{t('DNS answer selection')}</option>
        <option value="tcp">{t('TCP proxy connections')}</option>
        <option value="firewall-proxy">{t('Firewall application proxy')}</option>
      </select>
      <label htmlFor={`${controlId}-source`}>{t(kind === 'dns' ? 'DNS resolver' : 'Client')}</label><select id={`${controlId}-source`} name="source">
        <option value="external">{t('Explicit external IPv4')}</option>
        {sources.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
      </select>
      <label>{t('External IPv4 address')}<input name="address" defaultValue="198.51.100.10" maxLength={15} /></label>
      {kind !== 'dns' ? <>
        <label htmlFor={`${controlId}-service`}>{t('Application service')}</label><select id={`${controlId}-service`} name="service" required value={selectedService?.id ?? ''} onChange={(event) => onServiceChange(event.target.value)}>{services.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.id})</option>)}</select>
        {kind === 'http' && <>
          <label>{t('Frontend IP address')}<select name="frontend" aria-label={t('Frontend IP address')} key={selectedService?.id}>
            <option value="">{t('Automatic (single frontend only)')}</option>
            {frontends.map((frontend) => <option key={frontend.id} value={frontend.id}>{frontend.id} · {t(frontend.kind)} · {frontend.kind === 'private'
              ? frontend.address ?? t('Address unknown') : `${frontend.publicIpId} (${topology.inventory?.publicIps.find((ip) => ip.id === frontend.publicIpId)?.address ?? t('Address unknown')})`}</option>)}
          </select></label>
          {ingressIps.length > 0 && <>
          <label>{t('Azure Firewall public IP (DNAT)')}<select name="ingress" aria-label={t('Azure Firewall public IP (DNAT)')}><option value="">{t('Connect directly to the Application Gateway frontend')}</option>
            {ingressIps.map((ip) => <option key={ip.id} value={ip.id}>{ip.name} ({ip.id}) · {ip.address ?? t('Address unknown')}</option>)}
          </select></label>
          <p>{t('Optional Azure Firewall in front of Application Gateway. If selected, Azure Firewall performs DNAT to the listener; Application Gateway still uses separate client and backend connections.')}</p>
          </>}
        </>}
        {kind === 'firewall-proxy' && <label>{t('Firewall proxy mode')}<select aria-label={t('Firewall proxy mode')} value={proxyMode}
          onChange={(event) => setProxyMode(event.target.value === 'transparent' ? 'transparent' : 'explicit')}>
          <option value="explicit">{t('Explicit HTTP/HTTPS CONNECT')}</option><option value="transparent">{t('Transparent application rule')}</option>
        </select></label>}
        {kind === 'http' || kind === 'firewall-proxy' ? <>
        <label htmlFor={`${controlId}-scheme`}>{t('Request scheme')}</label><select id={`${controlId}-scheme`} name="scheme"><option value="https">HTTPS</option><option value="http">HTTP</option></select>
        <label>{t(kind === 'firewall-proxy' && proxyMode === 'transparent' ? 'HTTP Host or HTTPS SNI' : 'Request host')}<input name="host" required maxLength={253} defaultValue="app.example.test" /></label>
        <label>{t('Request port')}<input name="port" type="number" min={1} max={65535} required defaultValue={443} /></label>
        {kind === 'http' ? <>
          <label key="http-path">{t('Absolute request path')}<input name="path" required maxLength={2048} defaultValue="/" /></label>
          <label key="http-source-port">{t('TCP source port')}<input name="sourcePort" type="number" min={1} max={65535} required defaultValue={49152} /></label>
        </> : <>
          <label key="firewall-source-port">{t('TCP source port')}<input name="sourcePort" type="number" min={1} max={65535} required defaultValue={49152} /></label>
          {proxyMode === 'explicit' ? <label key="explicit-proxy-port">{t('Firewall proxy port')}<input name="proxyPort" type="number" min={1} max={65535} required defaultValue={3128} /></label>
            : <label key="transparent-destination">{t('Original destination IPv4')}<input name="destinationAddress" required maxLength={15} defaultValue="10.93.1.4" /></label>}
        </>}
        </> : <>
          <label key="tcp-source-port">{t('TCP source port')}<input name="sourcePort" type="number" min={1} max={65535} required defaultValue={49152} /></label>
          <label key="tcp-listener-port">{t('TCP listener port')}<input name="port" type="number" min={1} max={65535} required defaultValue={1433} /></label>
        </>}
      </> : <>
        <label htmlFor={`${controlId}-profile`}>{t('Original DNS profile')}</label><select id={`${controlId}-profile`} name="profile" required>{profiles.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.id})</option>)}</select>
        <label>{t('DNS query name')}<input name="name" required maxLength={253} defaultValue="app.example.test" /></label>
        <label>{t('Evaluation time (UTC)')}<input name="time" required maxLength={24} placeholder="2026-11-16T00:00:00.000Z" /></label>
        <p>{t('Fresh resolver only; no cached answer or failover timing is inferred.')}</p>
      </>}
      {kind === 'firewall-proxy' && selectedService && <FirewallControlScenario invalidate={invalidate} bindSubject={form => {
        const request = validateApplicationRequest({ version: 1, kind: 'firewall-proxy', serviceId: String(form.get('service')),
          client: sources.find(entry => entry.key === String(form.get('source')))?.ref ?? { kind: 'external', address: String(form.get('address')) },
          sourcePort: Number(form.get('sourcePort')), scheme: String(form.get('scheme')), host: String(form.get('host')), port: Number(form.get('port')),
          ...(proxyMode === 'explicit' ? { mode: proxyMode, proxyPort: Number(form.get('proxyPort')) }
            : { mode: proxyMode, destinationAddress: String(form.get('destinationAddress')) }) })
        return request.kind === 'firewall-proxy' ? firewallControlSubject(resolved, request, selectedService) : null
      }} />}
      <button type="submit" disabled={running || (kind !== 'dns' ? !services.length : !profiles.length)}>{t('Test application flow')}</button>
      {running && <button type="button" onClick={() => { job.current?.abort(); job.current = null; setRunning(false); onResult(undefined); setError('Application inspection cancelled; no decisions are verified.') }}>{t('Cancel application inspection')}</button>}
    </form>
    {error && <p role="alert">{t(error)}</p>}
    {result && <div role="status" data-testid="application-decisions">
      <h4>{t('Configuration')}: <span tabIndex={0} title={t(assessmentStatusDescriptions[result.configuration])}
        aria-description={t(assessmentStatusDescriptions[result.configuration])}>{t(result.configuration)}</span> · {t('Application availability')}: <span tabIndex={0}
        title={t(assessmentStatusDescriptions['not-assessed'])} aria-description={t(assessmentStatusDescriptions['not-assessed'])}>{t('not-assessed')}</span></h4>
      <p>{t('Selected application references highlight original subnet and workload cards, not additional routers or guaranteed network legs.')}</p>
      {result.firewallControls && <FirewallControlAssessment result={result.firewallControls} />}
      {result.http && <section aria-label={t('HTTP metadata (not transport)')} data-testid="application-http-metadata">
        <h4>{t('HTTP metadata (not transport)')}</h4>
        <p>{t('Unchanged request path')}: <code>{result.http.path}</code></p>
        <p>{t('Independent backend HTTP target')}: <code>{result.http.backendScheme.toUpperCase()}:{result.http.backendPort}</code></p>
        <p>{t('Appended X-Forwarded-For (metadata only)')}: <code>{result.http.appendedXForwardedFor}</code></p>
        {result.http.transportPeerUncertainty?.map((reason) => <p key={reason}>{t('Transport peer uncertainty')}: <code>{reason}</code></p>)}
      </section>}
      <ol>{result.decisions.map((decision) => <li key={decision.id}>
        <strong>{t(applicationDecisionLabels[decision.kind])}</strong>: <span tabIndex={0} title={t(assessmentStatusDescriptions[decision.outcome])}
          aria-description={t(assessmentStatusDescriptions[decision.outcome])}>{t(decision.outcome)}</span>
        {decision.reasons.map((reason) => <p key={reason}>{t(reason)}</p>)}
        {(decision.kind === 'firewall-policy' || decision.kind === 'firewall-stage') && <FirewallPolicyMatch match={decision.evidence} />}
        {decision.kind === 'firewall-stage' && decision.evidence.tlsInspection && <section data-testid="application-declared-tls">
          <p>{t('TLS inspection: declared, not executed')}</p>
          <p>{t('Certificate trust, handshake and inspection outcome: not assessed')}</p>
        </section>}
        {decision.kind === 'request-route' && decision.evidence.pathMapId && <section data-testid="application-path-selection" aria-label={t('Ordered URL-path selection')}>
          <h4>{t('Ordered URL-path selection')}</h4>
          <p>{t('Original path map ID')}: <code>{decision.evidence.pathMapId}</code></p>
          <p>{t('Selected original path rule')}: <code>{decision.evidence.pathRuleId ?? t(decision.evidence.selection === 'default' ? 'Default backend pool' : 'Not selected')}</code></p>
          <p>{t('Selected original pool ID')}: <code>{decision.evidence.poolId ?? t('Not selected')}</code></p>
          <p>{t('Matched path pattern')}: <code>{decision.evidence.matchedPattern ?? t('Not selected')}</code></p>
          <p>{t('Path used for matching')}: <code>{decision.evidence.matchPath ?? t('Not selected')}</code></p>
        </section>}
        <ul>{decision.references.map((ref, index) => <li key={index}><code>{originalId(ref)}</code></li>)}</ul>
      </li>)}</ol>
      {!!result.connections?.length && <FlowPath>{result.connections.map((connection) => <section key={connection.id}
        style={{ gridColumn: '1 / -1' }} aria-label={t(connection.id)} data-testid={`application-connection-${connection.id}`}>
        <h4>{t(connection.id)}</h4>
        <p>{t('Separate TCP connection; conditional response only, not a NAT inverse or live session.')}</p>
        <div className="packet-flow-lanes">{[connection.forward, connection.reply].map((leg) => <FlowPathLane key={leg.direction}
          title={`${t(connection.id)}: ${t(leg.direction === 'forward' ? 'Forward' : 'Conditional response path')}`} outcome={leg.routing}>
          <details>
          <summary>{t(leg.direction)}: {t(leg.routing)}</summary>
          {leg.native && !Array.isArray(leg.native) && <p>{t('Native trace status')}: <code data-testid="application-native-status">{leg.native.status}</code></p>}
          <p>{t('Model / input; not observed')}</p>
          {leg.tuple && <ConnectionTuple tuple={leg.tuple} testId="application-connection-tuple"
            uncertainty={connectionInputUncertainty(leg.tuple, connection.nsg[leg.direction].checks)} />}
          {leg.reasons.map((reason) => <p key={reason}>{t(reason)}</p>)}
          </details>
          <ol className="packet-hop-list">
            {leg.steps.slice(0, 100).map((step, index) => <FlowPathHop key={index} index={index}
              identity={{ kind: step.entity.kind === 'appliance' && applianceKinds.get(step.entity.id) === 'azure-firewall' ? 'firewall' : step.entity.kind,
                id: step.entity.id, name: step.entity.id }}>
              <p>{t(step.evidence)}</p>
              {step.firewallPolicy && <FirewallPolicyMatch match={step.firewallPolicy} />}
              <p>{t(step.uncertainty ? 'Model / representative values; not observed' : 'Model / input; not observed')}</p>
              <div className="packet-translation flow-path-tuples">
                <strong>{t('Before')} ({step.before.protocol.toUpperCase()})</strong><ConnectionTuple tuple={step.before}
                  uncertainty={packetStepBeforeUncertainty(step, leg.steps[index - 1], connection.nsg[leg.direction].checks)} />
                <strong>{t('After')}</strong>{step.after === null ? <p>{t('Unknown (null)')}</p> : <ConnectionTuple tuple={step.after} uncertainty={step.uncertainty} />}
              </div>
              {step.uncertainty && <p>{t('Range / unknown takes precedence over illustrative values.')}</p>}
              <FlowPathEvidence>
                <p>{t('Original resource ID')}: <code>{step.entity.kind} / {step.entity.id}</code></p>
              </FlowPathEvidence>
            </FlowPathHop>)}
          </ol>
        </FlowPathLane>)}</div>
        <p>{t('Forward NSG permission')}: {t(connection.nsg.forward.outcome)}; {t('Conditional response permission')}: {t(connection.nsg.reply.outcome)}</p>
        {connection.returnVariants && <details data-testid="firewall-instance-returns">
          <summary>{t('Possible Firewall instance return addresses')}: {connection.returnVariants.length}</summary>
          {connection.returnVariants.map((leg) => <p key={leg.tuple?.destinationAddress}><code>{leg.tuple?.destinationAddress}</code>: {t(leg.routing)}</p>)}
        </details>}
        {([['forward', connection.nsg.forward], ['reply', connection.nsg.reply]] as const).map(([direction, assessment]) => <details key={direction}>
          <summary>{t('NSG checks')}: {t(direction)}</summary>
          {assessment.checks.map((check, index) => <p key={index}><code>{check.target.id}</code>: <ConnectionTuple tuple={check.tuple} uncertainty={check.uncertainty} /> {t(check.outcome)} {t(check.reason)}
            {check.uncertainty && ` (${t('Range / unknown takes precedence over illustrative values.')})`}</p>)}
        </details>)}
      </section>)}</FlowPath>}
      {result.limitations.map((limitation) => <p key={limitation}>{t(limitation)}</p>)}
    </div>}
    <a href="https://learn.microsoft.com/en-us/azure/architecture/guide/technology-choices/load-balancing-overview" target="_blank" rel="noreferrer">{t('Application and DNS service boundaries (Microsoft Learn)')}</a>
  </section>
}

function ConnectionTuple({ tuple, uncertainty, testId }: { tuple: FiveTuple; uncertainty?: TupleUncertainty; testId?: string }) {
  const address = (prefixes: string[] | undefined, value: string) => prefixes ? prefixes.join(', ') || t('Unknown range') : value
  const port = (range: [number, number] | undefined, value: number) => range ? `${range[0]}-${range[1]}` : value
  return <code data-testid={testId}>{address(uncertainty?.sourceAddressPrefixes, tuple.sourceAddress)}:{port(uncertainty?.sourcePorts, tuple.sourcePort)} -&gt; {address(uncertainty?.destinationAddressPrefixes, tuple.destinationAddress)}:{port(uncertainty?.destinationPorts, tuple.destinationPort)}</code>
}

function connectionInputUncertainty(tuple: FiveTuple, checks: NsgCheck[]) {
  return checks.find((check) => check.tuple.sourceAddress === tuple.sourceAddress && check.tuple.sourcePort === tuple.sourcePort
    && check.tuple.destinationAddress === tuple.destinationAddress && check.tuple.destinationPort === tuple.destinationPort
    && check.tuple.protocol === tuple.protocol)?.uncertainty
}
