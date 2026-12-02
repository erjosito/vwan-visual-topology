import { vwanGalleryUpdates } from './gallery-vwan-evidence'

const limitsJa = '根拠はネイティブの simulate/traceFlow のみです。MCP、実際の Azure、書籍の図との照合は行っていません。到達とはルーティング モデル上の到達性であり、ファイアウォール ポリシー、NAT、セッション、アプリケーションの可用性、HA、収束時間の検証ではありません。'
const translations: Record<string, { experiment: string; adaptation: string; witnesses: string[] }> = {
  'hub-routing-preferences': {
    adaptation: '仕組みのみの対応付けです。同一プレフィックスの接続方式を比較する独自の 2 ハブ構成であり、ドキュメントの構成の再現ではありません。ハブの優先設定は Azure からの送信を制御し、拠点は復路の広告を独立して選択します。' + limitsJa,
    experiment: 'WEU 10.10.1.4 から Dublin 10.50.1.4 への往路と、独立した復路を追跡します。West Europe Hub の優先設定だけを ExpressRoute から ASPath に変更すると、往路は er-hub-weu から conn-vpn-dublin-weu に切り替わります。復路の 3 候補は変わりません。North Europe は VPN を維持します。ExpressRoute に戻します。',
    witnesses: [
      '所属を確認したペア: WEU Application Spoke 10.10.1.4 と Dublin Campus 10.50.1.4。hub-weu/defaultRouteTable とハブ BGP テーブルの 10.50.0.0/16 は bgp/ExpressRoute/er-hub-weu、モデル上の AS パス 12076 65050 65050 65050 を選択します。ASPath に変更すると bgp/VPN/conn-vpn-dublin-weu、AS パス 65050 を選択します。',
      '独立して追跡した双方向は、変更前後ともファイアウォールなしで到達します。Dublin の 10.10.0.0/16 への復路広告には等コストの 3 候補が残ります。conn-vpn-dublin-weu、er-hub-weu 経由の er-site-dublin、er-hub-neu 経由の er-site-dublin です。ハブの優先設定から接続方式の対称性を推測しないでください。',
      '対照: NEU Analytics 10.20.1.4 と Dublin 間は、双方向とも検査なしで到達し続けます。hub-neu/defaultRouteTable の 10.50.0.0/16 は bgp/VPN/conn-vpn-dublin-neu を維持します。負の確認: 所属先のない 192.0.2.4 には WEU から変更前後ともルートがありません。',
    ],
  },
  'secured-hub-routing-intent': {
    adaptation: 'プライベートとインターネットのルーティング ポリシーの仕組みのみを対応付けます。独自の単一 East US ハブであり、複数ハブ構成の再現ではありません。プライベート インテントだけを切り替え、インターネット インテントと既定ルートの伝達は有効のままにします。' + limitsJa,
    experiment: 'Customer Portal 10.10.1.4 から Ashburn 172.16.10.4 への往路と、独立した復路を追跡します。East US Secured Hub のプライベート ルーティング インテントだけを無効にすると、双方向の到達は維持されますがファイアウォールを迂回します。インターネット インテントは有効のまま、8.8.8.8 が引き続き検査を経由することを確認し、プライベート インテントを戻します。',
    witnesses: [
      '所属を確認したペア: Customer Portal Spoke 10.10.1.4 と Ashburn Core Data Center 172.16.10.4。初期状態の hub-eus-sec/defaultRouteTable は往路の 172.16.0.0/12 と復路の 10.0.0.0/8 で policy/Firewall/firewall:hub-eus-sec を選択します。ファイアウォールの転送先は 172.16.10.0/24 bgp/VPN/conn-vpn-ashburn と 10.10.0.0/16 system/VNet/spoke-eus-web です。',
      'プライベート インテントだけを無効にすると双方向の到達性は維持されますが、どちらもファイアウォールを経由しません。defaultRouteTable は、172.16.10.0/24 の conn-vpn-ashburn と 10.10.0.0/16 の spoke-eus-web を直接選択します。',
      '対照: 明示した外部宛先 8.8.8.8 は所有されたプライベート エンドポイントではありません。defaultRouteTable の 0.0.0.0/0 policy/Firewall とファイアウォール テーブルの policy/Internet を維持し、検査箇所は hub-eus-sec のみです。インターネットの復路は未評価です。同一スポーク内の 10.10.1.4 から 10.10.2.4 への経路はハブにもファイアウォールにも入りません。',
    ],
  },
  'spoke-bgp-nva-transit': {
    adaptation: '仕組みのみの対応付けです。下流 VNet はモデル化した NVA に明示的に接続され、推移的ピアリングではありません。下流の復路 UDR と NVA 転送は抽象化されており、二重 BGP セッション、ベンダー設定、Azure のプロビジョニングは未評価です。BGP 接続の無効化は、広告 1 件だけでなく経路群とモデル上の復路接続も取り消します。' + limitsJa,
    experiment: 'Production 10.1.1.4 から下流 AI 10.99.1.4 への往路と、独立した復路を追跡します。Learn site routes ではなく Transit NVA BGP Peering (conn-nva-cus) だけを無効にします。下流ルートと双方向の経路がなくなりますが、NVA を配置した VNet の 10.10.1.4 には双方向で到達できます。ピアリングを再度有効にします。',
    witnesses: [
      '所属を確認したペア: Production Workloads 10.1.1.4 と下流 AI Shared Services 10.99.1.4。hub-cus/defaultRouteTable は 10.99.0.0/16 bgp/SpokeNVA/conn-nva-cus、nvaSpokeId spoke-cus-nva を選択します。往路と独立した復路は、この NVA を通りハブ ファイアウォールなしで到達します。復路は NVA の 10.1.0.0/16 広告とハブの system/VNet/spoke-cus-workloads を使用します。',
      'Transit NVA BGP Peering (conn-nva-cus) だけを無効にすると、ハブ テーブルから 10.99.0.0/16 が消え、下流の双方向が到達不能になります。復路に使える有効な NVA 接続もなくなります。接続を戻すと双方向が回復します。',
      '対照: NVA を配置した Transit NVA Spoke の 10.10.1.4 には、Production から system/VNet ルートで引き続き双方向に到達します。NVA 中継もハブ ファイアウォールも経由しません。負の確認: 所属先のない 192.0.2.4 は到達不能のままです。配置先 10.10.0.0/16 の到達性は、下流 10.99.0.0/16 の到達性の証拠にはなりません。',
    ],
  },
  'default-example': {
    adaptation: '拠点プレフィックスの受信フィルターとハブ間伝達の仕組みのみを対応付け、公開されている 2 ハブ構成は再現しません。準備では未割り当ての New York prefix filter を作成し、単一変更の実験では受信方向の割り当てだけを変更します。他の接続方式やルート マップ機能はこの確認の対象外です。' + limitsJa,
    experiment: 'Americas hub に未割り当ての New York prefix filter を準備します。条件は Equals 10.30.0.0/16、Drop、Terminate です。Europe 10.1.1.4 から New York 10.30.1.4 への往路と独立した復路を追跡します。New York VPN (vpn-us) の受信方向だけに割り当てると往路だけが失敗します。London 10.20.1.4 には双方向で到達できます。割り当てを解除して戻します。',
    witnesses: [
      '所属を確認したペア: Europe applications 10.1.1.4 と New York office 10.30.1.4。初期状態の eu/defaultRouteTable は 10.30.0.0/16 bgp/VPN/vpn-us、remote=true、originHubId=us を選択し、us/defaultRouteTable は同じローカル接続を選択します。往路は eu、us の順、独立した復路は 10.1.0.0/16 system/VNet/eu-apps を使い us、eu の順に通過します。どちらもファイアウォールを経由しません。',
      'Americas hub (us) 用の未割り当てルート マップ New York prefix filter を準備します。ルールは Route-prefix Equals 10.30.0.0/16、Drop、Terminate の 1 件です。New York VPN (vpn-us) の受信方向だけに割り当てると、両ハブの BGP と既定ルート テーブルから対象プレフィックスが消えます。Europe から New York は到達不能ですが、New York から Europe は検査なしで到達します。割り当てだけを解除すると初期状態に戻ります。',
      '対照: Europe 10.1.1.4 と London datacenter 10.20.1.4 は、引き続き双方向で検査なしに到達します。eu/defaultRouteTable は 10.20.0.0/16 bgp/ExpressRoute/er-eu を保持します。負の確認: 所属先のない 192.0.2.4 は到達不能のままです。拠点からの受信ルートを破棄しても、その拠点へ送る広告は取り消されません。',
    ],
  },
  'three-hub-all-features-asymmetric': {
    adaptation: '専門的な回帰検証用の構成であり、正常なアーキテクチャとしての適格性を示しません。限定した障害一覧: F1 は EMEA ERP と Amsterdam 間の接続方式の非対称です。双方向とも同じ WEU ファイアウォールを通ります。名前だけでは非対称な検査の証拠になりません。出典は個々の仕組みのみを裏付けます。網羅的な診断、全機能、デプロイの適格性は確認していません。' + limitsJa,
    experiment: 'F1 では EMEA ERP 10.10.1.4 から Amsterdam 10.110.1.4 への往路と独立した復路を追跡します。WEU-ER-Out-Prepend-64496 の [64496, 64496] だけを消すと、往路は ER のまま、復路は VPN に等コストの ER 候補が加わります。対称性の保証ではありません。双方向とも WEU で検査されます。Tokyo を影響のない対照とし、リストを復元します。',
    witnesses: [
      'F1 の所属を確認したペア: EMEA ERP 10.10.1.4 と Amsterdam Core DC 10.110.1.4。WEU の defaultRouteTable は 10.0.0.0/8 policy/Firewall を選び、ファイアウォールの転送先テーブルは 10.110.0.0/16 bgp/ExpressRoute/er-hub-weu を選びます。往路は ExpressRoute、独立した復路は conn-vpn-ams-weu のみで到達します。双方向とも hub-weu のみで検査し、他のハブのファイアウォールを通りません。',
      'WEU-ER-Out-Prepend-64496 (rm-weu-er-out-prepend) の prepend リスト [64496, 64496] だけを消します。往路は ExpressRoute のまま、復路は VPN と er-hub-weu 経由の er-site-ams の等コストになります。ER の復路候補は戻りますが、単一経路の対称性は保証しません。リストを戻すと F1 が再現します。',
      '対照: APAC Manufacturing 10.30.1.4 と Tokyo SD-WAN 10.140.1.4 は変更前後とも独立した双方向で到達し、検査箇所は hub-jpe のみです。ファイアウォールの転送先ルート 10.140.0.0/16 は bgp/SDWAN/conn-sdwan-tokyo-jpe です。負の確認: APAC から 192.0.2.4 は到達不能のままです。',
      '未確認の残り: EUS-VPN-In-Summarize-NYC は permit のみで変更を行わず、集約の確認には使えません。既存の 64496 prepend はドキュメント用 AS を使う合成入力であり、本番の ASN 指針ではありません。NVA ベンダーの転送動作、他の全ペア、診断の完全性はこの限定した障害一覧では評価していません。',
    ],
  },
}

export const vwanEvidenceJa: Record<string, string> = {
  'Virtual hub routing preference: Route selection algorithm': '仮想ハブのルーティング優先設定: ルート選択アルゴリズム',
  'Virtual WAN routing intent: Background and key routing scenarios': 'Virtual WAN ルーティング インテント: 背景と主なルーティング シナリオ',
  'Virtual WAN route maps: Apply route-maps to connections': 'Virtual WAN ルート マップ: 接続への適用',
  'BGP peering with a virtual hub: Transit VNet connectivity': '仮想ハブとの BGP ピアリング: トランジット VNet 接続',
  'Virtual WAN: Drop inbound routes from branch sites': 'Virtual WAN: 拠点サイトからの受信ルートの破棄',
}
for (const [id, entry] of Object.entries(vwanGalleryUpdates)) {
  const translation = translations[id]
  vwanEvidenceJa[entry.suggestedExperiment] = translation.experiment
  if (entry.qualification.status === 'model-qualified') {
    vwanEvidenceJa[entry.qualification.adaptation] = translation.adaptation
    entry.qualification.witnesses.forEach((text, index) => {
      vwanEvidenceJa[text] = translation.witnesses[index]
    })
  }
}
