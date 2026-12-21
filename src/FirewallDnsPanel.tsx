import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLanguage } from './i18n'
import { namedEndpoints, sameInventoryOwner } from './inventory'
import type { InventoryOwner, InventoryTopology } from './inventory'
import type { DeclaredDnsResponse, PrivateDnsWorkspace } from './dns-workspace-admission'
import { privateDnsTargets } from './private-dns-workspace'
import { resolveFirewallPolicy } from './firewall-policy'
import { runBrowserSimulation } from './platform/browser'
import type { FirewallDnsCode, FirewallDnsResult } from './firewall-dns'

const codes: Record<FirewallDnsCode, [string, string]> = {
  'proxy-disabled': ['DNS proxy is disabled.', 'DNS プロキシは無効です。'],
  'settings-unknown': ['DNS proxy settings are unknown.', 'DNS プロキシ設定が不明です。'],
  'client-dns-unknown': ['Effective client DNS use is unknown or ambiguous.', 'クライアント DNS の使用設定が不明または曖昧です。'],
  'wrong-client-dns': ['The declared client does not use this Firewall DNS address.', 'クライアントはこの Firewall DNS アドレスを使用していません。'],
  'unsupported-context': ['The original Firewall, client or policy context is unsupported.', '元の Firewall、クライアント、またはポリシーの構成は評価対象外です。'],
  'unsupported-upstream': ['No supported original private resolver transport is declared.', '対応する元のプライベート リゾルバー通信が登録されていません。'],
  'missing-answer': ['No answer evidence is declared for this name.', 'この名前に対する応答の根拠が登録されていません。'],
  'unknown-answer': ['The declared resolver response is unknown.', '登録されたリゾルバー応答が不明です。'],
  'forwarding-loop': ['The declared path loops back to this Firewall. No SERVFAIL is inferred.', '登録された経路はこの Firewall に戻ります。SERVFAIL は推測しません。'],
  'forwarding-unsupported': ['Further forwarding is not assessed.', 'それ以降の転送は評価しません。'],
  'multiple-upstreams': ['Multiple upstreams: per-server evidence only; no server or aggregate answer is selected.', '複数の上流サーバー: 個別の根拠のみを表示し、サーバーや総合的な応答は選択しません。'],
  'transport-blocked': ['A route, filter or return path blocks this configured exchange.', '経路、フィルター、または戻り経路がこの通信をブロックします。'],
  'transport-unknown': ['A required transport or configuration fact is unassessed.', '必要な通信または構成の情報が未評価です。'],
  'declared-answer': ['Supplied positive A evidence, not an observed DNS response.', '登録された A 応答の根拠です。観測した DNS 応答ではありません。'],
  'authoritative-negative': ['Supplied authoritative negative evidence.', '登録された権威ある否定応答の根拠です。'],
}
const split = (value: string) => value.split(/[,\s]+/).filter(Boolean)

export default function FirewallDnsPanel({ topology, workspace, owner, assessment, edit, onPending, onError }: {
  topology: InventoryTopology
  workspace: PrivateDnsWorkspace
  owner?: InventoryOwner
  assessment: boolean
  edit: (mutate: (next: PrivateDnsWorkspace) => void) => boolean
  onPending: (pending: boolean) => void
  onError: (error: unknown) => void
}) {
  const language = useLanguage(), l = (en: string, ja: string) => language === 'ja' ? ja : en
  const endpoints = namedEndpoints(topology).filter((entry) => !entry.workload.backingDeviceId)
  const endpointKey = (entry: typeof endpoints[number]) => JSON.stringify([entry.workload.id, entry.nic.id, entry.config.id])
  const firewalls = topology.version === 2 ? topology.vnets.flatMap((vnet) => vnet.appliances.filter((entry) => entry.kind === 'azure-firewall')) : []
  const settings = workspace.clients.find((entry) => owner && sameInventoryOwner(entry.owner, owner))
  const [serverText, setServerText] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [query, setQuery] = useState('')
  const [responseKind, setResponseKind] = useState<DeclaredDnsResponse['kind']>('unknown')
  const [addresses, setAddresses] = useState('')
  const [ttl, setTtl] = useState('300')
  const [forwardId, setForwardId] = useState('')
  const [firewallId, setFirewallId] = useState('')
  const [clientKey, setClientKey] = useState('')
  const [targetKey, setTargetKey] = useState('')
  const [usesDns, setUsesDns] = useState(false)
  const [protocol, setProtocol] = useState<'udp' | 'tcp'>('udp')
  const [clientAnswer, setClientAnswer] = useState('')
  const [firewallAnswer, setFirewallAnswer] = useState('')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ signature: string; value: FirewallDnsResult }>()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const pending = !assessment && !!(serverText || query || addresses)
  useEffect(() => { onPending(pending); return () => onPending(false) }, [pending, onPending])
  const targets = privateDnsTargets(topology, workspace)
  const selected = targets.find((entry) => entry.key === targetKey)
  const signature = JSON.stringify([topology, workspace, firewallId, clientKey, targetKey, usesDns, protocol, clientAnswer, firewallAnswer])
  const answer = result?.signature === signature ? result.value : undefined
  const policy = resolveFirewallPolicy(topology, firewallId)
  const submit = (action: () => void) => (event: FormEvent) => { event.preventDefault(); action() }
  const reason = (code: FirewallDnsCode) => l(...codes[code])
  const outcome = (value: string) => value === 'satisfied' || value === 'reachable' || value === 'allowed' ? l('Configured / permitted', '構成済み / 許可')
    : value === 'violated' || value === 'unreachable' || value === 'denied' || value === 'blocked' ? l('Blocked', 'ブロック')
      : l('Not assessed', '未評価')
  if (topology.version !== 2 || !firewalls.length) return null
  return <section aria-label={l('Firewall DNS proxy', 'Firewall DNS プロキシ')}>
    <h3>{l('Firewall DNS proxy', 'Firewall DNS プロキシ')}</h3>
    <p>{l('Declared fresh A-query evidence only. Configuration, transport and supplied answers are separate; no live DNS, cache or application availability is verified.',
      '新規 A クエリの登録情報のみを評価します。設定、通信、登録した応答は別々です。実際の DNS、キャッシュ、アプリの可用性は検証しません。')}</p>
    {!assessment ? <>
      {owner && settings?.dnsServers === 'custom' && <form className="dns-fields" onSubmit={submit(() => {
        if (edit((next) => {
          const entry = next.clients.find((entry) => sameInventoryOwner(entry.owner, owner))!
          if (serverText.trim()) entry.servers = split(serverText)
          else delete entry.servers
        })) setServerText('')
      })}>
        <p>{l('Saved custom client servers', '保存済みカスタム クライアント サーバー')}: {settings.servers?.join(', ') || l('Unknown', '不明')}</p>
        <label>{l('Custom client DNS IPv4 addresses', 'カスタム クライアント DNS IPv4 アドレス')}<input value={serverText} onChange={(event) => setServerText(event.target.value)} /></label>
        <button type="submit">{l('Save client server declaration', 'クライアント サーバー設定を保存')}</button>
      </form>}
      <form className="dns-fields" onSubmit={submit(() => {
        const selected = endpoints.find((entry) => endpointKey(entry) === endpoint)
        if (!selected) { onError(new Error(l('Choose an original resolver workload.', '元のリゾルバー ワークロードを選択してください。'))); return }
        const response: DeclaredDnsResponse = responseKind === 'answered' ? { kind: 'answered', addresses: split(addresses), ttl: Number(ttl) }
          : responseKind === 'nxdomain' || responseKind === 'nodata' ? { kind: responseKind, authoritative: true, ttl: Number(ttl) }
            : responseKind === 'forward' ? { kind: 'forward', applianceId: forwardId } : { kind: 'unknown' }
        if (edit((next) => {
          next.resolvers ??= []
          let resolver = next.resolvers.find((entry) => entry.endpoint.workloadId === selected.workload.id
            && entry.endpoint.nicId === selected.nic.id && entry.endpoint.ipConfigurationId === selected.config.id)
          if (!resolver) {
            resolver = { id: crypto.randomUUID(), endpoint: { workloadId: selected.workload.id, nicId: selected.nic.id,
              ipConfigurationId: selected.config.id }, responses: [] }
            next.resolvers.push(resolver)
          }
          const existing = resolver.responses.find((entry) => entry.name === query.trim().toLowerCase().replace(/\.$/, ''))
          if (existing) existing.response = response
          else resolver.responses.push({ id: crypto.randomUUID(), name: query, response })
        })) { setQuery(''); setAddresses('') }
      })}>
        <label>{l('Original resolver workload', '元のリゾルバー ワークロード')}<select value={endpoint} onChange={(event) => setEndpoint(event.target.value)}>
          <option value="">{l('Choose a workload', 'ワークロードを選択')}</option>
          {endpoints.map((entry) => <option key={endpointKey(entry)} value={endpointKey(entry)}>{entry.workload.name} / {entry.nic.id} / {entry.config.privateIp ?? '?'}</option>)}
        </select></label>
        <label>{l('Declared DNS query name', '登録する DNS クエリ名')}<input required value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label>{l('Declared resolver response', '登録するリゾルバー応答')}<select value={responseKind} onChange={(event) => setResponseKind(event.target.value as DeclaredDnsResponse['kind'])}>
          <option value="unknown">{l('Unknown', '不明')}</option><option value="answered">{l('Positive A answer', 'A 応答')}</option>
          <option value="nxdomain">{l('Authoritative NXDOMAIN', '権威ある NXDOMAIN')}</option><option value="nodata">{l('Authoritative NODATA', '権威ある NODATA')}</option>
          <option value="forward">{l('Forward to original Firewall', '元の Firewall に転送')}</option>
        </select></label>
        {responseKind === 'answered' && <label>{l('Declared A addresses', '登録する A アドレス')}<input required value={addresses} onChange={(event) => setAddresses(event.target.value)} /></label>}
        {['answered', 'nxdomain', 'nodata'].includes(responseKind) && <label>{l('Declared TTL (seconds)', '登録する TTL (秒)')}<input type="number" min="1" max="2147483647" required value={ttl} onChange={(event) => setTtl(event.target.value)} /></label>}
        {responseKind === 'forward' && <label>{l('Forwarding Firewall', '転送先 Firewall')}<select required value={forwardId} onChange={(event) => setForwardId(event.target.value)}>
          <option value="">{l('Choose a Firewall', 'Firewall を選択')}</option>{firewalls.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>}
        <button type="submit">{l('Save declared response', '登録した応答を保存')}</button>
        <button type="button" onClick={() => { setQuery(''); setAddresses(''); setServerText('') }}>{l('Clear DNS evidence entry', 'DNS 根拠の入力をクリア')}</button>
      </form>
      {(workspace.resolvers ?? []).map((resolver) => <div className="dns-entry" key={resolver.id}>
        <strong>{resolver.endpoint.workloadId} / {resolver.endpoint.nicId}</strong>
        {resolver.responses.map((entry) => <div key={entry.id}><code>{entry.name}</code> / {entry.response.kind}
          <button type="button" aria-label={`${l('Edit declared response', '登録した応答を編集')} ${entry.name}`} onClick={() => {
            setEndpoint(JSON.stringify([resolver.endpoint.workloadId, resolver.endpoint.nicId, resolver.endpoint.ipConfigurationId]))
            setQuery(entry.name); setResponseKind(entry.response.kind)
            setAddresses(entry.response.kind === 'answered' ? entry.response.addresses.join(', ') : '')
            if ('ttl' in entry.response) setTtl(String(entry.response.ttl))
            if (entry.response.kind === 'forward') setForwardId(entry.response.applianceId)
          }}>{l('Edit', '編集')}</button>
          <button type="button" aria-label={`${l('Remove declared response', '登録した応答を削除')} ${entry.name}`} onClick={() => edit((next) => {
            const selected = next.resolvers!.find((candidate) => candidate.id === resolver.id)!
            selected.responses = selected.responses.filter((candidate) => candidate.id !== entry.id)
          })}>{l('Remove', '削除')}</button>
        </div>)}
      </div>)}
    </> : <form className="dns-fields" onSubmit={async (event) => {
      event.preventDefault()
      try {
        const client = endpoints.find((entry) => endpointKey(entry) === clientKey)
        if (!client || !selected?.name) throw new Error(l('Choose an original client and DNS target.', '元のクライアントと DNS 対象を選択してください。'))
        if (!!clientAnswer.trim() !== !!firewallAnswer.trim()) throw new Error(l('Declare both comparison answers or leave both empty.', '比較用の応答は両方を入力するか、両方を空にしてください。'))
        controller.current?.abort(); controller.current = new AbortController(); setRunning(true); setResult(undefined); onError('')
        const response = await runBrowserSimulation({ contractVersion: 2, operation: 'simulate', document: { mode: 'full', topology },
          firewallDns: { version: 1, applianceId: firewallId, client: { kind: 'workload', workloadId: client.workload.id,
            nicId: client.nic.id, ipConfigurationId: client.config.id }, clientUsesVnetDns: usesDns ? true : 'unknown',
          name: selected.name, type: 'A', cache: 'fresh', protocol, sourcePort: 49152,
          ...(clientAnswer.trim() ? { comparison: { client: split(clientAnswer), firewall: split(firewallAnswer) } } : {}) },
        }, controller.current.signal)
        if (response.errors.length || !response.firewallDns) throw new Error(response.errors.map((entry) => entry.message).join('\n') || l('DNS evidence is unavailable.', 'DNS の根拠を取得できません。'))
        setResult({ signature, value: response.firewallDns })
      } catch (error) { onError(error) } finally { setRunning(false) }
    }}>
      <label>{l('DNS proxy Firewall', 'DNS プロキシ Firewall')}<select required value={firewallId} onChange={(event) => setFirewallId(event.target.value)}>
        <option value="">{l('Choose a Firewall', 'Firewall を選択')}</option>{firewalls.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      {policy && <p>{l('Saved policy DNS servers', '保存済みポリシー DNS サーバー')}: {policy.dnsProxy.configuration === 'unknown'
        ? l('Unknown', '不明') : policy.dnsProxy.servers.join(', ') || l('Azure DNS (transport not assessed)', 'Azure DNS (通信は未評価)')}</p>}
      <label>{l('Original DNS client workload', '元の DNS クライアント ワークロード')}<select required value={clientKey} onChange={(event) => setClientKey(event.target.value)}>
        <option value="">{l('Choose a workload', 'ワークロードを選択')}</option>
        {endpoints.map((entry) => <option key={endpointKey(entry)} value={endpointKey(entry)}>{entry.workload.name} / {entry.nic.id}</option>)}
      </select></label>
      <label>{l('Firewall DNS target', 'Firewall DNS 対象')}<select required value={targetKey} onChange={(event) => setTargetKey(event.target.value)}>
        <option value="">{l('Choose a modeled resource', 'モデル化したリソースを選択')}</option>
        {targets.filter((entry) => entry.name).map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
      </select></label>
      <label><input type="checkbox" checked={usesDns} onChange={(event) => setUsesDns(event.target.checked)} />{l('Declare this client uses its saved VNet DNS settings', 'このクライアントが保存済み VNet DNS 設定を使用すると宣言する')}</label>
      <label>{l('DNS transport protocol', 'DNS 通信プロトコル')}<select value={protocol} onChange={(event) => setProtocol(event.target.value === 'tcp' ? 'tcp' : 'udp')}>
        <option value="udp">UDP</option><option value="tcp">TCP</option>
      </select></label>
      <details>
        <summary>{l('Compare declared A answers (optional)', '登録した A 応答を比較 (任意)')}</summary>
        <label>{l('Optional declared client A answers for comparison', '比較用クライアント A 応答 (任意)')}<input value={clientAnswer} onChange={(event) => setClientAnswer(event.target.value)} /></label>
        <label>{l('Optional declared Firewall A answers for comparison', '比較用 Firewall A 応答 (任意)')}<input value={firewallAnswer} onChange={(event) => setFirewallAnswer(event.target.value)} /></label>
      </details>
      <button disabled={running} type="submit">{l('Assess Firewall DNS path', 'Firewall DNS 経路を評価')}</button>
    </form>}
    {assessment && answer && <div role="status" data-testid="firewall-dns-result">
      <strong>{answer.status === 'configured' ? l('Declared exchange configured', '登録した通信が構成済み')
        : answer.status === 'negative' ? l('Declared authoritative negative', '登録された権威ある否定応答')
          : answer.status === 'loop' ? l('Declared forwarding loop', '登録された転送ループ') : outcome(answer.status)}</strong>
      <p>{answer.name} / {answer.protocol.toUpperCase()} / {answer.rcode ?? l('No inferred response code', '応答コードの推測なし')} / {answer.answers.join(', ')} {answer.ttl !== null ? `TTL ${answer.ttl}` : ''}</p>
      <p>{l('Policy', 'ポリシー')}: {outcome(answer.policy)}; {l('Client DNS', 'クライアント DNS')}: {outcome(answer.clientDns)}</p>
      <p>{l('Client VNet / saved servers', 'クライアント VNet / 保存済みサーバー')}: {answer.clientOwner?.id ?? '?'} / {answer.clientDnsEvidence.servers?.join(', ') ?? answer.clientDnsEvidence.setting}</p>
      {answer.codes.map((code) => <p key={code}>{reason(code)}</p>)}
      {answer.comparison && <p>{l('Explicit answer comparison', '明示的な応答比較')}: {answer.comparison.outcome === 'same' ? l('Same declared sets', '同じ登録アドレス')
        : l('Different declared sets', '異なる登録アドレス')} / {answer.comparison.client.join(', ')} / {answer.comparison.firewall.join(', ')}</p>}
      {answer.upstreams.map((entry) => <div key={entry.address}><strong>{entry.address}</strong> / {entry.owner?.id ?? '?'} / {entry.resolverId ?? '?'}
        <p>{reason(entry.code)} {entry.loop.join(' > ')}</p>
        {entry.response && <p>{l('Declared evidence', '登録した根拠')}: {entry.responseId} / {entry.response.kind}
          {'ttl' in entry.response ? ` / TTL ${entry.response.ttl}` : ''} {entry.response.kind === 'answered' ? entry.response.addresses.join(', ') : ''}</p>}
      </div>)}
      {[answer.clientConnection, ...answer.upstreams.map((entry) => entry.connection)].map((connection) => connection && <details key={connection.id}>
        <summary>{connection.id}: {outcome(connection.outcome)}</summary>
        <p>{l('Forward / filter / return', '往路 / フィルター / 復路')}: {connection.forward.routing} / {connection.nsg.forward.outcome} / {connection.reply.routing}</p>
        <p>{l('Instance return witnesses', 'インスタンス復路の根拠')}: {connection.returnVariants.length}</p>
        <pre>{JSON.stringify(connection, null, 2)}</pre>
      </details>)}
      <p>{l('Provenance: declared configuration. Subsequent packet and application checks remain independent.', '根拠: 登録された構成。後続のパケットとアプリの確認は独立しています。')}</p>
    </div>}
  </section>
}
