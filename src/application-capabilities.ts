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
  inspectedFirewallFrontend: {
    request: 'HTTP workload client, explicit original serviceId/frontendId/sourcePort, HTTPS 443 and shared declared Host/SNI/listener hostname; HTTPS 443 workload backend.',
    binding: 'Canonical DNS backend {kind:application-frontend,serviceId,frontendId}, original private HTTP AppGW only; no standalone Firewall frontend forwarding.',
    policy: 'Native interception at the original attached Firewall; policy-derived Premium SKU, TLS enabled, selected exact HTTPS application allow with terminateTls true, TI/IDPS off.',
    connections: ['client-to-proxy', 'firewall-to-gateway', 'proxy-to-backend'],
    tlsInspection: 'declared-not-executed',
    limits: 'Independent routing/filtering and every bounded Firewall-subnet instance reply are required. No certificate/trust imports, real TLS, security verdicts or full header-chain claims.',
  },
  firewallUpstreams: {
    endpoints: ['original-workload', 'declared-external-ipv4', 'original-site-ipv4'],
    clients: ['original-workload'],
    publicEgress: 'Direct original Firewall with one known Standard static data-path public IP from its complete attached canonical policy. Conditional upstream response mapping only, not Internet return-route or service-availability evidence.',
    hybrid: 'Original site through one classical VPN or ExpressRoute gateway corridor; independent native replies cover every usable AzureFirewallSubnet instance address within /24-/26.',
    dns: 'Explicit canonical hostname-to-endpoint bindings only; no inferred DNS proxy answers.',
    excluded: ['NAT Gateway public proxy egress', 'multiple public-IP pools', 'forced-tunnel Internet', 'vWAN', 'VPN NAT', 'site transit',
      'extra appliances', 'Private Link', 'public/site Application Gateway composition', 'remote filtering or live TLS/session verification'],
  },
  firewallControlAssessment: {
    requestKind: 'firewall-proxy',
    evidence: 'Optional exact request-bound scenario-assumption controlEvidence; at most one exact TI indicator and one resolved IDPS signature event.',
    result: 'Optional firewallControls sidecar. Configuration and conditional disabled/alert/deny actions are independent of forwarding and availability.',
    modes: { tlsInspection: ['off', 'enabled', 'unknown'], idps: ['off', 'alert', 'deny', 'unknown'], threatIntelligence: ['off', 'alert', 'deny', 'unknown'] },
    tls: 'Premium HTTPS application-rule terminateTls declaration without CA, identity or trust imports. No inspected forwarding or HTTPS payload IDPS.',
    threatIntelligence: 'Standard/Premium, explicitly empty allowlist and supplied exact source/destination IPv4 or destination FQDN match only.',
    idps: 'Premium plaintext HTTP, explicitly empty bypass and supplied positive match/effective signature action only; no catalogue or signature execution.',
    permanentlyUnassessed: ['actual inspection', 'security verdict', 'certificate trust', 'TLS handshake', 'security effectiveness'],
  },
  limits: applicationLimits,
  privacy: 'Offline declared configuration only; no DNS queries, probes, credentials, telemetry or origin fetches.',
}
