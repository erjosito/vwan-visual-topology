import { cidr, ipv4, contains, validateTopology } from '../validation'
import { simulate } from '../routing'
import { analyzeRouting, validateDiagnosticsProfile } from '../diagnostics'
import { parseAzNetTopology } from '../azure-net/admission'
import { validateAzNetTopology } from '../azure-net/model'
import { simulateAzNet, traceAzNetPair } from '../azure-net/engine'
import { getAzNetEndpoints, azEndpointKey } from '../azure-net/endpoints'
import { contractVersion, engineVersion, platformLimits, platformModes, platformOperations, supportedContractVersions } from './contract'
import type { Assessment, FlowRequirement, PlatformDocument, PlatformRequest, PlatformResult, Requirement } from './contract'
import type { AzEndpointRef } from '../azure-net/engine'
import { tracePacket, validatePacketRequest } from '../packet-flow'
import { traceVpnNatPacket, validateVpnNatPacketRequest } from '../vpn-nat-packet'
import { assessPacket } from './packet-assessment'
import { evaluateApplication, validateApplicationRequest } from '../application'
import { inspectAzBgp, inspectVwanBgp } from '../bgp-neighbors'
import { routeCoverage } from './routing-coverage'
import { unscopedRoutingLimitations } from '../routing-evidence'
import { revisionOf } from './revision'
import { vpnTunnelKey } from '../azure-net/vpn-sessions'
import { compareVpnSnapshots } from '../azure-net/vpn-migration'
export { revisionOf } from './revision'

export function admitJson(input: unknown): string {
  let items = 0
  const visit = (value: unknown, depth: number) => {
    if (++items > 100_000 || depth > 32) throw new Error('JSON depth/item limit exceeded.')
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Finite JSON numbers required.')
    if (typeof value === 'string' && (value.length > platformLimits.maxInputBytes || value.includes('\0'))) throw new Error('Invalid JSON string.')
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return
    if (Array.isArray(value)) {
      if (value.length > platformLimits.maxArrayItems) throw new Error('JSON array limit exceeded.')
      if (Object.keys(value).length !== value.length) throw new Error('Dense plain JSON arrays required.')
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
        if (!descriptor || !('value' in descriptor)) throw new Error('Unsafe JSON array accessor.')
        visit(descriptor.value, depth + 1)
      }
    } else if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
        if (['__proto__', 'prototype', 'constructor'].includes(key) || !('value' in descriptor)) throw new Error('Unsafe JSON key or accessor.')
        visit(descriptor.value, depth + 1)
      }
    } else throw new Error('Plain JSON data required.')
  }
  visit(input, 0)
  const text = JSON.stringify(input)
  if (new TextEncoder().encode(text).length > platformLimits.maxInputBytes) throw new Error('Input byte limit exceeded.')
  return text
}

export function validateRequest(input: unknown): PlatformRequest {
  const request = JSON.parse(admitJson(input)) as PlatformRequest
  const keys = (value: object, allowed: string[]) => {
    if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error('Unknown contract field; requirements must not be silently omitted.')
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Request object required.')
  keys(request, ['contractVersion', 'engineVersion', 'document', 'operation', 'locale', 'requirements', 'budget', 'packet', 'vpnPacket', 'vpnTransition', 'application'])
  if (!supportedContractVersions.includes(request.contractVersion) || (request.engineVersion !== undefined && request.engineVersion !== engineVersion)) throw new Error('Unsupported contract or engine version.')
  if (!platformOperations.includes(request.operation)) throw new Error('Unknown operation.')
  if (request.contractVersion === 1 && (request.operation === 'application' || request.application !== undefined
    || (request.document?.topology as { application?: unknown })?.application !== undefined)) throw new Error('Application contracts require contractVersion 2; legacy clients must negotiate capabilities.')
  if (request.operation === 'application') {
    request.application = validateApplicationRequest(request.application)
    if (request.packet !== undefined || request.vpnPacket !== undefined || request.requirements !== undefined) throw new Error('Application evaluation is separate from packet and graded requirement operations.')
  } else if (request.application !== undefined) throw new Error('Application request requires the application operation.')
  if (request.packet !== undefined) {
    if (request.operation !== 'simulate') throw new Error('Packet tracing requires the simulate operation.')
    validatePacketRequest(request.packet)
  }
  if (!request.document || !platformModes.includes(request.document.mode)) throw new Error('Explicit supported mode required.')
  if (request.vpnPacket !== undefined) {
    if (request.operation !== 'simulate' || request.document.mode === 'vwan') throw new Error('VPN NAT packet assessment requires simulate and the Azure/Full Hybrid native provider.')
    validateVpnNatPacketRequest(request.vpnPacket)
  }
  if (request.vpnTransition !== undefined) {
    const transition = request.vpnTransition
    if (request.document.mode === 'vwan' || !['simulate', 'evaluate'].includes(request.operation)
      || !transition || typeof transition !== 'object' || Array.isArray(transition)) throw new Error('VPN snapshot comparison requires a native Azure/Full Hybrid simulate/evaluate request.')
    keys(transition, ['previousTopology', 'event'])
    if (!transition.event || typeof transition.event !== 'object' || Array.isArray(transition.event)) throw new Error('Explicit VPN snapshot event required.')
    keys(transition.event, ['id', 'description'])
    if (typeof transition.event.id !== 'string' || !transition.event.id || transition.event.id.length > 120
      || typeof transition.event.description !== 'string' || !transition.event.description || transition.event.description.length > 4096) throw new Error('Bounded VPN snapshot event ID and description required.')
    normalize({ mode: request.document.mode, topology: transition.previousTopology })
  }
  keys(request.document, ['mode', 'topology'])
  if (request.locale !== undefined && !['en', 'ja'].includes(request.locale)) throw new Error('Unsupported locale.')
  if (request.budget !== undefined && (!request.budget || typeof request.budget !== 'object' || Array.isArray(request.budget))) throw new Error('Budget object required.')
  for (const [key, ceiling] of Object.entries({ maxMillis: platformLimits.maxMillis, maxOutputBytes: platformLimits.maxOutputBytes })) {
    const value = request.budget?.[key as 'maxMillis' | 'maxOutputBytes']
    if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > ceiling)) throw new Error(`Invalid ${key} budget.`)
  }
  if (request.budget && Object.keys(request.budget).some((key) => !['maxMillis', 'maxOutputBytes'].includes(key))) throw new Error('Unknown budget.')
  if (request.operation === 'evaluate' && (!Array.isArray(request.requirements) || !request.requirements.length)) throw new Error('Evaluation requires explicit requirements.')
  if (request.requirements && (!Array.isArray(request.requirements) || request.requirements.length > platformLimits.maxRequirements)) throw new Error('Requirement limit exceeded.')
  const ids = new Set<string>()
  for (const requirement of request.requirements ?? []) {
    if (!requirement || typeof requirement.id !== 'string' || !requirement.id || requirement.id.length > 120 || ids.has(requirement.id)) throw new Error('Unique requirement IDs required.')
    ids.add(requirement.id)
    if (!['flow', 'route', 'packet', 'vpn-tunnel'].includes(requirement.kind)) throw new Error('Unsupported requirement kind.')
    if (requirement.kind === 'vpn-tunnel') {
      keys(requirement, ['id', 'kind', 'connectionId', 'tunnelId', 'expectation', 'binding', 'underlayState'])
      if (![requirement.connectionId, requirement.tunnelId].every((id) => typeof id === 'string' && id.length > 0 && id.length <= 120)
        || !['eligible', 'ineligible'].includes(requirement.expectation)
        || requirement.underlayState !== undefined && !['available', 'unavailable'].includes(requirement.underlayState)) {
        throw new Error('VPN tunnel assertion requires original connection/tunnel IDs and explicit eligibility/underlay expectations.')
      }
      if (requirement.binding !== undefined) {
        if (!requirement.binding || typeof requirement.binding !== 'object' || Array.isArray(requirement.binding)) throw new Error('Explicit VPN BGP binding required.')
        keys(requirement.binding, ['azureAddress', 'cpeAddress', 'gatewayInstanceId'])
        if (ipv4(requirement.binding.azureAddress) === undefined || ipv4(requirement.binding.cpeAddress) === undefined
          || typeof requirement.binding.gatewayInstanceId !== 'string' || !requirement.binding.gatewayInstanceId || requirement.binding.gatewayInstanceId.length > 120) {
          throw new Error('VPN binding requires fixed IPv4 peer addresses and original gateway instance ID.')
        }
      }
      continue
    }
    keys(requirement, requirement.kind === 'packet' ? ['id', 'kind', 'packet', 'sourceAddress', 'destinationAddress', 'expectation', 'requiredBackend'] : requirement.kind === 'flow'
      ? ['id', 'kind', 'source', 'target', 'sourceAddress', 'destinationAddress', 'expectation', 'requiredFirewallHubId', 'requiredApplianceId', 'applianceChain', 'firewallPolicy']
      : ['id', 'kind', 'table', 'hubTableId', 'prefix', 'expectation'])
    if (requirement.kind === 'packet') {
      if (!['configured', 'blocked'].includes(requirement.expectation) || ipv4(requirement.sourceAddress) === undefined || ipv4(requirement.destinationAddress) === undefined) throw new Error('Packet configuration requirement needs fixed IPv4 bindings and a supported expectation.')
      validatePacketRequest(requirement.packet)
      if (requirement.requiredBackend !== undefined) {
        const backend = requirement.requiredBackend
        if (!backend || typeof backend !== 'object' || Array.isArray(backend)) throw new Error('Original backend binding required.')
        keys(backend, ['workloadId', 'nicId', 'ipConfigurationId', 'address'])
        if (ipv4(backend.address) === undefined || [backend.workloadId, backend.nicId, backend.ipConfigurationId].some((id) => typeof id !== 'string' || !id || id.length > 120)) throw new Error('Original backend needs bounded identities and fixed IPv4 address.')
      }
      continue
    }
    if (requirement.expectation !== (requirement.kind === 'flow' ? 'allow' : 'present') && requirement.expectation !== (requirement.kind === 'flow' ? 'deny' : 'absent')) throw new Error('Invalid expectation.')
    if (requirement.kind === 'route') {
      if (!cidr(requirement.prefix) || typeof requirement.table !== 'string' || !requirement.table || (requirement.hubTableId !== undefined && (typeof requirement.hubTableId !== 'string' || !requirement.hubTableId))) throw new Error('Route requirement needs an exact IPv4 prefix and table ID.')
    } else {
      if (ipv4(requirement.sourceAddress) === undefined || ipv4(requirement.destinationAddress) === undefined) throw new Error('Flow requirement needs IPv4 addresses.')
      if (!requirement.source || !requirement.target) throw new Error('Flow endpoints required.')
      for (const endpoint of [requirement.source, requirement.target]) {
        if (request.document.mode === 'vwan') {
          keys(endpoint, ['kind', 'id'])
          if (!['spoke', 'site', 'hub', 'p2sClient'].includes(endpoint.kind) || !('id' in endpoint) || typeof endpoint.id !== 'string') throw new Error('Invalid VWAN endpoint.')
        } else {
          if (endpoint.kind === 'subnet') {
            keys(endpoint, ['kind', 'vnetId', 'subnetId'])
            if (typeof endpoint.vnetId !== 'string' || typeof endpoint.subnetId !== 'string') throw new Error('Invalid subnet endpoint.')
          } else if (endpoint.kind === 'vnet' && 'vnetId' in endpoint) {
            keys(endpoint, ['kind', 'vnetId'])
            if (typeof endpoint.vnetId !== 'string') throw new Error('Invalid VNet address-space endpoint.')
          } else if (endpoint.kind === 'site' && 'siteId' in endpoint) {
            keys(endpoint, ['kind', 'siteId'])
            if (typeof endpoint.siteId !== 'string') throw new Error('Invalid site endpoint.')
          } else if (endpoint.kind === 'p2sClient' && 'clientId' in endpoint) {
            keys(endpoint, ['kind', 'clientId'])
            if (typeof endpoint.clientId !== 'string') throw new Error('Invalid P2S client endpoint.')
          } else throw new Error('Only owned subnet/VNet address-space/site/P2S client endpoints are supported for Azure-network assertions.')
        }
      }
      if ([requirement.requiredFirewallHubId, requirement.requiredApplianceId].some((id) => id !== undefined && (typeof id !== 'string' || !id))) throw new Error('Invalid inspection waypoint.')
      if (requirement.applianceChain !== undefined) {
        const chain = requirement.applianceChain
        if (!chain || typeof chain !== 'object' || Array.isArray(chain)) throw new Error('Invalid appliance chain.')
        keys(chain, ['forward', 'reverse'])
        if (requirement.expectation !== 'allow' || requirement.requiredApplianceId || requirement.requiredFirewallHubId || requirement.firewallPolicy
          || [chain.forward, chain.reverse].some((leg) => !Array.isArray(leg) || !leg.length || leg.length > 16
            || new Set(leg).size !== leg.length || leg.some((id) => typeof id !== 'string' || !id || id.length > 120))) {
          throw new Error('Appliance chains require explicit, bounded, unique per-direction owners and an allow expectation.')
        }
      }
      if (requirement.firewallPolicy !== undefined) {
        const policy = requirement.firewallPolicy
        if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new Error('Invalid Firewall policy.')
        keys(policy, ['hubId', 'forward', 'reverse'])
        if (typeof policy.hubId !== 'string' || !policy.hubId || policy.hubId.length > 120
          || !['required', 'bypassed'].includes(policy.forward) || !['required', 'bypassed'].includes(policy.reverse)
          || requirement.expectation !== 'allow' || requirement.requiredFirewallHubId !== undefined || requirement.requiredApplianceId !== undefined) {
          throw new Error('Firewall policy requires an owned hub, explicit per-leg required/bypassed predicates and allow; do not combine waypoint formats.')
        }
      }
    }
  }
  return request
}

function normalize(document: PlatformDocument): PlatformDocument {
  const checkNodes = (count: number, inventory?: { workloads: unknown[]; nics: unknown[]; publicIps: unknown[]; natGateways?: unknown[]; publicIpPrefixes?: unknown[];
    networkSecurityGroups?: unknown[]; loadBalancers?: unknown[] }) => {
    if (count + (inventory ? inventory.workloads.length + inventory.nics.length + inventory.publicIps.length
      + (inventory.natGateways?.length ?? 0) + (inventory.publicIpPrefixes?.length ?? 0)
      + (inventory.networkSecurityGroups?.length ?? 0) + (inventory.loadBalancers?.length ?? 0) : 0) > platformLimits.maxNodes) throw new Error('Topology node limit exceeded.')
  }
  if (document.mode === 'vwan') {
    const topology = validateTopology(document.topology)
    checkNodes((topology.wans?.length ?? 0) + topology.hubs.length + topology.spokes.length + topology.sites.length
      + (topology.p2sGateways?.length ?? 0) + (topology.p2sClients?.length ?? 0)
      + (topology.application?.services.length ?? 0) + (topology.application?.dnsProfiles.length ?? 0)
      + (topology.application?.privateDns?.resources.length ?? 0) + (topology.application?.privateDns?.configuration.zones.length ?? 0), topology.inventory)
    return { mode: 'vwan', topology }
  }
  const topology = parseAzNetTopology(document.topology)
  const errors = validateAzNetTopology(topology)
  if (errors.length) throw new Error(errors.slice(0, 20).join('\n'))
  checkNodes((topology.connectedGroups?.length ?? 0) + (topology.wans?.length ?? 0) + topology.vnets.length + topology.sites.length + topology.vwanHubs.length
    + (topology.p2sGateways?.length ?? 0) + (topology.p2sClients?.length ?? 0)
    + (topology.application?.services.length ?? 0) + (topology.application?.dnsProfiles.length ?? 0)
    + (topology.application?.privateDns?.resources.length ?? 0) + (topology.application?.privateDns?.configuration.zones.length ?? 0), topology.inventory)
  return { mode: document.mode, topology }
}

const unknown = (requirement: Requirement, reason: string, evidence: unknown = null): Assessment =>
  ({ id: requirement.id, outcome: 'not assessed', reasons: [reason], evidence })

function vwanFlow(document: Extract<PlatformDocument, { mode: 'vwan' }>, requirement: FlowRequirement): Assessment {
  if (requirement.applianceChain) return unknown(requirement, 'Ordered appliance chains require the mixed-network provider.')
  if (requirement.requiredApplianceId) return unknown(requirement, 'Use a VWAN firewall hub ID, not an appliance ID.')
  const profile = validateDiagnosticsProfile({
    version: 1, failureAnalysis: false, intents: [{
      id: requirement.id, source: requirement.source, target: requirement.target,
      sourcePrefix: `${requirement.sourceAddress}/32`, destinationPrefix: `${requirement.destinationAddress}/32`,
      expectation: requirement.expectation,
      ...(requirement.requiredFirewallHubId ? { requiredFirewallHubId: requirement.requiredFirewallHubId } : {}),
      ...(requirement.firewallPolicy ? { firewallPolicy: requirement.firewallPolicy } : {}),
    }],
  })
  const report = analyzeRouting(document.topology, profile, { maxCells: 100, maxProbes: 200, maxFindings: 100, maxMillis: 2000 })
  const unknownFindings = report.findings.filter((finding) => finding.confidence === 'unknown')
  if (!report.complete || unknownFindings.length) return unknown(requirement, 'Incomplete ownership, scope or analysis; no passing assessment.', report)
  const success = report.findings.some((finding) => finding.rule === (requirement.expectation === 'allow' ? 'reachable' : 'denied'))
  const violation = report.findings.some((finding) => finding.severity === 'error')
  return { id: requirement.id, outcome: violation ? 'violated' : success ? 'satisfied' : 'not assessed', evidence: report, reasons: report.limitations }
}

export function executePlatform(input: unknown): PlatformResult {
  const result: PlatformResult = { contractVersion, engineVersion, revision: '', status: 'complete', assessments: [], errors: [], limitations: [] }
  try {
    const request = validateRequest(input)
    result.contractVersion = request.contractVersion
    const document = normalize(request.document)
    result.revision = revisionOf(document)
    result.document = document
    if (request.operation === 'validate') return result
    if (request.operation === 'application') {
      result.application = evaluateApplication(document.topology, request.application!)
      result.status = 'not assessed'
      result.limitations = result.application.limitations
      if (new TextEncoder().encode(JSON.stringify(result)).length > (request.budget?.maxOutputBytes ?? platformLimits.maxOutputBytes)) return incompletePlatformResult(request, 'OUTPUT_LIMIT')
      return result
    }
    if (document.mode === 'vwan') {
      const simulation = simulate(document.topology)
      result.simulation = simulation
      result.bgpNeighbors = inspectVwanBgp(document.topology)
      if (request.packet) result.packet = tracePacket(document.topology, request.packet, simulation)
      result.limitations = simulation.warnings
      if (!simulation.converged) result.status = 'not assessed'
      for (const requirement of request.requirements ?? []) {
        if (requirement.kind === 'vpn-tunnel') result.assessments.push(unknown(requirement, 'Instance-bound classic VPN assertions require the Azure/Full Hybrid native provider.'))
        else if (requirement.kind === 'packet') result.assessments.push(assessPacket(document.topology, simulation, requirement))
        else if (requirement.kind === 'flow') result.assessments.push(vwanFlow(document, requirement))
        else {
          const tableId = requirement.hubTableId ?? 'defaultRouteTable'
          const table = simulation.hubTables?.[requirement.table]?.[tableId]
          const coverage = simulation.hubTableCoverage?.[requirement.table]?.[tableId]
          if (!table || !coverage?.complete || !simulation.converged) result.assessments.push(unknown(requirement, 'Missing or incompletely modeled table.'))
          else {
            const routes = table.filter((row) => row.prefix === requirement.prefix && row.selected.length)
            result.assessments.push({ id: requirement.id, outcome: (!!routes.length === (requirement.expectation === 'present')) ? 'satisfied' : 'violated', evidence: routes, reasons: [] })
          }
        }
      }
    } else {
      const simulation = simulateAzNet(document.topology)
      result.simulation = simulation
      result.bgpNeighbors = inspectAzBgp(document.topology, simulation)
      if (request.vpnTransition) result.vpnTransition = compareVpnSnapshots(request.vpnTransition, document.topology, simulation)
      if (request.vpnPacket) result.vpnPacket = traceVpnNatPacket(document.topology, request.vpnPacket, simulation)
      if (simulation.controlPlaneComplete === false) result.status = 'not assessed'
      if (request.packet) result.packet = tracePacket(document.topology, request.packet, simulation)
      result.limitations = simulation.warnings
      const endpoints = getAzNetEndpoints(document.topology).filter((endpoint) => ['workload', 'site', 'p2s-client'].includes(endpoint.group))
      result.routingLimitations = unscopedRoutingLimitations(simulation.warnings, simulation.routingLimitations)
      const requestRevision = revisionOf(request.document)
      for (const requirement of request.requirements ?? []) {
        if (requirement.kind === 'vpn-tunnel') {
          const tunnel = simulation.vpnTunnels?.[vpnTunnelKey(requirement.connectionId, requirement.tunnelId)]
          if (!tunnel || tunnel.state === 'not-assessed'
            || requirement.binding && (!tunnel.bgp.azureAddress || !tunnel.bgp.cpeAddress)
            || requirement.underlayState && (!tunnel.underlay || tunnel.underlay.state === 'not-assessed')) {
            result.assessments.push(unknown(requirement, 'Missing or unassessed tunnel/binding/dependency evidence; eligibility is not Established.', tunnel))
            continue
          }
          const binding = requirement.binding
          const satisfied = (tunnel.state === 'available') === (requirement.expectation === 'eligible')
            && (!binding || binding.azureAddress === tunnel.bgp.azureAddress && binding.cpeAddress === tunnel.bgp.cpeAddress && binding.gatewayInstanceId === tunnel.azureInstanceId)
            && (!requirement.underlayState || requirement.underlayState === tunnel.underlay?.state)
          result.assessments.push({ id: requirement.id, outcome: satisfied ? 'satisfied' : 'violated', evidence: tunnel, reasons: [tunnel.reason] })
          continue
        }
        if (requirement.kind === 'packet') {
          result.assessments.push(result.routingLimitations.some(record => record.completeness === 'not-assessed' && record.operations.includes('packet'))
            ? unknown(requirement, 'Unsupported packet routing coverage.', result.routingLimitations.filter(record => record.completeness === 'not-assessed' && record.operations.includes('packet')))
            : assessPacket(document.topology, simulation, requirement))
          continue
        }
        if (requirement.kind === 'route') {
          const { coverage, limitations } = routeCoverage(document.topology, simulation, requirement, result.revision, requestRevision)
          if (!coverage.complete) {
            result.assessments.push({ ...unknown(requirement, 'Missing or incomplete owned routing scope.',
              limitations), coverage })
            continue
          }
          if (requirement.hubTableId !== undefined) {
            const table = simulation.vwanHubTables[requirement.table][requirement.hubTableId]
            const routes = table.filter((route) => route.prefix === requirement.prefix && route.preferred)
            result.assessments.push({ id: requirement.id, outcome: (!!routes.length === (requirement.expectation === 'present')) ? 'satisfied' : 'violated', evidence: routes, reasons: [], coverage })
            continue
          }
          const table = simulation.subnetTables[requirement.table]
          const routes = table.routes.filter((route) => route.prefix === requirement.prefix && route.active)
          result.assessments.push({ id: requirement.id, outcome: (!!routes.length === (requirement.expectation === 'present')) ? 'satisfied' : 'violated', evidence: routes, reasons: [], coverage })
          continue
        }
        const source = requirement.source as AzEndpointRef, target = requirement.target as AzEndpointRef
        const owners = (address: string) => endpoints.filter((endpoint) => contains(endpoint.prefix, ipv4(address)!))
        const sourceOwners = owners(requirement.sourceAddress), targetOwners = owners(requirement.destinationAddress)
        if (sourceOwners.length !== 1 || targetOwners.length !== 1
          || azEndpointKey(sourceOwners[0].ref) !== azEndpointKey(source) || azEndpointKey(targetOwners[0].ref) !== azEndpointKey(target)
          || result.routingLimitations.some(record => record.completeness === 'not-assessed' && record.operations.includes('flow'))) {
          result.assessments.push(unknown(requirement, 'Ambiguous/missing owned endpoint or unsupported model coverage.'))
          continue
        }
        const firewallHubId = requirement.firewallPolicy?.hubId ?? requirement.requiredFirewallHubId
        const firewallHub = document.topology.vwanHubs.find((hub) => hub.id === firewallHubId)
        if (firewallHubId && (!firewallHub || !(firewallHub.firewall || firewallHub.routingIntent.private || firewallHub.routingIntent.internet))) {
          result.assessments.push(unknown(requirement, 'The asserted Firewall hub is missing or has no declared Firewall.'))
          continue
        }
        const chain = requirement.applianceChain
        const applianceIds = document.topology.vnets.flatMap((vnet) => vnet.appliances.map((appliance) => appliance.id))
        if (chain && [...chain.forward, ...chain.reverse].some((id) => !applianceIds.includes(id))) {
          result.assessments.push(unknown(requirement, 'Ordered chain needs original owned appliance identities.'))
          continue
        }
        const pair = traceAzNetPair(document.topology, simulation, source, requirement.sourceAddress, target, requirement.destinationAddress)
        if ([pair.forward, pair.reverse].some((trace) => trace.status === 'not-assessed')) {
          result.assessments.push(unknown(requirement, 'Incomplete mixed hub routing coverage prevents reachability or isolation certification.', pair))
          continue
        }
        const reachable = pair.forward.status === 'delivered' && pair.reverse.status === 'delivered'
        const waypoint = (!requirement.requiredApplianceId || [pair.forward, pair.reverse].every((trace) => trace.traversedApplianceIds.includes(requirement.requiredApplianceId!)))
          && (!chain || (['forward', 'reverse'] as const).every((leg) => {
            let previous = -1
            return chain[leg].every((id) => {
              const next = pair[leg].traversedApplianceIds.indexOf(id, previous + 1)
              previous = next
              return next >= 0
            })
          }))
          && (!firewallHub || ([['forward', requirement.firewallPolicy?.forward ?? 'required'], ['reverse', requirement.firewallPolicy?.reverse ?? 'required']] as const)
            .every(([leg, expectation]) => pair[leg].traversedApplianceIds.includes(firewallHub.firewall?.id ?? `vhub-fw:${firewallHub.id}`) === (expectation === 'required')))
        const satisfied = requirement.expectation === 'allow' ? reachable && waypoint : pair.forward.status !== 'delivered'
        result.assessments.push({ id: requirement.id, outcome: satisfied ? 'satisfied' : 'violated', evidence: pair, reasons: [] })
      }
    }
    if (request.operation === 'evaluate') result.status = result.assessments.some(assessment => assessment.outcome === 'not assessed') ? 'not assessed' : 'complete'
    else if (result.assessments.some((assessment) => assessment.outcome === 'not assessed')) result.status = 'not assessed'
  } catch (error) {
    result.status = 'invalid'
    result.errors = [{ code: 'INVALID_REQUEST_OR_TOPOLOGY', message: error instanceof Error ? error.message : 'Invalid request.' }]
    result.simulation = undefined
    result.document = undefined
    result.vpnTransition = undefined
    result.assessments = []
  }
  return result
}

export function incompletePlatformResult(request: PlatformRequest, code: string): PlatformResult {
  return {
    contractVersion: request.contractVersion, engineVersion, revision: '', status: 'not assessed',
    assessments: (request.requirements ?? []).map((requirement) => ({ id: requirement.id, outcome: 'not assessed', evidence: null, reasons: [code] })),
    errors: [{ code, message: 'Incomplete job; unchecked requirements and application decisions are not verified.' }],
    limitations: [code],
  }
}
