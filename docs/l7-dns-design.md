# L7 and DNS modeling contract

Design follow-up for #136, grounded in the existing packet/inventory contracts.
The HTTP/DNS slices below preserve the original design direction; they are not
a current feature inventory and do not deploy resources or certify availability.

## Current implementation status

Reviewed on 2026-12-16, including bounded ordered paths and Firewall composition.
The foundation has advanced beyond identity-only inventory:

| Area | Current status |
| --- | --- |
| Private Application Gateway TCP | Implemented bounded native v2 Standard_v2/WAF_v2 passthrough with one declared instance, original workload backend, separate connections and independent replies. This is not the HTTP listener/path-routing design below. |
| Firewall explicit/intercepted application proxy | Implemented bounded native v2 Standard/Premium original policy and DNS-bound private workload. First-class reusable policies expose structured DNS proxy/SNAT and DNAT/network/application collections. Explicit HTTP/HTTPS CONNECT and intercepted HTTP/non-inspected HTTPS are distinct; DNS settings and declared bindings are not DNS execution. |
| Resource-selected private DNS | Native v1/v2 editor supports explicit zones, A/CNAME records, links, Blob service identities and bounded VM autoregistration with save/Undo. On-prem targets are catalog-only. This is separate from application requests, Traffic Manager, forwarding, live DNS and grading. See [the current DNS contract](private-dns.md). |
| Application Gateway HTTP(S) | Native v2 Standard_v2/WAF_v2, explicit public/private frontend, one exact optional host/request rule and default private workload backend, plus optional bounded ordered URL-path pool selection. Separate instance-sourced backend connection, independent replies, declared deployment/health/WAF gates. |
| Bounded AppGW / Firewall compositions | Parallel routing, one network-rule or intercepted application-rule backend stage, or public Firewall DNAT to the selected private AppGW frontend. Original policy/NAT and independent returns are required; no arbitrary chains. |
| Front Door and Traffic Manager DNS selection | Unavailable. Retained application inventory/request identities do not constitute an enabled provider. |

Use [`application-capabilities.ts`](../src/application-capabilities.ts), installed
MCP discovery and the [current platform contract](../PLATFORM.md#applicationdns-contracts-foundation-156)
for actual provider/request scope. Native configuration and bounded detail
editors exist for the implemented proxy slices, not necessarily every field.
Their implementation does not imply Azure capture/Bicep output, exercises,
live probes or end-to-end availability. See the [coverage map](capability-documentation-map.md)
for workflows and focused evidence.

<a id="implemented-foundation-156"></a>

## Implemented foundation (#156) and subsequent providers

The shared foundation is implemented as platform contract 2, optional native
`application.version: 1` identity inventory, separate HTTP/DNS requests, typed
decision/uncertainty envelopes, bounded worker execution and original-reference
VNet detail projection. Legacy contract 1 rejects application fields explicitly;
legacy documents without the extension retain their native meaning.
See [the platform contract guide](../PLATFORM.md#applicationdns-contracts-foundation-156)
and `src/application.ts` for exact admitted shapes and limits.

At introduction, the foundation had no enabled provider. Current native v2
`tcpProxy`, `httpProxy` and `firewallProxy` schemas now admit the explicitly implemented
configurations; arbitrary listeners, HTTP routing, origin groups and DNS methods
are not enabled by accepting those children. Implemented requests can assess
declared configuration and network legs, while availability remains unassessed.
Unsupported HTTP/DNS providers cannot produce a configured result. No live DNS
lookup, health check or network-leg fabrication is performed.

## Basic HTTP(S) and Firewall composition (#157, #610)

`httpProxy` is optional and separately qualified: adding HTTP request syntax or
an Application Gateway identity does not enable HTTP on a TCP-only service.
SKU (`Standard_v2`/`WAF_v2`) and provisioned deployment capability
(`traditional`/`enhanced`/`unknown`) are distinct. Enhanced includes gateways
provisioned through the legacy network-isolation feature. A private IP or current
feature registration never establishes that capability.

Declare at most one public-IP reference and one private in-subnet frontend,
one listener bound to an original frontend ID, a distinct rule/pool and priority
1-20000, one original private workload/NIC/IP backend, independent frontend and
backend HTTP(S) protocols/ports, health and provisioning. The optional exact
hostname is canonical; a basic rule forwards the whole normalized path unchanged.
`frontendId` selects exposure even for workload clients; only a single frontend
may be inferred. Workload-to-public egress/hairpin composition remains unassessed,
not silently redirected to a private frontend. Unknown allocations do not pass.

Management constraints are a separate decision from application connections.
Traditional deployments require a public frontend, an active Internet default
route and, when an NSG is declared, bounded GatewayManager TCP 65200-65535 and
Internet egress permission. Unknown service-tag/literal overlap stays unassessed;
no current Azure service-tag IP list is invented. Enhanced deployments require
the declared `Microsoft.Network/applicationGateways` subnet delegation and may
use private-only frontends, default-route overrides and deny-all outbound controls.
These are configuration constraints, not observed Azure provisioning or metrics.
WAF_v2 requires explicitly disabled/pass-through WAF for a qualified result;
unknown applicable policy gates satisfaction. HTTPS declares configuration only.

The original gateway instance sources a new backend TCP connection. Its address
is different from the frontend; ephemeral ports remain uncertain unless explicitly
supplied by the client. `result.http` retains the unchanged path, backend
protocol/port and gateway-appended X-Forwarded-For separately from native tuples.
After Firewall DNAT, that appended peer is a representative Firewall instance,
with its entire subnet uncertainty retained, not a recovered Internet identity.

For #610, at most **one original Firewall stage on one chosen leg** is qualified:

- Parallel: a backend default route to Firewall does not override its more-specific
  route to the AppGW instance. Backend egress is a separate evaluation.
- AppGW before Firewall: original network rules take precedence and require an
  explicit network-rule SNAT declaration. Actual custom private ranges replace
  defaults. Preserved-source replies must traverse that same Firewall; private
  SNAT independently qualifies every usable Firewall-instance return address
  in the bounded /24-/26 subnet. An application-rule allow instead needs the
  original host/backend DNS binding and native interception, and produces a
  third `firewall-to-backend` TCP connection. Network forwarding is never relabeled
  as application proxying.
- Firewall before AppGW: select `ingressPublicIpId` and an explicit client source
  port. Original `firewall-dnat` rules may target
  `{kind: "application-frontend", serviceId, frontendId}`. The application operation
  supplies that exact service adapter to packet ingress; generic packet tracing
  cannot fabricate a workload NIC. The original DNAT rule translates to the
  private frontend/port and Firewall instance source; the gateway reply starts
  at that frontend, reverses the Firewall mapping and independently reaches the
  external client. An accompanying original Firewall policy must explicitly
  declare `dnat: "declared"`; standalone proxy operations still reject DNAT.

Unknown policy, extra routers, unsupported TLS inspection/IDPS/threat-intelligence controls,
Private Link, public/DNS/hybrid backends, rewrites, redirects and arbitrary proxy
chains remain unassessed. A passed client leg never certifies backend delivery.
Availability is always unassessed: no HTTP 200, certificate/handshake validation,
WAF threat inspection, live health or session/capacity guarantees are synthesized.
Native JSON/Undo and shared browser/Node/MCP workers preserve the same original
identities and evidence. Azure capture and equivalent Bicep deployment are not
implemented for this slice.

### Declared inspected HTTPS before AppGW

The bounded additional `http` path supports a workload client intercepted by
one original Firewall before the selected private HTTP AppGW frontend.
The request explicitly selects `serviceId`, `frontendId`, `sourcePort`, HTTPS
port 443 and a canonical hostname shared as the declared Host/SNI assumption.
That exact host must match the listener and the selected original HTTPS
application allow rule, with `terminateTls: true`. Wildcards, a prior network
rule and differing Host/SNI declarations do not qualify. The selected original
backend must use HTTPS 443; supported path selection is unchanged.

Canonical policy DNS bindings add
`{kind: "application-frontend", serviceId, frontendId}`. Only original private
HTTP AppGW frontends are admitted, with strict identity and no guessed NIC.
Unknown allocation stays admitted but incomplete. The policy must be attached
to the native intercepted Firewall, complete, provisioned and non-inherited,
with policy-derived Premium SKU, TLS enabled and TI/IDPS off. There is no second
appliance SKU authority. Native routing, not the DNS binding, selects interception.

The result contains `client-to-proxy`, `firewall-to-gateway` and
`proxy-to-backend`. Each independently qualifies routing, filtering and its own
conditional reply. The intermediate connection reaches the original frontend;
its uncertain Firewall source port and instance-subnet source are not the
original client's transport. Every usable instance address in the bounded
/24-/26 Firewall subnet must independently return. AppGW backend replies target
its separately declared instance. A second Firewall stage is not supported.

The original policy/group/collection/rule stage carries
`tlsInspection: "declared-not-executed"` and unassessed `certificateTrust`,
`handshake` and `inspectionOutcome`. This is modeled declared data-plane
configuration, not decryption, a trusted TLS session or security effectiveness.
No CA, identity or trust imports are prerequisites. AppGW-added X-Forwarded-For
uses the representative Firewall-origin peer with subnet uncertainty, never a
recovered client address or a validated full header chain.

Standalone `firewall-proxy` requests cannot forward to frontend bindings.
Their scenario sidecar remains standalone-only. Canonical copying does not
copy attachments; binding identity survives JSON/Undo, and deleting the
referenced original frontend prunes its DNS references rather than rebinding
to a same-address replacement.

Document-derived references (reviewed 2026-12-09, not live-Azure qualification):
[architectures and packet walks](https://learn.microsoft.com/en-us/azure/architecture/example-scenario/gateway/firewall-application-gateway),
[private-deployment capabilities](https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-private-deployment),
[proxy connection semantics](https://learn.microsoft.com/en-us/azure/application-gateway/how-application-gateway-works).

### Offline Firewall control assessment (#713)

The standalone `firewall-proxy` operation adds a separate optional
`firewallControls` sidecar, not expanded HTTP/AppGW forwarding. Policy mode,
conditional scenario action and actual inspection are different outputs.
Standard supports TI; Premium is required for IDPS and declared per-rule TLS.
Premium TLS configuration requires an original selected HTTPS application allow
rule with `terminateTls: true`, but no CA, identity or trusted-root import.
Network-rule precedence still prevents an application rule from being selected.
Actual trust, handshakes, inspection and security effectiveness remain unassessed.

TI alert/deny requires one exact positive request-bound indicator assumption and
an explicitly empty allowlist. IDPS accepts one supplied signature assumption
with an explicit effective action, plaintext HTTP visibility, an original
selected rule and an explicitly empty bypass list. Policy prevention alone does
not resolve signature behavior: effective alert remains alert, and effective
deny under an alert-only policy stays unassessed. No feed, signature catalogue,
payload processing or detection engine is executed.

Missing/no-match evidence, unknown exclusions, unresolved actions, changed
service/binding/backend/tuple identity and unresolved inheritance never mean
clean or allowed. The EN/JA application form explicitly binds scenarios to their
original context; later request edits clear displayed results without rebinding
the supplied scenario. The policy editor saves modes and Premium per-rule TLS
through canonical JSON/Undo. Old off-only calls preserve their result shape.
The [platform contract](../PLATFORM.md) documents the bounded evidence fields.

Document-backed semantics:
[rule processing](https://learn.microsoft.com/en-us/azure/firewall/rule-processing),
[Premium features](https://learn.microsoft.com/en-us/azure/firewall/premium-features),
[TI controls](https://learn.microsoft.com/en-us/azure/firewall/threat-intel),
[signature categories](https://learn.microsoft.com/en-us/azure/firewall/idps-signature-categories).
Real-deployment [certificate and trust requirements](https://learn.microsoft.com/en-us/azure/firewall/premium-certificates)
are informational, not simulator import prerequisites. Inspected HTTPS before
an original AppGW frontend requires a separately reviewed endpoint/composition
increment; the toggle alone does not grant those connections.

### Ordered URL-path increment (#157)

The optional `httpProxy.pathMap` adds one original URL-path map to the existing
single listener/request rule. Existing flat `poolId`, `backend`, `backendScheme`,
`backendPort` and `declaredHealth` remain the **default**; old basic documents do
not acquire a path map or change their result shape.

```json
{
  "id": "original-url-map",
  "backends": [{
    "poolId": "images-pool",
    "backend": {"workloadId": "images-vm", "nicId": "images-nic", "ipConfigurationId": "images-ip"},
    "backendScheme": "https", "backendPort": 8443, "declaredHealth": "healthy"
  }],
  "rules": [
    {"id": "images-path", "paths": ["/images", "/images/*"], "poolId": "images-pool"}
  ]
}
```

Rules are tested in **array order**, case-insensitively; the first matching rule
wins, not the most-specific pattern. Each rule references either the original
default pool or an additional original private workload pool. No match selects
the default. Unknown/unhealthy health of the selected pool never falls through.
Each pool has its own declared protocol/port/health. All selected connection
tuples, independent replies, NSGs, Firewall policy and original DNS bindings
are reevaluated for that backend; a successful client connection grants nothing
to a newly selected backend.

Limits are 32 additional pools, 32 rules, 16 patterns per rule and 2,048 characters
per path. Exact ASCII URL paths and a single terminal `*` are qualified:
`/images/*` includes `/images/` and descendants but not `/images`;
`/images*` also includes `/images-other`. Use both exact and slash-wildcard
patterns when the base path should match. Embedded/multiple wildcards, regular
expressions, query/fragment patterns and duplicate original map/rule/pool IDs
are rejected, as are dangling original pool/workload references.

The existing request contract supplies an absolute **path component only**;
queries/fragments, backslashes, dot segments and ambiguous encoded separators
remain admission errors. Admitted percent-encoded, non-ASCII or repeated-slash
paths remain **not assessed** for path matching, never silently defaulted or
decoded. The full admitted path is forwarded unchanged; no rewrite, redirect,
backend path override, wildcard/multisite hostname or URL normalization is
implemented. Outer v2 `rulePriority` remains 1-20000 and does **not** reorder
path rules.

`request-route.evidence` adds original `pathMapId`, selected `pathRuleId`
(`null` for default), `matchedPattern`, `selection` and `matchPath`.
When matching is unassessed there is no selected pool/candidate or successful
default claim. Availability, live probes, TLS and WAF inspection remain
unassessed. Discovery advertises the bounded matching contract and limits.
The compact HTTP editor preserves IDs and supports ordered rules/pool settings;
native JSON/history and browser/offline/worker/MCP share the same selection.

Official semantics rechecked 2026-12-16:
[URL-path order, patterns and default](https://learn.microsoft.com/en-us/azure/application-gateway/url-route-overview)
and [v2 outer priority versus path order](https://learn.microsoft.com/en-us/azure/application-gateway/multiple-site-overview#request-routing-rules-evaluation-order).
This is document-derived qualification, not an observed Azure data path.

## Boundary and evaluation

Keep three different questions separate:

1. **DNS:** which configured endpoint names could this resolver receive?
2. **HTTP request:** which listener, rule and eligible backend/origin could handle
   this scheme/host/path?
3. **Network legs:** can the modeled client and proxy/backend endpoints exchange
   the necessary IPv4 TCP tuples through the original routing/filtering owners?

Traffic Manager returns a DNS answer. It is never a packet hop. Application
Gateway and Front Door terminate one connection and originate another; neither
can be added to a packet trace as if it merely forwards the unchanged tuple.
Preserve the client identity as HTTP metadata separately from the proxy's
transport source. X-Forwarded-For is not a source-IP override for an NSG.

Use the existing native document, stable inventory IDs, admission bounds and
worker/job cancellation. Inventory references identify original frontends,
subnets, workloads/NIC/IP configurations, backend pools and services. The VNet
detail dialog and selected-flow boundary overlay project these same objects.
Do not create a second editable application diagram, global all-to-all edges or
a separate routing implementation.

<a id="versioned-result-envelope-proposed-extension"></a>

### Original versioned result-envelope design

Contract 2 and the application envelope are implemented. The following records
the original HTTP/DNS design constraints; consult `src/application.ts` for
current TCP/Firewall-proxy additions rather than treating this proposal as the
complete admitted schema.

An optional, versioned `application` document extension and request operation
must pass admission and capability negotiation before use. Legacy documents
without it retain their current meaning. Unknown future versions are rejected
on import, not silently dropped. Changes to the platform's strict contract and
capability schema must be versioned and covered by old-client rejection tests.

The request contains original client identity, scheme (`http`/`https`), host,
port and a normalized absolute path, plus an explicitly selected service.
DNS evaluation is a separate operation with resolver context and evaluation
time. It must not be silently inferred from a destination IP.

Results contain an ordered list of typed decisions:

| Decision | Required evidence |
| --- | --- |
| `dns-selection` | Original profile/endpoint IDs, configured method, enabled/health state, candidate answers, TTL/cache context |
| `listener-match` | Original service/listener ID, scheme/host/port match, matched rule and configured priority |
| `request-route` | Path match/default, original pool/group, candidate backends/origins, explicit unknown/rejected features |
| `network-leg` | Original client/proxy/backend IDs, before/after tuple and references to existing packet evidence |
| `response-assumption` | Conditional response owner, unsupported TLS/WAF/application assumptions and limits |

Each decision reports `satisfied`, `violated` or `not-assessed`, with reasons,
source/configuration provenance and references. A malformed configuration is an
admission/validation error, not a healthy route. An unknown prerequisite cannot
be converted into a selected healthy backend or a successful application result.
Independent, definite failures may still be reported without claiming unknown
stages succeeded. Overall configuration reachability and application success
are separate: **no initial slice returns verified HTTP/TLS availability**.

Represent all eligible candidates when platform selection cannot be reproduced.
An illustrative choice, if provided, is explicitly labeled, deterministic and
does not claim Azure's production load distribution. No live probes, DNS,
certificate checks, remote fetches, cloud credentials or latency emulation.

<a id="first-service-slices"></a>

## Planned HTTP/DNS service slices

These are the original proposed slices, not descriptions of the bounded TCP
and Firewall proxy providers already implemented.

### 1. Application Gateway

- Regional **Standard_v2** first, explicit public/private IPv4 frontend and owned
  subnet. HTTPS is configuration-only; certificate validation is not simulated.
- Basic/exact-host listeners and Basic or ordered URL-path-based routing with a
  default backend. Rule priority is explicit and unique (1–20000). Do not apply
  Front Door's path matching algorithm to Application Gateway.
- Backend HTTP settings provide port/protocol. Original backend endpoint IDs and
  declared healthy/unhealthy/unknown assessment remain distinct from network
  reachability and probe transport permission.
- Evaluate client-to-gateway and gateway-to-backend legs separately. Preserve
  original subnet/NSG/route ownership; subnet-wide source possibilities cannot
  be reduced to a fabricated guaranteed appliance instance IP.
- First slice excludes WAF evaluation, advanced preview rules, wildcard/multisite
  listeners beyond the explicit subset, rewrites, redirects, cookie affinity,
  autoscaling/capacity, live health and the TCP/TLS proxy feature. Unsupported
  declarations remain visible/unassessed or fail admission for invalid shapes.

### 2. Traffic Manager

- First method: **Priority**, with explicitly configured enabled external
  endpoints, unique priorities and healthy/unhealthy/unknown monitoring evidence.
- Return candidate DNS names/answers and explain selection. In the documented
  all-degraded case, preserve Traffic Manager's fallback behavior; do not teach
  that an unhealthy profile always returns no endpoint. Unknown health that
  could change the winner leaves selection unassessed.
- First evaluation is explicitly **fresh resolver/no cached answer**. A later
  optional single-resolver cache may use caller-supplied time and a prior answer
  with remaining TTL. Never claim immediate failover for existing cached answers
  or predict recursive resolver/client TTL compliance.
- No HTTP proxy, new packet source, synthetic peering or route. Selecting a name
  does not prove its address/reachability; unresolved names stay unassessed.
- Weighted, Performance, Geographic, Multivalue, Subnet and nested profiles are
  deferred. In particular, configured weights are not observed traffic shares.

### 3. Front Door

- **Standard**, public IPv4 origins first; preserve the future Premium/Private
  Link boundary without advertising it as supported. Classic is not the target.
- Explicit domain, HTTP(S), exact/terminal-wildcard path matching and origin
  groups. Test documented matching precedence rather than sharing a guessed
  longest-prefix implementation with Application Gateway.
- Declared origin enabled/priority/health and explicitly bounded eligibility.
  Return candidate origins; do not invent edge location, latency samples,
  proprietary selection, DNS resolution or live failover timing.
- Separate client-to-edge and edge-to-origin legs. The edge is not a VNet router
  and cannot receive synthetic private/BGP routes. Where Azure service source
  ranges cannot be concretely assessed by the packet kernel, retain an explicit
  unassessed boundary rather than a universal trusted source.
- Caching, rule sets, origin overrides, WAF, Private Link, response compression,
  session affinity, WebSockets and real TLS validation are deferred. Absence of a
  matching route and unsupported features have distinct explanations.

## Shared limits and validation

Start with at most 32 application services, 64 listeners/rules per service,
64 backend/origin members per pool/group, 32 DNS profiles and 64 DNS endpoints
per profile, within existing aggregate admission/output/work limits. These are
simulator bounds, not Azure quotas. Enforce bounded strings, no arbitrary regular
expressions, unique original IDs, owner/reference integrity and safe path/host
normalization. Do not fetch a user-provided origin URL to assess configuration.

Every implementation child includes EN/JA content, explicit help/source links,
keyboard/focus and narrow/light/dark detail tests, unchanged legacy saves,
native export/reload/undo, worker/headless parity and offline Electron. Add
negative tests where unsupported policy, unknown health or missing DNS cannot
earn a configured/isolated training result. Add at least two valid alternate
designs before introducing an open-ended graded exercise.

New Azure capture/Bicep output requires its own allowlist, original-ID provenance
and tested deployment subset. Initial service authoring does not imply capture,
deployment, resource existence, live health or imported policy completeness.

<a id="delivery-order"></a>

## Original proposed delivery order

Shared contract/admission/evidence first, then Application Gateway, Traffic
Manager, and Front Door. The latter services reuse proven original-identity and
leg UI primitives, not another service's selection semantics. The service
children may be refined after their focused feasibility checks; keep #136 open
until its implemented supported scope and explicit deferrals are reconciled.
None blocks VPN NAT, the existing Internet/L4 milestone or offline practice.

## Verified references

Reviewed 2026-11-16. Service documentation can change independently of this
versioned simulator subset:

- [Application Gateway request rules, priorities and preview boundary](https://learn.microsoft.com/en-us/azure/application-gateway/configuration-request-routing-rules)
- [Application Gateway health probes](https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-probe-overview)
- [Traffic Manager DNS routing methods](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-routing-methods)
- [Traffic Manager monitoring and degraded behavior](https://learn.microsoft.com/en-us/azure/traffic-manager/traffic-manager-monitoring)
- [Front Door route matching](https://learn.microsoft.com/en-us/azure/frontdoor/front-door-route-matching)
- [Front Door origin selection](https://learn.microsoft.com/en-us/azure/frontdoor/routing-methods)
