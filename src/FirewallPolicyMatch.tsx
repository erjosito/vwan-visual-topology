import { t } from './i18n'
import './firewall-policy-messages-ja'

export function FirewallPolicyMatch({ match }: { match: {
  policyId: string | null
  groupId: string | null
  collectionId: string | null
  ruleId: string | null
  ruleType: 'dnat' | 'network' | 'application' | null
  action: 'dnat' | 'allow' | 'deny' | null
} }) {
  return <section aria-label={t('Firewall policy match')} data-testid="firewall-policy-match">
    <h4>{t('Firewall policy match')}</h4>
    <p>{t('Policy ID')}: <code>{match.policyId ?? t('Not selected')}</code></p>
    <p>{t('Rule collection group ID')}: <code>{match.groupId ?? t('Not selected')}</code></p>
    <p>{t('Collection ID')}: <code>{match.collectionId ?? t('Not selected')}</code></p>
    <p>{t('Rule ID')}: <code>{match.ruleId ?? t('Not selected')}</code></p>
    <p>{t('Matched rule type and action')}: <code>{match.ruleType ?? t('Not selected')} / {match.action ?? t('Not selected')}</code></p>
  </section>
}
