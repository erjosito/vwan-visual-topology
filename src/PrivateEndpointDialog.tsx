import { useEffect, useMemo, useRef, useState } from 'react'
import type { AzNetTopology } from './azure-net/model'
import { blobPrivateZone } from './dns-workspace-admission'
import { nextSubnetAddress } from './azure-net/subnet-allocation'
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
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const [baseline] = useState(() => JSON.stringify(topology))
  const initialVnet = topology.vnets.find((entry) => entry.id === initialTarget?.vnetId)
  const initialSubnet = initialVnet?.subnets.find((entry) => entry.id === initialTarget?.subnetId)
  const editingId = initialTarget?.privateEndpointId
  const endpoint = initialSubnet?.privateEndpoints?.find((entry) => entry.id === editingId)
  const identity = topology.application?.privateDns?.resources.find((entry) => entry.kind === 'blob' && entry.privateEndpointId === endpoint?.id)
  const [vnetId, setVnetId] = useState(initialVnet?.id ?? '')
  const [subnetId, setSubnetId] = useState(initialSubnet?.id ?? '')
  const [name, setName] = useState(endpoint?.name ?? '')
  const [addressOverride, setAddressOverride] = useState<string | null>(endpoint?.ipAddress ?? null)
  const [kind, setKind] = useState<'generic' | 'blob'>(identity?.kind === 'blob' ? 'blob' : 'generic')
  const [serviceName, setServiceName] = useState(endpoint?.serviceName ?? '')
  const [accountName, setAccountName] = useState(identity?.kind === 'blob' ? identity.accountName : '')
  const [state, setState] = useState<'completed' | 'unknown'>(identity?.kind === 'blob' ? identity.state : 'completed')
  const [zoneId, setZoneId] = useState(identity?.kind === 'blob' ? identity.zoneId ?? '' : '')
  const [linkVnetIds, setLinkVnetIds] = useState<string[]>([])
  const [review, setReview] = useState<{ signature: string; updated: AzNetTopology }>()
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const vnet = topology.vnets.find((entry) => entry.id === vnetId)
  const subnet = vnet?.subnets.find((entry) => entry.id === subnetId)
  const { ipAddress, allocationError } = useMemo(() => {
    if (addressOverride !== null || !vnet || !subnet) return { ipAddress: addressOverride ?? '', allocationError: '' }
    try {
      return { ipAddress: nextSubnetAddress(topology, vnet, subnet.prefix), allocationError: '' }
    } catch (error) {
      return { ipAddress: '', allocationError: error instanceof Error ? error.message : String(error) }
    }
  }, [addressOverride, topology, vnet, subnet])
  const signature = JSON.stringify([vnetId, subnetId, name, ipAddress, kind, serviceName, accountName, state, zoneId, linkVnetIds])
  const [initialSignature] = useState(signature)
  const dirty = signature !== initialSignature
  useWorkspaceConfigurationPending(dirty)
  const zones = topology.application?.privateDns?.configuration.zones.filter((zone) => zone.name === blobPrivateZone) ?? []
  const reviewed = review?.signature === signature ? review.updated : undefined
  useEffect(() => {
    if (reviewed) reviewHeading.current?.focus()
  }, [reviewed])
  const reviewedEndpoint = reviewed?.vnets.find((entry) => entry.id === vnetId)?.subnets.find((entry) => entry.id === subnetId)?.privateEndpoints
    ?.find((entry, index, entries) => editingId ? entry.id === editingId : index === entries.length - 1)
  const reviewedResource = reviewed?.application?.privateDns?.resources.find((entry) => entry.kind === 'blob' && entry.privateEndpointId === reviewedEndpoint?.id)
  const reviewedZone = reviewedResource?.kind === 'blob'
    ? reviewed?.application?.privateDns?.configuration.zones.find((entry) => entry.id === reviewedResource.zoneId) : undefined
  const existingLinks = topology.application?.privateDns?.configuration.links.filter((link) => link.zoneId === zoneId) ?? []
  const newLinks = reviewed?.application?.privateDns?.configuration.links.filter((link) =>
    !topology.application?.privateDns?.configuration.links.some((existing) => existing.id === link.id)) ?? []
  useEffect(() => {
    const previous = returnFocus ?? document.activeElement, element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected && 'focus' in previous) previous.focus({ preventScroll: true })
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
        ...(zoneId === '__create__' ? { createZone: true } : zoneId ? { zoneId } : {}), linkVnetIds: zoneId ? linkVnetIds : [] } }
    try {
      const updated = reviewed ?? savePrivateEndpoint(topology, input)
      if (kind === 'blob' && !reviewed) {
        setReview({ signature, updated }); setError('')
        return
      }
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
  return <dialog ref={dialog} className="object-dialog private-dns-dialog private-endpoint-dialog" data-testid="private-endpoint-dialog"
    aria-label={editing ? l('Edit private endpoint', 'プライベート エンドポイントを編集') : l('Add private endpoint', 'プライベート エンドポイントを追加')}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <div className="row dialog-heading"><h2>{editing ? l('Edit private endpoint', 'プライベート エンドポイントを編集') : l('Add private endpoint', 'プライベート エンドポイントを追加')}</h2>
      <button type="button" onClick={close}>{l('Cancel', 'キャンセル')}</button></div>
    <p className="pe-save-guidance">{kind === 'blob'
      ? l('Review the endpoint and DNS changes, then choose Save and close. Nothing is saved during review.',
        'エンドポイントと DNS の変更を確認してから「保存して閉じる」を選択してください。確認中は保存されません。')
      : l('Choose Save and close to create or update this endpoint. Cancel discards unsaved changes.',
        '「保存して閉じる」でエンドポイントを作成または更新します。キャンセルすると未保存の変更を破棄します。')}</p>
    {(error || allocationError) && <p role="alert">{error || allocationError}</p>}
    {discard && <div role="alert"><p>{l('Discard private endpoint changes?', 'プライベート エンドポイントの変更を破棄しますか？')}</p>
      <button type="button" onClick={() => setDiscard(false)}>{l('Keep editing', '編集を続ける')}</button>
      <button type="button" onClick={onClose}>{l('Discard changes', '変更を破棄')}</button></div>}
    <form onSubmit={(event) => { event.preventDefault(); save() }}>
      <div className="pe-form-content">
      <p>{l('Choose a target service explicitly. Only Azure Storage Blob has integrated DNS identity authoring.',
        '対象サービスを明示的に選択してください。DNS 情報の統合設定は Azure Storage Blob のみ対応しています。')}</p>
      <div className="dns-fields">
        <label>{l('VNet', 'VNet')}<select aria-label="VNet" required disabled={editing} value={vnetId} onChange={(event) => { setVnetId(event.target.value); setSubnetId(''); setAddressOverride(null); setError('') }}>
          <option value="">{l('Choose a VNet', 'VNet を選択')}</option>
          {topology.vnets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
        <label>{l('Subnet', 'サブネット')}<select aria-label={l('Subnet', 'サブネット')} required disabled={editing} value={subnetId} onChange={(event) => { setSubnetId(event.target.value); setAddressOverride(null); setError('') }}>
          <option value="">{l('Choose a subnet', 'サブネットを選択')}</option>
          {vnet?.subnets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.prefix})</option>)}
        </select></label>
        <label>{l('Private endpoint name', 'プライベート エンドポイント名')}<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>{l('Private IPv4 address', 'プライベート IPv4 アドレス')}<input required value={ipAddress} onChange={(event) => setAddressOverride(event.target.value)} /></label>
        <label>{l('Target service', '対象サービス')}<select aria-label={l('Target service', '対象サービス')} value={kind} onChange={(event) => setKind(event.target.value === 'blob' ? 'blob' : 'generic')}>
          <option value="generic">{l('Generic / unknown', '汎用 / 不明')}</option><option value="blob">Azure Storage Blob</option>
        </select></label>
        {kind === 'generic' ? <label>{l('Service label (optional)', 'サービス ラベル (省略可)')}<input value={serviceName} onChange={(event) => setServiceName(event.target.value)} /></label> : <>
          <label>{l('Storage account name', 'ストレージ アカウント名')}<input required minLength={3} maxLength={24} pattern="[a-z0-9]{3,24}" value={accountName} onChange={(event) => setAccountName(event.target.value)} /></label>
          <label>{l('Private endpoint completion', 'プライベート エンドポイントの完了状態')}<select aria-label={l('Private endpoint completion', 'プライベート エンドポイントの完了状態')} value={state} onChange={(event) => setState(event.target.value === 'unknown' ? 'unknown' : 'completed')}>
            <option value="completed">{l('Completed', '完了')}</option><option value="unknown">{l('Unknown', '不明')}</option>
          </select></label>
          <label>{l('Private DNS zone group', 'プライベート DNS ゾーン グループ')}<select aria-label={l('Private DNS zone group', 'プライベート DNS ゾーン グループ')} value={zoneId} onChange={(event) => { setZoneId(event.target.value); setLinkVnetIds([]) }}>
            <option value="">{l('None', 'なし')}</option>
            {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name} ({zone.id})</option>)}
            {!zones.length && <option value="__create__">{l('Create Blob private zone', 'Blob プライベート ゾーンを作成')}</option>}
          </select></label>
        </>}
      </div>
      <p>{l('New endpoints default to the first available address in the modeled subnet, skipping the first four addresses, the last address and modeled resource IPs. For example, 10.2.2.0/26 starts at 10.2.2.4. You can overwrite it; changing the subnet selects a new default. Live Azure availability is not checked.',
        '新しいエンドポイントには、サブネットの先頭 4 個と最後のアドレス、およびモデル内の使用済み IP を除外して、最初の使用可能なアドレスを自動入力します。例: 10.2.2.0/26 は 10.2.2.4 から開始します。変更も可能です。サブネットを変更すると新しい既定値を選択します。Azure 上の空き状況は確認しません。')}</p>
      {kind === 'blob' && zoneId && <fieldset><legend>{l('Private DNS VNet links', 'プライベート DNS VNet リンク')}</legend>
        <p>{l('Select VNets to link to this private zone. Existing links are retained with their current settings.',
          'このプライベート ゾーンにリンクする VNet を選択してください。既存のリンクと設定は保持されます。')}</p>
        {topology.vnets.map((entry) => {
          const existing = existingLinks.find((link) => link.owner.kind === 'vnet' && link.owner.id === entry.id)
          const label = l(`Link VNet ${entry.name}`, `VNet ${entry.name} をリンク`)
            + (existing ? l(` (existing: ${existing.state})`, ` (既存: ${existing.state})`) : '')
          return <div key={entry.id} className="dns-entry"><label><input type="checkbox"
            aria-label={label}
            checked={!!existing || linkVnetIds.includes(entry.id)} disabled={!!existing}
            onChange={(event) => setLinkVnetIds(event.target.checked ? [...linkVnetIds, entry.id] : linkVnetIds.filter((id) => id !== entry.id))} />
            {label}</label></div>
        })}
      </fieldset>}
      <p>{l('Zone groups generate managed A records from this endpoint IP. Only reviewed VNet links are added. Client DNS settings and autoregistration are not changed; manage them in DNS resources. This models a design, not Azure provisioning or verified reachability.',
        'ゾーン グループはこのエンドポイントの IP から管理対象 A レコードを生成します。確認した VNet リンクのみを追加します。クライアント DNS 設定と自動登録は変更しません。DNS リソースで管理してください。これは設計モデルであり、Azure へのデプロイや到達性の検証ではありません。')}</p>
      {reviewed && <section aria-label={l('Review private endpoint', 'プライベート エンドポイントの確認')} data-testid="private-endpoint-review">
        <h3 ref={reviewHeading} tabIndex={-1}>{l('Review changes', '変更内容を確認')}</h3>
        <dl>
          <dt>{l('Private endpoint', 'プライベート エンドポイント')}</dt><dd>{name} / {ipAddress} / {vnet?.name} / {vnet?.subnets.find((entry) => entry.id === subnetId)?.name}</dd>
          <dt>{l('Blob DNS identity', 'Blob DNS 情報')}</dt><dd>{accountName}.blob.core.windows.net ({state})</dd>
          <dt>{l('Private DNS zone group', 'プライベート DNS ゾーン グループ')}</dt><dd>{reviewedZone?.name ?? l('None', 'なし')}</dd>
          <dt>{l('New private zone', '新しいプライベート ゾーン')}</dt><dd>{reviewedZone && !topology.application?.privateDns?.configuration.zones.some((zone) => zone.id === reviewedZone.id) ? reviewedZone.name : l('None', 'なし')}</dd>
          <dt>{l('New VNet links', '新しい VNet リンク')}</dt><dd>{newLinks.map((link) => topology.vnets.find((entry) => entry.id === link.owner.id)?.name).join(', ') || l('None', 'なし')}</dd>
          <dt>{l('Existing links retained', '保持する既存リンク')}</dt><dd>{existingLinks.map((link) => `${topology.vnets.find((entry) => entry.id === link.owner.id)?.name} (${link.state})`).join(', ') || l('None', 'なし')}</dd>
        </dl>
        <p>{l('Nothing has been saved yet. Confirm to save the endpoint, DNS identity, zone group and selected new zone/links together.',
          'まだ保存されていません。確認すると、エンドポイント、DNS 情報、ゾーン グループ、選択した新しいゾーンとリンクを一度に保存します。')}</p>
        <button type="button" onClick={() => setReview(undefined)}>{l('Back to configuration', '設定に戻る')}</button>
      </section>}
      {identity && kind === 'generic' && <p role="status">{l('Saving as generic removes the Blob DNS identity for this endpoint, but keeps private zones and VNet links.',
        '汎用として保存すると、このエンドポイントの Blob DNS 情報を削除します。プライベート ゾーンと VNet リンクは保持します。')}</p>}
      </div>
      <div className="pe-form-actions">
        <span>{kind === 'blob' ? reviewed ? l('Step 2 of 2: Save changes', 'ステップ 2/2: 変更を保存')
          : l('Step 1 of 2: Configure', 'ステップ 1/2: 設定') : l('Save this endpoint and close the form.', 'エンドポイントを保存してフォームを閉じます。')}</span>
        <button type="submit">{kind === 'blob' && !reviewed ? l('Next: Review and save', '次へ: 確認して保存')
          : l('Save and close', '保存して閉じる')}</button>
      </div>
    </form>
  </dialog>
}
