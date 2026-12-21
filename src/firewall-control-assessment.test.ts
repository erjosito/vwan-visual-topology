import { describe, expect, it } from 'vitest'
import { assessFirewallControls, validateFirewallControlEvidence } from './firewall-control-assessment'

type Input = Parameters<typeof assessFirewallControls>[0]
type Evidence = NonNullable<Input['evidence']>
function scenario(): Input & { evidence: Evidence } {
  const subject: Evidence['subject'] = {
    applianceId: 'original-firewall', policyId: 'original-policy',
    serviceId: 'firewall-service', dnsBindingId: 'dns-binding',
    backend: { workloadId: 'backend', nicId: 'backend-nic', ipConfigurationId: 'backend-ip' },
    client: { workloadId: 'client', nicId: 'client-nic', ipConfigurationId: 'client-ip' },
    tuple: { protocol: 'tcp', sourceAddress: '100.64.1.4', destinationAddress: '10.93.1.4', sourcePort: 49152, destinationPort: 80 },
    mode: 'explicit', proxyPort: 3128, host: 'app.example.test', scheme: 'http',
  }
  return {
    applianceId: subject.applianceId, subject,
    policy: { id: subject.policyId, sku: 'Premium', configuration: 'complete', parentPolicy: 'none', provisioningState: 'succeeded',
      tlsInspection: 'off', idps: 'deny', threatIntelligence: 'deny',
      assessment: { threatIntelligenceAllowlist: 'none', idpsBypass: 'none' } },
    selectedRule: { policyId: subject.policyId, groupId: 'original-group', collectionId: 'original-collection',
      ruleId: 'original-rule', ruleType: 'application', action: 'allow' },
    evidence: { provenance: 'scenario-assumption', subject: structuredClone(subject),
      threatIntelligence: { id: 'ti-scenario', match: 'matched', indicator: { kind: 'fqdn', role: 'destination', value: subject.host } },
      idps: { id: 'idps-scenario', match: 'matched', signatureId: 'supplied-signature', effectiveAction: 'deny', visibility: 'plaintext' } },
  }
}
function https(input: ReturnType<typeof scenario>) {
  input.subject!.scheme = input.evidence.subject.scheme = 'https'
  input.subject!.tuple.destinationPort = input.evidence.subject.tuple.destinationPort = 443
  input.policy.tlsInspection = 'enabled'
  input.selectedRule!.terminateTls = true
  return input
}

describe('isolated offline Firewall control assessment', () => {
  it('keeps configuration, conditional actions, original identities and permanently unknown inspection/security separate without mutation', () => {
    const input = scenario(), before = structuredClone(input), result = assessFirewallControls(input)
    expect(input).toEqual(before)
    expect(result).toMatchObject({ version: 1, provenance: 'scenario-assumption', applianceId: 'original-firewall', policyId: 'original-policy' })
    expect(result.controls.map(({ conditionalAction }) => conditionalAction)).toEqual(['disabled', 'deny', 'deny'])
    for (const control of result.controls) {
      expect(control).toMatchObject({ configuration: 'satisfied', inspectionOutcome: 'not-assessed', securityVerdict: 'not-assessed',
        references: { applianceId: 'original-firewall', policyId: 'original-policy', groupId: 'original-group', collectionId: 'original-collection', ruleId: 'original-rule' } })
      expect(control.reasons.join(' ')).toContain('scenario')
    }
    expect(result.controls[0]).toMatchObject({ certificateTrust: 'not-assessed', handshake: 'not-assessed', evidenceIds: [] })
    expect(result.controls[1].evidenceIds).toEqual(['idps-scenario'])
    expect(result.controls[2].evidenceIds).toEqual(['ti-scenario'])
    expect(result).not.toHaveProperty('availability')
    expect(result).not.toHaveProperty('connections')
  })

  it('qualifies declared TLS configuration without CA references/imports and never upgrades HTTPS payload visibility', () => {
    const result = assessFirewallControls(https(scenario()))
    expect(result.controls[0]).toMatchObject({ configuration: 'satisfied', conditionalAction: 'not-assessed',
      certificateTrust: 'not-assessed', handshake: 'not-assessed', inspectionOutcome: 'not-assessed' })
    expect(result.controls[1]).toMatchObject({ conditionalAction: 'not-assessed', configuration: 'satisfied' })
    expect(result.controls[2].conditionalAction).toBe('deny')
  })

  it('does not require any optional control assessment metadata or scenario events for modeled TLS configuration', () => {
    const input: Input = https(scenario())
    delete input.policy.assessment
    delete input.evidence
    const [tls, idps, ti] = assessFirewallControls(input).controls
    expect(tls).toMatchObject({ configuration: 'satisfied', conditionalAction: 'not-assessed', certificateTrust: 'not-assessed',
      handshake: 'not-assessed', inspectionOutcome: 'not-assessed', securityVerdict: 'not-assessed' })
    expect(idps).toMatchObject({ configuration: 'not-assessed', conditionalAction: 'not-assessed' })
    expect(ti).toMatchObject({ configuration: 'not-assessed', conditionalAction: 'not-assessed' })
  })

  it.each([
    (input: Input) => { input.subject = null },
    (input: Input) => { input.subject!.scheme = 'http' },
    (input: Input) => { delete input.selectedRule },
    (input: Input) => { input.selectedRule!.ruleType = 'network' },
    (input: Input) => { input.selectedRule!.ruleType = 'dnat'; input.selectedRule!.action = 'dnat' },
    (input: Input) => { input.selectedRule!.action = 'deny' },
    (input: Input) => { input.selectedRule!.policyId = 'different-policy' },
    (input: Input) => { delete input.selectedRule!.terminateTls },
    (input: Input) => { input.selectedRule!.terminateTls = 'unknown' },
    (input: Input) => { input.selectedRule!.terminateTls = false },
  ])('does not qualify TLS with missing or unsupported prerequisites (%#)', (edit) => {
    const input = https(scenario())
    edit(input)
    expect(assessFirewallControls(input).controls[0]).toMatchObject({ configuration: 'not-assessed', conditionalAction: 'not-assessed' })
  })

  it('rejects Standard TLS/IDPS configuration independently of supported Standard threat intelligence', () => {
    const input = https(scenario())
    input.policy.sku = 'Standard'
    const [tls, idps, ti] = assessFirewallControls(input).controls
    expect(tls).toMatchObject({ configuration: 'violated', conditionalAction: 'not-assessed' })
    expect(idps).toMatchObject({ configuration: 'violated', conditionalAction: 'not-assessed' })
    expect(ti).toMatchObject({ configuration: 'satisfied', conditionalAction: 'deny', securityVerdict: 'not-assessed' })
  })

  it.each(['configuration', 'parentPolicy', 'provisioningState'] as const)('leaves every control unassessed for unresolved original policy %s', (field) => {
    const input = scenario()
    input.policy[field] = 'unknown'
    for (const control of assessFirewallControls(input).controls) {
      expect(control).toMatchObject({ configuration: 'not-assessed', conditionalAction: 'not-assessed' })
    }
  })

  it('distinguishes explicitly off from unknown without making a clean or allowed claim', () => {
    const input: Input = scenario()
    input.policy.tlsInspection = input.policy.idps = input.policy.threatIntelligence = 'off'
    delete input.evidence
    expect(assessFirewallControls(input).controls.map((control) => control.conditionalAction)).toEqual(['disabled', 'disabled', 'disabled'])
    input.policy.tlsInspection = input.policy.idps = input.policy.threatIntelligence = 'unknown'
    for (const control of assessFirewallControls(input).controls) {
      expect(control).toMatchObject({ configuration: 'not-assessed', conditionalAction: 'not-assessed', securityVerdict: 'not-assessed' })
    }
  })

  it.each(['alert', 'deny'] as const)('uses only supplied exact TI match evidence in %s mode', (mode) => {
    const input = scenario()
    input.policy.threatIntelligence = mode
    for (const indicator of [
      { kind: 'fqdn', role: 'destination', value: 'app.example.test' },
      { kind: 'ipv4', role: 'source', value: '100.64.1.4' },
      { kind: 'ipv4', role: 'destination', value: '10.93.1.4' },
    ] as const) {
      input.evidence.threatIntelligence!.indicator = indicator
      expect(assessFirewallControls(input).controls[2].conditionalAction).toBe(mode)
    }
  })

  it.each([
    (input: Input) => { delete input.evidence },
    (input: Input) => { delete input.evidence!.threatIntelligence },
    (input: Input) => { input.evidence!.threatIntelligence!.match = 'not-matched' },
    (input: Input) => { input.evidence!.threatIntelligence!.match = 'unknown' },
    (input: Input) => { input.evidence!.threatIntelligence!.indicator = { kind: 'unknown' } },
    (input: Input) => { input.evidence!.threatIntelligence!.indicator = { kind: 'ipv4', role: 'destination', value: '10.92.1.4' } },
    (input: Input) => { input.evidence!.threatIntelligence!.indicator = { kind: 'ipv4', role: 'source', value: '10.93.1.4' } },
    (input: Input) => { input.evidence!.threatIntelligence!.indicator = { kind: 'fqdn', role: 'destination', value: 'different.example.test' } },
    (input: Input) => { delete input.policy.assessment!.threatIntelligenceAllowlist },
    (input: Input) => { input.policy.assessment!.threatIntelligenceAllowlist = 'unknown' },
  ])('never turns TI no-match, missing exclusions or unsupported subjects into clean/allow (%#)', (edit) => {
    const input = scenario()
    edit(input)
    expect(assessFirewallControls(input).controls[2]).toMatchObject({ conditionalAction: 'not-assessed', securityVerdict: 'not-assessed' })
  })

  it.each([
    ['alert', 'alert', 'alert'], ['deny', 'alert', 'alert'], ['deny', 'deny', 'deny'],
    ['alert', 'off', 'disabled'], ['deny', 'off', 'disabled'], ['alert', 'deny', 'not-assessed'],
  ] as const)('requires resolved signature action: policy %s, signature %s produces only conditional %s', (mode, action, expected) => {
    const input = scenario()
    input.policy.idps = mode; input.evidence.idps!.effectiveAction = action
    expect(assessFirewallControls(input).controls[1]).toMatchObject({ configuration: 'satisfied', conditionalAction: expected, inspectionOutcome: 'not-assessed' })
  })

  it.each([
    (input: Input) => { delete input.evidence },
    (input: Input) => { delete input.evidence!.idps },
    (input: Input) => { input.evidence!.idps!.match = 'not-matched' },
    (input: Input) => { input.evidence!.idps!.match = 'unknown' },
    (input: Input) => { input.evidence!.idps!.effectiveAction = 'unknown' },
    (input: Input) => { input.evidence!.idps!.visibility = 'unknown' },
    (input: Input) => { delete input.policy.assessment!.idpsBypass },
    (input: Input) => { input.policy.assessment!.idpsBypass = 'unknown' },
    (input: Input) => { delete input.selectedRule },
    (input: Input) => { input.selectedRule!.policyId = 'other-policy' },
  ])('keeps IDPS unresolved without exact supported effective evidence (%#)', (edit) => {
    const input = scenario()
    edit(input)
    expect(assessFirewallControls(input).controls[1].conditionalAction).toBe('not-assessed')
  })

  it.each([
    (value: Evidence['subject']) => { value.serviceId = 'other-service' },
    (value: Evidence['subject']) => { value.dnsBindingId = 'other-binding' },
    (value: Evidence['subject']) => { value.backend = { kind: 'site', siteId: 'other-site', address: '10.93.1.4' } },
    (value: Evidence['subject']) => { value.applianceId = 'other-firewall' },
    (value: Evidence['subject']) => { value.policyId = 'other-policy' },
    (value: Evidence['subject']) => { value.client.workloadId = 'other-workload' },
    (value: Evidence['subject']) => { value.client.nicId = 'other-nic' },
    (value: Evidence['subject']) => { value.client.ipConfigurationId = 'other-ip' },
    (value: Evidence['subject']) => { value.tuple.sourceAddress = '100.64.1.5' },
    (value: Evidence['subject']) => { value.tuple.destinationAddress = '10.93.1.5' },
    (value: Evidence['subject']) => { value.tuple.sourcePort = 49153 },
    (value: Evidence['subject']) => { value.tuple.destinationPort = 81 },
    (value: Evidence['subject']) => { value.host = 'other.example.test' },
    (value: Evidence['subject']) => { value.scheme = 'https' },
    (value: Evidence['subject']) => { if (value.mode === 'explicit') value.proxyPort = 3129 },
  ])('does not silently rebind stale scenario evidence to a different request field (%#)', (edit) => {
    const input = scenario()
    edit(input.evidence.subject)
    const [, idps, ti] = assessFirewallControls(input).controls
    expect(idps.conditionalAction).toBe('not-assessed')
    expect(ti.conditionalAction).toBe('not-assessed')
    expect(idps.evidenceIds).toEqual(['idps-scenario'])
  })

  it('compares transparent original destinations and proxy modes independently of the resolved upstream tuple', () => {
    const input = scenario(), original = input.evidence.subject
    if (original.mode !== 'explicit') throw new Error('Expected the original explicit-proxy scenario')
    const { proxyPort: _proxyPort, ...common } = original
    const transparent: Evidence['subject'] = { ...common, mode: 'transparent', destinationAddress: '10.93.1.4' }
    input.subject = transparent
    expect(assessFirewallControls(input).controls[2].conditionalAction).toBe('not-assessed')
    input.evidence.subject = structuredClone(transparent)
    expect(assessFirewallControls(input).controls[2].conditionalAction).toBe('deny')
    input.evidence.subject.destinationAddress = '10.93.1.5'
    expect(assessFirewallControls(input).controls[2].conditionalAction).toBe('not-assessed')
  })
})

describe('strict Firewall control scenario admission', () => {
  it('accepts a round-trippable bounded scenario and detaches it from the input', () => {
    const original = scenario().evidence, parsed = validateFirewallControlEvidence(JSON.parse(JSON.stringify(original)))
    expect(parsed).toEqual(original)
    expect(parsed.subject).not.toBe(original.subject)
  })

  it.each([
    (value: Record<string, unknown>) => { value.provenance = 'observed-azure' },
    (value: Record<string, unknown>) => { value.unrecognized = true },
    (value: Record<string, unknown>) => { value.subject = {} },
    (value: Record<string, unknown>) => { value.idps = [] },
    (value: Record<string, unknown>) => { value.idps = { id: 'event' } },
    (value: Record<string, unknown>) => { value.idps = { ...scenario().evidence.idps, signatureId: 'x'.repeat(121) } },
    (value: Record<string, unknown>) => { value.idps = { ...scenario().evidence.idps, signatureId: ' ' } },
    (value: Record<string, unknown>) => { value.idps = { ...scenario().evidence.idps, id: 'ti-scenario' } },
    (value: Record<string, unknown>) => { value.idps = { ...scenario().evidence.idps, effectiveAction: 'allow' } },
    (value: Record<string, unknown>) => { value.idps = { ...scenario().evidence.idps, payload: 'not-supported' } },
    (value: Record<string, unknown>) => { value.subject = { ...scenario().evidence.subject, proxyPort: 0 } },
    (value: Record<string, unknown>) => { value.subject = { ...scenario().evidence.subject, host: '*.example.test' } },
    (value: Record<string, unknown>) => { value.subject = { ...scenario().evidence.subject, destinationAddress: '10.93.1.4' } },
    (value: Record<string, unknown>) => { value.subject = { ...scenario().evidence.subject, tuple: { ...scenario().evidence.subject.tuple, sourcePort: 1.5 } } },
    (value: Record<string, unknown>) => { value.threatIntelligence = { ...scenario().evidence.threatIntelligence, indicator: { kind: 'ipv4', role: 'destination', value: '10.93.1.0/24' } } },
    (value: Record<string, unknown>) => { value.threatIntelligence = { ...scenario().evidence.threatIntelligence, indicator: { kind: 'fqdn', role: 'source', value: 'app.example.test' } } },
    (value: Record<string, unknown>) => { value.threatIntelligence = { ...scenario().evidence.threatIntelligence, indicator: { kind: 'url', value: 'https://app.example.test/' } } },
    (value: Record<string, unknown>) => { delete value.idps; delete value.threatIntelligence },
  ])('rejects malformed, unsupported or success-shaped scenario inputs (%#)', (edit) => {
    const value: Record<string, unknown> = structuredClone(scenario().evidence)
    edit(value)
    expect(() => validateFirewallControlEvidence(value)).toThrow()
  })

  it('rejects accessor evidence without executing the accessor', () => {
    const value = scenario().evidence
    Object.defineProperty(value, 'idps', { get() { throw new Error('getter must not execute') }, enumerable: true })
    expect(() => validateFirewallControlEvidence(value)).toThrow('unknown or unsafe field idps')
  })
})
