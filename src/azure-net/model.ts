import type { AzureImportInfo, HubRouteTable, HubRoutingConfiguration, InterWanVpn, LayoutMode, NodePosition, P2sClient, P2sGateway, Preference, RouteMap, RouteMapAssignment, VirtualWan } from '../model'
import type { NetworkInventory, WorkloadIpReference } from '../inventory'
import type { ApplicationInventory } from '../application'
import { cidr, contains, ipv4 } from '../validation'
import { validateAzSiteRouteMaps } from './route-maps'
import { validateAzArsRouteMaps } from './ars-route-maps'
import { parseAzNetTopology } from './admission'
import { subnetAddressError, usableSubnetAddress } from './addressing'
import type { ClassicVpnNatGateway, VpnNat, VwanVpnNatGateway } from '../vpn-nat'
import { parseVnetBgpCommunities, type VnetBgpCommunities } from '../vnet-communities'
import { udrAssociationFindings, udrRegionKey } from './udr-regions'

export type AzVnetRole =
  | 'hub-vnet'
  | 'spoke-vnet'
  | 'transit-vnet'
  | 'shared-services'
  | 'hub'
  | 'spoke'
  | 'transit'
  | 'standalone'

export type AzPrivateEndpointPolicy =
  | 'Disabled'
  | 'Enabled'
  | 'RouteTableEnabled'
  | 'NetworkSecurityGroupEnabled'

export interface AzPrivateEndpoint {
  id: string
  name: string
  ipAddress: string
  serviceName: string
}

export interface AzSubnet {
  delegations?: string[]
  id: string
  name: string
  prefix: string
  routeTableId?: string
  defaultOutboundAccess?: boolean
  internetEgressStatus?: 'unknown'
  privateEndpointNetworkPolicies?: AzPrivateEndpointPolicy
  privateLinkServiceNetworkPolicies?: 'Disabled' | 'Enabled'
  privateEndpoints?: AzPrivateEndpoint[]
}

export type AzUdrNextHopType =
  | 'VirtualAppliance'
  | 'VirtualNetworkGateway'
  | 'VnetLocal'
  | 'Internet'
  | 'None'

export interface AzUdrRoute {
  id: string
  name: string
  prefix: string
  nextHopType: AzUdrNextHopType
  nextHopIp?: string
  enabled: boolean
}

export interface AzUdrTable {
  id: string
  name: string
  /** Omitted in legacy JSON; infer only from unambiguous existing subnet associations. */
  region?: string
  disableBgpRoutePropagation: boolean
  disablePeeringRoutePropagation?: boolean
  routes: AzUdrRoute[]
}

export interface AzVnetGateway {
  allowRemoteVnetTraffic?: boolean
  allowVirtualWanTraffic?: boolean
  erRouteLearningStatus?: 'captured' | 'unknown'
  vpnInstances?: AzVpnInstance[]
  capturedVpnConfiguration?: { source: string; bgpSettings: Record<string, unknown> }
  vpnNat?: ClassicVpnNatGateway
  id: string
  name: string
  kind: 'ExpressRoute' | 'Vpn'
  asn: number
  bgpEnabled: boolean
  activeActive?: boolean
  publicIpSku?: 'Basic' | 'Standard'
  enablePrivateIpAddress?: boolean
  privateIpAddresses?: string[]
  vpnType?: 'RouteBased' | 'PolicyBased'
  vpnGatewayGeneration?: 'Generation1' | 'Generation2'
  sku?: string
  enabled: boolean
}

export interface AzVpnProvenance {
  kind: 'authored' | 'capture'
  source: string
}

export interface AzVpnInstance {
  id: string
  ipConfigurationId: string
  enabled: boolean
  privateIpAddress?: string
  publicIpAddress?: string
  defaultBgpIpAddresses: string[]
  customBgpIpAddresses: string[]
  provenance: AzVpnProvenance
}

export interface AzVpnErUnderlay {
  kind: 'express-route'
  azureLinkId: string
  siteLinkId: string
  azureEndpoint: string
  onPremEndpoint: string
}

export interface AzVpnTunnel {
  id: string
  gatewayInstanceId: string
  enabled: boolean
  transport: AzVpnErUnderlay | {
    kind: 'internet'
    azureEndpoint: string
    onPremEndpoint: string
    availability: 'available' | 'unavailable' | 'unknown'
  }
  /** Explicit abstract SA assumption, never a derived or observed IKE session. */
  ipsec: 'available' | 'unavailable' | 'unknown'
  bgp?: {
    cpeLocalAddress: string
    cpePeerAddress: string
    cpeRemoteAsn: number
    cpeInitiates: boolean
    routingContextId: string
  }
  observations?: {
    id: string
    source: string
    timestamp: string
    azureAddress: string
    cpeAddress: string
    initiator: 'azure' | 'cpe'
    state?: string
  }[]
}

export type AzArsPreference = 'ExpressRoute' | 'VpnGateway' | 'ASPath'

export interface AzRouteServer {
  id: string
  name: string
  subnetId?: string
  enabled: boolean
  branchToBranchTraffic: boolean
  hubRoutingPreference: AzArsPreference
  peerApplianceIds: string[]
  routeMaps?: RouteMap[]
  routeMapAssignments?: RouteMapAssignment[]
}

export type AzApplianceKind = 'azure-firewall' | 'nva-vm' | 'vnra'

export interface AzApplianceStaticRoute {
  id: string
  prefix: string
  nextHopKind: 'subnet' | 'gateway' | 'appliance' | 'internet' | 'drop'
  nextHopIp?: string
  enabled: boolean
}

export interface AzAppliance {
  interfaceRouting?: {
    guestForwarding: 'enabled' | 'disabled' | 'unknown'
    guestTranslation: 'none' | 'declared' | 'unknown'
    interfaces: (WorkloadIpReference & { id: string; role?: 'lan' | 'wan' | 'other' })[]
    routes: ({ id: string; prefix: string; enabled: boolean } & (
      | { nextHopKind: 'azure'; egressInterfaceId: string }
      | { nextHopKind: 'drop'; egressInterfaceId?: never }
    ))[]
  }
  id: string
  name: string
  kind: AzApplianceKind
  subnetId: string
  privateIp: string
  asn?: number
  bgpEnabled?: boolean
  vwanBgpEnabled?: boolean
  enableIpForwarding: boolean
  simulatedVmFailure?: boolean
  inspectsTraffic?: boolean
  advertisedPrefixes?: string[]
  advertisedRouteAttributes?: { prefix: string; asPath?: number[]; communities?: string[] }[]
  staticRoutes: AzApplianceStaticRoute[]
}

export interface AzVwanHubAttachment {
  hubId: string
  enabled: boolean
  propagateDefaultRoute?: boolean
  hubRouting?: HubRoutingConfiguration
  propagateStaticRoutes?: boolean
  staticRoutes?: { name: string; addressPrefixes: string[]; nextHopIpAddress: string }[]
}

export interface AzVNet {
  addressSpaceStatus?: 'unknown'
  bgpCommunities?: VnetBgpCommunities
  id: string
  name: string
  label?: string
  region: string
  prefixes: string[]
  role: AzVnetRole
  subnets: AzSubnet[]
  gateways: AzVnetGateway[]
  routeServer?: AzRouteServer
  appliances: AzAppliance[]
  summarizedGatewayPrefixes?: string[]
  vwanHubAttachment?: AzVwanHubAttachment
  x?: number
  y?: number
}

export interface AzPeeringDirectionFlags {
  allowVirtualNetworkAccess: boolean
  allowForwardedTraffic: boolean
  allowGatewayTransit: boolean
  useRemoteGateways: boolean
}

export interface AzVnetPeering {
  scope?: { type: 'whole-vnet' } | { type: 'subnets'; subnetAIds: string[]; subnetBIds: string[] }
  id: string
  name: string
  vnetAId: string
  vnetBId: string
  enabled: boolean
  aToB: AzPeeringDirectionFlags
  bToA: AzPeeringDirectionFlags
}

export interface AzConnectedGroup {
  id: string
  name: string
  scope?: 'regional' | 'global'
  memberVnetIds: string[]
}

export function remoteGatewayPeerings(peerings: AzVnetPeering[], vnetId: string, excludePeeringId?: string): AzVnetPeering[] {
  return peerings.filter((peering) => peering.id !== excludePeeringId &&
    ((peering.vnetAId === vnetId && peering.aToB.useRemoteGateways) ||
      (peering.vnetBId === vnetId && peering.bToA.useRemoteGateways)))
}

export function defaultPeeringFlags(local: AzVNet, remote: AzVNet, peerings: AzVnetPeering[] = []): AzPeeringDirectionFlags {
  const localHasGateway = local.gateways.length > 0 || Boolean(local.routeServer)
  const remoteHasGateway = remote.gateways.length > 0 || Boolean(remote.routeServer)
  return {
    allowVirtualNetworkAccess: true,
    allowForwardedTraffic: true,
    allowGatewayTransit: localHasGateway && !remoteHasGateway,
    useRemoteGateways: remoteHasGateway && !localHasGateway && remoteGatewayPeerings(peerings, local.id).length === 0,
  }
}

export function peeringFlagUnavailableReason(local: AzVNet | undefined, remote: AzVNet | undefined,
  remoteFlags: AzPeeringDirectionFlags, flag: keyof AzPeeringDirectionFlags,
  peerings: AzVnetPeering[] = [], peeringId?: string): string | undefined {
  const localHasGateway = Boolean(local?.gateways.length || local?.routeServer)
  const remoteHasGateway = Boolean(remote?.gateways.length || remote?.routeServer)
  if (flag === 'allowGatewayTransit' && !localHasGateway) return 'Requires a VNet Gateway or Route Server in the local VNet'
  if (flag === 'useRemoteGateways') {
    if (local && remoteGatewayPeerings(peerings, local.id, peeringId).length) {
      return 'Use Remote Gateways can be enabled on only one peering per VNet; disable it on the other peering first'
    }
    if (localHasGateway) return 'Cannot enable Use Remote Gateways on a VNet that has its own Gateway or Route Server'
    if (!remoteHasGateway) return 'Remote VNet has no Gateway or Route Server'
    if (!remoteFlags.allowGatewayTransit) return 'Requires Allow Gateway Transit on the remote peering direction'
  }
  return undefined
}

export interface AzVwanHub {
  allowNonVirtualWanTraffic?: boolean
  erRouteLearningStatus?: 'captured' | 'unknown'
  erVnetRouteTagging?: 'legacy' | 'upgraded' | 'unknown'
  wanId?: string
  vpnNat?: VwanVpnNatGateway
  firewall?: { id: string; name: string }
  id: string
  name: string
  label?: string
  region?: string
  prefix?: string
  preference: Preference
  routeTables?: HubRouteTable[]
  routeTablesStatus?: 'captured' | 'unknown'
  routeMapAssignments?: RouteMapAssignment[]
  routingIntent: {
    private: boolean
    internet: boolean
    privatePrefixes?: string[]
  }
  x?: number
  y?: number
}

export interface AzSite {
  vpnRouting?: {
    contextId: string
    localAddresses: string[]
    /** Static routes share the peer/workload FIB; omitted source means all sources. */
    peerRoutes: {
      id: string
      prefix: string
      sourceAddress?: string
      enabled: boolean
      nextHop: { kind: 'tunnel'; connectionId: string; tunnelId: string } | { kind: 'er-link'; linkId: string } | { kind: 'drop' }
    }[]
  }
  id: string
  name: string
  label?: string
  asn: number
  prefixes: string[]
  routeMapAssignments?: RouteMapAssignment[]
  x?: number
  y?: number
}

export type AzErCircuitSku = 'Local' | 'Standard' | 'Premium'

export interface AzErLocation {
  id: string
  name: string
  label?: string
  globalReachEnabled?: boolean
  /** ExpressRoute circuit tier/SKU: Local (home Azure region only), Standard (geopolitical region), or Premium (global). Defaults to Standard. */
  sku?: AzErCircuitSku
  /** Optional canonical Microsoft Learn ExpressRoute peering location name (falls back to `name`). */
  peeringLocation?: string
  x?: number
  y?: number
}

export interface AzErGlobalReachLink {
  id: string
  name: string
  locationAId: string
  locationBId: string
  enabled: boolean
}

export interface AzErLink {
  advertisedPrefixes?: string[]
  id: string
  name: string
  locationId: string
  targetKind: 'vnet-gateway' | 'vwan-hub' | 'site'
  targetId: string
  enabled: boolean
  /** Azure-side connection selection, integer 0-32000; not advertised to the site. */
  weight?: number
  /** Site-to-Azure advertisement or VWAN hub inbound prepend; not classic gateway ingress. */
  prepend?: number[]
  hubRouting?: HubRoutingConfiguration
  learnSiteRoutes?: boolean
  propagateDefaultRoute?: boolean
}

export interface AzVpnConnection {
  staticAzurePrefixes?: string[]
  tunnels?: AzVpnTunnel[]
  bgpPeer?: { address: string; asn: number; provenance: AzVpnProvenance }
  gatewayCustomBgpIpAddresses?: { ipConfigurationId: string; customBgpIpAddress: string }[]
  capturedConfiguration?: {
    source: string
    localNetworkGateway: Record<string, unknown>
    connection: Record<string, unknown>
  }
  advertisedPrefixes?: string[]
  useLocalAzureIpAddress?: boolean
  underlay?: AzVpnErUnderlay
  nat?: VpnNat
  id: string
  name: string
  siteId: string
  targetKind: 'vnet-gateway' | 'vwan-hub' | 'appliance'
  targetId: string
  bgpEnabled: boolean
  staticPrefixes?: string[]
  inboundPrepend?: number[]
  outboundPrepend?: number[]
  enabled: boolean
  hubRouting?: HubRoutingConfiguration
  transport?: 'VPN' | 'SDWAN'
  learnSiteRoutes?: boolean
  propagateDefaultRoute?: boolean
}

export interface AzSiteLink {
  id: string
  name: string
  siteAId: string
  siteBId: string
  enabled: boolean
}

export interface AzNetTopology {
  version: 2
  kind: 'azure-network-topology'
  name: string
  warningAcknowledgements?: string[]
  bestPracticeAcknowledgements?: import('../best-practice-acknowledgements').BestPracticeAcknowledgement[]
  subtitle?: string
  vnets: AzVNet[]
  vnetPeerings: AzVnetPeering[]
  connectedGroups?: AzConnectedGroup[]
  udrTables: AzUdrTable[]
  vwanHubs: AzVwanHub[]
  wans?: VirtualWan[]
  azureImport?: AzureImportInfo
  interWanVpns?: InterWanVpn[]
  p2sGateways?: P2sGateway[]
  p2sClients?: P2sClient[]
  erLocations: AzErLocation[]
  erLinks: AzErLink[]
  erGlobalReachLinks?: AzErGlobalReachLink[]
  sites: AzSite[]
  routeMaps?: RouteMap[]
  vpnConnections: AzVpnConnection[]
  siteLinks: AzSiteLink[]
  allowBranchToBranchTraffic?: boolean
  inventory?: NetworkInventory
  application?: ApplicationInventory
  layout?: {
    mode: LayoutMode
    positions: Partial<Record<LayoutMode, Record<string, NodePosition>>>
  }
}

export type AzSelectionKind =
  | 'vnet'
  | 'subnet'
  | 'udrTable'
  | 'peering'
  | 'vwanHub'
  | 'erLocation'
  | 'erLink'
  | 'erGlobalReachLink'
  | 'site'
  | 'vpnConnection'
  | 'siteLink'

export interface AzSelection {
  kind: AzSelectionKind
  id: string
  vnetId?: string
}

export interface AzSampleMetadata {
  id: string
  title: string
  subtitle: string
  summary?: string
  highlights: string[]
  topology: AzNetTopology
}

export function createEmptyAzNetTopology(): AzNetTopology {
  return {
    version: 2,
    kind: 'azure-network-topology',
    name: 'Empty Topology',
    vnets: [],
    vnetPeerings: [],
    udrTables: [],
    vwanHubs: [],
    erLocations: [],
    erLinks: [],
    erGlobalReachLinks: [],
    sites: [],
    vpnConnections: [],
    siteLinks: [],
  }
}

export function cloneAzNetTopology(topology: AzNetTopology): AzNetTopology {
  return structuredClone(topology)
}

export function validateAdvertisedGatewayPrefixes(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return ['advertised gateway prefixes must be an array of IPv4 CIDRs.']
  const errors: string[] = []
  for (let i = 0; i < value.length; i++) {
    const parsed = typeof value[i] === 'string' ? cidr(value[i]) : undefined
    if (!parsed) {
      errors.push(`has invalid advertised gateway prefix "${value[i]}". Only canonical IPv4 CIDRs are supported.`)
    } else if (value.slice(0, i).some((other) => {
      const previous = typeof other === 'string' ? cidr(other) : undefined
      return previous && (contains(other, parsed.network) || contains(value[i], previous.network))
    })) {
      errors.push(`advertised gateway prefixes overlap at "${value[i]}". Prefixes within this list must not overlap.`)
    }
  }
  return errors
}

export function isScalableErGateway(gateway: AzVnetGateway): boolean {
  return gateway.kind === 'ExpressRoute' && gateway.sku?.trim().toLowerCase() === 'ergwscale'
}

export function scalableGatewayChecks(topology: AzNetTopology) {
  return topology.vnets.flatMap((vnet) => vnet.gateways.filter((gateway) => gateway.enabled && isScalableErGateway(gateway)).flatMap((gateway) => {
    const subnet = vnet.subnets.find((candidate) => candidate.name === 'GatewaySubnet')
    const range = subnet && cidr(subnet.prefix)
    const findings: { id: string; code: 'subnet' | 'public-ip'; severity: 'error'; summary: string; vnetId: string; subnetId?: string }[] = []
    if (!range || range.length > 26) findings.push({
      id: `scalable-gateway:${gateway.id}:subnet`, code: 'subnet', severity: 'error', vnetId: vnet.id, subnetId: subnet?.id,
      summary: `ErGwScale gateway "${gateway.name}" in "${vnet.name}" requires IPv4 GatewaySubnet /26 or shorter, not ${subnet?.prefix ?? 'a missing subnet'}.`,
    })
    if (gateway.publicIpSku === 'Basic') findings.push({
      id: `scalable-gateway:${gateway.id}:public-ip`, code: 'public-ip', severity: 'error', vnetId: vnet.id,
      summary: `ErGwScale gateway "${gateway.name}" does not support a Basic public IP; use Standard.`,
    })
    return findings
  }))
}

export function coexistenceChecks(topology: AzNetTopology) {
  return topology.vnets.flatMap((vnet) => {
    const gateways = vnet.gateways.filter((gateway) => gateway.enabled)
    if (!gateways.some((gateway) => gateway.kind === 'Vpn') || !gateways.some((gateway) => gateway.kind === 'ExpressRoute')) return []
    const findings: { id: string; code: 'gateway' | 'generation' | 'subnet' | 'udr'; severity: 'error' | 'warning'; summary: string; vnetId: string; subnetId?: string }[] = []
    const add = (key: string, code: typeof findings[number]['code'], summary: string, subnetId?: string, severity: 'error' | 'warning' = 'error') =>
      findings.push({ id: `coexistence:${vnet.id}:${key}`, code, severity, summary, vnetId: vnet.id, subnetId })
    for (const gateway of gateways) {
      if (gateway.sku?.trim().toLowerCase() === 'basic') add(`sku:${gateway.id}`, 'gateway',
        `Gateway "${gateway.name}" uses Basic, which does not support ER/VPN coexistence.`)
      if (gateway.kind !== 'Vpn') continue
      if (gateway.vpnType === 'PolicyBased') add(`type:${gateway.id}`, 'gateway',
        `VPN gateway "${gateway.name}" is PolicyBased; coexistence requires RouteBased (not connection traffic selectors).`)
      if (gateway.vpnGatewayGeneration &&
        (/^VpnGw1(AZ)?$/.test(gateway.sku ?? '') && gateway.vpnGatewayGeneration !== 'Generation1' ||
          /^VpnGw[45](AZ)?$/.test(gateway.sku ?? '') && gateway.vpnGatewayGeneration !== 'Generation2'))
        add(`generation:${gateway.id}`, 'generation',
          `VPN gateway "${gateway.name}" pairs ${gateway.sku} with unsupported ${gateway.vpnGatewayGeneration}.`)
    }
    const subnet = vnet.subnets.find((candidate) => candidate.name === 'GatewaySubnet')
    const range = subnet && cidr(subnet.prefix)
    if (!range || range.length > 27) add('subnet', 'subnet',
      `Coexistence in "${vnet.name}" requires GatewaySubnet /27 or shorter, not ${subnet?.prefix ?? 'a missing subnet'}.`, subnet?.id)
    if (subnet && range) {
      const table = topology.udrTables.find((candidate) => candidate.id === subnet.routeTableId)
      const localLength = Math.max(0, ...vnet.prefixes.filter((prefix) => cidr(prefix) && contains(prefix, range.network))
        .map((prefix) => cidr(prefix)!.length))
      for (const route of table?.routes ?? []) {
        const destination = route.enabled && cidr(route.prefix)
        if (!destination || !(contains(route.prefix, range.network) || contains(subnet.prefix, destination.network))) continue
        if (destination.length !== 0 && destination.length < localLength) continue
        add(`udr:${route.id}`, 'udr',
          `UDR "${table!.name}/${route.name}" (${route.prefix}, ${route.nextHopType}${route.nextHopIp ? ` ${route.nextHopIp}` : ''}) overlaps GatewaySubnet ${subnet.prefix} for ${gateways.map((gateway) => gateway.name).join(', ')}; BGP communication is at risk.`,
          subnet.id, destination.length <= range.length ? 'error' : 'warning')
      }
    }
    return findings
  })
}

export function validateAzNetTopology(input: unknown, options: { allowUnknownAddressInventory?: boolean } = {}): string[] {
  let topology: AzNetTopology
  try { topology = parseAzNetTopology(input) }
  catch (error) { return [error instanceof Error ? error.message : 'Invalid topology.'] }
  const errors: string[] = [...coexistenceChecks(topology), ...scalableGatewayChecks(topology)].filter((finding) => finding.severity === 'error')
    .map((finding) => finding.summary)
  errors.push(...udrAssociationFindings(topology).map((finding) => finding.summary))
  if (!input || typeof input !== 'object') {
    return ['Topology must be a JSON object.']
  }
  const candidate = topology
  if (candidate.kind !== 'azure-network-topology' || candidate.version !== 2) {
    errors.push('Expected an Azure Network Topology v2 file (kind: "azure-network-topology", version: 2).')
  }
  if (!candidate.name || typeof candidate.name !== 'string') {
    errors.push('Topology name is required.')
  }
  if (!Array.isArray(candidate.vnets)) {
    errors.push('Topology vnets array is required.')
    return errors
  }
  for (const vnet of candidate.vnets) {
    if (vnet.appliances?.filter((app) => app.kind === 'azure-firewall').length > 1) {
      errors.push(`VNet "${vnet.name}" supports only one Azure Firewall.`)
    }
    try { parseVnetBgpCommunities(vnet.bgpCommunities) }
    catch (error) { errors.push(`VNet "${vnet.name}": ${(error as Error).message}`) }
    if (!vnet.id || !vnet.name) errors.push('Every VNet must have an id and name.')
    if (vnet.label !== undefined && (typeof vnet.label !== 'string' || vnet.label.length > 120)) {
      errors.push(`VNet "${vnet.name}" label must be a string of at most 120 characters.`)
    }
    if ((!Array.isArray(vnet.prefixes) || !vnet.prefixes.length)
      && !(options.allowUnknownAddressInventory && vnet.addressSpaceStatus === 'unknown' && vnet.prefixes.length === 0)) {
      errors.push(`VNet "${vnet.name}" must have at least one CIDR prefix.`)
    }
    for (const prefix of vnet.prefixes ?? []) {
      if (!cidr(prefix)) errors.push(`VNet "${vnet.name}" has invalid CIDR "${prefix}".`)
    }
    errors.push(...validateAdvertisedGatewayPrefixes(vnet.summarizedGatewayPrefixes).map((error) => `VNet "${vnet.name}" ${error}`))
    for (const subnet of vnet.subnets ?? []) {
      if (!cidr(subnet.prefix)) {
        errors.push(`Subnet "${subnet.name}" in "${vnet.name}" has invalid CIDR "${subnet.prefix}".`)
      } else if (subnetAddressError(vnet.prefixes, subnet.prefix)) {
        errors.push(`Subnet "${subnet.name}" prefix "${subnet.prefix}" is outside VNet "${vnet.name}" address spaces.`)
      }
      for (const pe of subnet.privateEndpoints ?? []) {
        if (ipv4(pe.ipAddress) === undefined) {
          errors.push(`Private Endpoint "${pe.name}" has invalid IPv4 address "${pe.ipAddress}".`)
        } else if (cidr(subnet.prefix) && !usableSubnetAddress(subnet.prefix, pe.ipAddress)) {
          errors.push(`Private Endpoint "${pe.name}" must use an available non-reserved address in subnet "${subnet.name}".`)
        }
      }
    }
    for (const app of vnet.appliances ?? []) {
      if (ipv4(app.privateIp) === undefined) {
        errors.push(`Appliance "${app.name}" in "${vnet.name}" has invalid IPv4 address "${app.privateIp}".`)
      } else {
        const subnet = vnet.subnets.find((subnet) => subnet.id === app.subnetId)
        if (subnet && cidr(subnet.prefix) && !usableSubnetAddress(subnet.prefix, app.privateIp)) {
          errors.push(`Appliance "${app.name}" IP "${app.privateIp}" must be in subnet "${subnet.name}", excluding reserved addresses.`)
        }
      }
    }
  }
  for (const vnet of candidate.vnets) {
    const remotePeerings = remoteGatewayPeerings(candidate.vnetPeerings, vnet.id)
    if (remotePeerings.length > 1) {
      errors.push(`VNet "${vnet.name}" enables Use Remote Gateways on multiple peerings (${remotePeerings.map((peering) => peering.name).join(', ')}). Only one peering per VNet may use remote gateways.`)
    }
  }
  for (const peering of candidate.vnetPeerings) {
    for (const [vnetId, flags] of [[peering.vnetAId, peering.aToB], [peering.vnetBId, peering.bToA]] as const) {
      const vnet = candidate.vnets.find((entry) => entry.id === vnetId)
      if (flags.useRemoteGateways && vnet?.gateways.length) {
        errors.push(`Peering "${peering.name}": VNet "${vnet.name}" has its own Virtual Network Gateway and cannot use remote gateways, even when the local gateway is disabled.`)
      }
    }
  }
  for (const table of candidate.udrTables ?? []) {
    if (table.region !== undefined && !udrRegionKey(table.region)) errors.push(`Route table "${table.name}" has an invalid region.`)
    for (const route of table.routes ?? []) {
      if (!cidr(route.prefix)) {
        errors.push(`UDR route "${route.name}" in "${table.name}" has invalid CIDR "${route.prefix}".`)
      }
      if (route.nextHopType === 'VirtualAppliance' && (!route.nextHopIp || ipv4(route.nextHopIp) === undefined)) {
        errors.push(`UDR route "${route.name}" with VirtualAppliance next hop requires a valid IPv4 address.`)
      }
    }
  }
  for (const hub of candidate.vwanHubs ?? []) {
    if (hub.label !== undefined && (typeof hub.label !== 'string' || hub.label.length > 120)) {
      errors.push(`vWAN Hub "${hub.name}" label must be a string of at most 120 characters.`)
    }
  }
  for (const loc of candidate.erLocations ?? []) {
    if (loc.label !== undefined && (typeof loc.label !== 'string' || loc.label.length > 120)) {
      errors.push(`ER Location "${loc.name}" label must be a string of at most 120 characters.`)
    }
  }
  for (const site of candidate.sites ?? []) {
    if (site.label !== undefined && (typeof site.label !== 'string' || site.label.length > 120)) {
      errors.push(`Site "${site.name}" label must be a string of at most 120 characters.`)
    }
  }
  if (candidate.routeMaps !== undefined || candidate.sites?.some((site) => site.routeMapAssignments !== undefined)) {
    try { validateAzSiteRouteMaps(candidate as AzNetTopology) }
    catch (error) { errors.push(error instanceof Error ? error.message : 'Invalid site route maps.') }
  }
  try { validateAzArsRouteMaps(candidate as AzNetTopology) }
  catch (error) { errors.push(error instanceof Error ? error.message : 'Invalid ARS route maps.') }
  return errors
}
