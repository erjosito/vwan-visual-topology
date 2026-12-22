import type { CourseCheck, CourseGuidance, CourseLesson, CourseTask } from './course-contract'
import type { Localized } from './content'
import { hybridCapstoneExpected, hybridCapstoneRequirements, hybridCapstoneScenarioId } from './hybrid-capstone-scenario'

const l = (en: string, ja: string): Localized => ({ en, ja })

export function hybridCapstoneChapter() {
  const id = 'v2-handover', checks: CourseCheck[] = [], guidance: CourseGuidance[] = []
  const references = [
    { title: l('Route Server and ExpressRoute exchange', 'Route Server と ExpressRoute の交換'),
      url: 'https://learn.microsoft.com/en-us/azure/route-server/expressroute-vpn-support#how-does-it-work' },
    { title: l('Route selection', 'ルート選択'),
      url: 'https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing' },
  ]
  type Check = CourseCheck extends infer C ? C extends CourseCheck ? Omit<C, 'id'> : never : never
  type Guide = CourseGuidance extends infer G ? G extends CourseGuidance ? Omit<G, 'id'> : never : never
  const network: Guide = { action: 'network.configure', params: { vnetId: 'transit' },
    instruction: l('Open Hybrid transit hub network controls.', 'Hybrid transit hub のネットワーク設定を開きます。') }
  const routes = (subnetId: string, prefix: string): Guide => ({ action: 'routes.open',
    params: { vnetId: 'transit', subnetId, prefix },
    instruction: l(`Inspect ${prefix} in the effective routes of ${subnetId === 'gateway' ? 'GatewaySubnet' : 'SD-WAN edge'} in Hybrid transit hub.`,
      `Hybrid transit hub の ${subnetId === 'gateway' ? 'GatewaySubnet' : 'SD-WAN edge'} の実効ルートで ${prefix} を確認します。`) })
  const edit = (subnetId: string, routeTableId: string, routeId: string): Guide => ({
    action: 'route-table.configure', params: { vnetId: 'transit', subnetId, routeTableId, routeId },
    instruction: l('Open the attached route table and edit the prepared inspection UDR.',
      '関連付いたルート テーブルを開き、準備済みの検査 UDR を編集します。') })
  const er: Guide = { action: 'er-routes.open', params: { locationId: 'er-location', prefix: '172.22.1.0/24' },
    instruction: l('Open Amsterdam aggregate ExpressRoute routes for the original SD-WAN branch 172.22.1.0/24.',
      'Amsterdam の集約 ExpressRoute ルートで元の SD-WAN branch 172.22.1.0/24 を開きます。') }
  const path = (reverse = false) => ({
    sourceKey: `site:${reverse ? 'datacenter:172.21.1.0/24' : 'branch:172.22.1.0/24'}`,
    destinationKey: `site:${reverse ? 'branch:172.22.1.0/24' : 'datacenter:172.21.1.0/24'}`,
    sourceAddress: reverse ? '172.21.1.10' : '172.22.1.10',
    destinationAddress: reverse ? '172.22.1.10' : '172.21.1.10',
  })
  const pathGuide: Guide = { action: 'path.open', params: { vnetId: 'transit', subnetId: 'sdwan-subnet' },
    instruction: l('Open the path explorer, choose the original SD-WAN branch and ER datacenter site endpoints and exact task addresses, then Trace Flow. Read Forward and Return.',
      '経路探索で元の SD-WAN branch と ER datacenter のサイト エンドポイント、指定された正確なアドレスを選び、Trace Flow を実行します。Forward と Return を読みます。') }
  const configured = (phase: 'none' | 'forward' | 'both'): Check => ({
    kind: 'topology.configured', params: { expected: hybridCapstoneExpected(true), failures: [],
      requirements: hybridCapstoneRequirements(phase) },
  })
  const task = (suffix: string, points: number, title: Localized, instruction: Localized, debrief: Localized,
    check: Check, guides: Guide[] = [], hints: Localized[] = []): CourseTask => {
    const taskId = `${id}.${suffix}`, checkId = `${taskId}.check`
    checks.push({ ...check, id: checkId } as CourseCheck)
    const guidanceIds = guides.map((guide, index) => {
      const guideId = `${taskId}.guide-${index + 1}`
      guidance.push({ ...guide, id: guideId } as CourseGuidance)
      return guideId
    })
    return { id: taskId, assessmentVersion: 2, awardId: `${taskId}.award`, points, title, instruction,
      checkId, guidanceIds, hints, debrief: { paragraphs: [debrief], references } }
  }
  const tasks = [
    task('inspect-source', 10, l('Collect the incident evidence', '障害の証拠を収集'),
      l('Before editing, inspect Amsterdam aggregate ExpressRoute routes for SD-WAN branch 172.22.1.0/24 and compare ER datacenter 172.21.1.0/24. Trace original branch 172.22.1.10 to datacenter 172.21.1.10 and read Forward and Return. Use the actual routes and stopped paths to locate the first boundary, not just resource enablement or NVA received candidates.',
        '編集前に Amsterdam の集約 ExpressRoute ルートで SD-WAN branch 172.22.1.0/24 を確認し、ER datacenter 172.21.1.0/24 と比較します。元の拠点 172.22.1.10 から datacenter 172.21.1.10 をトレースして Forward と Return を読みます。リソースの有効状態や NVA の受信候補だけでなく、実際のルートと停止した経路から最初の境界を特定します。'),
      l('The original branch prefix is absent at the ER location although the NVA advertises it to ARS. ARS peering and gateway exchange are separate boundaries; ARS is not a packet-forwarding hop.',
        'NVA は ARS へ元の拠点プレフィックスを広告していますが、ER 拠点にはありません。ARS ピアリングとゲートウェイ交換は別の境界であり、ARS はパケット転送ホップではありません。'),
      { kind: 'control-routes.inspected', params: { locationId: 'er-location', prefix: '172.22.1.0/24',
        baseline: hybridCapstoneExpected(false), failures: [], path: path() } }, [er, pathGuide]),
    task('diagnose', 35, l('Distinguish exchange from forwarding', '交換と転送を区別'),
      l('The ER datacenter prefix is visible at Amsterdam, while the original NVA branch advertisement is missing there. Choose the scoped explanation before repairing the exchange.',
        'Amsterdam には ER datacenter のプレフィックスがありますが、元の NVA 拠点広告はありません。交換を修復する前に、対象範囲に合う説明を選びます。'),
      l('Branch-to-branch exchange connects ARS route learning to the ER gateway. Exporting the branch route enables routing but does not insert Azure Firewall into either direction.',
        'Branch-to-branch 交換は ARS のルート学習を ER ゲートウェイへ接続します。拠点ルートのエクスポートでルーティングは成立しますが、どちらの方向にも Azure Firewall は自動挿入されません。'),
      { kind: 'quiz.answered', params: {
        question: l('Which diagnosis is supported by the observed export and path evidence?', '観測したエクスポートと経路の証拠に合う診断は？'),
        choices: [
          { id: 'exchange', text: l('The route-publication boundary needs repair; inspection still needs independent path evidence.', 'ルート公開の境界に修復が必要で、検査には独立した経路証拠も必要です。'),
            feedback: l('Correct. Route exchange and inspection steering require separate evidence.', '正解です。ルート交換と検査への誘導には別々の証拠が必要です。') },
          { id: 'next-hop', text: l('Only the inspection boundary needs repair; the active ER attachments establish branch publication.', '検査の境界だけに修復が必要で、有効な ER 接続が拠点の公開を証明しています。'),
            feedback: l('Active attachments do not establish export of this original prefix. Compare the actual aggregate ER routes.', '接続が有効でも、この元のプレフィックスのエクスポートは証明されません。実際の集約 ER ルートを比較します。') },
        ], correctChoiceId: 'exchange',
      } }),
    task('exchange', 25, l('Restore original-site route exchange', '元のサイトのルート交換を復元'),
      l('Investigate Hybrid transit hub routing controls and restore routing between the original branch and datacenter. Preserve original advertisements, peer identities, overlay, ER gateway and attachments. Do not add a direct site link or replace an endpoint. Inspection is assessed separately.',
        'Hybrid transit hub のルーティング設定を調べ、元の拠点と datacenter 間のルーティングを復元します。元の広告、ピア ID、オーバーレイ、ER ゲートウェイと接続を維持します。サイト間の直接リンク追加やエンドポイントの置換は行いません。検査は別に評価します。'),
      l('The original sites now have modeled two-way routing through the SD-WAN edge and ER gateway. Reachability alone is insufficient: neither direction has yet been required to traverse Azure Firewall.',
        '元のサイト間に SD-WAN edge と ER ゲートウェイ経由のモデル化された双方向ルーティングが成立しました。到達性だけでは不十分で、まだどちらの方向にも Azure Firewall 経由を要求していません。'),
      configured('none'), [network], [
        l('Compare NVA-to-ARS peering with ARS-to-gateway exchange. They are distinct controls.', 'NVA と ARS のピアリング、ARS とゲートウェイの交換を比較します。別の設定です。'),
        l('Enable ARS Branch-to-Branch (ER ↔ VPN ↔ NVA) in Hybrid transit hub network controls. It saves immediately.', 'Hybrid transit hub のネットワーク設定で ARS Branch-to-Branch (ER ↔ VPN ↔ NVA) を有効にします。直ちに保存されます。'),
      ]),
    task('inspect-reply', 10, l('Compare reachable paths with the requirement', '到達経路を要件と比較'),
      l('Trace SD-WAN branch 172.22.1.10 to ER datacenter 172.21.1.10 and read Forward and Return independently. Inspect SD-WAN edge subnet effective routes for datacenter 172.21.1.0/24. Compare GatewaySubnet routes for branch 172.22.1.0/24. Identify which directions meet the Firewall requirement before making further changes.',
        'SD-WAN branch 172.22.1.10 から ER datacenter 172.21.1.10 をトレースし、Forward と Return を独立して読みます。SD-WAN edge サブネットの実効ルートで datacenter 172.21.1.0/24、GatewaySubnet で拠点 172.22.1.0/24 を比較します。追加変更の前に、どの方向が Firewall 要件を満たすか特定します。'),
      l('Working ER exchange does not enforce inspection. The NVA forwards using the modeled Azure subnet route; an explicit subnet UDR can steer its datacenter egress. This does not inspect a vendor NVA FIB or prove its internal best path.',
        'ER 交換が正常でも検査は強制されません。NVA はモデル化された Azure サブネット ルートで転送し、明示的 UDR で datacenter 向け送信を誘導できます。ベンダー NVA の FIB 検査や内部最適経路の証明ではありません。'),
      { kind: 'routes.inspected', params: { vnetId: 'transit', subnetId: 'sdwan-subnet', prefix: '172.21.1.0/24',
        expected: hybridCapstoneExpected(true), failures: [], path: path(),
        requirements: hybridCapstoneRequirements('none') } },
      [pathGuide, routes('sdwan-subnet', '172.21.1.0/24')]),
    task('repair-forward', 25, l('Qualify branch-origin transit', '拠点発の転送を成立させる'),
      l('Use the collected evidence to repair branch-to-datacenter inspection in Hybrid transit hub. Keep original endpoint and appliance identities, advertisements and working ER exchange. The branch-origin path must visit SD-WAN edge then Azure Firewall. Preserve return reachability. Route table controls save immediately.',
        '収集した証拠で Hybrid transit hub の拠点から datacenter への検査経路を修復します。元のエンドポイントとアプライアンス ID、広告、正常な ER 交換を維持します。拠点発の経路は SD-WAN edge、Azure Firewall の順に通り、応答の到達性も維持する必要があります。ルート テーブルの設定は直ちに保存されます。'),
      l('Branch-to-datacenter forwarding now visits SD-WAN edge then Azure Firewall. This task has not certified inspection in the independent datacenter-to-branch direction. Qualify gateway ingress separately, even if you repaired it early.',
        '拠点から datacenter への転送は SD-WAN edge、Azure Firewall の順に通ります。この課題は独立した逆方向の検査をまだ証明していません。先に修復済みでも、ゲートウェイ受信を別に確認します。'),
      configured('forward'), [edit('sdwan-subnet', 'sdwan-inspection', 'datacenter-inspection')], [
        l('Follow traffic leaving the original SD-WAN appliance toward the ER datacenter. Compare its hosting subnet route with the required inspection hop.', '元の SD-WAN 装置から ER datacenter へ出るトラフィックを追い、配置サブネットのルートと必要な検査ホップを比較します。'),
        l('Restore ER datacenter inspection (172.21.1.0/24 → VirtualAppliance 10.80.3.4) in SD-WAN datacenter inspection, attached to SD-WAN edge. The simulator-only On switch includes the prepared UDR; Azure UDRs have no enable switch. It saves immediately.', 'SD-WAN edge に関連付いた SD-WAN datacenter inspection で ER datacenter inspection (172.21.1.0/24 → VirtualAppliance 10.80.3.4) を復元します。シミュレーター専用の On スイッチは準備済み UDR を組み込みます。Azure UDR 自体に有効スイッチはありません。直ちに保存されます。'),
      ]),
    task('repair-reply', 25, l('Qualify independent datacenter-origin transit', '独立した datacenter 発の転送を成立させる'),
      l('Repair the remaining datacenter-to-branch inspection boundary without undoing the branch-origin repair. Use Hybrid transit hub GatewaySubnet and Firewall route evidence to justify the change. Trace datacenter 172.21.1.10 to branch 172.22.1.10 and inspect the GatewaySubnet effective route for 172.22.1.0/24. Both initiation directions must now traverse Firewall in the required order. Route table controls save immediately.',
        '拠点発の修復を取り消さず、残る datacenter から拠点への検査境界を修復します。Hybrid transit hub の GatewaySubnet と Firewall のルート証拠で変更を裏付けます。datacenter 172.21.1.10 から拠点 172.22.1.10 をトレースし、GatewaySubnet の 172.22.1.0/24 への実効ルートを確認します。両開始方向で指定順に Firewall を通る必要があります。ルート テーブルの設定は直ちに保存されます。'),
      l('The selected GatewaySubnet UDR now sends ER ingress to Firewall, which uses the branch route through the original NVA and overlay. The /24 matches the advertised branch route; a broader summary would lose to the more-specific route.',
        'GatewaySubnet の選択 UDR が ER 受信を Firewall へ送り、Firewall は元の NVA とオーバーレイを通る拠点ルートを使います。この /24 は拠点広告に一致し、より広い集約ルートでは具体的なルートに負けます。'),
      { kind: 'routes.inspected', params: { vnetId: 'transit', subnetId: 'gateway', prefix: '172.22.1.0/24',
        expected: hybridCapstoneExpected(true), failures: [], path: path(true), requirements: hybridCapstoneRequirements() } },
      [routes('gateway', '172.22.1.0/24'), pathGuide], [
        l('The ER gateway performs a separate ingress lookup. Repairing the NVA egress does not change it.', 'ER ゲートウェイは別の受信ルックアップを行い、NVA 送信の修復では変わりません。'),
        l('Restore SD-WAN branch inspection (172.22.1.0/24 → VirtualAppliance 10.80.3.4) in Gateway branch inspection on GatewaySubnet using the simulator-only On switch. Keep BGP propagation. Do not route Firewall to itself.', 'GatewaySubnet の Gateway branch inspection でシミュレーター専用の On スイッチを使い、SD-WAN branch inspection (172.22.1.0/24 → VirtualAppliance 10.80.3.4) を復元します。BGP 伝達を維持し、Firewall 自身への誘導は行いません。'),
      ]),
    task('verify', 10, l('Hand over fresh export and paired paths', '新しい公開証拠と両方向経路を引き渡す'),
      l('After both repairs, inspect Amsterdam aggregate ExpressRoute routes for the original branch 172.22.1.0/24. Run a fresh branch 172.22.1.10 to datacenter 172.21.1.10 trace. Forward must visit SD-WAN edge then Azure Firewall; Return must visit Azure Firewall then SD-WAN edge. Earlier unprotected traces do not count.',
        '両修復後、Amsterdam の集約 ExpressRoute ルートで元の拠点 172.22.1.0/24 を確認します。拠点 172.22.1.10 から datacenter 172.21.1.10 を新たにトレースします。Forward は SD-WAN edge、Azure Firewall、Return は Azure Firewall、SD-WAN edge の順が必要です。以前の未検査トレースは使えません。'),
      l('The exported original prefix and both ordered modeled paths now agree, including independent ER-origin initiation. These are steady-state routing witnesses, not Firewall rules, NAT, vendor internals, elapsed convergence or session continuity.',
        '元のプレフィックスのエクスポートと両方向の順序付きモデル経路が一致し、独立した ER 発の通信も成立します。定常状態のルーティング証拠であり、Firewall 規則、NAT、ベンダー内部、収束時間、セッション継続の証明ではありません。'),
      { kind: 'control-routes.inspected', params: { locationId: 'er-location', prefix: '172.22.1.0/24',
        baseline: hybridCapstoneExpected(true), failures: [], path: path(), requirements: hybridCapstoneRequirements() } }, [er, pathGuide]),
    task('checkpoint', 50, l('Explain the bounded hybrid handover', '限定されたハイブリッド引き継ぎを説明'),
      l('Use the repaired original-site export and independent ordered paths to choose a defensible handover statement.',
        '修復した元のサイトのエクスポートと独立した順序付き経路に基づき、妥当な引き継ぎ結論を選びます。'),
      l('You combined NVA-to-ER route exchange with independent Firewall steering on NVA egress and gateway ingress, rather than repeating HA selection or multi-hub labels. Security rules and real services still require separate validation.',
        'HA 選択や複数ハブのラベルの繰り返しではなく、NVA から ER へのルート交換、NVA 送信とゲートウェイ受信の独立した Firewall 誘導を組み合わせました。セキュリティ規則と実サービスは別の検証が必要です。'),
      { kind: 'quiz.answered', params: {
        question: l('What does the final evidence establish?', '最終証拠は何を示しますか？'),
        choices: [
          { id: 'routing', text: l('Original route export and ordered Firewall transit in both directions; policy and live sessions remain unverified.',
            '元のルートのエクスポートと両方向の順序付き Firewall 転送。ポリシーと実セッションは未検証です。'),
            feedback: l('Correct. The handover is bounded by the observations actually evaluated.', '正解です。引き継ぎは実際に評価した観測の範囲に限定されます。') },
          { id: 'production', text: l('Original route export and ordered Firewall transit in both directions; policy and live sessions are also verified.',
            '元のルートのエクスポートと両方向の順序付き Firewall 転送。ポリシーと実セッションも検証済みです。'),
            feedback: l('A routing model does not certify unexecuted policy or live-session behavior.', 'ルーティング モデルでは未実行のポリシーや実セッション動作を認定できません。') },
        ], correctChoiceId: 'routing',
      } }),
  ]
  const lesson: CourseLesson = { id, contentVersion: 2, scenarioId: hybridCapstoneScenarioId,
    title: l('C12 · SD-WAN to ExpressRoute through Firewall', 'C12 · Firewall 経由の SD-WAN と ExpressRoute'),
    objective: l('Export SD-WAN branch routes through ARS to ER, then prove independent ordered Firewall transit.',
      'ARS から ER へ SD-WAN 拠点ルートを公開し、独立した順序付き Firewall 転送を証明します。'),
    context: l('A retailer needs SD-WAN branch 172.22.1.0/24 and ER datacenter 172.21.1.0/24 to communicate through Azure Firewall in both directions. One classical Hybrid transit hub (10.80.0.0/16) contains SD-WAN edge 10.80.2.4, its original branch overlay, an ER gateway, ARS and Azure Firewall 10.80.3.4. ARS peers only with the NVA and exchanges routes, not packets. Gateway branch-to-branch exchange is separate from NVA peering; NVA egress and gateway ingress have independent Azure subnet routing. Several routing faults coexist. Diagnose from original route and Flow evidence, preserve resource identities and use optional hints only if needed. No HA change, route map or summary is required. This is steady-state Azure-fabric forwarding, not vendor FIB, Firewall rules or live-session validation. If saved practice shows checkout/order services in two managed hubs, it is historical. Export edits before explicitly loading and confirming replacement with this edition; drafts are not converted automatically. Historical XP and achievements remain without proving these new skills.',
      '小売企業は SD-WAN branch 172.22.1.0/24 と ER datacenter 172.21.1.0/24 を両方向とも Azure Firewall 経由で通信させる必要があります。単一の通常 Hybrid transit hub (10.80.0.0/16) に SD-WAN edge 10.80.2.4、元の拠点オーバーレイ、ER ゲートウェイ、ARS、Azure Firewall 10.80.3.4 があります。ARS は NVA だけとピアリングし、パケットではなくルートを交換します。ゲートウェイの branch-to-branch 交換は NVA ピアリングと別で、NVA 送信とゲートウェイ受信には独立した Azure サブネット ルーティングがあります。複数のルーティング障害が同時に存在します。元のルートと Flow 証拠から診断し、リソース ID を維持して、必要な場合だけ任意のヒントを使います。HA 変更、ルート マップ、集約は不要です。定常状態の Azure ファブリック転送であり、ベンダー FIB、Firewall 規則、実セッションの検証ではありません。保存済み練習が 2 マネージド ハブの checkout/order 構成なら過去の版です。編集内容をエクスポートしてから、この版の読み込みと置換を明示的に確認してください。ドラフトは自動変換しません。過去の XP と実績は保持しますが、新しいスキルの証明にはなりません。'),
    prerequisites: ['v2-segmentation'], taskOrder: tasks.map(task => task.id), tasks }
  return { lesson, checks, guidance }
}
