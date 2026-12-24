import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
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
import { azContextEndpointKey, azEndpointContext, canonicalJson, contextPacketEndpoints, exactContextPacketKey, packetEndpointContext, type FlowLaunchContext, type FlowRoutingDraft, type FlowView } from './flow-explorer'
import { flowPacketEndpoint } from './flow-packet-endpoint'
import { haLessonPacket } from './ha-packet-preset'
import { workloadEndpointKey } from './inventory'
import { PacketAssessmentSummary, PacketFlowDiagram } from './PacketFlowDiagram'
import { subnetHostCandidate, subnetHostError } from './subnet-host'
import { siteHostError } from './site-host'
import { traceVpnNatPacket, type VpnNatPacketRequest, type VpnNatPacketResult } from './vpn-nat-packet'
import { VpnNatFlowDiagram } from './VpnNatFlowDiagram'
import { contains, ipv4 } from './validation'
import { ReportProblem } from './FeedbackEntry'

const tupleText = (tuple: FiveTuple) => `${tuple.protocol.toUpperCase()} ${tuple.sourceAddress}:${tuple.sourcePort} -> ${tuple.destinationAddress}:${tuple.destinationPort}`
const unavailableHypothetical = 'The hypothetical host is no longer available. Choose an original workload IP configuration or an empty subnet.'
class FlowInputError extends Error {}

export function PacketFlowPanel({ topology, topologyRevision = 0, simulation, onHighlight, guidanceVnetId, launchContext, routeContext,
  view = 'hops', outputControls, active = true, onResult, onDraftEndpoints, onDraftChange, routing, trafficDetails = true, onTrafficDetails }: {
  topology: InventoryTopology; topologyRevision?: number; simulation: Simulation | AzSimulationResult; onHighlight?: (id: string, nicId?: string) => void; guidanceVnetId?: string; launchContext?: PacketTraceContext
  routeContext?: FlowLaunchContext; view?: FlowView; active?: boolean; onResult?: (result?: PacketResult) => void
  onDraftEndpoints?: (context: FlowLaunchContext) => void
  onDraftChange?: () => void
  outputControls?: ReactNode
  routing?: FlowRoutingDraft
  trafficDetails?: boolean
  onTrafficDetails?: (enabled: boolean) => void
}) {
  const session = useWorkspaceSession(), resultElement = useRef<HTMLDivElement>(null)
  const options = packetEndpointOptions(topology, t('Address unknown'))
  const [source, setSource] = useWorkspaceEditorState('flow.packet.source', '')
  const [target, setTarget] = useWorkspaceEditorState('flow.packet.target', '')
  const [externalAddress, setExternalAddress] = useWorkspaceEditorState('flow.packet.external', '')
  const [sourceAddress, setSourceAddress] = useWorkspaceEditorState('flow.packet.sourceAddress', '')
  const [targetAddress, setTargetAddress] = useWorkspaceEditorState('flow.packet.targetAddress', '')
  const [error, setError] = useState<{ message: string; execution?: boolean }>()
  const subnetOptions = topology.version === 2 ? topology.vnets.flatMap((vnet) => vnet.subnets
    .filter((subnet) => contextPacketEndpoints(topology, { owner: { kind: 'vnet', id: vnet.id }, subnetId: subnet.id }).length === 0)
    .map((subnet) => ({
      key: JSON.stringify(['subnet-host', vnet.id, subnet.id]), owner: { kind: 'vnet' as const, id: vnet.id }, subnetId: subnet.id,
      label: `${t('Hypothetical subnet host')}: ${vnet.name} / ${subnet.name} (${subnet.prefix})`,
      ...subnetHostCandidate(topology, { kind: 'vnet', id: vnet.id }, subnet.id),
    }))) : []
  const [protocol, setProtocol] = useWorkspaceEditorState<'' | 'tcp' | 'udp'>('flow.packet.protocol', '')
  const [sourcePort, setSourcePort] = useWorkspaceEditorState('flow.packet.sourcePort', '')
  const [destinationPort, setDestinationPort] = useWorkspaceEditorState('flow.packet.destinationPort', '')
  const [vpnNat, setVpnNat] = useWorkspaceEditorState('flow.vpn.enabled', false)
  const [vpnConnectionId, setVpnConnectionId] = useWorkspaceEditorState('flow.vpn.connection', '')
  const [vpnDirection, setVpnDirection] = useWorkspaceEditorState<'' | 'ingress' | 'egress'>('flow.vpn.direction', '')
  const [vpnSourceAddress, setVpnSourceAddress] = useWorkspaceEditorState('flow.vpn.sourceAddress', '')
  const [vpnTargetAddress, setVpnTargetAddress] = useWorkspaceEditorState('flow.vpn.targetAddress', '')
  const [vpnSubmitted, setVpnSubmitted] = useWorkspaceEditorState<{
    key: string; request: VpnNatPacketRequest; result: VpnNatPacketResult; invalidated?: boolean; originalSource: string; originalTarget: string
  }>('flow.vpn.submitted')
  const vpnConnections = topology.version === 2 ? topology.vpnConnections.filter((connection) => connection.nat) : []
  const [provenance, setProvenance] = useWorkspaceEditorState('flow.packet.provenance', {
    protocol: 'Representative preset', sourcePort: 'Representative preset', destinationPort: 'Representative preset',
  })
  const endpointKey = (context: PacketTraceContext) => {
    if (context.routeKey && routing?.options.some((option) => option.key === context.routeKey)) return context.routeKey
    const routeKey = routing && azContextEndpointKey(topology, routing.options, context)
    if (routeKey) return routeKey
    const endpoint = context.packetEndpoint
    const key = endpoint?.kind === 'external' ? 'external' : endpoint?.kind === 'public-ip' ? `public:${endpoint.publicIpId}`
      : endpoint?.kind === 'load-balancer' ? JSON.stringify(['lb', endpoint.loadBalancerId, endpoint.frontendId])
      : endpoint?.kind === 'private-endpoint' ? JSON.stringify(['private-endpoint', endpoint.privateEndpointId])
      : endpoint?.kind === 'subnet-host' ? JSON.stringify(['subnet-host', endpoint.owner.id, endpoint.subnetId])
      : !context.workloadId && !context.nicId && !context.ipConfigurationId && context.owner?.kind === 'vnet' && context.subnetId
        ? JSON.stringify(['subnet-host', context.owner.id, context.subnetId])
      : exactContextPacketKey(topology, context)
    return key.startsWith('["subnet-host",') && !subnetOptions.some((option) => option.key === key) ? '' : key
  }
  const applyEndpoint = (role: 'source' | 'target', context: PacketTraceContext) => {
    const key = endpointKey(context)
    if (!key && (context.packetEndpoint?.kind === 'subnet-host'
      || context.subnetId && !context.workloadId && !context.nicId && !context.ipConfigurationId)) setError({ message: t(unavailableHypothetical) })
    if (role === 'source') setSource(key)
    else setTarget(key)
    if (context.routeKey || context.siteId) (role === 'source' ? setSourceAddress : setTargetAddress)(context.address ?? '')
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
  for (const [key, change, changeAddress] of [[source, setSource, setSourceAddress], [target, setTarget, setTargetAddress]] as const) {
    if (key.startsWith('["subnet-host",') && !subnetOptions.some((option) => option.key === key)) {
      change(''); changeAddress(''); setError({ message: t(unavailableHypothetical) })
    }
  }
  const [consumedContextKey, setConsumedContextKey] = useWorkspaceEditorState('flow.packet.contextKey', '')
  const launchContextKey = launchContext ? launchContext.requestId ?? JSON.stringify(launchContext) : ''
  if (launchContext && consumedContextKey !== launchContextKey) {
    setConsumedContextKey(launchContextKey)
    const hasEndpointContext = (context?: PacketTraceContext) => !!context && (
      context.routeKey || context.workloadId || context.nicId || context.ipConfigurationId || context.subnetId || context.packetEndpoint)
    if (hasEndpointContext(launchContext) || launchContext.role) applyEndpoint(launchContext.role === 'target' ? 'target' : 'source', launchContext)
    if (launchContext.target && hasEndpointContext(launchContext.target)) applyEndpoint('target', launchContext.target)
    if (launchContext.packetEndpoint?.kind === 'external') setExternalAddress(launchContext.packetEndpoint.address)
    else if (launchContext.target?.packetEndpoint?.kind === 'external') setExternalAddress(launchContext.target.packetEndpoint.address)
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
  const [submitted, setSubmitted] = useWorkspaceEditorState<{
    id: string; key: string; result: PacketResult; invalidated?: boolean; observation?: LearningObservation
  }>('flow.packet.submitted')
  const invalidateSubmitted = () => {
    setSubmitted(previous => previous ? { ...previous, invalidated: true } : previous)
    setVpnSubmitted(previous => previous ? { ...previous, invalidated: true } : previous)
    onDraftChange?.()
  }
  const currentKeyParts = [topologyRevision, { ...topology, bestPracticeAcknowledgements: undefined },
    source, target, externalAddress, sourceAddress, targetAddress, trafficDetails, protocol, sourcePort, destinationPort,
    vpnNat, vpnConnectionId, vpnDirection, vpnSourceAddress, vpnTargetAddress]
  const currentKey = canonicalJson(currentKeyParts)
  const result = trafficDetails && !vpnNat && submitted?.key === currentKey && !submitted.invalidated ? submitted.result : undefined
  const stale = !!submitted && (submitted.key !== currentKey || !!submitted.invalidated)
  const vpnResult = trafficDetails && vpnNat && vpnSubmitted?.key === currentKey && !vpnSubmitted.invalidated ? vpnSubmitted.result : undefined
  const vpnResultConnection = vpnSubmitted && vpnConnections.find((connection) => connection.id === vpnSubmitted.request.connectionId)
  const vpnStale = trafficDetails && vpnNat && !!vpnSubmitted && (vpnSubmitted.key !== currentKey || !!vpnSubmitted.invalidated)
  useEffect(() => { onResult?.(active ? result : undefined) }, [active, result, onResult])
  useEffect(() => {
    if (active && result && submitted?.observation) resultElement.current?.scrollIntoView({ block: 'start' })
  }, [active, result, submitted])
  const lbOptions = (topology.inventory?.loadBalancers ?? []).flatMap((lb) => lb.frontends.filter((frontend) => frontend.kind === 'private')
    .map((frontend) => ({ key: JSON.stringify(['lb', lb.id, frontend.id]), ref: { kind: 'load-balancer' as const, loadBalancerId: lb.id, frontendId: frontend.id },
      label: `${t('Internal LB frontend')}: ${lb.name} / ${frontend.name} (${frontend.kind === 'private' ? frontend.privateIp ?? t('Address unknown') : ''})` })))
  const peOptions = topology.version === 2 ? topology.vnets.flatMap((vnet) => vnet.subnets.flatMap((subnet) => (subnet.privateEndpoints ?? [])
    .map((endpoint) => ({ key: JSON.stringify(['private-endpoint', endpoint.id]),
      ref: { kind: 'private-endpoint' as const, privateEndpointId: endpoint.id },
      label: `${t('Private Endpoint')}: ${endpoint.name} (${endpoint.ipAddress}) [${vnet.name} / ${vnet.id}]` })))) : []
  const routeOptionKeys = new Set(routing?.options.map((option) => option.key) ?? [])
  const packetOnlyWorkloads = options.filter((option) => !routeOptionKeys.has(option.key))
  const resolve = (key: string, address: string): PacketEndpoint | undefined => {
    if (routing?.options.some((option) => option.key === key)) return flowPacketEndpoint(topology, context(key, address), address).endpoint
    if (key === 'external') return { kind: 'external', address: externalAddress }
    if (key.startsWith('public:')) return topology.inventory?.publicIps.some((ip) => ip.id === key.slice('public:'.length))
      ? { kind: 'public-ip', publicIpId: key.slice('public:'.length) } : undefined
    const subnet = subnetOptions.find((option) => option.key === key)
    if (subnet) return { kind: 'subnet-host', owner: subnet.owner, subnetId: subnet.subnetId, address }
    return peOptions.find((option) => option.key === key)?.ref
      ?? lbOptions.find((option) => option.key === key)?.ref ?? options.find((option) => option.key === key)?.ref
  }
  const context = (key: string, address: string) => {
    const option = routing?.options.find((option) => option.key === key)
    if (!option) return packetEndpointContext(topology, resolve(key, address))
    const endpointContext = { ...azEndpointContext(topology, option),
      ...(option.ref.kind === 'internet' ? { packetEndpoint: { kind: 'external' as const, address: address || option.defaultIp } } : {}),
      address: address || option.defaultIp,
      addressIsRepresentative: !address && option.group !== 'named-workload' && option.group !== 'p2s-client' }
    if (trafficDetails) {
      const resolution = flowPacketEndpoint(topology, endpointContext, address)
      if (resolution.hypothetical && resolution.address) {
        return { ...endpointContext, address: resolution.address, addressIsRepresentative: false }
      }
    }
    return endpointContext
  }
  const reportDraft = useEffectEvent(() => {
    const from = context(source, sourceAddress), to = context(target, targetAddress)
    onDraftEndpoints?.({ ...from, target: to })
    if (routing?.grouped) return
    if (routing && (routing.sourceKey !== (from.routeKey ?? '') || routing.targetKey !== (to.routeKey ?? '')
      || routing.sourceAddress !== (from.address ?? '') || routing.targetAddress !== (to.address ?? ''))) {
      routing.onChange(from, to)
    }
  })
  useEffect(() => { reportDraft() }, [source, target, externalAddress, sourceAddress, targetAddress, topology, trafficDetails])
  const select = (kind: 'source' | 'target', value: string, change: (value: string) => void) => <label>
    {t(kind === 'source' ? 'Source endpoint' : 'Destination endpoint')}
    <select value={value} data-testid={routing ? kind === 'source' ? 'aznet-trace-source-select' : 'aznet-trace-dest-select' : undefined}
      onChange={(event) => {
      change(event.target.value)
      invalidateSubmitted()
      setError(undefined)
      const subnet = subnetOptions.find((option) => option.key === event.target.value)
      ;(kind === 'source' ? setSourceAddress : setTargetAddress)(subnet?.address ?? '')
      if (routing?.grouped) routing.onChange(
        kind === 'source' ? context(event.target.value, '') : context(source, sourceAddress),
        kind === 'target' ? context(event.target.value, '') : context(target, targetAddress),
      )
    }} aria-label={t(kind === 'source' ? 'Packet source' : 'Packet destination')}>
      <option value="">{t('Select an IP configuration or hypothetical subnet host')}</option>
      {value && !routeOptionKeys.has(value) && !resolve(value, kind === 'source' ? sourceAddress : targetAddress) && <option value={value}>{t('Unavailable')}: {value}</option>}
      {routing ? <>
        {trafficDetails && <option value="external">{t('Explicit Internet endpoint')} ({t('Packet-only endpoint')})</option>}
        {routing.options.map((option) =>
          <option key={option.key} value={option.key}>{option.label} ({t('Route query')})</option>)}
        {packetOnlyWorkloads.map((option) =>
          <option key={option.key} value={option.key}>{option.label} ({t('Packet-only endpoint')})</option>)}
        {kind === 'target' && topology.inventory?.publicIps.map((ip) => <option key={ip.id} value={`public:${ip.id}`}>
          {t('Public ingress frontend')}: {ip.name} ({ip.address ?? t('Address unknown')})
        </option>)}
        {kind === 'target' && lbOptions.map((option) => <option key={option.key} value={option.key}>{option.label} ({t('Packet-only endpoint')})</option>)}
        {kind === 'target' && peOptions.map((option) => <option key={option.key} value={option.key}>{option.label} ({t('Packet-only endpoint')})</option>)}
      </>
        : <>
          <option value="external">{t('Explicit Internet endpoint')}</option>
          {subnetOptions.map((option) => <option key={option.key} value={option.key}>{option.label}{option.reason ? ` (${t('Unavailable')})` : ''}</option>)}
          {kind === 'target' && topology.inventory?.publicIps.map((ip) => <option key={ip.id} value={`public:${ip.id}`}>
            {t('Public ingress frontend')}: {ip.name} ({ip.address ?? t('Address unknown')})
          </option>)}
          {kind === 'target' && lbOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          {kind === 'target' && peOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
        </>}
    </select>
  </label>
  return <section className="packet-panel" aria-label={t('Workload packet probe')} data-testid="packet-flow-panel">
    <h3>{t('Flow')}</h3>
    <p>{t('Choose endpoints, then Run. Add exact traffic details only when needed. Routing reachability does not establish application delivery.')}</p>
    <form data-learning-anchor={guidanceVnetId ? guidanceAnchor('packet-probe', guidanceVnetId) : undefined} onSubmit={(event) => {
      event.preventDefault()
      try {
        if (!trafficDetails && routing) {
          const routeError = routing.onRun()
          if (routeError) throw new FlowInputError(t(routeError))
          setError(undefined)
          return
        }
        if (vpnNat) {
          if (topology.version !== 2 || !vpnConnectionId || !vpnDirection || !protocol
            || !sourcePort.trim() || !destinationPort.trim()) throw new FlowInputError(t('Choose a VPN connection, crossing direction and complete traffic details.'))
          const connection = vpnConnections.find((connection) => connection.id === vpnConnectionId)
          const siteOption = routing?.options.find((option) => option.key === (vpnDirection === 'ingress' ? source : target))
          if (!connection || siteOption?.ref.kind !== 'site' || siteOption.ref.siteId !== connection.siteId) {
            throw new FlowInputError(t('The selected site must belong to the original VPN connection and crossing direction.'))
          }
          const azureContext = context(vpnDirection === 'ingress' ? target : source, '')
          const azureSubnet = topology.vnets.find((vnet) => vnet.id === azureContext.owner?.id)?.subnets.find((subnet) => subnet.id === azureContext.subnetId)
          if (azureContext.owner?.kind !== 'vnet' || !azureSubnet || azureContext.workloadId && !azureContext.address) {
            throw new FlowInputError(t('Select an original Azure subnet or a workload with a declared address for this VPN crossing.'))
          }
          const request: VpnNatPacketRequest = { connectionId: vpnConnectionId, direction: vpnDirection, tuple: {
            sourceAddress: vpnSourceAddress, destinationAddress: vpnTargetAddress, protocol,
            sourcePort: Number(sourcePort), destinationPort: Number(destinationPort),
          } }
          const assessed = traceVpnNatPacket(topology, request, 'subnetTables' in simulation ? simulation : undefined)
          const azureAddress = vpnDirection === 'ingress' ? assessed.forward.tuple?.destinationAddress : request.tuple.sourceAddress
          if (assessed.forward.routing === 'reachable') {
            if (!azureAddress || !contains(azureSubnet.prefix, ipv4(azureAddress)!)
              || azureContext.workloadId && azureContext.address !== azureAddress) {
              throw new FlowInputError(t('The VPN tuple does not match the selected original Azure endpoint after translation.'))
            }
            if (!azureContext.workloadId) {
              const reason = subnetHostError(topology, { kind: 'subnet-host', owner: azureContext.owner,
                subnetId: azureSubnet.id, address: azureAddress })
              if (reason) throw new FlowInputError(t(reason))
            }
          }
          setVpnSubmitted({ key: currentKey, request, result: assessed,
            originalSource: routing?.options.find((option) => option.key === source)?.label ?? source,
            originalTarget: routing?.options.find((option) => option.key === target)?.label ?? target })
          setSubmitted(undefined)
          setError(undefined)
          return
        }
        const from = resolve(source, sourceAddress), to = resolve(target, targetAddress)
        if (!from || !to) {
          const reason = [[source, sourceAddress], [target, targetAddress]].map(([key, address]) =>
            routing?.options.some((option) => option.key === key) ? flowPacketEndpoint(topology, context(key, address), address).reason : undefined).find(Boolean)
          throw new FlowInputError(t(reason ?? 'These route-only endpoints require explicit packet identities before exact traffic checks. No workload is selected automatically.'))
        }
        if (!protocol || !sourcePort.trim() || !destinationPort.trim()) throw new FlowInputError(t('Choose TCP or UDP and both ports. The exact traffic draft is incomplete.'))
        for (const endpoint of [from, to]) {
          if (endpoint.kind === 'subnet-host') {
            const reason = subnetHostError(topology, endpoint)
            if (reason) throw new FlowInputError(t(reason))
          }
          if (endpoint.kind === 'site-host') {
            const reason = siteHostError(topology, endpoint)
            if (reason) throw new FlowInputError(t(reason))
          }
        }
        const routeError = routing?.onRun()
        if (routeError) throw new FlowInputError(t(routeError))
        const packet = {
          source: from, target: to, protocol, sourcePort: Number(sourcePort), destinationPort: Number(destinationPort),
        }
        const observation = session?.learningState?.observation
        setSubmitted({ id: crypto.randomUUID(), key: currentKey, result: tracePacket(topology, packet, simulation),
          observation: observation?.prefix === packetObservationKey(packet) ? { ...observation } : undefined })
        setError(undefined)
      } catch (error) {
        if (vpnNat) setVpnSubmitted(previous => previous ? { ...previous, invalidated: true } : previous)
        setError({ message: error instanceof Error ? error.message : t('Packet probe failed.'), execution: !(error instanceof FlowInputError) })
      }
    }}>
      {trafficDetails && <div className="flow-presets">
        <button type="button" onClick={() => {
          invalidateSubmitted()
          setProtocol('tcp'); setSourcePort('49152'); setDestinationPort('443')
          setProvenance({ protocol: 'Representative preset', sourcePort: 'Representative preset', destinationPort: 'Representative preset' })
        }}>{t('Use representative TCP 49152 → 443')}</button>
        {options.some((option) => option.key === workloadEndpointKey(haLessonPacket.source))
          && options.some((option) => option.key === workloadEndpointKey(haLessonPacket.target))
          && <button type="button" onClick={() => {
            invalidateSubmitted()
            setSource(workloadEndpointKey(haLessonPacket.source))
            setTarget(workloadEndpointKey(haLessonPacket.target))
            setProtocol(haLessonPacket.protocol); setSourcePort(String(haLessonPacket.sourcePort)); setDestinationPort(String(haLessonPacket.destinationPort))
            setProvenance({ protocol: 'Exact curriculum probe', sourcePort: 'Exact curriculum probe', destinationPort: 'Exact curriculum probe' })
          }}>{t('Exact curriculum probe')}</button>}
      </div>}
      {((launchContext?.owner && !source) || (routeContext && (!source || !target)))
        && <p className="flow-provenance">{t('Choose exact packet identities. Subnets, sites and groups are not workload inventory.')}</p>}
      {launchContext?.workloadId && contextPacketEndpoints(topology, launchContext).length > 1 && !source
        && <p className="flow-provenance">{t('Multiple NIC/IP configurations match. Choose an explicit IP configuration; none was selected automatically.')}</p>}
      {select('source', source, setSource)}{select('target', target, setTarget)}
      {(['source', 'target'] as const).map((role) => {
        const key = role === 'source' ? source : target
        const address = role === 'source' ? sourceAddress : targetAddress
        const option = routing?.options.find((option) => option.key === key)
        const endpoint = resolve(key, address)
        if (option?.group === 'named-workload' || endpoint?.kind === 'workload') return <p key={role} className="flow-provenance">
          {t(role === 'source' ? 'Source' : 'Destination')}: <code>{context(key, vpnNat ? '' : address).address ?? t('Address unknown')}</code> ({t('Declared configuration')})
        </p>
        if (trafficDetails && vpnNat) return null
        if (!option) return null
        const resolution = flowPacketEndpoint(topology, context(key, address), address)
        if (resolution.hypothetical) return <fieldset key={role} data-testid={`hypothetical-${role}`}>
          <legend>{t(role === 'source' ? 'Assumed source host' : 'Assumed destination host')}</legend>
          <label>{t(role === 'source' ? 'Assumed source IPv4 address' : 'Assumed destination IPv4 address')}
            <input required inputMode="decimal" value={address || resolution.address || ''}
              onChange={(event) => { invalidateSubmitted(); (role === 'source' ? setSourceAddress : setTargetAddress)(event.target.value) }} />
          </label>
          <p>{t('Assumed test endpoint, not a VM or NIC. No inventory is created and address availability is not verified. Only modeled routing and declared subnet filtering are assessed; NIC policy, translation, guest state and application delivery remain unknown.')}</p>
          {resolution.reason && <p role="status">{t(resolution.reason)}</p>}
        </fieldset>
        return <label key={role}>{t(role === 'source' ? 'Query source IPv4 address' : 'Lookup destination IPv4 address')}
          <input aria-label={t(role === 'source' ? 'Query source IPv4 address' : 'Lookup destination IPv4 address')}
            data-testid={role === 'source' ? 'aznet-trace-source-ip' : 'aznet-trace-custom-ip'}
            placeholder={option.defaultIp} value={address}
            onChange={(event) => { invalidateSubmitted(); (role === 'source' ? setSourceAddress : setTargetAddress)(event.target.value) }} />
          <small>{t(address ? 'Explicit traffic values' : 'Representative prefix address')}</small>
        </label>
      })}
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
      {(source === 'external' || target === 'external') && <label>{t('External IPv4 address')}<input required value={externalAddress}
        onChange={(event) => { invalidateSubmitted(); setExternalAddress(event.target.value) }} /></label>}
      {onTrafficDetails && <label className="flow-provenance"><span><input type="checkbox" checked={trafficDetails}
        onChange={(event) => { invalidateSubmitted(); onTrafficDetails(event.target.checked); setError(undefined) }} /> {t('Add traffic details')}</span>
        <small>{t('Without traffic details: routing only. Exact checks require TCP/UDP and both ports; no implicit HTTPS tuple.')}</small></label>}
      {routing?.grouped && <p className="flow-provenance">{t('Group scope retains route analysis. Select an explicit pair before adding exact traffic details.')}</p>}
      {trafficDetails && <div className="flow-traffic-summary" aria-label={t('Traffic summary')}>
        <label>{t('Protocol')}<select required aria-label={t('Protocol')} value={protocol} onChange={(event) => { invalidateSubmitted(); setProtocol(event.target.value as '' | 'tcp' | 'udp'); setProvenance((previous) => ({ ...previous, protocol: 'Explicit traffic values' })) }}><option value="">{t('Choose protocol')}</option><option value="tcp">TCP</option><option value="udp">UDP</option></select><small>{t(provenance.protocol)}</small></label>
        <label>{t('Destination port')}<input aria-label={t('Destination port')} type="number" min="1" max="65535" required value={destinationPort} onChange={(event) => { invalidateSubmitted(); setDestinationPort(event.target.value); setProvenance((previous) => ({ ...previous, destinationPort: 'Explicit traffic values' })) }} /><small>{t(provenance.destinationPort)}</small></label>
        <code>{protocol.toUpperCase()} {sourcePort} → {destinationPort}</code>
        <label>{t('Source port')}<input aria-label={t('Source port')} type="number" min="1" max="65535" required value={sourcePort} onChange={(event) => { invalidateSubmitted(); setSourcePort(event.target.value); setProvenance((previous) => ({ ...previous, sourcePort: 'Explicit traffic values' })) }} /><small>{t(provenance.sourcePort)}</small></label>
      </div>}
      {trafficDetails && <p className="flow-provenance">{t('One probe is not proof for all ports, clients or ECMP paths.')}</p>}
      {trafficDetails && routing && topology.version === 2 && (vpnConnections.length > 0 || vpnNat) && <fieldset className="flow-traffic-details">
        <legend>{t('VPN NAT crossing')}</legend>
        <label><input type="checkbox" checked={vpnNat} onChange={(event) => { invalidateSubmitted(); setVpnNat(event.target.checked) }} />
          {t('Assess connection-owned VPN NAT')}</label>
        {vpnNat && <>
          <p>{t('Select the original connection and crossing direction explicitly. Endpoint addresses do not select a gateway.')}</p>
          <p>{t('Enter the initiator-visible destination, using the external mapping when required. Native route tables, UDRs, peering and hub association still decide the path; NAT does not create routes.')}</p>
          <div>
          <label>{t('VPN NAT connection')}<select aria-label={t('VPN NAT connection')} required value={vpnConnectionId} onChange={(event) => { invalidateSubmitted(); setVpnConnectionId(event.target.value) }}>
            <option value="">{t('Select original VPN connection')}</option>
            {vpnConnectionId && !vpnConnections.some((connection) => connection.id === vpnConnectionId)
              && <option value={vpnConnectionId}>{t('Unavailable')}: {vpnConnectionId}</option>}
            {vpnConnections.map((connection) => <option key={connection.id} value={connection.id}>
              {connection.name} · {connection.id} · {connection.siteId} → {connection.targetId}
            </option>)}
          </select></label>
          <label>{t('VPN initiation direction')}<select aria-label={t('VPN initiation direction')} required value={vpnDirection} onChange={(event) => { invalidateSubmitted(); setVpnDirection(event.target.value as '' | 'ingress' | 'egress') }}>
            <option value="">{t('Choose crossing direction')}</option>
            <option value="ingress">{t('Branch to Azure')}</option><option value="egress">{t('Azure to branch')}</option>
          </select></label>
          <label>{t('VPN source IPv4')}<input aria-label={t('VPN source IPv4')} required value={vpnSourceAddress}
            onChange={(event) => { invalidateSubmitted(); setVpnSourceAddress(event.target.value) }} /></label>
          <label>{t('VPN destination IPv4')}<input aria-label={t('VPN destination IPv4')} required value={vpnTargetAddress}
            onChange={(event) => { invalidateSubmitted(); setVpnTargetAddress(event.target.value) }} /></label>
          </div>
          <p>{t('These explicit boundary inputs do not replace the selected original endpoints or imply deployed workload addresses.')}</p>
          <p>{t('VPN routing and translation only; security and application delivery are not assessed.')}</p>
        </>}
      </fieldset>}
      {trafficDetails && !vpnNat && (['source', 'target'] as const).map((role) => {
        const key = role === 'source' ? source : target
        const address = role === 'source' ? sourceAddress : targetAddress
        const option = routing?.options.find((option) => option.key === key)
        const reason = option && !resolve(key, address) ? flowPacketEndpoint(topology, context(key, address), address).reason : undefined
        return reason && <p key={role} role="status" className="flow-provenance">
          {t(role === 'source' ? 'Source' : 'Destination')}: {t(reason)}
        </p>
      })}
      {routing && [[source, sourceAddress], [target, targetAddress]].some(([key, address]) => key && !routeOptionKeys.has(key) && !resolve(key, address)) && <p role="status" className="flow-provenance">
        {t('The previously selected endpoint is unavailable. Choose another endpoint.')}
      </p>}
      {routing && [[source, sourceAddress], [target, targetAddress]].some(([key, address]) => key && !routeOptionKeys.has(key) && resolve(key, address)) && <p role="status" className="flow-provenance">
        {t('Packet-only endpoints retain their explicit service or workload identity. Separate route analysis is unavailable for this selection.')}
      </p>}
      <button type="submit" data-testid={!trafficDetails ? 'aznet-run-trace-btn' : 'flow-run'}
        disabled={!source || !target || !!routing?.grouped
          || !trafficDetails && !!routing && (!routeOptionKeys.has(source) || !routeOptionKeys.has(target))
          || trafficDetails && (!protocol || !sourcePort || !destinationPort)
          || trafficDetails && vpnNat && (!vpnConnectionId || !vpnDirection || !vpnSourceAddress || !vpnTargetAddress)}>
        {t('Run')}
      </button>
    </form>
    {error && <><p role="alert">{error.message}</p>{error.execution && <ReportProblem failure="flow-execution-failed" />}</>}
    {stale && <p role="status">{t('The topology or probe changed. Run the probe again for current evidence.')}</p>}
    {vpnStale && <p role="status">{t('Inputs or topology changed. Run Flow again for current evidence.')}</p>}
    {vpnResult && vpnSubmitted && vpnResultConnection
      && <VpnNatFlowDiagram connection={vpnResultConnection}
        request={vpnSubmitted.request} result={vpnResult} originalSource={vpnSubmitted.originalSource}
        originalTarget={vpnSubmitted.originalTarget} />}
    {!trafficDetails && routing?.stale && <p role="status">{t('The topology or flow changed. Run again for current routing evidence.')}</p>}
    {result && <div ref={resultElement} data-testid="packet-flow-result" data-result-id={submitted?.id}
      data-learning-anchor={submitted?.observation?.vnetId
        ? guidanceAnchor('packet-result', submitted.observation.vnetId, submitted.observation.prefix) : undefined}>
      <PacketAssessmentSummary result={result} />
      <p>{t('Symmetry compares stateful inspection, not identical geometry.')}{' '}
        {!result.haPorts && t('No native packet inspection-symmetry assessment is available for this request.')}</p>
      {outputControls}
      {view !== 'evidence' && <PacketFlowDiagram topology={topology} result={result} onHighlight={onHighlight} summary={false} />}
      {submitted?.observation && session?.learningView?.open && session.learningState?.automatic && !session.learningState.reviewId
        && session.learningState.observation?.token === submitted.observation.token
        && <LearningInspection observation={submitted.observation} prefixPresent={false} onObserve={session.reportLearningObservation} />}
      <details className="flow-all-evidence"><summary>{t('All evidence')}</summary>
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
                {probe.vmFailure && <> · {t('Simulated VM failure')}</>}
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
            {probe.vmFailure && <p>{t('Simulated VM failure')}</p>}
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
            {step.nvaInterfaces && <p data-testid="packet-nva-interfaces">
              {t('Ingress interface')}: <code>{step.nvaInterfaces.ingress.id} · {step.nvaInterfaces.ingress.nicId}/{step.nvaInterfaces.ingress.ipConfigurationId}</code>
              {step.nvaInterfaces.egress && <> → {t('Egress interface')}: <code>{step.nvaInterfaces.egress.id} · {step.nvaInterfaces.egress.nicId}/{step.nvaInterfaces.egress.ipConfigurationId}</code></>}
              {step.nvaInterfaces.guestRouteId && <> · {t('Guest route')}: <code>{step.nvaInterfaces.guestRouteId}</code></>}
            </p>}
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
      </details>
    </div>}
  </section>
}
