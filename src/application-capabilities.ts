import { applicationLimits } from './application-inventory'
import { httpPathLimits } from './application-http-path'

export const applicationCapabilities = {
  inventoryVersion: 1,
  requestVersion: 1,
  minimumContractVersion: 2,
  operations: ['application'],
  providers: ['application-gateway-tcp', 'azure-firewall-explicit-proxy', 'azure-firewall-application-proxy', 'application-gateway-http', 'application-gateway-firewall-composition'] as string[],
  scope: 'Native v2 Application Gateway private TCP, Standard_v2/WAF_v2 HTTP(S) with explicit public/private frontend and provisioned deployment capability, and original Standard/Premium Firewall proxies. HTTP permits a default original private workload backend and optional ordered path-map pool selection, with at most one Firewall network/application-rule or public-DNAT stage on one selected leg. Native routes, NSGs, declared policy/NAT and independent returns qualify each separate connection; X-Forwarded-For is metadata, not transport identity. Generic HTTP/DNS, rewrites, redirects, WAF threat inspection, real TLS, inherited policy, arbitrary router chains and Private Link composition remain unavailable.',
  httpPathRouting: { matching: 'case-insensitive-first-listed', patterns: 'literal-or-terminal-star-ascii', default: 'existing-original-backend',
    requestRulePrioritySortsPaths: false, normalization: 'not-assessed', limits: httpPathLimits },
  limits: applicationLimits,
  privacy: 'Offline declared configuration only; no DNS queries, probes, credentials, telemetry or origin fetches.',
}
