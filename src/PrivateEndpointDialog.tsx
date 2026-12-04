import { useEffect, useRef, useState } from 'react'
import type { AzNetTopology } from './azure-net/model'
import { blobPrivateZone } from './dns-workspace-admission'
import { useLanguage } from './i18n'
import { savePrivateEndpoint } from './private-endpoint-authoring'
import type { PrivateEndpointInput, PrivateEndpointTarget } from './private-endpoint-authoring'
import { useWorkspaceConfigurationPending } from './workspace-context'
import './private-dns.css'

export default function PrivateEndpointDialog({ topology, initialTarget, commit, onClose, returnFocus }: {
  topology: AzNetTopology
  initialTarget?: PrivateEndpointTarget
  commit: (mutate: (next: AzNetTopology) => void) => boolean
  onClose: () => void
  returnFocus?: Element | null
}) {
  const language = useLanguage(), l = (en: string, ja: string) => language === 'ja' ? ja : en
  const dialog = useRef<HTMLDialogElement>(null)
  const [baseline] = useState(() => JSON.stringify(topology))
  const initialVnet = topology.vnets.find((entry) => entry.id === initialTarget?.vnetId)
  const initialSubnet = initialVnet?.subnets.find((entry) => entry.id === initialTarget?.subnetId)
  const endpoint = initialSubnet?.privateEndpoints?.find((entry) => entry.id === initialTarget?.privateEndpointId)
  const identity = topology.application?.privateDns?.resources.find((entry) => entry.kind === 'blob' && entry.privateEndpointId === endpoint?.id)
  const [vnetId, setVnetId] = useState(initialVnet?.id ?? '')
  const [subnetId, setSubnetId] = useState(initialSubnet?.id ?? '')
  const [name, setName] = useState(endpoint?.name ?? '')
  const [ipAddress, setIpAddress] = useState(endpoint?.ipAddress ?? '')
  const [kind, setKind] = useState<'generic' | 'blob'>(identity?.kind === 'blob' ? 'blob' : 'generic')
  const [serviceName, setServiceName] = useState(endpoint?.serviceName ?? '')
  const [accountName, setAccountName] = useState(identity?.kind === 'blob' ? identity.accountName : '')
  const [state, setState] = useState<'completed' | 'unknown'>(identity?.kind === 'blob' ? identity.state : 'completed')
  const [zoneId, setZoneId] = useState(identity?.kind === 'blob' ? identity.zoneId ?? '' : '')
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const signature = JSON.stringify([vnetId, subnetId, name, ipAddress, kind, serviceName, accountName, state, zoneId])
  const [initialSignature] = useState(signature)
  const dirty = signature !== initialSignature
  useWorkspaceConfigurationPending(dirty)
  const vnet = topology.vnets.find((entry) => entry.id === vnetId)
  const zones = topology.application?.privateDns?.configuration.zones.filter((zone) => zone.name === blobPrivateZone) ?? []
  useEffect(() => {
    const previous = returnFocus ?? document.activeElement, element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [returnFocus])
  const close = () => dirty ? setDiscard(true) : onClose()
  const editing = !!initialTarget?.privateEndpointId
  const save = () => {
    if (JSON.stringify(topology) !== baseline) {
      setError(l('The topology changed outside this dialog. Reopen it before saving.', 'トポロジが外部で変更されました。保存前にダイアログを開き直してください。'))
      return
    }
    const input: PrivateEndpointInput = { vnetId, subnetId, privateEndpointId: initialTarget?.privateEndpointId, name, ipAddress,
      service: kind === 'generic' ? { kind, serviceName } : { kind, accountName, state,
        ...(zoneId === '__create__' ? { createZone: true } : zoneId ? { zoneId } : {}) } }
    try {
      const updated = savePrivateEndpoint(topology, input)
      if (!commit((next) => {
        if (JSON.stringify(next) !== baseline) throw new Error(l('The topology changed outside this dialog. Reopen it before saving.', 'トポロジが外部で変更されました。保存前にダイアログを開き直してください。'))
        Object.assign(next, updated)
      })) {
        setError(l('Private endpoint changes could not be saved.', 'プライベート エンドポイントの変更を保存できませんでした。'))
        return
      }
      onClose()
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
  }
  return <dialog ref={dialog} className="object-dialog private-dns-dialog" data-testid="private-endpoint-dialog"
    aria-label={editing ? l('Edit private endpoint', 'プライベート エンドポイントを編集') : l('Add private endpoint', 'プライベート エンドポイントを追加')}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <div className="row dialog-heading"><h2>{editing ? l('Edit private endpoint', 'プライベート エンドポイントを編集') : l('Add private endpoint', 'プライベート エンドポイントを追加')}</h2>
      <button type="button" onClick={close}>{l('Cancel', 'キャンセル')}</button></div>
    <p>{l('Choose a target service explicitly. Only Azure Storage Blob has integrated DNS identity authoring.',
      '対象サービスを明示的に選択してください。DNS 情報の統合設定は Azure Storage Blob のみ対応しています。')}</p>
    {error && <p role="alert">{error}</p>}
    {discard && <div role="alert"><p>{l('Discard private endpoint changes?', 'プライベート エンドポイントの変更を破棄しますか？')}</p>
      <button type="button" onClick={() => setDiscard(false)}>{l('Keep editing', '編集を続ける')}</button>
      <button type="button" onClick={onClose}>{l('Discard changes', '変更を破棄')}</button></div>}
    <form onSubmit={(event) => { event.preventDefault(); save() }}>
      <div className="dns-fields">
        <label>{l('VNet', 'VNet')}<select required disabled={editing} value={vnetId} onChange={(event) => { setVnetId(event.target.value); setSubnetId('') }}>
          <option value="">{l('Choose a VNet', 'VNet を選択')}</option>
          {topology.vnets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
        <label>{l('Subnet', 'サブネット')}<select required disabled={editing} value={subnetId} onChange={(event) => setSubnetId(event.target.value)}>
          <option value="">{l('Choose a subnet', 'サブネットを選択')}</option>
          {vnet?.subnets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.prefix})</option>)}
        </select></label>
        <label>{l('Private endpoint name', 'プライベート エンドポイント名')}<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>{l('Private IPv4 address', 'プライベート IPv4 アドレス')}<input required value={ipAddress} onChange={(event) => setIpAddress(event.target.value)} /></label>
        <label>{l('Target service', '対象サービス')}<select value={kind} onChange={(event) => setKind(event.target.value === 'blob' ? 'blob' : 'generic')}>
          <option value="generic">{l('Generic / unknown', '汎用 / 不明')}</option><option value="blob">Azure Storage Blob</option>
        </select></label>
        {kind === 'generic' ? <label>{l('Service label (optional)', 'サービス ラベル (省略可)')}<input value={serviceName} onChange={(event) => setServiceName(event.target.value)} /></label> : <>
          <label>{l('Storage account name', 'ストレージ アカウント名')}<input required minLength={3} maxLength={24} pattern="[a-z0-9]{3,24}" value={accountName} onChange={(event) => setAccountName(event.target.value)} /></label>
          <label>{l('Private endpoint completion', 'プライベート エンドポイントの完了状態')}<select value={state} onChange={(event) => setState(event.target.value === 'unknown' ? 'unknown' : 'completed')}>
            <option value="completed">{l('Completed', '完了')}</option><option value="unknown">{l('Unknown', '不明')}</option>
          </select></label>
          <label>{l('Private DNS zone group', 'プライベート DNS ゾーン グループ')}<select value={zoneId} onChange={(event) => setZoneId(event.target.value)}>
            <option value="">{l('None', 'なし')}</option>
            {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} ({zone.id})</option>)}
            {!zones.length && <option value="__create__">{l('Create Blob private zone', 'Blob プライベート ゾーンを作成')}</option>}
          </select></label>
        </>}
      </div>
      <p>{l('Zone groups generate managed A records from this endpoint IP. They do not create VNet links or change client DNS settings. Configure those explicitly in DNS resources.',
        'ゾーン グループはこのエンドポイントの IP から管理対象 A レコードを生成します。VNet リンクやクライアント DNS 設定は変更しません。DNS リソースで明示的に設定してください。')}</p>
      {identity && kind === 'generic' && <p role="status">{l('Saving as generic removes the Blob DNS identity for this endpoint, but keeps private zones and VNet links.',
        '汎用として保存すると、このエンドポイントの Blob DNS 情報を削除します。プライベート ゾーンと VNet リンクは保持します。')}</p>}
      <button type="submit">{editing ? l('Save private endpoint', 'プライベート エンドポイントを保存') : l('Create private endpoint', 'プライベート エンドポイントを作成')}</button>
    </form>
  </dialog>
}
