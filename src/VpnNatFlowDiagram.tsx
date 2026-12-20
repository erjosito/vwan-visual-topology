import { t } from './i18n'
import type { AzVpnConnection } from './azure-net/model'
import type { FiveTuple } from './packet-flow'
import type { VpnNatPacketRequest, VpnNatPacketResult } from './vpn-nat-packet'
import { FlowPath, FlowPathEvidence, FlowPathHop, FlowPathLane, pathHopLimit } from './FlowPath'
import './vpn-nat-messages-ja'

function vpnNatTupleText(tuple: FiveTuple, connection: AzVpnConnection, result: VpnNatPacketResult, reply = false) {
  const dynamic = result.forward.steps.find((step) => connection.nat?.rules.some((rule) =>
    rule.id === step.entity.id && rule.type === 'Dynamic') && step.after
    && (reply ? tuple.destinationAddress === step.after.sourceAddress && tuple.destinationPort === step.after.sourcePort
      : tuple.sourceAddress === step.after.sourceAddress && tuple.sourcePort === step.after.sourcePort))
  const rule = dynamic && connection.nat?.rules.find((rule) => rule.id === dynamic.entity.id)
  const source = rule && !reply ? `${rule.externalMapping}:1-65535` : `${tuple.sourceAddress}:${tuple.sourcePort}`
  const destination = rule && reply ? `${rule.externalMapping}:1-65535` : `${tuple.destinationAddress}:${tuple.destinationPort}`
  return `${source} → ${destination} (${tuple.protocol.toUpperCase()})`
}

export function VpnNatFlowDiagram({ connection, request, result, originalSource, originalTarget }: {
  connection: AzVpnConnection; request: VpnNatPacketRequest; result: VpnNatPacketResult; originalSource?: string; originalTarget?: string
}) {
  return <section className="packet-visual" data-testid="vpn-nat-packet-result" aria-label={t('VPN NAT packet assessment')}>
    <p>{t('VPN routing and translation only; security and application delivery are not assessed.')}</p>
    <p>{t('Original VPN connection')}: <code>{request.connectionId}</code> · {connection.name}</p>
    <p>{t('Original VPN gateway')}: <code>{connection.targetKind} / {connection.targetId}</code></p>
    <p>{t('VPN initiation direction')}: {t(request.direction === 'ingress' ? 'Branch to Azure' : 'Azure to branch')}</p>
    <p>{t('Original request tuple')}: <code>{request.tuple.sourceAddress}:{request.tuple.sourcePort} → {request.tuple.destinationAddress}:{request.tuple.destinationPort} ({request.tuple.protocol.toUpperCase()})</code></p>
    {originalSource && <p>{t('Original source endpoint')}: <code>{originalSource}</code></p>}
    {originalTarget && <p>{t('Original destination endpoint')}: <code>{originalTarget}</code></p>}
    <p>{t('Model / input; not observed')}</p>
    <p>{t('Translation')}: {t(result.translation)}</p>
    <FlowPath>{[result.forward, result.reply].map((leg) => <FlowPathLane key={leg.direction}
      title={`${t(leg.direction === 'forward' ? 'Forward VPN routing' : 'Conditional VPN reply')}: `}
      outcome={leg.routing} testId={`vpn-nat-${leg.direction}`}>
      {leg.session && <p>{t('Conditional VPN reply is paired with this request, not an independent reverse initiation.')}</p>}
      {leg.tuple && <p>{t('Model / input; not observed')}: <code>{vpnNatTupleText(leg.tuple, connection, result, leg.direction === 'reply')}</code></p>}
      <ol className="packet-hop-chain">{leg.steps.slice(0, pathHopLimit).map((step, index) => {
        const rule = connection.nat?.rules.find((rule) => rule.id === step.entity.id)
        return <FlowPathHop key={index} index={index} identity={{ kind: connection.targetKind, id: connection.targetId, name: rule?.name ?? step.entity.id }}>
          <p><code>{rule?.mode} {rule?.type}: {rule?.internalMapping} ↔ {rule?.externalMapping}</code></p>
          <p>{t(leg.direction === 'reply' ? 'Paired reverse mapping; no separate DNAT rule.'
            : rule?.type === 'Dynamic' ? 'Illustrative dynamic source allocation; internal-side initiation only.'
              : 'Static 1:1 address offset mapping; either side may initiate.')}</p>
          <p>{t('Before')}: <code>{vpnNatTupleText(step.before, connection, result, leg.direction === 'reply')}</code></p>
          <p>{t('After')}: {step.after ? <code>{vpnNatTupleText(step.after, connection, result, leg.direction === 'reply')}</code> : t('Post-boundary tuple unknown')}</p>
          {rule?.type === 'Dynamic' && <p>{t('Dynamic mapping range and unknown port; the illustrative binding is not an observed allocation.')}</p>}
          <FlowPathEvidence>
            <p>{t('Original resource ID')}: <code>{step.entity.id}</code></p>
            <p>{t('Original VPN connection')}: <code>{step.edgeId}</code></p>
            <p>{t('VPN gateway instance')}: <code>{rule?.ipConfigurationId ?? t('Both instances (static only)')}</code></p>
            <p>{t(step.evidence)}</p>
          </FlowPathEvidence>
        </FlowPathHop>
      })}</ol>
      {!leg.steps.length && <p>{t('No VPN NAT mapping was assessed on this leg. Routing status alone does not prove translation.')}</p>}
      {leg.steps.length > pathHopLimit && <p>{t('Only the first 100 steps are displayed.')}</p>}
      {leg.native && !Array.isArray(leg.native) && <details><summary>{t('Native VPN forwarding evidence')}</summary>
        <p>{t('Route lookup context only; no packet tuple is inferred for native routing hops.')}</p>
        <ol>{leg.native.hops.slice(0, pathHopLimit).map((hop) => <li key={hop.index}>
          <code>{hop.nodeId} · {hop.matchedRoute?.prefix} · {hop.matchedRoute?.id}</code><p>{t(hop.detail)}</p>
        </li>)}</ol>
      </details>}
      {leg.reasons.map((reason) => <p key={reason}>{t(reason)}</p>)}
    </FlowPathLane>)}</FlowPath>
    <details><summary>{t('Assessment boundaries')}</summary>
      {result.limitations.map((limitation) => <p key={limitation}>{t(limitation)}</p>)}
    </details>
  </section>
}
