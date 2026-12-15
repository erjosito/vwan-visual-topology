import { azureObjectId } from '../azure-import'
import { capturedErControls } from '../er-route-learning'
import { parseVnetBgpCommunities } from '../vnet-communities'
import { cidr, ipv4 } from '../validation'
import { contains, ipv4 as ipv4Address } from '../ipv4'
import { importNatCapture } from './nat-capture'
import { importConnectivityCapture } from './connectivity-capture'
import { importAzWanCapture } from './wan-files'
import { parseAzureObservation, type AzureObservation } from '../azure-observation'
import { compareWanObservations, type AzWanTableComparison } from './wan-observations'
import { validateInventory } from '../inventory'
import type { AzSimulationResult } from './engine'
import {
  validateAzNetTopology,
  validateAdvertisedGatewayPrefixes,
  type AzAppliance,
  type AzArsPreference,
  type AzNetTopology,
  type AzPrivateEndpoint,
  type AzPrivateEndpointPolicy,
  type AzSubnet,
  type AzUdrNextHopType,
  type AzUdrRoute,
  type AzUdrTable,
  type AzVNet,
  type AzVnetGateway,
  type AzVnetPeering,
  type AzVnetRole,
} from './model'

export interface AzCapturedEffectiveRoute {
  addressPrefix: string[]
  source: string
  state: string
  nextHopType: string
  nextHopIpAddress?: string[]
  name?: string
}

export interface AzCapturedNicObservation {
  nicName: string
  nicId: string
  vnetName: string
  subnetName: string
  vnetPrefixes?: string[]
  subnetPrefix?: string
  privateIp?: string
  enableIPForwarding?: boolean
  effectiveRoutes: AzCapturedEffectiveRoute[]
  observation?: AzCaptureSection
}

export interface AzCaptureSection {
  state: 'succeeded' | 'empty' | 'denied' | 'failed' | 'timed-out' | 'truncated' | 'unsupported' | 'not-requested'
  complete: boolean
}

export interface AzUnknownAddressing {
  resourceId: string
  resourceName: string
  field: string
}

export interface AzCapturedBgpPeerRoute {
  localAddress?: string
  localRole?: string
  network: string
  nextHop?: string
  sourcePeer?: string
  origin?: string
  asPath?: string
  weight?: number
}

export interface AzCapturedBgpNeighbor {
  localAddress?: string
  neighbor?: string
  asn?: number
  state?: string
  routesReceived?: number
  connectedDuration?: string
  messagesSent?: number
  messagesReceived?: number
}

export interface AzCapturedVpnBgpEndpoint {
  gatewayResourceId: string
  ipConfigurationId: string
  defaultBgpIpAddresses: string[]
  customBgpIpAddresses: string[]
  tunnelIpAddresses: string[]
}

export interface AzCapturedObservations {
  wan?: AzureObservation[]
  capturedAt: string
  collectorVersion: string
  resourceGroup: string
  subscriptionId?: string
  nicEffectiveRoutes: AzCapturedNicObservation[]
  arsLearnedRoutes?: Record<string, AzCapturedBgpPeerRoute[]>
  vngLearnedRoutes?: Record<string, AzCapturedBgpPeerRoute[]>
  vngAdvertisedRoutes?: Record<string, Record<string, AzCapturedBgpPeerRoute[]>>
  arsAdvertisedRoutes?: Record<string, AzCapturedBgpPeerRoute[]>
  gatewayLearnedRoutes?: Record<string, AzCapturedBgpPeerRoute[]>
  gatewayAdvertisedRoutes?: Record<string, AzCapturedBgpPeerRoute[]>
  vngBgpPeerStatus?: Record<string, AzCapturedBgpNeighbor[]>
  vngBgpEndpoints?: Record<string, AzCapturedVpnBgpEndpoint[]>
  observationVersion?: 1
  configurationComplete?: boolean
  sections?: Record<string, AzCaptureSection>
  unknownAddressing?: AzUnknownAddressing[]
}

export interface AzNetImportResult {
  topology: AzNetTopology
  warnings: string[]
  observations?: AzCapturedObservations
  unknownAddressing: AzUnknownAddressing[]
}

export interface AzSubnetRouteComparisonRow {
  prefix: string
  azureSource: string
  simSource: string
  azureNextHopType: string
  simNextHopType: string
  azureNextHopIp?: string
  simNextHopIp?: string
  azureState: string
  simState: string
  matched: boolean
  note?: string
  assessment?: 'compared' | 'unknown'
}

export interface AzSubnetComparisonSummary {
  vnetName: string
  subnetName: string
  nicName: string
  proxyForGatewaySubnet: boolean
  matchedCount: number
  mismatchCount: number
  rows: AzSubnetRouteComparisonRow[]
  coverage: 'complete' | 'partial' | 'unknown'
  unknownCount: number
  mappingNote?: string
}

export interface AzNetComparisonReport {
  hubComparisons?: AzWanTableComparison[]
  resourceGroup: string
  capturedAt: string
  subnetComparisons: AzSubnetComparisonSummary[]
  totalMatchedRoutes: number
  totalMismatchedRoutes: number
  totalUnknownRoutes: number
}

function asObject(val: unknown, label: string): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return val as Record<string, unknown>
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : []
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback
}

function captureSection(value: unknown): AzCaptureSection {
  const section = asObject(value, 'Capture section')
  const states: AzCaptureSection['state'][] = ['succeeded', 'empty', 'denied', 'failed', 'timed-out', 'truncated', 'unsupported', 'not-requested']
  if (!states.includes(section.state as AzCaptureSection['state']) || typeof section.complete !== 'boolean' ||
      (section.complete && section.state !== 'succeeded' && section.state !== 'empty')) {
    throw new Error('Invalid capture section state/completeness.')
  }
  return { state: section.state as AzCaptureSection['state'], complete: section.complete }
}

function capturedBgpNeighbors(value: unknown): Record<string, AzCapturedBgpNeighbor[]> | undefined {
  if (value === undefined) return undefined
  const result: Record<string, AzCapturedBgpNeighbor[]> = Object.create(null)
  let count = 0
  for (const [gateway, rows] of Object.entries(asObject(value, 'Gateway BGP peer observations'))) {
    if (!Array.isArray(rows) || (count += rows.length) > 10000) throw new Error('Invalid or oversized gateway BGP peer observations.')
    result[gateway] = rows.map((row) => {
      const input = asObject(row, 'Gateway BGP peer observation')
      const peer: AzCapturedBgpNeighbor = {}
      for (const key of ['localAddress', 'neighbor', 'state', 'connectedDuration'] as const) {
        if (input[key] === undefined || input[key] === null) continue
        if (typeof input[key] !== 'string' || input[key].length > 512) throw new Error('Invalid gateway BGP peer observation text.')
        peer[key] = input[key]
      }
      for (const key of ['asn', 'routesReceived', 'messagesSent', 'messagesReceived'] as const) {
        if (input[key] === undefined || input[key] === null) continue
        if (!Number.isSafeInteger(input[key]) || (input[key] as number) < 0 ||
            (key === 'asn' && (input[key] as number) > 4294967295)) throw new Error('Invalid gateway BGP peer observation counter or ASN.')
        peer[key] = input[key] as number
      }
      return peer
    })
  }
  return result
}

function armResourceName(armId: string): string {
  const parts = armId.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? armId
}

function normalizeNextHopType(raw: string): AzUdrNextHopType {
  switch (raw) {
    case 'VirtualAppliance':
    case 'VirtualNetworkGateway':
    case 'VnetLocal':
    case 'Internet':
    case 'None':
      return raw
    default:
      return 'None'
  }
}

function inferVnetRole(
  vnetName: string,
  subnetNames: string[],
  hasGateways: boolean,
  hasArs: boolean,
): AzVnetRole {
  if (
    hasGateways ||
    hasArs ||
    subnetNames.includes('GatewaySubnet') ||
    subnetNames.includes('RouteServerSubnet') ||
    subnetNames.includes('AzureFirewallSubnet') ||
    /hub/i.test(vnetName)
  ) {
    return 'hub-vnet'
  }
  if (/transit/i.test(vnetName)) return 'transit-vnet'
  return 'spoke-vnet'
}

export function importAzNetCapture(input: unknown): AzNetImportResult {
  const parsedInput =
    typeof input === 'string' ? (JSON.parse(input.replace(/^\uFEFF/, '')) as unknown) : input
  const root = asObject(parsedInput, 'Azure Network capture')
  if (root.kind === 'azure-vwan-capture' || root.kind === 'azure-vwan-federation') {
    const topology = importAzWanCapture(root)
    const captures = root.kind === 'azure-vwan-federation' ? root.captures as unknown[] : [root]
    const wan = captures.filter(capture => asObject(capture, 'WAN capture').version === 2).map(parseAzureObservation)
    return { topology, warnings: topology.azureImport!.warnings, unknownAddressing: [],
      ...(wan.length ? { observations: { capturedAt: topology.azureImport!.capturedAt,
        collectorVersion: topology.azureImport!.collectorVersion, resourceGroup: 'Virtual WAN',
        nicEffectiveRoutes: [], wan } } : {}) }
  }
  if (root.kind !== 'azure-network-capture' || root.version !== 2) {
    throw new Error(
      'Unsupported Azure Network capture format. Expected kind="azure-network-capture" and version=2.',
    )
  }
  for (const key of ['vnetGateways', 'vpnConnections']) {
    if (root[key] !== undefined && root[key] !== null && !Array.isArray(root[key])) {
      throw new Error(`Malformed VPN NAT capture ${key}: expected a resource array; NAT declarations cannot be silently discarded.`)
    }
  }
  for (const raw of [...asArray(root.vnetGateways), ...asArray(root.vpnConnections)]) {
    const resource = asObject(raw, 'VPN NAT capture resource')
    const declarations = [resource]
    if (resource.properties && typeof resource.properties === 'object' && !Array.isArray(resource.properties)) {
      declarations.push(resource.properties as Record<string, unknown>)
    }
    for (const declaration of declarations) {
      for (const key of ['natRules', 'ingressNatRules', 'egressNatRules']) {
        const associations = declaration[key]
        if (associations === undefined || associations === null) continue
        if (!Array.isArray(associations)) {
          throw new Error(`Malformed VPN NAT capture ${key}: expected an array of references or null; NAT declarations cannot be silently discarded.`)
        }
        if (associations.length) {
          throw new Error('VPN overlap NAT capture reconstruction is unsupported. Author explicit original gateway/connection mappings in native JSON; NAT associations cannot be silently discarded.')
        }
      }
    }
  }

  const warnings: string[] = asArray(root.warnings).map((w) => String(w))
  const rgName = asString(root.resourceGroup, 'azure-rg')
  const unknownAddressing: AzUnknownAddressing[] = []
  const unknown = (resourceId: string, resourceName: string, field: string) => {
    unknownAddressing.push({ resourceId, resourceName, field })
    warnings.push(`"${resourceName}" has unknown or unsupported ${field}; no address ownership was invented for simulation.`)
  }
  if (root.observationVersion !== undefined && root.observationVersion !== 1) throw new Error('Unsupported capture observationVersion.')
  const sections = root.observationVersion === 1
    ? Object.fromEntries(Object.entries(asObject(root.sections, 'Capture sections')).map(([key, value]) => [key, captureSection(value)]))
    : undefined
  const configurationComplete = sections
    ? root.configurationComplete === true && asObject(root.context, 'Capture context').cloud === 'AzureCloud' &&
      ['account', 'vnets', 'routeTables', 'vnetGateways', 'localNetworkGateways', 'vpnConnections', 'routeServers', 'privateEndpoints', 'networkInterfaces'].every((key) => sections[key]?.complete)
      && Object.entries(sections).filter(([key]) => !/^(nicEffectiveRoutes|arsLearnedRoutes|arsAdvertisedRoutes|vngLearnedRoutes|vngAdvertisedRoutes|vngBgpPeerStatus)(:|$)/.test(key)).every(([, section]) => section.complete)
    : undefined
  if (!sections) warnings.push('Legacy v2 capture has unknown observation coverage. Present routes can be compared; absence is not evidence of a mismatch.')
  else if (!configurationComplete) warnings.push('Configuration capture is incomplete or unsupported; route comparisons cannot establish a mismatch or complete agreement.')

  // 1. Parse Route Tables
  const udrTables: AzUdrTable[] = []
  const rtIdByArmId = new Map<string, string>()

  for (const rawRt of asArray(root.routeTables)) {
    const rt = asObject(rawRt, 'RouteTable')
    const armId = asString(rt.id)
    const name = asString(rt.name, armResourceName(armId))
    const id = armId ? azureObjectId('rt', armId) : `rt-${name.toLowerCase()}`
    if (armId) rtIdByArmId.set(armId.toLowerCase(), id)

    const props = rt.properties && typeof rt.properties === 'object' ? (rt.properties as Record<string, unknown>) : rt
    const disableBgp = Boolean(props.disableBgpRoutePropagation ?? rt.disableBgpRoutePropagation)
    const rawRoutes = asArray(props.routes ?? rt.routes)

    const routes: AzUdrRoute[] = rawRoutes.flatMap((rawRoute, idx) => {
      const r = asObject(rawRoute, 'Route')
      const rProps = r.properties && typeof r.properties === 'object' ? (r.properties as Record<string, unknown>) : r
      const rName = asString(r.name, `route-${idx + 1}`)
      const prefix = asString(rProps.addressPrefix)
      const rawNextHop = asString(rProps.nextHopType)
      const nextHopType = normalizeNextHopType(rawNextHop)
      const nextHopIp = asString(rProps.nextHopIpAddress) || undefined
      if (!cidr(prefix) || !['VirtualAppliance', 'VirtualNetworkGateway', 'VnetLocal', 'Internet', 'None'].includes(rawNextHop) ||
          (nextHopType === 'VirtualAppliance' && ipv4(nextHopIp ?? '') === undefined)) {
        unknown(armId, rName, 'route prefix/next hop')
        return []
      }
      return [{
        id: `${id}-r-${idx + 1}`,
        name: rName,
        prefix,
        nextHopType,
        nextHopIp,
        enabled: true,
      }]
    })

    udrTables.push({
      id,
      name,
      region: asString(rt.location) || undefined,
      disableBgpRoutePropagation: disableBgp,
      routes,
    })
  }

  // 2. Parse Private Endpoints by subnet ARM ID
  const pesBySubnetArmId = new Map<string, AzPrivateEndpoint[]>()
  for (const rawPe of asArray(root.privateEndpoints)) {
    const pe = asObject(rawPe, 'PrivateEndpoint')
    const peName = asString(pe.name, 'pe')
    const props = pe.properties && typeof pe.properties === 'object' ? (pe.properties as Record<string, unknown>) : pe
    const subRef = props.subnet && typeof props.subnet === 'object' ? (props.subnet as Record<string, unknown>) : undefined
    const subArmId = asString(subRef?.id ?? pe.subnetId).toLowerCase()
    if (!subArmId) continue

    const customConfigs = asArray(props.customDnsConfigs)
    const firstIp =
      asString(pe.privateIp) ||
      asString((customConfigs[0] as Record<string, unknown> | undefined)?.ipAddresses?.[0 as never])
    if (ipv4(firstIp) === undefined) {
      unknown(asString(pe.id), peName, 'private IP')
      continue
    }
    const serviceName = asString(pe.serviceName, 'privatelink.azure.net')
    const list = pesBySubnetArmId.get(subArmId) ?? []
    list.push({
      id: `pe-${peName.toLowerCase()}`,
      name: peName,
      ipAddress: firstIp,
      serviceName,
    })
    pesBySubnetArmId.set(subArmId, list)
  }

  // 3. Parse Gateways by VNet name / subnet ARM ID
  const gatewaysByVnetName = new Map<string, AzVnetGateway[]>()
  const vngBgpEndpoints = Object.create(null) as Record<string, AzCapturedVpnBgpEndpoint[]>
  for (const rawGw of asArray(root.vnetGateways)) {
    const gw = asObject(rawGw, 'VirtualNetworkGateway')
    const name = asString(gw.name, 'vng')
    const props = gw.properties && typeof gw.properties === 'object' ? (gw.properties as Record<string, unknown>) : gw
    const gwType = asString(props.gatewayType ?? gw.gatewayType, 'Vpn')
    const kind: 'ExpressRoute' | 'Vpn' = gwType === 'ExpressRoute' ? 'ExpressRoute' : 'Vpn'
    const erControls = kind === 'ExpressRoute' ? capturedErControls(props, ['allowRemoteVnetTraffic', 'allowVirtualWanTraffic']) : {}
    if (kind === 'ExpressRoute' && Object.keys(erControls).length < 2) {
      warnings.push(`ExpressRoute gateway "${name}" has uncaptured route-learning controls; absent settings are unknown, not verified Azure defaults.`)
    }
    const bgpSettings =
      props.bgpSettings && typeof props.bgpSettings === 'object'
        ? (props.bgpSettings as Record<string, unknown>)
        : undefined
    const asn = Number(bgpSettings?.asn ?? gw.asn ?? 65515)
    const bgpEnabled = Boolean(props.enableBgp ?? gw.enableBgp ?? true)
    const activeActive = props.activeActive ?? gw.activeActive
    if (activeActive !== undefined && typeof activeActive !== 'boolean') throw new Error('Invalid VPN gateway activeActive mode.')
    const vpnType = props.vpnType ?? gw.vpnType
    if (vpnType !== undefined && vpnType !== 'RouteBased' && vpnType !== 'PolicyBased') throw new Error('Invalid VPN gateway vpnType.')
    const skuObject = props.sku ?? gw.sku
    if (skuObject !== undefined && (Array.isArray(skuObject) || skuObject === null || !['object', 'string'].includes(typeof skuObject))) throw new Error('Invalid gateway SKU.')
    const sku = typeof skuObject === 'object' && skuObject !== null ? (skuObject as Record<string, unknown>).name : skuObject
    if (sku !== undefined && typeof sku !== 'string') throw new Error('Invalid gateway SKU.')
    const generation = props.vpnGatewayGeneration ?? gw.vpnGatewayGeneration
    if (generation !== undefined && (typeof generation !== 'string' || !['None', 'Generation1', 'Generation2'].includes(generation))) throw new Error('Invalid VPN gateway generation.')
    if (kind === 'Vpn' && bgpSettings?.bgpPeeringAddresses !== undefined) {
      const gatewayResourceId = asString(gw.id)
      const configs = asArray(props.ipConfigurations)
      const entries = asArray(bgpSettings.bgpPeeringAddresses)
      if (!Array.isArray(bgpSettings.bgpPeeringAddresses) || entries.length > 64) {
        unknown(gatewayResourceId, name, 'native VPN BGP endpoint association')
      } else for (const entry of entries) {
        const endpoint = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : {}
        const ipConfigurationId = asString(endpoint.ipconfigurationId ?? endpoint.ipConfigurationId)
        const fields = ['defaultBgpIpAddresses', 'customBgpIpAddresses', 'tunnelIpAddresses'] as const
        if (!gatewayResourceId || gatewayResourceId.length > 512 || !ipConfigurationId || ipConfigurationId.length > 512 ||
            !ipConfigurationId.toLowerCase().startsWith(`${gatewayResourceId.toLowerCase()}/ipconfigurations/`) ||
            !configs.some((config) => config && typeof config === 'object' &&
              asString((config as Record<string, unknown>).id).toLowerCase() === ipConfigurationId.toLowerCase()) ||
            fields.some((field) => endpoint[field] !== undefined && (!Array.isArray(endpoint[field]) ||
              (endpoint[field] as unknown[]).length > 64 ||
              (endpoint[field] as unknown[]).some((address) => typeof address !== 'string' || ipv4(address) === undefined)))) {
          unknown(gatewayResourceId, name, 'native VPN BGP endpoint association')
          continue
        }
        const rows = Object.hasOwn(vngBgpEndpoints, name) ? vngBgpEndpoints[name] : (vngBgpEndpoints[name] = [])
        rows.push({ gatewayResourceId, ipConfigurationId,
          defaultBgpIpAddresses: asArray(endpoint.defaultBgpIpAddresses).slice() as string[],
          customBgpIpAddresses: asArray(endpoint.customBgpIpAddresses).slice() as string[],
          tunnelIpAddresses: asArray(endpoint.tunnelIpAddresses).slice() as string[] })
      }
    }

    // Determine parent VNet from ipConfigurations[0].subnet.id
    let vnetName = asString(gw.vnetName)
    if (!vnetName) {
      const ipConfigs = asArray(props.ipConfigurations)
      const firstCfg = ipConfigs[0] && typeof ipConfigs[0] === 'object' ? (ipConfigs[0] as Record<string, unknown>) : undefined
      const cfgProps =
        firstCfg?.properties && typeof firstCfg.properties === 'object'
          ? (firstCfg.properties as Record<string, unknown>)
          : firstCfg
      const subObj =
        cfgProps?.subnet && typeof cfgProps.subnet === 'object'
          ? (cfgProps.subnet as Record<string, unknown>)
          : undefined
      const subId = asString(subObj?.id)
      const match = /\/virtualNetworks\/([^/]+)\/subnets\//i.exec(subId)
      if (match) vnetName = match[1]
    }
    if (!vnetName) continue
    const list = gatewaysByVnetName.get(vnetName.toLowerCase()) ?? []
    list.push({
      id: `vng-${name.toLowerCase()}`,
      name,
      kind,
      ...erControls,
      ...(kind === 'ExpressRoute' ? { erRouteLearningStatus: Object.keys(erControls).length === 2 ? 'captured' as const : 'unknown' as const } : {}),
      asn,
      bgpEnabled,
      ...(kind === 'Vpn' && bgpSettings ? { capturedVpnConfiguration: { source: asString(gw.id), bgpSettings: structuredClone(bgpSettings) } } : {}),
      ...(vngBgpEndpoints[name]?.length ? { vpnInstances: vngBgpEndpoints[name].map((endpoint) => {
        const config = asArray(props.ipConfigurations).find((raw) => raw && typeof raw === 'object'
          && asString((raw as Record<string, unknown>).id).toLowerCase() === endpoint.ipConfigurationId.toLowerCase()) as Record<string, unknown>
        const configProps = config.properties && typeof config.properties === 'object' ? config.properties as Record<string, unknown> : config
        const privateIp = asString(configProps.privateIPAddress ?? configProps.privateIpAddress)
        return {
          id: azureObjectId('vpn-instance', endpoint.ipConfigurationId), ipConfigurationId: endpoint.ipConfigurationId, enabled: true,
          defaultBgpIpAddresses: [...endpoint.defaultBgpIpAddresses], customBgpIpAddresses: [...endpoint.customBgpIpAddresses],
          ...(ipv4(privateIp) !== undefined ? { privateIpAddress: privateIp } : {}),
          ...(endpoint.tunnelIpAddresses.length === 1 ? { publicIpAddress: endpoint.tunnelIpAddresses[0] } : {}),
          provenance: { kind: 'capture' as const, source: `${endpoint.gatewayResourceId}/bgpSettings/bgpPeeringAddresses` },
        }
      }) } : {}),
      ...(activeActive !== undefined ? { activeActive } : {}),
      ...(typeof props.enablePrivateIpAddress === 'boolean' ? { enablePrivateIpAddress: props.enablePrivateIpAddress } : {}),
      ...(vpnType !== undefined ? { vpnType } : {}),
      ...(sku !== undefined ? { sku } : {}),
      ...(generation === 'Generation1' || generation === 'Generation2' ? { vpnGatewayGeneration: generation } : {}),
      enabled: true,
    })
    gatewaysByVnetName.set(vnetName.toLowerCase(), list)
  }

  // 4. Parse Route Servers by VNet name
  interface ParsedArs {
    name: string
    branchToBranchTraffic: boolean
    hubRoutingPreference: AzArsPreference
    peers: Array<{ name: string; peerIp: string; peerAsn: number }>
  }
  const arsByVnetName = new Map<string, ParsedArs>()
  for (const rawArs of asArray(root.routeServers)) {
    const ars = asObject(rawArs, 'RouteServer')
    const name = asString(ars.name, 'ars')
    const props = ars.properties && typeof ars.properties === 'object' ? (ars.properties as Record<string, unknown>) : ars
    const branchToBranchTraffic = Boolean(
      props.allowBranchToBranchTraffic ?? ars.allowBranchToBranchTraffic ?? true,
    )
    const rawPref = asString(props.hubRoutingPreference ?? ars.hubRoutingPreference, 'ExpressRoute')
    const hubRoutingPreference: AzArsPreference =
      rawPref === 'VpnGateway' || rawPref === 'ASPath' ? rawPref : 'ExpressRoute'

    let vnetName = asString(ars.vnetName)
    if (!vnetName) {
      const subId = asString(ars.subnetId)
      const match = /\/virtualNetworks\/([^/]+)\/subnets\//i.exec(subId)
      if (match) vnetName = match[1]
    }
    if (!vnetName) {
      // Fallback: inspect VNets for a RouteServerSubnet whose ipConfigurations reference this ARS
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const arsRegex = new RegExp(`/virtualHubs/${escapedName}/`, 'i')
      for (const rawVnet of asArray(root.vnets)) {
        const v = asObject(rawVnet, 'VirtualNetwork')
        const vName = asString(v.name, armResourceName(asString(v.id)))
        const vProps = v.properties && typeof v.properties === 'object' ? (v.properties as Record<string, unknown>) : v
        for (const rawSub of asArray(vProps.subnets ?? v.subnets)) {
          const s = asObject(rawSub, 'Subnet')
          if (asString(s.name) === 'RouteServerSubnet') {
            const sProps = s.properties && typeof s.properties === 'object' ? (s.properties as Record<string, unknown>) : s
            for (const rawIpc of asArray(sProps.ipConfigurations ?? s.ipConfigurations)) {
              const ipc = asObject(rawIpc, 'IpConfig')
              if (arsRegex.test(asString(ipc.id))) {
                vnetName = vName
                break
              }
            }
          }
          if (vnetName) break
        }
        if (vnetName) break
      }
    }
    const peers = asArray(ars.peerings ?? props.bgpConnections).map((rawPeer) => {
      const p = asObject(rawPeer, 'ArsPeer')
      const pProps = p.properties && typeof p.properties === 'object' ? (p.properties as Record<string, unknown>) : p
      return {
        name: asString(p.name, 'nva-peer'),
        peerIp: asString(pProps.peerIp ?? p.peerIp),
        peerAsn: Number(pProps.peerAsn ?? p.peerAsn ?? 65010),
      }
    })
    if (vnetName) {
      arsByVnetName.set(vnetName.toLowerCase(), {
        name,
        branchToBranchTraffic,
        hubRoutingPreference,
        peers,
      })
    } else {
      unknown(asString(ars.id), name, 'Route Server subnet ownership')
    }
  }

  // 5. Parse NICs to discover forwarding NVA appliances and Private Endpoint IPs
  const nics = asArray(root.networkInterfaces).map((rawNic) => asObject(rawNic, 'NetworkInterface'))

  // 6. Parse VNets, Subnets, and Peerings
  const vnets: AzVNet[] = []
  const vnetIdByArmId = new Map<string, string>()
  const vnetIdByName = new Map<string, string>()
  const subnetIdByArmId = new Map<string, string>()
  const natGatewayBySubnet = new Map<string, string>()
  const rawPeeringsToResolve: Array<{
    sourceVnetId: string
    sourceVnetName: string
    rawPeering: Record<string, unknown>
  }> = []

  for (const rawVnet of asArray(root.vnets)) {
    const v = asObject(rawVnet, 'VirtualNetwork')
    const armId = asString(v.id)
    const name = asString(v.name, armResourceName(armId))
    const id = armId ? azureObjectId('vnet', armId) : `vnet-${name.toLowerCase()}`
    if (armId) vnetIdByArmId.set(armId.toLowerCase(), id)
    vnetIdByName.set(name.toLowerCase(), id)

    const props = v.properties && typeof v.properties === 'object' ? (v.properties as Record<string, unknown>) : v
    const addrSpace =
      props.addressSpace && typeof props.addressSpace === 'object'
        ? (props.addressSpace as Record<string, unknown>)
        : undefined
    const prefixes = asArray(addrSpace?.addressPrefixes ?? v.addressPrefixes).map((p) => String(p))
    if (!prefixes.length || prefixes.some((prefix) => !cidr(prefix))) {
      unknown(armId, name, 'address space')
      vnetIdByArmId.delete(armId.toLowerCase())
      vnetIdByName.delete(name.toLowerCase())
      continue
    }

    const rawSubnets = asArray(props.subnets ?? v.subnets)
    const subnets: AzSubnet[] = rawSubnets.flatMap((rawSub) => {
      const s = asObject(rawSub, 'Subnet')
      const sArmId = asString(s.id)
      const sName = asString(s.name, armResourceName(sArmId))
      const sId = sArmId ? azureObjectId('sub', sArmId) : `${id}-sub-${sName.toLowerCase()}`

      const sProps = s.properties && typeof s.properties === 'object' ? (s.properties as Record<string, unknown>) : s
      const prefix =
        asString(sProps.addressPrefix) ||
        asString(asArray(sProps.addressPrefixes)[0])
      if (!cidr(prefix) || asArray(sProps.addressPrefixes).length > 1) {
        unknown(sArmId, sName, 'subnet address space')
        return []
      }
      if (sArmId) subnetIdByArmId.set(sArmId.toLowerCase(), sId)
      const rtRef =
        sProps.routeTable && typeof sProps.routeTable === 'object'
          ? (sProps.routeTable as Record<string, unknown>)
          : undefined
      const rtArmId = asString(rtRef?.id ?? s.routeTableId).toLowerCase()
      const routeTableId = rtArmId ? rtIdByArmId.get(rtArmId) : undefined

      const rawPePolicy = asString(
        sProps.privateEndpointNetworkPolicies ?? s.privateEndpointNetworkPolicies,
      )
      const privateEndpointNetworkPolicies: AzPrivateEndpointPolicy | undefined =
        rawPePolicy === 'Enabled' || rawPePolicy === 'RouteTableEnabled' || rawPePolicy === 'Disabled'
          ? rawPePolicy
          : undefined

      const pes = sArmId ? pesBySubnetArmId.get(sArmId.toLowerCase()) : undefined
      const natGatewayArm = asString(asObject(sProps.natGateway ?? {}, 'Subnet NAT Gateway').id).toLowerCase()
      if (natGatewayArm) natGatewayBySubnet.set(sId, natGatewayArm)
      const defaultOutboundAccess = sProps.defaultOutboundAccess
      if (defaultOutboundAccess !== undefined && typeof defaultOutboundAccess !== 'boolean') throw new Error('Captured defaultOutboundAccess must be a boolean.')

      return [{
        id: sId,
        name: sName,
        prefix,
        ...(asArray(sProps.delegations).length ? { delegations: asArray(sProps.delegations).map((raw) => {
          const item = asObject(raw, 'Subnet delegation')
          const properties = item.properties && typeof item.properties === 'object' ? item.properties as Record<string, unknown> : item
          return asString(properties.serviceName, 'unknown')
        }) } : {}),
        ...(typeof defaultOutboundAccess === 'boolean' ? { defaultOutboundAccess } : {}),
        ...(natGatewayArm ? { internetEgressStatus: 'unknown' as const } : {}),
        ...(routeTableId ? { routeTableId } : {}),
        ...(privateEndpointNetworkPolicies ? { privateEndpointNetworkPolicies } : {}),
        ...(pes && pes.length > 0 ? { privateEndpoints: pes } : {}),
      }]
    })

    const gateways = gatewaysByVnetName.get(name.toLowerCase()) ?? []
    const parsedArs = arsByVnetName.get(name.toLowerCase())
    const appliances: AzAppliance[] = []
    const peerApplianceIds: string[] = []

    // Reconstruct NVA appliances from NICs with enableIPForwarding=true or ARS BGP peers
    for (const nic of nics) {
      const nicProps =
        nic.properties && typeof nic.properties === 'object'
          ? (nic.properties as Record<string, unknown>)
          : nic
      const ipForwarding = Boolean(nicProps.enableIPForwarding ?? nic.enableIPForwarding)
      const ipConfigs = asArray(nicProps.ipConfigurations ?? nic.ipConfigurations)
      const firstCfg =
        ipConfigs[0] && typeof ipConfigs[0] === 'object'
          ? (ipConfigs[0] as Record<string, unknown>)
          : undefined
      const cfgProps =
        firstCfg?.properties && typeof firstCfg.properties === 'object'
          ? (firstCfg.properties as Record<string, unknown>)
          : firstCfg
      const privateIp = asString(cfgProps?.privateIPAddress ?? nic.privateIp)
      const subObj =
        cfgProps?.subnet && typeof cfgProps.subnet === 'object'
          ? (cfgProps.subnet as Record<string, unknown>)
          : undefined
      const subArmId = asString(subObj?.id ?? nic.subnetId).toLowerCase()
      const matchedSubnetId = subnetIdByArmId.get(subArmId)
      const belongsToVnet = subnets.some((s) => s.id === matchedSubnetId)
      if (!belongsToVnet || !matchedSubnetId || !privateIp) continue

      const arsPeer = parsedArs?.peers.find((p) => p.peerIp === privateIp)
      if (!ipForwarding && !arsPeer) continue

      const nicName = asString(nic.name, 'nva')
      const nicArmId = asString(nic.id)
      const appId = root.connectivityVersion === 1 && nicArmId ? azureObjectId('nva', nicArmId) : `app-${nicName.toLowerCase()}`
      if (arsPeer) peerApplianceIds.push(appId)
      appliances.push({
        id: appId,
        name: nicName,
        kind: 'nva-vm',
        subnetId: matchedSubnetId,
        privateIp,
        ...(arsPeer ? { asn: arsPeer.peerAsn, bgpEnabled: true } : {}),
        enableIpForwarding: ipForwarding,
        inspectsTraffic: true,
        advertisedPrefixes: [],
        staticRoutes: [],
      })
    }

    const arsSubnet = subnets.find((s) => s.name === 'RouteServerSubnet')
    const routeServer = parsedArs
      ? {
          id: `ars-${parsedArs.name.toLowerCase()}`,
          name: parsedArs.name,
          subnetId: arsSubnet?.id,
          enabled: true,
          branchToBranchTraffic: parsedArs.branchToBranchTraffic,
          hubRoutingPreference: parsedArs.hubRoutingPreference,
          peerApplianceIds,
        }
      : undefined

    const role = inferVnetRole(
      name,
      subnets.map((s) => s.name),
      gateways.length > 0,
      Boolean(routeServer),
    )

    const rawSummaries = props.summarizedGatewayPrefixes ?? v.summarizedGatewayPrefixes
    const summaries = rawSummaries === undefined ? undefined : asObject(rawSummaries, 'summarizedGatewayPrefixes').addressPrefixes
    if (rawSummaries !== undefined && (!Array.isArray(summaries) || summaries.some((prefix) => typeof prefix !== 'string'))) {
      throw new Error(`VNet "${name}" summarizedGatewayPrefixes.addressPrefixes must be an array of IPv4 CIDR strings.`)
    }
    const summaryErrors = validateAdvertisedGatewayPrefixes(summaries)
    if (summaryErrors.length) throw new Error(`VNet "${name}" ${summaryErrors.join(' ')}`)
    vnets.push({
      id,
      name,
      ...(props.bgpCommunities == null && v.bgpCommunities == null ? {} : { bgpCommunities: parseVnetBgpCommunities(props.bgpCommunities ?? v.bgpCommunities) }),
      region: asString(v.location, 'swedencentral'),
      prefixes,
      role,
      subnets,
      gateways,
      ...(routeServer ? { routeServer } : {}),
      appliances,
      ...(summaries !== undefined ? { summarizedGatewayPrefixes: summaries as string[] } : {}),
    })

    for (const rawPeer of asArray(props.virtualNetworkPeerings ?? v.virtualNetworkPeerings)) {
      rawPeeringsToResolve.push({
        sourceVnetId: id,
        sourceVnetName: name,
        rawPeering: asObject(rawPeer, 'VNetPeering'),
      })
    }
  }

  // Consolidate bidirectional VNet peerings into AzVnetPeering pairs
  const vnetPeerings: AzVnetPeering[] = []
  const pairMap = new Map<string, AzVnetPeering>()
  const pairDirections = new Map<string, Set<string>>()
  const scopeSignature = (scope: AzVnetPeering['scope']) => scope?.type === 'subnets'
    ? JSON.stringify([[...scope.subnetAIds].sort(), [...scope.subnetBIds].sort()]) : 'whole-vnet'

  for (const item of rawPeeringsToResolve) {
    const p = item.rawPeering
    const props = p.properties && typeof p.properties === 'object' ? (p.properties as Record<string, unknown>) : p
    const remoteRef =
      props.remoteVirtualNetwork && typeof props.remoteVirtualNetwork === 'object'
        ? (props.remoteVirtualNetwork as Record<string, unknown>)
        : undefined
    const remoteArmId = asString(remoteRef?.id ?? p.remoteVirtualNetworkId).toLowerCase()
    const targetVnetId = vnetIdByArmId.get(remoteArmId)
    if (!targetVnetId) {
      if (props.peerCompleteVnets === false || asArray(props.localSubnetNames).length || asArray(props.remoteSubnetNames).length) {
        throw new Error('Captured subnet peering requires the remote VNet and its original subnets; incomplete scope is not inferred.')
      }
      continue
    }

    const [firstId, secondId] =
      item.sourceVnetId < targetVnetId
        ? [item.sourceVnetId, targetVnetId]
        : [targetVnetId, item.sourceVnetId]
    const pairKey = `${firstId}::${secondId}`
    if (props.enableOnlyIPv6Peering !== undefined && typeof props.enableOnlyIPv6Peering !== 'boolean') throw new Error('Captured enableOnlyIPv6Peering must be boolean.')
    if (props.enableOnlyIPv6Peering === true) throw new Error('IPv6 subnet peering is not supported; preserve the original capture.')
    if (props.peerCompleteVnets !== undefined && typeof props.peerCompleteVnets !== 'boolean') throw new Error('Captured peerCompleteVnets must be boolean.')
    const selected = props.peerCompleteVnets === false
    if (!selected && (props.localSubnetNames !== undefined || props.remoteSubnetNames !== undefined)) {
      if (asArray(props.localSubnetNames).length || asArray(props.remoteSubnetNames).length) throw new Error('Captured subnet membership requires explicit peerCompleteVnets=false; peering scope is ambiguous.')
    }
    const subnetIds = (vnetId: string, value: unknown) => {
      if (!Array.isArray(value) || !value.length || value.some((name) => typeof name !== 'string')) throw new Error('Captured subnet peering requires explicit local and remote subnet names on both directions.')
      const owner = vnets.find((vnet) => vnet.id === vnetId)!
      return value.map((name: string) => {
        const matches = owner.subnets.filter((subnet) => subnet.name.toLowerCase() === name.toLowerCase())
        if (matches.length !== 1) throw new Error(`Captured subnet peering references unknown or ambiguous subnet "${name}" in "${owner.name}".`)
        return matches[0].id
      })
    }
    const localIds = selected ? subnetIds(item.sourceVnetId, props.localSubnetNames) : []
    const remoteIds = selected ? subnetIds(targetVnetId, props.remoteSubnetNames) : []
    const scope: AzVnetPeering['scope'] = selected ? { type: 'subnets',
      subnetAIds: item.sourceVnetId === firstId ? localIds : remoteIds,
      subnetBIds: item.sourceVnetId === firstId ? remoteIds : localIds } : undefined
    const directions = pairDirections.get(pairKey) ?? new Set<string>()
    if (selected && directions.has(item.sourceVnetId)) throw new Error('Duplicate captured subnet-peering direction.')
    directions.add(item.sourceVnetId)
    pairDirections.set(pairKey, directions)
    const flags = {
      allowVirtualNetworkAccess: Boolean(props.allowVirtualNetworkAccess ?? true),
      allowForwardedTraffic: Boolean(props.allowForwardedTraffic ?? false),
      allowGatewayTransit: Boolean(props.allowGatewayTransit ?? false),
      useRemoteGateways: Boolean(props.useRemoteGateways ?? false),
    }

    const existing = pairMap.get(pairKey)
    if (!existing) {
      const created: AzVnetPeering = {
        id: `peer-${firstId}-${secondId}`,
        name: asString(p.name, `peer-${item.sourceVnetName}`),
        vnetAId: firstId,
        vnetBId: secondId,
        enabled: true,
        aToB: item.sourceVnetId === firstId ? flags : {
          allowVirtualNetworkAccess: true,
          allowForwardedTraffic: false,
          allowGatewayTransit: false,
          useRemoteGateways: false,
        },
        bToA: item.sourceVnetId === secondId ? flags : {
          allowVirtualNetworkAccess: true,
          allowForwardedTraffic: false,
          allowGatewayTransit: false,
          useRemoteGateways: false,
        },
        ...(scope ? { scope } : {}),
      }
      pairMap.set(pairKey, created)
      vnetPeerings.push(created)
    } else {
      if (scopeSignature(scope) !== scopeSignature(existing.scope)) throw new Error('Captured subnet-peering directions have mismatched types or participating subnet sets; asymmetric scope is not assessed.')
      if (item.sourceVnetId === existing.vnetAId) {
        existing.aToB = flags
      } else {
        existing.bToA = flags
      }
    }
  }

  for (const [pairKey, peering] of pairMap) if (peering.scope?.type === 'subnets' && pairDirections.get(pairKey)?.size !== 2) {
    throw new Error('Subnet peering requires both captured directions; a missing reverse configuration is not inferred.')
  }

  // Parse optional observations (NIC effective route tables & ARS/VNG BGP routes)
  const arsLearned =
    root.arsLearnedRoutes && typeof root.arsLearnedRoutes === 'object'
      ? (root.arsLearnedRoutes as Record<string, AzCapturedBgpPeerRoute[]>)
      : undefined
  const vngLearned =
    root.vngLearnedRoutes && typeof root.vngLearnedRoutes === 'object'
      ? (root.vngLearnedRoutes as Record<string, AzCapturedBgpPeerRoute[]>)
      : undefined
  const arsAdvertised =
    root.arsAdvertisedRoutes && typeof root.arsAdvertisedRoutes === 'object'
      ? (root.arsAdvertisedRoutes as Record<string, AzCapturedBgpPeerRoute[]>)
      : undefined

  if (arsLearned) {
    for (const vnet of vnets) {
      for (const app of vnet.appliances) {
        const learnedFromApp = Object.values(arsLearned)
          .flat()
          .filter((r) => r.sourcePeer === app.privateIp && r.network)
          .map((r) => r.network)
        if (learnedFromApp.length > 0) {
          app.advertisedPrefixes = Array.from(new Set(learnedFromApp))
        }
      }
    }
  }

  // Reconstruct on-premises sites & VPN connections from localNetworkGateways and vpnConnections
  const sites: AzNetTopology['sites'] = []
  const siteIdByArmId = new Map<string, string>()
  const lngConfiguration = new Map<string, { bgp?: Record<string, unknown>; gatewayIpAddress?: string }>()
  for (const rawLgw of asArray(root.localNetworkGateways)) {
    const lgw = asObject(rawLgw, 'LocalNetworkGateway')
    const armId = asString(lgw.id)
    const name = asString(lgw.name, armResourceName(armId) || 'site-branch')
    const props = lgw.properties && typeof lgw.properties === 'object' ? (lgw.properties as Record<string, unknown>) : lgw
    const bgp =
      props.bgpSettings && typeof props.bgpSettings === 'object'
        ? (props.bgpSettings as Record<string, unknown>)
        : undefined
    const asn = Number(bgp?.asn ?? lgw.asn ?? 65100)
    const peerIp = asString(bgp?.bgpPeeringAddress ?? lgw.bgpPeeringAddress)
    const addrSpace =
      props.localNetworkAddressSpace && typeof props.localNetworkAddressSpace === 'object'
        ? (props.localNetworkAddressSpace as Record<string, unknown>)
        : undefined
    const staticPrefixes = asArray(addrSpace?.addressPrefixes ?? lgw.addressPrefixes)
      .map((p) => String(p))
      .filter((p) => !p.endsWith('/32') || p !== `${peerIp}/32`)

    const learnedPrefixes = vngLearned
      ? Object.values(vngLearned)
          .flat()
          .filter(
            (r) =>
              r.network &&
              ((peerIp && r.sourcePeer === peerIp) ||
                (asn && String(r.asPath ?? '').split(/[\s_-]+/).includes(String(asn)))),
          )
          .map((r) => r.network)
      : []

    const mergedPrefixes = Array.from(new Set([...staticPrefixes, ...learnedPrefixes]))
    if (!mergedPrefixes.length) unknown(armId, name, 'on-premises prefixes')
    const siteId = `site-${name.toLowerCase()}`
    if (armId) siteIdByArmId.set(armId.toLowerCase(), siteId)
    if (armId) lngConfiguration.set(armId.toLowerCase(), {
      ...(bgp ? { bgp: structuredClone(bgp) } : {}), ...(typeof props.gatewayIpAddress === 'string' ? { gatewayIpAddress: props.gatewayIpAddress } : {}),
    })
    sites.push({
      id: siteId,
      name,
      asn,
      prefixes: mergedPrefixes,
    })
  }

  const vpnConnections: AzNetTopology['vpnConnections'] = []
  const vngIdByArmId = new Map<string, string>()
  for (const rawGw of asArray(root.vnetGateways)) {
    const gw = asObject(rawGw, 'VirtualNetworkGateway')
    const armId = asString(gw.id)
    const name = asString(gw.name, armResourceName(armId))
    if (armId && name) {
      vngIdByArmId.set(armId.toLowerCase(), `vng-${name.toLowerCase()}`)
    }
  }

  for (const rawConn of asArray(root.vpnConnections)) {
    const conn = asObject(rawConn, 'VpnConnection')
    const name = asString(conn.name, 'vpn-conn')
    const props = conn.properties && typeof conn.properties === 'object' ? (conn.properties as Record<string, unknown>) : conn
    const vng1 =
      props.virtualNetworkGateway1 && typeof props.virtualNetworkGateway1 === 'object'
        ? (props.virtualNetworkGateway1 as Record<string, unknown>)
        : undefined
    const lgw2 =
      props.localNetworkGateway2 && typeof props.localNetworkGateway2 === 'object'
        ? (props.localNetworkGateway2 as Record<string, unknown>)
        : undefined
    const vngId = vngIdByArmId.get(asString(vng1?.id).toLowerCase())
    const siteId = siteIdByArmId.get(asString(lgw2?.id).toLowerCase())
    if (!vngId || !siteId) continue
    const lng = lngConfiguration.get(asString(lgw2?.id).toLowerCase())
    const peerAddress = asString(lng?.bgp?.bgpPeeringAddress)
    const peerAsn = lng?.bgp?.asn
    const customAddresses = props.gatewayCustomBgpIpAddresses
    const mappedCustom = asArray(customAddresses).flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return []
      const entry = raw as Record<string, unknown>
      return typeof entry.ipConfigurationId === 'string' && typeof entry.customBgpIpAddress === 'string'
        && ipv4(entry.customBgpIpAddress) !== undefined
        ? [{ ipConfigurationId: entry.ipConfigurationId, customBgpIpAddress: entry.customBgpIpAddress }] : []
    })
    const hasInstanceConfiguration = vnets.some((vnet) => vnet.gateways.some((gateway) => gateway.id === vngId && gateway.vpnInstances !== undefined))
    const needsExplicitMembership = (props.useLocalAzureIpAddress === true && hasInstanceConfiguration) || asArray(customAddresses).length > 0
      || (ipv4(peerAddress) !== undefined && contains('169.254.0.0/16', ipv4(peerAddress)!))
    vpnConnections.push({
      id: `vpn-${name.toLowerCase()}`,
      name,
      siteId,
      targetKind: 'vnet-gateway',
      targetId: vngId,
      bgpEnabled: Boolean(props.enableBgp ?? conn.enableBgp ?? true),
      ...(ipv4(peerAddress) !== undefined && typeof peerAsn === 'number' ? {
        bgpPeer: { address: peerAddress, asn: peerAsn, provenance: { kind: 'capture' as const, source: asString(lgw2?.id) } },
      } : {}),
      ...(mappedCustom.length ? { gatewayCustomBgpIpAddresses: mappedCustom } : {}),
      ...(needsExplicitMembership ? { tunnels: [] } : {}),
      capturedConfiguration: {
        source: asString(conn.id),
        localNetworkGateway: { ...(lng?.bgp ? { bgpSettings: lng.bgp } : {}), ...(lng?.gatewayIpAddress ? { gatewayIpAddress: lng.gatewayIpAddress } : {}) },
        connection: {
          ...(customAddresses !== undefined ? { gatewayCustomBgpIpAddresses: structuredClone(customAddresses) } : {}),
          ...(props.useLocalAzureIpAddress !== undefined ? { useLocalAzureIpAddress: props.useLocalAzureIpAddress } : {}),
          ...(props.connectionMode !== undefined ? { connectionMode: props.connectionMode } : {}),
        },
      },
      ...(typeof props.useLocalAzureIpAddress === 'boolean' ? { useLocalAzureIpAddress: props.useLocalAzureIpAddress } : {}),
      enabled: true,
    })
  }

  const vngBgpPeerStatus = capturedBgpNeighbors(root.vngBgpPeerStatus)
  const vngAdvertised = root.vngAdvertisedRoutes && typeof root.vngAdvertisedRoutes === 'object'
    ? root.vngAdvertisedRoutes as Record<string, Record<string, AzCapturedBgpPeerRoute[]>> : undefined
  let observations: AzCapturedObservations | undefined
  if (Array.isArray(root.nicEffectiveRoutes) || vngBgpPeerStatus !== undefined ||
      arsLearned !== undefined || vngLearned !== undefined || vngAdvertised !== undefined || arsAdvertised !== undefined || Object.keys(vngBgpEndpoints).length > 0) {
    const nicEffectiveRoutes: AzCapturedNicObservation[] = asArray(root.nicEffectiveRoutes).map(
      (rawObs) => {
        const o = asObject(rawObs, 'NicObservation')
        const owners = vnets.filter((vnet) => vnet.name.toLowerCase() === asString(o.vnetName).toLowerCase())
        const owner = owners.length === 1 ? owners[0] : undefined
        const subnets = owner?.subnets.filter((subnet) => subnet.name.toLowerCase() === asString(o.subnetName).toLowerCase())
        return {
          nicName: asString(o.nicName),
          nicId: asString(o.nicId),
          vnetName: asString(o.vnetName),
          subnetName: asString(o.subnetName),
          ...(owner ? { vnetPrefixes: [...owner.prefixes] } : {}),
          ...(subnets?.length === 1 ? { subnetPrefix: subnets[0].prefix } : {}),
          privateIp: asString(o.privateIp) || undefined,
          enableIPForwarding: Boolean(o.enableIPForwarding),
          effectiveRoutes: asArray(o.effectiveRoutes).map((rawEr) => {
            const er = asObject(rawEr, 'EffectiveRoute')
            return {
              addressPrefix: asArray(er.addressPrefix).map((x) => String(x)),
              source: asString(er.source),
              state: asString(er.state, 'Active'),
              nextHopType: asString(er.nextHopType),
              nextHopIpAddress: asArray(er.nextHopIpAddress).map((x) => String(x)),
              name: asString(er.name) || undefined,
            }
          }),
          ...(sections ? { observation: captureSection(o.observation) } : {}),
        }
      },
    )

    observations = {
      capturedAt: asString(root.capturedAt),
      collectorVersion: asString(root.collectorVersion, '2026.11.03.1'),
      resourceGroup: rgName,
      subscriptionId: asString(root.subscriptionId) || undefined,
      nicEffectiveRoutes,
      arsLearnedRoutes: arsLearned,
      vngLearnedRoutes: vngLearned,
      ...(vngAdvertised !== undefined ? { vngAdvertisedRoutes: vngAdvertised } : {}),
      arsAdvertisedRoutes: arsAdvertised,
      ...(vngBgpPeerStatus !== undefined ? { vngBgpPeerStatus } : {}),
      ...(Object.keys(vngBgpEndpoints).length > 0 ? { vngBgpEndpoints } : {}),
      ...(sections ? { observationVersion: 1, configurationComplete, sections } : {}),
      unknownAddressing,
    }
  }

  const topology: AzNetTopology = {
    version: 2,
    kind: 'azure-network-topology',
    name: `Imported Azure RG · ${rgName}`,
    subtitle: `Captured from resource group '${rgName}' (${vnets.length} VNets, ${udrTables.length} Route Tables)`,
    vnets,
    vnetPeerings,
    udrTables,
    vwanHubs: [],
    erLocations: [],
    erLinks: [],
    sites,
    vpnConnections,
    siteLinks: [],
  }

  const capturedInventory = importNatCapture(root, vnets, subnetIdByArmId, natGatewayBySubnet, unknown)
  if (capturedInventory) topology.inventory = capturedInventory
  importConnectivityCapture(root, topology, subnetIdByArmId, unknown)
  validateInventory(topology)
  const validationIssues = validateAzNetTopology(topology)
  warnings.push(...validationIssues)

  return { topology, warnings, observations, unknownAddressing }
}

function normalizeAzureSourceToSim(azureSource: string): string {
  if (azureSource === 'Default') return 'System'
  return azureSource
}

function isIgnorableAzureSystemPurposeRoute(
  prefix: string,
  nextHopType: string,
  source: string,
  siteBgpPeerHostPrefixes: Set<string>,
): boolean {
  if (prefix === '0.0.0.0/0') return false
  // Azure SDN injects ~85 internal fabric/CGNAT/loopback/DoD blackhole routes with source="Default" and nextHopType="None"
  if (source === 'Default' && nextHopType === 'None') {
    return true
  }
  // When S2S VPN BGP is used, LocalNetworkGateway requires a /32 bgpPeeringAddress in localNetworkAddressSpace
  if (source === 'VirtualNetworkGateway' && siteBgpPeerHostPrefixes.has(prefix)) {
    return true
  }
  // Azure injects internal RFC1918/CGNAT/Multicast/Internet blackhole routes (100.64.0.0/10, 198.18.0.0/15, etc.)
  if (nextHopType === 'None' || nextHopType === 'Internet') {
    const internalBlockPrefixes = new Set([
      '10.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16',
      '100.64.0.0/10',
      '169.254.0.0/16',
      '198.18.0.0/15',
      '224.0.0.0/4',
      '255.255.255.255/32',
    ])
    if (internalBlockPrefixes.has(prefix)) return true
  }
  return false
}

export function compareAzNetWithObservations(
  topology: AzNetTopology,
  simulation: AzSimulationResult,
  observations: AzCapturedObservations,
  now = Date.now(),
): AzNetComparisonReport {
  if (observations.wan) {
    const hubComparisons = compareWanObservations(topology, simulation, observations.wan, now)
    const rows = hubComparisons.flatMap(table => table.rows)
    return { resourceGroup: observations.resourceGroup, capturedAt: observations.capturedAt,
      subnetComparisons: [], hubComparisons,
      totalMatchedRoutes: rows.filter(row => row.status === 'match').length,
      totalMismatchedRoutes: rows.filter(row => row.status === 'different').length,
      totalUnknownRoutes: rows.filter(row => row.status === 'unknown').length }
  }
  const subnetComparisons: AzSubnetComparisonSummary[] = []
  let totalMatchedRoutes = 0
  let totalMismatchedRoutes = 0
  let totalUnknownRoutes = 0

  // Collect BGP peer /32 host prefixes from VNG learned routes (origin="Network", /32) or site tunnel endpoints
  const siteBgpPeerHostPrefixes = new Set<string>()
  if (observations.vngLearnedRoutes) {
    for (const routes of Object.values(observations.vngLearnedRoutes)) {
      for (const r of routes) {
        if (r.network?.endsWith('/32')) {
          const peerIp = r.network.slice(0, -3)
          const isBgpSourcePeer = Object.values(observations.vngLearnedRoutes)
            .flat()
            .some((other) => other.origin === 'EBgp' && other.sourcePeer === peerIp)
          if (isBgpSourcePeer) {
            siteBgpPeerHostPrefixes.add(r.network)
          }
        }
      }
    }
  }

  const prefixKey = (prefixes: string[]) => [...new Set(prefixes)].sort().join('|')
  for (const nicObs of observations.nicEffectiveRoutes) {
    const localPrefixes = nicObs.vnetPrefixes ?? nicObs.effectiveRoutes
      .filter((route) => route.source === 'Default' && route.nextHopType === 'VnetLocal')
      .flatMap((route) => route.addressPrefix)
    const address = nicObs.privateIp ? ipv4Address(nicObs.privateIp) : undefined
    const hasAddressing = localPrefixes.length > 0 || nicObs.subnetPrefix !== undefined || nicObs.privateIp !== undefined
    const validAddressing = localPrefixes.every((prefix) => cidr(prefix))
      && (nicObs.subnetPrefix === undefined || cidr(nicObs.subnetPrefix))
      && (nicObs.privateIp === undefined || address !== undefined)
    const candidates = hasAddressing && validAddressing ? topology.vnets.flatMap((vnet) => {
      if (localPrefixes.length && prefixKey(vnet.prefixes) !== prefixKey(localPrefixes)) return []
      return vnet.subnets.filter((subnet) => {
        if (nicObs.subnetPrefix !== undefined && subnet.prefix !== nicObs.subnetPrefix) return false
        if (address !== undefined && !contains(subnet.prefix, address)) return false
        return true
      }).map((subnet) => ({ vnet, subnet }))
    }) : []
    const identity = candidates.length === 1 ? candidates[0] : undefined
    const vnet = identity?.vnet
    const subnet = identity?.subnet
    const simTable = subnet ? simulation.subnetTables[subnet.id] : undefined
    const mappingNote = identity
      ? `Matched by address space and subnet context: ${identity.vnet.name}/${identity.subnet.name}${simTable ? '' : '. No simulated route table is available; routes are unassessed.'}`
      : candidates.length > 1
        ? 'Ambiguous address/subnet mapping. Multiple design objects match; routes are unassessed.'
        : 'No unique design VNet/subnet matches the captured addressing. Routes are unassessed.'
    if (!vnet) {
      const representedAsSite = !candidates.length
        && !topology.vnets.some((candidate) => prefixKey(candidate.prefixes) === prefixKey(localPrefixes))
        && topology.sites.some((site) =>
        site.prefixes.some((sp) => localPrefixes.includes(sp)),
      )
      if (representedAsSite) {
        continue
      }
    }
    const gwSubnet = vnet?.subnets.find((s) => s.name === 'GatewaySubnet')
    const proxyForGatewaySubnet = Boolean(
      subnet &&
        gwSubnet &&
        subnet.name !== 'GatewaySubnet' &&
        subnet.routeTableId &&
        subnet.routeTableId === gwSubnet.routeTableId,
    )

    const simRoutes = simTable?.routes ?? []
    const matchedSimRouteIds = new Set<string>()
    const rows: AzSubnetRouteComparisonRow[] = []
    const configurationKnown = observations.configurationComplete !== false && !observations.unknownAddressing?.length
    const coverage = !simTable ? 'unknown' : observations.observationVersion === 1
      ? nicObs.observation?.complete && configurationKnown ? 'complete' : 'partial'
      : 'unknown'
    const assessPresent = !!simTable && configurationKnown && (!nicObs.observation || nicObs.observation.complete)

    const isArsRouteMatch = (
      sr: (typeof simRoutes)[number],
      azRoute: (typeof nicObs.effectiveRoutes)[number],
      azNextHopIp?: string,
    ) =>
      sr.source === 'RouteServer' &&
      sr.nextHopType === 'VirtualAppliance' &&
      azRoute.source === 'VirtualNetworkGateway' &&
      azRoute.nextHopType === 'VirtualNetworkGateway' &&
      Boolean(azNextHopIp && sr.nextHopIp === azNextHopIp)

    // Empirical finding (UC8): when a User-Defined Route specifies NextHopType=VirtualNetworkGateway
    // for a VNet/non-gateway prefix that no static VNG connection owns, Azure SDN compiles the UDR
    // into source="User", nextHopType="None" (blackhole) in the NIC effective route table.
    const isUdrUnresolvedVngMatch = (
      sr: (typeof simRoutes)[number],
      azRoute: (typeof nicObs.effectiveRoutes)[number],
    ) =>
      sr.source === 'User' &&
      sr.nextHopType === 'VirtualNetworkGateway' &&
      azRoute.source === 'User' &&
      azRoute.nextHopType === 'None'

    for (const azRoute of nicObs.effectiveRoutes) {
      for (const prefix of azRoute.addressPrefix) {
        if (
          isIgnorableAzureSystemPurposeRoute(
            prefix,
            azRoute.nextHopType,
            azRoute.source,
            siteBgpPeerHostPrefixes,
          )
        ) {
          continue
        }
        const normalizedAzSource = normalizeAzureSourceToSim(azRoute.source)
        const azNextHopIp = azRoute.nextHopIpAddress?.[0]
        const candidates = simRoutes.filter((sr) => sr.prefix === prefix)
        const simMatch =
          // 1. Exact source + nextHopType (or ARS/UDR-VNG equivalence) + nextHopIp, preferring unmatched
          candidates.find(
            (sr) =>
              !matchedSimRouteIds.has(sr.id) &&
              ((sr.source === normalizedAzSource &&
                sr.nextHopType.toLowerCase() === azRoute.nextHopType.toLowerCase()) ||
                isArsRouteMatch(sr, azRoute, azNextHopIp) ||
                isUdrUnresolvedVngMatch(sr, azRoute)) &&
              (!azNextHopIp || !sr.nextHopIp || sr.nextHopIp === azNextHopIp),
          ) ??
          // 2. Same nextHopType (or ARS/UDR-VNG equivalence) + source, even if already matched
          candidates.find(
            (sr) =>
              (sr.source === normalizedAzSource &&
                sr.nextHopType.toLowerCase() === azRoute.nextHopType.toLowerCase()) ||
              isArsRouteMatch(sr, azRoute, azNextHopIp) ||
              isUdrUnresolvedVngMatch(sr, azRoute),
          ) ??
          // 3. Same nextHopType + nextHopIp
          candidates.find(
            (sr) =>
              !matchedSimRouteIds.has(sr.id) &&
              sr.nextHopType.toLowerCase() === azRoute.nextHopType.toLowerCase() &&
              (!azNextHopIp || !sr.nextHopIp || sr.nextHopIp === azNextHopIp),
          ) ??
          // 4. Fallback to any unmatched candidate for the same prefix, or first candidate
          candidates.find((sr) => !matchedSimRouteIds.has(sr.id)) ??
          candidates[0]

        if (simMatch) {
          matchedSimRouteIds.add(simMatch.id)
        }

        const simState = simMatch ? (simMatch.active ? 'Active' : 'Invalid') : simTable ? 'Invalid' : 'Unknown'
        // Azure SDN programs ARS-learned NVA routes into NIC effective routes with source="VirtualNetworkGateway"
        // and nextHopType="VirtualNetworkGateway" pointing to the NVA's private IP address.
        const isArsEquivalent = Boolean(
          simMatch && isArsRouteMatch(simMatch, azRoute, azNextHopIp),
        )
        const isUdrVngBlackholeEquivalent = Boolean(
          simMatch && isUdrUnresolvedVngMatch(simMatch, azRoute),
        )
        const matched = Boolean(
          simMatch &&
            simState === azRoute.state &&
            (simMatch.nextHopType.toLowerCase() === azRoute.nextHopType.toLowerCase() ||
              isArsEquivalent ||
              isUdrVngBlackholeEquivalent) &&
            (!azNextHopIp || !simMatch.nextHopIp || simMatch.nextHopIp === azNextHopIp),
        )

        rows.push({
          prefix,
          azureSource: azRoute.source,
          simSource: simMatch ? simMatch.source : simTable ? 'Missing' : 'Not assessed',
          azureNextHopType: azRoute.nextHopType,
          simNextHopType: simMatch ? simMatch.nextHopType : simTable ? 'Missing' : 'Not assessed',
          azureNextHopIp: azNextHopIp,
          simNextHopIp: simMatch?.nextHopIp,
          azureState: azRoute.state,
          simState,
          matched,
          assessment: assessPresent && (simMatch || coverage === 'complete') ? 'compared' : 'unknown',
          note: !simTable ? mappingNote : isArsEquivalent
            ? `Azure programs ARS-learned NVA routes as VirtualNetworkGateway -> ${azNextHopIp}`
            : isUdrVngBlackholeEquivalent
              ? 'Azure SDN compiles UDR NextHopType=VirtualNetworkGateway to None when no static VNG connection owns the prefix'
              : normalizedAzSource !== (simMatch?.source ?? '')
                ? `Azure source '${azRoute.source}' maps to '${normalizedAzSource}'`
                : undefined,
        })
      }
    }

    // Also flag any active simulator route that was completely absent from Azure's effective routes
    for (const sr of coverage === 'complete' ? simRoutes : []) {
      if (sr.active && !matchedSimRouteIds.has(sr.id)) {
        if (sr.source === 'System' && isIgnorableAzureSystemPurposeRoute(sr.prefix, sr.nextHopType, 'Default', siteBgpPeerHostPrefixes)) {
          continue
        }
        const isRemoteHubArsConfirmedOnHub =
          sr.source === 'RouteServer' &&
          sr.originLabel.startsWith('BGP · Remote Hub ') &&
          (observations.nicEffectiveRoutes ?? []).some(
            (hubNic) =>
              hubNic.vnetName !== nicObs.vnetName &&
              hubNic.effectiveRoutes.some(
                (r) =>
                  r.state === 'Active' &&
                  r.addressPrefix.includes(sr.prefix) &&
                  (sr.nextHopIp ? r.nextHopIpAddress?.includes(sr.nextHopIp) : true),
              ),
          )
        if (isRemoteHubArsConfirmedOnHub) {
          continue
        }
        rows.push({
          prefix: sr.prefix,
          azureSource: 'Missing',
          simSource: sr.source,
          azureNextHopType: 'Missing',
          simNextHopType: sr.nextHopType,
          azureNextHopIp: undefined,
          simNextHopIp: sr.nextHopIp,
          azureState: 'Invalid',
          simState: 'Active',
          matched: false,
          note: 'Simulator predicted an Active route that is absent from Azure NIC effective routes',
        })
      }
    }

    const matchedCount = rows.filter((r) => r.matched && r.assessment !== 'unknown').length
    const mismatchCount = rows.filter((r) => !r.matched && r.assessment !== 'unknown').length
    const unknownCount = rows.filter((r) => r.assessment === 'unknown').length
    totalMatchedRoutes += matchedCount
    totalMismatchedRoutes += mismatchCount
    totalUnknownRoutes += unknownCount

    subnetComparisons.push({
      vnetName: nicObs.vnetName,
      subnetName: nicObs.subnetName,
      nicName: nicObs.nicName,
      proxyForGatewaySubnet,
      matchedCount,
      mismatchCount,
      rows,
      coverage,
      unknownCount,
      mappingNote,
    })
  }

  return {
    resourceGroup: observations.resourceGroup,
    capturedAt: observations.capturedAt,
    subnetComparisons,
    totalMatchedRoutes,
    totalMismatchedRoutes,
    totalUnknownRoutes,
  }
}
