# Azure Network Simulator (AzNetSim): ユーザー ガイドと実践サンプル

**言語 / Language:** [English](./README.md) | **日本語**  
**ライブ アプリケーション:** [https://aznet-simulator.com](https://aznet-simulator.com)

**インタラクティブ Web ドキュメント (日本語):** [https://aznet-simulator.com/docs/?lang=ja](https://aznet-simulator.com/docs/?lang=ja)

**プロバイダーの統合:** Full Hybrid のみを使用します。Virtual WAN とハブ＆スポークの機能は native v2 で引き続き利用できます。独立した VWAN とハブ＆スポークのモード、および旧 VWAN v1 JSON の読み込みは廃止しました。旧データは自動変換や削除を行いません。以下の旧 v1 実例は履歴資料です。実行可能な実例はサンプル ギャラリーから開いてください。WAN キャプチャの読み込みと選択した WAN の Bicep 出力は Azure & Bicep で利用できます。

**Azure Network Simulator (AzNetSim)** は、クラシック Azure VNet、ハブ＆スポーク、Virtual WAN、ハイブリッド／オンプレミス ネットワークを対象とする、ローカル ファーストのトポロジ デザイナー兼説明可能な計画用シミュレーターです。ブラウザー版と Windows デスクトップ版は共通のシミュレーション基盤を使用し、シミュレーションに Azure の資格情報は不要です。有効なルート、BGP／UDR、Route Server、Firewall／NVA の経路、対応するパケット フローを確認できます。実際の Azure コントロール プレーンやパケット配信を保証するものではありません。

実践サンプルは **Virtual WAN、従来型 VNet、混在ネットワーク**を扱います。[対照付き実験](#worked-experiments)、[サンプル カタログ（英語）](./sample-catalog.md)、[現在のルーティング リファレンス（英語）](routing-reference.md)から開始してください。`vwan-simulator.com` と既存のファイル／リンクは引き続き利用できます。保存データは Web サイトのオリジンごとに独立しています。

[機能とドキュメントの対応表（英語）](./capability-documentation-map.md)は、
ネイティブ プロバイダー、UI／ヘッドレス評価、取得／出力の制限と根拠を結び付けます。

---

## 目次

1. [基本的な使い方（ステップバイステップ）](#1-基本的な使い方ステップバイステップ)
2. [ダウンロード可能なサンプル JSON トポロジ](#2-ダウンロード可能なサンプル-json-トポロジ)
3. [サンプル 1: ハブのルーティングの優先順位 (`ExpressRoute` vs `VPN` vs `ASPath`)](#3-サンプル-1-ハブのルーティングの優先順位-expressroute-vs-vpn-vs-aspath)
4. [サンプル 2: セキュリティで保護された仮想ハブと Azure Firewall ルーティング インテント](#4-サンプル-2-セキュリティで保護された仮想ハブと-azure-firewall-ルーティング-インテント)
5. [サンプル 3: スポーク BGP NVA によるダウンストリーム VNet・パートナー サイトへのトランジット](#5-サンプル-3-スポーク-bgp-nva-によるダウンストリーム-vnetパートナー-サイトへのトランジット)
6. [サンプル 4: 3 ハブ全機能エンタープライズ ショーケース（非対称ルーティングを含む）](#6-サンプル-4-3-ハブ全機能エンタープライズ-ショーケース非対称ルーティングを含む)
7. [有効なルート、パス エクスプローラー、自動ルーティング診断の確認](#7-有効なルートパス-エクスプローラー自動ルーティング診断の確認)
8. [Azure Bicep エクスポートと実環境スナップショット比較](#8-azure-bicep-エクスポートと実環境スナップショット比較)
9. [現在のワークスペースとモデル](#9-現在のワークスペースとモデル)
10. [ローカル MCP の設定](#10-ローカル-mcp-の設定)
11. [従来型 VNet と混在ネットワークの実践サンプル](#worked-experiments)

---

## 1. 基本的な使い方（ステップバイステップ）

接続グループを選択すると、直接接続が対象外のメンバーも含め、所属するすべての VNet を
破線の外枠で強調します。これは VNet 自体の選択やパケット到達性を意味しません。
メンバーシップの線は有効な直接接続と区別されます。VNet を選択すると、
所属するすべてのグループへのメンバーシップの線が強調されます。

新しい UI が既定です。**従来の UI を使用**で、設計を変更せずに以前の表示に戻せます。
リソースがないトポロジのタブは、最後のリソースを削除した後も保存確認なしで閉じられます。
キャンバス外のリソースや未適用の設定変更がある場合は、保存または破棄の確認が必要です。
最後の空タブを閉じると、新しい空のトポロジが開きます。
フローのアニメーションとエクスポート操作は必要なときに読み込まれ、読み込み中はメッセージを表示します。
これらの機能を待たずにキャンバスの移動を保存できます。
順方向と戻り方向のセクションはどちらも上枠を実線で表示し、方向は見出しで区別します。
**表示**にはテーマ、言語、キャンバスと接続線のスタイルをまとめています。
**確認 > 制限**では、オブジェクト、測定項目、現在値、公開されている上限値、
上限に対する割合を使用率の高い順に表示します。名前、ID、測定項目で検索でき、
各項目から Microsoft のドキュメント (2026-12-15 確認) を開けます。
従来の UI でも他の診断操作と並ぶ**制限**から開けます。
オブジェクト欄では名前や ID の重複表示を省き、異なる親・場所の情報や ID は保持します。
UDR テーブルのルート数 (システム/BGP ルートは除外)、明示的な VNet ピアリング、
サブネットとゲートウェイ、Route Server のピアとプレフィックス、
ExpressRoute の双方向 IPv4 アドバタイズ、一部の Virtual WAN 接続制限を確認します。
Azure から ExpressRoute へのアドバタイズ上限は **接続ごとに IPv4 プレフィックス 1,000 件**で、
Premium 回線でも同じです。オンプレミスから ExpressRoute への上限とは異なります。
設定数には無効な項目も含めます。ルート数は障害シナリオ適用前のモデルを使用し、
ExpressRoute は送信ポリシーと集約の適用後、Route Server のピア別件数は
受信ポリシー適用前です。重複パスは 1 回だけ数えます。不完全な情報は
**未評価**として末尾に表示し、上限超過は 100% を超える値のまま表示します。
このビューは**網羅的ではありません**。現在のデザインのみを対象とし、実際の
Azure クォータは取得しません。取得済み一覧も不完全な場合があります。
帯域幅、スループット、SNAT ポート使用量、同時フロー数など、トラフィック負荷や
データ プレーン容量の制限は評価しません。上限未満でもデプロイや到達性を保証しません。
サブスクリプション全体のクォータ、未対応 SKU、場所別 ExpressRoute 接続上限は対象外です。

**ヘルプ**には**ドキュメント**と**フィードバック**を配置し、
表示設定と支援機能を分けています。デスクトップ版は同梱のオフライン ガイドを開き、
フィードバック送信は無効のままです。ズーム、表示の調整・リセット、レイアウトの操作は
キャンバスのそばに残しています。**確認**には**制限**、**ルーティングを診断**と
**詳細な診断**をまとめ、結果と警告はワークスペースに表示します。

主な操作は 1 行の **File（ファイル）**、**Edit（編集）**、**View（表示）**、
**Tools（ツール）**、**Checks（診断）**、**Learn（学習）**、**Help（ヘルプ）** です。
ファイルには新規作成、ワークスペース、読み込み、保存、名前を付けて保存、Azure ファイル
（利用可能な環境では共有）をまとめています。編集には元に戻す、やり直し、選択リソースの構成・削除、
クリアがあります。ツールにはリソース追加、検索、詳細操作、ER の場所があり、
学習にはサンプルと練習をまとめています。アカウントと帯は別の操作で、タブと保存状態も
独立しています。狭いウィンドウでは**ワークスペースの操作**から補助コマンドを開きます。
空のキャンバスのリソース追加、設計を開く、サンプル読み込みは非表示にでき、
リソース追加後は消えます。選択時の構成、ルート、追跡、接続操作は選択を保持して
最小化できます。パネルのタイトルをドラッグするか、タイトルにフォーカスして矢印キーを押すと
キャンバス内で移動できます。Home キーで位置をリセットします。位置は同じセッションの
選択変更後も保持されます。**x** で非表示にし、**表示 > 選択アクションを表示**で戻せます。
表示設定はローカルに保存され、再読み込み後も保持されます。保存済みの設計は変更しません。
すべての操作は検索可能なツール ドロワーを開き、右クリックも利用できます。

混在ネットワークのインスペクターでは、オンプレミス サイトの広告プレフィックスと ASN、
VNet のアドレス空間の一覧は、フィールドの外をクリックするか Tab キーで移動すると保存されます。
入力中のカンマや空白は保持されます。サイトの一覧を空にすると、その広告プレフィックスを撤回します。
名前は引き続き即座に更新されます。従来の Virtual WAN 構成ダイアログでは、**変更を保存**を使用します。

Web 版では、**ヘルプ > Windows アプリ**から [Microsoft Store の製品ページ](https://apps.microsoft.com/detail/9P76BP1MXWZ2)を、
**ヘルプ > MCP サーバー**からローカル MCP のセットアップ ガイドを開けます。
リンクはヘルプ内にあり、空のキャンバスには表示しません。現在のデザインは変更しません。

1. **ワークスペースを開く**: 新規セッションは空の混在ネットワークから始まります。**ワークスペース (Workspace)** で保存済み設計を開いたり、新規作成したりできます。アーキテクチャ モードの選択は不要で、クラシック VNet と Virtual WAN ハブを同じ設計に配置できます。従来の Virtual WAN ファイルとサンプルは、互換性のあるエディターでそのまま開きます。
2. **トポロジ オブジェクトの追加**: ワークスペースのコンテキストに応じた操作、またはキャンバスの空白部分の右クリックから、Virtual WAN ハブ、スポーク/ハブ VNet、オンプレミス サイト、および ExpressRoute ピアリングの場所を追加します。場所の選択肢と ER カタログには、2026 年 12 月 1 日時点で Microsoft が掲載する 39 の [ExpressRoute Metro の場所](https://learn.microsoft.com/ja-jp/azure/expressroute/metro)を含みます。個別の都市サイトではなく `City Metro` の項目を選択してください。
3. **ノードへのカスタム テキスト ラベル（任意）の追加**: すべてのノード（ハブ、スポーク/VNet、ExpressRoute ピアリングの場所、オンプレミス サイト）に、図上にピル型バッジとして表示される任意の `label`（最大 120 文字）を設定できます。
   - 選択したオブジェクトの設定ダイアログまたはインスペクターで編集します。従来の Virtual WAN オブジェクトでは、**構成を編集 (Edit configuration)** → **ラベル（任意・図に表示）** を使用します。
4. **接続とルーティング ポリシーの構成**: キャンバス上の任意のノードまたはリンクを右クリックしてコンテキスト メニューを開きます。
   - **仮想ハブ**: ハブのルーティングの優先順位（`ExpressRoute`、`VPN`、または `ASPath`）の設定、**セキュリティで保護された仮想ハブ** の Azure Firewall ルーティング インテント（プライベート トラフィック / インターネット トラフィック）の有効化、**BGP テーブル** / **学習したルート** / **アドバタイズしたルート** / **ファイアウォールのルートを表示** の確認、または **優先ルートを強調表示** を実行できます。
   - **スポーク VNet**: **BGP NVA を追加** したり、NVA の背後にスタンドアロン Azure VNet やダウンストリームのオンプレミス サイトを接続したり、スポーク接続のルート マップを構成したりできます。
   - **オンプレミス サイト**: **ExpressRoute**、**VPN**（BGP または静的）、または **SD-WAN** でハブに接続したり、サイト間 WAN リンクを追加したり、サイトのルート マップや静的ルーティング テーブルを構成したりできます。ハブとサイトの間に **ExpressRoute** 接続を追加すると、ExpressRoute ピアリングの場所が自動的に作成されます。
5. **強調表示と警告アイコンのクリア**: キャンバス上にパスの強調表示やルーティング診断の警告アイコンが表示されている場合は、キャンバス左下の **強調表示とアイコンをクリア (Clear highlights & icons)** ボタンをクリックすると一括で消去できます。
6. **保存と読み込み**: **読み込み (Load)**、**保存 (Save)**、**名前を付けて保存 (Save As)** を使用します。復元用コピーは JSON バックアップではありません。Web のクラウド保存と読み取り専用共有は別の確認操作です。既存の `#s=...` は失効できない読み取り専用スナップショットで、新しい全トポロジ URL は生成しません。デスクトップでは JSON ファイルを共有します。

---

## 2. ダウンロード可能なサンプル JSON トポロジ

画像は英語と日本語のコンパクト UI の再現可能なキャプチャであり、Azure 検証の証拠ではありません。
[取得と保守の手順（英語）](documentation-maintenance.md)を参照してください。JSON をダウンロードして **読み込み (Load)** で
開くか、シミュレーターで開くを使用します。置換前に現在の設計を保存してください。

| サンプル | シナリオ | サンプル JSON ファイル | ワンクリック起動 |
| :--- | :--- | :--- | :--- |
| **サンプル 1** | ハブのルーティングの優先順位 (`ExpressRoute` vs `ASPath`) | [`hub-routing-preferences.json`](../samples/hub-routing-preferences.json) | [シミュレーターで開く](https://aznet-simulator.com/?sample=hub-routing-preferences) |
| **サンプル 2** | セキュリティで保護された仮想ハブとルーティング インテント | [`secured-hub-routing-intent.json`](../samples/secured-hub-routing-intent.json) | [シミュレーターで開く](https://aznet-simulator.com/?sample=secured-hub-routing-intent) |
| **サンプル 3** | スポーク BGP NVA トランジット（ダウンストリーム VNet + パートナー拠点） | [`spoke-bgp-nva-transit.json`](../samples/spoke-bgp-nva-transit.json) | [シミュレーターで開く](https://aznet-simulator.com/?sample=spoke-bgp-nva-transit) |
| **サンプル 4** | 3 ハブ全機能ショーケース（非対称ルーティングを含む） | [`three-hub-all-features-asymmetric.json`](../samples/three-hub-all-features-asymmetric.json) | [シミュレーターで開く](https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric) |

---

## 3. サンプル 1: ハブのルーティングの優先順位 (`ExpressRoute` vs `VPN` vs `ASPath`)

- **サンプル JSON:** [`samples/hub-routing-preferences.json`](../samples/hub-routing-preferences.json)
- **ライブ リンク:** [https://aznet-simulator.com/?sample=hub-routing-preferences](https://aznet-simulator.com/?sample=hub-routing-preferences)

**Dublin Campus**（`10.50.0.0/16`、ASN `65050`）は ExpressRoute と BGP S2S VPN で同じプレフィックスを広告します。受信ハブの ER AS パスは `12076 65050 65050 65050`（プロバイダーを含む 4 ASN）、ローカル VPN は `65050` です。

- **West Europe Hub (ER Preference)** は長い AS パスでも ExpressRoute を選択します。優先順位だけを `ASPath` に変えるとローカル VPN を選びます。確認後に `ExpressRoute` に戻します。
- **North Europe Hub (ASPath Preference)** はハブのルーティングの優先順位が `ASPath` のため、1 ホップの **BGP S2S VPN** 経路を選択します。

![サンプル 1: ハブのルーティングの優先順位](./images/01-hub-routing-preferences.ja.png)

---

## 4. サンプル 2: セキュリティで保護された仮想ハブと Azure Firewall ルーティング インテント

- **サンプル JSON:** [`samples/secured-hub-routing-intent.json`](../samples/secured-hub-routing-intent.json)
- **ライブ リンク:** [https://aznet-simulator.com/?sample=secured-hub-routing-intent](https://aznet-simulator.com/?sample=secured-hub-routing-intent)

このシナリオでは、**プライベート トラフィック**（`10.0.0.0/8`、`172.16.0.0/12`）と **インターネット トラフィック**（`0.0.0.0/0`）の両方で Azure Firewall ルーティング インテントを有効化した **East US Secured Hub** をモデル化しています。

- スポーク間、スポーク・ブランチ間、およびインターネット宛てのトラフィックはすべて **Azure Firewall** を経由します。
- **Boston Retail Branch** は `既定ルートの伝達 (0.0.0.0/0)` を有効化した **静的 S2S VPN** で接続し、Secured Hub から `0.0.0.0/0` を学習します。

![サンプル 2: セキュリティで保護された仮想ハブとルーティング インテント](./images/02-secured-hub-routing-intent.ja.png)

---

## 5. サンプル 3: スポーク BGP NVA によるダウンストリーム VNet・パートナー サイトへのトランジット

- **サンプル JSON:** [`samples/spoke-bgp-nva-transit.json`](../samples/spoke-bgp-nva-transit.json)
- **ライブ リンク:** [https://aznet-simulator.com/?sample=spoke-bgp-nva-transit](https://aznet-simulator.com/?sample=spoke-bgp-nva-transit)

**Central US Hub** は、**Transit NVA Spoke**（`10.10.0.0/16`）内のネットワーク仮想アプライアンス（`10.10.0.4`、ASN `65100`）と BGP ピアリングしています。この NVA は以下の両方へのトランジットを提供します。
- **AI Shared Services VNet (Downstream)**（`10.99.0.0/16`）— Virtual WAN に直接接続せず、NVA スポークにピアリングされたスタンドアロン Azure VNet。
- **Chicago Partner Enclave**（`172.30.0.0/16`、ASN `65050`）— NVA に収容されたダウンストリームのオンプレミス パートナー サイト。

![サンプル 3: スポーク BGP NVA トランジット](./images/03-spoke-bgp-nva-transit.ja.png)

---

## 6. サンプル 4: 3 ハブ全機能エンタープライズ ショーケース（非対称ルーティングを含む）

- **サンプル JSON:** [`samples/three-hub-all-features-asymmetric.json`](../samples/three-hub-all-features-asymmetric.json)
- **ライブ リンク:** [https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric](https://aznet-simulator.com/?sample=three-hub-all-features-asymmetric)

この 3 ハブ構成のエンタープライズ トポロジは、**West Europe Hub**（Secured、`ExpressRoute` 優先）、**East US Hub**（`VPN` 優先）、**Japan East Hub**（Secured、`ASPath` 優先）と、ExpressRoute、BGP VPN、静的 VPN、SD-WAN、スポーク BGP NVA、オンプレミス サイト間 WAN リンク、インバウンド / アウトバウンド ルート マップを組み合わせています。

**EMEA ERP Spoke** (`10.10.1.4`) と **Amsterdam Core DC** (`10.110.1.4`、`10.110.0.0/16` 内) には意図的なトランスポート非対称があります。
- **往路（`EMEA ERP Spoke` → `Amsterdam Core DC`）**: `West Europe Hub` が `ExpressRoute` を優先するため、**ExpressRoute**（`Equinix AM5 Amsterdam`）を通ります。
- **復路（`Amsterdam Core DC` → `EMEA ERP Spoke`）**: `WEU-ER-Out-Prepend-64496` の `64496 64496` により BGP VPN を選択します。両方向は同じ WEU Firewall を通ります。このプリペンドだけを消すと VPN に加え同順位の ER 復路が現れますが、単一パスの対称性は保証しません。確認後に復元します。

これは専門的な診断フィクスチャであり、全機能の検証や正常な運用テンプレートではありません。
[ギャラリーの根拠](../src/gallery-vwan-evidence.ts)は限定 F1 実験と Tokyo の対照を記録します。

![サンプル 4: 3 ハブ全機能ショーケース](./images/04-three-hub-all-features.ja.png)

---

## 7. 有効なルート、パス エクスプローラー、自動ルーティング診断の確認

### 有効なルートと BGP テーブル インスペクター
任意のハブ、サイト、または ExpressRoute ピアリングの場所を右クリックし、**BGP テーブル (BGP table)**、**学習したルート (Learned routes)**、または **アドバタイズしたルート (Advertised routes)** を選択すると、すべての候補ルート、AS パス、および選択理由（タイブレーカー）を確認できます。

![有効なルート モーダル](./images/05-effective-routes-modal.ja.png)

### 自動ルーティング診断（非対称パスの検出）
**Checks > ルーティングを診断 (Check routing)**、続いて **ルーティングの問題を確認 (Review routing issues)** を開き、Azure スポークと **Amsterdam Core DC** 間のモデル化した非対称パスを確認します。範囲と完了を確認し、中断や未評価を問題なしと解釈しないでください。
画像は `Amsterdam` で絞ったグループ化済み所見であり、単一の EMEA 間パスではありません。

![ルーティング診断の非対称パス検出](./images/06-routing-diagnostics-asymmetric.ja.png)

### 確認済みの警告
対象の警告で **警告を確認済みにする** を選ぶと、重要度、ルーティング、
学習の採点、診断の根拠を変更せず、その警告による要確認の装飾だけを解除します。
**確認済みの警告** は未確認の診断の後に表示され、説明や追跡操作も利用できます。
**要確認に戻す** で個別に戻せます。**すべての警告を要確認に戻す** は、
現在の結果にない警告の保存状態も解除します。エラー、接続失敗、情報、
未評価やモデル制限の結果は確認済みにできません。

状態は設計の省略可能な `warningAcknowledgements` に保存され、
ローカル自動保存、JSON の入出力、クラウド保存、元に戻す・やり直すに引き継がれます。
アカウントや共通の診断プロファイルには保存されず、新しい設計には引き継がれません。
同じ根拠での再診断では維持されますが、関連する構成や経路の根拠が変わると再び要確認になります。
表示名、翻訳、レイアウト、グループ内の順序には依存しません。
同じリソースの別の設定変更でも、安全側の判断で再確認が必要になる場合があります。
最大 4096 件を保持でき、既存の確認状態を解除すると空きを作れます。
この項目のない既存ファイルも利用できます。ピアリング経路のバイパスを示す情報メッセージを
警告に格上げするものではありません。

### インタラクティブなパス エクスプローラー
任意のノードを右クリックして **パス エクスプローラーを開く (Open path explorer)** を選択すると、送信元から宛先へのフローを追跡し、ホップごとの詳細な選択理由を確認できます。

![インタラクティブなパス エクスプローラー](./images/07-trace-flow-canvas.ja.png)

---

## 8. Azure Bicep エクスポートと実環境スナップショット比較

Full Hybrid の **ファイルを読み込み** は WAN キャプチャと明示的な 2 WAN の
キャプチャ エンベロープをネイティブ v2 文書として読み込みます。元の VNet
プレフィックス、ハブ テーブル コンテキスト、任意の P2S プールを保持し、
サブネットやクライアントは推測しません。**Azure & Bicep** では Virtual WAN の
収集対象、元のネクスト ホップ ID の限定比較、単一 WAN の Bicep スターターを
選択できます。確認したハブ、セキュリティ保護ハブの Routing Intent、既存 VNet
接続のみを出力し、プレビューと費用の確認が必要です。
[対応範囲と制限（英語）](azure-files.md#full-hybrid-wan-files)。

**Azure** から適用可能な **Azure files** または **Azure & Bicep** パネルを開きます。
- **限定的な Bicep スターター (`.bicep`) のダウンロード**: 対応リソースを出力します。前提条件と未出力項目を確認してください。完全な本番デプロイではなく、VWAN 接続スターターは既存 VNet を変更しません。
- **読み取り専用 PowerShell Azure CLI 収集スクリプト ([`scripts/collect-azure-vwan.ps1`](https://github.com/erjosito/vwan-visual-topology-feedback/blob/main/scripts/collect-azure-vwan.ps1)) のダウンロード**: 実際の Azure 環境から Virtual WAN トポロジと有効なルート テーブルを取得します。
  ```powershell
  Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/erjosito/vwan-visual-topology-feedback/main/scripts/collect-azure-vwan.ps1' -OutFile ./collect-azure-vwan.ps1
  ./collect-azure-vwan.ps1 -VirtualWanId '/subscriptions/SUB/resourceGroups/RG/providers/Microsoft.Network/virtualWans/WAN' -IncludeEffectiveRoutes -OutputFile ./vwan-observation.json
  ```
- **記録したルート／フィールドとモデルの比較**: 不足、拒否、古い観測、未対応を明示します。継続的ライブ監視ではありません。

Windows では必要なツールが既にインストールされている場合に、ローカル読み取り専用
Azure CLI 収集を明示的に使用できます。資格情報はキャンバス レンダラーに渡しません。
不一致の報告はトポロジ、証拠、再現情報をローカル ZIP に出力し、自動アップロードしません。
アドレス、リソース ID、メモ、元の収集メタデータは匿名化しません。
[Azure ファイルと再現バンドル（英語）](./azure-files.md)を参照してください。

![Azure ファイル ドロワー](./images/08-azure-files-export-import.ja.png)

<a id="worked-experiments"></a>
## 従来型 VNet と混在ネットワークの実践サンプル

[現在のルーティング リファレンス](routing-reference.md)と併せて使用してください。
以下は採点付き練習や新しい Azure 実機検証ではなく、既存ギャラリーの限定実験です。
設計を保存してから **学習 > サンプル トポロジ**またはリンクで開きます。
デスクトップでは JSON をダウンロードし、**ファイル > 読み込み**を使用できます。
リソース名とネイティブ ID は日本語 UI でも英語のままです。

元のサブネットを選び、ルート確認またはコンテキスト メニューを使用します。
パス エクスプローラーで指定した所有済みエンドポイントを選び、往路と復路を別々に記録します。
UDR を変更する場合は元の VNet の構成でサブネットのルート テーブルを開き、
指定したルートの有効状態だけを変更します。各実験後に復元するか、**編集 > 元に戻す**を使用します。

<a id="example-peering-override"></a>
### サンプル 5: /32 による VNet ピアリング経路の上書き

[シミュレーターで開く](https://aznet-simulator.com/?mode=full&sample=minimal-peering-route-override) /
[JSON](../public/docs/samples/azure-net/minimal-peering-route-override.json)。
前提: IPv4 CIDR、VNet 全体のピアリング、UDR。

1. `sub-a` の `10.40.1.4` から `sub-b` の `10.41.1.4` をトレースします。
   送信元では User / `None` の `10.41.1.4/32` がピアリングの `/16` より優先されます。
   往路は `dropped-blackhole`、独立した復路は `delivered` です。
2. 送信元 UDR テーブルでその `/32` だけを無効にします。選択経路は
   `10.41.0.0/16`、System / `VNetPeering` に変わり、両方向がアプライアンスなしで到達します。
3. 対照: 隣接する `10.41.1.5` への通信は変更前後とも両方向が到達します。
   `/32` を再度有効にして、元の宛先だけが再び失敗することを確認します。

これは最長プレフィックス一致の実験であり、NSG やピアリング障害の検証ではありません。
根拠: [変更前・変更後・復元のネイティブ テスト](../src/gallery-foundations.test.ts)。

![従来型ピアリング経路上書きのワークスペース](images/09-peering-override.ja.png)

<a id="example-gateway-return"></a>
### サンプル 6: GatewaySubnet の復路検査だけを修復

[シミュレーターで開く](https://aznet-simulator.com/?mode=full&sample=hub-spoke-firewall-udr) /
[JSON](../public/docs/samples/azure-net/hub-spoke-firewall-udr.json)。
前提: ゲートウェイ トランジット、UDR、到達性と検査経路の違い。

1. Data の `sub-data-db` (`10.2.1.4`) と Zurich の `site-zurich-br`
   (`172.16.50.4`) をトレースします。往路は `172.16.0.0/12`、
   User / `VirtualAppliance` / `10.0.1.4` を選び `app-hub-azfw` を通ります。
   復路は到達しますが、`sub-hub-gw` が `10.2.0.0/16`、
   System / `VNetPeering` を選ぶため Firewall を迂回します。
2. `RT-GatewaySubnet-Return` (`rt-gw-subnet`) の
   `spoke-data-via-azfw` (`udr-gw-to-data`) だけを有効にします。
   復路は `10.2.0.0/16`、User / `VirtualAppliance` / `10.0.1.4` となり、
   両方向が `app-hub-azfw` を通ります。
3. 対照: Application の `10.1.1.4` と同じ支店の通信は両方向とも検査されたままです。
   ルートを無効にして元に戻します。

初期状態でも両方向はルーティング モデル上で到達します。変更対象は復路の検査であり、
アプリケーション障害や ER/VPN の対称性を修復した証拠ではありません。
根拠: [ギャラリーの経路・パス テスト](../src/gallery-aznet-evidence.test.ts)。

![従来型 Firewall とゲートウェイのワークスペース](images/10-gateway-return.ja.png)

<a id="example-indirect-return"></a>
### サンプル 7: VWAN と間接スポークの Firewall

[シミュレーターで開く](https://aznet-simulator.com/?mode=full&sample=azure-vnet-indirect-firewall) /
[JSON](../public/docs/samples/azure-net/azure-vnet-indirect-firewall.json)。
前提: Full Hybrid ネイティブ v2、接続の静的ルート、ピアリング。
Firewall はスポーク内にあり、セキュリティで保護された仮想ハブではありません。

1. セキュリティ VNet 接続の静的ルートの伝達を有効のままにします。
   `direct-work` (`10.1.1.4`) と `indirect-work` (`10.2.1.4`) は
   両方向とも `fw` (`10.0.0.4`) を通って到達します。直接スポークは
   `10.2.0.0/16`、`VirtualNetworkGateway` を選び、
   Firewall のサブネットからは間接 VNet へのピアリング経路を使用します。
2. `Indirect return through Firewall` (`return-routes`) の
   `Return through Firewall` (`return`) だけを無効にします。
   往路は `fw` 経由で到達したままですが、復路は `10.0.0.0/8`、
   System / `None` を選び `dropped-blackhole` となります。
3. 対照: 直接スポーク内の `10.1.1.4` と `10.1.1.5` はアプライアンスなしで到達します。
   復路 UDR を復元して元の組を再確認します。

静的ルートの伝達を無効にした構成は別の **not-assessed** ケースであり、
検証済みの経路撤回結果ではありません。ルーティング インテント、ホスト VNet の重複、
インターネット送信、Firewall ポリシーやセッションは対象外です。
根拠: [ネイティブ実験](../src/gallery-aznet-evidence.test.ts) /
[対応範囲](indirect-spoke-firewall.md)。

![仮想ハブと間接 Firewall スポークの混在構成](images/11-indirect-return.ja.png)

## 9. 現在のワークスペースとモデル

以下の日本語セクションは Web と同梱 Electron ドキュメントにあります。

| 内容 | ガイド |
| --- | --- |
| 保存、名前を付けて保存、タブ所有権、復元不可 | [保存と復元](https://aznet-simulator.com/docs/?lang=ja#save-recovery) |
| 非公開ライブラリ、GUID 保持バックアップ、共有 | [クラウド](https://aznet-simulator.com/docs/?lang=ja#cloud-backup-sharing) |
| 下書き保持の折りたたみ、インスペクター適用 | [構成](https://aznet-simulator.com/docs/?lang=ja#optional-editors) |
| ゲートウェイ、デュアル ER、独立重複、VPN NAT | [ルーティング](https://aznet-simulator.com/docs/?lang=ja#routing-configuration) |
| WAN 所有権、バックボーン、方向別 WAN 間接続の仮定 | [VWAN ファブリック](#vwan-fabrics) |
| 明示的なリモート クライアント、ルートと独立復路 | [P2S リモート アクセス](#p2s-remote-access) |
| リージョン／グローバル直接メッシュと非推移性 | [接続 VNet グループ](#connected-vnet-groups) |
| 受信ゲートウェイ設定、既定値、不明な取得情報 | [ExpressRoute の経路学習](#er-route-learning) |
| 内部 LB フロントエンド経由のタプル保持 NVA 転送 | [限定 HA ポート](#ha-ports-steering) |
| ルート、BGP 隣接、診断、警告注意、フロー出力 | [確認と診断](https://aznet-simulator.com/docs/?lang=ja#diagnostics-and-trace) |
| NSG、NAT、LB、Private Link、プライベート プロキシ | [パケット／アプリケーション](https://aznet-simulator.com/docs/?lang=ja#packet-application-scope) |
| 独立練習、現行カリキュラム、証拠、カリキュラム実績 | [学習](https://aznet-simulator.com/docs/?lang=ja#learning) |

**保存と復元は別です。** 初回 Save は保存先を選び、以後は確認済み保存先を使用します。
Save As は成功確認後に変更します。詳細で復元用コピー、確認済みファイル、一致するクラウド
を区別します。未確認ダウンロードや保存中に追加した編集は確認済みではありません。
復元が利用不可／別ウィンドウ所有ならファイルに保存または構成済みクラウドに保存を使用し、
閉じる前に各変更タブを保存します。下書きを適用し、閉じる際は保存／破棄／キャンセルを選びます。

**クラウド保存は明示操作です。** 個人アカウントと構成が必要で、編集は自動アップロード
しません。バックアップはクラウド保存 GUID とリソース ID を保持します。プレビューでは一致を
スキップし、競合は保持が既定で、上書きは個別確認です。バッチはトランザクションではありません。
共有権限、学習履歴、ファイル権限は含みませんが、JSON 内の秘密情報は削除しません。
Web リンクは 30 日間、最新保存を公開し固定スナップショットではありません。取得済みコピーは
回収できません。Electron は JSON ファイルを共有します。[詳細（英語）](./cloud-accounts.md)。

**非表示でも構成は保持します。** VWAN 任意セクションは入力／下書きと構成要約を保持し、
周囲の警告を隠しません。独立重複 VNet は接続を意味せず直接重複ピアリングは拒否し、
共通トランジットの曖昧性は未評価の場合があります。無効なローカル ゲートウェイでも
リモート トランジットと競合します。Azure の ER 重みは復路サイトを選択しません。

**パケット／アプリケーションは限定モデルです。** NSG と復路はルートと別です。
v2 複数 SNAT は最大 4 NVA、後続ルールは変換後タプル、逆変換は元の変換器への到達後のみです。
承認済み Private Link Service はエンドポイント、1 NAT、Standard 内部 NIC ベース LB を結び、
VNet 全体のトランジットではありません。プライベート Application Gateway TCP と
Standard／Premium Firewall 明示／捕捉プロキシは別々のクライアント／上流接続を扱います。
HTTP Host と非検査 HTTPS SNI の宛先動作は異なります。全フィールドの画面操作を保証しません。
基本 v2 HTTP(S) は明示的に選択した AppGW のパブリック／プライベート
フロントエンドと元のプライベート バックエンドを扱い、往路と復路を個別に評価します。
プロビジョニング時の従来型／拡張機能と、不明な WAF ポリシーは別の判定条件です。
選択した一つの区間に一つの元の Firewall のみを組み合わせます。
宣言されたプライベート SNAT 範囲を使うネットワーク ルール、
第三の接続を作るアプリケーション ルール捕捉、または選択した AppGW
プライベート フロントエンドへのパブリック Firewall DNAT が対象です。
X-Forwarded-For はメタデータであり、NSG の送信元 IP ではありません。
[HTTP／Firewall 契約（英語）](l7-dns-design.md#basic-https-and-firewall-composition-157-610)を参照してください。
省略可能な URL パス マップは、既存バックエンドを既定とし、追加の元プールごとに
HTTP(S)／ポート／宣言正常性を保持します。完全一致または末尾 `*` の ASCII パスを
大文字小文字を区別せず配列順に評価し、最初の一致を選びます。最長一致や外側ルールの
優先度では並べ替えません。不一致だけが既定を選び、選択先の不明／異常な正常性では
後続に進みません。クエリ／フラグメントを含まない絶対パスを指定します。
エンコード済み、非 ASCII、正規化に依存するパスの照合は未評価です。
書き換え／リダイレクトは対象外です。[限定パス契約（英語）](l7-dns-design.md#ordered-url-path-increment-157)。
汎用 HTTP、Front Door、実 DNS、TLS 検査、任意追加ルーター合成、容量、可用性は未対応／未評価です。
[契約（英語）](../src/application-capabilities.ts)とインストール済み MCP 情報を参照してください。

<a id="resource-selected-dns"></a>

### リソースを選択する DNS

**ツール > DNS**（従来 UI: **ワークスペースの操作 > DNS**）を開きます。
**DNS 設定**でプライベート ゾーン、A/CNAME レコードと VNet リンクを追加し、
クライアント VNet の DNS 設定を明示します。対象リソースをドロップダウンから選び、
**選択したリソースを名前解決**を実行します。検索時に FQDN を入力する必要はありません。

Blob はストレージ アカウント名と元のプライベート エンドポイントを関連付け、
必要に応じて DNS ゾーン グループを選択します。VM は元のワークロードにホスト名ラベルを
設定し、VNet リンクで **VM の自動登録**を有効にします。オンプレミス DNS のサーバー、
サイトとゾーンからも対象を選べますが、この段階では転送と DNS 通信を評価しません。
**DNS の変更を適用**で通常の保存／元に戻すの履歴に反映します。未保存の編集内容を閉じる
場合は明示的に破棄します。DNS の回答は通信やアプリケーションの可用性を保証しません。
[詳しい対応範囲（英語）](private-dns.md)を参照してください。

<a id="vwan-fabrics"></a>

### VWAN ファブリックの作成

**前提:** ネイティブ VWAN または Full Hybrid の仮想ハブを使用します。統合ワークスペースでも
プロバイダーは別で、v1 サンプルは互換エディターで開きます。最大 2 WAN はアプリの制限で Azure クォータではありません。

1. キャンバスの **VWAN を追加**で Standard WAN を作成します。最初のハブ追加でも WAN が作成され、
   以後のハブは唯一の WAN に所属するか、所有者を選択します。
2. WAN を選択して名前やハブ追加を操作します。ネイティブ VWAN は **ブランチ間トラフィックを許可**、
   Full Hybrid は **WAN ブランチ間のルート伝達**と **この WAN にハブを追加**を使用します。
   ネイティブ VWAN ではハブの **Virtual WAN スコープ**を変更し、新旧ピアを確認して所属変更を確認・保存します。
   Full Hybrid では **Virtual WAN メンバーシップ**でピアを確認し、**ハブを移動**を選びます。
3. 移動後はルートと両方向の追跡を確認します。自動バックボーンは同一 WAN 内のみです。
   カプセルと破線は所有権でパケット ホップではありません。WAN 削除前に全ハブを移動します。
4. 確認済みの 2 キャプチャ合成などで既存のネイティブ VWAN 間 VPN 宣言がある場合、
   どちらかのハブで **S2S tunnel enabled**、**VPN model provenance**、
   **A to B / B to A IPv4 export prefixes** を編集します。この欄は英語表示です。
   選択済み Default テーブルのルートを方向別にエクスポートし、空欄はエクスポートなしです。
   リモートからの復路プレフィックスも宣言してください。

これは設計編集であり Azure リソース移動やゲートウェイ セッション確立ではありません。
不明な根拠は未評価です。Full Hybrid はハブのコンテキスト メニューから
**WAN 間 VPN を作成**できますが、自動的には推測しません。
ネイティブ JSON と元に戻す／やり直しで保持します。複数 WAN のネイティブ VWAN と
WAN 間接続を含む Full Hybrid の Bicep 出力は、所有権を平坦化せず拒否します。
[詳細（英語）](./azure-files.md#authoring-vwan-fabrics)。

<a id="vnet-address-space-endpoints"></a>

### サブネット情報のない VNet を追跡する

Full Hybrid では、IPv4 アドレス空間と空の `subnets` 配列を持つ VNet に、
プレフィックスごとにルーティング エンドポイントを用意します。元の VNet を右クリックし、
**パス エクスプローラーを開く**から送信元と宛先を選択して、往路と復路を別々に確認します。
既知のサブネットがある VNet の既存エンドポイントは置き換えません。

結果は宣言済みアドレス空間への到達性であり、サブネット、NIC、ワークロードは作成しません。
ローカル、接続先の仮想ハブ、明示 WAN 間 VPN、P2S、通常の VNet 全体ピアリングを限定的に評価します。
サブネット範囲のピアリング、接続グループ、Classic ゲートウェイ、アプライアンスや
インターネットへの引き渡しは未評価です。ハブの Routing Intent は元の Firewall を経由できます。
パケット、アプリケーション、実通信、追加のアドレス空間ルート テーブルは推測しません。

v2 のヘッドレス フローは `{kind:"vnet",vnetId:"元の ID"}` と明示 IPv4 アドレスを使用します。
古いビルドでは評価できないため `capabilities.vnetAddressSpaceEndpoints` を確認してください。
JSON の元の VNet と空のサブネット情報は保持します。従来プロバイダーや保存済み設計の自動変換ではありません。

<a id="p2s-remote-access"></a>

### 限定 P2S リモート アクセスの構成

**前提:** 明示的な仮想ハブが必要です。Full Hybrid のネイティブ v2 と従来の
ネイティブ VWAN が対応します。Classic VNet の P2S ゲートウェイや自動変換は対象外です。

1. Full Hybrid ではハブの構成から **P2S リモート アクセス**を開き、
   **P2S ゲートウェイを追加**を選びます。根拠、接続構成、重複しない IPv4 プールを
   確認して **P2S ゲートウェイを保存**します。従来の VWAN はハブを保存します。
2. Full Hybrid では保存したゲートウェイの下の **代表 P2S クライアントを追加**で、
   構成と正確なプール内 IPv4 を指定して保存します。従来の VWAN はハブ メニューの
   **P2S クライアントを追加**を使います。アドレスは自動割り当てではありません。
3. クライアントのルート証拠を選びます。**predicted** はハブの Default ドメインから
   非既定ルートを予測する仮定、**configured** はインストール済みルートの手動宣言、
   **observed** は取得時刻付き実測、**unknown** は転送を保証しない不明です。
   **クライアント ルート**でプレフィックスを確認します。
4. クライアントから宛先と、宛先からクライアントを別々に追跡します。明示 WAN 間 VPN では
   宛先のエクスポートと P2S プールへの復路エクスポートが両方必要で、往路成功だけでは不十分です。

ネイティブ JSON はクライアントと証拠モードを保持します。コレクターの任意指定
`-IncludeP2s` は許可リスト内のゲートウェイ／構成／プールを取得しますが、認証、セッション、
代表クライアント、インストール済みルートは取得しません。Bicep 出力は拒否します。
Full Hybrid の全体診断は代表クライアントを含みます。従来の診断はスポーク／サイトが対象です。
v2 のヘッドレス `p2sClient` は `clientId`、v1 は `id` で元のクライアントを指定します。
古い v2 ビルドはフィールドを保持しても評価しないため、P2S 対応能力を確認してください。
スプリット トンネル IPv4 のみで、プロファイル取得、認証、
地理的ハブ自動選択、クライアント間、強制トンネル、OS メトリック、実セッションや配信認定は対象外です。
[制限（英語）](./azure-files.md#bounded-p2s-remote-access)。

<a id="connected-vnet-groups"></a>

### 適用済み接続 VNet グループの作成

**前提:** Classic／Full Hybrid のネイティブ v2 VNet です。適用済みの VNet 全体の IPv4 接続を
モデル化し、AVNM の検出ルールやデプロイではありません。

1. 空白キャンバスを右クリックし **ここに接続グループを追加**を選び、
   **接続グループ名**、**接続スコープ**、メンバー VNet を設定します。
   VNet の **接続グループのメンバーシップ**からも編集できます。
2. **リージョン内**は既知の同一リージョン、**グローバル**はリージョンをまたぐ直接接続です。
   1 VNet の所属は最大 2 グループです。
3. グループ選択は直接接続が対象外のメンバーも強調します。元サブネットの有効ルートと実際の直接リンクを
   確認し、両方向を追跡します。グループや所属の線は転送ホップではありません。
4. 所属を 1 つ削除して同じフローを再評価します。共通所属は直接接続であり、
   異なるグループ間のトランジットにはなりません。グループ削除は VNet、ピアリング、ハブ接続を保持します。

ネイティブ保存と元に戻す／やり直しに対応しますが、AVNM 取得／デプロイはありません。
未対応の Bicep／ネイティブ VWAN 変換は拒否します。VNet アドレス空間が同一重複すると、
サブネットが異なっても該当メッシュ ルートを撤回します。リージョン不明、部分重複、
同一ペアのピアリング優先順位、Private Endpoint、アプライアンス／ゲートウェイ トランジットは未評価です。
[グループの例](../public/docs/samples/azure-net/connected-vnet-groups.json)では
アプリ／サービスとサービス／分析の非推移性を確認できます。[契約（英語）](./azure-files.md#applied-connected-vnet-groups)。

<a id="er-route-learning"></a>

### ExpressRoute の受信側経路学習の構成

**前提:** 既存プライベート ピアリング回線上の対象 Azure 起点ルートです。設定は回線やリンクではなく
受信ゲートウェイごとの経路学習であり、パケット ACL ではありません。

1. スタンドアロン VNet の構成で ExpressRoute ゲートウェイの **ExpressRoute の経路学習**を開きます。
   **リモート仮想ネットワークからのトラフィックを許可** (`allowRemoteVnetTraffic`) と
   **リモート Virtual WAN ネットワークからのトラフィックを許可** (`allowVirtualWanTraffic`) を別々に設定します。
2. Full Hybrid ハブでは **Virtual WAN 以外のネットワークからのトラフィックを許可**
   (`allowNonVirtualWanTraffic`) を設定します。ネイティブ VWAN も値を保持しますが、
   スタンドアロン VNet ゲートウェイ起点はなく、ハブ間／顧客ルートはフィルターしません。
3. 受信側のリモート VWAN 許可を無効にすると、ルート マップのアップグレードに関する既知の注意事項が表示されます。
   検証済みの再現に限り、送信元ハブの **高度なシミュレーション エビデンス**を展開し、
   **送信元ハブのルート マップ アップグレード状態**を設定します。Azure の設定や編集可能な BGP コミュニティではありません。
   `legacy` は未アップグレードの明示仮定、`upgraded` は既知のフィルター迂回の注意、
   `unknown` はフィルターを保証できない状態です。
4. 受信側を 1 つ無効にして取り込み Azure プレフィックスと両方向の追跡を確認し、戻して再確認します。
   顧客ルートと逆方向の受信設定は別です。Full Hybrid の同一回線に直接接続した VWAN／
   スタンドアロン VNet 間交換は Global Reach を必要としません。

新規ゲートウェイ／ハブは対象設定を無効にし、従来 JSON の省略値は有効な動作を維持します。
取得値は真偽値または明示的不明で、既定値を推測しません。ネイティブ保存は設定を保持します。
スタンドアロン Bicep は両プロパティを出力しますが、未取得設定は拒否します。
VWAN スターターはデプロイできない宣言済み設定を拒否します。受信許可は推移ルーティングの許可や
HRP の変更ではありません。[フィールドと根拠（英語）](./azure-files.md#expressroute-azure-origin-route-learning)。

<a id="ha-ports-steering"></a>

### 限定内部 HA ポート転送の構成

**前提:** ネイティブ v2、内部 Standard LB／フロントエンド／プールが各 1 つ、
元の単一 NIC／単一 IP の `nva-vm` バックエンドです。複数 NVA だけでは HA になりません。

同じ元 NIC／IP タプルだけを共有する送信専用パブリック Standard LB を別に 1 つ配置できます。
既知のパブリック フロントエンド／プール各 1 つ、Standard 静的パブリック IP と
明示的な TCP/UDP 送信規則を使用し、プローブや受信規則は含めません。
これはプライベート プローブのヘルスと独立した各 NVA 自身の直接インターネット通信の SNAT です。
ワークロード中継のインターネット HA やセッション回復性を意味しません。

VNet の詳細図では各 LB を **ロード バランサーの関連付け** に一度だけ表示します。
内部／パブリック フロントエンドの種類、既知の IP、配置サブネットと、
バックエンドのワークロード／NIC の所属を区別します。サブネットの関連付けボタンは
同じ LB を表示し、追加 LB や転送リンクではありません。不明なアドレスは推定しません。

NIC にはネットワーク インターフェイスのアイコンを使います。単一 NIC と明示的に
関連付けられた NVA は NIC の下に接続し、別の並列 VM として重複表示しません。
複数 NIC のデバイスは同一サブネット内でも共有される元のデバイスを一度だけ表示し、
NIC の参照から移動できます。NIC の NSG 操作と NVA の操作は別々に維持します。
これらはインベントリの関連付けであり、転送経路ではありません。

1. 所有 VNet の **VNet の詳細 > Standard Load Balancer** で **元の LB を選択**し、
   **通常の LB ルール**を開いてルール名を入力します。**Floating IP を使用する内部 HA ポート**と
   **NVA がタプルを保持して転送すると宣言する（未検証）**を有効にし、
   元フロントエンド／プール／プローブを指定して LB ルールを保存します。
2. **独立した LB 正常性プローブ**と元バックエンドを確認します。正常性を明示し、不明を正常と見なしません。
   プローブ NSG とクライアント データ NSG は別に評価します。
3. 送信元サブネットの UDR で `VirtualAppliance` と内部フロントエンドのプライベート IP を指定します。
   選択 NVA の転送と次のルート、および同じ必要バックエンドを通る独立復路を構成します。
4. **確認 > フロー エクスプローラー > パケット**を開きます。従来のパケット／パス操作も同じ画面に移動します。
   HA 演習では **カリキュラムの正確なプローブ**を選ぶか、元の送信元／宛先を指定し、
   **パケット ルーティングを追跡**します。プリセットは自動実行しません。
   プロトコルと宛先ポートは常に表示し、**トラフィックの詳細**で送信元ポートを編集できます。
   明示指定、構成由来、代表値を区別します。単一プローブは全ポート／全クライアントの証明ではありません。
   両方向、選択バックエンド、プローブ根拠、対称性を確認し、**元のバックエンドを強調表示**で場所を確認します。
   次ホップは VIP のまま、パケット タプルは保持され DNAT されません。
   図で往復のホップ列、タプル変換、NSG の結果、条件付き／不明な境界を区別し、詳細な根拠も残します。
   閉じて再度開いても選択を保持しますが、構成やタプルの変更で前の結果は無効になります。
   実際のキャプチャや配信の証明ではなく、モデルの評価です。

**トポロジ**、**ホップ図**、**根拠**は同じ提出済み結果を表示し、切り替えても再実行しません。
編集で根拠とキャンバスの強調表示を無効にします。エクスポートはルート専用で、パケットのエクスポートではありません。
サブネットの送信元／宛先操作は、ポートや VM なしでルーティングを開始できます。
ワークロード／NIC／IP の元 ID を保持し、複数の IP 構成がある場合は明示的に選択します。
グループ経路の方向、表示数／総数、個別ペアの詳細を維持します。
デスクトップは幅変更／拡大に対応し、狭い画面ではトポロジに戻る操作を使用します。

ネイティブ JSON はルールとゲスト仮定を保持します。HA ルールの取得／インポートだけでは
その仮定やデプロイ対応は成立しません。独自ハッシュ、実プローブ、切替時間、状態複製、
セッション継続はシミュレーションしません。VIP 直接宛先、非 Floating／パブリック HA ポート、
複数 NIC、連鎖転送、追加バックエンド NAT は未対応／未評価です。
[限定契約（英語）](../PLATFORM.md#bounded-internal-ha-ports-nva-forwarding-245)。

## 10. ローカル MCP の設定

[日本語 MCP 設定セクション](https://aznet-simulator.com/docs/?lang=ja#mcp-server)
はオフラインにも同梱し、Node 22 以上、`mcp-v<version>` パッケージ、ソース構築、stdio 設定、
更新を説明します。`get_capabilities` と `get_schema` でインストール済み操作／例を取得し、
先に入力検証、次に明示条件の評価と制限付き証拠確認を行います。Azure デプロイやキャンバス変更
は行いません。AI クライアントは入力／結果をプロバイダーへ送る可能性があり、ローカル MCP は
ホスト Copilot をオフライン化しません。[技術契約（英語）](../PLATFORM.md#local-mcp--copilot-skill)。
