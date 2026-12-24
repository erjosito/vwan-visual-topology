import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { PlatformJobs } from './jobs'
import { RenderJobs } from './render-jobs'
import { evidenceQuerySchema, queryEvidence } from './evidence'
import { discoverSchema, schemaTopics, simulationRequestSchema } from './schemas'
import { capabilities, engineVersion, platformModes } from '../src/platform/contract'
import fullExample from '../public/docs/samples/azure-net/hybrid-vwan-and-hub-spoke.json'
import connectedGroupExample from '../public/docs/samples/azure-net/connected-vnet-groups.json'

const server = new McpServer({ name: 'azure-network-simulator', version: engineVersion })
const jobs = new PlatformJobs()
const renders = new RenderJobs()
const reply = (data: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data,
})
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const evidenceSections = ['document', 'simulation', 'bgpNeighbors', 'assessments', 'packet', 'vpnPacket', 'vpnTransition', 'application', 'firewallDns', 'gatewayChain', 'privateResolver', 'limitations', 'routingLimitations'] as const

server.registerTool('get_capabilities', {
  description: 'Discover supported modes, contract/engine versions, limits and privacy boundaries. No network or Azure access.',
  inputSchema: {}, annotations,
}, async () => reply(capabilities))

server.registerTool('get_schema', {
  description: 'Discover a topic-specific JSON Schema (request, requirements, endpoints, packet or evidence-query), or omit topic for authored examples. Only full mode and native topology v2 are supported. Structural schemas do not replace native semantic validation.',
  inputSchema: { mode: z.enum(platformModes), topic: z.enum(schemaTopics).optional() }, annotations,
}, async ({ mode, topic }) => topic ? reply(discoverSchema(mode, topic)) : reply({
  ...capabilities,
  envelope: { contractVersion: 1, operation: 'evaluate', document: { mode, topology: 'native topology JSON shown below' }, requirements: [], budget: { maxMillis: 15000, maxOutputBytes: 8000000 } },
  endpointShapes: [{ kind: 'subnet', vnetId: 'ID', subnetId: 'ID' }, { kind: 'vnet', vnetId: 'ID' }, { kind: 'site', siteId: 'ID' }, { kind: 'p2sClient', clientId: 'ID' }],
  requirementShapes: [
    { id: 'unique-tunnel-id', kind: 'vpn-tunnel', connectionId: 'original-connection-id', tunnelId: 'original-tunnel-id',
      expectation: 'eligible or ineligible', binding: { azureAddress: 'fixed IPv4', cpeAddress: 'fixed IPv4', gatewayInstanceId: 'original-instance-id' },
      underlayState: 'available or unavailable (ER only)', note: 'Configuration eligibility and explicit dependencies, not BGP Established or delivery. Unknown mappings cannot pass.' },
    { kind: 'flow', expectation: 'allow',
      applianceChain: { forward: ['original-firewall-id', 'original-sdwan-id'], reverse: ['original-sdwan-id', 'original-firewall-id'] },
      note: 'Optional ordered waypoint subsequences. Each leg needs 1-16 distinct original appliance IDs. Do not combine with other waypoint fields; not HA or session enforcement.' },
    { kind: 'flow', expectation: 'allow', firewallPolicy: { hubId: 'original hub ID', forward: 'required or bypassed', reverse: 'required or bypassed' },
      note: 'Optional per-leg inspection predicate; independent return routing; do not combine with legacy waypoint fields. This is not a Firewall permission or delivery assertion.' },
    { id: 'unique-packet-id', kind: 'packet', packet: 'explicit packet request', sourceAddress: 'fixed original IPv4', destinationAddress: 'fixed original IPv4',
      expectation: 'configured or blocked (configuration only)', optional: 'requiredBackend: original workloadId/nicId/ipConfigurationId/address binding; no live readiness certification' },
    { id: 'unique-goal-id', kind: 'flow', source: 'owned endpoint', target: 'owned endpoint', sourceAddress: 'IPv4', destinationAddress: 'IPv4', expectation: 'allow or deny', optionalWaypoint: 'requiredApplianceId or requiredFirewallHubId' },
    { id: 'unique-route-id', kind: 'route', table: 'simulation subnet table key, or hub ID with explicit hubTableId', prefix: 'canonical IPv4 CIDR', expectation: 'present or absent', optional: 'hubTableId: exact owned table ID, subject to complete modeled coverage' },
  ],
  example: fullExample,
  optionalErRouteLearning: {
    standaloneGateway: { allowRemoteVnetTraffic: false, allowVirtualWanTraffic: false },
    vwanHub: { allowNonVirtualWanTraffic: false, erVnetRouteTagging: 'unknown' },
    scope: 'Receiving ER gateways only; not packet ACLs or per-connection controls.',
    defaults: 'New authored gateways disable controls; omitted legacy settings retain enabled behavior. Capture omissions carry erRouteLearningStatus:unknown, never verified defaults.',
    caveat: 'Source tagging is legacy, upgraded or unknown. VWAN route-map upgrades bypass the standalone remote-VWAN filter. Unknown tagging with filtering disabled is not assessed. Transit rules and HRP are not overridden.',
  },
  optionalConnectedGroups: {
    connectedGroups: [{ id: 'group', name: 'Applied mesh', scope: 'regional', memberVnetIds: ['original-vnet-a', 'original-vnet-b'] }],
    boundary: capabilities.connectedGroups,
    example: connectedGroupExample,
  },
  optionalWanScopes: {
    wans: [{ id: 'wan-a', name: 'WAN A', allowBranchToBranchTraffic: true }],
    hubOwnership: 'Every hub must carry wanId matching an explicit scope. Omit scopes for legacy single-WAN behavior. Empty scopes are allowed only without hubs. At most two scopes, Standard only.',
    boundary: 'WANs are membership fabrics, never forwarding endpoints. Cross-WAN backbone propagation is disabled. Membership links are excluded from rendered packet paths.',
  },
  optionalWanFederation: {
    wans: [{ id: 'wan-a', name: 'WAN A' }, { id: 'wan-b', name: 'WAN B' }],
    hubOwnership: 'Every hub must carry wanId matching an explicit scope. Without scopes the legacy single-WAN behavior is unchanged.',
    interWanVpns: [{ id: 'tunnel', name: 'Declared S2S', aHubId: 'hub-in-a', bHubId: 'hub-in-b', enabled: true,
      status: 'configured or unknown', aToB: ['10.10.0.0/16'], bToA: ['10.20.0.0/16'] }],
    boundary: 'Cross-WAN S2S needs two explicit WANs and at most one manually declared route-export link; selected Default-table IPv4 routes only, no reflection. P2S pool prefixes need explicit return exports. Gateway session negotiation and default-route exports unsupported. Independent node/input/output budgets still apply.',
  },
  optionalP2s: {
    p2sGateways: [{ id: 'user-gateway', name: 'Remote access', hubId: 'original hub ID', enabled: true, status: 'configured',
      configurations: [{ id: 'user-configuration', name: 'Users', pools: ['172.30.240.0/24'],
        hubRouting: { status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: ['defaultRouteTable'], labels: ['default'] } }] }],
    p2sClients: [{ id: 'client', name: 'Representative client', gatewayId: 'user-gateway', configurationId: 'user-configuration',
      address: '172.30.240.4', connected: true, routes: { status: 'predicted', prefixes: [] } }],
    clientRoutes: 'Predicted prefixes must be empty. Configured/observed routes supply IPv4 prefixes; observed requires capturedAt. Unknown evidence cannot pass. No forced tunneling or client-to-client assessment.',
    boundary: capabilities.p2s,
  },
  optionalStaticHubFirewall: { firewall: { id: 'original-local-firewall', name: 'Local Azure Firewall' },
    staticRoute: { name: 'inspect-private', destinationType: 'CIDR', destinations: ['10.0.0.0/8'], nextHopType: 'ResourceId', nextHop: 'original-local-firewall' },
    boundary: 'Single hub, routing intent disabled; define the route in the ingress associated hub table. Unknown targets remain unassessed.' },
  renderRequest: { tool: 'start_render', handle: 'finished evaluation job handle', assessmentId: 'exact flow requirement ID',
    options: { format: 'gif, svg or png', durationMs: '1500 or 2000', width: '640-1400' },
    retrieval: 'get_render_job, then get_artifact; decode each base64 byte chunk separately and concatenate bytes in offset order. SVG includes animation; PNG is a static frame.' },
  optionalPacket: { operation: 'simulate', packet: { source: { kind: 'workload', workloadId: 'ID', nicId: 'ID', ipConfigurationId: 'ID' }, target: { kind: 'external', address: 'explicit public IPv4' }, protocol: 'tcp or udp', sourcePort: '1-65535', destinationPort: '1-65535' }, result: 'packet section; independent routing probes, no delivery/security/NAT certification' },
  optionalFirewallDns: { contractVersion: 2, operation: 'simulate',
    firewallDns: { version: 1, applianceId: 'original Firewall', client: { kind: 'workload', workloadId: 'ID', nicId: 'ID', ipConfigurationId: 'ID' },
      clientUsesVnetDns: 'true, false or unknown', name: 'exact modeled query name', type: 'A', cache: 'fresh', protocol: 'udp or tcp', sourcePort: 49152 },
    evidence: 'firewallDns section. get_schema topic:firewall-dns includes saved original resolver declarations and explicit response schema.',
    boundary: capabilities.firewallDns },
  optionalGatewayChain: { contractVersion: 2, operation: 'simulate', request: 'gatewayChain',
    schemaTopic: 'gateway-chain', evidence: 'gatewayChain', boundary: capabilities.gatewayChain },
  optionalPrivateResolver: { contractVersion: 2, operation: 'simulate', request: 'privateResolver',
    schemaTopic: 'private-resolver', evidence: 'privateResolver', boundary: capabilities.privateResolver },
  optionalVpnPacket: { operation: 'simulate', vpnPacket: { connectionId: 'original NAT-associated VPN connection ID', direction: 'ingress or egress',
      tuple: { sourceAddress: 'original initiator IPv4', destinationAddress: 'initiator-visible destination IPv4',
        protocol: 'tcp or udp', sourcePort: '1-65535', destinationPort: '1-65535' } },
      result: 'vpnPacket section: original/translated tuples, native forwarding and one bounded conditional reply; no security/application delivery certification' },
  optionalVpnOverEr: {
    gateway: { kind: 'Vpn', activeActive: false, vpnType: 'RouteBased', publicIpSku: 'Standard',
      enablePrivateIpAddress: true, privateIpAddresses: ['owned GatewaySubnet RFC1918 IPv4'] },
    connection: { targetKind: 'vnet-gateway', targetId: 'original VPN gateway ID', bgpEnabled: true, useLocalAzureIpAddress: true,
      advertisedPrefixes: ['exact existing site workload prefix'],
      underlay: { kind: 'express-route', azureLinkId: 'original Azure ER link ID', siteLinkId: 'original site ER link ID',
        azureEndpoint: 'owned GatewaySubnet private IPv4', onPremEndpoint: 'site private device IPv4' } },
    siteErLink: { advertisedPrefixes: ['exact existing site transport prefix; host/subnet/aggregate allowed'] },
    note: 'An absent advertisedPrefixes selection exports all site routes; [] withdraws all BGP export. Configure the on-prem independent endpoint context and workload inbound local preference explicitly.',
  },
  optionalVpnTunnels: {
    gateway: { vpnInstances: [{ id: 'stable-instance-id', ipConfigurationId: 'original-ip-configuration-id', enabled: true,
      defaultBgpIpAddresses: ['owned GatewaySubnet IPv4'], customBgpIpAddresses: ['169.254.21.2'],
      privateIpAddress: 'owned private outer IPv4', publicIpAddress: 'owned public outer IPv4', provenance: { kind: 'authored or capture', source: 'explicit mapping source' } }] },
    connection: {
      staticPrefixes: ['explicit CPE workload CIDR when BGP is disabled; [] means none'],
      staticAzurePrefixes: ['explicit Azure workload CIDR when BGP is disabled; [] means none'],
      bgpPeer: { address: 'effective LNG BGP IPv4', asn: 64513, provenance: { kind: 'authored or capture', source: 'LNG source' } },
      gatewayCustomBgpIpAddresses: [{ ipConfigurationId: 'original-ip-configuration-id', customBgpIpAddress: '169.254.21.2' }],
      tunnels: [{ id: 'original-tunnel-id', gatewayInstanceId: 'stable-instance-id', enabled: true, ipsec: 'available or unavailable or unknown',
        transport: 'express-route underlay shape above, or {kind:internet,azureEndpoint:IPv4,onPremEndpoint:IPv4,availability:available|unavailable|unknown}',
        bgp: { cpeLocalAddress: 'effective LNG BGP IPv4', cpePeerAddress: 'expected Azure BGP IPv4', cpeRemoteAsn: 65515, cpeInitiates: true, routingContextId: 'shared-fib' },
        observations: [{ id: 'observation-id', source: 'capture provenance', timestamp: 'ISO timestamp', azureAddress: 'observed IPv4', cpeAddress: 'observed IPv4', initiator: 'azure or cpe', state: 'historical text only' }] }],
    },
    site: { vpnRouting: { contextId: 'shared-fib', localAddresses: ['owned CPE BGP IPv4'], peerRoutes: [{
      id: 'peer-host-route', prefix: 'Azure BGP peer /32', enabled: true, sourceAddress: 'optional CPE source IPv4',
      nextHop: { kind: 'tunnel', connectionId: 'original-connection-id', tunnelId: 'original-tunnel-id' },
    }] } },
    note: 'Specify only configured tunnels, not all gateway endpoints. Per-tunnel transport replaces connection-level underlay. Static tunnels require staticPrefixes and staticAzurePrefixes. CPE peerRoutes also govern workload and outer-endpoint forwarding, with ER-link/drop next hops supported. Missing captured CPE membership stays unassessed. Native snapshots preserve IDs; clean recomputation does not reproduce transition history or SA continuity.',
  },
  optionalVpnTransition: {
    operation: 'simulate or evaluate', vpnTransition: { previousTopology: 'previous native topology JSON',
      event: { id: 'ordered-event-id', description: 'explicit authored change, not a measured SA event' } },
    result: 'vpnTransition section: source snapshots and derived eligibility/route deltas. inPlaceReproduction=not-assessed; no inferred SA continuity or TCP history.',
  },
  packetDestinationShapes: [{ kind: 'public-ip', publicIpId: 'original public-IP ID' },
    { kind: 'load-balancer', loadBalancerId: 'original LB ID', frontendId: 'original frontend ID' },
    { kind: 'private-endpoint', privateEndpointId: 'original consumer Private Endpoint ID' }],
  packetSiteEndpoint: { kind: 'site-host', siteId: 'original site ID', address: 'explicit IPv4 within that site prefix; source or destination for private probes' },
  inventoryShapes: {
    workloads: [{ id: 'VM_ID', name: 'Workload name', nicIds: ['NIC_ID'], backingDeviceId: 'optional existing router ID; omit for normal VMs' }],
    nics: [{ id: 'NIC_ID', name: 'NIC name', owner: { kind: 'vnet', id: 'existing network ID' },
      ipConfigurations: [{ id: 'IP_CONFIG_ID', name: 'Primary', subnetId: 'existing owned subnet ID', privateIp: 'optional known IPv4', publicIpId: 'optional public-IP ID',
        primary: 'optional boolean; missing role on multiple configurations is unknown' }] }],
    publicIps: [{ id: 'PUBLIC_IP_ID', name: 'Public IP name', address: 'optional known public IPv4' }],
    firewallPolicies: { location: 'topology.inventory.firewallPolicies[]', schemaTopic: 'firewall-policy',
      identity: { id: 'POLICY_ID', name: 'Reusable Azure Firewall Policy' },
      controls: 'Shared sku, configuration, parentPolicy, dnat, threatIntelligence, idps, tlsInspection, provisioningState and explicitProxy controls use the legacy bounded Firewall enums.',
      dnsProxy: { enabled: 'boolean or unknown', servers: ['declared IPv4 DNS server'], configuration: 'complete or unknown' },
      snat: { publicIpIds: ['original Standard static public IP ID'], privateRanges: ['IANAPrivateRanges'], zoneRedundant: false, configuration: 'complete or unknown' },
      collections: 'Ordered network/application collections use the existing Firewall proxy shape. DNAT collections use type:dnat, action:dnat, id/groupId/groupPriority/priority and original DnatRule[] rules.',
      dnsBindings: 'Explicit canonical hostname-to-workload, external/site IPv4 or original private AppGW frontend bindings. Frontend backend: {kind:application-frontend,serviceId,frontendId}, only for bounded inspected HTTP composition, never standalone Firewall forwarding or inferred DNS answers.',
      precedence: 'DNAT before network before application, then group priority, collection priority and original rule order. DNAT preserves the existing DnatRule priority order within each collection.',
      reuse: 'Address-independent policies may attach to multiple original native-v2 VNet Firewalls. Public IPs, DNAT targets and DNS workload bindings require separate compatible appliance bindings; copying these across attachments is rejected.',
      legacy: 'An attached policy is canonical and suppresses legacy routerSnatPolicies/routerDnatPolicies/firewallProxy configuration for that original Firewall; explicit migration preserves rules and unknown controls.' },
    firewallPolicyAttachments: [{ applianceId: 'original native-v2 azure-firewall appliance ID', policyId: 'POLICY_ID' }],
    loadBalancers: [{ id: 'LB_ID', name: 'Regional Standard LB', sku: 'Standard', owner: { kind: 'vnet', id: 'original network ID' },
      frontends: [{ id: 'FRONTEND_ID', name: 'Internal frontend', kind: 'private', subnetId: 'original subnet ID', privateIp: 'optional known IPv4' }],
      pools: [{ id: 'POOL_ID', name: 'Original NIC pool', members: [{ workloadId: 'VM_ID', nicId: 'NIC_ID', ipConfigurationId: 'IP_CONFIG_ID' }] }],
      probes: [{ id: 'PROBE_ID', name: 'Health', protocol: 'tcp', port: 8080, health: [] }],
      rules: [{ id: 'RULE_ID', name: 'Ordinary rule', frontendId: 'FRONTEND_ID', poolId: 'POOL_ID', probeId: 'PROBE_ID', protocol: 'tcp',
        frontendPort: 443, backendPort: 8443, disableOutboundSnat: true }], inboundNatRules: [], outboundRules: [] }],
      privateLinkServices: [{ id: 'PLS_ID', name: 'Original provider service', owner: { kind: 'vnet', id: 'original provider VNet ID' },
        loadBalancerId: 'LB_ID', frontendId: 'FRONTEND_ID',
        natIpConfigurations: [{ id: 'NAT_CONFIG_ID', subnetId: 'original provider NAT subnet ID', privateIp: 'declared provider NAT IPv4' }],
        provisioningState: 'succeeded or unknown', proxyProtocol: false }],
      privateEndpointConnections: [{ id: 'CONNECTION_ID', privateEndpointId: 'original consumer PE ID', serviceId: 'PLS_ID',
        state: 'approved or pending or rejected or disconnected or unknown' }],
      privateLinkSubnetPolicy: { subnetId: 'original provider NAT subnet ID', privateLinkServiceNetworkPolicies: 'Disabled' },
      privateLinkBoundary: 'One original NAT configuration; ordinary internal Standard NIC-backed LB rules only. Approval, declared provisioning and declared health are explicit, not live verification. Native connections do not create VNet transit. No inferred captured bindings.',
    haPortsRule: { id: 'RULE_ID', name: 'Declared NVA transit', frontendId: 'FRONTEND_ID', poolId: 'POOL_ID', probeId: 'PROBE_ID',
      protocol: 'all', frontendPort: 0, backendPort: 0, haPorts: true, floatingIp: true, haPortsForwarding: 'preserve-tuple', disableOutboundSnat: true },
    haPortsUsage: 'Native v2: use the internal VIP as a subnet UDR VirtualAppliance next hop, not the destination. Legacy single-NIC floating HA remains supported. Nonfloating LAN HA requires two original dual-NIC NVA VMs, exact interfaceRouting references, and a public Standard WAN companion on those same VMs with management NAT, floating service and explicit outbound SNAT. No common hashing or guaranteed cross-LB symmetry.',
    nvaVmFailure: {
      location: 'topology.vnets[].appliances[]',
      appliance: { id: 'original-nva-id', kind: 'nva-vm', simulatedVmFailure: true },
      scope: 'Partial field example, not a complete appliance declaration. Preserve the original configuration, NIC/workload bindings and probe declarations.',
      behavior: 'Excludes LB backend eligibility, blocks associated NIC/direct endpoint and transit forwarding (dropped-vm-failed), and withholds ARS/VWAN NVA BGP advertisements. Native NVA peer state vm-failed maps to outer neighbor availability unavailable.',
      restore: 'Remove simulatedVmFailure; do not rewrite declared probe health or forwarding settings. Recompute the steady-state model; no elapsed convergence or session guarantees.',
    },
    nvaInterfaceRouting: {
      location: 'topology.vnets[].appliances[].interfaceRouting on an original nva-vm',
      guestForwarding: 'enabled or disabled or unknown',
      guestTranslation: 'none or declared or unknown; declared requires explicit matching inventory NAT policies, not inferred guest configuration',
      interfaces: [{ id: 'LAN', role: 'lan', workloadId: 'original backing VM ID', nicId: 'original LAN NIC ID', ipConfigurationId: 'original IP configuration ID' },
        { id: 'WAN', role: 'wan', workloadId: 'same original backing VM ID', nicId: 'original WAN NIC ID', ipConfigurationId: 'original IP configuration ID' }],
      routes: [{ id: 'GUEST_ROUTE_ID', prefix: '10.20.0.0/16', enabled: true, nextHopKind: 'azure', egressInterfaceId: 'WAN' },
        { id: 'GUEST_DROP_ID', prefix: '10.30.0.0/16', enabled: true, nextHopKind: 'drop' }],
      snat: { location: 'inventory.routerSnatPolicies[]', kind: 'nva-snat', egressInterfaceId: 'WAN',
        mapping: 'Guest source to original selected WAN private IP, then its direct Standard static public IP or qualified companion public-LB outbound rule; conditional inverse and independent guest return.' },
      dnat: { location: 'inventory.routerDnatPolicies[]', kind: 'nva-dnat', ingressInterfaceId: 'WAN',
        sourceTranslation: 'preserve or interface; interface requires sourceTranslationInterfaceId matching selected guest egress' },
      scope: 'Private transit, direct WAN public translation and qualified dual-LB HA with original interface NSGs. Floating public service preserves the WAN tuple before declared guest DNAT; optional LAN source translation binds return to that VM. Unknown guest state is unassessed. No first/primary NIC fallback, BGP/overlay, NAT Gateway, arbitrary LB chains or Gateway LB/VXLAN. Legacy address/subnet must match one original interface.',
    },
    location: 'optional topology.inventory; omitted addresses remain unknown',
  },
  applicationContracts: {
    contractVersion: 2, operation: 'application', providers: capabilities.application.providers,
    inventory: { location: 'optional topology.application', version: 1,
      services: [{ id: 'original-service', name: 'Declared identity only', kind: 'application-gateway or front-door',
        owner: 'optional original VNet owner', references: [], unsupportedFeatures: [] }],
      dnsProfiles: [{ id: 'original-profile', name: 'Declared identity only', kind: 'traffic-manager', references: [], unsupportedFeatures: [] }] },
    http: { version: 1, kind: 'http', serviceId: 'original-service', client: 'original workload tuple or explicit external public IPv4',
      scheme: 'http or https', host: 'app.example.test', port: 443, path: '/' },
    tcp: { version: 1, kind: 'tcp', serviceId: 'original Application Gateway ID', client: 'original workload/NIC/IP identity',
      sourcePort: 49152, port: 'original private TCP listener port' },
    privateTcpProxy: { location: 'topology.application.services[].tcpProxy; native v2 Application Gateway with original VNet owner',
      sku: 'Standard_v2 or WAF_v2', subnetId: 'original dedicated gateway subnet ID',
      frontendAddress: 'optional declared private frontend IPv4', instanceAddress: 'optional declared instance IPv4',
      listenerId: 'original listener ID', ruleId: 'original rule ID', rulePriority: '1-20000', poolId: 'original pool ID',
      frontendPort: '1-65535', backendPort: '1-65535', backend: 'original workloadId/nicId/ipConfigurationId',
      declaredHealth: 'healthy or unhealthy or unknown', provisioningState: 'succeeded or unknown', proxyProtocol: false },
    firewallProxy: { request: { version: 1, kind: 'firewall-proxy', serviceId: 'original Firewall service ID', mode: 'explicit',
      client: 'original workloadId/nicId/ipConfigurationId plus kind: workload', sourcePort: 49152, proxyPort: 3128, scheme: 'http or https', host: 'app.example.test', port: 443 },
      transparentRequest: { version: 1, kind: 'firewall-proxy', serviceId: 'original Firewall service ID', mode: 'transparent',
        client: 'original workloadId/nicId/ipConfigurationId plus kind: workload', sourcePort: 49152, destinationAddress: 'original client destination IPv4',
        scheme: 'http or https', host: 'declared HTTP Host or HTTPS SNI', port: 443 },
      location: 'topology.application.services[].firewallProxy; kind: azure-firewall, original native-v2 VNet owner and original azure-firewall appliance',
      applianceId: 'original Firewall appliance ID', policyId: 'original policy ID', sku: 'Standard or Premium', configuration: 'complete or unknown',
      parentPolicy: 'none or unknown', dnat: 'none or unknown', threatIntelligence: 'off or unknown', idps: 'off or unknown', tlsInspection: 'off or unknown',
      provisioningState: 'succeeded or unknown', explicitProxy: { enabled: true, httpPort: 3128 },
      collections: [{ id: 'original collection ID', groupId: 'original group ID', groupPriority: '100-65000', priority: '100-65000', action: 'allow or deny',
        type: 'application', rules: [{ id: 'original rule ID', sourcePrefixes: ['100.64.1.0/24'], targetFqdns: ['app.example.test'], protocol: 'http or https', port: 443 }] }],
      networkCollectionRules: { type: 'network', rules: [{ id: 'original rule ID', sourcePrefixes: ['100.64.1.0/24'], destinationPrefixes: ['10.93.1.0/24'], destinationPorts: [443], protocol: 'tcp or udp or any' }] },
      dnsBindings: [{ id: 'original binding ID', host: 'app.example.test', backend: { workloadId: 'original workload', nicId: 'original NIC', ipConfigurationId: 'original IP configuration' } }],
      limits: 'Dedicated AzureFirewallSubnet /24 through /26; exact canonical FQDNs or wildcard *, original private workloads. Matching network allows do not gain application proxying; transparent network denies are violations. Native proxy-intercepted stops at the original Firewall, never delivered to the backend. HTTP may retarget to declared DNS; non-inspected HTTPS must retain the original destination. All usable instance returns are preserved as connections[].returnVariants.' },
    dns: { version: 1, kind: 'dns', profileId: 'original-profile', resolver: 'original workload tuple or explicit external public IPv4',
      name: 'app.example.test', evaluatedAt: '2026-11-16T00:00:00.000Z', cache: 'fresh' },
    evidence: 'application section: ordered typed decisions, original references, configuration outcome, uncertainty and permanently unverified availability.',
    boundary: 'Private TCP passthrough and bounded explicit/transparent Firewall application proxy only. Generic HTTP/DNS, inherited Firewall policy, DNAT composition, threat intelligence, IDPS, TLS inspection, public upstreams, extra routers and Private Link compositions remain unavailable. No live probes, fetches, health or application availability. Unknown fields fail admission.',
  },
  handoff: 'Review the resulting native topology JSON, then import it through the web or desktop file UI. This server does not write files or modify an open UI.',
}))

server.registerTool('start_simulation', {
  description: 'Start an isolated bounded validation/simulation/evaluation job. Requirements must be explicit, uniquely identified and fully represented. Returns an expiring session-local handle, not a passing grade.',
  inputSchema: {
    request: simulationRequestSchema,
  }, annotations,
}, async ({ request }) => reply({ handle: jobs.start(request), status: 'running', lifetimeSeconds: 600 }))

server.registerTool('get_job', {
  description: 'Read job completion and explicit requirement outcomes. A not-assessed requirement must never be treated as satisfied. Fetch bounded evidence separately.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => {
  const { status, result } = jobs.get(handle)
  return reply({
    status, ...(result ? {
      contractVersion: result.contractVersion, engineVersion: result.engineVersion, revision: result.revision,
      resultStatus: result.status, errors: result.errors, limitations: result.limitations.slice(0, 20),
      assessments: result.assessments.map(({ id, outcome, reasons }) => ({ id, outcome, reasons })),
      sections: evidenceSections.filter((section) => result[section] !== undefined),
    } : {}),
  })
})

server.registerTool('get_evidence', {
  description: 'Retrieve bounded JSON-text chunks of a completed job section, including full limitations and routingLimitations. Concatenate all chunks in offset order before parsing; a partial chunk is not complete evidence. Absent optional sections return available:false and JSON null.',
  inputSchema: { handle: z.string().uuid(), section: z.enum(evidenceSections), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(16000).default(8000) }, annotations,
}, async ({ handle, section, offset, limit }) => {
  const { result } = jobs.get(handle)
  if (!result) throw new Error('Job is still running.')
  const text = JSON.stringify(result[section] ?? null)
  if (offset > text.length) throw new Error('Offset outside evidence.')
  return reply({ section, available: result[section] !== undefined, offset, nextOffset: Math.min(offset + limit, text.length), totalCharacters: text.length, complete: offset + limit >= text.length, jsonText: text.slice(offset, offset + limit) })
})

server.registerTool('query_evidence', {
  description: 'Filter retained evidence by exact assessment ID or original owned subnet/hub table, optionally an exact canonical IPv4 prefix. Preserves selected, non-selected and suppressed routes. No BGP peer queries, JSON paths or recomputation. Concatenate bounded jsonText chunks before parsing. complete means retrieval completion; scopeComplete describes modeled coverage, never live delivery.',
  inputSchema: {
    handle: z.string().uuid(), query: evidenceQuerySchema,
    offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(16000).default(8000),
  }, annotations,
}, async ({ handle, query, offset, limit }) => {
  const { result } = jobs.get(handle)
  if (!result) throw new Error('Job is still running.')
  return reply(queryEvidence(result, query, offset, limit))
})

server.registerTool('cancel_job', {
  description: 'Cancel one session-owned job. It returns not-assessed results, never a partial passing grade. Results remain retained; use release_job to reclaim their slot.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => { jobs.cancel(handle); return reply({ handle, cancellationRequested: true }) })

server.registerTool('release_job', {
  description: 'Release one simulation job and its evidence after retrieval. Cancels unfinished work and waits for worker termination before reclaiming capacity. Unknown, released or expired handles are errors. Existing independent render jobs/artifacts are unchanged. No filesystem changes.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => { await jobs.release(handle); return reply({ handle, released: true }) })

server.registerTool('start_render', {
  description: 'Render one existing evaluated flow as a bounded GIF/SVG/PNG using its actual forward/return evidence. Local worker; no arbitrary HTML, URLs, paths or UI mutation.',
  inputSchema: {
    handle: z.string().uuid(), assessmentId: z.string().min(1).max(120),
    options: z.object({ format: z.enum(['gif', 'svg', 'png']).optional(), durationMs: z.union([z.literal(1500), z.literal(2000)]).optional(),
      width: z.number().int().min(640).max(1400).optional() }).strict().optional(),
  }, annotations,
}, async ({ handle, assessmentId, options }) => {
  const { result } = jobs.get(handle)
  if (!result) throw new Error('Simulation is still running.')
  return reply({ handle: renders.start(result, assessmentId, options), status: 'running', lifetimeSeconds: 600 })
})

server.registerTool('get_render_job', {
  description: 'Get render status and artifact metadata, SHA-256, source revision, per-leg logical nodes and limitations. Rendering does not change routing assessment outcomes.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => reply(renders.describe(handle)))

server.registerTool('get_artifact', {
  description: 'Retrieve a finished artifact in bounded base64 byte chunks. Decode each chunk separately, concatenate bytes in offset order, then verify length and get_render_job SHA-256. No file writes.',
  inputSchema: { handle: z.string().uuid(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(12000).default(12000) }, annotations,
}, async ({ handle, offset, limit }) => reply(renders.artifact(handle, offset, limit)))

server.registerTool('cancel_render', {
  description: 'Cancel one local rendering job without changing its source simulation.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => { await renders.cancel(handle); return reply({ handle, cancellationRequested: true }) })

server.registerTool('release_render', {
  description: 'Release one render artifact and its retained metadata after retrieval, or cancel and release an unfinished render. Does not write or delete filesystem files.',
  inputSchema: { handle: z.string().uuid() }, annotations,
}, async ({ handle }) => { await renders.release(handle); return reply({ handle, released: true }) })

const close = () => { renders.close(); jobs.close(); void server.close() }
process.once('SIGINT', close)
process.once('SIGTERM', close)
process.stdin.once('end', close)
void server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 4_100_000 })).catch(() => { jobs.close(); process.exitCode = 1 })
