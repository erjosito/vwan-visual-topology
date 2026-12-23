# Azure Route Server NVA high availability: authoring and evidence boundary

## Placement and delivery boundary

Published as the regular guided bilingual **C10b** chapter, `v2-ars-nva-ha`,
immediately after C10's Azure Load Balancer (ALB) and vendor-inspection lesson.
Course content version **12** introduces it; its 20 assessed tasks supply 200
first-time XP through new award IDs. Existing C11/C12 stable IDs, title numbers,
award prices, belt thresholds and belt checkpoints are unchanged. Returning
learners retain later access and can explicitly take the new challenge; new
learners encounter it in sequence.

`src/learning/ars-nva-ha-scenario.ts` supplies the product starter without
importing tests. `ars-nva-ha-course.ts` supplies native configuration, effective
route and packet inspection checks plus bounded interpretation questions.
`tests/fixtures/ars-nva-ha.ts` remains the independent native reference fixture.
No authoring JSON is exposed in the learner flow.

### Native starter binding

`tests/fixtures/ars-nva-ha.ts` supplies both `active-active` and
`active-standby` snapshots. Import a snapshot into a separate design for this
standalone comparison. The product chapter starts active/active and learners
configure the active/standby preference through the original NVA editor.
Its optional interface-SNAT variant uses the preferred/standby snapshot and
explicit matching `nva-snat` declarations on both original NVAs.

| Resource | Native identity / address |
|---|---|
| Transit hub | VNet `hub`, `10.80.0.0/16` |
| Transit Route Server | `ars`, subnet `ars-subnet` |
| NVA 1 | `primary`, `10.80.1.4`, subnet `primary-subnet` |
| NVA 2 | `standby`, `10.80.2.4`, subnet `standby-subnet` |
| Application client | workload `client`, NIC `client-nic`, IP `client-ip`, `10.81.1.10`, VNet `application`, subnet `work` |
| Remote server | workload `server`, NIC `server-nic`, IP `server-ip`, `10.82.1.10`, VNet `remote`, subnet `remote-work` |

Use TCP source port 49152 and destination port 443 throughout. Both NVAs use
ASN 65080 and advertise `10.81.0.0/16` and `10.82.0.0/16`. In the
active/standby snapshot, NVA 2 prepends two additional 65080 entries for both
prefixes. The active/active snapshot removes those prepends.

The reference fixture has no load balancers, VPNs, on-premises sites or UDRs.
The product starter additionally prepares an **unattached, disabled** UDR table
in Sweden Central for the later direct-primary pin experiment; it contributes
no initial steering. Both
workload VNets use the hub's ARS propagation; the hub's original direct VNet
peer routes supply onward NVA transit. Inspect effective tables `work` and
`remote-work`, not only the ARS RIB. Native packet witnesses inspect both
directions through NVA 1, through NVA 2 after NVA 1 VM failure, and through
NVA 1 again after restoration in the preferred/standby snapshot. Grading uses
native exact-address flow requirements, not a claim that the packet's unknown
security/application-delivery fields are certified. Whole-VM failure is the
saved `simulatedVmFailure` field on the original appliance, not an ER overlay.
Restore removes that field; missing and explicit false both mean restored.
The pin exercise deliberately blocks the request after another VM failure,
then removes the steering override with the simulator-only UDR toggle. On
Azure the corresponding operation is route removal/replacement, not a toggle.

The starter has a hub Azure Route Server (ARS), two same-ASN NVAs, original
workload endpoints, advertisements in both directions and NVA onward routes.
Compare equal-ranked active/active advertisements with an AS-prepended backup.
Keep the original request/reply endpoints throughout.

## Learner introduction / 学習者向け導入

**EN — Two appliances, two independent directions.** Your team is considering
BGP-based NVA high availability instead of the ALB pattern from C10. ARS
exchanges routes; workload traffic traverses the NVAs, not ARS. Inspect the
request and reply separately, prefer a standby path, fail and restore one VM,
then explain what the observed routes do and do not prove about a stateful
service.

**JA — 2 台の装置と、独立した往路・復路。** チームは C10 の ALB 構成に代わる、
BGP を使った NVA の高可用性を検討しています。ARS は経路を交換しますが、
ワークロードの通信は ARS ではなく NVA を通過します。要求と応答を別々に確認し、
待機系の経路に優先順位を付け、1 台の VM を障害状態にしてから復旧させます。
その後、観測した経路から、ステートフルなサービスについて何が分かり、
何が分からないかを説明してください。

## Guided sequence / 演習手順

### 1. Establish the control-plane and failure boundaries

**EN:** Identify ARS, both NVA VMs and their original NIC next hops. Explain
which component exchanges BGP routes and which forwards the original
conversation. Contrast an ALB probe reporting an unhealthy backend with an
entire NVA VM failing.

**JA:** ARS、2 台の NVA VM、および元の NIC のネクストホップを確認してください。
BGP 経路を交換する要素と、元の通信を転送する要素を区別してください。
ALB プローブによるバックエンドの異常判定と、NVA VM 全体の障害を比較してください。

**Acceptance:** Correct interpretation identifies ARS as control plane, NVA as
data plane, and probe-only health as distinct from VM failure. Opening a panel
or changing probe health is not VM-failure evidence.

### 2. Inspect both NVA route conversations

**EN:** Open the native BGP route evidence for each NVA. For the original
destination and source prefixes, distinguish received routes, advertised
routes and the NVA's onward forwarding routes. Inspect effective routes at
both workload subnets and the independently computed request/reply paths.

**JA:** 各 NVA のネイティブな BGP 経路表示を開いてください。元の宛先プレフィックスと
送信元プレフィックスについて、受信経路、広告経路、NVA が先へ転送する経路を
区別してください。両ワークロードのサブネットで有効なルートを確認し、
独立して計算された要求と応答のパスを確認してください。

**Acceptance:** Evidence refers to both original endpoints, exact prefixes,
the correct NVA and owned subnet tables. An advertisement alone does not
prove subnet installation or working onward transit. Equal-ranked candidates
remain ambiguous even if the renderer shows a stable representative.

### 3. Prefer a standby instead of claiming active/active symmetry

**EN:** Use the native BGP advertisement settings to prepend the backup NVA's
AS path for both relevant prefixes. Compare the candidate paths and inspect
the preferred NVA for the request and reply independently. Explain why one
preferred route in one direction is insufficient.

**JA:** ネイティブな BGP 広告設定で、関連する両プレフィックスについて、待機系 NVA の
AS パスをプリペンドしてください。候補経路を比較し、要求と応答それぞれで
優先される NVA を確認してください。一方向の優先経路だけでは不十分な理由を
説明してください。

**Acceptance:** Configured prepend and native route ranking select the intended
primary in both directions under the fixture's otherwise equal conditions.
Reject a one-prefix change, an unrelated advertisement or a direct UDR pin
presented as BGP preference. This demonstrates modeled preferred routing,
not vendor role election or state synchronization.

### 4. Fail the VM and inspect surviving routing

**EN:** Use the native whole-VM failure control on the primary NVA, not an ALB
probe-health edit. Keep its saved configuration intact. Inspect withdrawal
of its ARS advertisements, loss of its NIC/transit availability, and surviving
standby routes for both the original request and reply.

**JA:** ALB のプローブ状態を変更するのではなく、プライマリ NVA の VM 全体を対象とする
ネイティブな障害操作を使ってください。保存された構成は保持してください。
ARS への広告の撤回、NIC と転送の利用不可状態、および元の要求と応答について
残る待機系の経路を確認してください。

**Acceptance:** The exact primary VM is failed; all its associated NIC
endpoints and appliance transit are unavailable, and its ARS advertisements
are withdrawn. Any associated ALB backend is excluded independently of probe
declarations. Inspect both surviving legs; one successful leg is insufficient.
Reject the wrong VM, probe-only failure, manually disabled links, restored
state, or stale pre-failure observations.

### 5. Demonstrate a residual direct-pin failure, then restore

**EN:** Starting from the failed-primary active/standby snapshot, deliberately
add a route table to Remote workload (`remote-work` in VNet `remote`). Add
Application return `10.81.0.0/16`, next hop VirtualAppliance `10.80.1.4`.
This is a negative-control variant, not a route in either UDR-free starter.
Inspect the UDR that still points to the failed primary NIC and explain why
ARS withdrawal cannot rewrite it. Remove this deliberate route-table
association to restore BGP steering, inspect both
legs again, then restore the primary VM and inspect its advertisements and
preferred routes returning without recreating its configuration.

**JA:** プライマリ障害中のアクティブ／スタンバイ構成から、VNet `remote` の
Remote workload (`remote-work`) にルートテーブルを追加してください。
Application return `10.81.0.0/16` の次ホップを VirtualAppliance `10.80.1.4` にします。
これは比較用の変更であり、UDR のない両スターターには含まれません。
障害中のプライマリ NIC を引き続き指す UDR を確認し、ARS の広告撤回では
書き換えられない理由を説明してください。追加したルートテーブルの関連付けを
解除して BGP の誘導へ戻し、
往路・復路を再確認してください。その後、プライマリ VM を復旧させ、
構成を作り直さずに広告と優先経路が戻ることを確認してください。

**Acceptance:** The pinned route's actual prefix/precedence applies to the
original conversation and native evidence shows failed-NIC forwarding rather
than silently using the standby. Repair uses an admissible alternative and
does not weaken unrelated isolation. Restore retains NICs, BGP configuration,
advertisements and onward routes; intentional repair edits are separate.
If the native engine cannot qualify this failure/repair variant, mark it
unknown and block that practical task's promotion.

### 6. Compare active/active and mitigation tradeoffs

**EN:** Return to the equal-ranked active/active comparison. Explain why
independent directions can encounter different stateful NVAs, and why a
representative path is not proof of Azure ECMP selection or symmetry. Compare
preferred active/standby, interface SNAT on the forwarding NVA, and genuinely
stateless forwarding designs, including vendor-dependent SD-WAN behavior.
Choose a mitigation and state its limits.

**JA:** 同順位のアクティブ／アクティブ構成に戻って比較してください。往路・復路が異なる
ステートフル NVA を通る可能性と、代表パスが Azure の ECMP 選択や対称性の証明に
ならない理由を説明してください。優先経路を持つアクティブ／スタンバイ、
転送する NVA のインターフェイスへの SNAT、そして実際にステートレスな転送構成を
比較してください。SD-WAN の動作はベンダーに依存することも考慮し、対策とその限界を
説明してください。

**Acceptance:** Explain that interface SNAT can direct replies toward the
translating NVA where the translation and return routing are configured, but
hides the original source and introduces translation-state dependencies.
Do not promise existing-session survival when that NVA fails. Stateless
forwarding can avoid a particular per-flow inspection-state requirement,
but SD-WAN is not inherently stateless: tunnels, NAT, security and vendor
session behavior must be checked. Active/standby route preference alone does
not certify symmetric service processing or replicated state.

SNAT and stateless alternatives remain interpretation tasks unless packet-level
translation and vendor-relevant evidence are explicitly qualified. Do not
award practical translation credit from route selection or an explanation.

**Optional native SNAT demonstration:** The preferred/standby interface-SNAT
variant has a verified packet-level witness: the original client
`10.81.1.10` is translated to NVA 1's `10.80.1.4`, the reply reaches that
translator, and inverse conditional mapping returns to the original client.
With NVA 1 failed, a fresh flow uses NVA 2's `10.80.2.4` instead. Both
onward and conditional-return routing are independently assessed. This
demonstrates explicit translation of fresh modeled flows, not ARS ECMP
hashing, preservation of client identity at the server, migration of
existing translations, or vendor session survival.

**任意のネイティブ SNAT デモ:** 優先／待機のインターフェイス SNAT 構成では、
元クライアント `10.81.1.10` を NVA 1 の `10.80.1.4` に変換し、
応答がその変換装置へ到達して、条件付きの逆変換で元クライアントへ戻ることを
パケットの証跡で確認しています。NVA 1 障害後の新しいフローは NVA 2 の
`10.80.2.4` を使います。往路と条件付き復路は別々に評価されます。
新しいモデル化フローの明示的な変換のデモであり、ARS の ECMP ハッシュ、
サーバー側でのクライアント識別、既存変換の移行、ベンダー セッション継続を
証明するものではありません。

## Evidence and unknown-result contract

- Bind each observation/result to the task, original endpoint tuple, exact
  route scope, configuration revision and current failure revision/state.
  Reject hidden, unrelated or stale evidence and late asynchronous results.
- Request and reply must be independently inspected. Return routing is not
  inferred from forward reachability, and ARS is never rendered as a transit hop.
- Equal-ranked ARS paths must expose unresolved alternatives/uncertainty through
  downstream evidence. Stable representative selection is neither a passing
  symmetry check nor a failed real Azure ECMP experiment.
- Shared whole-VM failure semantics belong to the NVA implementation. Reuse
  #694's learning failure/evidence bridge after integration; this document
  does not introduce a separate runner or failure model.
- On reload or loss of session-only failure state, invalidate outage evidence
  and require a fresh native failure/inspection. Never export a failed
  projection as the saved baseline or silently reapply a lost failure.
- Unknown, unsupported, incomplete or budget-limited native results do not
  satisfy practical acceptance. Show the limitation, preserve completed work,
  and keep unsupported tasks out of a promoted challenge.
- Preserve normal designs and require deliberate starter replacement. Guidance
  reveals actual accessible controls without performing repairs or failures.
  Cover EN/JA keyboard navigation and reduced-motion behavior.

Before promotion, verify positive and negative native cases: primary failure,
wrong/standby failure, probe-only health change, restore, stale results,
one-direction-only routing, equal-ranked ambiguity, direct-pin failure/repair,
unchanged baseline and preserved unrelated isolation. No claim of physical
delivery, firewall-policy enforcement, convergence timing, state replication,
or session continuity follows from steady-state routing.

**JA — 証拠の扱い:** タスク、元の通信の組、有効なルートの対象、構成のリビジョン、
現在の障害状態に一致する新しい証拠だけを使います。非表示、別対象、古い結果は
受け入れません。「不明」「未対応」「未評価」を成功として扱わず、制限を表示します。
再読み込みで障害状態が失われたら、障害操作と確認をやり直してください。
実際の配信、ファイアウォール規則、収束時間、状態同期、セッション継続は
この経路シミュレーションでは保証しません。

## Compatibility and telemetry decision

Publication decision: a regular assessed chapter for new learners, explicitly
available as a new challenge to returning learners. Preserve existing earned
progress and later access; do not add belt requirements or reprice old awards.
This supersedes the earlier optional, ungraded draft decision. The following
telemetry is historical context, not a new independent fetch or an access grant.
The Stats session reports an authenticated dashboard fetch at
2026-12-20 11:52:24 UTC: latest snapshot 2026-12-20 10:15:03 UTC, status
available, about 1h37m old and within daily freshness. Opted-in accounts: **0**;
accounts completing at least one challenge: **0**; Black Belt accounts: **0**.
This is fresh verification reported by Stats, not an independent fetch by this
author. It lowers observed impact within the measured population, not the
need to retain earned progress. These are point-in-time aggregates, not
active-user counts or a count of all users.

Subsequent user-provided evidence, relayed by Stats on 2026-12-20, confirms
cloud-saved learning progress exists outside what the zero opt-in snapshot
establishes. Treat zero as measured opt-in participation only, not zero existing
progress or no affected learners. Preserve existing progress; do not use this
snapshot to justify removing compatibility.

Before any promoted curriculum/belt change, check Learning progress at
<https://telemetry.aznet-simulator.com/>, record the snapshot UTC timestamp and
relevant counts, and apply the authoring telemetry preflight. Coverage is only
opted-in cloud accounts in the current curriculum, excluding local-only,
non-consenting and archived learners. Stale/inaccessible evidence means unknown
and preserve compatibility; zero does not authorize silent progress deletion.

## Technical references

Official references reviewed 2026-12-20; recheck operational details before
publication. Native acceptance still depends on the actual qualified engine,
not merely on documentation of Azure capabilities.

- [Azure Route Server FAQ](https://learn.microsoft.com/en-us/azure/route-server/route-server-faq):
  route exchange, peered-VNet route programming, and peering each NVA with both
  Route Server instances. Model peer-detail omissions explicitly.
- [Deploy highly available NVAs](https://learn.microsoft.com/en-us/azure/architecture/networking/guide/network-virtual-appliance-high-availability):
  vendor validation, convergence, topology and symmetry/SNAT tradeoffs.
