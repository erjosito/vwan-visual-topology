import { useEffect, useEffectEvent, useRef, useState } from 'react'
import './packet-messages-ja'
import { t } from './i18n'
import { guidanceAnchor } from './learning/guidance'
import { packetObservationKey } from './learning/task-guidance'
import { LearningInspection } from './learning/LearningInspection'
import type { LearningObservation } from './learning/runner'
import { useWorkspaceEditorState, useWorkspaceSession } from './workspace-context'
import type { InventoryTopology } from './inventory'
import type { Simulation } from './routing'
import type { AzSimulationResult } from './azure-net/engine'
import { packetEndpointOptions, tracePacket, type FiveTuple, type PacketEndpoint, type PacketResult } from './packet-flow'
import type { FlowLaunchContext as PacketTraceContext } from './flow-explorer'
import { contextPacketEndpoints, exactContextPacketKey, packetEndpointContext, type FlowLaunchContext, type FlowView } from './flow-explorer'
import { haLessonPacket } from './ha-packet-preset'
import { workloadEndpointKey } from './inventory'
import { PacketAssessmentSummary, PacketFlowDiagram } from './PacketFlowDiagram'
import { subnetHostCandidate, subnetHostError } from './subnet-host'

const tupleText = (tuple: FiveTuple) => `${tuple.protocol.toUpperCase()} ${tuple.sourceAddress}:${tuple.sourcePort} -> ${tuple.destinationAddress}:${tuple.destinationPort}`

export function PacketFlowPanel({ topology, simulation, onHighlight, guidanceVnetId, launchContext, routeContext,
  view = 'hops', active = true, onResult, onDraftEndpoints }: {
  topology: InventoryTopology; simulation: Simulation | AzSimulationResult; onHighlight?: (id: string, nicId?: string) => void; guidanceVnetId?: string; launchContext?: PacketTraceContext
  routeContext?: FlowLaunchContext; view?: FlowView; active?: boolean; onResult?: (result?: PacketResult) => void
  onDraftEndpoints?: (context: FlowLaunchContext) => void
}) {
  const session = useWorkspaceSession(), resultElement = useRef<HTMLDivElement>(null)
  const options = packetEndpointOptions(topology, t('Address unknown'))
  const [source, setSource] = useWorkspaceEditorState('flow.packet.source', '')
  const [target, setTarget] = useWorkspaceEditorState('flow.packet.target', '')
  const [externalAddress, setExternalAddress] = useWorkspaceEditorState('flow.packet.external', '')
  const [sourceAddress, setSourceAddress] = useWorkspaceEditorState('flow.packet.sourceAddress', '')
  const [targetAddress, setTargetAddress] = useWorkspaceEditorState('flow.packet.targetAddress', '')
  const subnetOptions = topology.version === 2 ? topology.vnets.flatMap((vnet) => vnet.subnets.map((subnet) => ({
    key: JSON.stringify(['subnet-host', vnet.id, subnet.id]), owner: { kind: 'vnet' as const, id: vnet.id }, subnetId: subnet.id,
    label: `${t('Hypothetical subnet host')}: ${vnet.name} / ${subnet.name} (${subnet.prefix})`,
    ...subnetHostCandidate(topology, { kind: 'vnet', id: vnet.id }, subnet.id),
  }))) : []
  const [protocol, setProtocol] = useWorkspaceEditorState<'tcp' | 'udp'>('flow.packet.protocol', 'tcp')
  const [sourcePort, setSourcePort] = useWorkspaceEditorState('flow.packet.sourcePort', '49152')
  const [destinationPort, setDestinationPort] = useWorkspaceEditorState('flow.packet.destinationPort', '443')
  const [provenance, setProvenance] = useWorkspaceEditorState('flow.packet.provenance', {
    protocol: 'Representative preset', sourcePort: 'Representative preset', destinationPort: 'Representative preset',
  })
  const endpointKey = (context: PacketTraceContext) => {
    const endpoint = context.packetEndpoint
    return endpoint?.kind === 'external' ? 'external' : endpoint?.kind === 'public-ip' ? `public:${endpoint.publicIpId}`
      : endpoint?.kind === 'load-balancer' ? JSON.stringify(['lb', endpoint.loadBalancerId, endpoint.frontendId])
      : endpoint?.kind === 'private-endpoint' ? JSON.stringify(['private-endpoint', endpoint.privateEndpointId])
      : endpoint?.kind === 'subnet-host' ? JSON.stringify(['subnet-host', endpoint.owner.id, endpoint.subnetId])
      : !context.workloadId && !context.nicId && !context.ipConfigurationId && context.owner?.kind === 'vnet' && context.subnetId
        ? JSON.stringify(['subnet-host', context.owner.id, context.subnetId])
      : exactContextPacketKey(topology, context)
  }
  const applyEndpoint = (role: 'source' | 'target', context: PacketTraceContext) => {
    const key = endpointKey(context)
    if (role === 'source') setSource(key)
    else setTarget(key)
    const subnet = subnetOptions.find((option) => option.key === key)
    if (subnet) {
      const currentAddress = role === 'source' ? sourceAddress : targetAddress
      const address = context.packetEndpoint?.kind === 'subnet-host' ? context.packetEndpoint.address
        : context.addressIsRepresentative
          ? key === (role === 'source' ? source : target) && currentAddress ? currentAddress : subnet.address ?? ''
          : context.address ?? subnet.address ?? ''
      if (role === 'source') setSourceAddress(address)
      else setTargetAddress(address)
    }
  }
  const [consumedContext, setConsumedContext] = useWorkspaceEditorState<PacketTraceContext>('flow.packet.context')
  if (launchContext && consumedContext !== launchContext) {
    setConsumedContext(launchContext)
    if (launchContext.workloadId || launchContext.nicId || launchContext.ipConfigurationId || launchContext.subnetId || launchContext.packetEndpoint || launchContext.role) {
      applyEndpoint(launchContext.role === 'target' ? 'target' : 'source', launchContext)
      if (launchContext.target) applyEndpoint('target', launchContext.target)
      if (launchContext.packetEndpoint?.kind === 'external') setExternalAddress(launchContext.packetEndpoint.address)
      else if (launchContext.target?.packetEndpoint?.kind === 'external') setExternalAddress(launchContext.target.packetEndpoint.address)
    }
    const ruleContext = launchContext.loadBalancerRule
    const lb = topology.inventory?.loadBalancers?.find((lb) => lb.id === ruleContext?.loadBalancerId)
    const rule = lb?.rules.find((rule) => rule.id === ruleContext?.ruleId)
    const frontend = lb?.frontends.find((frontend) => frontend.id === rule?.frontendId)
    if (rule && frontend && !rule.haPorts && rule.protocol !== 'all') {
      setProtocol(rule.protocol)
      setDestinationPort(String(rule.frontendPort))
      setTarget(frontend.kind === 'public' ? `public:${frontend.publicIpId}` : JSON.stringify(['lb', lb!.id, frontend.id]))
      setProvenance((previous) => ({ ...previous, protocol: 'Context-configured traffic', destinationPort: 'Context-configured traffic' }))
    }
  }
  const [search, setSearch] = useState('')
  const [submitted, setSubmitted] = useWorkspaceEditorState<{ id: string; key: string; result: PacketResult; stale?: boolean; observation?: LearningObservation }>('flow.packet.submitted')
  const [error, setError] = useState('')
  const currentKey = JSON.stringify([topology, source, target, externalAddress, sourceAddress, targetAddress, protocol, sourcePort, destinationPort])
  if (submitted && !submitted.stale && submitted.key !== currentKey) setSubmitted({ ...submitted, stale: true })
  const result = submitted?.key === currentKey && !submitted.stale ? submitted.result : undefined
  useEffect(() => { onResult?.(active ? result : undefined) }, [active, result, onResult])
  useEffect(() => {
    if (active && result && submitted?.observation) resultElement.current?.scrollIntoView({ block: 'start' })
  }, [active, result, submitted])
  const visible = options.filter((option) => option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase())).slice(0, 100)
  const lbOptions = (topology.inventory?.loadBalancers ?? []).flatMap((lb) => lb.frontends.filter((frontend) => frontend.kind === 'private')
    .map((frontend) => ({ key: JSON.stringify(['lb', lb.id, frontend.id]), ref: { kind: 'load-balancer' as const, loadBalancerId: lb.id, frontendId: frontend.id },
      label: `${t('Internal LB frontend')}: ${lb.name} / ${frontend.name} (${frontend.kind === 'private' ? frontend.privateIp ?? t('Address unknown') : ''})` })))
  const visibleLbs = lbOptions.filter((option) => option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase())).slice(0, 100)
  const peOptions = topology.version === 2 ? topology.vnets.flatMap((vnet) => vnet.subnets.flatMap((subnet) => (subnet.privateEndpoints ?? [])
    .map((endpoint) => ({ key: JSON.stringify(['private-endpoint', endpoint.id]),
      ref: { kind: 'private-endpoint' as const, privateEndpointId: endpoint.id },
      label: `${t('Private Endpoint')}: ${endpoint.name} (${endpoint.ipAddress}) [${vnet.name} / ${vnet.id}]` })))) : []
  const visiblePes = peOptions.filter((option) => option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase())).slice(0, 100)
  const resolve = (key: string, address: string): PacketEndpoint | undefined => {
    if (key === 'external') return { kind: 'external', address: externalAddress }
    if (key.startsWith('public:')) return topology.inventory?.publicIps.some((ip) => ip.id === key.slice('public:'.length))
      ? { kind: 'public-ip', publicIpId: key.slice('public:'.length) } : undefined
    const subnet = subnetOptions.find((option) => option.key === key)
    if (subnet) return { kind: 'subnet-host', owner: subnet.owner, subnetId: subnet.subnetId, address }
    return peOptions.find((option) => option.key === key)?.ref
      ?? lbOptions.find((option) => option.key === key)?.ref ?? options.find((option) => option.key === key)?.ref
  }
  const reportDraft = useEffectEvent(() => onDraftEndpoints?.({
    ...packetEndpointContext(topology, resolve(source, sourceAddress)), target: packetEndpointContext(topology, resolve(target, targetAddress)),
  }))
  useEffect(() => { reportDraft() }, [source, target, externalAddress, sourceAddress, targetAddress, topology])
  const select = (kind: 'source' | 'target', value: string, change: (value: string) => void) => <label>
    {t(kind === 'source' ? 'Packet source' : 'Packet destination')}
    <select value={value} onChange={(event) => {
      change(event.target.value)
      const subnet = subnetOptions.find((option) => option.key === event.target.value)
      if (subnet) (kind === 'source' ? setSourceAddress : setTargetAddress)(subnet.address ?? '')
    }} aria-label={t(kind === 'source' ? 'Packet source' : 'Packet destination')}>
      <option value="">{t('Select an IP configuration or hypothetical subnet host')}</option>
      {value && !resolve(value, kind === 'source' ? sourceAddress : targetAddress) && <option value={value}>{t('Unavailable')}: {value}</option>}
      <option value="external">{t('Explicit Internet endpoint')}</option>
      {subnetOptions.map((option) => <option key={option.key} value={option.key}>{option.label}{option.reason ? ` (${t('Unavailable')})` : ''}</option>)}
      {kind === 'target' && topology.inventory?.publicIps.map((ip) => <option key={ip.id} value={`public:${ip.id}`}>
        {t('Public ingress frontend')}: {ip.name} ({ip.address ?? t('Address unknown')})
      </option>)}
      {kind === 'target' && lbOptions.find((option) => option.key === value) && !visibleLbs.some((option) => option.key === value)
        && <option value={value}>{lbOptions.find((option) => option.key === value)!.label}</option>}
      {kind === 'target' && visibleLbs.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
      {kind === 'target' && peOptions.find((option) => option.key === value) && !visiblePes.some((option) => option.key === value)
        && <option value={value}>{peOptions.find((option) => option.key === value)!.label}</option>}
      {kind === 'target' && visiblePes.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
      {value && !visible.some((option) => option.key === value) && options.find((option) => option.key === value) && <option value={value}>{options.find((option) => option.key === value)!.label}</option>}
      {visible.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
    </select>
  </label>
  return <section className="packet-panel" aria-label={t('Workload packet probe')} data-testid="packet-flow-panel">
    <h3>{t('Workload packet probe')}</h3>
    <p>{t('Forward/reply routing with explicit Internet egress, public ingress and private-tuple NSGs where supported. Inverse translations are conditional responses, not new reverse initiations; listeners and application delivery remain unassessed.')}</p>
    <form data-learning-anchor={guidanceVnetId ? guidanceAnchor('packet-probe', guidanceVnetId) : undefined} onSubmit={(event) => {
      event.preventDefault()
      try {
        const from = resolve(source, sourceAddress), to = resolve(target, targetAddress)
        if (!from || !to) throw new Error(t('Select both packet endpoints.'))
        for (const endpoint of [from, to]) {
          if (endpoint.kind === 'subnet-host') {
            const reason = subnetHostError(topology, endpoint)
            if (reason) throw new Error(t(reason))
          }
        }
        const packet = {
          source: from, target: to, protocol, sourcePort: Number(sourcePort), destinationPort: Number(destinationPort),
        }
        const observation = session?.learningState?.observation
        setSubmitted({ id: crypto.randomUUID(), key: currentKey, result: tracePacket(topology, packet, simulation),
          observation: observation?.prefix === packetObservationKey(packet) ? { ...observation } : undefined })
        setError('')
      } catch (error) { setError(error instanceof Error ? error.message : t('Packet probe failed.')) }
    }}>
      <div className="flow-presets">
        {options.some((option) => option.key === workloadEndpointKey(haLessonPacket.source))
          && options.some((option) => option.key === workloadEndpointKey(haLessonPacket.target))
          && <button type="button" onClick={() => {
            setSource(workloadEndpointKey(haLessonPacket.source))
            setTarget(workloadEndpointKey(haLessonPacket.target))
            setProtocol(haLessonPacket.protocol); setSourcePort(String(haLessonPacket.sourcePort)); setDestinationPort(String(haLessonPacket.destinationPort))
            setProvenance({ protocol: 'Exact curriculum probe', sourcePort: 'Exact curriculum probe', destinationPort: 'Exact curriculum probe' })
          }}>{t('Exact curriculum probe')}</button>}
        {routeContext && <button type="button" onClick={() => {
          applyEndpoint('source', routeContext); applyEndpoint('target', routeContext.target ?? {})
          if (routeContext.packetEndpoint?.kind === 'external') setExternalAddress(routeContext.packetEndpoint.address)
          else if (routeContext.target?.packetEndpoint?.kind === 'external') setExternalAddress(routeContext.target.packetEndpoint.address)
        }}>{t('Use routing endpoints')}</button>}
      </div>
      {((launchContext?.owner && !source) || (routeContext && (!source || !target)))
        && <p className="flow-provenance">{t('Choose exact packet identities. Subnets, sites and groups are not workload inventory.')}</p>}
      {launchContext?.workloadId && contextPacketEndpoints(topology, launchContext).length > 1 && !source
        && <p className="flow-provenance">{t('Multiple NIC/IP configurations match. Choose an explicit IP configuration; none was selected automatically.')}</p>}
      <label>{t('Search workload endpoints')}<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <p>{t('Showing up to 100 matching IP configurations. Search to narrow the list.')}</p>
      {select('source', source, setSource)}{select('target', target, setTarget)}
      {(['source', 'target'] as const).map((role) => {
        const option = subnetOptions.find((option) => option.key === (role === 'source' ? source : target))
        if (!option) return null
        return <fieldset key={role} data-testid={`hypothetical-${role}`}>
          <legend>{t(role === 'source' ? 'Assumed source host' : 'Assumed destination host')}</legend>
          <label>{t(role === 'source' ? 'Assumed source IPv4 address' : 'Assumed destination IPv4 address')}
            <input required value={role === 'source' ? sourceAddress : targetAddress}
              onChange={(event) => (role === 'source' ? setSourceAddress : setTargetAddress)(event.target.value)} /></label>
          <p>{t('Assumed test endpoint, not a VM or NIC. No inventory is created and address availability is not verified. Only modeled routing and declared subnet filtering are assessed; NIC policy, translation, guest state and application delivery remain unknown.')}</p>
          {option.reason && <p role="status">{t(option.reason)}</p>}
        </fieldset>
      })}
      {(source === 'external' || target === 'external') && <label>{t('External IPv4 address')}<input required value={externalAddress} onChange={(event) => setExternalAddress(event.target.value)} /></label>}
      <div className="flow-traffic-summary" aria-label={t('Traffic summary')}>
        <label>{t('Protocol')}<select aria-label={t('Protocol')} value={protocol} onChange={(event) => { setProtocol(event.target.value as 'tcp' | 'udp'); setProvenance((previous) => ({ ...previous, protocol: 'Explicit traffic values' })) }}><option value="tcp">TCP</option><option value="udp">UDP</option></select><small>{t(provenance.protocol)}</small></label>
        <label>{t('Destination port')}<input aria-label={t('Destination port')} type="number" min="1" max="65535" required value={destinationPort} onChange={(event) => { setDestinationPort(event.target.value); setProvenance((previous) => ({ ...previous, destinationPort: 'Explicit traffic values' })) }} /><small>{t(provenance.destinationPort)}</small></label>
        <code>{protocol.toUpperCase()} {sourcePort} → {destinationPort}</code>
      </div>
      <details className="flow-traffic-details"><summary>{t('Traffic details')}</summary><div>
        <label>{t('Source port')}<input aria-label={t('Source port')} type="number" min="1" max="65535" required value={sourcePort} onChange={(event) => { setSourcePort(event.target.value); setProvenance((previous) => ({ ...previous, sourcePort: 'Explicit traffic values' })) }} /><small>{t(provenance.sourcePort)}</small></label>
      </div></details>
      <p className="flow-provenance">{t('One probe is not proof for all ports, clients or ECMP paths.')}</p>
      <button type="submit">{t('Trace packet routing')}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {submitted && !result && <p role="status">{t('The topology or probe changed. Run the probe again for current evidence.')}</p>}
    {result && <div ref={resultElement} data-testid="packet-flow-result" data-result-id={submitted?.id}
      data-learning-anchor={submitted?.observation?.vnetId
        ? guidanceAnchor('packet-result', submitted.observation.vnetId, submitted.observation.prefix) : undefined}>
      <PacketAssessmentSummary result={result} />
      <p>{t('Symmetry compares stateful inspection, not identical geometry.')}{' '}
        {!result.haPorts && t('No native packet inspection-symmetry assessment is available for this request.')}</p>
      {view !== 'evidence' && <PacketFlowDiagram topology={topology} result={result} onHighlight={onHighlight} summary={false} />}
      {submitted?.observation && session?.learningView?.open && session.learningState?.automatic && !session.learningState.reviewId
        && session.learningState.observation?.token === submitted.observation.token
        && <LearningInspection observation={submitted.observation} prefixPresent={false} onObserve={session.reportLearningObservation} />}
      <div hidden={view === 'topology'}>
      {result.haPorts && <section data-testid="packet-ha-ports-result" aria-label={t('HA ports steering')}>
        <h4>{t('HA ports steering')}: {t(result.haPorts.symmetry)}</h4>
        <p>{t('Original packet addresses and ports are preserved. Backend selection is illustrative; return routing is checked independently. This is not live failover or session continuity.')}</p>
        {(['forward', 'reply'] as const).map((direction) => <div key={direction}>
          <strong>{t(direction === 'forward' ? 'Forward routing' : 'Reply routing')}</strong>
          {result.haPorts![direction].map((assessment, index) => <article key={index}>
            <code>{assessment.loadBalancerId} · {assessment.frontendId} · {assessment.ruleId} · {assessment.poolId}</code>
            <p>{t(assessment.reason)}</p>
            <p>{t('Known eligible backends')}: {assessment.eligible.length}</p>
            {assessment.selected && <p>{t('Illustrative backend')}: <code>{assessment.selected.workloadId} · {assessment.selected.nicId} · {assessment.selected.ipConfigurationId}</code>{' '}
              {onHighlight && <button type="button" onClick={() => onHighlight(assessment.selected!.workloadId, assessment.selected!.nicId)}>{t('Highlight original backend')}</button>}
            </p>}
            <details><summary>{t('Independent probe checks')} ({assessment.probes.length})</summary>
              {assessment.probes.map((probe) => <p key={JSON.stringify(probe.target)}><code>{probe.target.workloadId}</code> · {t(probe.declared)} · {t(probe.eligibility)}
                {probe.checks.map((check, index) => <span key={index}> · <code>{check.nsgId ?? check.target.id} · {check.ruleId}</code>: {t(check.outcome)}</span>)}
              </p>)}
            </details>
          </article>)}
        </div>)}
      </section>}
      {result.ingress && <p><strong>{t(result.target.kind === 'private-endpoint' ? 'Private Link ingress' : result.loadBalancer ? 'Load Balancer ingress' : 'Public ingress')}: {t(result.ingress)}</strong></p>}
      {result.loadBalancer && <section data-testid="packet-lb-result" aria-label={t('Load Balancer selection')}>
        <h4>{t('Load Balancer selection')}: <code>{result.loadBalancer.id} · {result.loadBalancer.ruleId}</code></h4>
        <p>{t('Illustrative new-flow selection, not an observed Azure hash or session. Unknown health stays unknown; client data rules are evaluated separately.')}</p>
        <p>{t('Known eligible backends')}: {result.loadBalancer.eligible.length}</p>
        {result.loadBalancer.selected && <p>{t('Illustrative backend')}: <code>{result.loadBalancer.selected.workloadId} · {result.loadBalancer.selected.nicId} · {result.loadBalancer.selected.ipConfigurationId}</code></p>}
        <details><summary>{t('Independent probe checks')} ({result.loadBalancer.probes.length})</summary>
          {result.loadBalancer.probes.slice(0, 100).map((probe) => <article key={JSON.stringify(probe.target)}>
            <code>{probe.target.workloadId} · {probe.target.nicId}</code>
            <p>{t('Declared backend health (unverified)')}: {t(probe.declared)} · {t(probe.eligibility)}</p>
            {probe.checks.map((check, index) => <p key={index}><code>{check.nsgId ?? 'NSG —'} · {check.ruleId ?? check.target.id}</code> · {t(check.outcome)}: {t(check.reason)}</p>)}
          </article>)}
        </details>
      </section>}
      {result.ingress && result.forward.steps.filter((step) => step.entity.kind === 'workload').map((step) => <p key={step.entity.id}>
        {t('Translated destination')}: <code>{step.entity.id}</code>{' '}
        {onHighlight && <button type="button" onClick={() => onHighlight(step.entity.id)}>{t('Highlight original backend')}</button>}
      </p>)}
      {[result.forward, result.reply].map((leg) => <section key={leg.direction} aria-label={t(leg.direction === 'forward' ? 'Forward routing' : 'Reply routing')}>
        <h4>{t(leg.direction === 'forward' ? 'Forward routing' : 'Reply routing')}: {t(leg.routing)}</h4>
        {leg.tuple && <code>{leg.tuple.protocol.toUpperCase()} {leg.tuple.sourceAddress}:{leg.tuple.sourcePort} → {leg.tuple.destinationAddress}:{leg.tuple.destinationPort}</code>}
        {leg.session && <p><strong>{t('Conditional response, not a new Internet initiation')}</strong></p>}
        {leg.reasons.map((reason) => <p key={reason}>{t(reason)}</p>)}
        <details><summary>{t('Routing evidence')} ({leg.steps.length})</summary>
          <ol>{leg.steps.slice(0, 100).map((step, index) => <li key={index}><code>{step.entity.kind}: {step.entity.id}</code>{' '}{t(step.evidence)}
            {step.tableId && <> · {t('Hub routing table')}: <code>{step.tableId}</code></>}
            {step.before && step.after && tupleText(step.before) !== tupleText(step.after) && <div data-testid="packet-step-tuples">
              <p>{t('Before translation')}: <code>{tupleText(step.before)}</code></p>
              <p>{t('After translation')}: <code>{tupleText(step.after)}</code></p>
            </div>}
            {step.after === null && <strong> {t('Post-boundary tuple unknown')}</strong>}
          </li>)}</ol>
          {leg.steps.length > 100 && <p>{t('Only the first 100 steps are displayed.')}</p>}
        </details>
      </section>)}
      {result.nsg && <section aria-label={t('NSG filtering')} data-testid="packet-nsg-result">
        <h4>{t('NSG filtering')}: {t(result.nsg.forward.outcome)}</h4>
        <p>{t('NSG filtering is separate from effective routes, NAT and application delivery. Each probe assesses a new initiation; edited topology/probes never reuse live or earlier session state.')}</p>
        {(['forward', 'reply'] as const).map((direction) => <details key={direction}>
          <summary>{t(direction === 'forward' ? 'New-flow NSG checks' : 'Response NSG checks')}: {t(result.nsg![direction].outcome)}</summary>
          {result.nsg![direction].conditionalResponse && <p>{t('Conditional response uses the allowed flow record, not newly initiated reverse rules. No live session is observed.')}</p>}
          <ol>{result.nsg![direction].checks.slice(0, 100).map((check, index) => <li key={index}>
            <code>{check.owner.id} · {check.target.kind}: {check.target.id} · {check.direction} · {check.nsgId ?? 'NSG —'}</code>
            <p><code>{tupleText(check.tuple)}</code></p>
            {check.ruleId && <p><code>{check.priority} · {check.ruleId}</code></p>}
            <p>{t(check.outcome)}: {t(check.reason)}</p>
            {check.uncertainty && <p>{t('Illustrative translated fields are not compared as exact addresses or ports.')}</p>}
          </li>)}</ol>
        </details>)}
      </section>}
      {view === 'evidence' && result.limitations.length > 0 && <details><summary>{t('Assessment boundaries')}</summary>
        <ul>{result.limitations.map((limitation) => <li key={limitation}>{t(limitation)}</li>)}</ul>
      </details>}
      <p><strong>{t(result.security === 'denied' ? 'NSG denies this new flow; effective routes are retained.'
        : result.translation === 'dnat' || result.translation === 'snat-dnat' ? 'Explicit ingress translation assessed; listener and application delivery remain unassessed.'
        : result.translation === 'snat' ? 'Illustrative SNAT configured; delivery and security readiness: not assessed'
        : result.translation === 'none' ? 'Configured SNAT does not apply; delivery and security readiness: not assessed'
          : 'Delivery, security and translation readiness: not assessed')}</strong></p>
      </div>
    </div>}
  </section>
}
