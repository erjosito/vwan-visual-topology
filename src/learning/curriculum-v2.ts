import type { CourseBundle, CourseCheck, CourseGuidance, CourseLesson, CourseTask } from './course-contract'
import type { Localized } from './content'
import type { Requirement } from '../platform/contract'
import { curriculumV2Course } from './curriculum-v2-profile'
import { arsNvaHaChapter } from './ars-nva-ha-course'
import { arsNvaHaLessonId, arsNvaHaLessonTopology } from './ars-nva-ha-scenario'
import {
  curriculumV2LessonIds, curriculumV2Topologies, curriculumV2Requirements, curriculumV2HaRequirements,
  curriculumV2Packet, curriculumV2RegionalRequirements, curriculumV2Segments,
  curriculumV2IsolationRequirements, curriculumV2SharedForwardRequirements, type CurriculumV2LessonId,
} from './curriculum-v2-topologies'

const l = (en: string, ja: string): Localized => ({ en, ja })
const checks: CourseCheck[] = [], guidance: CourseGuidance[] = [], lessons: CourseLesson[] = []
type Reference = NonNullable<CourseTask['debrief']>['references'][number]
const ref = (en: string, ja: string, path: string): Reference => ({ title: l(en, ja), url: `https://learn.microsoft.com/en-us/azure/${path}` })
const references: Record<CurriculumV2LessonId, Reference[]> = {
  'v2-peering': [ref('VNet peering and connectivity', 'VNet ピアリングと接続', 'virtual-network/virtual-network-peering-overview#connectivity')],
  'v2-firewall': [ref('Route selection', 'ルートの選択', 'virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing'),
    ref('Azure Firewall features', 'Azure Firewall の機能', 'firewall/features#built-in-high-availability-and-availability-zones')],
  'v2-wan': [ref('Virtual WAN connectivity', 'Virtual WAN の接続', 'virtual-wan/virtual-wan-about#connectivity')],
  'v2-secured-wan': [ref('Private routing policy', 'プライベート ルーティング ポリシー', 'virtual-wan/how-to-routing-policies#private-routing-policy')],
  'v2-static-vpn': [ref('VPN Gateway connections', 'VPN Gateway の接続', 'vpn-gateway/vpn-gateway-about-vpngateways#connectivity'),
    ref('VPN gateway transit', 'VPN ゲートウェイ転送', 'vpn-gateway/vpn-gateway-peering-gateway-transit#prerequisites')],
  'v2-bgp': [ref('BGP and VPN Gateway', 'BGP と VPN Gateway', 'vpn-gateway/vpn-gateway-bgp-overview#why'),
    ref('BGP propagation', 'BGP の伝達', 'virtual-network/virtual-networks-udr-overview#optional-default-routes')],
  'v2-expressroute': [ref('Provider provisioning states', 'プロバイダーのプロビジョニング状態', 'expressroute/howto-circuit-cli#send-the-service-key-to-your-connectivity-provider-for-provisioning'),
    ref('Prerequisites for linking a VNet', 'VNet 接続の前提条件', 'expressroute/expressroute-howto-linkvnet-cli#prerequisites'),
    ref('ExpressRoute Metro: two locations in one circuit', 'ExpressRoute Metro：1 本の回線で 2 拠点', 'expressroute/metro#expressroute-metro')],
  'v2-er-locations': [ref('Resilience across peering locations', 'ピアリング拠点間の回復性', 'expressroute/expressroute-introduction#resiliency')],
  'v2-vpn-backup': [ref('VPN and ExpressRoute coexistence', 'VPN と ExpressRoute の共存', 'expressroute/expressroute-howto-coexist-resource-manager#limits-and-limitations')],
  'v2-nva-ha': [ref('HA ports flow symmetry', 'HA ポートのフロー対称性', 'load-balancer/load-balancer-ha-ports-overview#flow-symmetry'),
    ref('Route Server overview', 'Route Server の概要', 'route-server/overview#how-azure-route-server-works')],
  'v2-segmentation': [ref('Association and propagation', '関連付けと伝達', 'virtual-wan/about-virtual-hub-routing#concepts'),
    ref('Red/Blue isolation across hubs', 'ハブ間の Red/Blue 分離', 'virtual-wan/scenario-isolate-vnets-custom#design'),
    ref('Isolated VNets and shared services', '分離 VNet と共有サービス', 'virtual-wan/scenario-shared-services-vnet#design')],
  'v2-handover': [ref('Hub route propagation', 'ハブ ルートの伝達', 'virtual-wan/about-virtual-hub-routing#propagation'),
    ref('Route selection and troubleshooting', 'ルート選択とトラブルシューティング', 'virtual-network/virtual-networks-udr-overview#how-azure-selects-routes-for-traffic-routing')],
}

function hybridChapters() {
{
  const id = 'v2-static-vpn', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  chapter(id, l('C05 · A warehouse joins by static VPN', 'C05 · 倉庫を静的 VPN で接続'),
    l('Configure static S2S prefixes and explicitly share a VPN gateway.', '静的 S2S プレフィックスを設定し、VPN ゲートウェイを明示的に共有します。'),
    l('Reset to the classic comparison to isolate hybrid connectivity: familiar Azure services and Operations, an unconnected tenant, VPN VNG in GatewaySubnet, and Warehouse 172.22.0.0/24 at a modeled edge. Firewall steering is intentionally absent. The tunnel is disabled, its prepared static prefix is incorrect, and Application does not yet use the remote gateway. BGP remains off on this connection.',
      'ハイブリッド接続に集中するため通常ハブ比較へ切り替えます。元の Azure サービスと Operations、未接続テナント、GatewaySubnet の VPN VNG、モデル化されたエッジの Warehouse 172.22.0.0/24 があります。ファイアウォール誘導は意図的に省略します。トンネルは無効で静的プレフィックスは誤っており、Application はリモート ゲートウェイを未使用です。この接続の BGP は無効のままです。'), [
      t('roles', 15, l('Map the hybrid roles', 'ハイブリッドの役割を整理'),
        l('Locate Warehouse VPN gateway in GatewaySubnet and the Warehouse edge. Distinguish the Azure gateway’s subnet from the routing information needed to reach the remote site.', 'GatewaySubnet の Warehouse VPN gateway と Warehouse エッジを確認し、Azure ゲートウェイのサブネットとリモート サイトへ到達するためのルーティング情報を区別してください。'),
        l('The Azure VPN gateway terminates the Azure side; remote-site prefixes describe Warehouse destinations, not GatewaySubnet. In Azure, a Local Network Gateway describes the remote site and its prefixes. This lab represents that routing information on the modeled VPN connection, not a complete Local Network Gateway provisioning workflow.', 'Azure VPN ゲートウェイが Azure 側を終端し、リモート サイトのプレフィックスは GatewaySubnet ではなく Warehouse の宛先を表します。Azure では Local Network Gateway がリモート サイトとそのプレフィックスを記述します。このラボではモデル化された VPN 接続でそのルーティング情報を表し、Local Network Gateway の完全なプロビジョニング手順ではありません。'),
        quiz(l('Does GatewaySubnet need to include Warehouse’s 172.22.0.0/24 to route VPN traffic?', 'VPN トラフィックをルーティングするために、GatewaySubnet は Warehouse の 172.22.0.0/24 を含む必要がありますか？'),
          l('No. Declare the remote-site prefix for VPN routing; GatewaySubnet holds Azure gateway addresses.', 'いいえ。VPN ルーティングにはリモート サイトのプレフィックスを宣言し、GatewaySubnet は Azure ゲートウェイのアドレスを持ちます。'),
          l('Yes. Add the remote-site prefix to GatewaySubnet; a gateway subnet must contain the VPN destinations.', 'はい。リモート サイトのプレフィックスを GatewaySubnet に追加します。ゲートウェイ サブネットは VPN の宛先を含む必要があります。'),
          l('Remote-site routing prefixes and Azure gateway placement describe different address spaces.', 'リモート サイトのルーティング プレフィックスと Azure ゲートウェイ配置は、異なるアドレス空間を表します。'), l('GatewaySubnet contains the Azure gateway, not the remote network. Configure remote-site routing instead of expanding the gateway subnet.', 'GatewaySubnet はリモート ネットワークではなく Azure ゲートウェイを含みます。ゲートウェイ サブネットを拡張するのではなく、リモート サイトのルーティングを設定します。'), { id: 'choice-b', position: 'second' }),
        [network('hybrid-hub'), connection('vpn-connection', 'warehouse-vpn')]),
      t('prefix', 25, l('Declare the static Warehouse prefix', '静的 Warehouse プレフィックスを宣言'),
        l('In Warehouse site-to-site VPN, replace 172.22.99.0/24 with 172.22.0.0/24 in Remote static VPN prefixes (BGP disabled). This declares remote routes, not BGP advertisements. Keep Enabled and BGP enabled unchecked for this step.',
          'Warehouse site-to-site VPN の「リモートの静的 VPN プレフィックス（BGP 無効時）」で 172.22.99.0/24 を 172.22.0.0/24 に置き換えます。これは BGP 広告ではなくリモート ルートの宣言です。この段階では「有効」と「BGP 有効」のチェックを外したままにしてください。'),
        l('The remote route declaration now matches the original Warehouse destination. Static VPN prefixes are connection-level remote routing information, not subnet UDRs.', 'リモート ルート宣言が元の Warehouse 宛先に一致します。静的 VPN プレフィックスは接続レベルのリモート情報であり、サブネット UDR ではありません。'),
        configured(id, vpn({ staticPrefixes: ['172.22.0.0/24'], enabled: false, bgpEnabled: false })), [connection('vpn-connection', 'warehouse-vpn')]),
      t('enable', 25, l('Enable static S2S connectivity', '静的 S2S 接続を有効化'),
        l('Enable the original Warehouse site-to-site VPN connection. Do not enable BGP or add a subnet UDR.', '元の Warehouse site-to-site VPN 接続を有効にします。BGP を有効にしたりサブネット UDR を追加したりしないでください。'),
        l('The modeled static connection is available to the hub gateway. Application still needs the explicit shared-gateway setting before inspecting its remote workload route.', 'モデル化された静的接続がハブ ゲートウェイで利用可能になりました。Application のリモート ワークロード ルート確認前に、共有ゲートウェイ設定が必要です。'),
        configured(id, vpn({ staticPrefixes: ['172.22.0.0/24'], enabled: true, bgpEnabled: false })), [connection('vpn-connection', 'warehouse-vpn')]),
      t('share-gateway', 25, l('Use the shared hub gateway', '共有ハブ ゲートウェイを使用'),
        l('The hub side already allows gateway transit. Enable Application’s use of the hub’s remote VPN gateway on the existing peering, without changing the tenant or direct Partner connection.', 'ハブ側のゲートウェイ転送は許可済みです。テナントや Partner 直接接続を変えず、既存ピアリングの Application 側でハブのリモート VPN ゲートウェイの使用を有効にしてください。'),
        l('Gateway transit and spoke use of the remote gateway are separate directional settings. Application now has the specific Warehouse static route and an independently modeled reply.', 'ゲートウェイ転送とスポークのリモート ゲートウェイ使用は別の方向設定です。Application に Warehouse の静的ルートと独立した応答が成立します。'),
        configured(id, { vnetPeerings: [{ id: 'peer-hybrid-hub-app', aToB: { allowGatewayTransit: true }, bToA: { useRemoteGateways: true } }] }, curriculumV2Requirements[id]),
        [g('peering.configure', { peeringId: 'peer-hybrid-hub-app' }, 'Open the original Application–hub peering settings.', '元の Application–ハブ ピアリング設定を開きます。')]),
      t('inspect-static', 10, l('Inspect the workload’s static VPN route', 'ワークロードの静的 VPN ルートを確認'),
        l('Now inspect subnet Workload in VNet Application for 172.22.0.0/24. Identify the VPN gateway next hop and static connection origin, then review Application–Warehouse and its reply.', 'VNet Application の Workload サブネットで 172.22.0.0/24 を確認してください。VPN ゲートウェイの次ホップと静的接続の起点を識別し、Application–Warehouse と応答を確認します。'),
        l('The VPN gateway is the next hop for the declared static prefix. BGP remains off: gateway reachability does not mean this route was learned through BGP.', '宣言した静的プレフィックスの次ホップは VPN ゲートウェイです。BGP は無効のままで、ゲートウェイへの到達性は BGP によるルート学習を意味しません。'),
        inspect('app', 'app-work', '172.22.0.0/24'), [routes('app', 'app-work', '172.22.0.0/24')]),
      t('checkpoint', 15, l('Explain static routing and replies', '静的ルーティングと応答を説明'),
        l('Explain why the Azure remote prefix and the independently prepared on-premises return path are both required.', 'Azure 側のリモート プレフィックスと、別に準備されたオンプレミス応答経路の両方が必要な理由を説明してください。'),
        l('The connection supplies static remote prefixes to Azure; Warehouse’s modeled connection supplies its Azure return context. Real on-premises route installation, IPsec selectors and tunnel establishment are not provisioned or measured here.', '接続が Azure へ静的リモート プレフィックスを提供し、Warehouse のモデル化された接続が Azure への応答コンテキストを提供します。実オンプレミスのルート導入、IPsec セレクター、トンネル確立はここでは実行・測定していません。'),
        quiz(l('What completes request and reply routing in this static VPN design?', 'この静的 VPN 設計で、要求と応答の両方のルーティングに必要なものは？'),
          l('Azure declares Warehouse’s /24; Warehouse also needs a return route for Application’s /16.', 'Azure に Warehouse の /24 を設定し、Warehouse にも Application の /16 への応答ルートが必要です。'),
          l('Azure declares Warehouse’s /24; that declaration also installs Warehouse’s return route for Application’s /16.', 'Azure に Warehouse の /24 を設定すると、Warehouse に Application の /16 への応答ルートも導入されます。'),
          l('Each side’s routing role remains independent.', '各側のルーティングの役割は独立しています。'), l('Declaring Warehouse’s prefix on the Azure connection does not install Application’s return route at Warehouse.', 'Azure 接続で Warehouse のプレフィックスを宣言しても、Warehouse に Application への応答ルートが設定されるわけではありません。'), { id: 'choice-a', position: 'first' })),
    ])
}

{
  const id = 'v2-bgp', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  const propagation = configured(id, { udrTables: [{ id: 'workload-routes', disableBgpRoutePropagation: false, routes: [] }],
    vnets: [{ id: 'app', subnets: [{ id: 'app-work', prefix: '10.21.1.0/24', routeTableId: 'workload-routes' }] }] }, curriculumV2Requirements[id])
  chapter(id, l('C06 · Learn routes, then publish them', 'C06 · ルートを学習して公開'),
    l('Separate BGP prefix learning at the VPN gateway from workload propagation.', 'VPN ゲートウェイの BGP プレフィックス学習とワークロード伝達を区別します。'),
    l('Continue the classic VPN snapshot with the active tunnel, gateway sharing and original Warehouse prefix. Warehouse also has 172.22.1.0/24. Gateway BGP capability and ASN 65515 are prepared; connection BGP is off. Application’s Workload subnet has the empty Application route publication table. BGP exchanges reachable prefixes between neighbors identified by autonomous-system numbers. A subnet route table can suppress propagation independently of gateway learning: compare the two layers rather than assuming an enabled exchange reaches the workload.',
      '通常 VPN 構成で有効トンネル、ゲートウェイ共有、元の Warehouse プレフィックスを維持します。Warehouse には 172.22.1.0/24 もあります。ゲートウェイの BGP 能力と ASN 65515 は準備済みですが、接続 BGP は無効です。Application の Workload サブネットには空の Application route publication テーブルがあります。BGP は自律システム番号で識別する隣接間で到達プレフィックスを交換します。サブネット テーブルはゲートウェイの学習とは別に伝達を抑制できるため、有効な交換がワークロードへ届くと決めつけず、両階層を比較してください。'), [
      t('enable-bgp', 25, l('Enable prefix exchange', 'プレフィックス交換を有効化'),
        l('Enable BGP on the original active Warehouse site-to-site VPN connection. Gateway capability is already prepared; do not remove Application route publication or change its propagation yet.', '元の有効な Warehouse site-to-site VPN 接続で BGP を有効にします。ゲートウェイ能力は準備済みです。Application route publication の削除や伝達の変更はまだ行わないでください。'),
        l('The configured gateway can now learn Warehouse’s advertised prefixes. An enabled exchange does not guarantee every subnet publishes those learned routes.', '設定済みゲートウェイが Warehouse の広告プレフィックスを学習できます。交換を有効にしても、すべてのサブネットに学習ルートが公開される保証はありません。'),
        configured(id, { ...vpn({ enabled: true, bgpEnabled: true }),
          vnets: [{ id: 'hybrid-hub', gateways: [{ id: 'vpn-gateway', enabled: true, bgpEnabled: true }] }] }), [connection('vpn-connection', 'warehouse-vpn')]),
      t('inspect-gateway', 10, l('Inspect gateway learning', 'ゲートウェイの学習を確認'),
        l('Inspect Warehouse VPN gateway’s native routes for new Warehouse 172.22.1.0/24 in Classic hybrid gateway hub. Do not substitute Application’s Workload subnet table.', 'Classic hybrid gateway hub の Warehouse VPN gateway のネイティブ ルートで、新しい Warehouse 172.22.1.0/24 を確認してください。Application の Workload サブネット テーブルで代用しないでください。'),
        l('You inspected the gateway’s learned route context. This establishes where the new prefix was received, not whether the workload route table uses it.', 'ゲートウェイの学習ルート コンテキストを確認しました。新しいプレフィックスの受信位置を示しますが、ワークロード テーブルが使用するかは別です。'),
        control({ vnetId: 'hybrid-hub', gatewayId: 'vpn-gateway', prefix: '172.22.1.0/24' }), [gatewayRoutes('vpn-gateway', '172.22.1.0/24')]),
      t('inspect-workload', 10, l('Compare workload route publication', 'ワークロードのルート公開を比較'),
        l('Before changing the table, open Checks and inspect the gateway-route suppression indication for subnet Workload in VNet Application. Read the named route table and missing 172.22.1.0/24 condition: this informational indication can be intentional isolation, but Warehouse service is required here. Then inspect Workload effective routes for 172.22.1.0/24 and compare with gateway learning. Inspecting another finding or only opening Checks does not count.',
          'テーブル変更前に Checks を開き、VNet Application の Workload サブネットのゲートウェイ ルート抑制の指摘でテーブル名と 172.22.1.0/24 の不足を読みます。この情報表示は意図的な分離の場合もありますが、今回は Warehouse サービスが必要です。次に Workload 実効ルートの 172.22.1.0/24 とゲートウェイ学習を比較します。他の指摘や Checks を開くだけでは完了しません。'),
        l('You inspected the independent workload lookup. Absence of the learned prefix here can coexist with successful gateway learning.', '独立したワークロード ルックアップを確認しました。ここに学習プレフィックスがなくても、ゲートウェイでは学習済みの場合があります。'),
        { kind: 'routes.inspected', params: { vnetId: 'app', subnetId: 'app-work', prefix: '172.22.1.0/24',
          failures: [], diagnostic: { findingId: 'bgp-suppressed:app-work', state: 'present' } } },
        [routes('app', 'app-work', '172.22.1.0/24'), diagnosticGuide()]),
      t('diagnose', 35, l('Diagnose the publication boundary', '公開境界を診断'),
        l('Use the gateway and workload observations to decide whether the new prefix was not learned or was not propagated to the workload.', 'ゲートウェイとワークロードの観測を使い、新しいプレフィックスが未学習なのか、ワークロードへ未伝達なのか判断してください。'),
        l('Gateway learning and workload BGP propagation are different stages. The active tunnel and gateway exchange do not override an explicit workload propagation suppression.', 'ゲートウェイ学習とワークロード BGP 伝達は異なる段階です。有効トンネルやゲートウェイ交換は、明示的なワークロード伝達抑制を上書きしません。'),
        quiz(l('Where does the observed route stop?', '観測したルートはどこで止まっていますか？'),
          l('The gateway learned 172.22.1.0/24, but the workload table suppresses BGP propagation.', 'ゲートウェイは 172.22.1.0/24 を学習しましたが、ワークロード テーブルが BGP 伝達を抑制しています。'),
          l('The gateway has not learned 172.22.1.0/24, so the workload table is waiting for its advertisement.', 'ゲートウェイが 172.22.1.0/24 を未学習のため、ワークロード テーブルはその広告を待っています。'),
          l('The two inspected contexts isolate the publication boundary.', '確認した 2 つのコンテキストから公開境界を特定できます。'), l('The gateway table already contains the Warehouse prefix. Its absence in Workload points to subnet publication, not failed gateway learning.', 'ゲートウェイ テーブルには Warehouse のプレフィックスがあります。Workload にないことは、ゲートウェイ学習失敗ではなくサブネットへの公開を示します。'), { id: 'choice-b', position: 'first' })),
      t('propagate', 25, l('Publish learned routes to the workload', '学習ルートをワークロードへ公開'),
        l('In VNet Application, edit Application route publication on subnet Workload. Clear Disable Gateway routes (GWroutes:OFF), keeping the empty route list and subnet association. Reopen Checks and observe that exact subnet’s gateway-route suppression indication clear; leave other findings visible. The task requires the earlier finding inspection, this native repair and fresh clearance, plus original/new Warehouse, Operations and tenant routing. After reloading repaired practice, explicitly replay/restart this chapter to collect the cause again; the starter never loads automatically.',
          'VNet Application の Workload サブネットにある Application route publication を編集し、Disable Gateway routes (GWroutes:OFF) を解除します。空のルート一覧と関連付けは維持します。Checks を再度開き、このサブネットのゲートウェイ ルート抑制の指摘の解消を確認します。他の指摘は隠しません。前の指摘確認、ネイティブ修復、新たな解消確認、および元・新 Warehouse、Operations、テナントのルーティングが必要です。修復済み練習を再読込した場合は章を明示的に再演習・再開始し、原因を再確認します。開始構成は自動で読み込みません。'),
        l('Both advertised Warehouse prefixes now reach the workload routing context. The same original service pair and the added service have independent request/reply evidence.', '広告された両 Warehouse プレフィックスがワークロード コンテキストへ届きます。元のサービス間と追加サービスの要求/応答をそれぞれ確認しました。'),
        { ...propagation, params: { ...propagation.params,
            failures: [], diagnostic: { findingId: 'bgp-suppressed:app-work', state: 'cleared' } } },
        [policy('app', 'workload-routes'), diagnosticGuide()]),
      t('checkpoint', 15, l('Explain static-to-dynamic transfer', '静的から動的への変化を説明'),
        l('Compare this BGP-learned VPN routing with the earlier static Warehouse VPN, and explain why forward learning alone is insufficient evidence for a conversation.', '今回の BGP で学習した VPN ルートと、前の静的 Warehouse VPN の違いを比較し、要求側の学習だけでは通信の証明に不十分な理由を説明してください。'),
        l('BGP replaces manual remote-prefix publication with neighbor advertisements. Workload propagation still matters, and independently evaluated Warehouse replies—not tunnel enablement alone—support the paired routing result. Timers and live convergence are not assessed.', 'BGP は手動リモート プレフィックス公開を隣接広告に置き換えます。ワークロード伝達も必要です。有効トンネルだけでなく、独立評価した Warehouse 応答が両方向の結果を支えます。タイマーや実収束は評価していません。'),
        quiz(l('What proves the new dynamic routing objective?', '新しい動的ルーティング目標を裏付けるものは？'),
          l('Gateway learning and workload propagation are verified, along with Warehouse’s independent reply.', 'ゲートウェイ学習とワークロード伝達に加え、Warehouse の独立した応答も確認されています。'),
          l('Gateway learning and an active VPN are verified, so that evidence also establishes Warehouse’s reply.', 'ゲートウェイ学習と有効な VPN が確認されたため、その証拠で Warehouse の応答も確認されています。'),
          l('Each routing boundary needs its own evidence.', '各ルーティング境界に独自の証拠が必要です。'), l('Gateway learning and an active VPN do not establish Warehouse’s independent reply route.', 'ゲートウェイ学習と有効な VPN だけでは、Warehouse の独立した応答ルートを確認したことにはなりません。'), { id: 'choice-a', position: 'second' })),
    ])
}

{
  const id = 'v2-expressroute', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  chapter(id, l('C07 · Walk an ExpressRoute prefix', 'C07 · ExpressRoute プレフィックスを追跡'),
    l('Distinguish circuit, private peering, location, MSEE evidence and Azure gateway.', '回線、プライベート ピアリング、拠点、MSEE 証拠、Azure ゲートウェイを区別します。'),
    l('Retain the Azure/warehouse addresses and gateway sharing in a classic ER comparison. A prepared ER gateway replaces the VPN transport; original Warehouse and Azure attachments at Amsterdam start disabled. In Azure, the provider must provision the circuit before a VNet is linked: serviceProviderProvisioningState must be Provisioned, with the circuit Enabled and Azure private peering configured. Provider provisioning is assumed complete here, not simulated. We bring up Warehouse private peering first, then connect the Azure gateway. This exercise uses a non-Metro circuit; its dual MSEEs are conceptual. The native location view aggregates the modeled private-peering paths and does not expose two routers or physical BGP sessions.',
      '通常 ER 比較で Azure/倉庫アドレスとゲートウェイ共有を維持します。準備済み ER ゲートウェイが VPN を置き換え、Amsterdam の元の Warehouse/Azure 接続は無効から開始します。Azure で VNet を接続する前に、プロバイダーによる回線のプロビジョニングが必要です。serviceProviderProvisioningState が Provisioned、回線が Enabled で、Azure プライベート ピアリングが構成済みであることを確認します。ここではプロバイダーのプロビジョニングは完了済みと仮定し、シミュレートしません。先に Warehouse のプライベート ピアリングを有効にし、次に Azure ゲートウェイを接続します。この演習では非 Metro 回線を使用し、その二重 MSEE は概念として扱います。ネイティブ拠点ビューはモデル化されたプライベート ピアリングを集約し、2 台のルーターや物理 BGP セッションは表示しません。'), [
      t('architecture', 15, l('Map the ExpressRoute architecture', 'ExpressRoute 構成を整理'),
        l('Identify the service circuit/private peering, Amsterdam peering location, MSEE boundary, Azure ExpressRoute gateway and its VNet attachment. Distinguish the location from Sweden Central.', 'サービス回線/プライベート ピアリング、Amsterdam 拠点、MSEE 境界、Azure ExpressRoute gateway、VNet 接続を識別し、拠点と Sweden Central を区別してください。'),
        l('The circuit carries connectivity via a provider/peering location; private peering exchanges private prefixes; the ER gateway connects the Azure VNet. A peering location is not the application’s Azure region.', '回線はプロバイダー/ピアリング拠点経由の接続、プライベート ピアリングはプライベート プレフィックス交換、ER ゲートウェイは Azure VNet 接続を担います。ピアリング拠点はアプリの Azure リージョンではありません。'),
        quiz(l('How do the Amsterdam peering location and Azure ExpressRoute gateway differ?', 'Amsterdam のピアリング拠点と Azure ExpressRoute ゲートウェイは、役割がどう異なりますか？'),
          l('Amsterdam hosts private peering; the Azure gateway connects the VNet to that peering.', 'Amsterdam はプライベート ピアリングの拠点で、Azure ゲートウェイが VNet をそのピアリングへ接続します。'),
          l('Amsterdam connects the VNet directly to the circuit; the Azure gateway serves the Warehouse edge.', 'Amsterdam が VNet を回線へ直接接続し、Azure ゲートウェイは Warehouse エッジ側を接続します。'),
          l('These are different ownership and routing boundaries.', 'それぞれ所有とルーティングの境界が異なります。'), l('The Azure gateway attaches the VNet, not the Warehouse edge. Private peering connects the on-premises side at the MSEE/location boundary.', 'Azure ゲートウェイは Warehouse エッジではなく VNet を接続します。プライベート ピアリングが MSEE/拠点境界でオンプレミス側を接続します。'), { id: 'choice-b', position: 'first' }),
        [network('hybrid-hub'), erRoutes('location-a', '172.22.0.0/24')]),
      t('attach-warehouse', 25, l('Connect Warehouse at the original ER location', '元の ER 拠点で Warehouse を接続'),
        l('Click Warehouse private peering Amsterdam (aggregate) between Warehouse edge and Amsterdam, then select Enabled. Leave Azure gateway attachment Amsterdam disabled. Prepare the on-premises private-peering side before connecting the Azure VNet. The circuit must already be provider-provisioned (serviceProviderProvisioningState: Provisioned); that prerequisite is assumed, not performed by enabling this connection.',
          'Warehouse edge と Amsterdam の間の Warehouse private peering Amsterdam (aggregate) で「有効」を選択します。Azure gateway attachment Amsterdam は無効のままにし、Azure VNet 接続前にオンプレミス側を準備します。プロバイダーのプロビジョニング完了（serviceProviderProvisioningState: Provisioned）は前提であり、この接続の有効化で実行されません。'),
        l('Warehouse is now connected at the original Amsterdam peering location. In Azure, provider provisioning (Provisioned) and configured Azure private peering precede linking the VNet; enabling this modeled attachment does not perform that provisioning. Next, connect the Azure ExpressRoute gateway. One attachment alone is not an end-to-end route.',
          'Warehouse が元の Amsterdam ピアリング拠点に接続されました。Azure では、プロバイダーのプロビジョニング（Provisioned）と Azure プライベート ピアリングの構成が VNet 接続の前提です。このモデルの接続の有効化でプロビジョニングは行いません。次に Azure ExpressRoute ゲートウェイを接続します。一方だけではエンドツーエンドのルートになりません。'),
        configured(id, erLink('warehouse-er-a', true)), [connection('er-link', 'warehouse-er-a')]),
      t('attach-azure', 25, l('Connect the original ER gateway', '元の ER ゲートウェイを接続'),
        l('Enable Azure gateway attachment Amsterdam to link Classic hybrid gateway hub through its ExpressRoute gateway. Keep Warehouse private peering Amsterdam (aggregate) enabled and retain endpoint ownership. In Azure, verify provider provisioning is Provisioned and private peering is configured first; provider provisioning is assumed complete here.',
          'Azure gateway attachment Amsterdam を有効にし、Classic hybrid gateway hub を ExpressRoute ゲートウェイ経由で接続します。Warehouse private peering Amsterdam (aggregate) とエンドポイント所有は維持します。Azure では先にプロバイダーの状態 Provisioned とプライベート ピアリング構成を確認します。今回はプロビジョニング完了を前提とします。'),
        l('Both original attachments are available. Native routing can now carry the Warehouse prefix to Azure and the Azure prefix back toward Warehouse.', '両方の元の接続が利用可能になりました。ネイティブ ルーティングが Warehouse プレフィックスを Azure へ、Azure プレフィックスを Warehouse 側へ運べます。'),
        configured(id, { erLinks: [{ id: 'warehouse-er-a', enabled: true }, { id: 'azure-er-a', enabled: true }] }, curriculumV2Requirements[id]), [connection('er-link', 'azure-er-a')]),
      t('inspect-msee-remote', 10, l('Inspect aggregate peering-location routes', '集約されたピアリング拠点ルートを確認'),
        l('Inspect Amsterdam’s native ER routes for Warehouse 172.22.0.0/24. Identify the on-premises attachment that supplies it.', 'Amsterdam のネイティブ ER ルートで Warehouse 172.22.0.0/24 を確認し、供給元のオンプレミス接続を識別してください。'),
        l('You inspected the modeled MSEE/location prefix boundary. This aggregate evidence cannot be split into invented primary and secondary MSEE observations.', 'モデル化された MSEE/拠点のプレフィックス境界を確認しました。この集約証拠を架空の主系/副系 MSEE 観測に分割することはできません。'),
        control({ locationId: 'location-a', prefix: '172.22.0.0/24' }), [erRoutes('location-a', '172.22.0.0/24')]),
      t('inspect-gateway', 10, l('Compare the ER gateway’s learned route', 'ER ゲートウェイの学習ルートを比較'),
        l('Inspect ExpressRoute gateway in VNet Classic hybrid gateway hub for that same Warehouse /24. Compare gateway next-hop ownership with the location evidence.', '同じ Warehouse /24 を VNet Classic hybrid gateway hub の ExpressRoute gateway で確認し、ゲートウェイの次ホップ所有と拠点の証拠を比較してください。'),
        l('You inspected a different control-plane scope. The gateway’s Azure attachment and the location’s on-premises attachment play different roles in the route walk.', '異なる制御プレーン対象を確認しました。ゲートウェイの Azure 接続と拠点のオンプレミス接続は、ルート追跡で別の役割を持ちます。'),
        control({ vnetId: 'hybrid-hub', gatewayId: 'er-gateway', prefix: '172.22.0.0/24' }), [gatewayRoutes('er-gateway', '172.22.0.0/24')]),
      t('inspect-msee-azure', 10, l('Inspect Azure export and independent reply', 'Azure のエクスポートと独立応答を確認'),
        l('Inspect Amsterdam for Application 10.21.0.0/16, then review the original Warehouse conversation’s independently evaluated reply.', 'Amsterdam の Application 10.21.0.0/16 を確認し、元の Warehouse 通信の独立評価した応答を確認してください。'),
        l('You inspected Azure’s exported prefix at the location boundary. The separately modeled reverse path, rather than a forward row alone, supports the paired routing result.', '拠点境界で Azure のエクスポート プレフィックスを確認しました。要求の行だけでなく、別にモデル化した逆方向経路が両方向の結果を支えます。'),
        control({ locationId: 'location-a', prefix: '10.21.0.0/16' }), [erRoutes('location-a', '10.21.0.0/16')]),
      t('checkpoint', 15, l('Distinguish non-Metro and Metro redundancy', '非 Metro と Metro の冗長性を区別'),
        l('This exercise uses a non-Metro ExpressRoute circuit at one peering location. Distinguish its redundant MSEE connections from location redundancy. ExpressRoute Metro is different: one Metro circuit spans two distinct peering locations within the same metropolitan area. Metro is not modeled here. Use the aggregate view without claiming separate observations of both MSEEs.',
          'この演習では 1 つのピアリング拠点の非 Metro ExpressRoute 回線を使用します。その冗長 MSEE 接続と拠点の冗長性を区別してください。ExpressRoute Metro は異なり、1 本の Metro 回線が同じ都市圏内の異なる 2 つのピアリング拠点にまたがります。ここでは Metro はモデル化していません。集約ビューを使い、両 MSEE を個別に観測したとは主張しないでください。'),
        l('The non-Metro circuit in this exercise has redundant MSEE connections within one peering location, not protection against loss of that entire location. ExpressRoute Metro can provide two-location redundancy within one circuit in the same metropolitan area; circuit count alone does not establish location redundancy. Here, per-MSEE sessions and link failure behavior are not separately modeled.',
          'この演習の非 Metro 回線は、1 つのピアリング拠点内で冗長 MSEE 接続を持ちますが、拠点全体の喪失には備えられません。ExpressRoute Metro は同じ都市圏内の 2 拠点の冗長性を 1 本の回線で提供できます。回線数だけで拠点の冗長性は判断できません。ここでは MSEE 別のセッションやリンク障害動作は個別にモデル化していません。'),
        quiz(l('For the non-Metro circuit in this exercise, what does its redundant MSEE connectivity provide?', 'この演習の非 Metro 回線では、冗長 MSEE 接続が何を提供しますか？'),
          l('Redundant MSEE connections within its one peering location, not protection against loss of that whole location.',
            '1 つのピアリング拠点内の冗長 MSEE 接続です。その拠点全体の喪失には備えられません。'),
          l('Connections across two distinct peering locations, protecting against loss of either location.',
            '異なる 2 つのピアリング拠点にまたがる接続で、どちらかの拠点全体の喪失に備えます。'),
          l('Correct for this non-Metro circuit. ExpressRoute Metro instead spans two peering locations within one metropolitan area using one circuit.',
            'この非 Metro 回線では正解です。一方、ExpressRoute Metro は 1 本の回線で同じ都市圏の 2 つのピアリング拠点にまたがります。'),
          l('That describes ExpressRoute Metro, not the non-Metro circuit used here. The native view in this exercise is one aggregate location.',
            'それは ExpressRoute Metro の説明であり、この演習の非 Metro 回線とは異なります。この演習のネイティブ ビューは 1 つの集約拠点です。'), { id: 'choice-a', position: 'first' })),
    ])
}

{
  const id = 'v2-er-locations', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  chapter(id, l('C08 · A second peering location', 'C08 · 2 つ目のピアリング拠点'),
    l('Simulate Amsterdam’s location failure and prove surviving routing via London without changing baseline attachments.', '基準構成の接続を変えず、Amsterdam の拠点障害と London の残存ルーティングを確認します。'),
    l('Amsterdam works. London has an enabled Azure attachment and a disabled Warehouse attachment. Complete London, then use the native session-only Amsterdam failure and restore controls. Leave all saved ER attachments enabled. A location failure differs from withdrawing one attachment. The original conversation is Application Workload 10.21.1.10 ↔ Warehouse 172.22.0.10. This models steady-state routing, not physical facilities, convergence time or session continuity. Metro can provide two-location redundancy within one circuit; two circuits are not universally required.',
      'Amsterdam は正常で、London は Azure 接続が有効、Warehouse 接続が無効です。London を完成させ、ネイティブのセッション限定 Amsterdam 障害・復旧操作を使用します。保存済み ER 接続はすべて有効のままにします。拠点障害と単一接続の撤回は異なります。元の通信は Application Workload 10.21.1.10 ↔ Warehouse 172.22.0.10 です。定常ルーティングをモデル化し、実施設、収束時間、セッション継続は測定しません。Metro は 1 回線で 2 拠点冗長性を提供でき、2 回線が常に必要なわけではありません。'), [
      t('attach-location-b', 25, l('Complete the second location path', '2 つ目の拠点経路を完成'),
        l('Enable Warehouse private peering London (aggregate), leaving both Amsterdam attachments enabled.', 'Amsterdam の両接続を有効のまま、Warehouse private peering London (aggregate) を有効にしてください。'),
        l('Both locations now have the original Azure and Warehouse attachment roles. A second location needs both sides; an Azure-only connection is not a usable Warehouse path.', '両拠点に元の Azure/Warehouse 接続役割が揃いました。2 拠点目も両側が必要で、Azure 側だけでは Warehouse 経路として使えません。'),
        noFailure(configured(id, { erLinks: [{ id: 'warehouse-er-b', enabled: true }, { id: 'azure-er-b', enabled: true },
          { id: 'warehouse-er-a', enabled: true }, { id: 'azure-er-a', enabled: true }] }, curriculumV2Requirements[id])), [connection('er-link', 'warehouse-er-b')]),
      t('inspect-candidates', 10, l('Compare eligible location routes', '候補拠点ルートを比較'),
        l('Inspect ExpressRoute gateway’s Warehouse /24 candidates and compare Amsterdam/London ownership before simulating failure.', '障害をシミュレートする前に、ExpressRoute gateway の Warehouse /24 候補と Amsterdam/London の所有を比較してください。'),
        l('You inspected the distinct modeled location candidates. Their presence does not establish provider diversity, spare bandwidth or physical facility independence.', '異なるモデル化拠点候補を確認しました。候補の存在だけではプロバイダー多様性、予備帯域、物理施設の独立性を証明できません。'),
        control({ vnetId: 'hybrid-hub', gatewayId: 'er-gateway', prefix: '172.22.0.0/24', failures: [] }), [gatewayRoutes('er-gateway', '172.22.0.0/24')]),
      t('withdraw-warehouse-a', 25, l('Fail Amsterdam and trace London', 'Amsterdam を停止し London を追跡'),
        l('Right-click Amsterdam (or focus it and press Shift+F10), then choose Simulate failure of ER location Amsterdam. Do not disable attachments. Open the native path explorer for Application Workload → Warehouse 172.22.0.0/24, set source IP 10.21.1.10 and destination IP 172.22.0.10, then Trace Flow. Read Forward and Return through London. Keep Amsterdam failed.',
          'Amsterdam を右クリック（またはフォーカスして Shift+F10）し「Simulate failure of ER location Amsterdam」を選びます。接続は無効にしません。Application Workload → Warehouse 172.22.0.0/24 の経路探索で送信元 IP 10.21.1.10、宛先 IP 172.22.0.10 を設定し Trace Flow を実行します。London 経由の往路・復路を読み、Amsterdam は障害状態のままにします。'),
        l('The active failure projection removes Amsterdam from routing while the saved baseline attachments remain enabled. Both fresh path directions qualify the original conversation through London.',
          '有効な障害投影は Amsterdam をルーティングから除外しますが、保存済み接続は有効のままです。新しい両方向の経路で London 経由の元の通信を確認しました。'),
        outage(id), [failureGuide(), pathGuide()]),
      t('withdraw-azure-a', 25, l('Inspect Warehouse’s independent reply', 'Warehouse の独立した応答を確認'),
        l('With only Amsterdam failed, inspect Warehouse edge’s native routes for Application 10.21.0.0/16. Identify London as the return route’s location. Leave every baseline attachment enabled.',
          'Amsterdam のみを障害状態にし、Warehouse edge のネイティブ ルートで Application 10.21.0.0/16 を確認します。復路の拠点 London を識別し、基準構成の接続はすべて有効のままにします。'),
        l('Warehouse’s return lookup is independent of Azure’s forward selection. It remains usable in the same Amsterdam outage snapshot.',
          'Warehouse の復路ルックアップは Azure の往路選択とは独立し、同じ Amsterdam 障害状態で使用できます。'),
        { kind: 'control-routes.inspected', params: { siteId: 'warehouse', prefix: '10.21.0.0/16', failures: amsterdamFailure,
          requirements: curriculumV2Requirements[id], baseline: outage(id).params.expected } },
        [g('site-routes.open', { siteId: 'warehouse', prefix: '10.21.0.0/16' }, 'Inspect Warehouse edge’s return route.', 'Warehouse edge の復路ルートを確認します。')]),
      t('inspect-survivor', 10, l('Inspect the surviving London export', '残存する London エクスポートを確認'),
        l('Keep only Amsterdam failed. Inspect London for Warehouse 172.22.0.0/24. After this task, explicitly choose Restore ER location Amsterdam in Amsterdam’s context menu or the failure panel before continuing. Reload loses the session-only outage: reapply it and collect new evidence for unfinished tasks.',
          'Amsterdam のみを障害状態にし、London の Warehouse 172.22.0.0/24 を確認します。このタスク後、続行前に Amsterdam のメニューまたは障害パネルで「Restore ER location Amsterdam」を明示的に選びます。再読込でセッション限定障害は失われるため、未完了タスクでは障害を再適用して新たな証拠を収集します。'),
        l('You inspected the surviving London location route. Automatic checks also confirm the original two-way communication through the surviving configuration. This is steady-state routing, not elapsed recovery or session continuity.', '残存する London 拠点のルートを確認しました。自動確認では残存構成による元の両方向通信も検証します。定常状態のルーティングであり、回復時間やセッション継続ではありません。'),
        control({ locationId: 'location-b', prefix: '172.22.0.0/24', failures: amsterdamFailure, requirements: curriculumV2Requirements[id],
          baseline: outage(id).params.expected }), [erRoutes('location-b', '172.22.0.0/24'), failureGuide()]),
      t('checkpoint', 15, l('Explain the failure-domain difference', '障害ドメインの違いを説明'),
        l('Explain what the second location adds beyond the circuit’s local dual-MSEE redundancy.', '2 拠点目が回線内の二重 MSEE 冗長性に加えるものを説明してください。'),
        l('London supplies another location path while Amsterdam is unavailable. Metro can provide two locations within one circuit. Provider diversity, capacity and physical failure claims require separate evidence.', 'Amsterdam が利用不可でも London が別拠点の経路を提供します。Metro は 1 回線で 2 拠点を提供できます。プロバイダー多様性、容量、実障害の主張には別の証拠が必要です。'),
        quiz(l('Why does London add a different routing failure boundary?', 'London が異なるルーティング障害境界を追加する理由は？'),
          l('London has end-to-end attachments at another peering location, surviving Amsterdam’s unavailability.', 'London は別のピアリング拠点で両端の接続を持ち、Amsterdam が利用不可でも使用できます。'),
          l('London adds another MSEE connection inside Amsterdam’s peering location, depending on Amsterdam remaining available.', 'London は Amsterdam のピアリング拠点内に MSEE 接続を追加し、Amsterdam の可用性に依存します。'),
          l('Location diversity is not the same as redundant local connections.', '拠点の多様性と局所接続の冗長性は同じではありません。'), l('Amsterdam and London are distinct modeled locations.', 'Amsterdam と London は異なるモデル化拠点です。'), { id: 'choice-b', position: 'second' })),
    ])
}

{
  const id = 'v2-vpn-backup', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  chapter(id, l('C09 · A backup must be usable', 'C09 · 使用可能なバックアップ'),
    l('Assess equal-prefix ER preference and a bidirectionally usable VPN backup.', '同一プレフィックスの ER 優先と両方向に使える VPN バックアップを評価します。'),
    l('Reset to a deliberately smaller one-location ER/VPN transport comparison, not a recommendation to replace the earlier two-location ExpressRoute resilience design. Original Warehouse /24 is identical on both transports. ER works; the prepared BGP VPN backup is disabled. No summarization, prefix-length puzzle or ARS is introduced.',
      '前の 2 拠点 ExpressRoute 回復性設計を置き換える推奨ではなく、意図的に小さい 1 拠点 ER/VPN 比較へ切り替えます。元の Warehouse /24 は両トランスポートで同一です。ER は正常で準備済み BGP VPN バックアップは無効です。要約、プレフィックス長パズル、ARS は導入しません。'), [
      t('enable-backup', 25, l('Ready the original VPN backup', '元の VPN バックアップを準備'),
        l('Enable original Warehouse site-to-site VPN with BGP while preserving both working Amsterdam ER attachments.', '正常な Amsterdam ER の両接続を維持し、元の Warehouse site-to-site VPN を BGP で有効にしてください。'),
        l('Both transports can advertise the same owned remote /24. Preparing backup connectivity does not require withdrawing the primary.', '両トランスポートが同じ所有リモート /24 を広告できます。バックアップ準備のために主系を撤回する必要はありません。'),
        noFailure(configured(id, { ...vpn({ enabled: true, bgpEnabled: true }), erLinks: [{ id: 'warehouse-er-a', enabled: true }, { id: 'azure-er-a', enabled: true }] }, curriculumV2Requirements[id],
          [{ vnetId: 'app', subnetId: 'app-work', prefix: '172.22.0.0/24', nextHopResourceId: 'er-gateway', destinationAddress: '172.22.0.10' }])),
        [connection('vpn-connection', 'warehouse-vpn')]),
      t('inspect-primary', 10, l('Inspect equal-prefix primary selection', '同一プレフィックスの主系選択を確認'),
        l('Inspect subnet Workload in VNet Application for 172.22.0.0/24. Identify ExpressRoute gateway as the selected primary with the VPN ready for that same prefix.', 'VNet Application の Workload サブネットで 172.22.0.0/24 を確認し、同じプレフィックスで VPN が準備済みの状態で、ExpressRoute gateway が主系に選択されることを識別してください。'),
        l('Both transports advertise the same /24, so prefix length does not decide between them. In this classic ER/VPN coexistence configuration without Azure Route Server, the workload prefers ExpressRoute.', '両トランスポートは同じ /24 を広告するため、プレフィックス長では両者を区別できません。Azure Route Server のない今回の通常 ER/VPN 共存構成では、ワークロードは ExpressRoute を優先します。'),
        { kind: 'routes.inspected', params: { vnetId: 'app', subnetId: 'app-work', prefix: '172.22.0.0/24', failures: [],
          expected: outage(id).params.expected, requirements: curriculumV2Requirements[id],
          selectedRoutes: [{ vnetId: 'app', subnetId: 'app-work', prefix: '172.22.0.0/24', nextHopResourceId: 'er-gateway', destinationAddress: '172.22.0.10' }] } },
        [routes('app', 'app-work', '172.22.0.0/24')]),
      t('withdraw-er', 25, l('Fail Amsterdam and trace VPN backup', 'Amsterdam を停止し VPN バックアップを追跡'),
        l('Use Amsterdam’s native context menu (right-click or focus and Shift+F10): Simulate failure of ER location Amsterdam. Leave both saved ER attachments and the prepared BGP VPN enabled. With Application Workload → Warehouse 172.22.0.0/24, source IP 10.21.1.10 and destination IP 172.22.0.10, Trace Flow and read Forward and Return. A single attachment withdrawal is a narrower failure domain, not this location outage.',
          'Amsterdam のネイティブ メニュー（右クリックまたはフォーカスして Shift+F10）で「Simulate failure of ER location Amsterdam」を選びます。保存済み ER の両接続と準備済み BGP VPN は有効のままにします。Application Workload → Warehouse 172.22.0.0/24、送信元 IP 10.21.1.10、宛先 IP 172.22.0.10 で Trace Flow を実行し、往路と復路を読みます。単一接続の撤回は狭い障害ドメインで、この拠点障害とは異なります。'),
        l('The same original /24 selects VPN while Amsterdam is unavailable. Both routing legs are freshly traced under the exact session-only outage; the baseline ER attachments are unchanged.',
          'Amsterdam が利用不可でも元の同じ /24 は VPN を選択します。正確なセッション限定障害下で新しい両経路を追跡し、基準構成の ER 接続は変更していません。'),
        outage(id), [failureGuide(), pathGuide()]),
      t('inspect-backup', 10, l('Inspect VPN selection and reply', 'VPN 選択と応答を確認'),
        l('Keep only Amsterdam failed and freshly inspect Workload effective routes for Warehouse 172.22.0.0/24, selecting Warehouse VPN gateway. Also inspect Warehouse edge’s independent 10.21.0.0/16 reply route. Preserve Operations and both tenant boundaries. After this task, explicitly Restore ER location Amsterdam before continuing. Reload loses the session-only outage and requires new evidence for unfinished tasks.',
          'Amsterdam のみを障害状態にし、Workload 実効ルートの Warehouse 172.22.0.0/24 と Warehouse VPN gateway 選択を新たに確認します。Warehouse edge の独立した 10.21.0.0/16 復路も確認します。Operations と両テナント境界を維持します。このタスク後、続行前に「Restore ER location Amsterdam」を明示的に選びます。再読込で障害は失われ、未完了タスクでは新しい証拠が必要です。'),
        l('The fresh workload inspection shows VPN selection after ER withdrawal. Automatic routing checks confirm the original request and independent reply, with the other boundaries preserved. This is not a measurement of live failover or session survival.', '新たなワークロード確認で ER 撤回後の VPN 選択が分かります。自動ルーティング確認では他の境界を維持し、元の要求と独立した応答を検証します。実フェイルオーバーやセッション継続の測定ではありません。'),
        { kind: 'routes.inspected', params: { vnetId: 'app', subnetId: 'app-work', prefix: '172.22.0.0/24',
          expected: outage(id).params.expected, failures: amsterdamFailure, requirements: curriculumV2Requirements[id],
          selectedRoutes: outage(id).params.selectedRoutes, returnRoute: { siteId: 'warehouse', prefix: '10.21.0.0/16' } } },
        [routes('app', 'app-work', '172.22.0.0/24'),
          g('site-routes.open', { siteId: 'warehouse', prefix: '10.21.0.0/16' }, 'Inspect Warehouse edge’s independent reply route.', 'Warehouse edge の独立した復路を確認します。'),
          failureGuide()]),
      t('checkpoint', 15, l('Explain usable backup evidence', '使用可能なバックアップ証拠を説明'),
        l('Explain why this backup is usable, rather than relying on a green connection icon alone.', '接続の緑アイコンだけに頼らず、バックアップが使用可能である理由を説明してください。'),
        l('Usability depends on the original remote prefix being learned, selected at the workload after ER withdrawal, and supported by an independent Warehouse reply. Azure’s forward preference does not by itself configure on-premises return policy.', '使用可能性には元のリモート プレフィックスの学習、ER 撤回後のワークロード選択、独立した Warehouse 応答が必要です。Azure の要求優先だけでオンプレミス応答ポリシーが設定されるわけではありません。'),
        quiz(l('Which evidence supports the backup objective?', 'バックアップ目標を裏付ける証拠は？'),
          l('The workload selects VPN after ER withdrawal, and Warehouse’s independently checked reply still works.', 'ER 撤回後にワークロードが VPN を選択し、独立して確認した Warehouse の応答も正常です。'),
          l('The gateway has a VPN route before ER withdrawal, and its previously working ER reply proves VPN readiness.', 'ER 撤回前にゲートウェイに VPN ルートがあり、以前の正常な ER 応答が VPN の準備を裏付けます。'),
          l('The original destination and both routing legs qualify readiness.', '元の宛先と両ルーティング経路が準備を裏付けます。'), l('A pre-withdrawal gateway route and an earlier ER reply do not prove workload VPN selection and reply routing after withdrawal.', '撤回前のゲートウェイ ルートと以前の ER 応答では、撤回後のワークロード VPN 選択と応答ルーティングを証明できません。'), { id: 'choice-a', position: 'first' })),
    ])
}
}
type NativeGuidance = { action: string; params: Record<string, unknown>; instruction: Localized }
const g = (action: string, params: Record<string, unknown>, en: string, ja: string): NativeGuidance => ({ action, params, instruction: l(en, ja) })
const routes = (vnetId: string, subnetId: string, prefix: string) =>
  g('routes.open', { vnetId, subnetId, prefix }, `Inspect ${vnetId}/${subnetId}: ${prefix}.`, `${vnetId}/${subnetId} の ${prefix} を確認します。`)
const hubRoutes = (hubId: string, tableId: string, prefix: string) =>
  g('hub-routes.open', { hubId, tableId, prefix }, `Inspect the exact ${hubId}/${tableId} table.`, `${hubId}/${tableId} の正確なテーブルを確認します。`)
const network = (vnetId: string) => g('network.configure', { vnetId }, `Open ${vnetId}'s native network controls.`, `${vnetId} のネイティブ ネットワーク設定を開きます。`)
const connection = (kind: 'er-link' | 'vpn-connection', connectionId: string) =>
  g('connection.configure', { kind, connectionId }, `Edit original connection ${connectionId}.`, `元の接続 ${connectionId} を編集します。`)
const policy = (vnetId: string, routeTableId: string, routeId?: string) =>
  g('route-table.configure', { vnetId, subnetId: `${vnetId}-work`, routeTableId, ...(routeId ? { routeId } : {}) }, `Edit the prepared ${routeTableId} route table.`, `準備済みの ${routeTableId} ルート テーブルを編集します。`)
const gatewayRoutes = (gatewayId: string, prefix: string) =>
  g('gateway-routes.open', { vnetId: 'hybrid-hub', gatewayId, prefix }, `Inspect original gateway ${gatewayId}, not a workload table.`, `ワークロード テーブルではなく、元のゲートウェイ ${gatewayId} を確認します。`)
const erRoutes = (locationId: string, prefix: string) =>
  g('er-routes.open', { locationId, prefix }, `Inspect aggregate location ${locationId}; it is not two independent MSEE tables.`, `集約された拠点 ${locationId} を確認します。独立した 2 台の MSEE テーブルではありません。`)
const inspect = (vnetId: string, subnetId: string, prefix: string, requirements?: Requirement[]) =>
  ({ kind: 'routes.inspected', params: { vnetId, subnetId, prefix, ...(requirements ? { requirements } : {}) } })
const control = (params: Record<string, unknown>) => ({ kind: 'control-routes.inspected', params })
const noFailure = (check: CheckSpec) => ({ ...check, params: { ...check.params, failures: [] } })
const failureGuide = () => g('failure.open', { locationId: 'location-a' },
  'Open Amsterdam’s native context menu. Choose Simulate failure of ER location Amsterdam (or Restore ER location Amsterdam); guidance does not perform it.',
  'Amsterdam のネイティブ メニューで「Simulate failure of ER location Amsterdam」（または「Restore ER location Amsterdam」）を選びます。案内は操作を実行しません。')
const pathGuide = () => g('path.open', { vnetId: 'app', subnetId: 'app-work' },
  'Open the native path explorer for Application Workload. Choose the requested destination and addresses, then Trace Flow; read Forward and Return separately.',
  'Application Workload のネイティブ経路探索を開きます。指定された宛先とアドレスで Trace Flow を実行し、往路と復路を個別に読みます。')
const diagnosticGuide = () => g('diagnostics.open', { findingId: 'bgp-suppressed:app-work' },
  'Open Checks and inspect the gateway-route suppression indication for subnet Workload in VNet Application. After repair, inspect this exact finding’s clearance, not the total count.',
  'Checks を開き、VNet Application の Workload サブネットのゲートウェイ ルート抑制の指摘を確認します。修復後は件数ではなく、この指摘の解消を確認します。')
const warehousePath = { sourceKey: 'subnet:app:app-work', destinationKey: 'site:warehouse:172.22.0.0/24',
  sourceAddress: '10.21.1.10', destinationAddress: '172.22.0.10' }
const amsterdamFailure = [{ kind: 'er-location', id: 'location-a' }]
function outage(id: 'v2-er-locations' | 'v2-vpn-backup') {
  const check = configured(id, { erLinks: curriculumV2Topologies[id].erLinks.map((link) => ({
    id: link.id, locationId: link.locationId, targetId: link.targetId, targetKind: link.targetKind, enabled: true,
  })), ...(id === 'v2-vpn-backup' ? vpn({ enabled: true, bgpEnabled: true }) : {}) }, curriculumV2Requirements[id],
  [{ vnetId: 'app', subnetId: 'app-work', prefix: '172.22.0.0/24', destinationAddress: '172.22.0.10',
    nextHopResourceId: id === 'v2-vpn-backup' ? 'vpn-gateway' : 'er-gateway' }])
  return { ...check, params: { ...check.params, failures: amsterdamFailure, path: warehousePath } }
}
const invariantRequirements = (id: CurriculumV2LessonId) => curriculumV2Requirements[id].filter((r) =>
  ['operations', 'application-to-tenant', 'tenant-to-application'].includes(r.id))
function configured(id: CurriculumV2LessonId, expected: Record<string, unknown>, requirements = invariantRequirements(id),
  selectedRoutes?: { vnetId: string; subnetId: string; prefix: string; nextHopResourceId: string; destinationAddress: string }[],
  hubConnections?: { hubName: string; wanId: string; vnetIds: string[] }[]) {
  const ownership = curriculumV2Topologies[id].vnets.map((v) => ({
    id: v.id, prefixes: v.prefixes, subnets: v.subnets.map((s) => ({ id: s.id, prefix: s.prefix })),
  }))
  const edits = (expected.vnets ?? []) as Record<string, unknown>[]
  return { kind: 'topology.configured', params: { expected: { ...expected, vnets: ownership.map((v) => ({ ...v, ...edits.find((e) => e.id === v.id) })) },
    requirements, ...(selectedRoutes ? { selectedRoutes } : {}), ...(hubConnections ? { hubConnections } : {}) } }
}
const vpn = (state: Record<string, unknown>) => ({ vpnConnections: [{ id: 'warehouse-vpn', siteId: 'warehouse', targetKind: 'vnet-gateway', targetId: 'vpn-gateway', ...state }] })
const erLink = (id: string, enabled: boolean) => ({ erLinks: [{ id, enabled }] })
const wanAttachment = (id: string, propagatedTableId?: string) => ({ vnets: [{ id, vwanHubAttachment: { hubId: 'wan-hub', enabled: true,
  ...(propagatedTableId ? { hubRouting: { status: 'configured', associatedTableId: 'defaultRouteTable', propagatedTableIds: [propagatedTableId], labels: [] } } : {}) } }] })
const enablePolicy = (table: string, route: string, prefix: string) => ({ udrTables: [{ id: table, routes: [
  { id: route, prefix, nextHopType: 'VirtualAppliance', nextHopIp: '10.20.1.4', enabled: true },
] }] })
function quiz(question: Localized, correct: Localized, wrong: Localized, explanation: Localized, wrongExplanation: Localized,
  answer: { id: 'choice-a' | 'choice-b'; position: 'first' | 'second' }) {
  const choices = [
    { id: answer.id, text: correct, feedback: explanation },
    { id: answer.id === 'choice-a' ? 'choice-b' : 'choice-a', text: wrong, feedback: wrongExplanation },
  ]
  return { kind: 'quiz.answered', params: { question,
    choices: answer.position === 'first' ? choices : choices.reverse(), correctChoiceId: answer.id } }
}
const conceptualHints: Partial<Record<string, Localized>> = {
  'v2-peering.inspect-local': l('Read the destination prefix and next hop together: the prefix describes an address range, and the next hop says where matching traffic goes.',
    '宛先プレフィックスと次ホップを合わせて読みます。プレフィックスはアドレス範囲、次ホップは一致するトラフィックの行き先を示します。'),
  'v2-peering.address': l('For this /16, compare the first two octets of the destination with the prefix. Being private does not make an address part of the same VNet.',
    'この /16 では、宛先とプレフィックスの最初の 2 オクテットを比較します。プライベート アドレスでも同じ VNet の範囲とは限りません。'),
  'v2-peering.predict': l('Look for a connection between the separate VNet address spaces, rather than a shared region label.',
    '共通のリージョン名ではなく、別々の VNet アドレス空間を結ぶ接続を探します。'),
  'v2-peering.checkpoint': l('Compare the VNets at the two ends of each peering with the destination range in Application’s table.',
    '各ピアリングの両端の VNet と、Application のテーブルにある宛先範囲を比較します。'),
  'v2-firewall.role': l('Separate the decision to send traffic to an appliance from the appliance’s decision to permit that traffic.',
    'アプライアンスへ送信する判断と、そのアプライアンスが通信を許可する判断を分けて考えます。'),
  'v2-firewall.predict-prefix': l('First compare how specifically the routes match the destination. Compare route sources only after that.',
    'まず宛先への一致がどれほど具体的かを比較し、その後でルート ソースを比較します。'),
  'v2-firewall.checkpoint': l('A trace can show which routing next hops were used without evaluating the rules on those devices.',
    'トレースで使用した次ホップは確認できますが、その装置の許可規則を評価したことにはなりません。'),
  'v2-wan.transit': l('Look at the hub connection and next hop. Is communication using an ordinary spoke peering or the managed hub?',
    'ハブ接続と次ホップを確認します。通信は通常のスポーク間ピアリングとマネージド ハブのどちらを使っていますか？'),
  'v2-secured-wan.placement': l('Compare where steering is configured: a workload subnet route table in the customer-managed inspection hub-and-spoke design, or the managed Virtual WAN hub here.',
    '誘導設定の場所を比較します。顧客管理の検査ハブ アンド スポーク設計ではワークロード サブネットのルート テーブル、今回はマネージド Virtual WAN ハブです。'),
  'v2-secured-wan.verify-original': l('Use the most-specific matching route for the Partner destination; a covering route need not have exactly the Partner /16 prefix.',
    'Partner の宛先に最も具体的に一致するルートを使います。対象ルートのプレフィックスが Partner の /16 と同じとは限りません。'),
  'v2-secured-wan.checkpoint': l('Private and Internet routing intent are separate policies. Check which one is enabled in this scenario.',
    'プライベートとインターネットのルーティング意図は別のポリシーです。このシナリオで有効なのはどちらか確認します。'),
  'v2-static-vpn.roles': l('GatewaySubnet contains Azure gateway addresses. Remote VPN routing information describes prefixes beyond that subnet.',
    'GatewaySubnet には Azure ゲートウェイのアドレスがあります。リモート VPN のルーティング情報は、そのサブネット外のプレフィックスを表します。'),
  'v2-static-vpn.share-gateway': l('Gateway transit on the hub side and use of the remote gateway on the spoke side have different jobs; check both directions of the existing peering.',
    'ハブ側のゲートウェイ転送とスポーク側のリモート ゲートウェイ使用は役割が異なります。既存ピアリングの両方向を確認します。'),
  'v2-static-vpn.checkpoint': l('Follow the reply as a new lookup at Warehouse. Its destination is Application’s prefix, not Warehouse’s own prefix.',
    'Warehouse の新たなルックアップとして応答を追います。宛先は Warehouse 自身ではなく Application のプレフィックスです。'),
  'v2-bgp.diagnose': l('A prefix can be received at a gateway without appearing in a subnet. Use the two observations to locate that boundary.',
    'ゲートウェイが受信したプレフィックスがサブネットに現れない場合があります。2 つの観測でその境界を特定します。'),
  'v2-bgp.checkpoint': l('Separate neighbor exchange, subnet propagation and the remote return lookup; they are different parts of the same communication.',
    '隣接との交換、サブネットへの伝達、リモート側の応答ルックアップを分けます。同じ通信でも別々の段階です。'),
  'v2-expressroute.architecture': l('Distinguish the provider/MSEE peering boundary from the Azure gateway that attaches a VNet to it.',
    'プロバイダー/MSEE のピアリング境界と、そこへ VNet を接続する Azure ゲートウェイを区別します。'),
  'v2-expressroute.checkpoint': l('Two router connections and two peering locations are different failure domains.',
    '2 台のルーターへの接続と、2 つのピアリング拠点は異なる障害ドメインです。'),
  'v2-er-locations.checkpoint': l('Identify the location of the surviving attachments, not just the number of connections.',
    '接続数だけでなく、残存する接続がどの拠点にあるか確認します。'),
  'v2-vpn-backup.checkpoint': l('Compare evidence collected after the primary withdrawal with evidence collected while the primary still worked.',
    '主系を撤回した後の証拠と、主系が正常だったときの証拠を比較します。'),
  'v2-nva-ha.responsibilities': l('A load balancer can select a backend, but that selection does not replicate an NVA’s session state.',
    'ロード バランサーはバックエンドを選択できますが、その選択で NVA のセッション状態が複製されるわけではありません。'),
  'v2-nva-ha.predict-reply': l('Read the next hop in Partner’s return route. Do not substitute the request’s selected backend for that independent lookup.',
    'Partner の応答ルートの次ホップを読みます。その独立したルックアップを要求側の選択バックエンドで代用しないでください。'),
  'v2-nva-ha.diagnose': l('Compare a backend’s private IP with the shared frontend IP. Which one remains useful when backend eligibility changes?',
    'バックエンドのプライベート IP と共有フロントエンド IP を比較します。適格バックエンドが変わっても使えるのはどちらですか？'),
  'v2-nva-ha.repair-return': l('Keep the two original endpoint addresses and routing directions fixed while comparing the return next hop with the shared frontend.',
    '元の両エンドポイント アドレスと通信方向を維持し、応答の次ホップと共有フロントエンドを比較します。'),
  'v2-nva-ha.checkpoint': l('Compare the unchanged route next hops across both health snapshots, not only the backend that passed the first one.',
    '最初に合格したバックエンドだけでなく、両ヘルス状態で変えていないルートの次ホップを比較します。'),
  'v2-segmentation.lookup-export': l('Association chooses a lookup table for incoming traffic; propagation decides where this connection’s prefixes are published.',
    '関連付けは接続から入るトラフィックのルックアップ テーブルを選び、伝達は接続のプレフィックスの公開先を決めます。'),
  'v2-segmentation.regional-label': l('Shared services uses its own lookup table. Publish each color’s prefixes to that table, not to the other color.',
    'Shared services は専用のルックアップ テーブルを使います。各色のプレフィックスは他方の色ではなく、そのテーブルへ公開します。'),
  'v2-segmentation.checkpoint': l('A connection’s lookup association does not by itself prevent other tables from learning its prefixes.',
    '接続のルックアップ関連付けだけで、他のテーブルがそのプレフィックスを学習することを防げるわけではありません。'),
  'v2-handover.diagnose': l('Use working Inventory, Operations and Warehouse as controls, then distinguish the source import from the reply publication.',
    '正常な Inventory、Operations、Warehouse を対照にし、送信元のインポートと応答の公開を区別します。'),
  'v2-handover.checkpoint': l('Keep routing observations separate from security-rule, live application and recovery-time evidence.',
    'ルーティングの観測と、セキュリティ規則、実アプリケーション、回復時間の証拠を分けます。'),
}
function readableGuidance(lessonId: CurriculumV2LessonId, cue: NativeGuidance): NativeGuidance {
  const topology = curriculumV2Topologies[lessonId], params = cue.params
  const vnet = topology.vnets.find((vnet) => vnet.id === params.vnetId)
  const subnet = vnet?.subnets.find((subnet) => subnet.id === params.subnetId)
  let instruction = cue.instruction
  if (cue.action === 'routes.open' && vnet && subnet) {
    instruction = l(`Inspect effective routes for subnet ${subnet.name} in VNet ${vnet.name}, considering destinations in ${params.prefix}.`,
      `VNet ${vnet.name} の ${subnet.name} サブネットで、${params.prefix} 内の宛先の実効ルートを確認します。`)
  } else if (cue.action === 'hub-routes.open') {
    const hub = topology.vwanHubs.find((hub) => hub.id === params.hubId)
    const table = hub?.routeTables?.find((table) => table.id === params.tableId)
    const name = table?.name ?? (params.tableId === 'defaultRouteTable' ? 'Default' : undefined)
    if (hub && name) instruction = l(`Inspect ${params.prefix} in table ${name} in hub ${hub.name}.`,
      `ハブ ${hub.name} の ${name} テーブルで ${params.prefix} を確認します。`)
  } else if (cue.action === 'network.configure' && vnet) {
    instruction = l(`Open network controls for VNet ${vnet.name}.`, `VNet ${vnet.name} のネットワーク設定を開きます。`)
  } else if (cue.action === 'connection.configure') {
    const connection = [...topology.vpnConnections, ...topology.erLinks].find((entry) => entry.id === params.connectionId)
    if (connection) instruction = l(`Open connection ${connection.name}.`, `接続 ${connection.name} を開きます。`)
  } else if (cue.action === 'gateway-routes.open' && vnet) {
    const gateway = vnet.gateways.find((gateway) => gateway.id === params.gatewayId)
    if (gateway) instruction = l(`Inspect ${params.prefix} at ${gateway.name} in VNet ${vnet.name}, not the workload table.`,
      `ワークロード テーブルではなく、VNet ${vnet.name} の ${gateway.name} で ${params.prefix} を確認します。`)
  } else if (cue.action === 'er-routes.open') {
    const location = topology.erLocations.find((location) => location.id === params.locationId)
    if (location) instruction = l(`Inspect ${params.prefix} in the aggregate routes for ExpressRoute location ${location.name}; this is not a separate view of each MSEE.`,
      `ExpressRoute 拠点 ${location.name} の集約ルートで ${params.prefix} を確認します。各 MSEE の個別ビューではありません。`)
  } else if (cue.action === 'peering.command') {
    const a = topology.vnets.find((vnet) => vnet.id === params.vnetAId), b = topology.vnets.find((vnet) => vnet.id === params.vnetBId)
    if (a && b) instruction = l(`Create peering between VNet ${a.name} and VNet ${b.name}.`,
      `VNet ${a.name} と VNet ${b.name} のピアリングを作成します。`)
  } else if (cue.action === 'route-table.configure' && vnet && subnet) {
    const table = topology.udrTables.find((table) => table.id === params.routeTableId)
    if (table) instruction = l(`Open route table ${table.name} for subnet ${subnet.name} in VNet ${vnet.name}.`,
      `VNet ${vnet.name} の ${subnet.name} サブネットのルート テーブル ${table.name} を開きます。`)
  }
  return { ...cue, instruction }
}
type CheckSpec = { kind: string; params: Record<string, unknown> }
const assessmentVersions: Record<string, number> = {
  'v2-bgp.inspect-workload': 2, 'v2-bgp.propagate': 2,
  'v2-er-locations.attach-location-b': 2, 'v2-er-locations.inspect-candidates': 2,
  'v2-er-locations.withdraw-warehouse-a': 2, 'v2-er-locations.withdraw-azure-a': 2, 'v2-er-locations.inspect-survivor': 2,
  'v2-vpn-backup.enable-backup': 2, 'v2-vpn-backup.inspect-primary': 2, 'v2-vpn-backup.withdraw-er': 2, 'v2-vpn-backup.inspect-backup': 2,
  'v2-wan.attach-application': 2,
  'v2-secured-wan.private-intent': 2, 'v2-secured-wan.attach-service': 3,
  'v2-secured-wan.verify-original': 2,
  'v2-nva-ha.inspect-packet': 3, 'v2-nva-ha.predict-reply': 3,
  'v2-nva-ha.repair-return': 3, 'v2-nva-ha.standby-snapshot': 3, 'v2-nva-ha.inspect-standby': 3,
  'v2-segmentation.inspect-source': 2, 'v2-segmentation.lookup-export': 2,
  'v2-segmentation.publish-local': 2, 'v2-segmentation.inspect-local': 2,
  'v2-segmentation.inspect-regional-reply': 2, 'v2-segmentation.regional-label': 2,
}
const pathOrientations: Partial<Record<string, Localized>> = {
  'v2-peering.connect': l('Optional, no points: after creating Application-Partner peering, visualize it before the final route inspection. Right-click Application’s Workload subnet (or press Shift+F10), choose Open path explorer, set Destination Endpoint to Partner’s Workload subnet, and choose Trace Flow with the IP override empty. Close the explorer to see the green highlighted peering; both directions use that connection. Animation is optional. After the second peering, compare Restricted tenant: two lines do not make Partner a transit router. Use Show me where to inspect the missing tenant route. Paths alone do not complete this task.',
    '任意の操作で、ポイントは付きません。Application と Partner のピアリング作成後、ルート確認前に経路を可視化します。Application の Workload を右クリック（または Shift+F10）し、[Open path explorer] を選びます。[Destination Endpoint] を Partner の Workload にして、IP 上書きは空欄のまま [Trace Flow] を実行します。エクスプローラーを閉じると、緑で強調表示されたピアリングを確認できます。往路と復路は同じ接続を使用します。アニメーションは任意です。2 本目のピアリング作成後、Restricted tenant と比較してください。接続線が 2 本あっても Partner は中継ルーターにはなりません。[場所を表示] でテナント ルートの不在を確認します。経路を見るだけでは、このタスクは完了しません。'),
}
function task(lessonId: CurriculumV2LessonId, suffix: string, points: number, title: Localized, instruction: Localized, debrief: Localized,
  check: CheckSpec, anchors: NativeGuidance[] = [], hints: Localized[] = []): CourseTask {
  const id = `${lessonId}.${suffix}`, checkId = `${id}.check`
  checks.push({ id: checkId, ...check } as CourseCheck)
  const guidanceIds = anchors.map((anchor, index) => {
    const guideId = `${id}.guide-${index + 1}`
    guidance.push({ id: guideId, ...readableGuidance(lessonId, anchor) } as CourseGuidance)
    return guideId
  })
  if (check.kind === 'topology.configured' && anchors.some((anchor) => anchor.action === 'connection.configure')) {
    instruction = l(`${instruction.en} Scroll down inside the connection inspector and click Save connection routing. The task checks saved configuration, not unsaved field edits; cloud saving is not required.`,
      `${instruction.ja} 接続インスペクター内を下へスクロールし、「接続のルーティングを保存」をクリックしてください。タスクは未保存の入力ではなく、保存済みの設定を確認します。クラウドへの保存は不要です。`)
  }
  return { id, assessmentVersion: assessmentVersions[id] ?? 1,
    ...(pathOrientations[id] ? { orientation: pathOrientations[id] } : {}),
    awardId: `${id}.award`, points, title, instruction, checkId, guidanceIds,
    hints: hints.length ? hints : conceptualHints[id] ? [conceptualHints[id]!] : [],
    debrief: { paragraphs: [debrief], references: references[lessonId] } }
}
function chapter(id: CurriculumV2LessonId, title: Localized, objective: Localized, context: Localized, tasks: CourseTask[]) {
  const index = curriculumV2LessonIds.indexOf(id)
  lessons.push({ id, contentVersion: id === 'v2-nva-ha' ? 4
    : ['v2-segmentation', 'v2-peering', 'v2-bgp', 'v2-expressroute', 'v2-er-locations', 'v2-vpn-backup'].includes(id) ? 2 : 1, title, objective, context, scenarioId: id,
    prerequisites: index ? [curriculumV2LessonIds[index - 1]] : [], taskOrder: tasks.map((t) => t.id), tasks })
}

{
  const id = 'v2-peering', t = (suffix: string, points: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = [], assessmentVersion = 1) =>
    ({ ...task(id, suffix, points, title, instruction, debrief, check, anchors), assessmentVersion })
  chapter(id, l('C01 · Two services, two VNets', 'C01 · 2 つのサービスと VNet'),
    l('Interpret VNet address ranges and establish ordinary private VNet peering.', 'VNet のアドレス範囲を読み、通常のプライベート VNet ピアリングを確立します。'),
    l('The retailer has VNet Application 10.21.0.0/16 and VNet Partner 10.22.0.0/16 in the same region. Application’s Workload subnet is 10.21.1.0/24 and Operations is 10.21.2.0/24; VNet Restricted tenant uses 10.23.0.0/16. Effective routes show destination prefixes and their next hops; a prefix represents an address range. This comparison starts without peerings.',
      '小売企業の VNet Application は 10.21.0.0/16、VNet Partner は 10.22.0.0/16 で同一リージョンです。Application の Workload サブネットは 10.21.1.0/24、Operations は 10.21.2.0/24、VNet Restricted tenant は 10.23.0.0/16 です。実効ルートは宛先プレフィックスと次ホップを示し、プレフィックスはアドレス範囲を表します。この比較はピアリングなしで開始します。'), [
      t('inspect-local', 10, l('Read a local effective route', 'ローカル実効ルートを読む'),
        l('Open the native path explorer from Application Workload (right-click or focus and Shift+F10). Choose Application Operations, source IP 10.21.1.10 and destination IP 10.21.2.10, then Trace Flow. Read Forward and Return independently. Next open Workload effective routes and identify the 10.21.0.0/16 row and next hop. Both visible path directions and the route are required.',
          'Application Workload を右クリック（またはフォーカスして Shift+F10）し、ネイティブ経路探索を開きます。Application Operations、送信元 IP 10.21.1.10、宛先 IP 10.21.2.10 で Trace Flow を実行し、往路と復路を個別に読みます。次に Workload 実効ルートの 10.21.0.0/16 と次ホップを確認します。両経路とルートの表示が必要です。'),
        l('The local VNet route covers Application’s address range. Its prefix identifies matching destinations; its next hop keeps those destinations within the VNet. It does not cover every private address in the region.', 'ローカル VNet ルートは Application のアドレス範囲を対象にします。プレフィックスは一致する宛先を示し、次ホップはその宛先が VNet 内であることを示します。同じリージョンのすべてのプライベート アドレスを対象にするものではありません。'),
        { kind: 'routes.inspected', params: { vnetId: 'app', subnetId: 'app-work', prefix: '10.21.0.0/16',
          failures: [], path: { sourceKey: 'subnet:app:app-work', destinationKey: 'subnet:app:app-ops',
            sourceAddress: '10.21.1.10', destinationAddress: '10.21.2.10' },
          requirements: invariantRequirements(id) } }, [routes('app', 'app-work', '10.21.0.0/16'), pathGuide()], 2),
      t('address', 15, l('Check the local route’s scope', 'ローカル ルートの範囲を確認'),
        l('Use the 10.21.0.0/16 local VNet route you inspected in Application. Compare its address range with destination 10.22.1.10.', 'Application で確認したローカル VNet ルート 10.21.0.0/16 を使い、そのアドレス範囲と宛先 10.22.1.10 を比較してください。'),
        l('10.21.0.0/16 covers 10.21.0.0 through 10.21.255.255, so it does not cover 10.22.1.10. A private IP address is not automatically local to this VNet. Connecting the two VNets is a separate question.', '10.21.0.0/16 の範囲は 10.21.0.0 から 10.21.255.255 であり、10.22.1.10 は含まれません。プライベート IP アドレスでも、この VNet のローカル アドレスになるわけではありません。2 つの VNet の接続は別の問題です。'),
        quiz(l('Application has a local VNet route for 10.21.0.0/16. Does that route cover destination 10.22.1.10?', 'Application には 10.21.0.0/16 のローカル VNet ルートがあります。このルートは宛先 10.22.1.10 を対象にしますか？'),
          l('No. Both are private addresses, but 10.22.1.10 is outside this /16.', 'いいえ。どちらもプライベート アドレスですが、10.22.1.10 はこの /16 の範囲外です。'),
          l('Yes. Both are private addresses, so 10.22.1.10 is inside this /16.', 'はい。どちらもプライベート アドレスなので、10.22.1.10 はこの /16 の範囲内です。'),
          l('The route covers 10.21.0.0 through 10.21.255.255, not 10.22.1.10.', 'このルートの範囲は 10.21.0.0 から 10.21.255.255 であり、10.22.1.10 は含まれません。'),
          l('A route matches its destination prefix, not every private IP address. 10.22.1.10 is outside 10.21.0.0/16.', 'ルートは宛先プレフィックスに一致するアドレスを対象とし、すべてのプライベート IP アドレスを対象にするものではありません。10.22.1.10 は 10.21.0.0/16 の範囲外です。'), { id: 'choice-a', position: 'second' })),
      t('predict', 15, l('Predict the unconnected path', '未接続の経路を予測'),
        l('Before editing anything, predict whether Application can reach Partner just because both use private addresses in Sweden Central.', '編集前に、両者が Sweden Central のプライベート アドレスを使用しているだけで接続できるか予測してください。'),
        l('Separate VNets require an explicit connectivity design. A common Azure region does not join their private routing domains.', '別々の VNet には明示的な接続設計が必要です。同一 Azure リージョンでもプライベート ルーティング ドメインは結合されません。'),
        quiz(l('What provides the missing private connection?', '不足しているプライベート接続を提供するものは？'),
          l('An explicit connection between the two VNet address spaces', '2 つの VNet アドレス空間を結ぶ明示的な接続'), l('Same-region placement with different VNet address spaces', '異なる VNet アドレス空間を同じリージョンに配置'),
          l('An explicit connecting path is needed. Non-overlapping address spaces avoid conflicts but do not create that path.', '明示的な接続経路が必要です。重複しないアドレス空間は競合を避けますが、その経路を作成するものではありません。'), l('Region placement does not create routes between VNets.', 'リージョンへの配置だけでは VNet 間のルートは作成されません。'), { id: 'choice-b', position: 'first' })),
      t('connect', 25, l('Build a peering chain and inspect its limit', 'ピアリングの連鎖を作成し限界を確認'),
        l('First peer VNet Application with VNet Partner. Then peer Partner with Restricted tenant, without peering Application directly to Restricted tenant. Finally open effective routes for subnet Workload in Application and look for 10.23.0.0/16. Does connecting both VNets to Partner give Application a route to Restricted tenant? Show me where guides each action in order.',
          'まず VNet Application と VNet Partner をピアリングし、次に Partner と Restricted tenant をピアリングしてください。Application と Restricted tenant は直接接続しないでください。最後に Application の Workload サブネットの実効ルートを開き、10.23.0.0/16 を探します。両方を Partner に接続すると Application に Restricted tenant へのルートは追加されますか？「場所を表示」が各操作を順に案内します。'),
        l('Partner has a direct peering to each VNet, but Application has no peering route for Restricted tenant 10.23.0.0/16. Ordinary VNet peering is not transitive: Partner does not relay routes or traffic between its peers. Application–Partner and Partner–Restricted tenant work independently; Application–Restricted tenant still has no working path. Operations remains reachable.',
          'Partner は各 VNet と直接ピアリングされていますが、Application に Restricted tenant の 10.23.0.0/16 へのピアリング ルートはありません。通常の VNet ピアリングは推移的ではなく、Partner はピア間のルートやトラフィックを中継しません。Application–Partner と Partner–Restricted tenant は個別に接続できますが、Application–Restricted tenant の経路は依然として利用できません。Operations への接続は維持されています。'),
        inspect('app', 'app-work', '10.23.0.0/16', curriculumV2Requirements[id]),
        [g('peering.command', { vnetAId: 'app', vnetBId: 'partner' }, 'Create Application–Partner peering.', 'Application–Partner のピアリングを作成します。'),
          g('peering.command', { vnetAId: 'partner', vnetBId: 'tenant' }, 'Create Partner–Restricted tenant peering.', 'Partner–Restricted tenant のピアリングを作成します。'),
          routes('app', 'app-work', '10.23.0.0/16')], 2),
      t('checkpoint', 15, l('Explain peering scope', 'ピアリングの範囲を説明'),
        l('Use Application’s effective routes after the two peerings you created. Decide whether this chain gives Application a path to Restricted tenant, and explain the route evidence.', '作成した 2 つのピアリング後の Application の実効ルートを使い、この連鎖で Restricted tenant への経路が得られるか判断し、ルートの証拠を説明してください。'),
        l('Each whole-VNet peering connects its two address spaces, not every VNet connected to either peer. The missing 10.23.0.0/16 peering route in Application demonstrates that chaining ordinary peerings does not provide transit.', 'VNet 全体のピアリングはその両端のアドレス空間を接続し、ピアに接続したすべての VNet を接続するものではありません。Application に 10.23.0.0/16 のピアリング ルートがないことから、通常ピアリングの連鎖では転送が提供されないと分かります。'),
        quiz(l('Does the peering chain you built make Restricted tenant reachable from Application?', '作成したピアリングの連鎖で Application から Restricted tenant に到達できますか？'),
          l('No; each peering connects its own pair, and Partner does not relay their routes.', 'いいえ。各ピアリングはその両端を接続し、Partner は両者のルートを中継しません。'),
          l('Yes; each peering advertises its other peers, and Partner relays their routes.', 'はい。各ピアリングは他のピアも広告し、Partner は両者のルートを中継します。'),
          l('Your Application table has no 10.23.0.0/16 peering route. Transit needs a separate supported design.', 'Application のテーブルに 10.23.0.0/16 のピアリング ルートはありません。転送には別の対応した設計が必要です。'),
          l('Both direct peerings work, but Partner does not provide transit between them. The Application table has no Restricted tenant peering route.', '両方の直接ピアリングは正常でも、Partner はその間の転送を提供しません。Application のテーブルに Restricted tenant へのピアリング ルートはありません。'), { id: 'choice-a', position: 'first' })),
    ])
}

{
  const id = 'v2-firewall', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = [], assessmentVersion = 1) =>
    ({ ...task(id, s, p, title, instruction, debrief, check, anchors), assessmentVersion })
  const peerings = [{ vnetAId: 'app', vnetBId: 'hub' }, { vnetAId: 'partner', vnetBId: 'hub' }, { vnetAId: 'app', vnetBId: 'partner' }]
  const policyCheck = (table: string, row: string, prefix: string, requirements = invariantRequirements(id)) => {
    const check = configured(id, enablePolicy(table, row, prefix), requirements)
    return { ...check, params: { ...check.params, peerings } }
  }
  const policyGuidance = (vnet: string, table: string, row: string) => [
    policy(vnet, table, row),
    ...peerings.map((pair) => g('peering.command', pair,
      'Restore this required direct peering before editing the UDR. Peering through another VNet does not provide transit.',
      'UDR の編集前に必要な直接ピアリングを復元します。他の VNet を経由するピアリングは転送を提供しません。')),
  ]
  chapter(id, l('C02 · Connected is not inspected', 'C02 · 接続と検査は別'),
    l('Use Azure Firewall, deliberate UDRs and independent reply reasoning.', 'Azure Firewall、意図的な UDR、独立した応答経路の検討を適用します。'),
    l('Retain Application, Partner, Operations and the direct Application–Partner peering. This snapshot adds Customer-owned inspection hub with Azure Firewall in AzureFirewallSubnet and a Partner–hub peering; Application–hub is missing. A user-defined route (UDR) steers matching destinations to a chosen next hop from a subnet’s associated route table. Azure chooses the most-specific prefix before comparing route sources; an equal-prefix UDR takes priority over peering. The named UDR rows are prepared but disabled. This is a separate inspection comparison, not a recommended migration from the earlier peering-only network.',
      'Application、Partner、Operations と Application–Partner の直接ピアリングを維持します。今回の構成では Customer-owned inspection hub に AzureFirewallSubnet の Azure Firewall と Partner–hub ピアリングを追加し、Application–hub は未接続です。ユーザー定義ルート（UDR）は、サブネットに関連付けたテーブルから一致する宛先を指定の次ホップへ誘導します。Azure はルート ソースより先に最も具体的なプレフィックスを選び、同一プレフィックスでは UDR がピアリングより優先されます。指定 UDR は準備済みですが無効です。前のピアリングのみのネットワークからの推奨移行ではなく、別の検査比較です。'), [
      t('role', 15, l('Identify managed inspection', 'マネージド検査を識別'),
        l('Find Azure Firewall 10.20.1.4 in AzureFirewallSubnet. Distinguish its routing role from a rule allowing HTTPS.', 'AzureFirewallSubnet の Azure Firewall 10.20.1.4 を確認し、ルーティング上の役割と HTTPS の許可規則を区別してください。'),
        l('Azure Firewall is a managed appliance here, not a vendor VM whose NIC forwarding or instance HA you must configure. Steering toward it does not demonstrate security-rule permission.', 'ここでは Azure Firewall はマネージド アプライアンスです。NIC 転送やインスタンス HA を設定するベンダー VM ではありません。そこへ誘導してもセキュリティ規則の許可は証明されません。'),
        quiz(l('What does a UDR toward Azure Firewall establish?', 'Azure Firewall への UDR が確立するものは？'),
          l('A next hop to the firewall; HTTPS permission still depends on firewall rules.', 'ファイアウォールへの次ホップです。HTTPS の許可はファイアウォール規則で別に決まります。'),
          l('A next hop to the firewall; HTTPS permission is supplied by the route itself.', 'ファイアウォールへの次ホップです。HTTPS の許可はそのルート自体によって与えられます。'),
          l('Routing and authorization are separate. HTTPS can be permitted by an applicable network or application rule; the UDR creates neither.', 'ルーティングと許可は別です。HTTPS は適切なネットワーク規則またはアプリケーション規則で許可できますが、UDR はどちらも作成しません。'), l('A next hop is not an allow rule.', '次ホップは許可規則ではありません。'), { id: 'choice-b', position: 'second' }), [network('hub')]),
      t('connect-hub', 25, l('Connect Application to the hub', 'Application をハブへ接続'),
        l('Create a direct whole-VNet peering between Application and Customer-owned inspection hub, allowing VNet access in both directions. Application–Partner–hub is not transit. Keep the existing Application–Partner and Partner–hub peerings; later UDR steps require all three.', 'Application と Customer-owned inspection hub の直接 VNet 全体ピアリングを作成し、両方向の VNet アクセスを許可してください。Application–Partner–hub の連鎖は転送を提供しません。既存の Application–Partner と Partner–hub も維持します。後続の UDR ステップには 3 つとも必要です。'),
        l('The firewall is now reachable as a next hop, but the original direct service route remains. Reaching the firewall does not steer workload traffic through it.', 'ファイアウォールへ次ホップとして到達できますが、元の直接サービス ルートは残っています。ファイアウォールに到達できるだけでは、ワークロードの通信はそこへ誘導されません。'),
        { kind: 'vnet.peered', params: { vnetAId: 'app', vnetBId: 'hub', requirements: invariantRequirements(id) } },
        [g('peering.command', { vnetAId: 'app', vnetBId: 'hub' }, 'Create Application–hub peering.', 'Application–hub のピアリングを作成します。')]),
      t('summary', 25, l('Enable the broad inspection UDR', '広い検査 UDR を有効化'),
        l('Keep the direct Application–hub, Partner–hub and Application–Partner peerings. Configure a user-defined route (UDR) for subnet Workload (10.21.1.0/24) in VNet Application. Open its attached route table named "app inspection policy" (not a firewall ruleset). Tick On for the prepared private-summary row: 10.0.0.0/8, next hop VirtualAppliance, IP 10.20.1.4 (Azure Firewall). Do not add a duplicate or edit Partner’s table. Show me where guides repair of a missing peering first.',
          'Application–hub、Partner–hub、Application–Partner の直接ピアリングを維持します。VNet Application の Workload サブネット (10.21.1.0/24) にユーザー定義ルート (UDR) を設定します。関連付け済みの「app inspection policy」という名前のルート テーブル (ファイアウォール規則ではありません) を開き、準備済み private-summary 行の「オン」にチェックを入れます。宛先 10.0.0.0/8、次ホップ VirtualAppliance、IP 10.20.1.4 (Azure Firewall) とします。重複行の追加や Partner のテーブルの編集は不要です。「場所を表示」は不足したピアリングを先に案内します。'),
        l('The broad UDR is configured. It is not yet proof that the more-specific Partner destination uses the firewall.', '広い UDR を設定しました。ただし、より具体的な Partner の宛先がファイアウォールを通る証明にはなっていません。'),
        policyCheck('app-policy', 'private-summary', '10.0.0.0/8'), policyGuidance('app', 'app-policy', 'private-summary'), 2),
      t('predict-prefix', 15, l('Compare competing prefixes', '競合するプレフィックスを比較'),
        l('Inspect the Workload subnet’s routes in VNet Application after enabling the /8 UDR. Compare that UDR with the /16 Partner peering route and decide which matches 10.22.1.10 most specifically.', '/8 UDR を有効にした後の VNet Application の Workload サブネットのルートを確認します。その UDR と Partner ピアリングの /16 を比較し、10.22.1.10 に最も具体的に一致するものを判断してください。'),
        l('Azure first compares prefix length. Partner /16 beats private-summary /8 even though the latter is a UDR. Equal-prefix route source precedence is a separate comparison.', 'Azure はまずプレフィックス長を比較します。Partner /16 は UDR の private-summary /8 より優先されます。同じプレフィックスでのルート ソース優先順位は別の比較です。'),
        quiz(l('Which path wins for 10.22.1.10?', '10.22.1.10 ではどちらが選択されますか？'),
          l('The /16 peering route, because prefix length is compared before route source.', 'ルート ソースより先にプレフィックス長を比較するため、/16 のピアリング ルートです。'),
          l('The /8 user route, because route source is compared before prefix length.', 'プレフィックス長より先にルート ソースを比較するため、/8 のユーザー ルートです。'),
          l('Longest-prefix matching happens before route-source precedence.', '最長プレフィックス一致はルート ソース優先順位より先です。'), l('UDR priority applies after matching prefix specificity.', 'UDR の優先順位はプレフィックスの具体性を比較した後に適用されます。'), { id: 'choice-a', position: 'second' }),
        [routes('app', 'app-work', '10.22.0.0/16')]),
      t('forward', 25, l('Steer the original request', '元の要求を誘導'),
        l('In VNet Application, edit the route table named "app inspection policy", attached to subnet Workload (10.21.1.0/24). Enable the existing partner-inspection UDR row: 10.22.0.0/16, next hop VirtualAppliance, IP 10.20.1.4. Keep private-summary enabled and all three direct peerings: Application–hub, Partner–hub and Application–Partner. If one is missing, Show me where guides its repair first. Do not edit Partner return yet.',
          'VNet Application の Workload サブネット (10.21.1.0/24) に関連付け済みの「app inspection policy」という名前のルート テーブルを編集します。既存の partner-inspection 行を有効にし、宛先 10.22.0.0/16、次ホップ VirtualAppliance、IP 10.20.1.4 とします。private-summary と Application–hub、Partner–hub、Application–Partner の直接ピアリングを維持します。不足したピアリングは「場所を表示」が先に案内します。Partner の応答はまだ編集しません。'),
        l('The destination-specific request policy now overrides equal-prefix peering selection. Partner still chooses its reply independently; one repaired direction is not the completed inspection objective.', '宛先固有の要求ポリシーが同じプレフィックスのピアリングより優先されます。Partner は応答を独立して選択するため、一方向の修復だけでは検査目標は完了しません。'),
        policyCheck('app-policy', 'partner-inspection', '10.22.0.0/16'), policyGuidance('app', 'app-policy', 'partner-inspection'), 2),
      t('return', 25, l('Enable Application’s return UDR in Partner', 'Partner で Application への応答 UDR を有効化'),
        l('Keep direct Application–hub and Partner–hub peering; the Application–Partner–hub chain cannot reach the firewall transitively. Show me where guides repair of a missing peering first. In VNet Partner, open the route table named "partner inspection policy", attached to subnet Workload (10.22.1.0/24). Tick On for the prepared application-return UDR: 10.21.0.0/16 → VirtualAppliance 10.20.1.4. Keep Application’s UDRs and Application–Partner peering. Verify both service directions through Azure Firewall, preserving Operations and tenant boundaries.',
          'Application–hub と Partner–hub の直接ピアリングを維持します。Application–Partner–hub の連鎖ではファイアウォールへの推移的な接続はできません。不足したピアリングは「場所を表示」が先に案内します。VNet Partner の Workload サブネット (10.22.1.0/24) に関連付いた「partner inspection policy」という名前のルート テーブルを開き、準備済み application-return UDR (10.21.0.0/16 → VirtualAppliance 10.20.1.4) の「オン」にチェックを付けます。Application の UDR と Application–Partner ピアリングを維持し、Operations とテナント境界を保って両方向の Azure Firewall 経由を確認してください。'),
        l('Both modeled routing traces now include Azure Firewall. The reply needed its own policy; the request UDR did not install that return policy automatically.', 'モデル化された両ルーティング トレースに Azure Firewall が含まれます。応答には独自のポリシーが必要で、要求 UDR がその応答ポリシーを自動導入するわけではありません。'),
        policyCheck('partner-policy', 'application-return', '10.21.0.0/16', curriculumV2Requirements[id]), policyGuidance('partner', 'partner-policy', 'application-return'), 2),
      t('checkpoint', 15, l('State the evidence boundary', '証拠の範囲を説明'),
        l('State what the paired firewall routing evidence supports before handing this comparison to a security reviewer.', 'セキュリティ レビューへ渡す前に、両方向のファイアウォール経路の証拠が裏付ける範囲を述べてください。'),
        l('The managed inspection waypoint is on both modeled routing legs. Actual firewall/NSG permissions, NAT, stateful session handling and application delivery still need independent validation.', 'マネージド検査の経由点がモデル化された両経路に存在します。実際のファイアウォール/NSG 許可、NAT、ステートフル セッション処理、アプリケーション配信には独立した検証が必要です。'),
        quiz(l('What can this result establish?', 'この結果で確認できるものは？'), l('Request and reply traverse Azure Firewall; their rule permissions remain unchecked.', '要求と応答は Azure Firewall を通りますが、規則による許可はまだ確認していません。'),
          l('Request and reply traverse Azure Firewall; their rule permissions are therefore verified.', '要求と応答は Azure Firewall を通るため、規則による許可も確認されています。'),
          l('This is routing evidence, not packet delivery through enforced policy.', 'これはルーティングの証拠であり、適用されたポリシーを通じた実配信の証明ではありません。'), l('The routing model does not execute firewall security policy.', 'ルーティング モデルはファイアウォールのセキュリティ ポリシーを実行しません。'), { id: 'choice-b', position: 'first' })),
    ])
}

{
  const id = 'v2-wan', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  const regionalHubs = [
    { id: 'wan-hub', wanId: 'retail-wan', region: 'swedencentral', routingIntent: { private: false, internet: false } },
    { name: 'Western regional hub', wanId: 'retail-wan', region: 'West Europe', routingIntent: { private: false, internet: false } },
  ]
  const regionalConnections = [{ hubName: 'Western regional hub', wanId: 'retail-wan', vnetIds: ['regional-app', 'regional-data'] }]
  const regionalExpected = { vwanHubs: regionalHubs, vnetPeerings: [], udrTables: [],
    vnets: ['app', 'partner'].map((id) => ({ id, vwanHubAttachment: { hubId: 'wan-hub', enabled: true } })) }
  const regionalObservation = (vnetId: string, subnetId: string) => ({
    kind: 'routes.inspected', params: { vnetId, subnetId, prefix: '10.26.0.0/16',
      expected: configured(id, regionalExpected).params.expected, hubConnections: regionalConnections,
      requirements: curriculumV2RegionalRequirements },
  })
  chapter(id, l('C03 · Managed spoke transit', 'C03 · マネージド スポーク転送'),
    l('Connect local spokes, create a second regional hub in the same Standard Virtual WAN, and verify local and inter-hub transit.', 'ローカル スポークを接続し、同じ Standard Virtual WAN に別リージョンのハブを作成して、ローカルおよびハブ間の転送を確認します。'),
    l('Use a separate Standard Virtual WAN managed-hub comparison with the familiar services, Operations and detached tenant. Partner has an active VNet connection; Application and Local shared service are not connected yet. After local transit, create a western hub in the same WAN and connect the prepared Regional application and Regional service VNets. Default is the built-in hub route table: connections use it for hub lookups and publish their VNet prefixes into it. No classic peerings, customer NVA, BGP or routing intent are present. “Basic” here means introductory routing, not the Basic Virtual WAN product tier.',
      '元のサービス、Operations、未接続テナントを維持し、別の Standard Virtual WAN マネージド ハブを比較します。Partner は接続済みで、Application と Local shared service は未接続です。ローカル転送の後、同じ WAN に西側ハブを作成し、準備済みの Regional application と Regional service VNet を接続します。Default は組み込みのハブ ルート テーブルで、接続はハブでのルックアップに使い、VNet プレフィックスを公開します。通常ピアリング、顧客 NVA、BGP、ルーティング意図はありません。ここでの「基礎」は入門を意味し、Basic Virtual WAN 製品階層ではありません。'), [
      t('attach-application', 25, l('Attach Application', 'Application を接続'),
        l('Create a VNet connection from Application to Managed regional virtual hub. Open the hub’s VNet connections and choose Connect Application. Keep association and propagation on Default. Virtual WAN is the service; Managed regional virtual hub is its managed regional router; the new connection joins Application to it.', 'Application から Managed regional virtual hub への VNet 接続を作成します。ハブの VNet 接続を開き、「Application を接続」を選びます。関連付けと伝達は Default のままにしてください。Virtual WAN はサービス、Managed regional virtual hub はマネージド リージョナル ルーターで、新しい接続が Application を結びます。'),
        l('Application now uses managed hub connectivity to Partner without a direct spoke peering or customer transit VM.', 'Application は直接スポーク ピアリングや顧客転送 VM なしで、マネージド ハブ経由で Partner に接続します。'),
        configured(id, wanAttachment('app'), curriculumV2Requirements[id].slice(0, 4)),
        [g('hub.configure', { hubId: 'wan-hub' }, 'Open VNet connections in Managed regional virtual hub and choose Connect Application.', 'Managed regional virtual hub の VNet 接続で「Application を接続」を選びます。')]),
      t('inspect-default', 10, l('Inspect Default transit', 'Default 転送を確認'),
        l('Open the Default route table in Managed regional virtual hub for Partner 10.22.0.0/16. Identify the VNet connection that supplies this destination.', 'Managed regional virtual hub の Default ルート テーブルで Partner 10.22.0.0/16 を確認し、この宛先を提供する VNet 接続を識別してください。'),
        l('This observation is the hub’s Default lookup context. The hub routes between VNet connections; workload subnets have their own effective-route lookups. One layer’s row is not an inspection of the other layer.', '今回確認したのはハブの Default ルックアップです。ハブは VNet 接続間をルーティングし、ワークロード サブネットは独自の実効ルートを持ちます。一方の行の確認で、もう一方の階層を確認したことにはなりません。'),
        control({ hubId: 'wan-hub', tableId: 'defaultRouteTable', prefix: '10.22.0.0/16' }), [hubRoutes('wan-hub', 'defaultRouteTable', '10.22.0.0/16')]),
      t('inspect-local-spoke', 10, l('Read the local spoke route', 'ローカル スポークのルートを確認'),
        l('In the effective routes for the Workload subnet in the Application VNet, find Partner 10.22.0.0/16 covering 10.22.1.10. Identify the managed-hub next hop. There is no direct Application–Partner peering.',
          'VNet Application の Workload サブネットの実効ルートで、10.22.1.10 を含む Partner 10.22.0.0/16 とマネージド ハブの次ホップを確認します。Application–Partner の直接ピアリングはありません。'),
        l('The subnet learns Partner through its hub connection. This is spoke evidence, not the hub Default table you inspected earlier.',
          'サブネットはハブ接続経由で Partner を学習します。これはスポークの証拠であり、先ほど確認したハブ Default テーブルとは異なります。'),
        inspect('app', 'app-work', '10.22.0.0/16', curriculumV2RegionalRequirements.slice(0, 4)),
        [routes('app', 'app-work', '10.22.0.0/16')]),
      t('create-regional-hub', 20, l('Create the second regional hub', '別リージョンのハブを作成'),
        l('Open Retail Standard Virtual WAN and choose Add hub to this WAN. Name the new hub Western regional hub and set Region to West Europe. Keep private and Internet routing intent off. Do not create another Virtual WAN: both hubs must belong to Retail Standard Virtual WAN.',
          'Retail Standard Virtual WAN を開き、「この WAN にハブを追加」を選びます。新しいハブ名を Western regional hub、Region を West Europe に設定します。プライベートとインターネットのルーティング意図は無効のままです。別の Virtual WAN は作成せず、両ハブを Retail Standard Virtual WAN に所属させます。'),
        l('Standard Virtual WAN connects its own regional hubs automatically. Merely creating two unrelated hubs or two separate Virtual WANs would not provide this transit.',
          'Standard Virtual WAN は同じ WAN 内のリージョナル ハブを自動接続します。無関係な 2 ハブや別々の Virtual WAN を作成しても、この転送は得られません。'),
        configured(id, { vwanHubs: regionalHubs }),
        [g('wan.configure', { wanId: 'retail-wan' }, 'Open Retail Standard Virtual WAN and choose Add hub to this WAN. Configure the newly opened hub.',
          'Retail Standard Virtual WAN の「この WAN にハブを追加」を選び、新しく開いたハブを設定します。')]),
      t('connect-regional-spokes', 25, l('Connect the two western spokes', '西側の 2 スポークを接続'),
        l('In Western regional hub, create VNet connections for Regional application 10.25.0.0/16 and Regional service 10.26.0.0/16 using Connect Regional application and Connect Regional service. Keep the built-in Default routing settings. Keep Application and Partner on their original hub; leave Restricted tenant disconnected. Do not add direct spoke peerings or UDRs.',
          'Western regional hub で「Regional application を接続」と「Regional service を接続」を選び、Regional application 10.25.0.0/16 と Regional service 10.26.0.0/16 の VNet 接続を作成します。組み込み Default の設定を維持します。Application と Partner は元のハブに、Restricted tenant は未接続のままにし、直接スポーク ピアリングや UDR は追加しません。'),
        l('Both new connections must terminate on the newly created hub, in the same Standard Virtual WAN. Checks preserve the original services, Operations and both tenant initiation boundaries as well as local and inter-hub routing.',
          '新しい両接続は、同じ Standard Virtual WAN 内に作成した新ハブへ接続する必要があります。元のサービス、Operations、テナントの両方向の開始境界、ローカルとハブ間のルーティングを確認します。'),
        configured(id, regionalExpected, curriculumV2RegionalRequirements, undefined, regionalConnections),
        [g('hub.configure', { hubName: 'Western regional hub' }, 'Open Western regional hub VNet connections and create both regional connections.',
          'Western regional hub の VNet 接続で、リージョン内の両接続を作成します。')]),
      t('inspect-regional-local', 10, l('Read the western local route', '西側のローカル ルートを確認'),
        l('Open effective routes for the Workload subnet in the Regional application VNet. Find Regional service 10.26.0.0/16, covering destination 10.26.1.10. Identify the next hop through Western regional hub without a direct peering.',
          'VNet Regional application の Workload サブネットの実効ルートで、Regional service 10.26.0.0/16、宛先 10.26.1.10 を確認します。直接ピアリングなしで Western regional hub を経由する次ホップを識別します。'),
        l('The two western spokes communicate through their own hub. Automatic checks also retain the original local service and tenant boundaries.',
          '西側の 2 スポークは同じハブを経由して通信します。元のローカル サービスとテナント境界も自動確認します。'),
        regionalObservation('regional-app', 'regional-app-work'),
        [routes('regional-app', 'regional-app-work', '10.26.0.0/16')]),
      t('inspect-cross-hub', 15, l('Read the inter-hub spoke route', 'ハブ間のスポーク ルートを確認'),
        l('Now inspect effective routes for the Workload subnet in the Application VNet for the same Regional service 10.26.0.0/16 and destination 10.26.1.10. Compare its source-side next hop with the western local observation. The source sends to Managed regional virtual hub; same-WAN hub transit reaches Western regional hub and its connected service.',
          '次に VNet Application の Workload サブネットの実効ルートで、同じ Regional service 10.26.0.0/16 と宛先 10.26.1.10 を確認し、送信元側の次ホップを西側のローカル観測と比較します。送信元は Managed regional virtual hub に送信し、同じ WAN のハブ間転送で Western regional hub と接続サービスに到達します。'),
        l('The observed source route and modeled request/reply checks support this exact two-hub conversation. Ordinary VNet peering is still nontransitive; Standard Virtual WAN supplies the managed transit. This is modeled routing, not live delivery or a firewall permission test.',
          '送信元ルートの観測とモデル化された要求・応答の確認が、この 2 ハブ間通信を裏付けます。通常の VNet ピアリングは非推移的なままで、Standard Virtual WAN が転送を提供します。これはモデル化されたルーティングであり、実通信やファイアウォール許可のテストではありません。'),
        regionalObservation('app', 'app-work'),
        [routes('app', 'app-work', '10.26.0.0/16')]),
      t('transit', 15, l('Explain the managed alternative', 'マネージドの代替を説明'),
        l('Use the local and inter-hub spoke routes you observed. Compare these connected-spoke conversations with the earlier Application–Partner–Restricted tenant peering chain, where ordinary VNet peering did not provide transit.', '観測したローカルとハブ間のスポーク ルートを使い、通常 VNet ピアリングが転送を提供しなかった前の Application–Partner–Restricted tenant の連鎖と比較してください。'),
        l('The Standard virtual hub provides managed spoke transit. A VNet connection is not a new direct peering between every pair of spokes.', 'Standard 仮想ハブがマネージド スポーク転送を提供します。VNet 接続はすべてのスポーク間に直接ピアリングを作成するものではありません。'),
        quiz(l('What explains both the local and inter-hub spoke routes you observed?', '観測したローカルとハブ間のスポーク ルートは、どちらも何によって成立しますか？'),
          l('VNet connections reach the local hubs; same-WAN hub transit carries the remote prefixes.', 'VNet 接続がローカル ハブへ接続し、同じ WAN のハブ間転送がリモート プレフィックスを伝えます。'),
          l('VNet connections reach the local hubs; workload UDRs carry the remote prefixes between hubs.', 'VNet 接続がローカル ハブへ接続し、ワークロード UDR がハブ間でリモート プレフィックスを伝えます。'),
          l('The managed hubs route between VNet connections and exchange routes within the same Standard Virtual WAN.', 'マネージド ハブが VNet 接続間をルーティングし、同じ Standard Virtual WAN 内でルートを交換します。'),
          l('No workload UDRs were added. The same-WAN managed hubs supply inter-hub transit; ordinary peering behavior has not changed.', 'ワークロード UDR は追加していません。同じ WAN のマネージド ハブがハブ間転送を提供し、通常ピアリングの動作は変わっていません。'), { id: 'choice-a', position: 'second' })),
      t('checkpoint', 25, l('Add a third spoke without peerings', 'ピアリングなしで 3 つ目を追加'),
        l('Create a VNet connection from Local shared service to Managed regional virtual hub using Connect Local shared service in the hub’s VNet connections. Keep association and propagation on Default. Verify Application–Partner, Application–Local shared service, Operations and both tenant initiation boundaries without direct spoke peerings.', 'ハブの VNet 接続で「Local shared service を接続」を選び、Local shared service から Managed regional virtual hub への VNet 接続を作成します。関連付けと伝達は Default のまま、直接スポーク ピアリングを追加せず、Application–Partner、Application–Local shared service、Operations、両テナント開始境界を検証します。'),
        l('A third original spoke now participates in managed transit through its connection. This checkpoint verifies the declared conversations; it does not certify every possible spoke or security policy.', '3 つ目の元のスポークが接続経由でマネージド転送に参加します。このチェックポイントは宣言された通信を検証し、あらゆるスポークやセキュリティ ポリシーを認定するものではありません。'),
        configured(id, { ...wanAttachment('shared'), vnetPeerings: [] }, curriculumV2Requirements[id]),
        [g('hub.configure', { hubId: 'wan-hub' }, 'Open VNet connections in Managed regional virtual hub and choose Connect Local shared service.', 'Managed regional virtual hub の VNet 接続で「Local shared service を接続」を選びます。')]),
    ])
}

{
  const id = 'v2-secured-wan', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  chapter(id, l('C04 · Managed private inspection', 'C04 · マネージド プライベート検査'),
    l('Apply private routing intent through hub Azure Firewall using Default connections.', 'Default 接続でハブ Azure Firewall のプライベート ルーティング意図を適用します。'),
    l('Continue the managed pattern in a prepared snapshot: Application and Partner have active connections, Local shared service and tenant are not connected, and hub Azure Firewall is ready. Existing connections use Default. Private intent is off; no custom tables, hybrid gateways, NVA or Internet policy are introduced.',
      '準備済みスナップショットでマネージド構成を継続します。Application と Partner は接続済み、Local shared service とテナントは未接続で、ハブ Azure Firewall は準備済みです。既存の接続は Default を使用します。プライベート意図は無効で、カスタム テーブル、ハイブリッド ゲートウェイ、NVA、インターネット ポリシーは導入しません。'), [
      t('inspect-unsecured', 10, l('Observe Partner before private policy', 'プライベート ポリシー適用前の Partner を観測'),
        l('Before enabling private routing intent, open effective routes for the Workload subnet in the Application VNet for Partner 10.22.1.10. Find the selected 10.22.0.0/16 route and managed-hub next hop. The prepared firewall alone does not steer this conversation through inspection.',
          'プライベート ルーティング意図を有効にする前に、VNet Application の Workload サブネットの実効ルートで Partner 10.22.1.10 を確認します。選択された 10.22.0.0/16 とマネージド ハブの次ホップを探します。ファイアウォールを準備しただけでは、この通信は検査へ誘導されません。'),
        l('With private intent off, the spoke learns the specific Partner /16 through the hub. Record the prefix and next hop: you will inspect this same destination again after enabling the policy.',
          'プライベート意図が無効な状態では、スポークはハブ経由で Partner の個別 /16 を学習します。ポリシー有効化後に同じ宛先を再確認するため、プレフィックスと次ホップを読み取ります。'),
        { kind: 'routes.inspected', params: {
          vnetId: 'app', subnetId: 'app-work', prefix: '10.22.0.0/16',
          expected: { udrTables: [], vnetPeerings: [], vwanHubs: [{ id: 'wan-hub', routingIntent: { private: false, internet: false } }] },
          selectedRoutes: [{ vnetId: 'app', subnetId: 'app-work', prefix: '10.22.0.0/16', destinationAddress: '10.22.1.10', nextHopResourceId: 'wan-hub' }],
          requirements: curriculumV2Requirements['v2-wan'].slice(0, 4),
        } }, [routes('app', 'app-work', '10.22.0.0/16')]),
      t('private-intent', 25, l('Enable private routing intent', 'プライベート ルーティング意図を有効化'),
        l('Enable Managed regional virtual hub’s private routing intent through hub Azure Firewall. Keep Internet intent off. The policy manages Default association and None propagation; do not override those connection settings.', 'hub Azure Firewall を使用する Managed regional virtual hub のプライベート ルーティング意図を有効にし、インターネット意図は無効のままにします。ポリシーが関連付けを Default、伝達を None に管理します。接続設定を上書きしないでください。'),
        l('The original private communication now traverses the managed hub firewall in both directions. Managed None propagation uses the security appliance routing domain; it is not manual connection isolation.', '元のプライベート通信が両方向でマネージド ハブ ファイアウォールを通ります。管理された None 伝達はセキュリティ アプライアンスのルーティング ドメインを使用し、接続の手動分離ではありません。'),
        configured(id, {
          vwanHubs: [{ id: 'wan-hub', firewall: { id: 'hub-firewall' }, routingIntent: { private: true, internet: false } }],
          vnets: ['app', 'partner'].flatMap((vnetId) => wanAttachment(vnetId, 'noneRouteTable').vnets),
        }, curriculumV2Requirements[id].slice(0, 4)),
        [g('hub.configure', { hubId: 'wan-hub' }, 'Enable private routing intent only.', 'プライベート ルーティング意図のみを有効にします。')]),
      t('verify-original', 10, l('Inspect the original private workload route', '元のプライベート ワークロード ルートを確認'),
        l('Reopen effective routes for the Workload subnet in the Application VNet for the same Partner destination 10.22.1.10. Find the selected private-policy 10.0.0.0/8 route toward the hub firewall instead of the earlier Partner /16. Read its prefix and next-hop detail; a fresh observation is required after the edit.',
          '同じ Partner 宛先 10.22.1.10 について、VNet Application の Workload サブネットの実効ルートを再度開きます。先ほどの Partner /16 ではなく、ハブ ファイアウォールへ向かうプライベート ポリシーの 10.0.0.0/8 が選択されることを確認します。変更後の新しい観測でプレフィックスと次ホップの詳細を読み取ります。'),
        l('Private intent changes the selected coverage from Partner /16 to the private-policy /8. Both routes use the managed hub as the spoke-side resource; the policy adds firewall steering inside it. Request/reply routing and retained boundaries are checked, not firewall permissions, NAT, sessions or live delivery.',
          'プライベート意図により、選択範囲が Partner /16 からポリシーの /8 に変わります。どちらもスポーク側のリソースはマネージド ハブですが、ポリシーにより内部でファイアウォールへ誘導されます。要求・応答ルーティングと境界を確認しており、ファイアウォール許可、NAT、セッション、実通信は評価しません。'),
        { kind: 'routes.inspected', params: {
          vnetId: 'app', subnetId: 'app-work', prefix: '10.0.0.0/8',
          expected: { udrTables: [], vnetPeerings: [], vwanHubs: [{ id: 'wan-hub', routingIntent: { private: true, internet: false } }] },
          selectedRoutes: [{ vnetId: 'app', subnetId: 'app-work', prefix: '10.0.0.0/8', destinationAddress: '10.22.1.10', nextHopResourceId: 'wan-hub' }],
          requirements: curriculumV2Requirements[id].slice(0, 4),
        } }, [routes('app', 'app-work', '10.0.0.0/8')]),
      t('inspect-publication', 10, l('Inspect the managed connection policy', '管理された接続ポリシーを確認'),
        l('Click the VNet connection between Application and Managed regional virtual hub on the canvas to open its configuration. Read the disabled Managed by routing intent controls: Associated table is Default and Propagated tables selects None, not Default. Keep both controls visible. These are connection configuration, not effective routes for the Workload subnet in the Application VNet or the hub Default table contents.',
          'キャンバスで Application と Managed regional virtual hub の間の VNet 接続をクリックし、接続設定を開きます。「ルーティング意図で管理」の無効化されたコントロールで、関連付けテーブルが Default、伝達先が Default ではなく None であることを読み取り、両方を表示します。これは接続設定であり、VNet Application の Workload サブネットの実効ルートやハブ Default テーブルの内容とは異なります。'),
        l('Association chooses the hub lookup context. Private intent manages propagation as None while the security-appliance routing domain carries private transit. None here is not proof of isolation. Configuration, spoke routes and hub table rows answer different questions; Internet intent is still off.',
          '関連付けはハブのルックアップ先を決めます。プライベート意図が伝達を None に管理し、セキュリティ アプライアンスのルーティング ドメインでプライベート転送を行います。この None は分離の証拠ではありません。接続設定、スポークのルート、ハブのテーブル行は異なる問いに答えます。インターネット意図は無効のままです。'),
        { kind: 'configuration.inspected', params: {
          hubId: 'wan-hub', vnetId: 'app',
          expected: { ...wanAttachment('app', 'noneRouteTable'),
            vwanHubs: [{ id: 'wan-hub', routingIntent: { private: true, internet: false } }] },
          requirements: curriculumV2Requirements[id].slice(0, 4),
        } }, [g('connection-routing.open', { hubId: 'wan-hub', vnetId: 'app' },
          'Click the Application–Managed regional virtual hub VNet connection on the canvas. Read Associated table and Propagated tables together in its connection inspector.',
          'キャンバスで Application–Managed regional virtual hub の VNet 接続をクリックします。接続インスペクターで関連付けテーブルと伝達先テーブルを同時に確認します。')]),
      t('placement', 15, l('Compare Firewall placement', 'Firewall の配置を比較'),
        l('Use the before/after routes for the Workload subnet in the Application VNet and the managed connection settings you just observed. Compare this with the earlier customer-managed hub-and-spoke design: Azure Firewall in AzureFirewallSubnet, steered by workload UDRs.',
          '観測した VNet Application の Workload サブネットの適用前後のルートと管理された接続設定を使い、AzureFirewallSubnet 内の Azure Firewall へワークロード UDR で誘導した前の顧客管理ハブ アンド スポーク設計と比較します。'),
        l('Both designs use Azure Firewall. Here private routing intent changes spoke coverage and manages the connection routing settings; it does not require copying workload UDRs or prove the firewall permits a session.',
          'どちらも Azure Firewall を使います。今回はプライベート ルーティング意図がスポークのルート範囲と接続設定を管理するため、ワークロード UDR の複製は不要です。ただし、セッションの許可を証明するものではありません。'),
        quiz(l('Compared with the customer-managed hub-and-spoke design, what supplied the private steering you observed here?', '顧客管理ハブ アンド スポーク設計と比べ、今回観測したプライベート誘導は何が提供しましたか？'),
          l('The earlier design uses workload UDRs; this design uses private hub routing policy.', '前の設計はワークロード UDR を使い、今回の設計はハブのプライベート ルーティング ポリシーを使います。'),
          l('The earlier design uses workload UDRs; this design uses workload UDRs plus hub policy.', '前の設計はワークロード UDR を使い、今回の設計はワークロード UDR とハブ ポリシーを併用します。'),
          l('The before/after route coverage and managed Default/None settings are evidence of the private hub policy.', '適用前後のルート範囲と管理された Default/None 設定は、プライベート ハブ ポリシーの証拠です。'),
          l('The workload route changed without adding a UDR; the private hub policy supplied the steering.', 'UDR を追加せずにワークロードのルートが変化し、プライベート ハブ ポリシーが誘導を提供しました。'), { id: 'choice-b', position: 'first' })),
      t('attach-service', 25, l('Attach the new private spoke', '新しいプライベート スポークを接続'),
        l('Create a VNet connection from Local shared service to Managed regional virtual hub using Connect Local shared service in the hub’s VNet connections. The active private routing policy applies Default association and None propagation to the new connection; do not override those settings. Do not add a workload firewall UDR or direct spoke peering.', 'ハブの VNet 接続で「Local shared service を接続」を選び、Local shared service から Managed regional virtual hub への VNet 接続を作成します。有効なプライベート ルーティング ポリシーが新しい接続に Default の関連付けと None の伝達を適用するため、上書きしないでください。ワークロード ファイアウォール UDR や直接スポーク ピアリングは追加しません。'),
        l('The new private spoke inherits managed private steering through the hub policy. No per-spoke UDR was needed for this Default-table pattern.', '新しいプライベート スポークがハブ ポリシーによるマネージド誘導を利用します。この Default 構成にはスポークごとの UDR は不要でした。'),
        configured(id, { ...wanAttachment('shared', 'noneRouteTable'), udrTables: [], vnetPeerings: [] }, curriculumV2Requirements[id]),
        [g('hub.configure', { hubId: 'wan-hub' }, 'Open VNet connections in Managed regional virtual hub and choose Connect Local shared service.', 'Managed regional virtual hub の VNet 接続で「Local shared service を接続」を選びます。')]),
      t('checkpoint', 15, l('Explain policy scope', 'ポリシーの範囲を説明'),
        l('Explain why the newly attached Local shared service communication is privately inspected and what this routing result does not say about Internet traffic.', '新たに接続した Local shared service との通信が検査される理由と、この結果がインターネット トラフィックについて説明しない点を述べてください。'),
        l('Private routing intent governs the declared private Default connections, including Local shared service. Internet policy is still off. Firewall/NSG permission checks are separate from routing evidence.', 'プライベート ルーティング意図は Local shared service を含む宣言済みのプライベート Default 接続に適用されます。インターネット ポリシーは無効のままで、ファイアウォール/NSG の許可はルーティング証拠とは別に確認します。'),
        quiz(l('What does the private policy imply for the new Local shared service connection?', 'プライベート ポリシーは、新しい Local shared service 接続のどの通信に適用されますか？'),
          l('Local shared service’s private paths use the firewall; Internet steering needs a separate policy.', 'Local shared service のプライベート経路はファイアウォールを使い、インターネット誘導には別のポリシーが必要です。'),
          l('Local shared service’s private paths use the firewall; Internet steering uses the same private policy.', 'Local shared service のプライベート経路はファイアウォールを使い、インターネット誘導も同じプライベート ポリシーを使います。'),
          l('Private and Internet routing intent are separate. Only the private policy is enabled here.', 'プライベートとインターネットのルーティング意図は別です。ここではプライベート ポリシーだけが有効です。'), l('Enabling the private policy does not enable Internet steering; Internet intent remains off.', 'プライベート ポリシーの有効化でインターネット誘導が有効になるわけではなく、インターネット意図は無効のままです。'), { id: 'choice-a', position: 'second' })),
    ])
}

hybridChapters()

{
  const id = 'v2-nva-ha', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  const packetGuide = g('packet-probe.open', { vnetId: 'application' }, 'Open Flow explorer and add traffic details. Choose Exact curriculum probe for Application client 10.81.1.10 → Remote server 10.82.1.10, TCP source port 49152 and destination port 443. Choose Run explicitly and inspect the shared Path, including its forward and reply lanes and per-hop evidence. Adding traffic details allows source-port editing; choosing a preset alone does not run or complete the task.', 'フロー エクスプローラーを開き、トラフィックの詳細を追加します。正確なカリキュラム プローブを選ぶと、Application client 10.81.1.10 → Remote server 10.82.1.10、TCP 送信元ポート 49152、宛先ポート 443 が設定されます。「実行」を明示的に選び、往路と復路のレーン、ホップごとの証拠を含む共有 Path を確認します。トラフィックの詳細で送信元ポートを編集できます。プリセットの選択だけでは実行や課題完了になりません。')
  const steering = {
    vnets: [{ id: 'hub', appliances: [
      { id: 'primary', subnetId: 'nva-subnet', privateIp: '10.80.1.4' },
      { id: 'standby', subnetId: 'nva-subnet', privateIp: '10.80.1.5' },
    ] }],
    udrTables: [
      { id: 'application-steering', routes: [{ id: 'application-path', prefix: '10.82.0.0/16', nextHopType: 'VirtualAppliance', nextHopIp: '10.80.1.10', enabled: true }] },
      { id: 'remote-steering', routes: [{ id: 'remote-path', prefix: '10.81.0.0/16', nextHopType: 'VirtualAppliance', nextHopIp: '10.80.1.10', enabled: true }] },
    ],
    inventory: { workloads: ['primary', 'standby'].map((id) => ({ id: `${id}-vm`, backingDeviceId: id, nicIds: [`${id}-nic`] })),
      nics: ['primary', 'standby'].map((id, index) => ({ id: `${id}-nic`, owner: { kind: 'vnet', id: 'hub' },
        ipConfigurations: [{ id: `${id}-ip`, subnetId: 'nva-subnet', privateIp: `10.80.1.${index + 4}`, primary: true }] })),
      loadBalancers: [{ id: 'transit-lb',
      frontends: [{ id: 'transit-vip', subnetId: 'nva-subnet', privateIp: '10.80.1.10' }],
      pools: [{ id: 'transit-pool', members: [
        { workloadId: 'primary-vm', nicId: 'primary-nic', ipConfigurationId: 'primary-ip' },
        { workloadId: 'standby-vm', nicId: 'standby-nic', ipConfigurationId: 'standby-ip' },
      ] }],
      rules: [{ id: 'transit-rule', frontendId: 'transit-vip', poolId: 'transit-pool', probeId: 'transit-probe',
        haPorts: true, floatingIp: true, protocol: 'all', frontendPort: 0, backendPort: 0, haPortsForwarding: 'preserve-tuple' }],
    }] },
  }
  const health = { inventory: { ...steering.inventory, loadBalancers: [{ ...steering.inventory.loadBalancers[0], probes: [{ id: 'transit-probe', health: [
    { target: { workloadId: 'primary-vm', nicId: 'primary-nic', ipConfigurationId: 'primary-ip' }, status: 'unhealthy' },
    { target: { workloadId: 'standby-vm', nicId: 'standby-nic', ipConfigurationId: 'standby-ip' }, status: 'healthy' },
  ] }] }] } }
  chapter(id, l('C10 · Vendor inspection makes HA yours', 'C10 · ベンダー検査の HA 責任'),
    l('Start with active/active HA-ports steering, repair the reply and compare a degraded health snapshot.', 'アクティブ/アクティブ HA ポート誘導から始め、応答を修復して縮退ヘルス状態と比較します。'),
    l('A fictional vendor-only stateful inspection requirement motivates this separate NVA comparison, not an Azure Firewall upgrade or a VWAN prerequisite. The vendor requires request and reply to use the same eligible NVA. Both NVA 1 (10.80.1.4) and NVA 2 (10.80.1.5) start healthy in an active/active pool: each can answer its own health probe, with no active-only responder coordination. Active/standby is an alternative requiring vendor-specific role-aware health coordination. The simulator selects a stable original ID, not Azure’s per-flow hash, so one traced flow does not demonstrate load distribution. Application client 10.81.1.10 and Remote server 10.82.1.10 are the original endpoints; existing ER/Warehouse connectivity is context. The two NVAs and floating HA-ports Transit VIP 10.80.1.10 share NVA transit 10.80.1.0/24; GatewaySubnet remains separate. This is a teaching layout, not a universal subnet requirement. Inspect both directions before changing steering or health. Operations works and tenant is detached. Ungraded: a separate public Standard LB provides TCP/UDP outbound SNAT for each NVA’s own Internet traffic using illustrative IP 203.0.113.80, independently of private probe health. It supplies no public inbound rule or workload-transit Internet HA; guest SNAT/steering and vendor session resilience need separate qualification. Azure Route Server exchanges BGP routes but does not forward traffic or replicate vendor sessions.',
      '架空のベンダー専用ステートフル検査要件のため、Azure Firewall のアップグレードや VWAN の前提ではない別の NVA 比較を行います。ベンダーは要求と応答で同じ適格 NVA を使うことを求めます。NVA 1 (10.80.1.4) と NVA 2 (10.80.1.5) は両方 healthy のアクティブ/アクティブ プールで開始し、各 NVA が自身のプローブに応答できます。アクティブ側だけが応答する調整は不要です。代替のアクティブ/スタンバイにはベンダー固有の役割連動ヘルス調整が必要です。シミュレーターは Azure のフロー単位ハッシュではなく安定した元 ID で選択するため、1 フローのトレースは負荷分散の証明ではありません。元のエンドポイントは Application client 10.81.1.10 と Remote server 10.82.1.10 で、既存 ER/Warehouse 接続は背景です。両 NVA と浮動 HA ポート Transit VIP 10.80.1.10 は NVA transit 10.80.1.0/24 を共有し、GatewaySubnet は分離します。これは教材の配置例で、普遍的なサブネット要件ではありません。誘導やヘルス変更前に両方向を確認してください。Operations は正常、テナントは未接続です。無採点の別パブリック Standard LB が例示 IP 203.0.113.80 で各 NVA 自身の TCP/UDP インターネット通信に送信 SNAT を提供し、プライベート プローブのヘルスから独立しています。パブリック受信やワークロード中継のインターネット HA は提供しません。ゲスト SNAT・誘導とベンダー セッション回復性は別途検証が必要です。Azure Route Server は BGP ルートを交換しますが、転送やセッション複製は行いません。'), [
      t('responsibilities', 15, l('Identify customer HA responsibilities', '顧客 HA 責任を識別'),
        l('Compare the prepared vendor NVA pair with the earlier Azure Firewall deployments in a customer-managed hub VNet and a managed Virtual WAN hub. Identify which responsibilities now belong to the customer.', '準備済みベンダー NVA ペアと、前の顧客管理ハブ VNet およびマネージド Virtual WAN ハブの Azure Firewall 配置を比較し、新たな顧客責任を識別してください。'),
        l('NVA instances, health eligibility, forwarding, steering and vendor state compatibility need customer design. Routine NIC forwarding and peering permissions are already prepared; two VMs alone do not create stateful resilience.', 'NVA インスタンス、ヘルス適格性、転送、誘導、ベンダー状態互換性は顧客設計が必要です。通常 NIC 転送とピアリング許可は準備済みで、2 VM だけではステートフル回復性は成立しません。'),
        quiz(l('What changes with customer-managed NVAs?', '顧客管理 NVA で変わるものは？'),
          l('The customer designs health and steering; NVA session continuity depends on vendor capabilities.', '顧客がヘルスと誘導を設計し、NVA のセッション継続はベンダー機能に依存します。'),
          l('The customer designs steering; the load balancer supplies health coordination and NVA session state.', '顧客が誘導を設計し、ロード バランサーがヘルスの調整と NVA のセッション状態を提供します。'),
          l('The customer configures health and steering; session continuity needs appropriate vendor support.', '顧客がヘルスと誘導を設定し、セッション継続には適切なベンダー対応が必要です。'), l('Backend selection does not design customer health checks or replicate NVA session state.', 'バックエンド選択で顧客のヘルス チェックが設計されたり、NVA セッション状態が複製されたりするわけではありません。'), { id: 'choice-b', position: 'second' }), [network('hub')]),
      t('inspect-packet', 10, l('Inspect the original selected backend', '元の選択バックエンドを確認'),
        l('Open Flow explorer, add traffic details, choose Exact curriculum probe, then choose Run: Application client 10.81.1.10 to Remote server 10.82.1.10, TCP source port 49152 and destination port 443. Inspect the shared Path and selected request backend without changing health or return policy.', 'フロー エクスプローラーを開き、トラフィックの詳細を追加して正確なカリキュラム プローブを選び、「実行」を選択します。Application client 10.81.1.10 から Remote server 10.82.1.10 へ、TCP 送信元ポート 49152、宛先ポート 443 です。ヘルスや応答ポリシーを変えず、共有 Path と選択された要求バックエンドを確認します。'),
        l('Both backends are eligible. The simulator’s stable-ID selection chooses NVA 1 for this request, not an active-only role. This observation is not yet a symmetric HA qualification or evidence of Azure load distribution.', '両バックエンドが適格です。この要求ではシミュレーターの安定 ID 選択が NVA 1 を選びますが、アクティブ専用の役割ではありません。対称 HA や Azure の負荷分散の証明ではありません。'),
        { kind: 'packet.inspected', params: { vnetId: 'application', packet: curriculumV2Packet, requirements: invariantRequirements(id) } }, [packetGuide]),
      t('predict-reply', 15, l('Predict the independent reply backend', '独立した応答バックエンドを予測'),
        l('Read the return route for 10.81.0.0/16 in subnet Remote workload in VNet Partner and compare it with the completed probe’s reply trace. Identify the unrepaired reply next hop.', 'VNet Partner の Remote workload サブネットで 10.81.0.0/16 の応答ルートを読み、完了したプローブの応答トレースと比較して、未修復の応答次ホップを識別してください。'),
        l('The original reply UDR targets NVA 2 10.80.1.5 directly. Both NVAs are healthy, but selecting NVA 1 for the request does not rewrite Partner’s independent route or guarantee flow symmetry.', '元の応答 UDR は NVA 2 10.80.1.5 を直接指定します。両 NVA が正常でも、要求側の NVA 1 選択は Partner の独立ルートを書き換えず、対称性も保証しません。'),
        quiz(l('Where does the unrepaired reply steer?', '未修復の応答はどこへ向かいますか？'),
          l('NVA 2 10.80.1.5, selected independently by Partner’s return UDR.', 'Partner の応答 UDR が独立して選ぶ NVA 2 10.80.1.5 です。'),
          l('NVA 1 10.80.1.4, reused from the request’s load-balancer selection.', '要求側のロード バランサー選択を引き継ぐ NVA 1 10.80.1.4 です。'),
          l('Reply lookup uses its own UDR.', '応答ルックアップは独自 UDR を使います。'), l('A selected forward backend does not install the reverse route.', '要求バックエンドの選択は逆ルートを作成しません。'), { id: 'choice-a', position: 'second' }),
        [routes('remote', 'remote-work', '10.81.0.0/16')]),
      t('diagnose', 35, l('Diagnose asymmetric steering', '非対称誘導を診断'),
        l('Explain the routing mechanism behind the two different NVA selections. Keep the original endpoint addresses, health state and working Operations path unchanged.', '要求と応答で異なる NVA が選ばれるルーティング方式を説明してください。元のエンドポイント アドレス、ヘルス状態、正常な Operations 経路は変えないでください。'),
        l('The asymmetric direct reply pin bypasses the HA-ports selection mechanism. More instances or a forward route alone cannot repair that boundary.', '非対称の直接応答固定が HA ポート選択方式を迂回しています。インスタンス増加や要求ルートだけではこの境界を修復できません。'),
        quiz(l('Which routing mechanism explains the two different NVA selections?', '要求と応答で異なる NVA が選ばれるのは、どのルーティング方式によるものですか？'),
          l('Partner’s reply UDR names a backend IP, bypassing shared frontend selection.', 'Partner の応答 UDR がバックエンド IP を指定し、共有フロントエンドの選択を迂回しています。'),
          l('Partner’s reply UDR must name a backend IP because the HA-ports frontend only handles requests.', 'HA ポート フロントエンドは要求だけを扱うため、Partner の応答 UDR はバックエンド IP を指定する必要があります。'),
          l('The return UDR bypasses the shared frontend’s flow-symmetric selection by naming a backend directly.', '応答 UDR はバックエンドを直接指定し、共有フロントエンドのフロー対称な選択を迂回します。'), l('The prepared HA-ports layout supports flow-symmetric selection for both directions through the shared VIP. A direct backend next hop bypasses that selection.', '準備済み HA ポート構成は、共有 VIP を通る両方向でフロー対称な選択に対応します。バックエンドを直接次ホップにすると、その選択を迂回します。'), { id: 'choice-b', position: 'first' })),
      t('repair-return', 25, l('Repair reply through the shared frontend', '共有フロントエンド経由の応答を修復'),
        l('In VNet Partner, edit Independent remote return, the route table attached to subnet Remote workload. Set the existing Application return UDR (10.81.0.0/16) to next hop VirtualAppliance, IP 10.80.1.10 (Transit VIP), not NVA 1’s IP. Keep Application transit, LB identities and both backends healthy. Verify the exact packet, NVA 1 on both legs, Operations and tenant boundaries.', 'VNet Partner の Remote workload サブネットに関連付いた Independent remote return を編集し、既存 Application return UDR (10.81.0.0/16) の次ホップを VirtualAppliance、IP を Transit VIP 10.80.1.10 に設定します。NVA 1 の IP は使いません。Application transit、LB ID、両バックエンド healthy を維持し、正確なパケット、両方向 NVA 1、Operations、テナント境界を検証してください。'),
        l('Both UDRs now steer through the shared VIP. In Azure, this single internal Standard LB with one frontend, one backend pool and single-NIC/single-IP NVAs supports HA-ports flow-symmetric hashing: a TCP five-tuple and its reverse select the same healthy NVA while configuration and backend eligibility remain stable. The separate public LB handles only NVA-originated outbound traffic, not this private flow. Symmetry is not guaranteed across different LBs, backend pools or frontend IP configurations. This model instead uses stable-ID selection, choosing NVA 1 here; it does not reproduce Azure’s hash, live health transitions or vendor session replication.',
          '両 UDR が共有 VIP を経由するようになりました。Azure では、この単一の内部 Standard LB、1 フロントエンド、1 バックエンド プール、各 NVA が単一 NIC・単一 IP 構成という配置で、HA ポートのフロー対称ハッシュがサポートされます。設定とバックエンド適格性が一定なら、TCP の 5 タプルとその逆方向は同じ正常な NVA を選びます。別のパブリック LB は NVA 自身の送信通信だけを扱い、このプライベート フローには関与しません。異なる LB、バックエンド プール、フロントエンド IP 構成をまたぐ対称性は保証されません。このモデルは代わりに安定 ID で NVA 1 を選び、Azure のハッシュ、実ヘルス移行、ベンダー セッション複製は再現しません。'),
        configured(id, { ...steering, inventory: { ...steering.inventory, loadBalancers: [{ ...steering.inventory.loadBalancers[0], probes: [{ id: 'transit-probe', health: [
          { target: { workloadId: 'primary-vm', nicId: 'primary-nic', ipConfigurationId: 'primary-ip' }, status: 'healthy' },
          { target: { workloadId: 'standby-vm', nicId: 'standby-nic', ipConfigurationId: 'standby-ip' }, status: 'healthy' },
        ] }] }] } }, curriculumV2HaRequirements('primary')),
        [g('route-table.configure', { vnetId: 'remote', subnetId: 'remote-work', routeTableId: 'remote-steering', routeId: 'remote-path' },
          'Edit the independent Partner return policy.', 'Partner の独立した応答ポリシーを編集します。')]),
      t('standby-snapshot', 25, l('Declare a degraded active/active snapshot', 'アクティブ/アクティブの縮退状態を宣言'),
        l('Open Transit hub’s VNet detail. Right-click NVA 1 and choose Declare LB backend health (select Transit LB if more than one LB is listed). In Declared transit health, mark NVA 1 unhealthy and leave NVA 2 healthy. Do not edit either repaired UDR, frontend, pool or HA-ports rule.', 'Transit hub の VNet 詳細を開きます。NVA 1 を右クリックして「LB バックエンドの正常性を宣言」を選びます（複数の LB が表示される場合は Transit LB を選択）。Declared transit health で NVA 1 を unhealthy、NVA 2 を healthy のままにします。修復済みの両 UDR、フロントエンド、プール、HA ポート規則は編集しません。'),
        l('NVA 2 is the only eligible backend in this degraded active/active pool. It was already healthy, not a standby promoted by a coordinated responder. Both directions still use the shared VIP. This is a new steady-state declaration, not a live failover experiment.', '縮退したアクティブ/アクティブ プールでは NVA 2 だけが適格です。元から healthy であり、調整された応答側によって昇格した待機系ではありません。両方向とも共有 VIP を維持します。新しい定常状態の宣言で、実フェイルオーバー実験ではありません。'),
        configured(id, { ...steering, ...health }, curriculumV2HaRequirements('standby')),
        [g('load-balancer.configure', { vnetId: 'hub', loadBalancerId: 'transit-lb' }, 'Edit the original Transit LB health-probe declarations.', '元の Transit LB のヘルス プローブ宣言を編集します。')]),
      t('inspect-standby', 10, l('Re-run the unchanged original packet', '変更していない元のパケットを再実行'),
        l('Run a new completed native trace of the same original TCP 49152→443 packet. Verify NVA 2 in both directions using unchanged steering; do not reuse the first state’s trace.', '同じ元の TCP 49152→443 パケットを新たにトレースして完了させ、変更していない誘導で両方向 NVA 2 を確認してください。最初の状態のトレースは再利用しません。'),
        l('The original VM/NIC tuple now uses NVA 2 on both legs. Active/active and degraded evidence belong to different snapshots; neither proves existing sessions survive a real failure.', '元の VM/NIC タプルが両方向 NVA 2 を使用します。アクティブ/アクティブと縮退の証拠は別スナップショットに属し、実障害で既存セッションが継続する証明ではありません。'),
        { kind: 'packet.inspected', params: { vnetId: 'application', packet: curriculumV2Packet, requirements: curriculumV2HaRequirements('standby') } }, [packetGuide]),
      t('checkpoint', 15, l('Explain two-state steering, not hard pins', '固定ではなく 2 状態誘導を説明'),
        l('Explain why pinning the reply to NVA 1 could pass this model’s first snapshot but not the degraded snapshot.', '応答を NVA 1 に固定すると、このモデルの最初の状態では通っても縮退状態には合格できない理由を説明してください。'),
        l('Both directions keep the shared VIP. Azure’s flow-symmetric HA-ports hashing in this supported single internal LB layout maps a TCP five-tuple and its reverse to the same healthy NVA within each stable configuration/eligible set. Health determines eligibility; it does not alone ensure symmetry. The model uses declared health and stable-ID selection, not Azure’s hash, as eligibility changes from two NVAs to one. A direct NVA 1 pin fails in the degraded snapshot. This is not a symmetry guarantee across LBs, pools or frontend IP configurations. Active/standby needs role-aware probes; load distribution, live convergence and vendor session survival remain untested.',
          '両方向は共有 VIP を維持します。このサポート対象の単一内部 LB 構成では、Azure の HA ポートのフロー対称ハッシュにより、設定と適格集合が一定の間、TCP の 5 タプルとその逆方向は同じ正常な NVA を選びます。ヘルスは適格性を決めるもので、それだけで対称性を保証しません。モデルは Azure のハッシュではなく、宣言ヘルスと安定 ID 選択で適格 NVA が 2 台から 1 台になる状態を比較します。NVA 1 への直接固定は縮退状態で失敗します。LB、プール、フロントエンド IP 構成をまたぐ対称性の保証ではありません。アクティブ/スタンバイには役割連動プローブが必要で、負荷分散、実収束、ベンダー セッション継続は未検証です。'),
        quiz(l('Why does shared-VIP steering support flow symmetry in this Azure layout and qualify both modeled snapshots?', 'この Azure 構成で共有 VIP 誘導がフロー対称性を支え、両モデル状態に合格する理由は？'),
          l('Both directions use the shared HA-ports VIP; flow-symmetric hashing selects the same healthy NVA for a TCP flow and its reverse.', '両方向が共有 HA ポート VIP を使い、フロー対称ハッシュが TCP フローとその逆方向に同じ正常な NVA を選びます。'),
          l('The reply keeps the preferred backend IP next hop; declared health moves that IP to standby.', '応答は主系バックエンド IP を次ホップとして維持し、宣言したヘルスがその IP を待機系へ移します。'),
          l('Correct: both UDRs use the same HA-ports VIP. In this supported Azure layout, flow-symmetric hashing maps the TCP tuple and its reverse to one healthy NVA while configuration and eligibility are stable. Declared health filters eligibility in the model, whose stable-ID selection is not Azure’s hash.', '正解です。両 UDR は同じ HA ポート VIP を使います。このサポート対象の Azure 構成では、設定と適格性が一定なら、フロー対称ハッシュが TCP タプルとその逆方向を同じ正常な NVA に対応付けます。モデルでは宣言ヘルスが適格性を絞り込み、安定 ID 選択は Azure のハッシュではありません。'), l('Health changes eligibility, not backend IP ownership. Both UDRs must use the shared HA-ports VIP so this supported Azure layout can select the same healthy NVA for the TCP tuple and its reverse, rather than pinning a backend IP.', 'ヘルスは適格性を変えますが、バックエンド IP の所有は変えません。バックエンド IP に固定せず、両 UDR が共有 HA ポート VIP を使うことで、このサポート対象の Azure 構成は TCP タプルとその逆方向に同じ正常な NVA を選べます。'), { id: 'choice-a', position: 'first' })),
    ])
}

{
  const id = 'v2-segmentation', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = []) => task(id, s, p, title, instruction, debrief, check, anchors)
  const keep = { vwanHubs: curriculumV2Topologies[id].vwanHubs.map((hub) => ({
    id: hub.id, wanId: 'segmented-wan', routingIntent: { private: false, internet: false }, routeTables: hub.routeTables,
  })), vnetPeerings: [], udrTables: [], vnets: curriculumV2Segments.map((segment) => ({
    id: segment.id, vwanHubAttachment: { hubId: segment.hubId, enabled: true, hubRouting: { associatedTableId: segment.color } },
  })) }
  const service = { id: 'shared-service', vwanHubAttachment: { hubId: 'west-hub', enabled: true,
    hubRouting: { associatedTableId: 'shared-services', propagatedTableIds: ['shared-services', 'red', 'blue'], labels: ['red', 'blue'] } } }
  chapter(id, l('C11 · Red/Blue isolation, then shared services', 'C11 · Red/Blue 分離から共有サービスへ'),
    l('Establish same-color routing across two hubs, then add shared services without joining the colors.', '2 ハブで同じ色のルーティングを確立し、色を相互接続せず共有サービスを追加します。'),
    l('Two teams share one Standard Virtual WAN with West and East managed hubs, routing intent off. Each hub has Red and Blue tables with matching case-sensitive red and blue labels. Connectivity goal: Red↔Red and Blue↔Blue work locally and across hubs; Red↔Blue has no route. West has two VNets per color; East has one per color. Each connection looks up its own color table and publishes locally to that table. Matching labels publish across hubs, but Red East is missing its red propagation label. First establish this simple isolation. The unconnected Shared services VNet and unused West Shared services table are reserved for the later extension; leave them alone for now. This is routing isolation, not firewall/NSG enforcement. If your saved practice still shows Workloads/Operations instead of Red/Blue, export any practice edits first, then use Progress, review & options → Restart practice network and confirm replacement. Your normal design, historical XP and awards are kept.',
      '2 チームが West と East のマネージド ハブを持つ 1 つの Standard Virtual WAN を共有し、ルーティング意図は無効です。各ハブに Red と Blue テーブルがあり、大文字小文字を区別する red と blue ラベルが一致します。目標はローカルとハブ間の Red↔Red、Blue↔Blue 通信、Red↔Blue のルートなしです。West は各色 2 VNet、East は各色 1 VNet です。各接続は自分の色のテーブルを参照し、同じローカル テーブルへ公開します。一致ラベルがハブ間へ公開しますが、Red East の伝達ラベル red が不足しています。まずこの単純な分離を確立します。未接続の Shared services VNet と未使用の West Shared services テーブルは後半用なので、今は変更しません。これはファイアウォール/NSG 強制ではなくルーティング分離です。保存済みの練習が Red/Blue ではなく Workloads/Operations の旧構成なら、先に練習の編集内容をエクスポートし、「進み具合・復習・設定」→「練習ネットワークを最初からやり直す」で置換を確認してください。通常の設計、過去の XP、獲得済みの報酬は保持されます。'), [
      t('inspect-source', 10, l('Compare Red lookup and publication', 'Red の参照と公開を比較'),
        l('Open BGP table for West managed hub, select Red, and look for Red East 10.103.0.0/16. Red West data 10.102.0.0/16 is present locally; Red East is missing. Blue prefixes 10.104.0.0/16–10.106.0.0/16 must be absent. Expand Association and propagation to compare the Red East connection with Blue East. Do not change any configuration yet.', 'West managed hub の「BGP テーブル」を開いて Red を選び、Red East 10.103.0.0/16 を探します。ローカルの Red West data 10.102.0.0/16 はありますが、Red East は不足しています。Blue の 10.104.0.0/16～10.106.0.0/16 はないことが目標です。「関連付けと伝達」を展開し、Red East 接続と Blue East を比較します。まだ設定は変更しません。'),
        l('The Red lookup contains local Red routes, not Blue routes. An enabled remote connection is not enough: its prefixes still need publication to the matching remote color table. The reference shows configuration; the BGP table shows modeled routes.', 'Red のルックアップにはローカル Red があり、Blue はありません。リモート接続が有効でも、一致するリモートの色テーブルへの公開が必要です。参照表は設定、BGP table はモデル化ルートを示します。'),
        control({ hubId: 'west-hub', tableId: 'red', prefix: '10.103.0.0/16' }), [hubRoutes('west-hub', 'red', '10.103.0.0/16')]),
      t('lookup-export', 15, l('Explain lookup versus publication', 'ルックアップと公開を説明'),
        l('Use the missing remote Red prefix and working local Red route to distinguish association, local table targets and cross-hub labels.', '不足したリモート Red と正常なローカル Red を使い、関連付け、ローカル テーブル宛先、ハブ間ラベルを区別してください。'),
        l('Association selects lookup for traffic entering from Red East. Propagated table IDs refer to its own hub; the red propagation label publishes to Red-labeled tables across the WAN. Moving association does not repair export.', '関連付けは Red East から入るトラフィックの参照先です。伝達先テーブル ID は自ハブを指し、伝達ラベル red は WAN 内の red ラベル付きテーブルへ公開します。関連付けを移してもエクスポートは修復されません。'),
        quiz(l('Red East is connected to its local Red table, but West Red lacks its prefix. Which change addresses that gap?', 'Red East はローカル Red テーブルに接続していますが、West Red にそのプレフィックスがありません。どの変更が適切ですか？'),
          l('Add red to Red East’s propagation labels, retaining its Red association and local Red propagation.', 'Red East の伝達ラベルに red を追加し、Red への関連付けとローカル Red 伝達を維持します。'),
          l('Move Red East’s association to Default, retaining only its local Red propagation.', 'Red East の関連付けを Default に移し、ローカル Red 伝達だけを維持します。'),
          l('The missing evidence is remote publication, not the source connection’s lookup selection.', '不足しているのはリモート公開であり、接続のルックアップ選択ではありません。'), l('Association controls traffic from Red East; it does not publish Red East into West Red. Keep the color lookup and correct propagation.', '関連付けは Red East 発のルックアップを制御し、West Red へ Red East を公開するものではありません。色の参照先を維持して伝達を修復します。'), { id: 'choice-b', position: 'second' })),
      t('publish-local', 25, l('Complete same-color cross-hub publication', '同じ色のハブ間公開を完成'),
        l('In East managed hub → VNet connections → Red East, set Propagation labels to red and leave the field to save. Keep Associated table Red and Propagated tables Red. Leave all table labels, Blue connections and routing intent unchanged. This edits a hub connection, not a subnet UDR.', 'East managed hub → VNet 接続 → Red East で「経路伝達のラベル」を red にし、フィールドから移動して保存します。「関連付けテーブル」は Red、「伝達先テーブル」は Red を維持します。テーブルのラベル、Blue 接続、ルーティング意図は変更しません。サブネット UDR ではなくハブ接続の編集です。'),
        l('Both colors now have same-color request and independent reply routes locally and across hubs. Red and Blue prefixes remain absent from the other color’s lookup tables. A local table ID and a WAN-wide matching label have different scopes.', '両色でローカルとハブ間の同じ色の要求・独立した応答が成立しました。他方の色のルックアップには互いのプレフィックスがありません。ローカル テーブル ID と WAN 内の一致ラベルは異なる範囲です。'),
        configured(id, { ...keep, vnets: keep.vnets.map((vnet) => vnet.id === 'red-east'
          ? { ...vnet, vwanHubAttachment: { ...vnet.vwanHubAttachment, hubRouting: { associatedTableId: 'red', propagatedTableIds: ['red'], labels: ['red'] } } } : vnet) },
        curriculumV2IsolationRequirements),
        [g('connection-routing.open', { hubId: 'east-hub', vnetId: 'red-east' }, 'Edit Red East propagation labels.', 'Red East の伝達ラベルを編集します。')]),
      t('inspect-local', 10, l('Verify isolation before adding services', 'サービス追加前に分離を検証'),
        l('Freshly inspect West managed hub → Red for Red East 10.103.0.0/16. Compare the local Red West data route and the absence of Blue prefixes. Expand Association and propagation to confirm each color keeps its own lookup. Optional: use Open path explorer on Red West’s Workload subnet to trace Red East, then Blue East; compare request and return.', 'West managed hub → Red で Red East 10.103.0.0/16 を新たに確認します。ローカル Red West data のルートと、Blue プレフィックスの不在を比較してください。「関連付けと伝達」で各色の参照先を確認します。任意で Red West の Workload サブネットの Open path explorer を使い、Red East、次に Blue East への要求と応答を比較できます。'),
        l('The fresh Red table observation is backed by checks of every same-color pair and both cross-color initiation directions. Shared services has not been connected yet. Routing isolation does not assess firewall permissions.', '新しい Red テーブル観測を、全同色ペアと異色の両開始方向の検証が裏付けます。Shared services はまだ未接続です。ルーティング分離はファイアウォール許可の評価ではありません。'),
        control({ hubId: 'west-hub', tableId: 'red', prefix: '10.103.0.0/16', requirements: curriculumV2IsolationRequirements }),
        [hubRoutes('west-hub', 'red', '10.103.0.0/16')]),
      t('add-shared-service', 25, l('Now introduce the shared service', 'ここで共有サービスを導入'),
        l('Both teams now need Shared services 10.107.0.0/16, but must remain isolated from one another. In West managed hub → VNet connections, choose Connect Shared services. In its connection controls select Associated table Shared services; select only Shared services, Red and Blue under Propagated tables, and replace Propagation labels default with red, blue. Leave the label field to save. Do not change either color’s association. The unused Shared services table (label shared) will provide the service’s separate return lookup.', '両チームに Shared services 10.107.0.0/16 が必要になりましたが、相互分離は維持します。West managed hub → VNet 接続で「Shared services を接続」を選びます。その接続の「関連付けテーブル」を Shared services にし、「伝達先テーブル」は Shared services、Red、Blue のみを選択、「経路伝達のラベル」の default を red, blue に置き換えてフィールドから移動し保存します。各色の関連付けは変えません。未使用だった Shared services テーブル（ラベル shared）が独立した応答ルックアップを担います。'),
        l('The service prefix is published into both colors’ local and remote tables. Its association remains separate. These forward routes alone do not install the color prefixes in the service’s return table; that is the next step.', 'サービスのプレフィックスが両色のローカル・リモート テーブルに公開されました。関連付けは独立しています。この往路だけではサービスの応答テーブルに各色のプレフィックスは入らず、次の操作で扱います。'),
        configured(id, { ...keep, vnets: [...keep.vnets, service] },
          [...curriculumV2IsolationRequirements, ...curriculumV2SharedForwardRequirements]),
        [g('hub.configure', { hubId: 'west-hub' }, 'Connect Shared services and configure its publication.', 'Shared services を接続し公開を設定します。')]),
      t('regional-label', 25, l('Publish independent service return routes', '独立したサービス応答ルートを公開'),
        l('In VNet connections in both hubs, add shared to Propagation labels on all six Red/Blue connections. Keep red or blue already present and each connection’s own-color Associated table and Propagated tables. Leave each label field to save. Do not add shared to the Red/Blue TABLE labels: only the West Shared services table has that label. Keep the Shared services connection from the previous step. This publishes replies without publishing Red into Blue or Blue into Red.', '両ハブの VNet 接続で Red/Blue の全 6 接続の「経路伝達のラベル」に shared を追加します。既存の red または blue、および自色の「関連付けテーブル」「伝達先テーブル」を維持し、各フィールドから移動して保存します。Red/Blue「テーブル」のラベルには shared を追加しません。そのラベルは West の Shared services テーブル専用です。前の Shared services 接続も維持します。これで Red を Blue へ、Blue を Red へ公開せずに応答を公開できます。'),
        l('Shared services can independently look up all six client prefixes, including those from East. Every color-to-service request and reply qualifies while all Red↔Blue route boundaries remain intact. Shared services is an endpoint, not a transit router between teams.', 'Shared services が East を含む全 6 クライアントのプレフィックスを独立して参照できます。各色とサービスの要求・応答が成立し、Red↔Blue の境界は維持されます。Shared services はエンドポイントであり、チーム間の中継ルーターではありません。'),
        configured(id, { ...keep, vnets: [...curriculumV2Segments.map((segment) => ({
          id: segment.id, vwanHubAttachment: { hubId: segment.hubId, enabled: true,
            hubRouting: { associatedTableId: segment.color, propagatedTableIds: [segment.color], labels: [segment.color, 'shared'] } },
        })), service] }, curriculumV2Requirements[id]),
        [g('hub.configure', { hubId: 'west-hub' }, 'Publish West client prefixes to shared.', 'West クライアントを shared へ公開します。'),
          g('hub.configure', { hubId: 'east-hub' }, 'Publish East client prefixes to shared.', 'East クライアントを shared へ公開します。')]),
      t('inspect-regional-reply', 10, l('Inspect the service’s independent reply', 'サービスの独立した応答を確認'),
        l('Inspect West managed hub → Shared services for Red East 10.103.0.0/16. Also find Blue East 10.106.0.0/16. This is the table used by service replies, not the Red/Blue client lookup. Compare the expanded association/propagation reference.', 'West managed hub → Shared services で Red East 10.103.0.0/16 を確認し、Blue East 10.106.0.0/16 も探します。これは Red/Blue クライアントではなくサービス応答の参照テーブルです。展開した関連付け/伝達の参照も比較します。'),
        l('You inspected the return lookup separately from the service’s publication into client tables. Both colors can appear here without appearing in each other’s lookup tables.', 'クライアント向けのサービス公開とは別に、応答ルックアップを確認しました。両色がここに存在しても、互いのルックアップに存在する必要はありません。'),
        control({ hubId: 'west-hub', tableId: 'shared-services', prefix: '10.103.0.0/16', requirements: curriculumV2Requirements[id] }),
        [hubRoutes('west-hub', 'shared-services', '10.103.0.0/16')]),
      t('inspect-shared-blue', 10, l('Verify remote Blue access without Red routes', 'Red ルートなしのリモート Blue 接続を検証'),
        l('Freshly inspect East managed hub → Blue for Shared services 10.107.0.0/16. Red prefixes 10.101.0.0/16–10.103.0.0/16 must still be absent. Compare this client lookup with the separate service reply table you just inspected.', 'East managed hub → Blue で Shared services 10.107.0.0/16 を新たに確認します。Red の 10.101.0.0/16～10.103.0.0/16 は引き続きないことを確認し、このクライアント参照と先ほどの独立したサービス応答テーブルを比較してください。'),
        l('Remote Blue learns the service prefix, not Red’s prefixes. Fresh forward and independent return observations are backed by all same-color, shared-service and cross-color isolation checks. This staged design adapts the documented isolation and shared-service patterns; it is not a verbatim copy of either example.', 'リモート Blue が学習するのはサービスであり Red のプレフィックスではありません。新しい往路・独立応答の観測を、全同色・共有サービス・異色分離の検証が裏付けます。文書の分離と共有サービスのパターンを段階的学習へ応用しており、いずれかの例の完全な複製ではありません。'),
        control({ hubId: 'east-hub', tableId: 'blue', prefix: '10.107.0.0/16', requirements: curriculumV2Requirements[id] }),
        [hubRoutes('east-hub', 'blue', '10.107.0.0/16')]),
      t('checkpoint', 15, l('Explain shared access without joining teams', 'チームを結合しない共有接続を説明'),
        l('Explain why both teams can use the shared service while Red↔Blue still has no route.', '両チームが共有サービスを使えても Red↔Blue にルートがない理由を説明してください。'),
        l('Each color keeps its own lookup. Both learn the service prefix; the separate Shared services lookup learns both colors for replies. Publishing client prefixes into the other color would break routing isolation. Route presence does not establish firewall/NSG permission or live application delivery.', '各色は独自の参照先を維持し、サービスだけを学習します。独立した Shared services の参照先は応答用に両色を学習します。クライアントを他方の色に公開すると分離が壊れます。ルートの存在はファイアウォール/NSG 許可や実アプリケーション通信の証明ではありません。'),
        quiz(l('Which design preserves the declared routing boundaries?', '宣言したルーティング境界を維持する設計は？'),
          l('Keep each color’s prefixes out of the other color’s lookup; publish both to the separate service lookup for replies.', '各色を他方の色の参照先に公開せず、応答用の独立したサービス参照先に両色を公開します。'),
          l('Publish each color’s prefixes into the other color’s lookup; their separate associations will block incoming traffic.', '各色を他方の色の参照先にも公開し、独立した関連付けで入る通信を遮断します。'),
          l('Scoped publication preserves isolation. The separate service lookup needs both colors for replies, but each client lookup must exclude the other color.', '限定した公開が分離を維持します。サービスの独立した参照先には応答用に両色が必要ですが、各クライアントの参照先は他方の色を含めません。'), l('Association chooses lookup for traffic from a connection; it does not block incoming traffic to prefixes published into another connection’s lookup.', '関連付けは接続発の参照先を選びます。他の接続の参照先に公開されたプレフィックスへの入る通信を遮断するものではありません。'), { id: 'choice-a', position: 'second' })),
    ])
}

{
  const id = 'v2-handover', t = (s: string, p: number, title: Localized, instruction: Localized, debrief: Localized, check: CheckSpec, anchors: NativeGuidance[] = [], hints: Localized[] = []) => task(id, s, p, title, instruction, debrief, check, anchors, hints)
  const keep = { vnets: [
    { id: 'west-app', vwanHubAttachment: { hubId: 'west-hub', enabled: true, hubRouting: { associatedTableId: 'workloads', propagatedTableIds: ['workloads', 'local-services', 'defaultRouteTable'] } } },
    { id: 'east-service', vwanHubAttachment: { hubId: 'east-hub', enabled: true, hubRouting: { associatedTableId: 'regional-services', propagatedTableIds: ['regional-services'] } } },
    { id: 'west-tenant', vwanHubAttachment: { hubRouting: { associatedTableId: 'tenant-only', propagatedTableIds: ['tenant-only'], labels: ['tenant'] } } },
  ] }
  const firstRequirements = curriculumV2Requirements[id].filter((r) => !['original-regional-service', 'independent-reply-route'].includes(r.id))
  chapter(id, l('C12 · Take over the hybrid service', 'C12 · ハイブリッド サービスを引き継ぐ'),
    l('Diagnose two independent familiar faults, repair them without widening boundaries, and hand over bounded evidence.', '既知の独立した 2 障害を診断し、境界を広げず修復して限定証拠を引き渡します。'),
    l('An unfamiliar retailer deployment uses previously taught two-hub custom routing with working ExpressRoute warehouse connectivity. New checkout API 10.141.1.10 must converse with order service 10.143.1.10. Inventory 10.142.1.10 and Operations 10.144.1.10 work; tenant 10.145.1.10 must remain isolated in both initiation directions. The two service directions have independent routing faults. Original attachments, tables and gateway paths are prepared. Hybrid branches correctly use Default association; selective workload publication for their return is already prepared. No new technology is introduced. Inspect the original source and reply contexts before deciding on a repair.',
      '未知の小売環境は既習の 2 ハブ カスタム ルーティングと正常な ExpressRoute 倉庫接続を使用します。新 checkout API 10.141.1.10 と order service 10.143.1.10 が通信する必要があります。Inventory 10.142.1.10 と Operations 10.144.1.10 は正常で、tenant 10.145.1.10 は両開始方向で分離を維持します。サービス両方向には独立したルーティング障害があります。元の接続、テーブル、ゲートウェイは準備済みです。ハイブリッド拠点は正しく Default に関連付けられ、応答用の選択ワークロード公開も準備済みです。新技術は導入しません。修復判断前に元の送信元と応答コンテキストを確認してください。'), [
      t('inspect-source', 10, l('Inspect the original source boundary', '元の送信元境界を確認'),
        l('Inspect Workloads table in West managed hub for the original order-service prefix 10.143.0.0/16. Compare with working Inventory and Operations without changing anything.', '変更せず、West managed hub の Workloads テーブルで元の order-service プレフィックス 10.143.0.0/16 を確認し、正常な Inventory と Operations と比較してください。'),
        l('You inspected the original source context and working controls. A service-specific missing route is different from a general hub or gateway outage.', '元の送信元コンテキストと正常な対照を確認しました。サービス固有の不足ルートはハブ/ゲートウェイ全体の障害とは異なります。'),
        control({ hubId: 'west-hub', tableId: 'workloads', prefix: '10.143.0.0/16' }), [hubRoutes('west-hub', 'workloads', '10.143.0.0/16')]),
      t('inspect-reply', 10, l('Inspect the independent reply boundary', '独立した応答境界を確認'),
        l('Inspect Regional services table in East managed hub for the original checkout prefix 10.141.0.0/16. Do not assume the source observation proves the reply.', 'East managed hub の Regional services テーブルで元の checkout プレフィックス 10.141.0.0/16 を確認してください。送信元の観測で応答を証明したと考えないでください。'),
        l('You inspected a second, independent route context. The missing reply publication cannot be inferred solely from the source service lookup.', '2 つ目の独立ルート コンテキストを確認しました。応答公開不足は送信元サービス ルックアップだけから判断できません。'),
        control({ hubId: 'east-hub', tableId: 'regional-services', prefix: '10.141.0.0/16' }), [hubRoutes('east-hub', 'regional-services', '10.141.0.0/16')]),
      t('diagnose', 35, l('Commit an evidence-backed diagnosis', '証拠に基づく診断を確定'),
        l('Use the two exact observations to identify the independent forward and reply boundaries and the working invariants to preserve.', '正確な 2 観測から独立した要求/応答境界と維持すべき正常不変条件を特定してください。'),
        l('The missing regional service import and missing checkout return publication are independent. Working Inventory, Operations and Warehouse argue against replacing hubs or widening tenant routing.', 'リージョン サービス インポート不足と checkout 応答公開不足は独立しています。正常な Inventory、Operations、Warehouse はハブ置き換えやテナント経路拡大が不要な根拠です。'),
        quiz(l('Which diagnosis fits both scoped observations?', '両対象の観測に適合する診断は？'),
          l('Source import and reply publication both have gaps; repair them as separate boundaries.', '送信元インポートと応答公開の両方に不足があり、別々の境界として修復します。'),
          l('Source import has a gap; repairing it will automatically install the missing reply publication.', '送信元インポートに不足があり、修復すると不足した応答公開も自動的に導入されます。'),
          l('The two exact table gaps and working witnesses support two scoped repairs.', '正確な 2 テーブルの不足と正常対照が 2 つの限定修復を裏付けます。'), l('Restoring the source import does not publish the source prefix into the remote reply table. The two directions need separate repairs.', '送信元のインポートを復元しても、リモート応答テーブルに送信元プレフィックスが公開されるわけではありません。両方向に別々の修復が必要です。'), { id: 'choice-b', position: 'first' })),
      t('repair-forward', 25, l('Repair the first observed boundary', '最初の観測境界を修復'),
        l('In East managed hub, investigate the New order service VNet connection’s propagation scope. Repair its publication so the original 10.143.0.0/16 appears in Workloads in West managed hub; do not add a subnet UDR. Keep endpoint ownership, current associations, working local/hybrid paths and tenant scope unchanged. The reply problem remains for the next action.', 'East managed hub で New order service VNet 接続の伝達範囲を調べます。元の 10.143.0.0/16 が West managed hub の Workloads に現れるよう公開を修復し、サブネット UDR は追加しません。エンドポイント所有、現在の関連付け、正常ローカル/ハイブリッド経路、テナント範囲を維持してください。応答問題は次の操作で扱います。'),
        l('The source now has its original service route. This intermediate check does not claim the full conversation works before the independent reply repair.', '送信元が元のサービス ルートを持ちます。この途中確認は、独立応答の修復前に全通信が正常だとは主張しません。'),
        configured(id, { vnets: keep.vnets.map((v) => v.id === 'east-service'
          ? { ...v, vwanHubAttachment: { ...v.vwanHubAttachment, hubRouting: { ...v.vwanHubAttachment.hubRouting, labels: ['shared'] } } } : v) }, firstRequirements),
        [g('hub.configure', { hubId: 'east-hub' }, 'Open the original regional service publication controls.', '元のリージョン サービス公開設定を開きます。')], [l('Compare the original service connection’s publication scope with the destination Workloads label; do not move the source lookup.', '元のサービス接続の公開範囲と宛先 Workloads ラベルを比較し、送信元ルックアップを移さないでください。'),
          l('The existing destination labels match shared. Restore the original New order service publication to shared while keeping its table association.', '既存の宛先ラベルは shared です。テーブル関連付けを維持して元の New order service の shared 公開を復元します。')]),
      t('repair-reply', 25, l('Repair the independent reply boundary', '独立した応答境界を修復'),
        l('In West managed hub, investigate the New checkout API VNet connection’s propagation scope. Repair its publication so 10.141.0.0/16 appears in Regional services in East managed hub; do not edit the remote table or add a subnet UDR. Retain the first repair and all working/invariant scopes; do not rename endpoints or move tenant.', 'West managed hub で New checkout API VNet 接続の伝達範囲を調べます。10.141.0.0/16 が East managed hub の Regional services に現れるよう公開を修復します。リモート テーブルの編集やサブネット UDR の追加は不要です。最初の修復と全正常/不変範囲を維持し、エンドポイント改名やテナント移動をしないでください。'),
        l('Both original service directions now qualify alongside Inventory, Operations, Warehouse and both tenant initiation boundaries. Two different connection publications—not an endpoint substitution—were repaired.', '元のサービス両方向、Inventory、Operations、Warehouse、両テナント開始境界が合格しました。エンドポイント代用ではなく、異なる 2 接続の公開を修復しました。'),
        configured(id, { vnets: keep.vnets.map((v) => v.id !== 'west-tenant'
          ? { ...v, vwanHubAttachment: { ...v.vwanHubAttachment, hubRouting: { ...v.vwanHubAttachment.hubRouting, labels: ['shared'] } } } : v) }, curriculumV2Requirements[id]),
        [g('hub.configure', { hubId: 'west-hub' }, 'Open the original checkout connection publication controls.', '元の checkout 接続の公開設定を開きます。')], [l('The reply uses Regional services table in East managed hub; inspect how the original New checkout API prefix reaches that labeled context.', '応答は East managed hub の Regional services テーブル を使用します。元の New checkout API がそのラベル対象へ届く公開方式を確認してください。'),
          l('Restore New checkout API’s shared label publication without removing its prepared local table targets.', '準備済みローカル テーブル宛先を削除せず、New checkout API の shared ラベル公開を復元します。')]),
      t('checkpoint', 50, l('Hand over bounded paired evidence', '限定された両方向証拠を引き渡す'),
        l('Review the repaired original checkout/order pair, working Inventory/Operations/Warehouse and both blocked tenant initiations. Choose the defensible handover conclusion, including what still needs production validation.', '修復済みの元 checkout/order、正常 Inventory/Operations/Warehouse、両テナント開始の遮断を確認し、本番で追加検証すべき点を含む妥当な引き継ぎ結論を選んでください。'),
        l('You diagnosed and repaired two independent familiar boundaries without changing ownership or widening the tenant. The modeled paired routing and preserved witnesses support a bounded handover—not production certification, security enforcement, physical diversity, live failover or application/session continuity.', '所有変更やテナント拡大なしで、既知の独立した 2 境界を診断・修復しました。モデル化された両方向ルーティングと維持した対照が限定引き継ぎを支えます。本番認定、セキュリティ強制、物理多様性、実フェイルオーバー、アプリ/セッション継続の証明ではありません。'),
        quiz(l('Which handover claim is supported?', '裏付けられる引き継ぎ主張は？'),
          l('Original two-way routes and tenant boundaries pass; security and live services still need checks.', '元の両方向ルートとテナント境界は合格ですが、セキュリティと実サービスには追加確認が必要です。'),
          l('Original two-way routes and tenant boundaries pass; security and live services are also verified.', '元の両方向ルートとテナント境界が合格したため、セキュリティと実サービスも確認されています。'),
          l('The conclusion names both what was evaluated and what was not.', '結論は評価済みと未評価の両方を明記します。'), l('A logical model cannot certify unexecuted production behavior.', '論理モデルは未実行の本番動作を認定できません。'), { id: 'choice-a', position: 'first' })),
    ])
}

const arsChapter = arsNvaHaChapter(curriculumV2Course.contentVersion)
lessons.splice(lessons.findIndex(lesson => lesson.id === 'v2-nva-ha') + 1, 0, arsChapter.lesson)
lessons.find(lesson => lesson.id === 'v2-segmentation')!.prerequisites = [arsNvaHaLessonId]
checks.push(...arsChapter.checks)
guidance.push(...arsChapter.guidance)

export const curriculumV2Bundle: CourseBundle = {
  schemaVersion: 1, course: curriculumV2Course, lessons,
  scenarios: [
    ...curriculumV2LessonIds.map((id) => ({ id, document: { mode: 'full' as const, topology: curriculumV2Topologies[id] } })),
    { id: arsNvaHaLessonId, document: { mode: 'full', topology: arsNvaHaLessonTopology() } },
  ],
  checks, guidance,
}
