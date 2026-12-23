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
  const task = (suffix: string, title: Localized, instruction: Localized, debrief: Localized,
    check: Omit<CourseCheck, 'id'>, cues: Omit<CourseGuidance, 'id'>[] = []) => {
    const id = `${lessonId}.${suffix}`, checkId = `${id}.check`
    checks.push({ id: checkId, ...check } as CourseCheck)
    const guidanceIds = cues.map((cue, index) => {
      const id = `${lessonId}.${suffix}.guide-${index + 1}`
      guidance.push({ id, ...cue } as CourseGuidance)
      return id
    })
    tasks.push({ id, assessmentVersion: 1, awardId: `${id}.award`, points: 10, title, instruction,
      checkId, guidanceIds, hints: [debrief], debrief: { paragraphs: [debrief], references } })
  }
  const quiz = (suffix: string, title: Localized, question: Localized, correct: Localized, wrong: Localized, explanation: Localized) => {
    const first = tasks.length % 2 === 0
    const choices = [
      { id: 'supported', text: correct, feedback: explanation },
      { id: 'unsupported', text: wrong, feedback: l('That exceeds the native evidence. Re-read the control/data-plane and session-state boundaries.',
        'ネイティブの証拠からはそこまで判断できません。制御/データ プレーンとセッション状態の境界を再確認してください。') },
    ]
    task(suffix, title, question, explanation, { kind: 'quiz.answered',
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
    task(suffix, l(reverse ? 'Inspect the independent reply route' : 'Inspect the original request route',
      reverse ? '独立した応答ルートを確認' : '元の要求ルートを確認'),
    l(`Open effective routes for ${reverse ? 'Remote workload subnet in VNet Remote workload' : 'Workload subnet in VNet Application'}. Select ${prefix}, inspect the RouteServer candidates and selection reason, and verify next hop ${failed ? '10.80.2.4' : '10.80.1.4'}. Keep the original endpoint ${destinationAddress}.`,
      `${reverse ? 'VNet Remote workload の Remote workload サブネット' : 'VNet Application の Workload サブネット'}の実効ルートを開き、${prefix} を選びます。RouteServer 候補と選択理由を確認し、次ホップが ${failed ? '10.80.2.4' : '10.80.1.4'} であることを確かめます。元のエンドポイント ${destinationAddress} を維持してください。`),
    l('Each subnet has its own lookup. A correct request route alone cannot establish the reply route.',
      '各サブネットは独立したルックアップを持ちます。要求ルートが正しくても、応答ルートを証明したことにはなりません。'),
    { kind: 'routes.inspected', params: { vnetId, subnetId, prefix,
      expected: arsNvaHaExpected(arsNvaHaPhase('active-standby', failed, pin)),
      selectedRoutes: [{ vnetId, subnetId, prefix, destinationAddress, nextHopResourceId: failed ? 'standby' : 'primary' }],
      requirements: arsNvaHaLessonRequirements(failed ? 'standby' : 'primary') } },
    [{ action: 'routes.open', params: { vnetId, subnetId, prefix },
      instruction: l(`Open the original ${subnetId} effective table and ${prefix} row.`,
        `元の ${subnetId} 実効テーブルと ${prefix} の行を開きます。`) }])
  }
  const inspectPacket = (suffix: string, appliance?: 'primary' | 'standby') => task(suffix,
    l('Inspect the original request and reply packet', '元の要求・応答パケットを確認'),
    l('Open Application’s packet flow inspector. Use client / client-nic / client-ip to server / server-nic / server-ip, TCP 49152 → 443 (10.81.1.10 → 10.82.1.10). Trace the packet and read forward and reverse witnesses separately, including traversed NVAs and onward routes.',
      'Application のパケット フロー インスペクターを開きます。client / client-nic / client-ip から server / server-nic / server-ip、TCP 49152 → 443（10.81.1.10 → 10.82.1.10）を使います。トレース後、往路・復路の証拠、通過 NVA とその先のルートを別々に確認します。'),
    l(appliance ? `Both original directions must traverse ${appliance === 'primary' ? 'NVA 1' : 'NVA 2'}. This is a steady-state witness, not live failover or session continuity.`
      : 'With equal-ranked advertisements, the model can show a representative path or ambiguity. It does not certify ECMP distribution or stateful symmetry.',
      appliance ? `元の両方向が ${appliance === 'primary' ? 'NVA 1' : 'NVA 2'} を通過する必要があります。これは定常状態の証拠であり、実フェイルオーバーやセッション継続の証明ではありません。`
        : '同順位の広告では代表経路または曖昧性が表示されます。ECMP 分散やステートフルな対称性を認定するものではありません。'),
    { kind: 'packet.inspected', params: { vnetId: 'application', packet: arsNvaHaLessonPacket,
      expected: arsNvaHaExpected(arsNvaHaPhase(appliance ? 'active-standby' : 'active-active',
        appliance === 'standby', suffix === 'inspect-restored-packet' ? 'disabled' : undefined)),
      requirements: arsNvaHaLessonRequirements(appliance) } },
    [{ action: 'packet-probe.open', params: { vnetId: 'application' },
      instruction: l('Open the native packet inspector for the original client/server conversation.', '元の client/server 通信のネイティブ パケット インスペクターを開きます。') }])

  quiz('boundary', l('Separate BGP from packet forwarding', 'BGP とパケット転送を区別'),
    l('Which component forwards this workload conversation, and what does VM failure mean?', 'このワークロード通信を転送する要素と、VM 障害の意味は？'),
    l('ARS exchanges routes; NVAs forward packets. Whole-VM failure is not an LB probe-only health change.',
      'ARS は経路を交換し、NVA はパケットを転送します。VM 全体の障害は LB プローブのみの正常性変更ではありません。'),
    l('ARS forwards the packets; an unhealthy LB probe always withdraws the NVA’s BGP routes.',
      'ARS がパケットを転送し、LB プローブの異常は常に NVA の BGP ルートを撤回します。'),
    l('This design uses the original two NVA VMs, no transit LB. ARS is control plane, not a packet hop.',
      'この構成は元の 2 台の NVA VM を使い、中継 LB はありません。ARS は制御プレーンであり、パケットのホップではありません。'))
  inspectPacket('inspect-equal')
  quiz('equal-ranked', l('Interpret active-active ambiguity', 'アクティブ/アクティブの曖昧性を解釈'),
    l('What can equal-ranked candidates and one modeled packet tell you?', '同順位の候補と 1 つのモデル パケットから何が分かりますか？'),
    l('Both candidates are eligible; a representative or ambiguous result does not prove per-flow ECMP or symmetric state.',
      '両候補が選択対象ですが、代表経路や曖昧な結果はフロー単位 ECMP や状態の対称性を証明しません。'),
    l('Two eligible candidates prove equal traffic distribution and stateful request/reply symmetry.',
      '2 つの候補が選択可能なら、均等なトラフィック分散とステートフルな要求/応答の対称性が証明されます。'),
    l('Use deterministic preference for this exercise, and qualify real devices separately.', 'この演習では決定的な優先順位を使い、実装置は別途検証します。'))
  task('prefer-primary', l('Prefer NVA 1 in both directions', '両方向で NVA 1 を優先'),
    l('Open NVA 2’s native BGP routing editor, expand Advertised route attributes, and set AS-path suffix 65080 65080 for BOTH 10.81.0.0/16 and 10.82.0.0/16. Click Save peer route attributes. Keep NVA 1 unprepended, both original peer ASNs 65080, both BGP sessions and IP forwarding enabled. Do not edit the endpoints or add routes.',
      'NVA 2 のネイティブ BGP エディターで「広告ルートの属性 · NVA 2」を開き、10.81.0.0/16 と 10.82.0.0/16 の両方の「AS パスのサフィックス」に 65080 65080 を入力し、「ピアのルート属性を保存」をクリックします。NVA 1 はプリペンドなし、両 ASN は 65080 のまま、両 BGP と IP 転送を有効に保ちます。エンドポイント変更やルート追加は不要です。'),
    l('A longer standby advertisement affects independent destination and source-prefix selections. Unsaved fields are not evidence.',
      '長い待機系広告は、独立した宛先・送信元プレフィックスの選択に作用します。未保存の入力は証拠になりません。'),
    configured('active-standby'), [network('hub')])
  inspectRoute('inspect-primary-forward', false, false)
  inspectRoute('inspect-primary-return', true, false)
  inspectPacket('inspect-primary-packet', 'primary')
  task('fail-primary', l('Fail the original NVA 1 VM', '元の NVA 1 VM に障害を発生'),
    l('On the original NVA 1 VM in Primary transit, open its context menu and choose Simulate VM failure. Keep NVA 2 available. Do not delete advertisements, disable BGP/IP forwarding, replace NICs, or change LB probe health. The whole-VM failure is saved on the original appliance and survives practice reload.',
      'Primary transit の元の NVA 1 VM のコンテキスト メニューで「NVA 1 の VM 障害をシミュレート」を選びます。NVA 2 は稼働させたままにします。広告削除、BGP/IP 転送無効化、NIC 置換、LB プローブ変更は行いません。VM 全体の障害は元の装置に保存され、演習の再読み込み後も残ります。'),
    l('The failure removes this original VM’s usable forwarding and BGP contribution in the model; it is not an ER-location overlay.',
      'このモデルでは元の VM の転送と BGP 寄与が利用不能になります。ER ロケーションのオーバーレイではありません。'),
    configured('active-standby', true), [network('hub')])
  inspectRoute('inspect-standby-forward', false, true)
  inspectRoute('inspect-standby-return', true, true)
  inspectPacket('inspect-standby-packet', 'standby')
  task('restore-primary', l('Restore NVA 1 and its preference', 'NVA 1 と優先順位を復旧'),
    l('Choose Restore VM on the original NVA 1 VM. Keep NVA 2’s two suffixes unchanged. Verify the configured model again chooses NVA 1 for both original directions; no elapsed convergence or existing sessions are measured.',
      '元の NVA 1 VM で「NVA 1 の VM を復旧」を選びます。NVA 2 の 2 つのサフィックスは維持します。構成モデルが元の両方向で NVA 1 を再選択することを確認します。経過収束時間や既存セッションは測定しません。'),
    l('Restoration is a fresh configured snapshot, not a timed production failback test.', '復旧は新しい構成スナップショットであり、本番フェイルバック時間の試験ではありません。'),
    configured('active-standby'), [network('hub')])
  task('pin-primary', l('Introduce a direct-primary UDR', 'プライマリ固定 UDR を導入'),
    l(`Associate the prepared route table named "${arsNvaHaPin.name}" with the Workload subnet in VNet Application. Enable its Direct primary pin UDR: 10.82.0.0/16 → Virtual appliance 10.80.1.4. Association and this simulator-only route toggle apply immediately; Azure UDRs have no enabled/disabled switch. Leave BGP propagation enabled and Remote workload unpinned.`,
      `準備済みの「${arsNvaHaPin.name}」ルート テーブルを VNet Application の Workload サブネットに関連付けます。Direct primary pin UDR（10.82.0.0/16 → Virtual appliance 10.80.1.4）を有効にします。関連付けとシミュレーター専用のトグルは即時適用されます。Azure UDR に有効/無効スイッチはありません。BGP 伝播は有効のまま、Remote workload は固定しません。`),
    l('An equal-prefix UDR overrides dynamic ARS steering on the request side only. Azure repair would remove or replace that route, not toggle a simulator-only flag.',
      '同じプレフィックスの UDR は要求側だけで動的 ARS 転送より優先されます。Azure での修復はシミュレーターのスイッチではなく、そのルートの削除や置換です。'),
    configured('active-standby', false, 'enabled'), [network('application')])
  task('fail-pinned-primary', l('Expose the pinned route failure', '固定ルートの障害を確認'),
    l('Simulate VM failure on NVA 1 again, without changing the enabled direct-pin UDR. The original packet must now be blocked: a healthy standby advertisement cannot rewrite a UDR to a failed VM.',
      '有効な固定 UDR は変更せず、再度「NVA 1 の VM 障害をシミュレート」を実行します。元のパケットは遮断されます。正常な待機系広告が障害 VM への UDR を書き換えることはありません。'),
    l('ARS availability and a surviving NVA do not make a direct-primary pin highly available.', 'ARS と待機 NVA が利用可能でも、プライマリ固定は高可用性になりません。'),
    configured('active-standby', true, 'enabled', true), [network('hub')])
  task('inspect-pin-failure', l('Inspect the blocked original packet', '遮断された元のパケットを確認'),
    l('Trace the same client/server TCP packet in the native inspector. Read the failed original request witness, then compare the independently computed reply. Do not move either endpoint to make the test pass.',
      'ネイティブ インスペクターで同じ client/server TCP パケットをトレースし、元の要求の障害証拠と独立した応答を比較します。合格のためにエンドポイントを移動しないでください。'),
    l('One blocked direction is enough to break the conversation even when the reverse BGP lookup has a standby.',
      '復路の BGP に待機系があっても、一方向の遮断で通信は成立しなくなります。'),
    { kind: 'packet.inspected', params: { vnetId: 'application', packet: arsNvaHaLessonPacket,
      expected: arsNvaHaExpected(arsNvaHaPhase('active-standby', true, 'enabled')),
      requirements: configured('active-standby', true, 'enabled', true).params.requirements } },
    [{ action: 'packet-probe.open', params: { vnetId: 'application' }, instruction: l('Inspect the same original packet, now blocked.', '同じ元のパケットの遮断を確認します。') }])
  task('repair-pin', l('Recover dynamic standby steering', '動的な待機系転送を復旧'),
    l('Keep NVA 1 failed. Disable only the Direct primary pin UDR using its simulator-only toggle (applies immediately). Leave its table attached and BGP propagation enabled. Dynamic ARS selection must restore the original conversation through NVA 2 independently in both directions.',
      'NVA 1 の障害を維持し、シミュレーター専用トグルで Direct primary pin UDR だけを無効化します（即時適用）。テーブルの関連付けと BGP 伝播は維持します。動的 ARS 選択により、元の通信の両方向が独立して NVA 2 経由で復旧する必要があります。'),
    l('Repair the steering override, not the packet or advertised ownership.', 'パケットや広告の所有を変えるのではなく、転送の上書きを修復します。'),
    configured('active-standby', true, 'disabled'), [network('application')])
  inspectRoute('inspect-repaired-return', true, true, 'disabled')
  task('checkpoint', l('Restore and qualify the bounded design', '復旧して限定的に検証'),
    l('Restore the original NVA 1 VM once more. Keep the direct-pin UDR disabled, both original advertisements and NICs intact, and NVA 2’s two prepends. Verify both original directions prefer NVA 1 and the local Application Operations witness still passes.',
      '元の NVA 1 VM をもう一度復旧します。固定 UDR は無効、元の広告と NIC は維持し、NVA 2 の両プリペンドを保ちます。元の両方向が NVA 1 を優先し、Application Operations のローカル対照通信も合格することを確認します。'),
    l('This new challenge awards first-time credit, but does not introduce a new belt requirement or production HA certification.',
      'この新しいチャレンジは初回のポイントを付与しますが、新しい帯要件や本番 HA 認定を追加しません。'),
    configured('active-standby', false, 'disabled'), [network('hub')])
  inspectPacket('inspect-restored-packet', 'primary')
  quiz('stateful-boundary', l('Qualify SNAT and stateless alternatives', 'SNAT とステートレス代替案の限界'),
    l('How should you interpret interface SNAT or a stateless NVA alternative?', 'インターフェイス SNAT またはステートレス NVA の代替案をどう解釈しますか？'),
    l('SNAT can influence return steering but changes tuples and requires vendor validation; stateless forwarding may tolerate asymmetry, without proving session continuity.',
      'SNAT は復路転送に影響し得ますがタプルを変更し、ベンダー検証が必要です。ステートレス転送は非対称を許容し得ますが、セッション継続を証明しません。'),
    l('SNAT or the stateless label alone proves symmetric state replication and uninterrupted failover.',
      'SNAT またはステートレスという名称だけで、対称な状態複製と無中断フェイルオーバーが証明されます。'),
    l('No SNAT variant is enabled here. Route witnesses do not measure firewall policy, state replication, application health, ECMP balance or failover time.',
      'ここでは SNAT 版を有効にしていません。ルートの証拠はファイアウォール ポリシー、状態複製、アプリ正常性、ECMP 分散、フェイルオーバー時間を測定しません。'))
  const lesson: CourseLesson = {
    id: lessonId, contentVersion: 1, introducedInVersion: contentVersion,
    title: l('C10b · Azure Route Server NVA HA', 'C10b · Azure Route Server NVA HA'),
    objective: l('Configure and inspect independent ARS request/reply preference, VM failure, restoration and direct-pin repair.',
      'ARS の独立した要求/応答の優先順位、VM 障害、復旧、固定ルート修復を構成して確認します。'),
    context: l('Compare BGP-based NVA HA with the preceding Azure Load Balancer lesson. Transit hub has ARS and NVA 1 10.80.1.4 / NVA 2 10.80.2.4, both ASN 65080. Application Workload 10.81.1.10 communicates with Remote workload 10.82.1.10. Equal advertisements start without workload steering; an unattached, disabled route table is prepared only for the later pin experiment. ARS exchanges routes and never forwards this packet.',
      '直前の Azure Load Balancer 演習と BGP ベースの NVA HA を比較します。Transit hub には ARS と NVA 1 10.80.1.4 / NVA 2 10.80.2.4 があり、両 ASN は 65080 です。Application Workload 10.81.1.10 と Remote workload 10.82.1.10 が通信します。最初は同順位の広告で、ワークロード固定はありません。未関連付けの無効ルート テーブルは後の固定実験専用です。ARS は経路を交換し、このパケットを転送しません。'),
    scenarioId: lessonId, prerequisites: ['v2-nva-ha'], taskOrder: tasks.map(task => task.id), tasks,
  }
  return { lesson, checks, guidance }
}
