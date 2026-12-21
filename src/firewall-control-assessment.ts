import { normalizeApplicationHost, object, text } from './application-admission'
import { ipv4 } from './ipv4'
import type { FirewallProxyBackend } from './firewall-proxy-endpoint'

type Assessment = 'satisfied' | 'violated' | 'not-assessed'
type ControlMode = 'off' | 'alert' | 'deny' | 'unknown'
type Match = 'matched' | 'not-matched' | 'unknown'
export type FirewallControlSubject = {
  applianceId: string
  policyId: string
  serviceId: string
  dnsBindingId: string
  backend: Exclude<FirewallProxyBackend, { kind: 'application-frontend' }>
  client: { workloadId: string; nicId: string; ipConfigurationId: string }
  tuple: { protocol: 'tcp'; sourceAddress: string; destinationAddress: string; sourcePort: number; destinationPort: number }
  host: string
  scheme: 'http' | 'https'
} & ({ mode: 'explicit'; proxyPort: number } | { mode: 'transparent'; destinationAddress: string })
type Subject = FirewallControlSubject
export type FirewallControlEvidence = {
  provenance: 'scenario-assumption'
  subject: Subject
  threatIntelligence?: {
    id: string
    match: Match
    indicator: { kind: 'ipv4'; role: 'source' | 'destination'; value: string }
      | { kind: 'fqdn'; role: 'destination'; value: string } | { kind: 'unknown' }
  }
  idps?: { id: string; match: Match; signatureId: string; effectiveAction: ControlMode; visibility: 'plaintext' | 'unknown' }
}
type ScenarioEvidence = FirewallControlEvidence
type SelectedRule = {
  policyId: string; groupId: string; collectionId: string; ruleId: string
  ruleType: 'network' | 'application' | 'dnat'; action: 'allow' | 'deny' | 'dnat'
  terminateTls?: boolean | 'unknown'
}
type Input = {
  applianceId: string
  policy: {
    id: string
    sku: 'Standard' | 'Premium'
    configuration: 'complete' | 'unknown'
    parentPolicy: 'none' | 'unknown'
    provisioningState: 'succeeded' | 'unknown'
    tlsInspection: 'off' | 'enabled' | 'unknown'
    idps: ControlMode
    threatIntelligence: ControlMode
    assessment?: {
      threatIntelligenceAllowlist?: 'none' | 'unknown'
      idpsBypass?: 'none' | 'unknown'
    }
  }
  subject: Subject | null
  selectedRule?: SelectedRule
  evidence?: ScenarioEvidence
}
type References = {
  applianceId: string; policyId: string; groupId: string | null; collectionId: string | null; ruleId: string | null
}
type Control = {
  configuration: Assessment
  conditionalAction: 'disabled' | 'alert' | 'deny' | 'not-assessed'
  inspectionOutcome: 'not-assessed'
  securityVerdict: 'not-assessed'
  references: References
  evidenceIds: string[]
  reasons: string[]
}
export type FirewallControlResult = {
  version: 1
  provenance: 'scenario-assumption'
  applianceId: string
  policyId: string
  controls: [
    Control & { control: 'tls-inspection'; certificateTrust: 'not-assessed'; handshake: 'not-assessed' },
    Control & { control: 'idps' },
    Control & { control: 'threat-intelligence' },
  ]
}
type Result = FirewallControlResult

function oneOf<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw new Error(`Firewall controls: expected ${values.join(' or ')}.`)
  return value as T
}
function port(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Firewall controls: TCP port 1-65535 required.')
  return value
}
function address(value: unknown): string {
  if (typeof value !== 'string' || ipv4(value) === undefined) throw new Error('Firewall controls: exact IPv4 address required.')
  return value
}
function host(value: unknown): string {
  const result = normalizeApplicationHost(value)
  if (result !== value) throw new Error('Firewall controls: canonical lowercase hostname required.')
  return result
}
function subject(value: unknown): Subject {
  const entry = object(value, ['applianceId', 'policyId', 'serviceId', 'dnsBindingId', 'backend', 'client', 'tuple', 'host', 'scheme', 'mode', 'proxyPort', 'destinationAddress'])
  const client = object(entry.client, ['workloadId', 'nicId', 'ipConfigurationId'])
  const tuple = object(entry.tuple, ['protocol', 'sourceAddress', 'destinationAddress', 'sourcePort', 'destinationPort'])
  const common = {
    applianceId: text(entry.applianceId), policyId: text(entry.policyId),
    serviceId: text(entry.serviceId), dnsBindingId: text(entry.dnsBindingId), backend: backend(entry.backend),
    client: { workloadId: text(client.workloadId), nicId: text(client.nicId), ipConfigurationId: text(client.ipConfigurationId) },
    tuple: { protocol: oneOf(tuple.protocol, ['tcp']), sourceAddress: address(tuple.sourceAddress), destinationAddress: address(tuple.destinationAddress),
      sourcePort: port(tuple.sourcePort), destinationPort: port(tuple.destinationPort) },
    host: host(entry.host), scheme: oneOf(entry.scheme, ['http', 'https']),
  }
  if (entry.mode === 'explicit') {
    if (entry.destinationAddress !== undefined) throw new Error('Firewall controls: explicit scenario has no original destination address.')
    return { ...common, mode: 'explicit', proxyPort: port(entry.proxyPort) }
  }
  if (entry.mode !== 'transparent' || entry.proxyPort !== undefined) throw new Error('Firewall controls: explicit or transparent scenario required.')
  return { ...common, mode: 'transparent', destinationAddress: address(entry.destinationAddress) }
}

function backend(value: unknown): Subject['backend'] {
  const entry = object(value, ['kind', 'address', 'siteId', 'workloadId', 'nicId', 'ipConfigurationId'])
  if (entry.kind === 'external') {
    object(entry, ['kind', 'address'])
    return { kind: 'external', address: address(entry.address) }
  }
  if (entry.kind === 'site') {
    object(entry, ['kind', 'siteId', 'address'])
    return { kind: 'site', siteId: text(entry.siteId), address: address(entry.address) }
  }
  object(entry, ['workloadId', 'nicId', 'ipConfigurationId'])
  return { workloadId: text(entry.workloadId), nicId: text(entry.nicId), ipConfigurationId: text(entry.ipConfigurationId) }
}

export function validateFirewallControlEvidence(value: unknown): ScenarioEvidence {
  const entry = object(value, ['provenance', 'subject', 'threatIntelligence', 'idps'])
  const result: ScenarioEvidence = { provenance: oneOf(entry.provenance, ['scenario-assumption']), subject: subject(entry.subject) }
  if (entry.threatIntelligence !== undefined) {
    const event = object(entry.threatIntelligence, ['id', 'match', 'indicator'])
    const indicator = object(event.indicator, ['kind', 'role', 'value'])
    let selected: NonNullable<ScenarioEvidence['threatIntelligence']>['indicator']
    if (indicator.kind === 'unknown') {
      object(indicator, ['kind'])
      selected = { kind: 'unknown' }
    } else if (indicator.kind === 'ipv4') {
      selected = { kind: 'ipv4', role: oneOf(indicator.role, ['source', 'destination']), value: address(indicator.value) }
    } else {
      selected = { kind: oneOf(indicator.kind, ['fqdn']), role: oneOf(indicator.role, ['destination']), value: host(indicator.value) }
    }
    result.threatIntelligence = { id: text(event.id), match: oneOf(event.match, ['matched', 'not-matched', 'unknown']), indicator: selected }
  }
  if (entry.idps !== undefined) {
    const event = object(entry.idps, ['id', 'match', 'signatureId', 'effectiveAction', 'visibility'])
    result.idps = { id: text(event.id), match: oneOf(event.match, ['matched', 'not-matched', 'unknown']), signatureId: text(event.signatureId),
      effectiveAction: oneOf(event.effectiveAction, ['off', 'alert', 'deny', 'unknown']), visibility: oneOf(event.visibility, ['plaintext', 'unknown']) }
  }
  if (!result.idps && !result.threatIntelligence) throw new Error('Firewall controls: at least one explicit scenario event required.')
  if (result.idps && result.idps.id === result.threatIntelligence?.id) throw new Error('Firewall controls: distinct scenario evidence IDs required.')
  return result
}

function sameSubject(a: Subject, b: Subject): boolean {
  const sameBackend = 'kind' in a.backend ? 'kind' in b.backend && a.backend.kind === b.backend.kind && a.backend.address === b.backend.address
    && (a.backend.kind !== 'site' || b.backend.kind === 'site' && a.backend.siteId === b.backend.siteId)
    : !('kind' in b.backend) && a.backend.workloadId === b.backend.workloadId && a.backend.nicId === b.backend.nicId
      && a.backend.ipConfigurationId === b.backend.ipConfigurationId
  return a.applianceId === b.applianceId && a.policyId === b.policyId
    && a.serviceId === b.serviceId && a.dnsBindingId === b.dnsBindingId && sameBackend
    && a.client.workloadId === b.client.workloadId && a.client.nicId === b.client.nicId && a.client.ipConfigurationId === b.client.ipConfigurationId
    && a.host === b.host && a.scheme === b.scheme && a.mode === b.mode
    && a.tuple.protocol === b.tuple.protocol && a.tuple.sourceAddress === b.tuple.sourceAddress && a.tuple.destinationAddress === b.tuple.destinationAddress
    && a.tuple.sourcePort === b.tuple.sourcePort && a.tuple.destinationPort === b.tuple.destinationPort
    && (a.mode === 'explicit' ? b.mode === 'explicit' && a.proxyPort === b.proxyPort
      : b.mode === 'transparent' && a.destinationAddress === b.destinationAddress)
}

// The caller resolves original attachments, endpoint ownership and rule precedence. This module never routes or inspects traffic.
export function assessFirewallControls(input: Input): Result {
  const { policy } = input
  const evidence = input.evidence === undefined ? undefined : validateFirewallControlEvidence(input.evidence)
  const selected = input.selectedRule?.policyId === policy.id ? input.selectedRule : undefined
  const references: References = { applianceId: input.applianceId, policyId: policy.id, groupId: selected?.groupId ?? null,
    collectionId: selected?.collectionId ?? null, ruleId: selected?.ruleId ?? null }
  const control = (): Control => ({ configuration: 'not-assessed', conditionalAction: 'not-assessed', inspectionOutcome: 'not-assessed',
    securityVerdict: 'not-assessed', references: { ...references }, evidenceIds: [],
    reasons: ['Offline scenario assumptions only; no observed detection, successful inspection, traffic permission or security effectiveness is established.'] })
  const tls: Result['controls'][0] = { ...control(), control: 'tls-inspection', certificateTrust: 'not-assessed', handshake: 'not-assessed' }
  const idps: Result['controls'][1] = { ...control(), control: 'idps' }
  const ti: Result['controls'][2] = { ...control(), control: 'threat-intelligence' }
  const result: Result = { version: 1, provenance: 'scenario-assumption', applianceId: input.applianceId, policyId: policy.id, controls: [tls, idps, ti] }
  if (evidence?.idps) idps.evidenceIds.push(evidence.idps.id)
  if (evidence?.threatIntelligence) ti.evidenceIds.push(evidence.threatIntelligence.id)
  if (policy.configuration !== 'complete' || policy.provisioningState !== 'succeeded' || policy.parentPolicy !== 'none') {
    for (const entry of result.controls) entry.reasons.push('Complete original non-inherited policy configuration and provisioning are required; no inherited setting is resolved.')
    return result
  }
  const context = input.subject?.applianceId === input.applianceId && input.subject.policyId === policy.id ? input.subject : null
  const bound = context && evidence && sameSubject(context, evidence.subject)
  const supportedRule = selected && selected.ruleType !== 'dnat' && (selected.action === 'allow' || selected.action === 'deny')
  const initialize = (entry: Control, mode: ControlMode | 'enabled', premium: boolean): boolean => {
    if (mode === 'unknown') {
      entry.reasons.push('The declared control mode is unknown.')
    } else if (mode === 'off') {
      entry.configuration = 'satisfied'; entry.conditionalAction = 'disabled'
      entry.reasons.push('This control is explicitly disabled, not a clean verdict or traffic allow.')
    } else if (premium && policy.sku !== 'Premium') {
      entry.configuration = 'violated'
      entry.reasons.push('This enabled control requires a Premium policy; a Standard declaration is incompatible.')
    } else return true
    return false
  }
  if (initialize(tls, policy.tlsInspection, true)) {
    if (!context || context.scheme !== 'https' || !supportedRule || selected.ruleType !== 'application'
      || selected.action !== 'allow' || selected.terminateTls !== true) {
      tls.reasons.push('The original request must select a supported HTTPS application allow rule with explicit TLS termination; network precedence and unknown selection cannot qualify it.')
    } else {
      tls.configuration = 'satisfied'
      tls.reasons.push('Only the declared Premium HTTPS application-rule configuration is assessed. No CA import, certificate or identity reference, or trust import is required for this modeled configuration. Certificate validity, client/server trust, Key Vault access, handshakes and actual inspection remain not assessed.')
    }
  }
  if (policy.tlsInspection === 'off' && selected?.terminateTls !== undefined && selected.terminateTls !== false) {
    tls.configuration = selected.terminateTls === true ? 'violated' : 'not-assessed'
    tls.conditionalAction = 'not-assessed'
    tls.reasons.push('The selected rule requests or leaves TLS termination unknown while policy TLS inspection is off; this cannot qualify forwarding.')
  }
  if (initialize(ti, policy.threatIntelligence, false)) {
    if (policy.assessment?.threatIntelligenceAllowlist !== 'none') {
      ti.reasons.push('An explicitly empty threat-intelligence allowlist is required; missing or unsupported exclusions are not treated as empty.')
    } else {
      ti.configuration = 'satisfied'
      const event = evidence?.threatIntelligence
      if (!bound || !event || event.match !== 'matched' || event.indicator.kind === 'unknown') {
        ti.reasons.push('An exact request-bound positive indicator scenario is required; absent, unknown or no-match evidence never means clean.')
      } else {
        const indicator = event.indicator
        const expected = indicator.kind === 'fqdn' ? context.host
          : indicator.role === 'source' ? context.tuple.sourceAddress : context.tuple.destinationAddress
        if (indicator.value !== expected) ti.reasons.push('The supplied indicator does not equal its exact original request subject; no reputation or selector expansion is inferred.')
        else {
          ti.conditionalAction = policy.threatIntelligence === 'deny' ? 'deny' : 'alert'
          ti.reasons.push('Conditional action from the supplied exact indicator match only, evaluated before policy rules. This is not an observed Microsoft threat-intelligence finding or traffic permission.')
        }
      }
    }
  }
  if (initialize(idps, policy.idps, true)) {
    if (policy.assessment?.idpsBypass !== 'none') {
      idps.reasons.push('An explicitly empty IDPS bypass list is required; missing or unsupported exclusions are not treated as empty.')
    } else {
      idps.configuration = 'satisfied'
      const event = evidence?.idps
      if (!bound || !event || event.match !== 'matched' || event.effectiveAction === 'unknown') {
        idps.reasons.push('An exact request-bound positive signature scenario and explicitly resolved effective signature action are required; policy mode alone and no-match evidence cannot determine a verdict.')
      } else if (context.scheme !== 'http' || event.visibility !== 'plaintext' || !supportedRule) {
        idps.reasons.push('Only plaintext HTTP with an original selected network/application rule is supported. HTTPS payload visibility and unmatched policy contexts remain not assessed.')
      } else if (policy.idps === 'alert' && event.effectiveAction === 'deny') {
        idps.reasons.push('A supplied effective deny action conflicts with the alert-only policy; no override semantics are inferred.')
      } else {
        idps.conditionalAction = event.effectiveAction === 'off' ? 'disabled' : event.effectiveAction
        idps.reasons.push('Conditional action uses only the supplied signature match and effective action. These are scenario premises, not derived from policy mode or a signature engine; other signatures and actual inspection remain not assessed.')
      }
    }
  }
  return result
}
