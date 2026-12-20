import type { AzNetTopology } from './azure-net/model'
import type { AzSimulationResult } from './azure-net/engine'
import { ARS_MAX_BGP_PEERS } from './azure-net/ars-route-maps'
import { cidr } from './ipv4'
import { sameWan } from './wan-scopes'

const limitsUrl = 'https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/azure-subscription-service-limits'
const networkSource = `${limitsUrl}#networking-limits---azure-resource-manager`
const wanSource = `${limitsUrl}#azure-virtual-wan-limits`
const erSource = `${limitsUrl}#route-advertisement-limits`
const arsSource = `${limitsUrl}#azure-route-server-limits`

export const limitDefinitions = {
  'udr-routes': {
    label: ['User-defined routes', 'ユーザー定義ルート'],
    scope: ['Configured entries, including disabled routes. System and propagated BGP routes do not consume this UDR limit.',
      '無効なルートも含む設定済みエントリ数。システム ルートと BGP 伝達ルートはこの UDR 上限に含まれません。'],
    source: networkSource,
  },
  peerings: {
    label: ['VNet peerings', 'VNet ピアリング'],
    scope: ['One explicit peering per endpoint VNet, including disabled peerings. Connected-group connectivity is not an explicit peering.',
      '無効なピアリングも含め、各接続先 VNet で 1 件として数えます。接続グループによる接続は明示的なピアリングではありません。'],
    source: networkSource,
  },
  subnets: {
    label: ['Subnets', 'サブネット'],
    scope: ['Configured subnets in this VNet, including infrastructure subnets.', 'この VNet の設定済みサブネット数。インフラ用サブネットも含みます。'],
    source: networkSource,
  },
  'vpn-gateways': {
    label: ['VPN gateways', 'VPN ゲートウェイ'],
    scope: ['Configured VPN gateway resources, not active/standby instances or tunnels.', '設定済み VPN ゲートウェイ リソース数。インスタンス数やトンネル数ではありません。'],
    source: networkSource,
  },
  'er-gateways': {
    label: ['ExpressRoute gateways', 'ExpressRoute ゲートウェイ'],
    scope: ['Configured ExpressRoute gateway resources in this VNet.', 'この VNet の設定済み ExpressRoute ゲートウェイ リソース数。'],
    source: networkSource,
  },
  'ars-peers': {
    label: ['Route Server BGP peers', 'Route Server BGP ピア'],
    scope: ['Distinct configured NVA peers, not the two managed Route Server instances.', '設定済み NVA ピアの一意の数。管理対象 Route Server の 2 インスタンスではありません。'],
    source: arsSource,
  },
  'ars-prefixes': {
    label: ['IPv4 prefixes advertised by BGP peer', 'BGP ピアがアドバタイズする IPv4 プレフィックス'],
    scope: ['Distinct modeled prefixes from this NVA before Route Server inbound policy. Duplicate paths count once.',
      'Route Server の受信ポリシー適用前の、この NVA からのモデル上の一意のプレフィックス数。重複パスは 1 回だけ数えます。'],
    source: arsSource,
  },
  'er-onprem-prefixes': {
    label: ['On-premises IPv4 prefixes to ExpressRoute', 'オンプレミスから ExpressRoute への IPv4 プレフィックス'],
    scope: ['Per modeled site connection, after outbound policy. Uses the circuit tier; an omitted tier means Standard in this model. Not physical-session counters.',
      '送信ポリシー適用後のサイト接続ごとの値。回線の階層を使用し、未指定時はモデルの Standard を使用します。物理セッションのカウンターではありません。'],
    source: erSource,
  },
  'er-azure-prefixes': {
    label: ['IPv4 routes advertised from Azure to ExpressRoute', 'Azure から ExpressRoute にアドバタイズする IPv4 ルート'],
    scope: ['1,000 distinct IPv4 prefixes per Azure connection, after modeled export policy and gateway summarization. Premium does not raise this limit. Not physical-session counters.',
      'モデルの送信ポリシーとゲートウェイ集約適用後の Azure 接続ごとの一意の IPv4 プレフィックス数。上限は 1,000 で、Premium でも増加しません。物理セッションのカウンターではありません。'],
    source: erSource,
  },
  'wan-vnets': {
    label: ['VNet connections (without Routing Intent)', 'VNet 接続 (ルーティング インテントなし)'],
    scope: ['Configured attachments, including disabled connections. Maximum is 500 minus the number of hubs in this WAN.',
      '無効な接続も含む設定済みアタッチメント数。上限は 500 からこの WAN 内のハブ数を引いた数です。'],
    source: wanSource,
  },
  'wan-intent-prefixes': {
    label: ['Direct VNet address spaces (private Routing Intent)', '直接接続 VNet のアドレス空間 (プライベート ルーティング インテント)'],
    scope: ['Address-space entries across all directly attached VNets, including disabled attachments. Not a route-table count.',
      '無効なアタッチメントも含む、直接接続された全 VNet のアドレス空間エントリ数。ルート テーブルのルート数ではありません。'],
    source: wanSource,
  },
  'wan-er-connections': {
    label: ['ExpressRoute circuit connections', 'ExpressRoute 回線接続'],
    scope: ['Configured ExpressRoute connections to this hub, including disabled connections. Per-location limits are not assessed.',
      '無効な接続も含む、このハブへの設定済み ExpressRoute 接続数。場所ごとの上限は評価しません。'],
    source: wanSource,
  },
  'wan-vpn-connections': {
    label: ['Site-to-site VPN connections', 'サイト間 VPN 接続'],
    scope: ['Configured VPN branch connections, including disabled connections; not tunnels. SD-WAN connections are excluded.',
      '無効な接続も含む設定済み VPN ブランチ接続数。トンネル数ではありません。SD-WAN 接続は含みません。'],
    source: wanSource,
  },
} as const

export type LimitDimension = keyof typeof limitDefinitions
export interface AzureLimitUsage {
  key: string
  object: { id: string; name: string; parent?: string }
  dimension: LimitDimension
  current?: number
  maximum: number
  percent?: number
  tier?: string
}

function prefixCount(routes: readonly { prefix: string }[]) {
  return new Set(routes.map(route => {
    const parsed = cidr(route.prefix)
    return parsed ? `${parsed.network}/${parsed.length}` : route.prefix
  })).size
}

export function azureLimitUsage(topology: AzNetTopology, simulation: AzSimulationResult): AzureLimitUsage[] {
  const rows: AzureLimitUsage[] = []
  const add = (dimension: LimitDimension, object: AzureLimitUsage['object'], current: number | undefined, maximum: number, tier?: string) => {
    rows.push({ key: JSON.stringify([dimension, object.parent, object.id]), object, dimension, current, maximum,
      percent: current !== undefined && maximum > 0 ? current / maximum * 100 : undefined, tier })
  }
  // Never turn incomplete modeled route evidence into a healthy zero-utilization result.
  const routesComplete = simulation.controlPlaneComplete !== false
    && !simulation.routingLimitations?.some(limitation => limitation.completeness !== 'complete')
    && !simulation.erRouteLearningDecisions?.some(decision => !decision.complete)
  for (const table of topology.udrTables) add('udr-routes', table, table.routes.length, 1000)
  for (const vnet of topology.vnets) {
    add('peerings', vnet, topology.vnetPeerings.filter(peering => peering.vnetAId === vnet.id || peering.vnetBId === vnet.id).length, 650)
    add('subnets', vnet, vnet.subnets.length, 3000)
    add('vpn-gateways', vnet, vnet.gateways.filter(gateway => gateway.kind === 'Vpn').length, 1)
    add('er-gateways', vnet, vnet.gateways.filter(gateway => gateway.kind === 'ExpressRoute').length, 1)
    const ars = vnet.routeServer
    if (ars) {
      add('ars-peers', { ...ars, parent: vnet.name }, new Set(ars.peerApplianceIds).size, ARS_MAX_BGP_PEERS)
      for (const id of new Set(ars.peerApplianceIds)) {
        const peer = topology.vnets.flatMap(host => host.appliances).find(appliance => appliance.id === id)
        const inbound = simulation.routeServerInboundPrePolicy?.[ars.id]
        const evidence = Object.values(inbound ?? {}).flat().filter(route => route.nextHopId === id)
        const available = routesComplete && inbound !== undefined
          && simulation.nvaBgpPeers?.[id]?.some(item => item.routeServerId === ars.id && item.state === 'available')
        add('ars-prefixes', { id, name: peer?.name ?? id, parent: `${vnet.name} / ${ars.name}` }, available ? prefixCount(evidence) : undefined, 4000)
      }
    }
  }
  for (const link of topology.erLinks) {
    const location = topology.erLocations.find(location => location.id === link.locationId)
    if (!location) continue
    const entries = simulation.erLocationRibs[location.id]
    const routes = entries?.filter(route => link.targetKind === 'vnet-gateway'
      ? route.nextHopKind === 'vnet-gateway' && route.nextHopId === link.targetId && route.originProtocol === 'ExpressRoute'
      : route.connectionId === link.id)
    const gateway = topology.vnets.flatMap(vnet => vnet.gateways).find(gateway => gateway.id === link.targetId)
    const disabled = !link.enabled || link.targetKind === 'vnet-gateway' && gateway?.enabled === false
    const current = routesComplete && entries !== undefined ? disabled ? 0 : prefixCount(routes ?? []) : undefined
    add(link.targetKind === 'site' ? 'er-onprem-prefixes' : 'er-azure-prefixes',
      { id: link.id, name: link.name, parent: location.name }, current,
      link.targetKind === 'site' && location.sku === 'Premium' ? 10000 : link.targetKind === 'site' ? 4000 : 1000,
      location.sku ?? 'Standard')
  }
  for (const hub of topology.vwanHubs) {
    const attached = topology.vnets.filter(vnet => vnet.vwanHubAttachment?.hubId === hub.id)
    if (!hub.routingIntent.private && !hub.routingIntent.internet) {
      add('wan-vnets', hub, attached.length, Math.max(0, 500 - topology.vwanHubs.filter(other => sameWan(hub, other)).length))
    }
    if (hub.routingIntent.private) add('wan-intent-prefixes', hub, attached.reduce((count, vnet) => count + vnet.prefixes.length, 0), 600)
    add('wan-er-connections', hub, topology.erLinks.filter(link => link.targetKind === 'vwan-hub' && link.targetId === hub.id).length, 8)
    add('wan-vpn-connections', hub, topology.vpnConnections.filter(connection =>
      connection.targetKind === 'vwan-hub' && connection.targetId === hub.id && connection.transport !== 'SDWAN').length, 1000)
  }
  return rows.sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || a.key.localeCompare(b.key))
}
