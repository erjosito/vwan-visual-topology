import { t } from './i18n'
import { erRouteLearningHelp, erRouteTaggingHelp } from './er-route-learning'
import type { ErGatewayRouteLearning, ErHubRouteLearning } from './er-route-learning'
import { registerJapaneseMessages } from './messages'

registerJapaneseMessages({
  'ExpressRoute route learning': 'ExpressRoute の経路学習',
  'Allow traffic from remote virtual networks': 'リモート仮想ネットワークからのトラフィックを許可',
  'Allow traffic from remote Virtual WAN network': 'リモート Virtual WAN ネットワークからのトラフィックを許可',
  'Allow traffic from non Virtual WAN networks': 'Virtual WAN 以外のネットワークからのトラフィックを許可',
  'Advanced simulation evidence': '高度なシミュレーション エビデンス',
  'Source hub route-map upgrade status': '送信元ハブのルート マップ アップグレード状態',
  'Simulation evidence only, not an Azure configuration control or an editable BGP community. Do not infer this status from current route-map assignments.': 'シミュレーション用のエビデンスであり、Azure の構成設定や編集可能な BGP コミュニティではありません。現在のルート マップ割り当てから状態を推測しないでください。',
  'Unknown (not captured)': '不明 (未取得)',
  'Legacy: enabled': '従来の設定: 有効',
  'Standalone VWAN mode has no standalone VNet gateways; this setting is retained for fidelity but does not filter hub-to-hub or on-premises routes.': 'スタンドアロン VWAN モードには VNet ゲートウェイがありません。この設定は保持されますが、ハブ間やオンプレミスの経路には適用されません。',
  'Not upgraded (explicit assumption)': '未アップグレード (明示的な仮定)',
  'Route-map upgrade (known filtering caveat)': 'ルート マップのアップグレード (フィルターの既知の注意事項)',
  [erRouteLearningHelp]: '受信側 ExpressRoute ゲートウェイの経路学習設定であり、パケット ACL ではありません。従来の設定で省略された場合は有効な動作を維持し、未取得の設定は不明として扱います。新規ゲートウェイの既定値は無効です。',
  [erRouteTaggingHelp]: 'アップグレード済み VWAN ハブでは、スタンドアロンのリモート VWAN フィルターが機能しない場合があります。アップグレード状態が不明な場合、フィルター動作は未評価です。Azure のトランジット制限やハブのルーティング優先順位は変更しません。',
})

export function ErGatewayLearningSettings({ value, onChange }: {
  value: ErGatewayRouteLearning & { erRouteLearningStatus?: 'captured' | 'unknown' }
  onChange: (patch: ErGatewayRouteLearning) => void
}) {
  return <fieldset>
    <legend>{t('ExpressRoute route learning')}</legend>
    {([
      ['allowRemoteVnetTraffic', 'Allow traffic from remote virtual networks'],
      ['allowVirtualWanTraffic', 'Allow traffic from remote Virtual WAN network'],
    ] as const).map(([field, label]) => <label className="aznet-checkbox-row" key={field}>
      <input type="checkbox" checked={value[field] ?? value.erRouteLearningStatus !== 'unknown'}
        onChange={(event) => onChange({ [field]: event.target.checked })} />{t(label)}
      {value[field] === undefined && <span className="muted">{t(value.erRouteLearningStatus === 'unknown'
        ? 'Unknown (not captured)' : 'Legacy: enabled')}</span>}
    </label>)}
    <p className="muted">{t(erRouteLearningHelp)}</p>
    {value.allowVirtualWanTraffic === false && <p className="muted">{t(erRouteTaggingHelp)}</p>}
  </fieldset>
}

export function ErHubLearningSettings({ value, onChange }: {
  value: ErHubRouteLearning & { erRouteLearningStatus?: 'captured' | 'unknown' }
  onChange: (patch: ErHubRouteLearning) => void
}) {
  return <fieldset>
    <legend>{t('ExpressRoute route learning')}</legend>
    <label className="aznet-checkbox-row"><input type="checkbox"
      checked={value.allowNonVirtualWanTraffic ?? value.erRouteLearningStatus !== 'unknown'}
      onChange={(event) => onChange({ allowNonVirtualWanTraffic: event.target.checked })} />
      {t('Allow traffic from non Virtual WAN networks')}
      {value.allowNonVirtualWanTraffic === undefined && <span className="muted">{t(value.erRouteLearningStatus === 'unknown'
        ? 'Unknown (not captured)' : 'Legacy: enabled')}</span>}
    </label>
    <p className="muted">{t(erRouteLearningHelp)}</p>
    <details>
      <summary>{t('Advanced simulation evidence')}</summary>
      <p className="muted">{t('Simulation evidence only, not an Azure configuration control or an editable BGP community. Do not infer this status from current route-map assignments.')}</p>
      <label className="field">{t('Source hub route-map upgrade status')}
        <select value={value.erVnetRouteTagging ?? 'unknown'} onChange={(event) => {
          const status = event.target.value
          if (status === 'legacy' || status === 'upgraded' || status === 'unknown') onChange({ erVnetRouteTagging: status })
        }}>
          <option value="unknown">{t('Unknown (not captured)')}</option>
          <option value="legacy">{t('Not upgraded (explicit assumption)')}</option>
          <option value="upgraded">{t('Route-map upgrade (known filtering caveat)')}</option>
        </select>
      </label>
      <p className="muted">{t(erRouteTaggingHelp)}</p>
    </details>
  </fieldset>
}
