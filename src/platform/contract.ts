import type { HubFirewallPolicy } from '../model'
import { MAX_DOCUMENT_BYTES } from '../json-limits'
import type { AzNetTopology } from '../azure-net/model'
import type { AzEndpointRef, AzSimulationResult } from '../azure-net/engine'
import type { PacketRequest, PacketResult } from '../packet-flow'
import type { WorkloadIpReference } from '../inventory'
import type { VpnNatPacketRequest, VpnNatPacketResult } from '../vpn-nat-packet'
import { VPN_NAT_CAPABILITIES } from '../vpn-nat'
import { workspaceCapabilities, workspaceCapabilityLimits } from '../workspace-capabilities'
import { flowExportLimits } from '../flow-export-options'
import { applicationCapabilities } from '../application-capabilities'
import type { ApplicationRequest, ApplicationResult } from '../application'
import type { BgpInspection } from '../bgp-neighbors'
import type { RoutingEvidenceEnvelope, RoutingLimitation } from '../routing-evidence'
import type { VpnTransitionComparison, VpnTransitionRequest } from '../azure-net/vpn-migration'
import type { FirewallDnsRequest, FirewallDnsResult } from '../firewall-dns'
import type { GatewayChainRequest, GatewayChainResult } from '../gateway-load-balancer'
import type { PrivateResolverRequest, PrivateResolverResult } from '../private-resolver'

export const contractVersion = 1 as const
export const latestContractVersion = 2 as const
export const supportedContractVersions = [contractVersion, latestContractVersion] as const
export const platformModes = ['full'] as const
export const platformOperations = ['validate', 'simulate', 'evaluate', 'application'] as const
export const engineVersion = '2026.12.16.1'
export type PlatformMode = typeof platformModes[number]
export type PlatformDocument = { mode: 'full'; topology: AzNetTopology }
export type Endpoint = AzEndpointRef
export type FlowRequirement = {
  id: string
  kind: 'flow'
  source: Endpoint
  target: Endpoint
  sourceAddress: string
  destinationAddress: string
  expectation: 'allow' | 'deny'
  requiredFirewallHubId?: string
  requiredApplianceId?: string
  applianceChain?: { forward: string[]; reverse: string[] }
  firewallPolicy?: HubFirewallPolicy
}
export type RouteRequirement = {
  id: string
  kind: 'route'
  table: string
  hubTableId?: string
  prefix: string
  expectation: 'present' | 'absent'
}
export type PacketRequirement = {
  id: string
  kind: 'packet'
  packet: PacketRequest
  sourceAddress: string
  destinationAddress: string
  expectation: 'configured' | 'blocked'
  requiredBackend?: WorkloadIpReference & { address: string }
}
export type VpnTunnelRequirement = {
  id: string
  kind: 'vpn-tunnel'
  connectionId: string
  tunnelId: string
  expectation: 'eligible' | 'ineligible'
  binding?: { azureAddress: string; cpeAddress: string; gatewayInstanceId: string }
  underlayState?: 'available' | 'unavailable'
}
export type Requirement = FlowRequirement | RouteRequirement | PacketRequirement | VpnTunnelRequirement
export type PlatformRequest = {
  contractVersion: typeof supportedContractVersions[number]
  engineVersion?: string
  document: PlatformDocument
  operation: typeof platformOperations[number]
  locale?: 'en' | 'ja'
  requirements?: Requirement[]
  budget?: { maxMillis?: number; maxOutputBytes?: number }
  packet?: PacketRequest
  vpnPacket?: VpnNatPacketRequest
  vpnTransition?: VpnTransitionRequest
  application?: ApplicationRequest
  firewallDns?: FirewallDnsRequest
  gatewayChain?: GatewayChainRequest
  privateResolver?: PrivateResolverRequest
}
export type Assessment = {
  id: string
  outcome: 'satisfied' | 'violated' | 'not assessed'
  evidence: unknown
  reasons: string[]
  coverage?: RoutingEvidenceEnvelope
}
export type PlatformResult = {
  contractVersion: 1 | 2
  engineVersion: string
  revision: string
  status: 'complete' | 'invalid' | 'not assessed'
  document?: PlatformDocument
  simulation?: AzSimulationResult
  bgpNeighbors?: BgpInspection
  assessments: Assessment[]
  errors: { code: string; message: string }[]
  limitations: string[]
  routingLimitations?: RoutingLimitation[]
  packet?: PacketResult
  vpnPacket?: VpnNatPacketResult
  vpnTransition?: VpnTransitionComparison
  application?: ApplicationResult
  firewallDns?: FirewallDnsResult
  gatewayChain?: GatewayChainResult
  privateResolver?: PrivateResolverResult
}

export const platformLimits = {
  maxInputBytes: MAX_DOCUMENT_BYTES,
  maxOutputBytes: 8_000_000,
  maxMillis: 15_000,
  maxRequirements: 64,
  maxArrayItems: 4096,
  maxNodes: 512,
  maxConcurrency: 2,
}

export const capabilities = {
  gatewayChain: {
    contractVersion: 2, operation: 'simulate', request: 'gatewayChain', evidence: 'gatewayChain',
    scope: 'Conditional single-NVA Gateway Load Balancer chain declaration with original consumer, frontend, pool, rule, backend and VXLAN tunnel identities.',
    excluded: ['topology persistence', 'multiple backends', 'health and probe reachability', 'packet forwarding', 'NSG evaluation', 'live selection and sessions'],
  },
  privateResolver: {
    contractVersion: 2, operation: 'simulate', request: 'privateResolver', evidence: 'privateResolver',
    scope: 'Conditional fresh IPv4 A lookup using explicit VNet links, inbound endpoints and one forwarding ruleset per resolver context. No peering is inferred.',
    excluded: ['endpoint delegation and allocation', 'DNS transport and packet delivery', 'external DNS answers', 'public recursion', 'multiple rulesets per VNet', 'wildcard forwarding'],
  },
  firewallDns: {
    contractVersion: 2, operation: 'simulate', request: 'firewallDns', evidence: 'firewallDns',
    queries: ['fresh IPv4 A'], protocols: ['udp', 'tcp'], provenance: 'declared-configuration',
    scope: 'Original workload client, attached Firewall Policy and one unambiguous original private workload resolver. Independent routes, filtering and conditional replies; explicit declared answers, negatives and direct loop witnesses.',
    excluded: ['live DNS', 'cache state', 'automatic application bindings', 'UDP/TCP fallback', 'multi-upstream selection',
      'public/platform DNS transport', 'Private Resolver', 'on-premises resolver transport', 'recursive forwarding'],
    multipleServers: 'Per-server evidence only; aggregate always not-assessed.',
  },
  erRouteLearning: {
    modes: ['full'],
    standaloneGateway: ['allowRemoteVnetTraffic', 'allowVirtualWanTraffic'],
    vwanHub: ['allowNonVirtualWanTraffic', 'erVnetRouteTagging'],
    routing: 'Receiving-gateway import of eligible MSEE Azure-origin routes, independently per direction. Customer routes and hub routing preference are unchanged.',
    defaults: 'New authors disable controls. Absent legacy settings preserve enabled behavior. Capture omissions are unknown.',
    caveat: 'Source hub route-map upgrade status is explicit legacy/upgraded/unknown evidence. Upgraded tagging bypasses the standalone remote-VWAN filter; unknown status cannot certify filtering. Transit-origin exceptions remain not assessed, never enabled by a toggle.',
  },
  connectedGroups: {
    modes: ['full'], topologyVersion: 2,
    field: 'connectedGroups[]: {id,name,scope?:regional|global,memberVnetIds:originalVnetIds[]}',
    scope: 'Applied whole-VNet IPv4 ConnectedGroup connectivity; regional by default with known matching regions, global only when explicit. At most two memberships per VNet.',
    routing: 'Native System ConnectedGroup routes with original destination VNet and all eligible group IDs. Direct member-to-member traversal, independent replies, ordinary UDR selection; overlapping address spaces are withdrawn. No synthetic peerings, BGP, gateway sharing or transitive bridging.',
    limits: { maxGroups: 32, maxMembersPerGroup: 64, maxDerivedRoutes: 16384 },
    excluded: ['IPv6', 'subnet membership', 'AVNM discovery/deployment', 'same-pair explicit peering priority',
      'partial address-space overlap', 'overlapping destinations across groups', 'more-specific BGP precedence',
      'Private Endpoint/high-scale options', 'appliance/gateway transit', 'live Azure delivery'],
    export: 'Native JSON preserves membership. Bicep export rejects rather than flattening groups into peerings.',
  },
  wanFabrics: { modes: ['full'], sku: 'Standard', maxScopes: 2,
    interWanVpns: { modes: ['full'], maxLinks: 1, maxExportPrefixesPerDirection: 100,
      endpointKind: 'original-virtual-hub', routing: 'static-directional-exports', sourceTable: 'defaultRouteTable',
      managedGatewayBgp: false },
    ownership: 'Optional wans array with 0-2 scopes. Explicit scopes require wanId on every hub; absent scopes preserve legacy single-WAN routing.',
    routing: 'Automatic backbone is limited to hubs in the same scope. Fabric nodes and membership links are not flow endpoints or forwarding hops.',
    transit: 'Full Hybrid supports at most one explicit interWanVpns static IPv4 export link between original hubs in different explicit WANs. Selected Default-table routes only, no reflection or default export. No implicit cross-WAN transit or negotiated managed-gateway BGP.' },
  contractVersion: latestContractVersion, supportedContractVersions, engineVersion,
  modes: platformModes,
  topologyVersions: { full: 2 },
  vnetAddressSpaceEndpoints: {
    modes: ['full'], topologyVersion: 2, endpoint: { kind: 'vnet', vnetId: 'original VNet ID' },
    scope: 'Subnet-free VNets only; one routing witness per declared IPv4 address space. Original IDs, local/virtual-hub/ordinary-peering forwarding and independent replies.',
    limitations: 'Reaching declared VNet address space is not subnet, NIC, workload or live packet delivery. No packet/application endpoints, subnet UDRs, Internet breakout, ConnectedGroup or appliance handoffs are inferred.',
    compatibility: 'Require advertised vnetAddressSpaceEndpoints support. Existing native v2 documents and subnet endpoints are unchanged.',
  },
  operations: platformOperations,
  p2s: {
    modes: ['full'], topologyVersion: 2, topologyVersions: { full: 2 },
    endpoints: ['p2sClient'], evidence: 'Declared representative IPv4 client with predicted, configured, observed or unknown client routes.',
    endpointShapes: { nativeV2: { kind: 'p2sClient', clientId: 'original client ID' } },
    routing: 'Gateway pools and hub table contexts, independent forward/reply paths and bounded directional static inter-WAN S2S exports. No negotiated managed-gateway BGP.',
    collection: 'WAN opt-in selected-hub gateway configuration only; Full Hybrid capture import does not reconstruct P2S. No authentication, session inventory or installed client route collection.',
    compatibility: 'Native v2 readers must advertise P2S support. Older builds can retain optional p2sGateways/p2sClients fields without modeling them. Bicep export rejects rather than omitting P2S.',
    unknown: ['packet delivery in Azure', 'authentication', 'geographic selection', 'gateway-instance distribution',
      'client-to-client', 'IPv6', 'forced tunneling', 'protocol-specific route limits and OS metrics'],
  },
  application: applicationCapabilities,
  bgpNeighbors: {
    evidence: 'bgpNeighbors', version: 1, provenance: 'simulation',
    scope: 'Stable original resource, modeled speaker, relationship and directional session identities. Select exactly one local resource/instance before reading neighbors.',
    routes: 'Logical relationship candidates and distinct-prefix counts, not measured per-instance advertisements/counters. Received post-policy, advertised candidates and peer-received post-policy scopes remain distinct.',
    supported: ['both documented ARS speakers per configured NVA', 'explicit standalone VPN active/active or single-active perspective', 'logical site relationships'],
    unknown: ['managed ER/VWAN and gateway/ARS internal endpoint/session mappings', 'unspecified legacy VPN speaker multiplicity', 'physical Azure instance IDs', 'actual BGP establishment/FSM/uptime/counters', 'per-instance route divergence and failures'],
  },
  routingEvidence: {
    evidence: 'routingLimitations and assessments[].coverage', modes: ['full'],
    scope: 'Exact owned subnet/hub route assertions, original owner IDs, operation-specific limitations and admitted document revision.',
    completeness: 'Unclassified warnings and nonconvergence fail closed. Qualified component scopes conservatively include configured relationships, including disabled ones. Complete evaluation means requested assertions were assessed, not that the whole topology or live Azure is certified.',
    unchanged: ['native directional flow/packet completeness gates', 'Firewall ownership', 'prose/severity/acknowledgement do not authorize grading'],
  },
  rendering: {
    formats: ['gif', 'svg', 'png'], durationsMs: [1500, 2000], ...flowExportLimits,
    source: 'Existing flow assessment handle and exact assessmentId; independent per-leg trace evidence and topology revision.',
    view: 'Shared logical forwarding scene; expanded Firewall hops, direction colors and stopped/unknown states. Not a screenshot of the interactive canvas.',
    artifacts: 'Process-local, expiring, bounded base64 byte chunks. No arbitrary paths, URLs, uploads or file writes.',
    limits: { maxConcurrent: 1, maxRetained: 4, maxMillis: 30000, lifetimeSeconds: 600 },
  },
  mixedRouting: ['native hub tables/association/propagation', 'shared VWAN HRP selection', 'hub-owned and site-owned route maps',
    'integrated SD-WAN and original spoke NVA BGP peers', 'static VPN and converged mixed ER exports',
    'site inbound local preference', 'WAN branch export/default/learning controls'],
  gatewayCoexistence: {
    modes: ['full'], scope: 'Standalone ER/private-peering and S2S VPN gateways in one VNet; not Virtual WAN managed gateway controls.',
    configuration: 'Optional gateway sku, vpnType (RouteBased/PolicyBased) and vpnGatewayGeneration (Generation1/Generation2); omitted capture/legacy fields remain unknown. Basic, PolicyBased and GatewaySubnet /28 or longer are unsupported for coexistence.',
    routing: 'No-ARS equal-prefix ER preference, longest-prefix match and steady-state withdrawal/restoration. Same-VNet ARS branch-to-branch exchanges NVA/gateway and opposite-kind ER/VPN gateway routes; VPN requires explicit active/active and ASN 65515, but does not require VPN BGP enablement. Static VPN site prefixes can be exchanged.',
    unknown: ['live establishment/convergence/failover timing', 'Microsoft-peering failover', 'VPN Internet underlay reachability',
      'SKU regional availability/capacity and deployment readiness', 'IPsec traffic-selector enforcement', 'unknown gateway prerequisites'],
    boundaries: 'Azure outbound ER preference does not set site return policy. Configure site inbound local preference explicitly. ARS does not provide ER circuit-to-circuit transit; use Global Reach.',
  },
  overlappingVnets: {
    modes: ['full'], topologyVersion: 2,
    scope: 'Isolated IPv4 VNets may reuse prefixes and workload addresses. Packet endpoints bind to their original VNet/subnet/NIC; the selected identity never supplies a route.',
    validation: 'Ordinary directly peered VNets require non-overlapping address spaces. Selected-subnet peering retains its separate participating-address-space restrictions.',
    evidence: 'Local forward/reply paths and original single-service public/NAT mappings retain VNet context. Duplicate workload IP choices include the original network name and ID.',
    excluded: ['unresolved overlapping shared-transit destinations', 'Private Link Service and proxy forwarding', 'arbitrary multi-stage NAT composition', 'HA-ports overlap qualification', 'legacy standalone VWAN overlap qualification'],
  },
  composedNat: {
    modes: ['full'], topologyVersion: 2,
    scope: 'IPv4 TCP/UDP workload-to-workload chains of two to four original NVAs with explicit nva-snat declarations. Policies match the translated tuple at each waypoint; no destination identity supplies routing.',
    evidence: 'Ordered before/after tuples at original owners, independent routes to each inverse translator and the original source, and subnet/NIC NSGs at the visible tuple boundaries. Responses are conditional, not reverse initiations. Ports are illustrative.',
    compatibility: 'Existing single-router SNAT, public DNAT, VPN NAT and classic Firewall private handoff to its own subnet NAT Gateway retain their separate scopes.',
    excluded: ['arbitrary DNAT or public multi-router chains', 'managed-hub/gateway/VPN NAT composition', 'HA-ports steering', 'live guest/session state'],
    maxNvas: 4,
  },
  privateLink: {
    modes: ['full'], topologyVersion: 2,
    destination: '{kind:private-endpoint,privateEndpointId:originalId}',
    configuration: 'inventory.privateLinkServices[] declares original provider owner, loadBalancerId/frontendId, natIpConfigurations, provisioningState and proxyProtocol; privateEndpointConnections[] binds privateEndpointId/serviceId with explicit approval state.',
    scope: 'Declared approved IPv4 TCP/UDP Private Endpoint to Standard internal NIC-backed Load Balancer. One original NAT configuration with Private Link Service network policies explicitly disabled. Separate original consumer and provider networks, filtering and conditional responses; no VNet transit.',
    evidence: 'Consumer endpoint/connection, provider service/NAT configuration and LB/backend identities; translated tuples, declared health and independent provider/consumer return routing. No live provisioning, allocation, session or application verification.',
    excluded: ['Proxy Protocol v2', 'multiple NAT configurations', 'intermediate router/translation composition', 'Direct Connect preview', 'Application Gateway private connectivity', 'inferred capture associations'],
  },
  subnetPeering: {
    modes: ['full'], topologyVersion: 2,
    field: 'vnetPeerings[].scope: {type:whole-vnet} or {type:subnets,subnetAIds:originalIds[],subnetBIds:originalIds[]}; omitted scope preserves legacy whole-VNet peering.',
    scope: 'Direct IPv4 owned-subnet forwarding and classical ExpressRoute gateway transit with the original GatewaySubnet selected. Preview peering and remote-gateway BGP routes are visible even in unselected local subnets; forwarding requires participation on both ends. Gateway transit requires the ordinary transit/remote-gateway flags. ER exports the original gateway VNet address spaces and only participating spoke prefixes. Not NSG enforcement or peering-route suppression.',
    constraints: 'One link per VNet pair; 1-200 unique owned subnet IDs per side; at most 1,000 remote participating subnets per VNet; participating address spaces must be unique across peerings.',
    export: 'Mirrored peerCompleteVnets=false/localSubnetNames/remoteSubnetNames on API 2024-05-01. Type changes require Azure deletion/recreation; membership edits require update/sync. Capture requires matching explicit scopes on both directions.',
    excluded: ['IPv6', 'VPN gateway/ARS/VWAN/appliance transit composition', 'gateway composition without a uniquely owned selected GatewaySubnet', 'private endpoints', 'delegated-subnet over-advertisement',
      'verified subscription allowlisting or VM SKU readiness', 'AVNM connected-group orchestration', 'live Azure enablement'],
  },
  nvaBgp: {
    modes: ['full'], evidence: 'simulation.nvaBgpPeers[originalApplianceId][]',
    scope: 'Original ARS/VNet and NVA/VNet identities, per-peer received candidates, explicit availability, supported outbound policy scope and receiving-AS loop rejection.',
    selection: 'selectedByArs is the exporting ARS selection, not an NVA best path. Distinct same-prefix candidates from different peers are retained.',
    vmFailure: 'Native v2 original nva-vm appliances may declare simulatedVmFailure:true. Whole-VM failure withholds ARS/VWAN NVA BGP advertisements; nvaBgpPeers state is vm-failed and the outer BGP neighbor availability is unavailable. Remove the flag to restore the configured model; no live convergence or session continuity is certified.',
    reflection: 'Different-VNet NVA reflection requires exporting ARS branchToBranchTraffic. Disabling it preserves peer availability, ARS inbound learning, local NIC programming and connected VNet advertisements. Same-VNet flag behavior is not assessed; legacy prefix eligibility is retained.',
    attributes: 'Received different-VNet BGP-NVA candidates prepend ARS ASN 65515 after outbound policy. sourceRoute retains the separate ARS-learned source identity/path/next hop before outbound policy. Wire next-hop IP is explicitly not-assessed: the model has no managed endpoint bindings. Same-VNet and gateway-source wire AS paths are omitted as not-assessed. Captured native endpoint/path/next-hop observations remain separate, never assigned to modeled roles.',
    policyProjection: 'routeServerOutbound is a source-side policy/SDN projection, not receiver wire attributes. VNet-scoped SDN propagation and NVA BGP eligibility are distinct.',
    gatewaySummaries: 'When the exporting VNet configures summarizedGatewayPrefixes, each peer carries gatewaySummaryAssessment.status=not-assessed with original configuration/prerequisite identities. Received candidates cannot establish presence or absence of those summaries. Gateway-to-on-premises documentation does not qualify ARS-to-NVA behavior.',
    excluded: ['NVA best-path selection or forwarding from received candidates', 'unmodeled gateway summaries', 'ARS neighbor IPs',
      'native per-instance sessions and counters', 'live adjacency', 'vendor-specific per-neighbor configuration'],
  },
  orderedApplianceChains: {
    modes: ['full'], field: 'applianceChain', expectation: 'allow',
    scope: 'Explicit forward and reverse ordered subsequences of complete delivered original-appliance traces; 1-16 distinct IDs per leg.',
    excluded: ['unknown owners', 'legacy waypoint combinations', 'HA health/orchestration', 'vendor internals', 'live security rules or sessions'],
  },
  haPorts: {
    modes: ['full'], topologyVersion: 2,
    scope: 'One internal Standard LB/frontend/pool; legacy floating single-NIC backends or explicitly qualified original dual-NIC NVA VMs with nonfloating LAN HA and one public WAN companion. One UDR steering boundary per leg.',
    declaration: 'inventory.loadBalancers[].rules[].haPortsForwarding: preserve-tuple; HA ports true, protocol all and ports 0. Nonfloating requires original LAN/WAN interfaceRouting and the qualified public companion.',
    selection: 'Declared health and independent probe NSGs; unknown eligibility fails closed. Stable original-ID selection, not Azure hashing. Forwarding-disabled backends are not silently replaced.',
    vmFailure: 'vnets[].appliances[].simulatedVmFailure:true on an original nva-vm excludes its LB backend eligibility and blocks associated NIC/direct endpoint and transit forwarding (native dropped-vm-failed). Configuration and probe declarations are preserved; removing the flag restores configured behavior, not live health or sessions.',
    evidence: 'Native hops[].haPorts; packet.haPorts forward/reply original frontend/rule/pool/backend identities, probe evidence and independently checked symmetry.',
    companion: 'Same original VMs, exact WAN NIC/IP targets, one public Standard frontend/pool, management inbound NAT, one floating service and explicit outbound SNAT. Declared guest DNAT/optional LAN source translation and forwarded WAN SNAT are separate packet stages. Public and internal selection are independent.',
    excluded: ['undeclared nonfloating or multi-NIC layouts', 'direct internal VIP destination', 'extra internal frontends/pools, multi-IP NICs or arbitrary LB/NAT chains',
      'common LB hashing or guaranteed cross-LB symmetry', 'live probes/convergence', 'guest OS readiness', 'session replication/continuity'],
  },
  nvaInterfaceRouting: {
    modes: ['full'], topologyVersion: 2,
    declaration: 'vnets[].appliances[].interfaceRouting on nva-vm: original inventory workload/NIC/IP references, guestForwarding enabled/disabled/unknown, guestTranslation none/declared/unknown, enabled guest routes selecting an egress interface or drop. Existing inventory routerSnatPolicies nva-snat binds egressInterfaceId; routerDnatPolicies nva-dnat binds ingressInterfaceId and optional sourceTranslationInterfaceId.',
    scope: 'Owned private transit, direct WAN Standard instance-public-IP translation, and the qualified haPorts dual-LB composition. Forwarded workloads use explicit guest WAN SNAT before platform public mapping, distinct from NVA-originated egress. UDRs resolve original interfaces; guest LPM selects egress, then Azure routes apply. Conditional returns evaluate guest and Azure routing independently. Legacy behavior is unchanged when omitted.',
    evidence: 'Native hops[].nvaInterfaces and packet.steps[].nvaInterfaces preserve ingress/egress original references, addresses/subnets and guestRouteId. Packet NSGs use ingress inbound and egress outbound tuples; no-NAT requires an explicit declaration.',
    unknowns: 'Missing ingress/interface ownership, unknown guest forwarding, equal-prefix guest alternatives and unsupported compositions are not assessed; no arbitrary first/primary NIC fallback.',
    visual: 'VNet detail retains one original appliance/backing VM and NIC attachment references, with declared LAN/WAN roles and a compact separate guest-route disclosure.',
    excluded: ['interface-aware NAT Gateway or arbitrary public-LB chains', 'BGP or VPN-overlay composition', 'undeclared multi-interface HA ports', 'Gateway Load Balancer/VXLAN', 'guest firewall/OS readiness', 'live sessions or convergence'],
  },
  staticHubFirewall: {
    scope: 'Single hub, declared original hub.firewall ID/name, CIDR/ResourceId routes to that ID only. With routing intent, only defaultRouteTable Firewall statics are supported.',
    forwarding: 'Longest prefix, then static over learned for equal prefixes; independent local-connection Firewall onward and return lookups.',
    assertions: 'flow firewallPolicy: {hubId, forward: required|bypassed, reverse: required|bypassed}, with expectation allow.',
    excluded: ['multi-hub static inspection', 'static branch-to-branch inspection', 'arbitrary IP/resource next hops and spoke NVAs',
      'routing intent with custom tables or VNet-connection hub next hops', 'unobserved capture reconstruction', 'Firewall policy, sessions, packet/application delivery'],
  },
  workspace: { capabilities: workspaceCapabilities.map(entry => ({ feature: entry.feature, full: true })), limitations: workspaceCapabilityLimits },
  vpnOverEr: {
    modes: ['full'], topologyVersion: 2,
    scope: 'Classic RouteBased VPN with explicit Standard public-IP capability, owned private endpoints and selected same-circuit ER links. Active/active requires explicit vpnInstances and configured connection.tunnels membership.',
    routing: 'Independent outer ER dependency resolution with all private overlays withdrawn; explicit shared-CPE static policies still apply. Inner workloads retain normal routing and site policies; direct ER fallback is not IPsec.',
    evidence: 'Legacy simulation.vpnUnderlays[connectionId]; explicit simulation.vpnTunnels[JSON.stringify([connectionId,tunnelId])] with per-session route provenance; directional flow vpnTunnelPaths.',
    excluded: ['legacy static VPN overlay without instance bindings', 'VPN NAT composition', 'Virtual WAN/NVA/SD-WAN private overlay',
      'actual on-prem underlay context configuration', 'IKE/IPsec SAs, crypto correctness, packet delivery, MTU/MSS, throughput and convergence'],
  },
  vpnTunnels: {
    modes: ['full'], topologyVersion: 2,
    configuration: 'gateway.vpnInstances: stable original IP-configuration mappings; connection.tunnels: only configured CPE membership. One site.vpnRouting context/FIB may own multiple tunnels and share a CPE BGP loopback.',
    binding: 'Effective connection.bgpPeer (LNG) and gatewayCustomBgpIpAddresses select the instance default/custom BGP source. Explicit CPE listener/source/ASN, initiation and source-qualified peer routes determine declarative eligibility.',
    requirements: 'kind=vpn-tunnel; exact connectionId/tunnelId; expectation=eligible|ineligible; optional exact binding {azureAddress,cpeAddress,gatewayInstanceId} and ER underlayState=available|unavailable.',
    evidence: 'simulation.vpnTunnels and bgpNeighbors.neighbors[].vpnTunnel: transport, explicit SA assumption, expected pair, separate observations, shared-FIB forward/return peer lookups and per-session route provenance.',
    unknown: ['BGP Established or observed TCP success from eligibility', 'unmapped capture tunnel membership', 'dynamic self/cross-overlay peer-route feedback',
      'transition history and SA persistence (simulation.vpnTransitionAssessment)', 'live vendor/platform collateral failure', 'Internet transport without an explicit assumption'],
    snapshots: 'Optional vpnTransition:{previousTopology,event:{id,description}} on simulate/evaluate. Returns preserved source snapshots, retained/added/removed tunnel identities and derived per-tunnel/CPE/gateway/subnet deltas, with inPlaceReproduction=not-assessed. Not an event replay or SA persistence model.',
  },
  vpnNat: { operation: 'simulate', requestField: 'vpnPacket', modes: ['full'], providers: VPN_NAT_CAPABILITIES,
    endpoints: 'One original connectionId, ingress/egress initiation and explicit IPv4 TCP/UDP tuple. Replies are assessed only within that forward request.',
    outcomes: 'Native routing and per-leg translation only; security/application delivery not assessed.' },
  inventory: ['optional original workload/NIC/IP-configuration/public-IP identities', 'explicit owned VNet subnets; no inferred VMs or addresses',
    'optional original subnet/NIC NSG associations and bounded rule declarations',
    'regional Standard Load Balancer frontends, original NIC pools, probes/declared health, ordinary/inbound-NAT/outbound rules and explicit IPv4 primary association'],
  firewallPolicies: {
    modes: ['full'], topologyVersion: 2,
    configuration: 'inventory.firewallPolicies[] and firewallPolicyAttachments[] with original applianceId/policyId; reusable shared controls, DNS proxy/declared IPv4 servers, network SNAT private ranges/public IP pool and priority-ordered DNAT/network/application collections.',
    precedence: 'DNAT, network, application; then group priority, collection priority and original rule order. DNAT uses original per-rule priority within a collection.',
    canonical: 'Attached policy replaces legacy per-appliance SNAT/DNAT/proxy declarations at evaluation time. Explicit immutable migration preserves original rule identities and unknown controls; detaching retains the policy resource but disables its execution.',
    bindingLimits: 'Policies containing appliance-specific public IPs, DNAT targets or DNS workload bindings cannot be blindly attached to another Firewall. Address-independent policies support multiple attachments.',
    dns: 'Explicit DNS proxy enabled/server settings are configuration, not a live DNS provider. Application rules require declared hostname-to-workload bindings; unknown DNS proxy controls leave application proxy assessment unknown. Network and DNAT rules do not require a live DNS answer.',
    evidence: 'Packet steps include firewallPolicy policyId/groupId/collectionId/ruleId/ruleType/action. Application decisions preserve separate proxy connections and original policy/rule selection.',
    excluded: ['TLS inspection', 'policy inheritance', 'live DNS', 'threat feeds', 'new arbitrary proxy or translating chains'],
  },
  packet: { operation: 'simulate', addressFamily: 'IPv4', protocols: ['tcp', 'udp'], ports: '1-65535',
    endpoints: ['owned workload/NIC/IP-configuration tuple', 'explicit external public address', 'original Standard static public-IP ingress frontend',
      'destination-only original Load Balancer/frontend identity', 'explicit assumed subnet-host with original VNet/subnet IDs and usable IPv4; no inventory is created',
      'site-host with original siteId and explicit owned IPv4; private site/subnet/workload probes, not on-premises filtering or application delivery'],
    hypotheticalHosts: 'Ordinary native-v2 VNet subnets only, excluding infrastructure/delegated/service scopes and declared allocations. Native private routing and known subnet NSGs only; NIC policy, translation, service membership, guest/application readiness and live address availability remain unassessed. No exact real-inventory curriculum credit.',
    outcomes: ['reachable', 'unreachable', 'not-assessed'], readiness: 'NSG denial assessed separately; delivery and guest/firewall readiness not assessed',
    nsg: ['ordered subnet/NIC new-flow intersection and first-priority/default-rule evidence',
      'original NVA backing subnet/NIC checks at private pre/post-guest-SNAT tuples',
      'scoped VirtualNetwork/Internet and explicit AzureLoadBalancer probe context',
      'conditional responses, not persistent/live sessions or new reverse initiations',
      'unknown capture/dynamic selectors/illustrative domains remain unassessed'],
    translation: ['explicit direct Standard NAT Gateway and instance public IP', 'declared single-router Firewall network-rule/NVA guest SNAT',
      'classic non-zone-redundant Firewall private handoff to Standard NAT Gateway', 'conditional inverse translation and independently checked router return routes',
      'Standard public VM private-destination mapping', 'explicit single original Firewall/NVA public DNAT with private-tuple filters and response-owner routing',
      'ordinary Standard LB frontend/backend mapping, specific inbound NAT, independent probe/data filtering and illustrative known-eligible selection',
      'public LB explicit/implicit rule SNAT after route selection; below NAT Gateway/instance public IP and distinct from existing ingress response ownership'],
    translationLimits: ['illustrative allocation/ports only', 'unsolicited ingress requires an explicitly selected supported frontend and permission',
      'NAT Gateway cannot publish ingress', 'unknown/multiple router NAT, secured-hub private DNAT interfaces and forced-tunnel translation unassessed',
      'no StandardV2/IPv6/NAT64/application-rule proxy/capacity/timer predictions',
      'no Basic/Gateway/global LB, general HA ports/Floating IP/DSR OS support beyond the explicit haPorts slice, private-backend hairpin, live health/session migration or extra ingress translation stages'] },
  requirements: ['flow: owned IPv4 endpoints, allow/deny, return path, modeled inspection', 'route: exact-prefix presence/absence in owned subnet tables or explicit hub table scope, subject to complete modeled coverage',
    'packet: bound original IPv4 endpoints/backend, configured routing/filtering/translation and conditional response or proven initiation blocker; not runtime delivery/health certification'],
  outcomes: ['satisfied', 'violated', 'not assessed'],
  limits: platformLimits,
  privacy: 'Local deterministic computation. No HTTP listener, files, Azure credentials or cloud calls. An external AI may receive tool inputs/results.',
  excluded: ['elapsed Azure convergence/history', 'guest/firewall rules and live dynamic NAT/session enforcement', 'application or packet delivery', 'unobserved imported controls', 'identity and verified badges'],
}
