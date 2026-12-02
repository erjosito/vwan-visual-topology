import { aznetGalleryUpdates } from './gallery-aznet-evidence'

const commonAdaptation = '公開アーキテクチャや書籍の図の複製ではなく、独自に作成した仕組みの実験です。評価対象はネイティブ経路エンジン上の指定した変更と証拠のみです。実際の Azure、ファイアウォール規則、NAT・セッション制御、アプリの可用性、HA、スループット、収束時間は検証していません。'
const sourceTitles: Record<string, string> = {
  'Azure traffic routing: route selection and user-defined routes': 'Azure のトラフィック経路: 経路選択とユーザー定義ルート',
  'Route Server: how gateway route exchange works': 'Route Server: ゲートウェイとの経路交換の仕組み',
  'Virtual WAN indirect spokes: connection static routes and return UDRs': 'Virtual WAN の間接スポーク: 接続の静的ルートと復路 UDR',
  'Virtual Network Manager: mesh topology and connected groups': 'Virtual Network Manager: メッシュ構成と接続グループ',
  'Virtual appliance scenario: GatewaySubnet return routing': '仮想アプライアンスのシナリオ: GatewaySubnet の復路',
  'Virtual Network routing appliances: routing patterns and limitations': 'Virtual Network ルーティング アプライアンス: 経路パターンと制限',
  'VNet peering: forwarded-traffic controls': 'VNet ピアリング: 転送トラフィックの制御',
  'Private endpoint network policies: route-table overrides': 'プライベート エンドポイントのネットワーク ポリシー: ルート テーブルによる上書き',
}
const translations: Record<string, { experiment: string; note?: string; adaptation?: string; witnesses?: string[] }> = {
  'azure-vnet-indirect-firewall': {
    adaptation: '文書化された間接スポークのオプション 1 を独自の単一ハブ構成に適用し、セキュリティ保護された仮想ハブではなくスポークの Azure Firewall を使用しています。評価対象は既定以外でホスト VNet と重複しない接続静的ルートと、間接スポークの集約復路 UDR のみです。ルーティング インテント、ホスト VNet との重複、インターネット出口、実際の Azure、ファイアウォールの規則・セッションは未評価です。',
    witnesses: [
      '所属が定義された端点: direct-work の 10.1.1.4 と indirect-work の 10.2.1.4。初期状態では往復とも fw (10.0.0.4) 経由で到達します。direct-work は 10.2.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway、fw-subnet は 10.2.0.0/16 / System / VNetPeering を選択します。indirect-work の復路は 10.0.0.0/8 / User / VirtualAppliance / 10.0.0.4 です。',
      'return-routes の return だけを無効にすると、往路は fw 経由で到達したまま、復路は 10.0.0.0/8 / System / None となり dropped-blackhole になります。直接スポーク内の 10.1.1.4 ↔ 10.1.1.5 はアプライアンスを通らず往復到達します。別の範囲ガード: security 接続の静的ルート伝達を無効にすると、このエンジンでは往復とも not-assessed になります。この非対応構成は評価済みの経路撤回実験でも、到達性の成功確認でもありません。',
    ],
    experiment: 'direct-work 10.1.1.4 ↔ indirect-work 10.2.1.4 を追跡します。Indirect return through Firewall (return-routes) の Return through Firewall (return) だけを無効にすると復路だけが破棄されます。直接スポーク内の対照と比較し、ルートを復元してください。静的ルート伝達は有効のままにします。伝達の無効化は別の未評価構成であり、転送結果の証拠ではありません。',
  },
  'connected-vnet-groups': {
    adaptation: 'リージョン内・グローバル メッシュと ConnectedGroup 有効ルートを独自に適用した構成です。評価対象はメンバー間の直接接続と 1 件の所属削除のみで、AVNM のデプロイ、拡張性、プライベート エンドポイント数の制限、実際の Azure は含みません。所属の重複によって推移的な経路は作成されません。',
    witnesses: [
      '所属が定義された端点: apps-workload 10.80.1.4 ↔ services-workload 10.81.1.4。アプライアンスなしで往復到達します。それぞれ 10.81.0.0/16 と 10.80.0.0/16 を選び、どちらも System / ConnectedGroup、次ホップ リソースは services と apps です。',
      'regional-mesh から apps だけを削除すると、往復とも 10.0.0.0/8 / System / None を選んで破棄されます。対照: services 10.81.1.4 ↔ analytics 10.82.1.4 は global-mesh によりアプライアンスなしで到達し、services は 10.82.0.0/16 / System / ConnectedGroup / analytics を維持します。否定例: apps ↔ analytics は両方向とも dropped-blackhole のままで、グループ所属の重複は中継を意味しません。',
    ],
    experiment: 'Applications 10.80.1.4 ↔ Shared services 10.81.1.4 を追跡し、Regional application mesh (regional-mesh) から Applications (apps) だけを削除します。往復とも破棄されます。Shared services ↔ Analytics 10.82.1.4 は接続を維持し、Applications ↔ Analytics は遮断されたままです。所属を復元してください。',
  },
  'hub-spoke-firewall-udr': {
    witnesses: [
      '所属が定義された端点: sub-data-db 10.2.1.4 ↔ site-zurich-br 172.16.50.4。往路は sub-data-db の 172.16.0.0/12 / User / VirtualAppliance により app-hub-azfw (10.0.1.4) 経由で到達します。初期の復路はこのファイアウォールを通らず到達し、sub-hub-gw は 10.2.0.0/16 / System / VNetPeering を選択します。',
      'rt-gw-subnet の udr-gw-to-data だけを有効にすると、sub-hub-gw は 10.2.0.0/16 / User / VirtualAppliance / 10.0.1.4 を選び、往復とも app-hub-azfw 経由で到達します。対照: sub-app-web 10.1.1.4 ↔ 同じ支社は変更前後ともこのファイアウォール経由で往復到達します。ER/VPN の転送対称性、プライベート エンドポイント、他のフローはこの検証の対象外です。',
    ],
    experiment: 'Data 10.2.1.4 ↔ Zurich Branch 172.16.50.4 を追跡します。RT-GatewaySubnet-Return (rt-gw-subnet) の spoke-data-via-azfw (udr-gw-to-data) だけを有効にすると、復路の検査だけがバイパスから app-hub-azfw 経由に変わります。Application 10.1.1.4 を変化しない対照として比較し、ルートを無効にして復元してください。',
  },
  'ars-sdwan-nva-coexistence': {
    witnesses: [
      '所属が定義された端点: site-dublin-dc 172.20.1.4 → site-sdwan-branch 192.168.100.4。支社間交換が有効な場合、vng-ars-er の RIB は app-sdwan-nva 経由の優先 192.168.100.0/24 を保持します。sub-sap-app は独立に 192.168.100.0/24 / RouteServer / VirtualAppliance / 10.100.2.10 を選択します。往路は app-sec-nva ではなく app-sdwan-nva 経由で到達します。独立した復路はアプライアンスに到達せず dropped-no-route であり、正常な双方向中継の参照構成ではありません。',
      'ars-hub-neu の branchToBranchTraffic だけを無効にすると、vng-ars-er から /24 が消え、往路はアプライアンスに到達せず dropped-no-route になります。復路は dropped-no-route のままです。対照: ars-hub-neu は app-sdwan-nva からの優先 /24 を保持し、sub-sap-app の NVA ルートも残ります。SAP 内の 10.101.1.4 ↔ 10.101.2.4 はアプライアンスなしで到達します。転送優先度や共存構成全体を検証したものではありません。',
    ],
    experiment: 'ars-hub-neu と vng-ars-er の 192.168.100.0/24 を確認します。Dublin 172.20.1.4 ↔ SD-WAN 192.168.100.4 を個別に追跡してください。復路は既に dropped-no-route です。ARS-Transit-NEU の支社間交換だけを無効にすると、ARS の経路は残ったままゲートウェイ経路と往路到達性が消えます。再度有効にしてください。復路の修復とは解釈しないでください。',
  },
  'dual-hub-vnra-global-peering': {
    adaptation: '評価対象は独自に作成した連鎖 UDR の次段ルート欠落実験であり、承認されたリージョン間マネージド VNRA デプロイではありません。VNRA の文書は UDR 誘導と同一リージョン内の連鎖禁止を説明しますが、このリージョン間構成との同等性は示しておらず、専用サブネットの要件もここでは再現していません。内部実装、100 Gbps、HA、実際の Azure は未評価で、アーキテクチャ全体の出典対応は #531 に残ります。',
    witnesses: [
      '所属が定義された端点: sub-r1a-work 10.11.1.4 ↔ sub-r2b-work 10.21.1.4。往路は app-vnra-r1、app-vnra-r2 の順に到達し、復路は逆順です。往路の選択: sub-r1a-work は 10.20.0.0/14 / User / VirtualAppliance / 10.10.2.4、sub-r1-vnra は同じプレフィックスを 10.20.2.4 経由、sub-r2-vnra は 10.21.0.0/16 / System / VNetPeering です。',
      '復路の選択: sub-r2b-work は 10.8.0.0/14 / User / VirtualAppliance / 10.20.2.4、sub-r2-vnra は同じプレフィックスを 10.10.2.4 経由、sub-r1-vnra は 10.11.0.0/16 / System / VNetPeering です。udr-vnra-r1-to-r2 だけを無効にすると sub-r1-vnra は 10.0.0.0/8 / System / None を選択し、往路は app-vnra-r1 の後で dropped-no-route となります。復路は両方を経由して到達します。否定対照: sub-r2c-work 10.22.1.4 → 10.11.1.4 は dropped-peering-access のままです。',
    ],
    experiment: 'WEU 10.11.1.4 ↔ NEU 10.21.1.4 を追跡します。RT-WEU-VNRA-To-NEU (rt-r1-vnra) の remote-spokes-via-neu-vnra (udr-vnra-r1-to-r2) だけを無効にしてください。往路は app-vnra-r1 で停止しますが、復路は引き続き app-vnra-r2、app-vnra-r1 の順に通過します。NEU-C 10.22.1.4 のピアリング アクセス遮断は変わりません。ルートを復元してください。',
  },
  'uc3-bgp-propagation-and-peering-gates': {
    witnesses: [
      '伝達の端点: sub-spoke2-work 10.102.1.4 ↔ site-branch1 10.250.0.100。rt-spoke2 の伝達が無効な状態では、往路は 10.0.0.0/8 / System / None を選んで dropped-blackhole、復路は app-hub-nva 経由で到達します。伝達だけを有効にすると往路は 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway / vng-hub-vpn を選んで NVA なしで到達し、復路は変わりません。復旧するのは到達性であり、検査の対称性ではありません。',
      '元の構成から独立した転送実験: sub-spoke2-work → sub-spoke1-work 10.101.1.4 には 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 が存在しますが、app-hub-nva の後で dropped-peering-forwarded-traffic になります。復路はこの NVA 経由で到達します。peer-hub-spoke1 の bToA.allowForwardedTraffic (受信側 Spoke1 の設定) だけを有効にすると往復とも app-hub-nva 経由で到達しますが、Spoke2 → 支社は dropped-blackhole のままです。伝達の変更だけではこの転送ゲートを修復できません。Spoke1 内の 10.101.1.4 ↔ 10.101.1.5 はアプライアンスなしで到達したままです。',
      '復路テーブルの文脈: 支社 → Spoke2 は sub-hub-gw で 10.102.0.0/16 / User / VirtualAppliance / 10.100.2.4 を選びます。Spoke1 → Spoke2 は sub-spoke1-work で同じプレフィックス・出典・次ホップを選びます。どちらの復路も、それぞれの独立した変更では選択が変わりません。',
    ],
    experiment: '段階 A: rt-aznet-spoke2 (rt-spoke2) の BGP 伝達無効だけを解除し、10.102.1.4 ↔ 支社 10.250.0.100 を追跡して、検査なしで往路が復旧することを確認し、元に戻します。段階 B: peer-hub-spoke1 の bToA 転送トラフィック許可 (受信側 Spoke1) だけを有効にすると 10.102.1.4 ↔ 10.101.1.4 は app-hub-nva 経由で到達しますが、支社への往路は破棄されたままです。フラグを復元してください。',
  },
  'uc4-private-endpoint-udr-override': {
    witnesses: [
      '所属が定義された端点: sub-spoke1-work 10.101.1.4 → sub-spoke1-pe の pe-spoke1-blob 10.101.2.4。ホスト サブネットが RouteTableEnabled の場合、sub-spoke1-work は 10.101.2.4/32 / User / VirtualAppliance / 10.100.2.4 を選び、往路は app-hub-nva 経由で到達します。独立したサブネット復路は 10.101.0.0/16 / System / VnetLocal を選び、アプライアンスなしで到達します。',
      'ホスト サブネットのポリシーだけを無効にすると、往路は 10.101.2.4/32 / System / InterfaceEndpoint / pe-spoke1-blob を選んで直接到達し、復路はアプライアンスなしのローカル経路のままです。対照: Spoke1 10.101.1.4 ↔ Spoke2 10.102.1.4 は app-hub-nva 経由で往復到達します。/32 はこの構成での選択であり、上書きに /32 が必須という意味ではありません。DNS、サービス認可、実際のエンドポイントの応答・セッションは未評価です。',
    ],
    experiment: '同じ VNet の 10.101.1.4 → プライベート エンドポイント 10.101.2.4 を追跡し、sub-spoke1-work を確認します。snet-spoke1-pe のポリシーだけを RouteTableEnabled から Disabled にすると、/32 は User / VirtualAppliance から System / InterfaceEndpoint に変わり、往路は app-hub-nva をバイパスします。独立したローカル復路と変化しない Spoke1 ↔ Spoke2 を確認し、RouteTableEnabled に戻してください。',
  },
  'uc5-ars-branch-to-branch-and-bgp-selection': {
    witnesses: [
      '制御プレーンだけの検証: ars-hub は nextHopId app-hub-nva (10.100.2.4) の優先 192.168.100.0/24 を保持します。branchToBranchTraffic だけを有効にすると、受信側ゲートウェイ vng-hub-vpn の RIB に app-hub-nva 経由の優先経路が現れ、無効にすると消えます。sub-spoke1-work は 192.168.100.0/24 / RouteServer / VirtualAppliance / 10.100.2.4 を保持します。この広告 /24 には所属が定義された宛先がありません。下流への到達は成功ではなく明示的に未評価です。',
      '所属が定義された対照: Spoke1 10.101.1.4 ↔ 支社 10.250.0.100 は往路ではアプライアンスなし、復路では app-hub-nva 経由で到達したままです。往路の選択は 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway です。Spoke1 ↔ Spoke2 10.102.1.4 は往復とも app-hub-nva 経由で到達します。経路交換だけでは非対称な検査は修復されず、端点の所属も作成されません。転送優先度の比較ではありません。',
      '正確な復路の文脈: sub-hub-gw は実験に関係なく、Spoke1 に対して 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 を選択します。',
    ],
    experiment: 'ars-hub の app-hub-nva 経由の 192.168.100.0/24 を確認し、ars-aznet-hub (ars-hub) の支社間交換だけを有効にしてください。vng-hub-vpn に /24 が現れます。無効にして元に戻します。所属が定義された 10.101.1.4 ↔ 支社 10.250.0.100 を、変化しない非対称対照として使用してください。所属のない広告 /24 への到達を主張しないでください。',
  },
  'uc6-ars-default-route-self-blackhole': {
    witnesses: [
      '所属が定義された送信元: sub-spoke1-work 10.101.1.4。外部宛先 8.8.8.8 はモデル内の所有ホストではありません。初期の sub-hub-nva は自分の NVA を指す 0.0.0.0/0 / RouteServer / VirtualAppliance / 10.100.2.4 を選び、往路は app-hub-nva の後でループします。意図的に合成した経路注入の不具合であり、すべての Azure Route Server が自己参照の既定経路を注入するという意味ではありません。',
      'rt-hub-nva の BGP 伝達だけを無効にすると sub-hub-nva は 0.0.0.0/0 / System / Internet を選び、往路は app-hub-nva 経由でモデル上のインターネット境界に到達します。独立したインターネット復路、パブリック NAT、DNS、アプリの成功は未評価です。所属が定義された対照: Spoke1 10.101.1.4 ↔ Spoke2 10.102.1.4 は app-hub-nva 経由で往復到達します。',
    ],
    experiment: 'Spoke1 10.101.1.4 から外部 8.8.8.8 への往路を追跡し、snet-nva の自己参照既定経路を確認します。rt-aznet-hub-nva (rt-hub-nva) の BGP 伝達だけを無効にすると、既定経路は System / Internet となり往路ループがモデル上のインターネット境界で解消します。Spoke1 ↔ Spoke2 の往復対照を確認し、伝達を元に戻してください。インターネット復路は未評価です。',
  },
  'uc7-bgp-lpm-bypasses-summary-udr': {
    witnesses: [
      '所属が定義された端点: sub-spoke1-work 10.101.1.4 ↔ site-branch1 10.250.0.100。初期の sub-spoke1-work は検査用の 10.0.0.0/8 User 集約より 10.250.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway を優先します。往路はアプライアンスなしで到達し、復路は app-hub-nva (10.100.2.4) 経由で到達します。',
      'rt-spoke1 に inspect-branch 10.250.0.0/16 / VirtualAppliance / 10.100.2.4 だけを追加すると、同一プレフィックスの User 経路が優先されます。往路は app-hub-nva に到達しますが、rt-hub-nva は既に BGP を抑制し 10.0.0.0/8 / System / None を選ぶため dropped-no-route になります。復路は app-hub-nva 経由で到達したままです。検証するのは経路選択で、完全な修復ではありません。対照: Spoke2 10.102.1.4 ↔ 支社は往路バイパス・復路検査のまま到達します。10.200.1.4 の検索は /8 User 集約を維持しますが、その宛先の所属を意味しません。',
      '正確な復路の文脈: sub-hub-gw は実験に関係なく、Spoke1 に対して 10.101.0.0/16 / User / VirtualAppliance / 10.100.2.4 を選択します。',
    ],
    experiment: '10.101.1.4 ↔ 所属が定義された支社 10.250.0.100 を追跡します。rt-aznet-spoke1 (rt-spoke1) に有効な inspect-branch UDR を 1 件追加します: 10.250.0.0/16 → VirtualAppliance 10.100.2.4。/16 User 経路が優先されますが、NVA サブネットに支社への次段ルートがないため往路は app-hub-nva で停止します。復路は NVA 経由で到達します。変化しない Spoke2 10.102.1.4 と比較し、追加ルートを削除してください。完全な修復とは呼ばないでください。',
  },
  'subnet-peering': {
    note: '専門検証専用、#531。2026-12-02 に https://learn.microsoft.com/en-us/azure/virtual-network/how-to-configure-subnet-peering#subnet-peering-checks-and-limitations を確認しました。サブスクリプション許可リスト、参加アドレス空間の一意性、VNet ペア当たり 1 リンク、片側 200 サブネット、プレビューの経路可視性が文書化されています。範囲: a1 10.80.1.4 ↔ b1 10.81.1.4 はアプライアンスなしで到達します。除外された a2 10.80.2.4 にも 10.81.1.0/24 / System / VNetPeering が見えますが、往路はサブネット範囲制御で遮断されます。委任サブネットの過剰広告、IPv6、デプロイ制限、機能全体の同等性は未評価です。VNet 全体のピアリングではありません。',
    experiment: 'Participating A a1 10.80.1.4 と Unselected A a2 10.80.2.4 から Participating B b1 10.81.1.4 への経路を比較します。a2 に見える /24 ピアリング経路を確認しますが、転送許可とは扱わないでください。復路も独立に追跡します。この選択サブネット構成は専門検証専用です。',
  },
  'hybrid-vwan-and-hub-spoke': {
    note: '専門検証専用、#531。2026-12-02 に https://learn.microsoft.com/en-us/azure/expressroute/virtual-network-connectivity-guidance#enable-virtual-network-to-virtual-network-or-virtual-network-to-virtual-wan-connectivity-through-expressroute を確認しました。範囲: 従来型 sub-leg-core 10.61.1.4 ↔ sub-vwan-ai 10.50.1.4 は erloc-fra と app-leg-fw、vhub-fw:vhub-weu-sec の順に到達し、復路の検査は逆順です。sub-leg-core は 0.0.0.0/0 / User / VirtualAppliance / 10.60.1.4、sub-vwan-ai は 10.0.0.0/8 / VirtualNetworkGateway / VirtualNetworkGateway / vhub-weu-sec を選びます。erlink-leghub-fra だけを無効にすると、各方向はローカルのファイアウォールの後で dropped-no-route になります。拠点の共有は回線・プライベート ピアリング接続、ゲートウェイ設定、Global Reach を証明しません。デプロイ対応と回線分離は未解決で、ネイティブ経路の証拠は Azure アーキテクチャの認定ではありません。',
    experiment: '所属が定義された CoreBanking 10.61.1.4 ↔ AI 10.50.1.4 を追跡し、各方向に erloc-fra、app-leg-fw、vhub-fw:vhub-weu-sec があることを個別に確認します。拠点ホップは抽象化として扱い、別回線間の自動中継や Global Reach の有効化の証拠にはしないでください。',
  },
  'enterprise-vnet-all-features-showcase': {
    note: '専門診断構成専用、#531/#509。この組み合わせ全体を裏付ける単一の出典はありません。限定した不具合一覧: sub-ana-spark では 10.250.0.0/16 / RouteServer / VirtualAppliance / 10.10.2.10 が /8 ファイアウォール集約より優先されます。所属が定義された 10.12.1.4 ↔ site-zurich-sdwan 10.250.0.100 は両方向とも app-weu-sdwan 経由で到達し、app-weu-azfw は通りません。10.99.0.0/16 / User / None は意図的な破棄です。pe-ana-blob 10.12.2.25 は /32 / System / InterfaceEndpoint を選び、ローカル往復経路はアプライアンスを通りません。他の診断、リージョン間ファイアウォール連鎖、ExpressRoute 回線の同等性、全不具合の網羅性は未評価です。経路選択とエンドポイント ポリシーの文書は仕組みの参考であり、構成全体の忠実性の証明ではありません。',
    experiment: 'sub-ana-spark で 10.250.0.100、10.99.1.4、所属が定義されたエンドポイント 10.12.2.25 を検索します。NVA の LPM 優先、明示的な None 破棄、直接エンドポイント経路を別々に確認してください。所属が定義された 10.12.1.4 ↔ 10.12.2.25 をアプライアンスなしで追跡します。所属のない範囲の検索や一般的な診断件数を到達フローとして数えないでください。',
  },
  'uc8-udr-next-hop-types-and-vng-transit-trap': {
    note: '専門不具合構成、#531/#509。https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-udr-overview#user-defined-routes は次ホップの意味を説明しますが、この Route Server とゲートウェイの混在構成とのデプロイ一致を示しません。sub-spoke1-work では 10.101.128.10 は 10.101.128.0/24 / User / None で破棄、8.8.8.8 は 0.0.0.0/0 / User / Internet を選択します。所属が定義された Spoke2 10.102.1.4 は 10.102.0.0/16 / User / VirtualNetworkGateway を選びますが、往路は dropped-no-route です。Spoke1 10.101.1.4 への復路は app-hub-nva 経由で到達します。4 番目の UDR 種別は rt-spoke2 の VirtualAppliance で、VnetLocal UDR はありません。不正なゲートウェイ中継は単純な次ホップ検索とは別の問題です。Route Server/VNG のデプロイ同等性は未評価です。',
    experiment: 'sub-spoke1-work で 10.101.128.10 (None)、8.8.8.8 (Internet)、所属が定義された 10.102.1.4 (VirtualNetworkGateway) を確認します。10.101.1.4 ↔ 10.102.1.4 を独立に追跡すると、往路のゲートウェイ中継は失敗し、復路は app-hub-nva を使います。所属のない切り出し範囲の検索と不正中継は、最小限の次ホップ学習とは分けてください。',
  },
  'uc9-expressroute-hairpin-two-vnets': {
    note: '専門検証専用、#531。2026-12-02 に https://learn.microsoft.com/en-us/azure/expressroute/virtual-network-connectivity-guidance を確認しました。接続には回線接続とゲートウェイ構成が必要で、拠点の共有だけでは不十分です。範囲: 所属が定義された sub-spoke-a-work 10.101.1.4 ↔ sub-spoke-b-work 10.201.1.4 はアプライアンスなしで er-loc-stockholm 経由で往復到達します。A は 10.201.0.0/16 / VirtualNetworkGateway / VirtualNetworkGateway / ergw-hub-a、B は 10.101.0.0/16 を ergw-hub-b 経由で選びます。erlink-hub-b だけを無効にすると両方向とも 10.0.0.0/8 / System / None を選んで drop-blackhole になります。回線・プライベート ピアリングの所属、現在のゲートウェイ設定、分離、実際の MSEE 経路はこの拠点抽象化には含まれません。構成の副題からデプロイ可能な共有回線設計を推測しないでください。',
    experiment: '所属が定義された 10.101.1.4 ↔ 10.201.1.4 を追跡し、往復の er-loc-stockholm と sub-spoke-a-work の 10.201.0.0/16 を確認します。どちらの経路もアプライアンスを通りません。確認できるのはモデル上の拠点ヘアピンだけで、回線接続や実際の MSEE 経路ではありません。',
  },
}

export const aznetEvidenceJa: Record<string, string> = { ...sourceTitles }
for (const [id, entry] of Object.entries(aznetGalleryUpdates)) {
  const ja = translations[id]
  aznetEvidenceJa[entry.suggestedExperiment] = ja.experiment
  if (entry.qualification.status === 'pending') {
    if (ja.note) aznetEvidenceJa[entry.qualification.note] = ja.note
  } else {
    aznetEvidenceJa[entry.qualification.adaptation] = ja.adaptation ?? commonAdaptation
    entry.qualification.witnesses.forEach((text, index) => {
      if (ja.witnesses?.[index]) aznetEvidenceJa[text] = ja.witnesses[index]
    })
  }
}
