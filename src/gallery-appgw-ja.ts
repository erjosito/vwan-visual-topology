const guide = 'Inspect application flow with HTTP request matching: appgw, external client 198.51.100.10, frontend public, direct ingress, HTTPS app.example.test:443, path /, source port 49152.'
const guideJa = 'アプリケーション フローの HTTP 要求照合で、appgw、外部クライアント 198.51.100.10、フロントエンド public、直接受信、HTTPS app.example.test:443、パス /、送信元ポート 49152 を指定します。'
const deny = 'Change AllowHttpsFromAppGwSubnet in Web server ingress to deny, inspect again, then restore allow.'

export const appgwGalleryJa: Record<string, string> = {
  'Application Gateway': 'Application Gateway',
  'Basic Application Gateway': '基本的な Application Gateway',
  'Application Gateway in parallel with Azure Firewall': 'Application Gateway と Azure Firewall の並列配置',
  'Application Gateway in front of Azure Firewall': 'Azure Firewall の前段に Application Gateway を配置',
  'Azure Firewall and Application Gateway for virtual networks': '仮想ネットワークの Azure Firewall と Application Gateway',
  'Public HTTPS terminates at AppGW, which opens a separate HTTPS connection to the web server.': '公開 HTTPS を AppGW で終端し、Web サーバーへ独立した HTTPS 接続を開始します。',
  'Inbound HTTPS bypasses Firewall; the workload default UDR sends independently initiated Internet traffic through Firewall.': '受信 HTTPS は Firewall を経由せず、ワークロードの既定 UDR は独立して開始したインターネット通信を Firewall に転送します。',
  'Specific UDRs send the AppGW backend connection and its return through Firewall network rules without changing its source.': '個別の UDR により、AppGW とバックエンド間の接続を双方向とも Firewall のネットワーク ルールに誘導し、送信元を保持します。',
  'Declared configuration only. WAF is disabled. Live health, TLS handshakes, certificate trust, IDPS and application availability are not assessed. Egress checks show route selection, not delivery.': '宣言された構成のみを対象とし、WAF は無効です。実際の正常性、TLS ハンドシェイク、証明書の信頼、IDPS、アプリケーションの可用性は未評価です。送信の確認はルート選択であり、到達性ではありません。',
  'Real deployments must configure trust for the certificate chain presented by an inspecting Firewall, including on AppGW when it is the TLS client. This simulator requires no CA or trusted-root import.': '実環境では、検査を行う Firewall が提示する証明書チェーンの信頼を構成する必要があります。AppGW が TLS クライアントの場合も同様です。このシミュレーターでは CA や信頼されたルートのインポートは不要です。',
  'Single-VNet adaptations of the Architecture Center AppGW designs, with an owned web VM and explicit NSG and Firewall Policy. Documentation public IPs and declared healthy backends are illustrative, not live Azure evidence.': 'Architecture Center の AppGW 設計を単一 VNet に適用し、Web VM と明示的な NSG、Firewall Policy を構成した例です。ドキュメント用公開 IP と宣言されたバックエンド正常性は例示であり、実際の Azure の証跡ではありません。',
  'Compare AppGW placement, separate proxy connections, source addresses and independent returns.': 'AppGW の配置、独立したプロキシ接続、送信元アドレス、各復路を比較します。',
  'Application Gateway v2, UDRs, NSGs and Azure Firewall Policy.': 'Application Gateway v2、UDR、NSG、Azure Firewall Policy。',
  'HTTP reverse proxy': 'HTTP リバース プロキシ',
  'HTTP request matching': 'HTTP 要求照合',
  'Independent return paths': '独立した復路',
  'X-Forwarded-For': 'X-Forwarded-For',
  'Two connections qualify with independent returns and no Firewall. Backend source is 192.168.200.7; X-Forwarded-For is 198.51.100.10. Denying the backend NSG rule violates configuration.': '2 つの接続と独立した復路は Firewall なしで構成条件を満たします。バックエンドの送信元は 192.168.200.7、X-Forwarded-For は 198.51.100.10 です。バックエンドの NSG ルールを拒否にすると構成条件に違反します。',
  'Both inbound connections and their returns bypass Firewall. Web egress selects 0.0.0.0/0 via 192.168.100.4. Denying the backend NSG rule violates configuration.': '受信の両接続と復路は Firewall を経由しません。Web の送信は 192.168.100.4 経由の 0.0.0.0/0 を選択します。バックエンドの NSG ルールを拒否にすると構成条件に違反します。',
  'The backend connection traverses Firewall in both directions, preserving AppGW source 192.168.200.7 and X-Forwarded-For 198.51.100.10. Disabling only appgw-return violates configuration.': 'バックエンド接続は双方向とも Firewall を経由し、AppGW の送信元 192.168.200.7 と X-Forwarded-For 198.51.100.10 を保持します。appgw-return のみを無効にすると構成条件に違反します。',
  [`${guide} ${deny}`]: `${guideJa} Web server ingress の AllowHttpsFromAppGwSubnet を deny に変更して再検査し、allow に戻します。`,
  [`${guide} Disable AppGW return via Firewall in Web return and egress, inspect again, then restore the route.`]: `${guideJa} Web return and egress の AppGW return via Firewall を無効にして再検査し、ルートを復元します。`,
}
