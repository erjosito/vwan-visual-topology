import { z } from 'zod'
import { engineVersion, platformLimits, platformModes, platformOperations, supportedContractVersions } from '../src/platform/contract'
import type { PlatformMode } from '../src/platform/contract'
import { evidenceQuerySchema } from './evidence'

export const schemaTopics = ['request', 'requirements', 'endpoints', 'packet', 'evidence-query', 'firewall-policy', 'firewall-dns', 'gateway-chain', 'private-resolver'] as const
type SchemaTopic = typeof schemaTopics[number]
const originalId = z.string().min(1).max(120)
const address = z.string().describe('Explicit IPv4 address; validated by native admission.')
const port = z.number().int().min(1).max(65535)
const opaqueObject = z.record(z.string(), z.unknown())
const policyState = z.enum(['complete', 'unknown'])
const workloadBinding = z.object({ workloadId: originalId, nicId: originalId, ipConfigurationId: originalId }).strict()
const collectionControls = {
  id: originalId, groupId: originalId, groupPriority: z.number().int().min(100).max(65000), priority: z.number().int().min(100).max(65000),
}
const firewallPolicySchema = z.object({
  id: originalId, name: z.string().min(1), sku: z.enum(['Standard', 'Premium']), configuration: policyState,
  parentPolicy: z.enum(['none', 'unknown']), dnat: z.enum(['none', 'declared', 'unknown']),
  threatIntelligence: z.enum(['off', 'alert', 'deny', 'unknown']), idps: z.enum(['off', 'alert', 'deny', 'unknown']), tlsInspection: z.enum(['off', 'enabled', 'unknown']),
  assessment: z.object({ threatIntelligenceAllowlist: z.enum(['none', 'unknown']).optional(), idpsBypass: z.enum(['none', 'unknown']).optional() }).strict().optional(),
  provisioningState: z.enum(['succeeded', 'unknown']),
  explicitProxy: z.object({ enabled: z.boolean(), httpPort: port }).strict(),
  dnsProxy: z.object({ enabled: z.union([z.boolean(), z.literal('unknown')]), servers: z.array(address).max(16), configuration: policyState }).strict(),
  snat: z.object({ publicIpIds: z.array(originalId).max(16), privateRanges: z.array(z.string()).min(1).max(64).optional(),
    zoneRedundant: z.boolean().optional(), configuration: policyState }).strict(),
  dnsBindings: z.array(z.object({ id: originalId, host: z.string(), backend: z.union([workloadBinding,
    z.object({ kind: z.literal('external'), address }).strict(), z.object({ kind: z.literal('site'), siteId: originalId, address }).strict(),
    z.object({ kind: z.literal('application-frontend'), serviceId: originalId, frontendId: originalId }).strict(),
  ]) }).strict()).max(64),
  collections: z.array(z.discriminatedUnion('type', [
    z.object({ ...collectionControls, type: z.literal('network'), action: z.enum(['allow', 'deny']),
      rules: z.array(z.object({ id: originalId, sourcePrefixes: z.array(z.string()).min(1).max(64), destinationPrefixes: z.array(z.string()).min(1).max(64),
        destinationPorts: z.array(z.union([port, z.literal('*')])).min(1).max(64), protocol: z.enum(['tcp', 'udp', 'any']) }).strict()).max(64) }).strict(),
    z.object({ ...collectionControls, type: z.literal('application'), action: z.enum(['allow', 'deny']),
      rules: z.array(z.object({ id: originalId, sourcePrefixes: z.array(z.string()).min(1).max(64), targetFqdns: z.array(z.string()).min(1).max(64),
        protocol: z.enum(['http', 'https']), port, terminateTls: z.union([z.boolean(), z.literal('unknown')]).optional() }).strict()).max(64) }).strict(),
    z.object({ ...collectionControls, type: z.literal('dnat'), action: z.literal('dnat'), rules: z.array(z.object({
      id: originalId, name: z.string().min(1), priority: z.number().int().min(100).max(65000), protocol: z.enum(['tcp', 'udp']),
      sourcePrefixes: z.array(z.string()).min(1).max(64), publicIpId: originalId, frontendPort: port, translatedPort: port,
      target: z.union([workloadBinding, z.object({ kind: z.literal('application-frontend'), serviceId: originalId, frontendId: originalId }).strict()]),
    }).strict()).max(64) }).strict(),
  ])).max(64),
}).strict()
const workload = z.object({
  kind: z.literal('workload'), workloadId: originalId, nicId: originalId, ipConfigurationId: originalId,
}).strict()
const firewallDnsSchema = z.object({
  version: z.literal(1), applianceId: originalId, client: workload,
  clientUsesVnetDns: z.union([z.boolean(), z.literal('unknown')]), name: z.string().min(1).max(253),
  type: z.literal('A'), cache: z.literal('fresh'), protocol: z.enum(['udp', 'tcp']),
  sourcePort: z.number().int().min(1024).max(65535),
  comparison: z.object({ client: z.array(address).min(1).max(20), firewall: z.array(address).min(1).max(20) }).strict().optional(),
}).strict()
const owner = z.object({ kind: z.literal('vnet'), id: originalId }).strict()
const gatewayChainSchema = z.object({
  version: z.literal(1),
  consumer: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('load-balancer'), loadBalancerId: originalId, frontendId: originalId }).strict(),
    z.object({ kind: z.literal('nic'), ...workloadBinding.shape }).strict(),
  ]),
  gateway: z.object({ id: originalId, frontend: z.object({ id: originalId, owner, subnetId: originalId, address }).strict(),
    ruleId: originalId, poolId: originalId, backend: workloadBinding,
    tunnels: z.array(z.object({ id: originalId, type: z.enum(['external', 'internal']), protocol: z.literal('vxlan'),
      vni: z.number().int().min(0).max(16777215), port }).strict()).length(2),
    transparentForwarding: z.enum(['declared', 'unknown']),
  }).strict(),
}).strict()
const privateResolverSchema = z.object({
  version: z.literal(1), name: z.string().min(1).max(253), type: z.literal('A'), cache: z.literal('fresh'),
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('vnet'), owner, dnsServers: z.enum(['azure-provided', 'custom', 'unknown']) }).strict(),
    z.object({ kind: z.literal('site'), siteId: originalId, inboundEndpointId: originalId }).strict(),
  ]),
  configuration: opaqueObject.describe('Explicit private DNS zones, record sets and VNet links; native DNS admission remains authoritative.'),
  forwarding: z.object({
    coverage: z.enum(['complete', 'partial']),
    inboundEndpoints: z.array(z.object({ id: originalId, owner, subnetId: originalId, address, state: z.enum(['succeeded', 'unknown']) }).strict()).max(32),
    rulesets: z.array(z.object({
      id: originalId,
      outboundEndpoint: z.object({ id: originalId, owner, subnetId: originalId, state: z.enum(['succeeded', 'unknown']) }).strict(),
      links: z.array(z.object({ owner, state: z.enum(['completed', 'unknown']) }).strict()).max(128),
      rules: z.array(z.object({ id: originalId, domain: z.string().min(1).max(253), state: z.enum(['enabled', 'disabled', 'unknown']),
        target: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('inbound'), endpointId: originalId }).strict(),
          z.object({ kind: z.literal('external'), address }).strict(),
        ]),
      }).strict()).max(128),
    }).strict()).max(32),
  }).strict(),
}).strict()
const declaredDnsResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('answered'), addresses: z.array(address).min(1).max(20), ttl: z.number().int().min(1).max(2147483647) }).strict(),
  z.object({ kind: z.literal('nxdomain'), authoritative: z.literal(true), ttl: z.number().int().min(1).max(2147483647) }).strict(),
  z.object({ kind: z.literal('nodata'), authoritative: z.literal(true), ttl: z.number().int().min(1).max(2147483647) }).strict(),
  z.object({ kind: z.literal('unknown') }).strict(),
  z.object({ kind: z.literal('forward'), applianceId: originalId }).strict(),
])
const dnsResolverSchema = z.object({
  id: originalId, endpoint: workloadBinding,
  responses: z.array(z.object({ id: originalId, name: z.string().min(1).max(253), response: declaredDnsResponseSchema }).strict()).max(64),
}).strict()
const external = z.object({ kind: z.literal('external'), address: address.describe('Explicit public IPv4; native admission checks public address eligibility.') }).strict()
const subnetHost = z.object({
  kind: z.literal('subnet-host'), owner: z.object({ kind: z.enum(['vnet', 'spoke']), id: originalId }).strict(),
  subnetId: originalId, address: address.describe('Assumed test-host IPv4 in the original ordinary VNet subnet; no inventory or live address allocation is created.'),
}).strict()
const siteHost = z.object({ kind: z.literal('site-host'), siteId: originalId,
  address: address.describe('Probe IPv4 in the original selected site prefix; no host inventory or on-premises filtering is inferred.') }).strict()
const packetSource = z.discriminatedUnion('kind', [workload, external, subnetHost, siteHost])
const packetTarget = z.discriminatedUnion('kind', [
  workload, external, subnetHost, siteHost,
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
  firewallDns: firewallDnsSchema.optional(),
  gatewayChain: gatewayChainSchema.optional(),
  privateResolver: privateResolverSchema.optional(),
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
      gatewayChain: opaqueObject.describe('See the gateway-chain topic for this request shape.').optional(),
      privateResolver: opaqueObject.describe('See the private-resolver topic for this request shape.').optional(),
    }),
    requirements,
    endpoints: endpointSchema(),
    packet: packetSchema,
    'evidence-query': evidenceQuerySchema,
    'firewall-policy': firewallPolicySchema,
    'firewall-dns': firewallDnsSchema,
    'gateway-chain': gatewayChainSchema,
    'private-resolver': privateResolverSchema,
  }
  return {
    topic, mode, engineVersion, supportedContractVersions,
    nativeTopologyVersion: 2,
    schema: z.toJSONSchema(schemas[topic], { target: 'draft-7', unrepresentable: 'any', reused: 'ref' }),
    ...(topic === 'firewall-dns' ? {
      savedEvidence: { field: 'application.privateDns.resolvers', maxResolvers: 32,
        schema: z.toJSONSchema(dnsResolverSchema, { target: 'draft-7', reused: 'ref' }),
        clients: 'Existing application.privateDns.clients entries with dnsServers:custom may include nonempty unique IPv4 servers[]. Absence stays unknown; effective guest use is declared separately in the request.',
        provenance: 'Supplied fresh-query assumptions, not observed DNS or application bindings. Negative evidence must explicitly be authoritative.' },
    } : {}),
    coverage: {
      level: 'structural',
      opaqueFields: topic === 'request' ? ['document.topology', 'application', 'vpnTransition.previousTopology', 'gatewayChain', 'privateResolver']
        : topic === 'private-resolver' ? ['configuration'] : [],
      authoritativeValidation: 'Native topology validation and semantic admission remain authoritative; chain and resolver payloads require simulate. JSON Schema acceptance is not modeled support or a passing assessment.',
    },
    compatibility: {
      vnetEndpoints: 'Native v2 vnet endpoints require an original VNet with no subnet inventory and an address in its declared IPv4 space. Local, virtual-hub and ordinary peering routing is modeled; no subnet, NIC, workload, packet or application endpoint is synthesized. Older builds need advertised vnetAddressSpaceEndpoints support.',
      interWanVpns: 'Full Hybrid supports one explicit static route-export link between hubs in different explicit WANs. Empty exports advertise nothing; unknown evidence is not assessed. Older builds may retain this optional native-v2 field without modeling it; use a build advertising wanFabrics inter-WAN support. No managed-gateway BGP is added.',
      p2s: 'Native v2 supports P2S gateways and representative clients using p2sGateways/p2sClients. Use original clientId endpoints, declared IPv4 route evidence and independent return routing. Older readers may retain these optional fields without modeling them; require capabilities.p2s native-v2 support. No OS, authentication, forced-tunnel or client-to-client assessment.',
      evaluate: 'Requires 1-64 uniquely identified requirements.',
      application: 'Requires contractVersion 2 and application; excludes packet, vpnPacket and requirements. Application declarations in topology also require version 2.',
      firewallPolicy: 'inventory.firewallPolicies[] contains reusable policies; inventory.firewallPolicyAttachments[] binds applianceId/policyId to original native-v2 VNet Azure Firewalls. Attached policy is canonical. Appliance-specific public IPs, DNAT targets and DNS workload bindings cannot be reused across multiple attachments. DNS servers and bindings are declared configuration only, not live resolution.',
      firewallDns: 'Separate contract-v2 simulate payload. Saved application.privateDns.resolvers bind original workload/NIC/IP identities to declared exact-name responses. Client-use declaration is required. Multiple configured upstreams remain aggregate not-assessed. No automatic application binding.',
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
