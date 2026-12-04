import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useLanguage } from './i18n'
import { inventoryOwners, sameInventoryOwner } from './inventory'
import type { InventoryTopology } from './inventory'
import { blobPrivateZone, dnsPrivateEndpoints, emptyPrivateDnsWorkspace, privateDnsTargets,
  resolvePrivateDnsTarget, validatePrivateDnsWorkspace } from './private-dns-workspace'
import type { DnsResource, PrivateDnsWorkspace } from './private-dns-workspace'
import { useWorkspaceConfigurationPending } from './workspace-context'
import './private-dns.css'

const uid = () => crypto.randomUUID()
const stored = (topology: InventoryTopology) => topology.application?.privateDns ?? emptyPrivateDnsWorkspace()
const reasonJa: Record<string, string> = {
  'Blob private endpoint completion is unknown.': 'Blob プライベート エンドポイントの完了状態が不明です。',
  'Enable autoregistration on a private-zone link for this VM VNet.': 'この VM の VNet に対するプライベート ゾーン リンクで自動登録を有効にしてください。',
  'VM running state is unknown.': 'VM の実行状態が不明です。',
  'Autoregistration needs a known primary IPv4 on a single modeled VM NIC.': '自動登録には、モデル内の単一の VM NIC と既知のプライマリ IPv4 が必要です。',
  'On-premises DNS target is modeled. Forwarding and DNS-server transport are not assessed in this slice.': 'オンプレミス DNS の対象は登録されています。この段階では転送と DNS サーバーへの通信を評価しません。',
  'DNS name is not configured.': 'DNS 名が設定されていません。',
  'Automatic private-zone lookup requires explicitly declared Azure-provided DNS. Custom or unknown DNS settings are not assessed.': '自動的なプライベート ゾーン検索には Azure 提供の DNS を明示的に設定してください。カスタム DNS または不明な設定は評価しません。',
  'The private-zone/link inventory is incomplete; omitted configuration could change resolution.': 'ゾーンまたはリンクの情報が不完全なため、名前解決の結果を確定できません。',
  'A matching zone link has unknown completion state.': '一致するゾーン リンクの完了状態が不明です。',
  'Multiple linked zones match this name. Overlapping-zone selection is outside this slice.': '複数のリンク済みゾーンが一致します。重複するゾーンの選択はこの段階では評価しません。',
  'No declared private zone is linked for this name. Public DNS and forwarding are not assessed.': 'この名前に対応するプライベート ゾーン リンクがありません。パブリック DNS と転送は評価しません。',
  'The record-set inventory is incomplete; an omitted record could change the answer.': 'レコード セットの情報が不完全なため、回答を確定できません。',
  'A private-zone NXDOMAIN may trigger internet fallback, or its policy is unknown. The final answer is not assessed.': 'NXDOMAIN に対するインターネットへのフォールバックが有効、または設定が不明なため、最終的な回答を評価できません。',
  'The declared CNAME chain revisits a name. No resolver response code is inferred.': 'CNAME チェーンにループがあります。リゾルバーの応答コードは推測しません。',
  'The CNAME chain exceeds the simulator hop limit. The remaining resolution is not assessed.': 'CNAME チェーンがシミュレーターの上限を超えています。それ以降の名前解決は評価しません。',
}
export default function PrivateDnsDialog({ topology, commit, onClose, returnFocus, initialZoneId }: {
  topology: InventoryTopology
  commit: (mutate: (next: InventoryTopology) => void) => boolean
  onClose: () => void
  returnFocus?: Element | null
  initialZoneId?: string
}) {
  const language = useLanguage(), l = (en: string, ja: string) => language === 'ja' ? ja : en
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(() => validatePrivateDnsWorkspace(topology, stored(topology)))
  const [baseline, setBaseline] = useState(() => JSON.stringify(validatePrivateDnsWorkspace(topology, stored(topology))))
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const [zoneId, setZoneId] = useState(draft.configuration.zones.find((zone) => zone.id === initialZoneId)?.id ?? draft.configuration.zones[0]?.id ?? '')
  const [zoneName, setZoneName] = useState('')
  const [recordName, setRecordName] = useState('')
  const [recordType, setRecordType] = useState<'A' | 'CNAME'>('A')
  const [recordValue, setRecordValue] = useState('')
  const [editingRecordId, setEditingRecordId] = useState<string>()
  const [ttl, setTtl] = useState('300')
  const [kind, setKind] = useState<DnsResource['kind']>('blob')
  const [sourceId, setSourceId] = useState('')
  const [resourceName, setResourceName] = useState('')
  const [serverName, setServerName] = useState('')
  const [serverAddress, setServerAddress] = useState('')
  const [serverZone, setServerZone] = useState('')
  const [blobZoneId, setBlobZoneId] = useState('')
  const [targetKey, setTargetKey] = useState('')
  const owners = inventoryOwners(topology)
  const [clientKey, setClientKey] = useState(owners[0] ? JSON.stringify([owners[0].kind, owners[0].id]) : '')
  const owner = owners.find((entry) => JSON.stringify([entry.kind, entry.id]) === clientKey)
  const targets = privateDnsTargets(topology, draft)
  const target = targets.find((entry) => entry.key === targetKey)
  const zone = draft.configuration.zones.find((entry) => entry.id === zoneId)
  const dnsServers = draft.clients.find((client) => owner && sameInventoryOwner(client.owner, owner))?.dnsServers ?? 'unknown'
  const pendingForm = !!(zoneName || recordName || recordValue || resourceName || serverName || serverAddress || serverZone)
  const dirty = JSON.stringify(draft) !== baseline || pendingForm
  useWorkspaceConfigurationPending(dirty)
  const signature = JSON.stringify([topology, draft, targetKey, clientKey])
  const [lookup, setLookup] = useState<{ signature: string; value: ReturnType<typeof resolvePrivateDnsTarget> }>()
  const answer = lookup?.signature === signature ? lookup.value : undefined
  const reason = answer?.reason ?? answer?.result?.steps.at(-1)?.reason
  useEffect(() => {
    const previous = returnFocus ?? document.activeElement, element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected && 'focus' in previous) previous.focus({ preventScroll: true })
    }
  }, [returnFocus])
  const showError = (error: unknown) => setError(error instanceof Error ? error.message : String(error))
  const edit = (mutate: (next: PrivateDnsWorkspace) => void): boolean => {
    try {
      const next = structuredClone(draft)
      mutate(next)
      setDraft(validatePrivateDnsWorkspace(topology, next))
      setError('')
      return true
    } catch (error) { showError(error); return false }
  }
  const close = () => dirty ? setDiscard(true) : onClose()
  const submit = (action: () => void) => (event: FormEvent) => { event.preventDefault(); action() }
  const field = (label: string, content: ReactNode) => <label>{label}{content}</label>
  const apply = () => {
    if (pendingForm) { setError(l('Add or clear unfinished form entries before applying.', '適用前に入力中の項目を追加またはクリアしてください。')); return }
    if (JSON.stringify(validatePrivateDnsWorkspace(topology, stored(topology))) !== baseline) {
      setError(l('DNS configuration changed outside this dialog. Reopen it before applying.', 'DNS 設定が外部で変更されました。ダイアログを開き直してください。')); return
    }
    try {
      const next = validatePrivateDnsWorkspace(topology, draft)
      if (!commit((topology) => {
        topology.application ??= { version: 1, services: [], dnsProfiles: [] }
        topology.application.privateDns = next
      })) { setError(l('DNS changes could not be saved.', 'DNS の変更を保存できませんでした。')); return }
      setBaseline(JSON.stringify(next)); setDraft(next); setError('')
    } catch (error) { showError(error) }
  }
  const sources = kind === 'blob'
    ? dnsPrivateEndpoints(topology).map((endpoint) => ({ id: endpoint.id, name: `${endpoint.name} / ${endpoint.networkName}` }))
    : kind === 'vm' ? (topology.inventory?.workloads ?? []).filter((workload) => !workload.backingDeviceId).map((workload) => ({ id: workload.id, name: workload.name }))
      : topology.sites.map((site) => ({ id: site.id, name: site.name }))
  const addResource = () => {
    const id = uid()
    const resource: DnsResource = kind === 'blob'
      ? { id, kind, privateEndpointId: sourceId, accountName: resourceName, state: 'completed', ...(blobZoneId ? { zoneId: blobZoneId } : {}) }
      : kind === 'vm' ? { id, kind, workloadId: sourceId, hostLabel: resourceName, powerState: 'running' }
        : { id, kind, siteId: sourceId, hostLabel: resourceName, serverName, serverAddress, zoneName: serverZone }
    if (edit((next) => next.resources.push(resource))) {
      setResourceName(''); setServerName(''); setServerAddress(''); setServerZone('')
    }
  }
  return <dialog ref={dialog} className="object-dialog private-dns-dialog" aria-label={l('DNS resources', 'DNS リソース')} data-testid="private-dns-dialog"
    onCancel={(event) => { event.preventDefault(); close() }}>
    <div className="row dialog-heading"><h2>{l('DNS resources', 'DNS リソース')}</h2><button type="button" onClick={close}>{l('Close', '閉じる')}</button></div>
    <p>{l('Choose a modeled resource and the client VNet. DNS answers do not establish network or application reachability.',
      'モデル化したリソースとクライアント VNet を選択します。DNS の回答はネットワークやアプリケーションの到達性を保証しません。')}</p>
    {error && <p role="alert">{error}</p>}
    {discard && <div role="alert" className="dns-discard">
      <p>{l('Discard unapplied DNS changes?', '未適用の DNS の変更を破棄しますか？')}</p>
      <button type="button" onClick={() => setDiscard(false)}>{l('Keep editing', '編集を続ける')}</button>
      <button type="button" onClick={onClose}>{l('Discard changes', '変更を破棄')}</button>
    </div>}
    <section aria-label={l('DNS lookup', 'DNS 検索')}>
      <div className="dns-fields">
        {field(l('Client VNet', 'クライアント VNet'), <select value={clientKey} onChange={(event) => setClientKey(event.target.value)}>
          <option value="">{l('Choose a VNet', 'VNet を選択')}</option>
          {owners.map((owner) => <option key={JSON.stringify([owner.kind, owner.id])} value={JSON.stringify([owner.kind, owner.id])}>{owner.name}</option>)}
        </select>)}
        {field(l('DNS target resource', 'DNS 対象リソース'), <select value={targetKey} onChange={(event) => setTargetKey(event.target.value)}>
          <option value="">{l('Choose a modeled resource', 'モデル化したリソースを選択')}</option>
          {targets.map((target) => <option key={target.key} value={target.key}>{target.label}{target.name && !target.label.includes(target.name) ? ` / ${target.name}` : ''}</option>)}
        </select>)}
      </div>
      {target?.name && <p><code>{target.name}</code></p>}
      <button type="button" disabled={!owner || !target} onClick={() => {
        try {
          if (!owner) throw new Error(l('Choose a client VNet.', 'クライアント VNet を選択してください。'))
          setLookup({ signature, value: resolvePrivateDnsTarget(topology, draft, targetKey, { kind: owner.kind, id: owner.id }) }); setError('')
        } catch (error) { showError(error) }
      }}>{l('Resolve selected resource', '選択したリソースを名前解決')}</button>
      {!targets.length && <p>{l('Add resource DNS identities or zone records below. No FQDN entry is needed for lookup.',
        '以下でリソースの DNS 情報またはゾーンのレコードを追加してください。検索時の FQDN 入力は不要です。')}</p>}
      {dirty && <p>{l('Lookup uses this unsaved draft. Apply to keep the configuration.', '検索には未保存の編集内容を使用します。設定を保持するには適用してください。')}</p>}
      {answer && <div role="status" data-testid="dns-result">
        <strong>{answer.result?.status === 'answered' ? answer.result.answers.map((entry) => entry.address).join(', ')
          : answer.result?.negative === 'nxdomain' ? l('Name does not exist in this private zone (NXDOMAIN).', 'このプライベート ゾーンに名前が存在しません (NXDOMAIN)。')
            : answer.result?.negative === 'nodata' ? l('The name has no A record.', 'この名前に A レコードはありません。')
              : l('Resolution not assessed', '名前解決を評価できません')}</strong>
        {answer.target.name !== answer.target.lookupName && answer.target.lookupName && <p>{l('Private Link DNS name', 'Private Link DNS 名')}: <code>{answer.target.lookupName}</code></p>}
        {(answer.reason || answer.result?.status === 'not-assessed') && <p>{language === 'ja' && reason ? reasonJa[reason] ?? reason : reason}</p>}
      </div>}
    </section>
    <details open={!!initialZoneId || !topology.application?.privateDns}>
      <summary>{l('DNS configuration', 'DNS 設定')}</summary>
      <h3>{l('Private zones and records', 'プライベート ゾーンとレコード')}</h3>
      <form className="dns-fields" onSubmit={submit(() => {
        const id = uid()
        if (edit((next) => next.configuration.zones.push({ id, name: zoneName, recordSetCoverage: 'complete', recordSets: [] }))) {
          setZoneId(id); setZoneName('')
        }
      })}>
        {field(l('New private zone name', '新しいプライベート ゾーン名'), <input value={zoneName} required onChange={(event) => setZoneName(event.target.value)} placeholder="example.internal" />)}
        <button type="submit" disabled={!!editingRecordId}>{l('Add zone', 'ゾーンを追加')}</button>
        <button type="button" onClick={() => setZoneName('')}>{l('Clear zone entry', 'ゾーン入力をクリア')}</button>
      </form>
      {field(l('Private zone', 'プライベート ゾーン'), <select disabled={!!editingRecordId} value={zoneId} onChange={(event) => setZoneId(event.target.value)}>
        <option value="">{l('Choose a zone', 'ゾーンを選択')}</option>
        {draft.configuration.zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
      </select>)}
      {zone && <>
        <button type="button" disabled={!!editingRecordId} onClick={() => {
          if (edit((next) => {
            next.configuration.zones = next.configuration.zones.filter((entry) => entry.id !== zone.id)
            next.configuration.links = next.configuration.links.filter((link) => link.zoneId !== zone.id)
            next.registrationLinkIds = next.registrationLinkIds.filter((id) => next.configuration.links.some((link) => link.id === id))
            for (const resource of next.resources) if (resource.kind === 'blob' && resource.zoneId === zone.id) delete resource.zoneId
          })) setZoneId('')
        }}>{l('Remove selected zone', '選択したゾーンを削除')}</button>
        <form className="dns-fields" onSubmit={submit(() => {
          if (edit((next) => {
            const records = next.configuration.zones.find((entry) => entry.id === zone.id)!.recordSets
            const record = recordType === 'A' ? { id: editingRecordId ?? uid(), name: recordName, type: 'A' as const, ttl: Number(ttl), addresses: recordValue.split(/[\s,]+/).filter(Boolean) }
              : { id: editingRecordId ?? uid(), name: recordName, type: 'CNAME' as const, ttl: Number(ttl), target: recordValue }
            if (editingRecordId) records[records.findIndex((entry) => entry.id === editingRecordId)] = record
            else records.push(record)
          })) {
            setRecordName(''); setRecordValue(''); setEditingRecordId(undefined)
          }
        })}>
          {field(l('Record label (@ for apex)', 'レコード名 (ゾーン頂点は @)'), <input required value={recordName} onChange={(event) => setRecordName(event.target.value)} />)}
          {field(l('Record type', 'レコードの種類'), <select value={recordType} onChange={(event) => setRecordType(event.target.value === 'A' ? 'A' : 'CNAME')}><option>A</option><option>CNAME</option></select>)}
          {field(recordType === 'A' ? l('IPv4 addresses', 'IPv4 アドレス') : l('CNAME target', 'CNAME の参照先'), <input required value={recordValue} onChange={(event) => setRecordValue(event.target.value)} />)}
          {field('TTL', <input required type="number" min="1" max="2147483647" value={ttl} onChange={(event) => setTtl(event.target.value)} />)}
          <button type="submit">{editingRecordId ? l('Update record', 'レコードを更新') : l('Add record', 'レコードを追加')}</button>
          <button type="button" onClick={() => { setRecordName(''); setRecordValue(''); setTtl('300'); setEditingRecordId(undefined) }}>{l('Clear record entry', 'レコード入力をクリア')}</button>
        </form>
        {zone.recordSets.map((record) => <div className="dns-entry" key={record.id}>
          <code>{record.name} {record.type} {record.type === 'A' ? record.addresses.join(', ') : record.target}</code>
          <button type="button" disabled={pendingForm} aria-label={`${l('Edit record', 'レコードを編集')} ${record.name}`} onClick={() => {
            setEditingRecordId(record.id); setRecordName(record.name); setRecordType(record.type); setTtl(String(record.ttl)); setRecordValue(record.type === 'A' ? record.addresses.join(', ') : record.target)
          }}>{l('Edit', '編集')}</button>
          <button type="button" disabled={pendingForm} aria-label={`${l('Remove record', 'レコードを削除')} ${record.name}`} onClick={() => edit((next) => {
            next.configuration.zones.find((entry) => entry.id === zone.id)!.recordSets = zone.recordSets.filter((entry) => entry.id !== record.id)
          })}>{l('Remove', '削除')}</button>
        </div>)}
        <h4>{l('Linked VNets', 'リンクされた VNet')}</h4>
        {owners.map((owner) => {
          const link = draft.configuration.links.find((link) => link.zoneId === zone.id && sameInventoryOwner(link.owner, owner))
          return <div key={JSON.stringify([owner.kind, owner.id])} className="dns-entry">
            <label><input type="checkbox" checked={!!link} onChange={(event) => edit((next) => {
              if (event.target.checked) next.configuration.links.push({ id: uid(), zoneId: zone.id, owner: { kind: owner.kind, id: owner.id }, state: 'completed', resolutionPolicy: 'Default' })
              else {
                next.configuration.links = next.configuration.links.filter((entry) => entry.id !== link?.id)
                next.registrationLinkIds = next.registrationLinkIds.filter((id) => id !== link?.id)
              }
            })} />{owner.name}</label>
            {link && <label><input type="checkbox" checked={draft.registrationLinkIds.includes(link.id)} onChange={(event) => edit((next) => {
              next.registrationLinkIds = event.target.checked ? [...next.registrationLinkIds, link.id] : next.registrationLinkIds.filter((id) => id !== link.id)
            })} />{l('VM autoregistration', 'VM の自動登録')}</label>}
          </div>
        })}
      </>}
      <h3>{l('Resource DNS identities', 'リソースの DNS 情報')}</h3>
      <p>{l('Declare names once on resources. Blob names use Azure public-cloud conventions. VM records follow the VNet autoregistration link.',
        'リソースの名前を一度設定すると検索一覧に表示されます。Blob は Azure パブリック クラウドの命名規則を使用し、VM は VNet リンクの自動登録を使用します。')}</p>
      <form className="dns-fields" onSubmit={submit(addResource)}>
        {field(l('Resource kind', 'リソースの種類'), <select value={kind} onChange={(event) => {
          const value = event.target.value
          if (value === 'blob' || value === 'vm' || value === 'onprem') { setKind(value); setSourceId('') }
        }}><option value="blob">{l('Blob private endpoint', 'Blob プライベート エンドポイント')}</option><option value="vm">{l('VM autoregistration', 'VM の自動登録')}</option><option value="onprem">{l('On-prem DNS name', 'オンプレミス DNS 名')}</option></select>)}
        {field(l('Original modeled resource', 'モデル内の元リソース'), <select required value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
          <option value="">{l('Choose a resource', 'リソースを選択')}</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
        </select>)}
        {field(kind === 'blob' ? l('Storage account name', 'ストレージ アカウント名') : l('Host label', 'ホスト名ラベル'),
          <input required value={resourceName} onChange={(event) => setResourceName(event.target.value)} />)}
        {kind === 'blob' && field(l('Private DNS zone group', 'プライベート DNS ゾーン グループ'), <select value={blobZoneId} onChange={(event) => setBlobZoneId(event.target.value)}>
          <option value="">{l('No managed DNS record', '管理対象 DNS レコードなし')}</option>
          {draft.configuration.zones.filter((zone) => zone.name === blobPrivateZone).map((zone, index, zones) => <option key={zone.id} value={zone.id}>{zone.name}{zones.length > 1 ? ` (${index + 1})` : ''}</option>)}
        </select>)}
        {kind === 'onprem' && <>
          {field(l('DNS server name', 'DNS サーバー名'), <input required value={serverName} onChange={(event) => setServerName(event.target.value)} />)}
          {field(l('DNS server IPv4', 'DNS サーバー IPv4'), <input required value={serverAddress} onChange={(event) => setServerAddress(event.target.value)} />)}
          {field(l('Hosted DNS zone', 'ホストする DNS ゾーン'), <input required value={serverZone} onChange={(event) => setServerZone(event.target.value)} />)}
        </>}
        <button type="submit">{l('Add resource DNS identity', 'リソースの DNS 情報を追加')}</button>
        <button type="button" onClick={() => { setResourceName(''); setServerName(''); setServerAddress(''); setServerZone('') }}>{l('Clear resource entry', 'リソース入力をクリア')}</button>
      </form>
      {draft.resources.map((resource) => <div className="dns-entry" key={resource.id}>
        <span>{targets.find((target) => target.resourceId === resource.id)?.label}</span>
        {resource.kind === 'vm' && field(l('VM state', 'VM の状態'), <select value={resource.powerState} onChange={(event) => edit((next) => {
          const entry = next.resources.find((entry) => entry.id === resource.id)!
          if (entry.kind === 'vm') entry.powerState = event.target.value === 'running' ? 'running' : event.target.value === 'stopped' ? 'stopped' : 'unknown'
        })}><option value="running">{l('Running', '実行中')}</option><option value="stopped">{l('Stopped', '停止')}</option><option value="unknown">{l('Unknown', '不明')}</option></select>)}
        {resource.kind === 'blob' && field(l('Endpoint state', 'エンドポイントの状態'), <select value={resource.state} onChange={(event) => edit((next) => {
          const entry = next.resources.find((entry) => entry.id === resource.id)!
          if (entry.kind === 'blob') entry.state = event.target.value === 'completed' ? 'completed' : 'unknown'
        })}><option value="completed">{l('Completed', '完了')}</option><option value="unknown">{l('Unknown', '不明')}</option></select>)}
        <button type="button" aria-label={`${l('Remove resource', 'リソースを削除')} ${targets.find((target) => target.resourceId === resource.id)?.label}`} onClick={() => edit((next) => { next.resources = next.resources.filter((entry) => entry.id !== resource.id) })}>{l('Remove', '削除')}</button>
      </div>)}
      <h3>{l('Client DNS settings', 'クライアント DNS 設定')}</h3>
      {owner ? field(owner.name, <select value={dnsServers} onChange={(event) => edit((next) => {
        next.clients = next.clients.filter((client) => !sameInventoryOwner(client.owner, owner))
        next.clients.push({ owner: { kind: owner.kind, id: owner.id }, dnsServers: event.target.value === 'azure-provided' ? 'azure-provided' : event.target.value === 'custom' ? 'custom' : 'unknown' })
      })}><option value="unknown">{l('Not specified', '未指定')}</option><option value="azure-provided">{l('Azure-provided DNS', 'Azure 提供の DNS')}</option><option value="custom">{l('Custom DNS (forwarding not assessed)', 'カスタム DNS (転送は未評価)')}</option></select>)
        : <p>{l('Select a client VNet above.', '上でクライアント VNet を選択してください。')}</p>}
      <details>
        <summary>{l('Advanced DNS settings', 'DNS の詳細設定')}</summary>
        {field(l('Zone/link inventory', 'ゾーン/リンクの情報'), <select value={draft.configuration.coverage} onChange={(event) => edit((next) => { next.configuration.coverage = event.target.value === 'complete' ? 'complete' : 'partial' })}>
          <option value="complete">{l('Complete', '完全')}</option><option value="partial">{l('Partial', '部分的')}</option></select>)}
        {zone && field(l('Record-set inventory', 'レコード セットの情報'), <select value={zone.recordSetCoverage} onChange={(event) => edit((next) => {
          next.configuration.zones.find((entry) => entry.id === zone.id)!.recordSetCoverage = event.target.value === 'complete' ? 'complete' : 'partial'
        })}><option value="complete">{l('Complete', '完全')}</option><option value="partial">{l('Partial', '部分的')}</option></select>)}
        {zone && draft.configuration.links.filter((link) => link.zoneId === zone.id).map((link) => <fieldset key={link.id}>
          <legend>{owners.find((owner) => sameInventoryOwner(owner, link.owner))?.name}</legend>
          {field(l('Link state', 'リンクの状態'), <select value={link.state} onChange={(event) => edit((next) => {
            next.configuration.links.find((entry) => entry.id === link.id)!.state = event.target.value === 'completed' ? 'completed' : 'unknown'
          })}><option value="completed">{l('Completed', '完了')}</option><option value="unknown">{l('Unknown', '不明')}</option></select>)}
          {field(l('Internet fallback', 'インターネットへのフォールバック'), <select value={link.resolutionPolicy} onChange={(event) => edit((next) => {
            next.configuration.links.find((entry) => entry.id === link.id)!.resolutionPolicy = event.target.value === 'Default' ? 'Default' : event.target.value === 'NxDomainRedirect' ? 'NxDomainRedirect' : 'unknown'
          })}><option value="Default">{l('Disabled', '無効')}</option><option value="NxDomainRedirect">{l('Enabled', '有効')}</option><option value="unknown">{l('Unknown', '不明')}</option></select>)}
        </fieldset>)}
      </details>
    </details>
    <div className="dns-footer"><button type="button" disabled={!dirty} onClick={apply}>{l('Apply DNS changes', 'DNS の変更を適用')}</button></div>
  </dialog>
}
