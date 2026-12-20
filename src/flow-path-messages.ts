import { registerJapaneseMessages } from './messages'

// Imported only by the lazy Path presentation, not by routing or startup modules.
registerJapaneseMessages({
  'Path': 'パス',
  'Hop evidence': 'ホップの根拠',
  'Before': '変更前',
  'After': '変更後',
  'Unknown (null)': '不明 (null)',
  'Model / input; not observed': 'モデル / 入力値（実測ではありません）',
  'Model / representative values; not observed': 'モデル / 代表値（実測ではありません）',
  'Range / unknown takes precedence over illustrative values.': '範囲 / 不明の情報を例示値より優先しています。',
  'Hypothetical host input; no observed host or NIC is implied.': '仮想ホストの入力値です。実測ホストや NIC の存在を意味しません。',
  'QUERY source context': 'クエリの送信元コンテキスト',
  'QUERY lookup destination': 'クエリの検索先',
  'Input query context; not a packet tuple or observed traffic.': '入力クエリのコンテキストです。パケットタプルや実測トラフィックではありません。',
  'Route query only. Ports, NSGs, translation and application delivery are not assessed.': '経路クエリのみです。ポート、NSG、変換、アプリケーション配信は評価されません。',
  'Translation unassessed; route lookup does not establish a packet tuple.': '変換は未評価です。経路検索ではパケットタプルは確定しません。',
  'Source context not supplied': '送信元コンテキスト未指定',
  'Destination context not supplied': '宛先コンテキスト未指定',
  'Representative query address': '代表的なクエリアドレス',
  'Conditional response path': '条件付き応答パス',
  'NSG checks': 'NSG チェック',
  'Original resource ID': '元のリソース ID',
  'Only the first {0} alternatives are displayed.': '最初の {0} 個の代替経路のみを表示しています。',
  'Unknown range': '範囲不明',
  'Packet and routing evidence do not establish application proxy connections.': 'パケットと経路の根拠からアプリケーションのプロキシ接続は確定できません。',
})
