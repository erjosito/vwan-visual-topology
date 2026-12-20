import { z } from 'zod'
import { engineVersion, platformLimits, platformModes, platformOperations, supportedContractVersions } from '../src/platform/contract'
import type { PlatformMode } from '../src/platform/contract'
import { evidenceQuerySchema } from './evidence'

export const schemaTopics = ['request', 'requirements', 'endpoints', 'packet', 'evidence-query'] as const
type SchemaTopic = typeof schemaTopics[number]
const originalId = z.string().min(1).max(120)
const address = z.string().describe('Explicit IPv4 address; validated by native admission.')
const port = z.number().int().min(1).max(65535)
const opaqueObject = z.record(z.string(), z.unknown())
const workload = z.object({
  kind: z.literal('workload'), workloadId: originalId, nicId: originalId, ipConfigurationId: originalId,
}).strict()
const external = z.object({ kind: z.literal('external'), address: address.describe('Explicit public IPv4; native admission checks public address eligibility.') }).strict()
const subnetHost = z.object({
  kind: z.literal('subnet-host'), owner: z.object({ kind: z.enum(['vnet', 'spoke']), id: originalId }).strict(),
  subnetId: originalId, address: address.describe('Assumed test-host IPv4 in the original ordinary VNet subnet; no inventory or live address allocation is created.'),
}).strict()
const packetSource = z.discriminatedUnion('kind', [workload, external, subnetHost])
const packetTarget = z.discriminatedUnion('kind', [
  workload, external, subnetHost,
  z.object({ kind: z.literal('public-ip'), publicIpId: originalId }).strict(),
  z.object({ kind: z.literal('load-balancer'), loadBalancerId: originalId, frontendId: originalId }).strict(),
  z.object({ kind: z.literal('private-endpoint'), privateEndpointId: originalId }).strict(),
])
const packetSchema = z.object({
  source: packetSource, target: packetTarget, protocol: z.enum(['tcp', 'udp']), sourcePort: port, destinationPort: port,
}).strict()

// Keep transport admission compatible; native validation remains authoritative.
export const simulationRequestSchema = z.object({
  contractVersion: z.union([z.literal(supportedContractVersions[0]), z.literal(supportedContractVersions[1])]),
  engineVersion: z.string().optional(),
  operation: z.enum(platformOperations),
  document: z.object({ mode: z.enum(platformModes), topology: opaqueObject }).strict(),
  locale: z.enum(['en', 'ja']).optional(),
  requirements: z.array(opaqueObject).max(platformLimits.maxRequirements).optional(),
  application: opaqueObject.optional(),
  vpnTransition: z.object({ previousTopology: opaqueObject,
    event: z.object({ id: originalId, description: z.string().min(1).max(4096) }).strict() }).strict().optional(),
  packet: z.object({
    source: opaqueObject, target: opaqueObject, protocol: z.enum(['tcp', 'udp']), sourcePort: port, destinationPort: port,
  }).strict().optional(),
  vpnPacket: z.object({
    connectionId: originalId, direction: z.enum(['ingress', 'egress']),
    tuple: z.object({ sourceAddress: z.string(), destinationAddress: z.string(), protocol: z.enum(['tcp', 'udp']),
      sourcePort: port, destinationPort: port }).strict(),
  }).strict().optional(),
  budget: z.object({
    maxMillis: z.number().int().positive().max(platformLimits.maxMillis).optional(),
    maxOutputBytes: z.number().int().positive().max(platformLimits.maxOutputBytes).optional(),
  }).strict().optional(),
}).strict()

function endpointSchema() {
  return z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('subnet'), vnetId: z.string(), subnetId: z.string() }).strict(),
      z.object({ kind: z.literal('vnet'), vnetId: originalId }).strict(),
      z.object({ kind: z.literal('site'), siteId: z.string() }).strict(),
      z.object({ kind: z.literal('p2sClient'), clientId: originalId }).strict(),
    ])
}

function requirementSchema() {
  const endpoint = endpointSchema()
  return z.discriminatedUnion('kind', [
    z.object({
      id: originalId, kind: z.literal('flow'), source: endpoint, target: endpoint,
      sourceAddress: address, destinationAddress: address, expectation: z.enum(['allow', 'deny']),
      requiredFirewallHubId: z.string().min(1).optional(), requiredApplianceId: z.string().min(1).optional(),
      applianceChain: z.object({
        forward: z.array(originalId).min(1).max(16), reverse: z.array(originalId).min(1).max(16),
      }).strict().optional(),
      firewallPolicy: z.object({
        hubId: originalId, forward: z.enum(['required', 'bypassed']), reverse: z.enum(['required', 'bypassed']),
      }).strict().optional(),
    }).strict(),
    z.object({
      id: originalId, kind: z.literal('route'), table: z.string().min(1), hubTableId: z.string().min(1).optional(),
      prefix: z.string().describe('Exact canonical IPv4 CIDR, not containment or longest-prefix lookup.'),
      expectation: z.enum(['present', 'absent']),
    }).strict(),
    z.object({
      id: originalId, kind: z.literal('packet'), packet: packetSchema,
      sourceAddress: address, destinationAddress: address, expectation: z.enum(['configured', 'blocked']),
      requiredBackend: z.object({
        workloadId: originalId, nicId: originalId, ipConfigurationId: originalId, address,
      }).strict().optional(),
    }).strict(),
    z.object({
      id: originalId, kind: z.literal('vpn-tunnel'), connectionId: originalId, tunnelId: originalId,
      expectation: z.enum(['eligible', 'ineligible']),
      binding: z.object({ azureAddress: address, cpeAddress: address, gatewayInstanceId: originalId }).strict().optional(),
      underlayState: z.enum(['available', 'unavailable']).optional(),
    }).strict(),
  ])
}

export function discoverSchema(mode: PlatformMode, topic: SchemaTopic) {
  if (mode !== 'full') throw new Error('Only full mode with native topology v2 is supported.')
  const requirements = requirementSchema()
  const schemas = {
    request: simulationRequestSchema.extend({
      document: z.object({ mode: z.literal(mode), topology: opaqueObject.describe('Native topology; full JSON Schema not provided in this slice.') }).strict(),
      requirements: z.array(requirements).max(platformLimits.maxRequirements).optional(),
      packet: packetSchema.optional(),
    }),
    requirements,
    endpoints: endpointSchema(),
    packet: packetSchema,
    'evidence-query': evidenceQuerySchema,
  }
  return {
    topic, mode, engineVersion, supportedContractVersions,
    nativeTopologyVersion: 2,
    schema: z.toJSONSchema(schemas[topic], { target: 'draft-7', unrepresentable: 'any', reused: 'ref' }),
    coverage: {
      level: 'structural',
      opaqueFields: topic === 'request' ? ['document.topology', 'application', 'vpnTransition.previousTopology'] : [],
      authoritativeValidation: 'start_simulation with operation:validate; JSON Schema acceptance is not semantic validity, modeled support or a passing assessment.',
    },
    compatibility: {
      vnetEndpoints: 'Native v2 vnet endpoints require an original VNet with no subnet inventory and an address in its declared IPv4 space. Local, virtual-hub and ordinary peering routing is modeled; no subnet, NIC, workload, packet or application endpoint is synthesized. Older builds need advertised vnetAddressSpaceEndpoints support.',
      interWanVpns: 'Full Hybrid supports one explicit static route-export link between hubs in different explicit WANs. Empty exports advertise nothing; unknown evidence is not assessed. Older builds may retain this optional native-v2 field without modeling it; use a build advertising wanFabrics inter-WAN support. No managed-gateway BGP is added.',
      p2s: 'Native v2 supports P2S gateways and representative clients using p2sGateways/p2sClients. Use original clientId endpoints, declared IPv4 route evidence and independent return routing. Older readers may retain these optional fields without modeling them; require capabilities.p2s native-v2 support. No OS, authentication, forced-tunnel or client-to-client assessment.',
      evaluate: 'Requires 1-64 uniquely identified requirements.',
      application: 'Requires contractVersion 2 and application; excludes packet, vpnPacket and requirements. Application declarations in topology also require version 2.',
      packet: 'Top-level packet and vpnPacket require simulate; transitions allow simulate or evaluate.',
      provider: 'Only full mode with native topology version 2 is supported.',
    },
    semanticChecks: [
      'IPv4/CIDR validity, public external addresses, original identity ownership, table existence and native topology admission.',
      'Unique requirement IDs; unique appliance IDs per chain leg; allow-only chain/policy predicates; mutually exclusive waypoint formats.',
      'Engine version match, operation/contract compatibility, aggregate JSON/node/byte/depth limits and modeled coverage.',
      ...(topic === 'evidence-query' ? ['Pass the selector as query to query_evidence with a retained handle; canonical exact-prefix validation remains authoritative.'] : []),
    ],
    relatedTopics: schemaTopics,
    examples: 'Call get_schema with mode only for authored examples and capability notes.',
  }
}
