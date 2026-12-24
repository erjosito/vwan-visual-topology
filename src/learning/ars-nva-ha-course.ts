import type { CourseCheck, CourseGuidance, CourseLesson, CourseTask } from './course-contract'
import type { Localized } from './content'
import {
  arsNvaHaExpected, arsNvaHaLessonId as lessonId, arsNvaHaLessonPacket,
  arsNvaHaLessonRequirements, arsNvaHaPhase, arsNvaHaPin,
} from './ars-nva-ha-scenario'

const l = (en: string, ja: string): Localized => ({ en, ja })
const references = [
  { title: l('Route Server routing and AS-path preference', 'Route Server のルーティングと AS パス優先順位'),
    url: 'https://learn.microsoft.com/en-us/azure/route-server/route-server-routing-preference#as-path' },
  { title: l('Route Server with highly available NVAs', '高可用性 NVA と Route Server'),
    url: 'https://learn.microsoft.com/en-us/azure/route-server/route-server-high-availability#active-active' },
]

export function arsNvaHaChapter(contentVersion: number) {
  const checks: CourseCheck[] = [], guidance: CourseGuidance[] = [], tasks: CourseTask[] = []
  const network = (vnetId: string): Omit<Extract<CourseGuidance, { action: 'network.configure' }>, 'id'> => ({
    action: 'network.configure', params: { vnetId },
    instruction: vnetId === 'hub'
      ? l('Open Transit hub. For NVA controls, right-click the original NVA VM in its subnet (or focus it and press Shift+F10).',
        'Transit hub を開きます。NVA の操作は、サブネット内の元の NVA VM を右クリックするか、フォーカスして Shift+F10 を押します。')
      : l('Open Application. Select Workload to associate the prepared route table; edit its UDR in the native route table editor.',
        'Application を開きます。Workload を選んで準備済みルート テーブルを関連付け、ネイティブ エディターで UDR を編集します。'),
  })
  const task = (suffix: string, title: Localized, instruction: Localized, hint: Localized, debrief: Localized,
    check: Omit<CourseCheck, 'id'>, cues: Omit<CourseGuidance, 'id'>[] = []) => {
    const id = `${lessonId}.${suffix}`, checkId = `${id}.check`
    checks.push({ id: checkId, ...check } as CourseCheck)
    const guidanceIds = cues.map((cue, index) => {
      const id = `${lessonId}.${suffix}.guide-${index + 1}`
      guidance.push({ id, ...cue } as CourseGuidance)
      return id
    })
    tasks.push({ id, assessmentVersion: 1, awardId: `${id}.award`, points: 10, title, instruction,
      checkId, guidanceIds, hints: [hint], debrief: { paragraphs: [debrief], references } })
  }
  const quiz = (suffix: string, title: Localized, question: Localized, correct: Localized, wrong: Localized,
    hint: Localized, explanation: Localized) => {
    const first = tasks.length % 2 === 0
    const choices = [
      { id: 'supported', text: correct, feedback: explanation },
      { id: 'unsupported', text: wrong, feedback: l('That exceeds the native evidence. Re-read the control/data-plane and session-state boundaries.',
        'ネイティブの証拠からはそこまで判断できません。制御/データ プレーンとセッション状態の境界を再確認してください。') },
    ]
    task(suffix, title, question, hint, explanation, { kind: 'quiz.answered',
      params: { question, choices: first ? choices : choices.reverse(), correctChoiceId: 'supported' } })
  }
  const configured = (mode: 'active-active' | 'active-standby', failed = false, pin?: 'enabled' | 'disabled',
    blocked = false): Omit<Extract<CourseCheck, { kind: 'topology.configured' }>, 'id'> => ({
    kind: 'topology.configured', params: {
      expected: arsNvaHaExpected(arsNvaHaPhase(mode, failed, pin)),
      requirements: blocked
        ? [{ id: 'ars-pinned-request-blocked', kind: 'flow',
          source: { kind: 'subnet', vnetId: 'application', subnetId: 'work' },
          target: { kind: 'subnet', vnetId: 'remote', subnetId: 'remote-work' },
          sourceAddress: '10.81.1.10', destinationAddress: '10.82.1.10', expectation: 'deny' }]
        : arsNvaHaLessonRequirements(mode === 'active-active' ? undefined : failed ? 'standby' : 'primary'),
    },
  })
  const inspectRoute = (suffix: string, reverse: boolean, failed: boolean, pin?: 'disabled') => {
    const vnetId = reverse ? 'remote' : 'application', subnetId = reverse ? 'remote-work' : 'work'
    const prefix = reverse ? '10.81.0.0/16' : '10.82.0.0/16'
    const destinationAddress = reverse ? '10.81.1.10' : '10.82.1.10'
    const phase = pin === 'disabled'
      ? l('Dynamic steering recovered', '動的転送復旧後')
      : failed ? l('Primary failed · standby selected', 'プライマリ障害・待機系選択')
        : l('Primary preferred', 'プライマリ優先')
    task(suffix, l(`${phase.en} · inspect the ${reverse ? 'reply' : 'request'} route`,
      `${phase.ja} · ${reverse ? '応答' : '要求'}ルートを確認`),
    l(`${pin === 'disabled' ? 'Keep NVA 1 failed and the request pin disabled. Compare this independent dynamic reply with the earlier blocked-request snapshot.\n\n' : ''}Open effective routes for ${reverse ? 'Remote workload subnet in VNet Remote workload' : 'Workload subnet in VNet Application'}. Select ${prefix}, inspect the RouteServer candidates and selection reason, and verify next hop ${failed ? '10.80.2.4' : '10.80.1.4'}. Keep the original endpoint ${destinationAddress}.`,
      `${pin === 'disabled' ? 'NVA 1 の障害と要求側の固定無効化を維持します。この独立した動的応答を、先ほどの要求遮断時の状態と比較します。\n\n' : ''}${reverse ? 'VNet Remote workload の Remote workload サブネット' : 'VNet Application の Workload サブネット'}の実効ルートを開き、${prefix} を選びます。RouteServer 候補と選択理由を確認し、次ホップが ${failed ? '10.80.2.4' : '10.80.1.4'} であることを確かめます。元のエンドポイント ${destinationAddress} を維持してください。`),
    pin === 'disabled'
      ? l('Removing a request-side override does not configure the other subnet. Before inspecting, distinguish Remote workload’s dynamic reply selection from Application’s repaired request lookup.',
        '要求側の上書き解除は、もう一方のサブネットの設定変更ではありません。確認前に、Remote workload の動的な応答選択と Application の修復済み要求ルックアップを区別しましょう。')
      : failed
        ? reverse
          ? l('The reply searches for the client prefix, not the server prefix. Predict how loss of the primary candidate should affect this separate lookup; a working request cannot answer that.',
            '応答が検索するのはサーバーではなくクライアントのプレフィックスです。プライマリ候補の喪失がこの別のルックアップにどう作用するか予測しましょう。要求の成功だけでは判断できません。')
          : l('Failure changes candidate availability, not the configured AS-path preference. Compare which candidate remains usable for the server prefix before interpreting its selection reason.',
            '障害が変えるのは候補の利用可否であり、設定済み AS パス優先順位ではありません。選択理由を読む前に、サーバーのプレフィックスで利用可能な候補を比較しましょう。')
        : reverse
          ? l('The server’s reply has a different destination: the client prefix. Check whether preference was advertised for that prefix too, rather than inferring a return path from the request.',
            'サーバーの応答は宛先が異なり、クライアントのプレフィックスに向かいます。要求から復路を推測せず、そのプレフィックスにも優先順位が広告されたか確認しましょう。')
          : l('An effective route is this subnet’s destination lookup. Compare the two advertised AS paths for the server prefix; a preferred next hop is not yet a packet-delivery witness.',
            '実効ルートは、このサブネットの宛先ルックアップです。サーバーのプレフィックスに対する 2 つの広告 AS パスを比較しましょう。優先次ホップだけではパケット配送の証拠になりません。'),
    pin === 'disabled'
      ? l('The reply still selects NVA 2 dynamically while NVA 1 is failed and the request pin is disabled. This independent return witness complements the repaired request; it does not measure application recovery.',
        'NVA 1 が障害中で要求側の固定が無効な状態でも、応答は動的に NVA 2 を選択しました。この独立した復路の証拠は要求側の修復を補完しますが、アプリの復旧を測定しません。')
      : failed
        ? reverse
          ? l('Remote workload’s client-prefix lookup also selects surviving NVA 2. Both route directions now agree, but these tables do not show state transfer or uninterrupted sessions.',
            'Remote workload のクライアント向けルックアップも、稼働中の NVA 2 を選択しました。両方向のルートは一致していますが、これらのテーブルは状態転送やセッションの無中断を示しません。')
          : l('Application’s server-prefix lookup selects NVA 2 because NVA 1 is unavailable, despite the standby’s longer AS path. The reply still needs its own observation.',
            'Application のサーバー向けルックアップは、待機系の AS パスが長くても、NVA 1 が利用不能なので NVA 2 を選択しました。応答には別の観測が必要です。')
        : reverse
          ? l('Remote workload independently selects NVA 1 for the client prefix. Prepending both standby advertisements aligned the two destination lookups; route agreement alone does not establish stateful symmetry.',
            'Remote workload はクライアントのプレフィックスに対し、独立して NVA 1 を選択しました。待機系の両広告へのプリペンドで 2 つの宛先選択が揃いましたが、ルートの一致だけではステートフルな対称性を証明しません。')
          : l('Application selects the shorter NVA 1 advertisement for the server prefix. This establishes request-side preference, not the independently selected reply route or end-to-end forwarding.',
            'Application はサーバーのプレフィックスに対し、短い NVA 1 の広告を選択しました。これは要求側の優先順位を示しますが、独立した応答ルートやエンドツーエンド転送の証明ではありません。'),
    { kind: 'routes.inspected', params: { vnetId, subnetId, prefix,
      expected: arsNvaHaExpected(arsNvaHaPhase('active-standby', failed, pin)),
      selectedRoutes: [{ vnetId, subnetId, prefix, destinationAddress, nextHopResourceId: failed ? 'standby' : 'primary' }],
      requirements: arsNvaHaLessonRequirements(failed ? 'standby' : 'primary') } },
    [{ action: 'routes.open', params: { vnetId, subnetId, prefix },
      instruction: l(`Open the original ${subnetId} effective table and ${prefix} row.`,
        `元の ${subnetId} 実効テーブルと ${prefix} の行を開きます。`) }])
  }
  const inspectPacket = (suffix: string, appliance?: 'primary' | 'standby') => {
    const restored = suffix === 'inspect-restored-packet'
    const phase = restored ? l('Final restored qualification', '最終復旧状態の検証')
      : appliance === 'standby' ? l('Primary failed · standby forwarding', 'プライマリ障害・待機系転送')
        : appliance === 'primary' ? l('Primary preferred', 'プライマリ優先')
          : l('Equal-ranked baseline', '同順位の初期状態')
    const comparison = restored
      ? l('Qualify restored primary traversal with the direct pin still disabled.',
        '直接固定を無効のまま、復旧したプライマリの通過を検証します。')
      : appliance === 'standby'
        ? l('Compare standby forwarding while NVA 1 is failed with the earlier preferred-primary packet.',
          'NVA 1 障害中の待機系転送を、先ほどのプライマリ優先パケットと比較します。')
        : appliance === 'primary'
          ? l('Compare the preferred-primary packet with the equal-ranked baseline.',
            'プライマリ優先パケットを同順位の初期状態と比較します。')
          : l('Establish the representative or ambiguous baseline before introducing preference.',
            '優先順位を導入する前に、代表経路または曖昧性の初期状態を確認します。')
    task(suffix,
    l(`${phase.en} · inspect request and reply`, `${phase.ja} · 要求と応答を確認`),
    l(`${comparison.en}\n\nOpen Application’s packet flow inspector. Use client / client-nic / client-ip to server / server-nic / server-ip, TCP 49152 → 443 (10.81.1.10 → 10.82.1.10). Trace the packet and read forward and reverse witnesses separately, including traversed NVAs and onward routes.`,
      `${comparison.ja}\n\nApplication のパケット フロー インスペクターを開きます。client / client-nic / client-ip から server / server-nic / server-ip、TCP 49152 → 443（10.81.1.10 → 10.82.1.10）を使います。トレース後、往路・復路の証拠、通過 NVA とその先のルートを別々に確認します。`),
    restored
      ? l('Restoring availability and removing an override are different repairs. Look for primary traversal in each original direction with the pin still disabled; compare this final snapshot with the earlier standby and blocked snapshots.',
        '稼働状態の復旧と上書き解除は異なる修復です。固定を無効のまま、元の各方向でプライマリの通過を確認し、この最終状態を以前の待機系・遮断状態と比較しましょう。')
      : appliance === 'standby'
        ? l('Two standby route selections predict a path, but do not show onward forwarding. Follow each packet direction through NVA 2 and beyond; this is a fresh failed-primary snapshot, not an existing session moving between NVAs.',
          '両方向の待機系ルート選択は経路を予測しますが、その先の転送を示しません。各方向で NVA 2 とその先を追いましょう。これはプライマリ障害時の新しいスナップショットであり、既存セッションの NVA 間移動ではありません。')
        : appliance === 'primary'
          ? l('Matching preferred routes are control-plane evidence. Now compare forward and reply appliance traversal and onward routes: reaching an NVA is not the same as reaching the other workload.',
            '優先ルートの一致は制御プレーンの証拠です。次に往路・復路の装置通過とその先のルートを比較しましょう。NVA への到達と相手ワークロードへの到達は同じではありません。')
          : l('Equal eligibility does not specify how multiple real flows would be distributed. Read the forward and reply results separately, and distinguish one representative trace from proof of shared session state.',
            '候補が同順位でも、実際の複数フローの分散方法は分かりません。往路と復路を別々に読み、1 つの代表トレースとセッション状態共有の証明を区別しましょう。'),
    restored
      ? l('Both original directions traverse restored NVA 1 with the direct pin disabled. This qualifies the final steady state, not session continuity. For the next design question: interface SNAT rewrites a packet’s source to the NVA interface address, which can attract replies to that NVA but changes the flow tuple and depends on translation state and vendor behavior. A stateless NVA may tolerate asymmetric paths because it does not require per-session state; any stateful functions still need validation. Neither alternative is configured or tested here.',
        '固定を無効のまま、元の両方向が復旧した NVA 1 を通過しました。これは最終定常状態の検証であり、セッション継続の証明ではありません。次の設計問題の準備として、インターフェイス SNAT は送信元を NVA のインターフェイス アドレスに書き換えます。応答をその NVA に向けられる場合がありますが、フローのタプルが変わり、変換状態とベンダー動作に依存します。ステートレス NVA はセッション単位の状態を必要としないため非対称経路を許容し得ますが、ステートフルな機能は別途検証が必要です。ここでは、どちらの代替案も構成・試験していません。')
      : appliance === 'standby'
        ? l('With NVA 1 failed, both original directions traverse NVA 2 and have onward routes. This links the surviving BGP selections to modeled forwarding, not measured failover time, state replication or session continuity.',
          'NVA 1 の障害中、元の両方向が NVA 2 を通過し、その先のルートも確認できました。残存 BGP 選択とモデル転送を結び付ける証拠ですが、フェイルオーバー時間、状態複製、セッション継続の測定ではありません。')
        : appliance === 'primary'
          ? l('Both original directions traverse preferred NVA 1 with onward routes. The two-prefix preference produces a consistent modeled path, but this steady-state packet does not test firewall policy, application health or shared session state.',
            '元の両方向が優先 NVA 1 を通過し、その先のルートも確認できました。両プレフィックスの優先設定によりモデル経路は揃いましたが、この定常状態のパケットはファイアウォール ポリシー、アプリ正常性、セッション状態共有を試験しません。')
          : l('With equal-ranked advertisements, the model can show a representative path or ambiguity. That baseline cannot certify per-flow ECMP distribution or stateful request/reply symmetry; it motivates the next preference experiment.',
            '同順位の広告では代表経路または曖昧性が表示されます。この初期状態はフロー単位 ECMP 分散やステートフルな要求/応答の対称性を証明せず、次の優先順位の実験につながります。'),
    { kind: 'packet.inspected', params: { vnetId: 'application', packet: arsNvaHaLessonPacket,
      expected: arsNvaHaExpected(arsNvaHaPhase(appliance ? 'active-standby' : 'active-active',
        appliance === 'standby', suffix === 'inspect-restored-packet' ? 'disabled' : undefined)),
      requirements: arsNvaHaLessonRequirements(appliance) } },
    [{ action: 'packet-probe.open', params: { vnetId: 'application' },
      instruction: l('Open the native packet inspector for the original client/server conversation.', '元の client/server 通信のネイティブ パケット インスペクターを開きます。') }])
  }

  quiz('boundary', l('Separate BGP from packet forwarding', 'BGP とパケット転送を区別'),
    l('Which component forwards this workload conversation, and what does VM failure mean?', 'このワークロード通信を転送する要素と、VM 障害の意味は？'),
    l('ARS exchanges routes; NVAs forward packets. Whole-VM failure is not an LB probe-only health change.',
      'ARS は経路を交換し、NVA はパケットを転送します。VM 全体の障害は LB プローブのみの正常性変更ではありません。'),
    l('ARS exchanges routes; NVAs forward packets. An LB probe-only failure withdraws BGP like whole-VM failure.',
      'ARS は経路を交換し、NVA はパケットを転送します。LB プローブだけの障害でも VM 全体の障害と同様に BGP が撤回されます。'),
    l('Separate who advertises reachability from who handles packets. Then compare a probe’s service-health signal with losing the VM that supplies forwarding and BGP.',
      '到達性を広告する役割とパケットを処理する役割を分けましょう。次に、プローブのサービス正常性信号と、転送・BGP を担う VM 自体の喪失を比較しましょう。'),
    l('This design uses the original two NVA VMs, no transit LB. ARS exchanges reachability, not workload packets. Whole-VM failure makes that NVA’s BGP contribution and forwarding unavailable in the model; an LB probe-only signal does not itself withdraw BGP.',
      'この構成は元の 2 台の NVA VM を使い、中継 LB はありません。ARS が交換するのは到達性であり、ワークロードのパケットではありません。モデルの VM 全体の障害では、その NVA の BGP 寄与と転送が利用不能になります。LB プローブだけの信号自体が BGP を撤回するわけではありません。'))
  inspectPacket('inspect-equal')
  quiz('equal-ranked', l('Interpret active-active ambiguity', 'アクティブ/アクティブの曖昧性を解釈'),
    l('What can equal-ranked candidates and one modeled packet tell you?', '同順位の候補と 1 つのモデル パケットから何が分かりますか？'),
    l('Both candidates are eligible; a representative or ambiguous result does not prove per-flow ECMP or symmetric state.',
      '両候補が選択対象ですが、代表経路や曖昧な結果はフロー単位 ECMP や状態の対称性を証明しません。'),
    l('Both candidates are eligible; a representative result supports per-flow ECMP balance and symmetric state for this design.',
      '両候補が選択対象であり、代表結果はこの設計のフロー単位 ECMP 分散と状態の対称性を裏付けます。'),
    l('Ask which claims require many flows or appliance state, rather than one destination lookup and one modeled conversation.',
      '1 つの宛先ルックアップと 1 つのモデル通信ではなく、多数のフローや装置の状態が必要な主張はどれか考えましょう。'),
    l('Equal-ranked routes establish candidate eligibility, while the inspected packet supplies only one modeled conversation. Neither exposes a many-flow distribution or shared appliance state. The next experiment introduces deterministic preference; real-device state behavior still needs separate validation.',
      '同順位のルートが示すのは候補の選択可能性であり、確認したパケットは 1 つのモデル通信にすぎません。多数フローの分散や装置間の状態共有は、どちらからも分かりません。次の実験では決定的な優先順位を導入しますが、実装置の状態動作は別途検証が必要です。'))
  task('prefer-primary', l('Prefer NVA 1 in both directions', '両方向で NVA 1 を優先'),
    l('Open NVA 2’s native BGP routing editor, expand Advertised route attributes, and set AS-path suffix 65080 65080 for BOTH 10.81.0.0/16 and 10.82.0.0/16. Click Save peer route attributes. Keep NVA 1 unprepended, both original peer ASNs 65080, both BGP sessions and IP forwarding enabled. Do not edit the endpoints or add routes.',
      'NVA 2 のネイティブ BGP エディターで「広告ルートの属性 · NVA 2」を開き、10.81.0.0/16 と 10.82.0.0/16 の両方の「AS パスのサフィックス」に 65080 65080 を入力し、「ピアのルート属性を保存」をクリックします。NVA 1 はプリペンドなし、両 ASN は 65080 のまま、両 BGP と IP 転送を有効に保ちます。エンドポイント変更やルート追加は不要です。'),
    l('AS-path prepending makes an otherwise comparable advertisement less preferred without removing the standby. Each direction targets a different prefix, so consider both advertisements before saving.',
      'AS パスのプリペンドは、待機系を削除せず、他の条件が同じ広告の優先順位を下げます。各方向の宛先プレフィックスは異なるため、保存前に両方の広告を考えましょう。'),
    l('The saved longer standby AS paths make NVA 1 preferable for both the server prefix used by requests and the client prefix used by replies. Those are independent destination lookups, not one bidirectional route. Unsaved fields are not evidence.',
      '保存された待機系の長い AS パスにより、要求のサーバー向けプレフィックスと応答のクライアント向けプレフィックスの両方で NVA 1 が優先されます。これは 1 本の双方向ルートではなく、独立した宛先ルックアップです。未保存の入力は証拠になりません。'),
    configured('active-standby'), [network('hub')])
  inspectRoute('inspect-primary-forward', false, false)
  inspectRoute('inspect-primary-return', true, false)
  inspectPacket('inspect-primary-packet', 'primary')
  task('fail-primary', l('Primary failure · expose standby selection', 'プライマリ障害 · 待機系選択への切り替え'),
    l('On the original NVA 1 VM in Primary transit, open its context menu and choose Simulate VM failure. Keep NVA 2 available. Do not delete advertisements, disable BGP/IP forwarding, replace NICs, or change LB probe health. The whole-VM failure is saved on the original appliance and survives practice reload.',
      'Primary transit の元の NVA 1 VM のコンテキスト メニューで「NVA 1 の VM 障害をシミュレート」を選びます。NVA 2 は稼働させたままにします。広告削除、BGP/IP 転送無効化、NIC 置換、LB プローブ変更は行いません。VM 全体の障害は元の装置に保存され、演習の再読み込み後も残ります。'),
    l('A backup can be eligible yet not selected while the primary is healthy. Predict how whole-VM unavailability differs from merely changing a route attribute or an LB probe.',
      'バックアップは候補でも、プライマリが正常なら選択されない場合があります。VM 全体の利用不能が、ルート属性や LB プローブだけの変更とどう異なるか予測しましょう。'),
    l('The failure removes this original VM’s usable forwarding and BGP contribution in the model; it is not an ER-location overlay.',
      'このモデルでは元の VM の転送と BGP 寄与が利用不能になります。ER ロケーションのオーバーレイではありません。'),
    configured('active-standby', true), [network('hub')])
  inspectRoute('inspect-standby-forward', false, true)
  inspectRoute('inspect-standby-return', true, true)
  inspectPacket('inspect-standby-packet', 'standby')
  task('restore-primary', l('Restored primary · retain preference', 'プライマリ復旧 · 優先順位を維持'),
    l('Choose Restore VM on the original NVA 1 VM. Keep NVA 2’s two suffixes unchanged. Verify the configured model again chooses NVA 1 for both original directions; no elapsed convergence or existing sessions are measured.',
      '元の NVA 1 VM で「NVA 1 の VM を復旧」を選びます。NVA 2 の 2 つのサフィックスは維持します。構成モデルが元の両方向で NVA 1 を再選択することを確認します。経過収束時間や既存セッションは測定しません。'),
    l('Availability and preference are separate inputs. Restoring the shorter-path candidate should not require undoing the standby prepends; distinguish reselection from recovering existing sessions.',
      '利用可否と優先順位は別の要素です。短いパスの候補を復旧しても、待機系のプリペンドを戻す必要はありません。再選択と既存セッションの復旧を区別しましょう。'),
    l('Restored NVA 1 is preferred again because its shorter advertisements are available and the standby prepends remain. This is a fresh configured snapshot, not a timed production failback test.',
      '短い広告が再び利用可能となり、待機系のプリペンドも残るため、復旧した NVA 1 が再び優先されました。これは新しい構成スナップショットであり、本番フェイルバック時間の試験ではありません。'),
    configured('active-standby'), [network('hub')])
  task('pin-primary', l('Introduce a direct-primary UDR', 'プライマリ固定 UDR を導入'),
    l(`Associate the prepared route table named "${arsNvaHaPin.name}" with the Workload subnet in VNet Application. Enable its Direct primary pin UDR: 10.82.0.0/16 → Virtual appliance 10.80.1.4. Association and this simulator-only route toggle apply immediately; Azure UDRs have no enabled/disabled switch. Leave BGP propagation enabled and Remote workload unpinned.`,
      `準備済みの「${arsNvaHaPin.name}」ルート テーブルを VNet Application の Workload サブネットに関連付けます。Direct primary pin UDR（10.82.0.0/16 → Virtual appliance 10.80.1.4）を有効にします。関連付けとシミュレーター専用のトグルは即時適用されます。Azure UDR に有効/無効スイッチはありません。BGP 伝播は有効のまま、Remote workload は固定しません。`),
    l('For equal destination prefixes, a UDR takes precedence over a BGP route. Consider whether fixing a next hop to one VM leaves ARS any freedom to choose the standby for that subnet.',
      '宛先プレフィックスが同じなら、UDR は BGP ルートより優先されます。次ホップを 1 台の VM に固定すると、そのサブネットで ARS が待機系を選べるか考えましょう。'),
    l('An equal-prefix UDR overrides dynamic ARS steering on the request side only. Azure repair would remove or replace that route, not toggle a simulator-only flag.',
      '同じプレフィックスの UDR は要求側だけで動的 ARS 転送より優先されます。Azure での修復はシミュレーターのスイッチではなく、そのルートの削除や置換です。'),
    configured('active-standby', false, 'enabled'), [network('application')])
  task('fail-pinned-primary', l('Direct pin fails · remove primary availability', '直接固定の障害 · プライマリを利用不能に'),
    l('Simulate VM failure on NVA 1 again, without changing the enabled direct-pin UDR. The original packet must now be blocked: a healthy standby advertisement cannot rewrite a UDR to a failed VM.',
      '有効な固定 UDR は変更せず、再度「NVA 1 の VM 障害をシミュレート」を実行します。元のパケットは遮断されます。正常な待機系広告が障害 VM への UDR を書き換えることはありません。'),
    l('A healthy alternative matters only if route selection can use it. Predict whether losing a VM changes an explicit UDR next hop, as it changed the eligible BGP candidates earlier.',
      '正常な代替先が役立つのは、ルート選択でそれを使える場合だけです。VM の喪失は、先ほどの BGP 候補の利用可否だけでなく、明示的な UDR の次ホップも変えるか予測しましょう。'),
    l('ARS availability and a surviving NVA do not make a direct-primary pin highly available: the request’s higher-priority UDR still targets failed NVA 1.',
      'ARS と待機 NVA が利用可能でも、プライマリ固定は高可用性になりません。要求の優先 UDR は障害中の NVA 1 を指したままです。'),
    configured('active-standby', true, 'enabled', true), [network('hub')])
  task('inspect-pin-failure', l('Direct pin fails · compare blocked request and reply', '直接固定の障害 · 遮断された要求と応答を比較'),
    l('Trace the same client/server TCP packet in the native inspector. Read the failed original request witness, then compare the independently computed reply. Do not move either endpoint to make the test pass.',
      'ネイティブ インスペクターで同じ client/server TCP パケットをトレースし、元の要求の障害証拠と独立した応答を比較します。合格のためにエンドポイントを移動しないでください。'),
    l('Only Application has the pin. Compare a request forced to a fixed appliance with the independently computed reply; the reply witness is a separate lookup, not proof that a response to the blocked request occurred.',
      '固定があるのは Application だけです。装置に固定された要求と独立計算の応答を比較しましょう。応答の証拠は別のルックアップであり、遮断された要求への応答が実際に発生した証明ではありません。'),
    l('The request is blocked by its UDR to failed NVA 1 while the independently computed reply can select standby NVA 2 through BGP. One blocked direction breaks the conversation; a viable reverse lookup does not rescue it.',
      '要求は障害中の NVA 1 向け UDR で遮断されますが、独立計算の応答は BGP で待機 NVA 2 を選べます。一方向の遮断で通信は成立せず、復路のルックアップが有効でも救済できません。'),
    { kind: 'packet.inspected', params: { vnetId: 'application', packet: arsNvaHaLessonPacket,
      expected: arsNvaHaExpected(arsNvaHaPhase('active-standby', true, 'enabled')),
      requirements: configured('active-standby', true, 'enabled', true).params.requirements } },
    [{ action: 'packet-probe.open', params: { vnetId: 'application' }, instruction: l('Inspect the same original packet, now blocked.', '同じ元のパケットの遮断を確認します。') }])
  task('repair-pin', l('Recover dynamic standby steering', '動的な待機系転送を復旧'),
    l('Keep NVA 1 failed. Disable only the Direct primary pin UDR using its simulator-only toggle (applies immediately). Leave its table attached and BGP propagation enabled. Dynamic ARS selection must restore the original conversation through NVA 2 independently in both directions.',
      'NVA 1 の障害を維持し、シミュレーター専用トグルで Direct primary pin UDR だけを無効化します（即時適用）。テーブルの関連付けと BGP 伝播は維持します。動的 ARS 選択により、元の通信の両方向が独立して NVA 2 経由で復旧する必要があります。'),
    l('Keep the VM fault as a control: recovery should come from changing route precedence, not restoring the primary. Consider which override prevents the available standby advertisement from being selected.',
      'VM 障害は比較条件として残しましょう。プライマリの復旧ではなく、ルート優先関係の変更で通信を回復させます。利用可能な待機系広告の選択を妨げている上書きはどれか考えましょう。'),
    l('With the direct-pin UDR disabled and BGP propagation retained, dynamic selection uses NVA 2 in both original directions even though NVA 1 remains failed. The repair removes the steering override without changing the packet or advertised prefixes.',
      '固定 UDR を無効にし、BGP 伝播を維持したため、NVA 1 の障害中でも元の両方向で動的に NVA 2 が選択されました。パケットや広告プレフィックスを変えずに、転送の上書きを解除した修復です。'),
    configured('active-standby', true, 'disabled'), [network('application')])
  inspectRoute('inspect-repaired-return', true, true, 'disabled')
  task('checkpoint', l('Final restoration · qualify the bounded design', '最終復旧 · 限定された設計を検証'),
    l('Restore the original NVA 1 VM once more. Keep the direct-pin UDR disabled, both original advertisements and NICs intact, and NVA 2’s two prepends. Verify both original directions prefer NVA 1 and the local Application Operations witness still passes.',
      '元の NVA 1 VM をもう一度復旧します。固定 UDR は無効、元の広告と NIC は維持し、NVA 2 の両プリペンドを保ちます。元の両方向が NVA 1 を優先し、Application Operations のローカル対照通信も合格することを確認します。'),
    l('A final qualification should combine the repaired transit paths with a local control that did not need the transit repair. Check availability, retained preference and override state separately before comparing both directions and Operations.',
      '最終検証では、修復済み中継経路と、中継修復が不要なローカル対照通信を組み合わせます。利用可否、維持した優先順位、上書き状態を分けて確認してから、両方向と Operations を比較しましょう。'),
    l('Restored NVA 1 is preferred for both independent original directions because its shorter advertisements are usable again and NVA 2’s prepends remain. The direct override stays disabled, so it cannot bypass dynamic selection. The local Application Operations witness also passes, showing that the bounded transit repair preserved this control conversation—not all application health or session continuity. First-time credit adds no belt gate or production HA certification.',
      '短い広告が再び利用可能になり、NVA 2 のプリペンドも残るため、元の独立した両方向で復旧済み NVA 1 が優先されます。直接固定の上書きは無効のままで、動的選択を迂回しません。ローカルの Application Operations 対照通信も合格し、限定的な中継修復がこの通信を維持したことを示しました。アプリ全体の正常性やセッション継続の証明ではありません。初回ポイントに新たな帯要件や本番 HA 認定は伴いません。'),
    configured('active-standby', false, 'disabled'), [network('hub')])
  inspectPacket('inspect-restored-packet', 'primary')
  quiz('stateful-boundary', l('Qualify SNAT and stateless alternatives', 'SNAT とステートレス代替案の限界'),
    l('Interface SNAT rewrites the source to an NVA interface address, potentially drawing replies back there while changing the flow tuple and relying on translation state. Stateless forwarding does not require per-session state, so it may tolerate asymmetric paths; stateful functions still need validation. Neither alternative was enabled here. Which conclusion should accompany a design handover?',
      'インターフェイス SNAT は送信元を NVA のインターフェイス アドレスに書き換え、応答を引き寄せる可能性がありますが、フローのタプルが変わり、変換状態に依存します。ステートレス転送はセッション単位の状態が不要なため非対称経路を許容し得ますが、ステートフルな機能は別途検証が必要です。ここでは、どちらも有効にしていません。設計の引き継ぎに添えるべき結論はどれですか？'),
    l('SNAT can influence return steering but changes tuples and requires vendor validation; stateless forwarding may tolerate asymmetry, without proving session continuity.',
      'SNAT は復路転送に影響し得ますがタプルを変更し、ベンダー検証が必要です。ステートレス転送は非対称を許容し得ますが、セッション継続を証明しません。'),
    l('SNAT can influence return steering and stateless forwarding may tolerate asymmetry; together with these route witnesses, either is sufficient to qualify session continuity.',
      'SNAT は復路転送に影響し、ステートレス転送は非対称を許容し得ます。これらのルートの証拠と合わせれば、どちらもセッション継続の検証として十分です。'),
    l('Separate a design mechanism from a tested guarantee. Ask what changing a source tuple or removing per-session state can explain, and what would still require vendor-specific session and failure tests.',
      '設計の仕組みと試験済みの保証を分けましょう。送信元タプルの変更やセッション単位の状態の不要化で説明できることと、ベンダー固有のセッション・障害試験が必要なことを考えましょう。'),
    l('No SNAT variant is enabled here. Route witnesses do not measure firewall policy, state replication, application health, ECMP balance or failover time.',
      'ここでは SNAT 版を有効にしていません。ルートの証拠はファイアウォール ポリシー、状態複製、アプリ正常性、ECMP 分散、フェイルオーバー時間を測定しません。'))
  const lesson: CourseLesson = {
    id: lessonId, contentVersion: 1, introducedInVersion: contentVersion,
    title: l('C10b · Azure Route Server NVA HA', 'C10b · Azure Route Server NVA HA'),
    objective: l('Configure and inspect independent ARS request/reply preference, VM failure, restoration and direct-pin repair.',
      'ARS の独立した要求/応答の優先順位、VM 障害、復旧、固定ルート修復を構成して確認します。'),
    context: l('Keep Application and Remote workload communicating through two NVAs. ARS exchanges routes; the NVAs forward packets. Compare preference, VM failure and direct-route pinning using independent request/reply evidence.\n\nCompare BGP-based NVA HA with the preceding Azure Load Balancer lesson. Transit hub has ARS and NVA 1 10.80.1.4 / NVA 2 10.80.2.4, both ASN 65080. Application Workload 10.81.1.10 communicates with Remote workload 10.82.1.10. Equal advertisements start without workload steering; an unattached, disabled route table is prepared only for the later pin experiment. ARS never forwards this packet.\n\nPhases: equal-ranked baseline → preferred primary → failed primary/standby → restored primary → direct-pin failure → dynamic recovery → final restoration. Pause between phases if useful; on return, collect the current task’s required evidence again. Saved VM failure and route attributes remain until edited.',
      'Application と Remote workload の通信を 2 台の NVA 経由で維持します。ARS は経路を交換し、NVA がパケットを転送します。独立した要求・応答の証拠で、優先順位、VM 障害、直接ルート固定を比較しましょう。\n\n直前の Azure Load Balancer 演習と BGP ベースの NVA HA を比較します。Transit hub には ARS と NVA 1 10.80.1.4 / NVA 2 10.80.2.4 があり、両 ASN は 65080 です。Application Workload 10.81.1.10 と Remote workload 10.82.1.10 が通信します。最初は同順位の広告で、ワークロード固定はありません。未関連付けの無効ルート テーブルは後の固定実験専用です。ARS はこのパケットを転送しません。\n\n段階: 同順位の初期状態 → プライマリ優先 → プライマリ障害・待機系 → プライマリ復旧 → 直接固定の障害 → 動的転送復旧 → 最終復旧。必要なら段階の間で中断し、再開時には現在のタスクに必要な証拠を取り直してください。保存済みの VM 障害とルート属性は、編集するまで残ります。'),
    scenarioId: lessonId, prerequisites: ['v2-nva-ha'], taskOrder: tasks.map(task => task.id), tasks,
  }
  return { lesson, checks, guidance }
}
