import { useState } from 'react'
import { useLanguage } from '../i18n'
import './black-belt-badge.css'

export function BlackBeltBadge() {
  const language = useLanguage(), [failed, setFailed] = useState(false)
  const badge = `${import.meta.env.BASE_URL}learning/aznetsim-black-belt.png`
  return <figure className="black-belt-badge" data-testid="learning-black-belt-badge">
    <img src={badge} width={1254} height={1254} onError={() => setFailed(true)}
      alt={language === 'ja' ? 'AzNetSim ルーティングの基礎コースの黒帯達成バッジ' : 'AzNetSim Routing foundations Black Belt achievement badge'} />
    <figcaption>
      <p>{language === 'ja'
        ? '黒帯の達成をシェアしましょう。これは自己申告の学習記録であり、公式の認定資格ではありません。'
        : 'Share your Black Belt achievement. This is a self-reported learning milestone, not an official certification.'}</p>
      {failed ? <p role="alert">{language === 'ja' ? 'バッジを読み込めませんでした。再読み込みして再試行してください。' : 'The badge could not load. Reload to try again.'}</p>
        : <a href={badge} download="aznetsim-black-belt.png">{language === 'ja' ? 'バッジをダウンロード（PNG）' : 'Download badge (PNG)'}</a>}
      <p>{language === 'ja' ? '画像をダウンロードして、SNS の投稿に添付できます。' : 'Download the image and attach it to your social media post.'}</p>
    </figcaption>
  </figure>
}
