import { useState } from 'react'
import type { FirewallControlEvidence, FirewallControlResult, FirewallControlSubject } from './firewall-control-assessment'
import { validateFirewallControlEvidence } from './firewall-control-assessment'
import { t } from './i18n'
import './firewall-control-messages-ja'

type Match = '' | 'matched' | 'not-matched' | 'unknown'
export function FirewallControlScenario({ bindSubject, invalidate }: {
  bindSubject: (data: FormData) => FirewallControlSubject | null
  invalidate: () => void
}) {
  const [subject, setSubject] = useState<FirewallControlSubject | null>(null)
  const [ti, setTi] = useState<Match>(''), [idps, setIdps] = useState<Match>('')
  const [tiId, setTiId] = useState('ti-scenario'), [idpsId, setIdpsId] = useState('idps-scenario')
  const [indicator, setIndicator] = useState<'fqdn' | 'source' | 'destination'>('fqdn')
  const [signature, setSignature] = useState('')
  const [action, setAction] = useState<'off' | 'alert' | 'deny' | 'unknown'>('unknown')
  const [visibility, setVisibility] = useState<'plaintext' | 'unknown'>('unknown')
  const [error, setError] = useState('')
  const evidence = (context: FirewallControlSubject): FirewallControlEvidence => ({
    provenance: 'scenario-assumption', subject: context,
    ...(ti ? { threatIntelligence: { id: tiId, match: ti, indicator: indicator === 'fqdn'
      ? { kind: 'fqdn', role: 'destination', value: context.host }
      : { kind: 'ipv4', role: indicator, value: indicator === 'source' ? context.tuple.sourceAddress : context.tuple.destinationAddress } } } : {}),
    ...(idps ? { idps: { id: idpsId, match: idps, signatureId: signature, effectiveAction: action, visibility } } : {}),
  })
  return <details data-testid="firewall-control-scenario">
    <summary>{t('Optional Firewall control scenario assumptions')}</summary>
    <p>{t('Supplied matches are scenario assumptions, not Azure findings, reputation lookups or signature detections. No-match never means clean or allowed.')}</p>
    <p>{t('Bind explicitly to the current request. Later request or endpoint changes do not rebind the scenario; mismatched evidence remains not assessed.')}</p>
    <label>{t('Threat indicator scenario')}<select value={ti} onChange={event => setTi(event.target.value as Match)}>
      <option value="">{t('Not supplied')}</option><option value="matched">{t('Assumed match')}</option>
      <option value="not-matched">{t('Assumed no match')}</option><option value="unknown">{t('unknown')}</option>
    </select></label>
    {ti && <>
      <label>{t('Threat indicator evidence ID')}<input maxLength={120} value={tiId} onChange={event => setTiId(event.target.value)} /></label>
      <label>{t('Exact indicator subject')}<select value={indicator} onChange={event => setIndicator(event.target.value as typeof indicator)}>
        <option value="fqdn">{t('Request hostname')}</option><option value="source">{t('Original source IPv4')}</option>
        <option value="destination">{t('Original destination IPv4')}</option>
      </select></label>
    </>}
    <label>{t('IDPS signature scenario')}<select value={idps} onChange={event => setIdps(event.target.value as Match)}>
      <option value="">{t('Not supplied')}</option><option value="matched">{t('Assumed match')}</option>
      <option value="not-matched">{t('Assumed no match')}</option><option value="unknown">{t('unknown')}</option>
    </select></label>
    {idps && <>
      <label>{t('IDPS evidence ID')}<input maxLength={120} value={idpsId} onChange={event => setIdpsId(event.target.value)} /></label>
      <label>{t('Supplied signature ID')}<input maxLength={120} value={signature} onChange={event => setSignature(event.target.value)} /></label>
      <label>{t('Assumed effective signature action')}<select value={action} onChange={event => setAction(event.target.value as typeof action)}>
        {(['unknown', 'off', 'alert', 'deny'] as const).map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select></label>
      <label>{t('Assumed payload visibility')}<select value={visibility} onChange={event => setVisibility(event.target.value as typeof visibility)}>
        <option value="unknown">{t('unknown')}</option><option value="plaintext">{t('Plaintext HTTP only')}</option>
      </select></label>
    </>}
    <button type="button" onClick={event => {
      invalidate()
      try {
        const form = event.currentTarget.form
        const context = form && bindSubject(new FormData(form))
        if (!context) throw new Error(t('Select an original workload client and declared Firewall DNS endpoint before binding a scenario.'))
        validateFirewallControlEvidence(evidence(context))
        setSubject(context); setError('')
      } catch (error) {
        setError(error instanceof Error ? error.message : t('The control scenario could not be bound.'))
      }
    }}>{t('Bind scenario to current request')}</button>
    <button type="button" onClick={() => { invalidate(); setSubject(null); setTi(''); setIdps(''); setError('') }}>{t('Remove control scenario')}</button>
    {(ti || idps) && <input type="hidden" name="controlEvidence" value={subject ? JSON.stringify(evidence(subject)) : '{}'} />}
    {!subject && (ti || idps) && <p>{t('Bind the selected scenario before assessing the request.')}</p>}
    {subject && (ti || idps) && <>
      <details><summary>{t('Bound original scenario context')}</summary><pre>{JSON.stringify(subject, null, 2)}</pre></details>
    </>}
    {error && <p role="alert">{error}</p>}
  </details>
}

export function FirewallControlAssessment({ result }: { result: FirewallControlResult }) {
  return <section data-testid="firewall-control-assessment" aria-label={t('Conditional Firewall controls')}>
    <h4>{t('Conditional Firewall controls')}</h4>
    <p>{t('Scenario assumptions only. Configuration, conditional action and actual inspection are separate; these results grant no traffic permission or application availability.')}</p>
    <code>{result.provenance} · {result.applianceId} / {result.policyId}</code>
    {result.controls.map(control => <section key={control.control} data-testid={`firewall-control-${control.control}`}>
      <h5>{t(control.control)}</h5>
      <p>{t('Configuration')}: {t(control.configuration)}; {t('Conditional action')}: {t(control.conditionalAction)}</p>
      <p>{t('Actual inspection')}: {t(control.inspectionOutcome)}; {t('Security verdict')}: {t(control.securityVerdict)}</p>
      {control.control === 'tls-inspection' && <p>{t('Certificate trust')}: {t(control.certificateTrust)}; {t('TLS handshake')}: {t(control.handshake)}</p>}
      <p>{t('Original control references')}: <code>{Object.values(control.references).filter(value => value !== null).join(' / ')}</code></p>
      <p>{t('Scenario evidence IDs')}: <code>{control.evidenceIds.join(', ') || t('Not supplied')}</code></p>
      {control.reasons.map(reason => <p key={reason}>{t(reason)}</p>)}
    </section>)}
  </section>
}
