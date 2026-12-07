import { t } from '../i18n'
import { registerJapaneseMessages } from '../messages'
import type { AzVnetGateway } from './model'

registerJapaneseMessages({
  'ExpressRoute public IP SKU (explicit capability)': 'ExpressRoute パブリック IP SKU (明示的な機能)',
  'ErGwScale requires IPv4 GatewaySubnet /26 or shorter and Standard public IP. IPsec over ExpressRoute is unsupported; independent Internet VPN backup is separate. FastPath and autoscaling capacity are not simulated.': 'ErGwScale には IPv4 GatewaySubnet /26 以下のプレフィックス長と Standard パブリック IP が必要です。ExpressRoute 上の IPsec は非対応です。独立したインターネット VPN バックアップとは別です。FastPath と自動スケール容量はシミュレーションしません。',
  'Unknown (not captured)': '不明 (未取得)',
})

export default function ScalableGatewaySettings({ gateway, onChange }: {
  gateway: AzVnetGateway
  onChange: (configuration: Pick<AzVnetGateway, 'publicIpSku'>) => void
}) {
  return <>
    <label className="field"><span>{t('ExpressRoute public IP SKU (explicit capability)')}</span>
      <select value={gateway.publicIpSku ?? ''} aria-invalid={gateway.publicIpSku === 'Basic'}
        onChange={(event) => onChange({ publicIpSku: event.target.value as AzVnetGateway['publicIpSku'] || undefined })}>
        <option value="">{t('Unknown (not captured)')}</option>
        <option value="Standard">Standard</option>
        <option value="Basic">Basic</option>
      </select>
    </label>
    <p role="status">{t('ErGwScale requires IPv4 GatewaySubnet /26 or shorter and Standard public IP. IPsec over ExpressRoute is unsupported; independent Internet VPN backup is separate. FastPath and autoscaling capacity are not simulated.')}</p>
  </>
}
