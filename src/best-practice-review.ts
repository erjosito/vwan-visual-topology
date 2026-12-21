import type { AzNetTopology } from './azure-net/model'
import type { AzDiagnosticFinding } from './azure-net/diagnostics'
import type { AzSelectedEntity } from './azure-net/AzureNetDiagram'
import { warningFingerprint, evidenceSet } from './warning-evidence'

export type ReviewText = readonly [string, string]
export type ReviewOutcome = 'deviation' | 'review' | 'reviewed' | 'not-applicable' | 'not-assessed'
export interface BestPracticeRule {
  id: string
  version: number
  title: ReviewText
  applicability: ReviewText
  explanation: ReviewText
  source: string
  pinnedSource: string
  supportingSource?: string
}
const revision = 'c940df72503e05dba9131c4de29e2da9d4c17a69'
const source = (path: string) => ({
  source: `https://learn.microsoft.com/azure/${path.replace(/\.md$/, '')}`,
  pinnedSource: `https://github.com/MicrosoftDocs/azure-docs/blob/${revision}/articles/${path}`,
})
export const bestPracticeCorpus = { version: '2026-12-19.1', verified: '2026-12-19', revision } as const
export const bestPracticeRules: readonly BestPracticeRule[] = [
  { id: 'er-transit', version: 1,
    title: ['ExpressRoute Azure transit intent', 'ExpressRoute の Azure 中継の意図'],
    applicability: ['ExpressRoute gateways and hubs with modeled ER connections.', 'モデル化された ER 接続がある ExpressRoute ゲートウェイとハブ。'],
    explanation: ['Receive controls are not ACLs or routing preference. Enabled transit may be intentional. Review isolation, inspection and alternative peering/hub connections before changing flags. No explicit transit policy is captured, so this is never an automatic violation. Source hub upgrades can bypass the remote-VWAN filter; route maps alone do not establish upgrade status.',
      '受信制御は ACL やルーティング優先順位ではありません。有効な中継は意図的な場合があります。変更前に分離、検査、代替のピアリングやハブ接続を確認してください。明示的な中継ポリシーが取得されていないため、自動的に違反とは判定しません。送信元ハブのアップグレードによりリモート VWAN フィルターが適用されない場合があります。ルート マップだけではアップグレード状態を判断できません。'],
    ...source('expressroute/expressroute-about-virtual-network-gateways.md'),
    supportingSource: source('virtual-wan/virtual-wan-expressroute-portal.md').pinnedSource },
  { id: 'er-gateway-subnet-size', version: 1,
    title: ['ExpressRoute GatewaySubnet capacity', 'ExpressRoute GatewaySubnet の容量'],
    applicability: ['GatewaySubnet in a VNet with an enabled ExpressRoute gateway.', '有効な ExpressRoute ゲートウェイがある VNet の GatewaySubnet。'],
    explanation: ['Azure recommends /27 or larger for most configurations, and /26 or larger for 16 circuits. Smaller subnets are a planning deviation, not proof of routing failure. Review future capacity and migration impact before resizing.',
      'Azure は通常 /27 以上、16 回線では /26 以上を推奨しています。小さいサブネットは計画上の推奨との差異であり、ルーティング障害の証明ではありません。サイズ変更前に将来の容量と移行の影響を確認してください。'],
    ...source('expressroute/expressroute-about-virtual-network-gateways.md') },
  { id: 'er-gateway-bgp-propagation', version: 1,
    title: ['GatewaySubnet BGP propagation', 'GatewaySubnet の BGP 伝達'],
    applicability: ['Route table associated with an ExpressRoute GatewaySubnet.', 'ExpressRoute の GatewaySubnet に関連付けられたルート テーブル。'],
    explanation: ['Azure requires BGP propagation on GatewaySubnet for gateway availability. Review a captured disabled setting; this review does not replace routing diagnostics or validate controller reachability.',
      'Azure ではゲートウェイの可用性のため GatewaySubnet の BGP 伝達が必要です。取得された無効設定を確認してください。このレビューはルーティング診断の代替ではなく、コントローラーへの到達性も検証しません。'],
    ...source('expressroute/expressroute-about-virtual-network-gateways.md'),
    supportingSource: `https://github.com/MicrosoftDocs/azure-docs/blob/${revision}/includes/vpn-gateway-gwudr-warning.md` },
  { id: 'er-operational-validation', version: 1,
    title: ['ExpressRoute operational validation', 'ExpressRoute の運用検証'],
    applicability: ['Designs containing ExpressRoute connections.', 'ExpressRoute 接続を含むデザイン。'],
    explanation: ['Live failover tests, monitoring and management reachability are not captured by these topology fields. Review operational evidence separately. A modeled design is not proof of live availability.',
      '実際のフェールオーバー試験、監視、管理接続の到達性は、これらのトポロジ フィールドには含まれません。運用の証拠を別途確認してください。モデル化されたデザインは実環境の可用性の証明ではありません。'],
    ...source('virtual-wan/virtual-wan-expressroute-portal.md') },
]

export interface BestPracticeFinding extends Pick<AzDiagnosticFinding, 'id' | 'vnetId' | 'subnetId'> {
  rule: BestPracticeRule
  outcome: ReviewOutcome
  resource: string
  selection?: AzSelectedEntity
  actual: ReviewText
  context: ReviewText
  token: string
}

export function reviewBestPractices(topology: AzNetTopology): BestPracticeFinding[] {
  const findings: BestPracticeFinding[] = []
  const add = (rule: BestPracticeRule, identity: string, outcome: ReviewOutcome, resource: string,
    actual: ReviewText, context: ReviewText, evidence: unknown, selection?: AzSelectedEntity) => {
    const id = `${rule.id}:${identity}`
    findings.push({ id, rule, outcome, resource, actual, context, selection,
      ...selection && 'vnetId' in selection ? { vnetId: selection.vnetId } : {},
      ...selection?.kind === 'subnet' ? { subnetId: selection.subnetId } : {},
      token: warningFingerprint('aznet', { id, ruleVersion: rule.version, corpus: bestPracticeCorpus, outcome, evidence })
        .replace(/^warning:/, 'best-practice:') })
  }
  const [transit, size, propagation, operations] = bestPracticeRules
  const linksByTarget = new Map<string, typeof topology.erLinks>()
  for (const link of topology.erLinks) {
    const key = `${link.targetKind}:${link.targetId}`
    const links = linksByTarget.get(key) ?? []
    links.push(link)
    linksByTarget.set(key, links)
  }
  const linksFor = (targetId: string, kind = 'vnet-gateway') => linksByTarget.get(`${kind}:${targetId}`) ?? []
  const hubById = new Map(topology.vwanHubs.map(hub => [hub.id, hub]))
  const hubsByLocation = new Map<string, Set<string>>()
  for (const link of topology.erLinks) if (link.enabled && link.targetKind === 'vwan-hub' && hubById.has(link.targetId)) {
    const hubs = hubsByLocation.get(link.locationId) ?? new Set<string>()
    hubs.add(link.targetId)
    hubsByLocation.set(link.locationId, hubs)
  }
  const linkEvidence = (targetId: string, kind = 'vnet-gateway') => evidenceSet(linksFor(targetId, kind).map(link => ({
    id: link.id, targetId: link.targetId, targetKind: link.targetKind, locationId: link.locationId, enabled: link.enabled,
  })))
  const bool = (value: boolean | undefined): ReviewText => value === undefined ? ['Unknown / omitted', '不明 / 省略']
    : value ? ['Enabled', '有効'] : ['Disabled', '無効']
  for (const vnet of topology.vnets) {
    const gateways = vnet.gateways.filter(gateway => gateway.kind === 'ExpressRoute')
    for (const gateway of gateways) {
      const links = linksFor(gateway.id)
      const connected = gateway.enabled && links.some(link => link.enabled)
      const unknown = gateway.erRouteLearningStatus === 'unknown'
        || gateway.allowRemoteVnetTraffic === undefined || gateway.allowVirtualWanTraffic === undefined
      const enabled = gateway.allowRemoteVnetTraffic || gateway.allowVirtualWanTraffic
      const locations = new Set(links.filter(link => link.enabled).map(link => link.locationId))
      const sourceIds = new Set([...locations].flatMap(location => [...(hubsByLocation.get(location) ?? [])]))
      const hubs = [...sourceIds].map(id => hubById.get(id)!)
      const taggingUnknown = hubs.some(hub => !hub.erVnetRouteTagging || hub.erVnetRouteTagging === 'unknown')
      const upgraded = hubs.some(hub => hub.erVnetRouteTagging === 'upgraded')
      add(transit, gateway.id, !connected ? 'not-applicable' : unknown || taggingUnknown ? 'not-assessed'
        : enabled || upgraded ? 'review' : 'reviewed', `${vnet.name} / ${gateway.name}`,
      [`allowRemoteVnetTraffic: ${bool(gateway.allowRemoteVnetTraffic)[0]}; allowVirtualWanTraffic: ${bool(gateway.allowVirtualWanTraffic)[0]}; capture: ${gateway.erRouteLearningStatus ?? 'unspecified'}`,
        `allowRemoteVnetTraffic: ${bool(gateway.allowRemoteVnetTraffic)[1]}; allowVirtualWanTraffic: ${bool(gateway.allowVirtualWanTraffic)[1]}; 取得状態: ${gateway.erRouteLearningStatus ?? '未指定'}`],
      [`${links.length} modeled ER connections; ${hubs.length} source hubs on shared circuits${hubs.length ? ` (${hubs.map(hub => `${hub.name}: ${hub.erVnetRouteTagging ?? 'unknown'}`).join('; ')})` : ''}. Transit intent and actual learned remote prefixes are not established. Inspect effective routes before changing connectivity.`,
        `モデル化された ER 接続: ${links.length} 件、共通回線の送信元ハブ: ${hubs.length} 件${hubs.length ? ` (${hubs.map(hub => `${hub.name}: ${hub.erVnetRouteTagging ?? '不明'}`).join('; ')})` : ''}。中継の意図と実際に学習したリモート プレフィックスは未確認です。接続を変更する前に有効なルートを確認してください。`],
      { vnetId: vnet.id, enabled: gateway.enabled, status: gateway.erRouteLearningStatus, remote: gateway.allowRemoteVnetTraffic,
        wan: gateway.allowVirtualWanTraffic, links: linkEvidence(gateway.id),
        hubs: evidenceSet(hubs.map(hub => ({ id: hub.id, tagging: hub.erVnetRouteTagging }))) },
      { kind: 'gateway', vnetId: vnet.id, gatewayId: gateway.id })
    }
    if (!gateways.some(gateway => gateway.enabled)) continue
    const subnets = vnet.subnets.filter(subnet => subnet.name === 'GatewaySubnet')
    if (!subnets.length) {
      for (const rule of [size, propagation]) add(rule, vnet.id, 'not-assessed', vnet.name,
        ['GatewaySubnet missing', 'GatewaySubnet がありません'], ['Required subnet evidence is missing.', '必要なサブネットの証拠がありません。'],
        { vnetId: vnet.id }, { kind: 'vnet', vnetId: vnet.id })
    }
    for (const subnet of subnets) {
      const selection: AzSelectedEntity = { kind: 'subnet', vnetId: vnet.id, subnetId: subnet.id }
      const circuits = new Set(gateways.filter(gateway => gateway.enabled).flatMap(gateway =>
        linksFor(gateway.id).filter(link => link.enabled).map(link => link.locationId))).size
      const maximumPrefix = circuits >= 16 ? 26 : 27
      const prefix = Number(subnet.prefix.split('/')[1])
      add(size, subnet.id, !Number.isInteger(prefix) ? 'not-assessed' : prefix > maximumPrefix ? 'deviation' : 'reviewed',
        `${vnet.name} / ${subnet.name}`, [subnet.prefix, subnet.prefix],
        [`${circuits} modeled connected circuits; recommendation: /${maximumPrefix} or larger. Inventory may be partial.`,
          `モデル化された接続回線: ${circuits} 件。推奨: /${maximumPrefix} 以上。一覧は不完全な場合があります。`],
        { vnetId: vnet.id, subnetId: subnet.id, prefix: subnet.prefix, maximumPrefix }, selection)
      const table = topology.udrTables.find(table => table.id === subnet.routeTableId)
      const missing = !!subnet.routeTableId && !table
      add(propagation, subnet.id, missing ? 'not-assessed' : !table ? 'not-applicable'
        : table.disableBgpRoutePropagation ? 'deviation' : 'reviewed', `${vnet.name} / ${subnet.name}`,
        [table ? `disableBgpRoutePropagation: ${table.disableBgpRoutePropagation}` : missing ? 'Referenced route table missing' : 'No associated route table',
          table ? `disableBgpRoutePropagation: ${table.disableBgpRoutePropagation}` : missing ? '参照先のルート テーブルがありません' : '関連付けられたルート テーブルはありません'],
        ['Only the modeled association is assessed; capture completeness and live management connectivity are not verified.',
          'モデル化された関連付けのみを評価します。取得の完全性と実環境の管理接続は検証しません。'],
        { vnetId: vnet.id, subnetId: subnet.id, tableId: subnet.routeTableId, disabled: table?.disableBgpRoutePropagation }, selection)
    }
  }
  for (const hub of topology.vwanHubs) {
    const connected = linksFor(hub.id, 'vwan-hub').some(link => link.enabled)
    const unknown = hub.erRouteLearningStatus === 'unknown' || hub.allowNonVirtualWanTraffic === undefined
    add(transit, hub.id, !connected ? 'not-applicable' : unknown ? 'not-assessed'
      : hub.allowNonVirtualWanTraffic ? 'review' : 'reviewed', hub.name,
    [`allowNonVirtualWanTraffic: ${bool(hub.allowNonVirtualWanTraffic)[0]}; route tagging: ${hub.erVnetRouteTagging ?? 'unknown'}`,
      `allowNonVirtualWanTraffic: ${bool(hub.allowNonVirtualWanTraffic)[1]}; ルート タグ: ${hub.erVnetRouteTagging ?? '不明'}`],
    ['Standalone-VNet receive control only. Disabled does not prove isolation. Transit intent and learned routes require separate review.',
      'スタンドアロン VNet の受信制御のみです。無効でも分離の証明にはなりません。中継の意図と学習したルートは別途確認してください。'],
    { control: hub.allowNonVirtualWanTraffic, status: hub.erRouteLearningStatus, tagging: hub.erVnetRouteTagging,
      links: linkEvidence(hub.id, 'vwan-hub') }, { kind: 'vwan-hub', hubId: hub.id })
  }
  add(operations, 'design', topology.erLinks.length ? 'not-assessed' : 'not-applicable', topology.name,
    ['No live operational test evidence in this review', 'このレビューには実環境の運用試験の証拠がありません'],
    ['Manual evidence is required; not a successful automated check.', '手動の証拠が必要です。自動検証の成功を示すものではありません。'],
    { links: topology.erLinks.length })
  for (const rule of [transit, size, propagation]) if (!findings.some(finding => finding.rule.id === rule.id)) {
    add(rule, 'design', 'not-applicable', topology.name, ['No applicable modeled resources', '適用対象のモデル化されたリソースはありません'],
      ['This does not establish inventory completeness.', '一覧の完全性を証明するものではありません。'], {})
  }
  return findings
}

export function groupBestPracticeFindings(findings: BestPracticeFinding[],
  acknowledgements: readonly { token: string }[]) {
  const acknowledged = new Set(acknowledgements.map(entry => entry.token))
  const groups = new Map<string, { rule: BestPracticeRule; outcome: ReviewOutcome | 'acknowledged'; findings: BestPracticeFinding[] }>()
  for (const finding of findings) {
    const outcome = acknowledged.has(finding.token) && ['review', 'deviation'].includes(finding.outcome)
      ? 'acknowledged' : finding.outcome
    const key = `${outcome}:${finding.rule.id}`
    const group = groups.get(key) ?? { rule: finding.rule, outcome, findings: [] }
    group.findings.push(finding)
    groups.set(key, group)
  }
  return [...groups.values()]
}
