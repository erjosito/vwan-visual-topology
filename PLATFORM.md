# Local simulation platform

Azure Network Simulator (**AzNetSim**) provides a shared local Full Hybrid
simulation platform for classic VNets, Virtual WAN and hybrid networks.
The sole runtime provider accepts `mode: "full"` and native topology v2.
The retired `vwan` and `hub-spoke` simulation modes and native v1 topology JSON
are rejected, not aliased or converted.

P0/P1/P2A/P2B of #112 add a browser-independent contract and local clients.
The existing React UI, native JSON formats, validators and TypeScript engines
remain the source of routing behavior. There is no separate desktop engine.
#114 tracks P0, #115 P1, #116 P2A, and #106 desktop/P2B.
#119/P3A and #120/P3B add on-demand explanations and local practice.
Identity and cloud progress are separate optional UI services, not part of the
local simulation contract. Windows cloud sign-in is configured separately under
[cloud accounts](docs/cloud-accounts.md#configure-windows-cloud-sign-in).
Verified awards and resource-deployment APIs remain outside this implementation.

## Living contracts and sources

This page describes current source behavior, not proof of a deployed version or
live Azure fidelity. Use this small contract map instead of copying mutable
versions and capability lists into feature narratives:

| Contract | Authoritative source and interpretation |
| --- | --- |
| Native documents, request versions, engine and execution budgets | [`src/platform/contract.ts`](src/platform/contract.ts), with admission in [`service.ts`](src/platform/service.ts). Native topology versions, platform contract versions and engine revisions are separate. Discover the installed build through MCP `get_capabilities` / `get_schema`, rather than copying an engine revision from a feature's introduction. |
| Provider support | [`src/workspace-capabilities.ts`](src/workspace-capabilities.ts), [`applicationCapabilities`](src/application-capabilities.ts) and the platform capability response. Native v2 has bounded Application Gateway TCP and Firewall explicit/intercepted proxy providers; retained service identities do not imply generic HTTP/DNS support. The [capability/documentation map](docs/capability-documentation-map.md) links current workflows, export boundaries and focused evidence. |
| Uncertainty and evidence authority | [Scoped routing evidence](#scoped-routing-evidence-386), [`routing-evidence.ts`](src/routing-evidence.ts) and platform request/result validation. Captured observations remain distinct from modeled results. Unknown, incomplete or stale evidence cannot earn a pass; warning severity and acknowledgement cannot authorize grading. |
| Document ownership, recovery and artifact saving | [Document lifecycle](docs/document-lifecycle.md), including the implemented tabs/Save integration for #364/#374. Recovery storage, an acknowledged file/cloud save and routing/evidence revisions have different authority. |
| Hosts and optional online services | [Clients and data flow](#clients-and-data-flow), [cloud accounts](docs/cloud-accounts.md) and [privacy](PRIVACY.md). Local execution does not imply an AI client keeps tool inputs/results offline. |
| Quality evidence and release qualification | [Quality evaluation](docs/quality-evaluation.md), its executable manifests and [release gates](docs/releasing.md). Regression conformance is not usability, learning effectiveness, live Azure qualification or release approval. |

The [2026-11-21 assessment](docs/software-architecture-analysis-2026-11-21.md)
is a dated analysis pinned to its recorded commit. Its metrics and backlog
statements are historical, not assertions about current source.

### Incremental engine evolution

[Architecture evolution](https://github.com/erjosito/vwan-visual-topology/issues/544)
prioritizes compatibility, feasibility and unchanged default usability. The
first extraction isolates native Azure BGP and hub winner selection in
`src/azure-net/route-selection.ts`; advertisement production, settlement,
effective tables and tracing remain in the existing engine. The module reuses
the shared VWAN hub selector without merging the native provider models.
Existing `engine.ts` entry points and its `AzBgpRibEntry` type export remain
compatible. Selection ordering, explanations, provenance and limitations retain
their existing meaning; this extraction adds no network capability, document
migration, public contract change or UI control.

The [bounded private DNS evaluator](docs/private-dns.md) is a separate internal
versioned contract for explicit private-zone/link facts and fresh A/CNAME
lookups against original native network identities. Native editors provide a
lazy, resource-selected lookup/configuration dialog with optional strict
`application.privateDns` storage, normal save/Undo, Blob service identities,
bounded VM autoregistration and catalog-only on-premises names. The workspace
target lookup is not an advertised application provider; the existing
Traffic Manager DNS placeholder is unchanged. Earlier clients reject the new
application field instead of silently losing DNS configuration.

Two separate contract-v2 `simulate` requests add early configuration evidence:

* `gatewayChain` declares one Gateway Load Balancer frontend, HA rule, pool,
  original NVA backend and external/internal VXLAN interfaces, chained to an
  original Standard public LB frontend or NIC IP configuration. Its forward
  and reply tunnel sequences use the same backend **conditionally**. Gateway
  identities are request declarations, not saved topology resources; this is
  not yet integrated with packet traces, health, NSGs or gallery editing.
* `privateResolver` evaluates a fresh A query through explicit inbound
  endpoints, ruleset links, longest matching enabled forwarding rules and
  linked private zones. Site requests explicitly select an inbound endpoint;
  zone visibility belongs to the endpoint's VNet, not its peers. CNAMEs
  re-enter forwarding selection and loops remain unknown. External DNS answers,
  wildcard exceptions, multiple linked rulesets, endpoint allocation/delegation,
  and DNS transport remain unassessed. An A answer or negative is conditional
  configuration evidence, never proof that the query or response traverses the
  network. Single-label rules, caches, retries and public recursion are excluded.

Discover the exact request shapes with MCP `get_schema` topics
`gateway-chain` and `private-resolver`; retrieve their corresponding
`gatewayChain` or `privateResolver` evidence sections. Each request is
independent of packet and graded requirement operations. Neither changes or
persists the topology. The resolver's opaque `configuration` uses the
[private-zone and VNet-link format](docs/private-dns.md). See Microsoft Learn for
[Gateway Load Balancer](https://learn.microsoft.com/en-us/azure/load-balancer/gateway-overview)
and [Private Resolver endpoints and rulesets](https://learn.microsoft.com/en-us/azure/dns/private-resolver-endpoints-rulesets).

Full Hybrid also accepts [applied connected VNet groups](docs/azure-files.md#applied-connected-vnet-groups).
MCP `get_schema` exposes their original-ID membership shape and explicit limits.
Validation, worker execution, exact-route/flow assessments and canonical flow
exports share the native engine. Fabric/membership graphics are not forwarding
hops. Missing regional evidence and unqualified coexistence remain unassessed;
native JSON preserves groups while unsupported conversion fails explicitly.

Full Hybrid also supports the [bounded explicit inter-WAN static VPN](docs/azure-files.md#authoring-vwan-fabrics).
One link connects original hubs in two explicit WANs using independent IPv4
export lists from selected Default-table routes, not managed-gateway BGP.
Unknown evidence is not assessed; unsupported Bicep export is rejected.
P2S is supported by native v2. Older native-v2 readers can retain the new optional
field without modeling it, so discover the installed build's `wanFabrics`
capability before assessing these documents.

## Scoped routing evidence (#386)

Mixed-provider exact-route assessments carry additive `coverage`: provider,
engine version, admitted-document `revision`, original-request `requestRevision`,
original subnet ID or hub/table IDs, completeness and blocking limitation IDs.
Native route arrays remain the assessment evidence. These revision hashes bind
transport snapshots, not cryptographic signatures or proof of Azure behavior.

`routingLimitations` records retain a stable machine code, original owner/scope,
affected operations, completeness and native evidence-reference paths. Paths
start at the native simulation; a `document` prefix instead selects the admitted
platform document. Severity, warning acknowledgement and localized explanations
are not grading authority. Undescribed warnings remain document-wide unknowns.

An exact table must exist and have complete modeled scope. Relevant unknown
dependencies block assessment; an unrelated disconnected component can retain
both satisfied and violated assertions. Dependency components intentionally
include disabled relationships and conservatively connect all virtual hubs and
ER locations. Existing native hub-table completeness remains mandatory. Community
metadata uncertainty affects BGP inspection, not exact route presence; a modeled
policy-filter notification is not an unknown. ARS-to-NVA gateway-summary export
remains explicitly unqualified.

For `evaluate`, a complete result means every **requested assertion** was
assessed, not that the entire simulation or topology was complete. Relevant or
global unknowns and nonconvergence remain unassessed; native directional flow and
packet gates, independent forward/return Firewall owners and trace references
are unchanged. Consumers validate revisions, original scope and outcome/coverage
consistency; incomplete or stale results cannot earn practice credit.

Future repair suggestions must identify an explicit candidate change set
(original owners, fields and old/new values), base and candidate revisions, the
same uniquely identified requirements, and separate before/after evaluations
with their limitations and native witnesses. A definite failure may motivate a
candidate, but unknown evidence cannot certify its repair. Suggestions never
apply edits silently; importing/applying a reviewed candidate is a separate user
action. No speculative repair engine is introduced.

## Workspace compatibility

Both websites and Windows start with an empty mixed-network topology when there
is no saved workspace; explicit samples/imports and saved work still load normally.
Damaged saved data remains available for recovery, not silently overwritten.
Window/executable/installer icons derive from the web's `public/favicon.svg`;
Windows resource editing is enabled, but code signing remains disabled.

There is no architecture-mode selector or separate hub-and-spoke entry point.
Contextual creation/selection controls expose classic VNets and Virtual WAN
together in the Full Hybrid native v2 provider. Native v1 files and retired
simulation modes are not compatibility paths.

Normal designs now have document-owned tabs, histories and recovery payloads.
[`workspace-tabs.ts`](src/workspace-tabs.ts) defines the tab index and per-document
storage mapping; [`workspace-documents.ts`](src/workspace-documents.ts) enforces
active-writer ownership. [Document lifecycle](docs/document-lifecycle.md) is the
shared tabs/Save contract. Profile recovery does not confirm an explicitly saved
file or cloud artifact, and a restored destination hint grants no file permission.

**Workspace** opens the saved-design/recovery library or starts an empty mixed
design. Native v2 documents remain document-owned rather than one global
editable topology. Retired provider selections and native v1 payloads are not
converted into runtime documents. Original source bytes can remain recoverable
without authorizing simulation or granting a writable native-document capability.

Before selection/replacement, exact original bytes are preserved in
`network-simulator:originals:v1`, deduplicated by native key/content without silent
eviction. The library exports these immutable originals for explicit reimport.
They are not a second editable graph. Invalid active selections are recoverable
and archived before replacement. Archive/quota failures refuse replacement;
native-write failures roll back the selection. If storage is unavailable, an
explicitly unsaved in-memory design remains possible. Practice, display
preferences and inactive native payloads are not reset by workspace selection.

## Application/DNS contracts foundation (#156)

Platform contract **2** adds the separate `application` operation and result
section. The #156 foundation originally supplied identity-only inventory;
subsequent native v2 providers implement private Application Gateway TCP and
Standard/Premium Firewall explicit/intercepted application proxy evaluation.
Capabilities report `supportedContractVersions: [1, 2]` and application
inventory/request version 1. Discover the installed provider list through
`get_capabilities`; [`application-capabilities.ts`](src/application-capabilities.ts)
is the source contract. Contract 1
remains supported for existing native/packet operations but explicitly rejects
application declarations/requests. Unknown future versions and unknown fields
inside the application contracts fail admission rather than disappearing.

Native v1/v2 documents may optionally retain `topology.application`:

```json
{
  "version": 1,
  "services": [
    {
      "id": "original-service",
      "name": "Imported service identity",
      "kind": "application-gateway",
      "references": [],
      "unsupportedFeatures": []
    }
  ],
  "dnsProfiles": []
}
```

This example is **identity-only inventory**, not a configured service.
`services.kind` admits `application-gateway`/`front-door`/`azure-firewall`; DNS profile identities
use `traffic-manager`. Optional service `owner` is an existing
`{kind: "vnet" | "spoke", id}`. References are discriminated original service,
DNS-profile, public-IP, owned subnet, workload/NIC/IP-configuration tuple, or
owned Load Balancer frontend/pool references (see `src/application.ts` and
`get_schema.applicationContracts`). References must exist and match owners;
edits cannot delete a referenced endpoint while leaving a broken save.
There are at most 32 services, 32 profiles, 64 references and 32 bounded
unsupported-feature names per entry. Application entities count against the
existing aggregate platform node bound. Native v2 service declarations can carry
strictly admitted `tcpProxy`, `httpProxy` or `firewallProxy` configuration. Arbitrary
listener/rule/member/endpoint fields are not thereby enabled.

| Implemented provider slice | Required declarations and limits |
| --- | --- |
| Private Application Gateway TCP | Original Standard_v2/WAF_v2 gateway subnet, one private frontend/declared instance and an original workload backend. TCP passthrough uses separate client/proxy and proxy/backend connections and independent replies. No HTTP/WAF inspection, TLS termination, public frontend, autoscale or Private Link/extra-router composition. |
| Application Gateway HTTP(S) | Original Standard_v2/WAF_v2, separate provisioned traditional/enhanced capability, explicit public/private frontend, exact optional host and default original private backend. Optional `pathMap` adds first-listed case-insensitive exact/terminal-`*` ASCII matching and original per-pool settings/health (32 extra pools, 32 rules, 16 patterns each). Outer request priority never sorts paths; unknown selected health never falls through. Independently routed connections/replies. HTTPS is configuration-only; WAF_v2 requires explicitly disabled policy. No rewrites/redirects, real TLS, WAF threat inspection or availability certification. |
| AppGW / Firewall composition | One Firewall stage on one chosen HTTP leg: explicit network-rule allow with actual private SNAT ranges and independent return, application-rule interception with original DNS binding and third connection, or original public Firewall DNAT to the selected AppGW private frontend. Original resource adapters, not invented NICs; no arbitrary chains. |
| Firewall explicit/application proxy | Original native v2 Standard/Premium Firewall and declared DNS-bound workload, unowned public IPv4 or original classical VPN/ExpressRoute site endpoint. Public egress requires one canonical known Standard static data-path IP and direct Internet route; public replies qualify only the conditional original-owner mapping. Site replies independently cover every usable /24-/26 Firewall subnet address. Explicit HTTP/HTTPS CONNECT or intercepted HTTP/non-inspected HTTPS; network rules precede application rules, HTTP Host may retarget, HTTPS SNI retains the destination. No live availability, NAT Gateway proxy egress, forced-tunnel Internet, vWAN, VPN NAT, site transit, Private Link or extra-router composition. |

The Firewall Policy editor can clone a saved policy into an independent,
unattached copy with a new policy ID and editable name. Cloning preserves
collection/rule identities within their policy scope, settings, resource
references and unknown controls, without changing the source or any Firewall
attachment. Select a policy to edit it separately from the policy attached to
the current Firewall; attachment is an explicit action subject to existing
compatibility checks. Copied public IP, DNAT and workload references are not
remapped or automatically valid for another Firewall. Copies do not inherit
later source changes, and inherited-policy evaluation remains unsupported.

[`application.ts`](src/application.ts) and
[`application-inventory.ts`](src/application-inventory.ts) define admitted
configuration/request shapes; [`application.test.ts`](src/application.test.ts)
qualifies the bounded providers. Generic HTTP delivery, Front Door and Traffic
Manager/DNS execution remain unavailable. Service-name retention alone cannot
produce a configured result. The [ordered path contract](docs/l7-dns-design.md#ordered-url-path-increment-157)
retains existing flat settings as the default. Path-map results identify the original
map/rule/pool and selected pattern or default. Encoded, non-ASCII or normalization-dependent
path matching remains unassessed; existing path-only admission errors remain errors.

An application request uses `contractVersion: 2`, `operation: "application"`,
the original native `document`, and one `application` field:

- HTTP: `{version: 1, kind: "http", serviceId, client, scheme, host, port, path}`.
  `client` is an original `{kind: "workload", workloadId, nicId,
  ipConfigurationId}` or `{kind: "external", address: "explicit public IPv4"}`.
  Hostnames are ASCII DNS names (lowercased, optional terminal dot removed);
  ports are 1–65535 and scheme is `http`/`https`. Absolute paths exclude
  queries/fragments, backslashes, dot segments and ambiguous encoded
  separators/control characters. Percent escapes are uppercased, not decoded
  into a guessed provider-specific matching algorithm. Optional `frontendId`
  selects an original HTTP frontend; inference is limited to a single frontend.
  Optional `sourcePort` otherwise retains ephemeral-port uncertainty. Optional
  `ingressPublicIpId` selects original public Firewall DNAT and requires an explicit
  source port; `port` is then the Firewall frontend port and the translated port
  must match the HTTP listener. Workload-to-public hairpin/egress remains unassessed.
- TCP: `{version: 1, kind: "tcp", serviceId, client, sourcePort, port}` for the
  private Application Gateway provider. Both ports are explicit integers 1–65535.
- Firewall proxy: `{version: 1, kind: "firewall-proxy", serviceId, client,
  sourcePort, scheme, host, port, mode}`. Explicit mode adds `proxyPort` and
  forbids `destinationAddress`; transparent mode instead requires the original
  `destinationAddress` and forbids `proxyPort`. Declared bindings are not live
  DNS resolution.
- DNS: `{version: 1, kind: "dns", profileId, resolver, name, evaluatedAt,
  cache: "fresh"}`. Resolver uses the same original client identity shape;
  time is caller-supplied canonical UTC, e.g. `2026-11-16T00:00:00.000Z`.
  No wall clock, cached answer or failover timing is inferred.

Standalone Firewall proxy requests optionally accept `controlEvidence` for
**conditional scenario assessment**, not inspection or traffic permission.
Canonical policy modes are `tlsInspection: off | enabled | unknown` and
`idps`/`threatIntelligence: off | alert | deny | unknown`. TLS and IDPS require
Premium; TI supports Standard and Premium. Application rules optionally declare
`terminateTls: true | false | "unknown"`. Premium TLS declarations require no
CA, certificate, identity or trust import in the simulator.

The evidence envelope is `{provenance: "scenario-assumption", subject,
threatIntelligence?, idps?}`, with at least one event and distinct bounded event
IDs. `subject` binds exact `applianceId`, `policyId`, `serviceId`, `dnsBindingId`,
original `backend`, client workload/NIC/IP-configuration IDs, TCP tuple, canonical
host, scheme and explicit/transparent mode. Explicit mode adds `proxyPort`;
transparent mode adds `destinationAddress`. The tuple describes the original
request destination, not the explicit proxy listener VIP. Backend identity uses
the existing workload/external/site union, not an inferred NIC.

- TI: `{id, match, indicator}`. `match` is `matched | not-matched | unknown`.
  `indicator` is exact `{kind: "ipv4", role: "source" | "destination", value}`,
  `{kind: "fqdn", role: "destination", value}`, or `{kind: "unknown"}`.
  Conditional alert/deny requires an exact positive supplied match and policy
  `assessment.threatIntelligenceAllowlist: "none"`.
- IDPS: `{id, match, signatureId, effectiveAction, visibility}`. The effective
  action is `off | alert | deny | unknown`, explicitly supplied rather than
  derived from policy prevention mode. Visibility is `plaintext | unknown`.
  Only plaintext HTTP with an original selected network/application rule and
  `assessment.idpsBypass: "none"` qualifies. HTTPS payload IDPS stays unassessed.

`application.firewallControls` is an optional sidecar with exactly three controls:
`tls-inspection`, `idps`, `threat-intelligence`. Each separates `configuration`,
`conditionalAction` (`disabled | alert | deny | not-assessed`), original
policy/group/collection/rule references, scenario evidence IDs and reasons.
`inspectionOutcome` and `securityVerdict` are always `not-assessed`; TLS also
keeps `certificateTrust` and `handshake` unassessed. Missing exclusions are not
empty, no-match is not clean, and stale subjects are never silently rebound.
Existing off-only requests with no new evidence retain the previous result shape.
Enabled controls and selected unknown/enabled rule TLS still cannot qualify
standalone or composed forwarding through this sidecar.

The separate bounded inspected-frontend HTTP provider requires an explicit
workload request selecting the original `serviceId`, `frontendId`, `sourcePort`,
HTTPS 443 and exact declared Host/SNI/listener hostname, plus an HTTPS 443
workload backend. A canonical DNS binding uses
`{id, host, backend: {kind: "application-frontend", serviceId, frontendId}}`;
only original private HTTP AppGW frontends qualify. No frontend or NIC is inferred.
The native route must intercept the original attached Firewall with complete
non-inherited policy-derived Premium configuration, TLS enabled, TI/IDPS off
and selected exact HTTPS application allow `terminateTls: true`.

Its three original connections are `client-to-proxy`, `firewall-to-gateway`,
and `proxy-to-backend`, each with independent forward/reply/filtering evidence.
Intermediate replies cover every usable bounded /24-/26 Firewall instance
address. All three are required by the HTTP aggregate. Stage evidence adds
`tlsInspection: "declared-not-executed"` with `certificateTrust`, `handshake`
and `inspectionOutcome` fixed to `not-assessed`. Actual TLS and availability
remain unassessed without being certificate/trust-import prerequisites.
X-Forwarded-For describes only AppGW-added metadata for the representative
Firewall peer and its subnet uncertainty, not a validated full header chain.
Standalone Firewall frontend forwarding and second Firewall stages remain
unsupported. See [the detailed boundary](docs/l7-dns-design.md#declared-inspected-https-before-appgw).

The ordered evidence separates the applicable DNS selection, listener matching,
request routing or Firewall policy decisions, original IPv4 TCP network legs,
and conditional response assumptions. HTTP additionally gates declared deployment
management constraints and WAF disposition. Implemented proxies expose independent
forward/reply evidence for every connection, including nested Firewall proxy legs.
`application.http` carries path/backend scheme and appended X-Forwarded-For metadata
separately from transport identities and any Firewall-instance uncertainty.
Absent provider facts remain explicit `null`/empty candidates,
never fabricated addresses or packet evidence. Configuration and availability
are separate; availability is always `not-assessed`. Unsupported providers and
unknown prerequisites cannot produce a configured result or training grade.
Independent definite failures may still aggregate as violations. Existing
packet requests and native routing engines are unchanged.

The EN/JA VNet detail panel inspects identities, exposes bounded TCP/HTTP/Firewall
proxy editors and highlights original subnet/workload cards for the selected
request. Full request/configuration shapes remain discoverable through MCP;
an implemented contract does not promise a UI editor for every field.
These are references, not extra
routers, global edges, or evidence that a proxy forwards an unchanged tuple.
Inspection uses the same bounded/cancellable browser worker and headless
executor; native export/reload/undo retains the optional inventory. Request
drafts/results are ephemeral. No DNS, probes, TLS checks, arbitrary origin
fetches, cloud calls or telemetry are introduced. The broader HTTP Application
Gateway path-routing, Traffic Manager and Front Door designs remain separate from these
bounded providers; no exercises, Azure capture or deployment support are implied
by their application contracts. See the [design status](docs/l7-dns-design.md#current-implementation-status).

## On-demand explanations and local practice

**Learn & practice** opens an optional, keyboard-accessible EN/JA panel in all
native editors. Concept help also appears as collapsed **Explain this** disclosures
beside hub preference, route decisions and diagnostics. Curated concepts live
in `src/learning/content.ts`; result-specific disclosures display the existing
engine's reasons, not AI-inferred causes. Help does not change configuration
or silently enable a learning mode. References load only after deliberate
selection; external references remain blocked by the desktop host.

Three routing exercises in `src/learning/exercises.ts` cover Virtual WAN, VNet peering
and Full Hybrid connectivity. These legacy content/assessment fixtures remain
tested; their JSON draft picker is no longer learner-facing. Each pins its rubric version, owned endpoint
IDs/addresses, requirements, preparation, concept links and hints. The VWAN
starter intentionally has unassessable propagation scope; absence is not
taught as verified isolation. Tests accept a one-hub or multi-hub repair,
direct peering or NVA transit, and hub attachments or direct peering respectively.
There is no reference-topology equality check.

Six EN/JA connectivity exercises in `src/learning/connectivity-exercises.ts`
cover explicit private-subnet egress, UDR precedence over NAT Gateway, independent
LB probe/client NSGs, public VM ingress permissions, original DNAT return ownership
and unknown internal LB backend health. They use fixed original IPv4/endpoint
bindings and configuration-only packet predicates. Unknown health, allocation,
mapping or filtering cannot certify either connectivity or isolation. Supported
repairs are open-ended; no guest/listener or live-session readiness is certified.

The lazy, non-modal learning sidebar runs the **Routing foundations** track's
revised Azure networking journey from `curriculum-v2.ts`: twelve linear chapters,
79 assessed tasks and 1,445 XP, with mixed/full belt checkpoints through black.
Topics progress from peering, Firewall/UDRs and Standard/secured Virtual WAN
through static VPN, BGP, ExpressRoute resilience, VPN backup, NVA HA and
multi-hub handover. This is the only supported learning journey.
`runner.ts` is the single progression authority: scoped
setup, observation, direct-peering configuration plus engine outcome, open-design
requirements, and quizzes unlock the next task only after a passing current
check and explicit **Next**. Loading/preparation earns no XP. The root keeps task/completion
and pause/resume state across native editor switches. Compatible completion and
linear position restore after reload from the bounded browser-local ledger.
Raw JSON, raw requirements,
exercise selection menus and engine payloads are not exposed in the sidebar.
Confirmed **Load practice network** validates the starter using the shared
worker before opening a **protected practice workspace**. Opening/resuming the
sidebar does not reload or reset a canvas; loading a starter always confirms
replacement of any existing practice edits.

**Learning tracks**, shared by the optional sidebar and status details, lists
Routing foundations as **Available**, with **DNS and name resolution** and
**Application delivery** explicitly **Planned**. Planned entries have no playable
course, progress or unlock action and never change routing completion totals.
The header, status details and completion view scope claims to Routing
foundations. The catalog/overview remain off the normal startup graph; the
header reuses lightweight course metadata. Existing course/storage/assessment
identities and all first-earned awards are unchanged; see the
[track compatibility policy](src/learning/AUTHORING.md#track-scope-and-compatibility).

**Show me where** resolves typed action IDs and exact entity/table/route/prefix
parameters, not translated labels, selectors from content, coordinates or
synthetic clicks. Native adapters select/frame the source object and open its
inspector or context menu. Nested destinations are outlined when the learner
opens the submenu. Matching prefix candidates are outlined together; an absent
prefix highlights the exact subnet table instead. Dashed learning outlines are
pointer-transparent and separate from routing/path evidence. They follow
scroll, resize, pan/zoom and inspector movement; missing, disabled, covered or
closed targets get an explicit reason and an explicit reveal retry. Navigation
never mutates topology, awards credit or answers quizzes, and never costs
points. Focus stays put unless **Focus highlighted control** is requested.
Guidance dismisses an occluding workspace-controls pane without changing its
saved preference; it can still be reopened explicitly. Observation requires
**Record inspection: prefix** inside the exact scoped native routes inspector.
Its token cannot carry across tasks, revisions, replacement or replay.

Pending checks and passing candidates bind the live editor's monotonic revision,
practice scope, runtime session, course/content/task and assessment version.
Edits, edit/undo, reset, pause and provider changes abort or discard old evidence.
Unknown/incomplete/unsupported engine assessments never pass; quizzes have
answer-specific retry feedback. Unmet flow feedback names required inspection
waypoints in both directions, without exposing engine IDs or JSON. Explicit
advance focuses the next task or completion heading when the replaced button
loses focus; ordinary renders and canvas interactions do not move focus.
Completed-task review is historical, not proof
that today's canvas is still valid. Explicit lesson replay preserves history
and cannot emit duplicate completion events. Newly inserted/revised unmet
tasks gate the next uncompleted task even if later historical records exist.

Routing foundations always uses `azure-routing-v2`, without an edition selector.
The Original and Scenario editions are retired; their useful source fixtures
remain for engine and runner regression coverage. Existing v1 records, including
legacy enrollment and completions, remain readable and available in backups,
but grant no current-curriculum points, belts or task credit. Mixed histories
retain their current-curriculum progress without conversion. Existing protected
practice networks are not deleted. Starting the current journey from an old
practice draft requires the normal explicit starter/replacement confirmation.

Mixed flow requirements can declare
`applianceChain: { forward: ["firewall-id", "sdwan-id"], reverse: ["sdwan-id", "firewall-id"] }`.
Each leg contains 1-16 distinct original appliance IDs, with explicit order
independently authored for both directions. This is an allow-only assertion;
it cannot be combined with legacy appliance/Firewall waypoint policy fields.
A complete delivered trace must contain each declared leg's ordered sequence
in `traversedApplianceIds`. Additional intermediate appliances are permitted;
this is an ordered waypoint requirement, not an exact-hop-count assertion.
Unknown original owners and VWAN-only providers return **not assessed**.
Subnet UDR policy selected at an appliance's hosting subnet takes precedence
over same-VNet/direct-peering and automatic topology-chain shortcuts. None of
these checks asserts live Firewall rules, vendor SD-WAN behavior, HA health,
convergence timing or preservation of existing sessions.

The root owns one separate practice canvas in
`network-simulator:practice-workspace:v1`, including stable course/scenario IDs,
the native document, active/resume state and the normal return provider.
Normal document keys (`vwan-visual-topology:v1`, `aznet-visual-topology:v1`),
selection and preserved-original archives are not practice save destinations.
VWAN layout mode/positions and mixed-network node `x`/`y` coordinates remain
inside their respective native documents. Display preferences stay shared.
**Return to my design** and **Resume practice** keep independent undo/redo stacks
during the same page session; reload restores documents/layouts, not undo stacks.
An active saved practice resumes on ordinary reload. Explicit mode, sample and
shared-snapshot links take precedence and leave practice available to resume.
Panel reopen and instruction navigation do not reload a starter; only confirmed
starter loading replaces the previous practice canvas.

Initial practice persistence must succeed before a starter opens. Subsequent
save failures keep the latest practice in memory with a visible session-only
warning; it remains resumable for export before reload. Damaged practice is
preserved and blocks replacement until confirmed **Discard practice workspace**,
which deletes only the practice-canvas key, not drafts, achievements, preferences
or normal designs. An origin-wide exclusive Web Lock
(`network-simulator:practice-writer:v1`) now protects both practice persistence
and guided awards. A second tab remains a reader until the owner returns to its
normal design, discards practice or closes. Pausing the sidebar does not release
an editable practice canvas. Resume acquires ownership and adopts the latest
saved canvas only when this tab has no unsaved local edits. Missing/rejected
Web Locks fail closed for practice; normal designs remain available. Expected-raw
comparisons additionally refuse stale/old-client writes. No synchronization of
independently edited normal designs is claimed.

Guided history uses `network-simulator:learning-progress:v1`, envelope and award
policy version 1, bounded to 2,048 completion events and 1,000,000 characters.
Completion identity is `(courseId, taskId, assessmentVersion)`; first completion
per `(courseId, awardId)` supplies immutable historical points, including retired
tasks. Reassessment grants no duplicate credit. Current task/check identities
gate unlocks and mastery checkpoints; belt names/order, thresholds and checkpoint
identities come from the lightweight declarative course profile. Published point
changes never reprice history; changed thresholds/checkpoints may leave an honest
gap. Totals and belts derive from this ledger, never an incremented mutable total.

The shared header shows **Not signed in**, a labeled belt icon and points in
Full Hybrid. Optional details show point/checkpoint gaps, storage scope,
single-writer recovery, first-award policy, backup, retry and scoped reset.
Damaged/unavailable records are not presented as zero earned credit. Quota-failed
accepted events remain session-only and exportable, never reported as durable.
Known conflicts refuse completion/advance and preserve originals. Confirmed reset
rechecks the confirmation snapshot and removes only guided history/points.
Status details and explanation bodies load on demand to preserve startup budgets.
Earning Black Belt shows the AzNetSim achievement badge in the belt celebration.
The same PNG remains downloadable from learning status for existing Black Belt
profiles, including retained historical awards. It uses the shipped blue app icon
and requires no sign-in, external issuer or learner-data upload. The downloadable
image is a self-reported curriculum milestone, not a verified credential or
official certification; sharing it does not change progress or award points.
The artwork's ribbon names the track, **Azure Routing**, without a certification
disclaimer on the image. **Learning status > Achievements & badges** shows earned
and locked belt milestones, points, next-belt checkpoint gaps and the unlocked
Black Belt download. It derives awards from the existing course-scoped ledger;
retained achievements do not claim completion of newly added or revised content.
Planned tracks are informational, with no fabricated progress or badges.
Unavailable history is explicitly unknown, not zero progress. The explanatory
scope text stays in the app rather than on the shareable artwork.
**Challenge history and updates** is accessible directly from initial Learning
status without opening the learning runner or changing practice/progress. Both
entry points share the same history table, with explicit New/Updated labels,
highlighting and an **Only show new or updated challenges** filter. Added
challenges and revised completed editions count as updates; unknown historical
editions are not guessed. Start/replay actions open a modal naming the challenge
and explaining preserved awards and separate practice-load confirmation. It
captures keyboard focus and Cancel/Escape restores the originating button.
Learning tracks and Advanced options use a single divider, not stacked borders.
The six-mission curriculum (#184) provides the complete local white-to-black
practice path, not Azure certification or evidence of educational effectiveness.
Independent subject-matter/novice evaluation remains #181/#160.
The original course/task/award identities and 175 first-earned preview points are
retained, as are the first 24 tasks' 550 points. Advanced gateway/WAN content
assesses diagnosis of preconfigured transit/intent, not an unimplemented
gateway/hub-configuration guidance adapter. Exact Default-table requirements and
both-direction Firewall waypoints prevent route-presence or bypass-only passes.
Exact current-route and forward/return checks, supported alternative repairs and a complete
real-control journey are covered by the learning unit/browser suites.
Complete EN and JA native-control journeys, plus keyboard transition and
dark/narrow/reduced-motion samples, are technical regressions rather than human
usability or learning outcomes. #181 records the qualification and #160 retains
the explicitly pending opt-in human study. Exact hub-table guidance (#204) and
a less-scaffolded transfer diagnosis (#205) remain tracked enhancements.

Retained legacy progress uses `aznet-simulator:practice:v1` in localStorage, independently
of normal topology saves: at most nine 200,000-character drafts within the existing
1,000,000-character aggregate storage limit, twenty recent
attempts per exercise and a retained latest practice achievement. Attempts
include rubric/grader versions, timestamp, engine revision fingerprint and hint
use. Partial, unknown, malformed, mismatched or cancelled evaluations cannot
award a practice pass. Historical achievements remain explicitly unverified;
older rubric/grader awards request reassessment rather than becoming current
certification. Finishing later unsuccessful attempts does not erase a prior
practice achievement.

The sidebar does not write or reset this legacy ledger. Retained
progress is per browser origin or Electron profile, **not encrypted,
account-backed or synchronized**. The status panel provides an original-byte
legacy backup; legacy attempts/drafts grant no guided-course credit. Guided
reset never changes those bytes or the visual workspace. This legacy ledger is
not uploaded. Optional signed-in curriculum history synchronization is a
separate service described in [cloud accounts](docs/cloud-accounts.md); it does
not verify awards. No Azure resources are created and basic help/grading requires
no AI subscription. Server-verified awards remain outside this implementation.

### Small-corpus authoring rules

Keep concept IDs stable and source content independently authored with concise
EN/JA text, scope/uncertainty and references. Increment the content version when
its meaning changes. Exercise revisions must identify learning objectives,
owned endpoints, explicit supported assertions, preparation and hints; increment
the rubric version when requirements change. Never add an interpretive goal as
if the engine can grade it. Add focused tests with an unmet or unassessable
starter, materially different passing designs, and failures/unknown coverage.
Review content and assistance policy before expanding the corpus; local hints
are permitted and recorded, not grounds for a trusted certification claim.

## Explicit public ingress and DNAT

Cross-premises VPN overlap NAT is a separate, bounded feature: see
[VPN overlap NAT](docs/VPN-OVERLAP-NAT.md) for native-provider boundaries,
gateway/connection inspectors, BGP translation and the optional `vpnPacket`
simulation contract. It does not enable VPN Internet breakout or legacy-v1 NAT.

The packet probe selects an original **public-IP frontend** separately from an
external Internet address. Standard static IPv4 VM frontends map to the original
private NIC address and preserve the client source. Associated subnet/NIC NSGs
must allow the private tuple; absent or default-only NSGs do not publish a
public VM listener. An arbitrary Internet-to-private-workload probe does not
select that mapping. NAT Gateway never publishes unsolicited ingress.

Original Firewall/NVA detail controls declare frontend allocations and bounded
TCP/UDP DNAT rules: explicit source CIDRs, unique rule priorities, frontend
ports, original workload/NIC/IP-configuration targets and translated ports.
First matching priority wins; unknown captured rules are not permissions.
Frontends may share the **same router's** SNAT pool or backing NIC association,
not another service's allocation. Editing and native save/load retain original
service, rule and target identities. Removing a target prunes dependent rules
without deleting shared frontend allocations.

Firewall public DNAT also translates the client source to an illustrative
address in its original **AzureFirewallSubnet**, preserving the source port.
Backend NSGs compare that subnet domain, not the Internet client or a predicted
instance allocation. NVA rules explicitly preserve the client source or SNAT to
the original private interface. Platform public-IP mapping and original NVA
inbound NSGs precede guest DNAT; outbound NSGs see its post-guest private tuple.
Public NVA VM interfaces require NSG permission too. Missing backing NICs remain
unassessed. A denial stops packet evidence at the enforcement stage while
retaining native routes.

Replies are conditional on this allowed new flow and must reach the original
translation owner before inverse mapping. Private source translation routes
back to that original interface/subnet; preserved-client NVA responses require
an actual route through the NVA. Black holes, bypasses, extra routers and
more-specific routes that distinguish possible Firewall instance addresses are
reported rather than silently applying an inverse. NAT Gateway's precedence for
**new outbound** flows does not replace an existing VM/router ingress-response
owner. Nothing certifies a listener, guest firewall, health or application
delivery, and there is no persistent/live session ledger.

Public VM mappings use native v2 original identities. Appliance DNAT forwarding
and return assessment use native-v2 original appliances and routes. Secured-hub
private interfaces, private/forced-tunnel DNAT, multiple translating services,
IPv6 and vendor-specific policies remain
unassessed or separate work. Current cloud capture/Bicep and existing practice
rubrics do not claim these new declarations; #135 tracks their integration.
Candidate exercises include absent/default/explicit ingress NSGs, Firewall
source-subnet filters and preserved-client NVA asymmetry, not new graded badges.

Reference: [Azure Firewall NAT behaviors](https://techcommunity.microsoft.com/blog/azurenetworksecurityblog/azure-firewall-nat-behaviors/3825834).

## Original regional Standard Load Balancer

Optional `inventory.loadBalancers` retains one original VNet/spoke owner,
public **Standard static public-IP** or private subnet frontends, original
VM/NIC/IP-configuration backend pools, TCP/HTTP/HTTPS probes with explicitly
declared healthy/unhealthy/unknown status, ordinary TCP/UDP rules and affinity,
specific inbound NAT, and public outbound rules. Shared service and allocation
IDs survive native saves and subnet/detail views; deleting an original backend
or frontend prunes dependent associations rather than inventing substitutes.

Public initiation selects the original public-IP allocation from an explicit
Internet client. Internal initiation selects
`{kind:"load-balancer",loadBalancerId,frontendId}` from an original private
workload. It requires the existing native route to the private frontend and a
reachable, non-translating return to the original client. Frontends do not add
BGP/UDR routes. Backend-to-own-internal-frontend access is explicitly blocked.
Extra appliance/gateway translation stages are unassessed.

Each ordinary rule independently checks original backend addressing, declared
health and probe NSGs before displaying **known eligible** backends. Probe
transport filtering uses Azure's `168.63.129.16` source and TCP for TCP/HTTP/HTTPS,
not a simulated HTTP listener or live probe timer. An associated subnet/NIC NSG
must independently permit client data to the mapped private backend tuple.
Unhealthy/denied probes cannot select a new backend; missing health, address or
filter evidence remains unknown. Selection hashes stable original references
and the declared five-tuple/client-IP affinity for **illustration**, not Azure's
proprietary algorithm, an observed selection or existing-flow migration.

Ordinary non-floating rules preserve the client source and map frontend address/
port to an original backend. Inbound NAT targets its specific association without
consulting health probes. Only reachable symmetric responses conditionally
inverse-map the original frontend owner; return black holes and unsupported
additional translating routers cannot claim an inverse or application delivery.
Native-v1 retains private spoke frontend routing but does not invent direct NIC
Internet return/egress paths.

On native-v2 direct Internet routes, new-flow precedence is selected router/UDR,
then Standard NAT Gateway, instance public IP, and public LB outbound SNAT.
Explicit outbound rules use supported original primary IPv4 associations;
ordinary public rules may supply implicit SNAT unless disabled. Internal
frontends and inbound NAT alone supply no egress. Unknown primary role,
membership/rule completeness, incompatible or missing allocation and ambiguous/
unsupported coverage remain unassessed. Address/port allocation and capacity
are illustrative. Explicit outbound rules require disabling overlapping inbound
rule SNAT. This precedence never replaces an established LB ingress response.

Public HA ports are rejected. Direct frontend-destination HA/Floating IP
mapping remains unassessed; it is not ordinary DNAT. The separate bounded
UDR steering slice below preserves the original destination.
Basic/Gateway/global LB, IPv6, VMSS orchestration, proprietary hashing, live
health/sessions, SNAT exhaustion and L7/WAF are outside this slice. #135 still
tracks allowlisted Azure capture/import/Bicep and new graded-learning integration.

References: [components](https://learn.microsoft.com/en-us/azure/load-balancer/components),
[outbound rules](https://learn.microsoft.com/en-us/azure/load-balancer/outbound-rules).

### Interface-aware NVA private transit, TwoNics and Active-Active (#750 Phases 1–3)

Native v2 NVA VMs may opt into `interfaceRouting`; omission preserves legacy
single-interface behavior. Its `interfaces` reference original backing
workload/NIC/IP identities and optional LAN/WAN display roles, never duplicated
address stores or extra appliance VMs. The original appliance address/subnet
must match a declared interface.

Explicit `guestForwarding` (`enabled` / `disabled` / `unknown`) and
`guestTranslation` (`none` / `declared` / `unknown`) are authored guest assumptions, not
inferred from Azure IP forwarding or captured VM images. Enabled guest `routes`
use LPM and select an original `egressInterfaceId` with `nextHopKind: azure`,
or discard with `nextHopKind: drop`. Missing routes drop; equal-specificity
alternatives and missing interface ownership remain unassessed.

UDRs can resolve either original interface address. The selected egress
subnet's Azure routes remain authoritative; route loops, forwarded peering
gates and independent reverse lookup are retained. Native hops and packet
steps expose `nvaInterfaces` (ingress, egress, guest route ID). Inbound and
outbound subnet/NIC NSGs use their actual respective interfaces and tuples.
Unknown guest translation does not certify post-guest tuple values. Whole-VM
failure applies to both NICs.

The localized private-transit gallery sample is tested from its shipped JSON
through native forwarding, packet checks, worker/MCP and browser persistence.
VNet detail shows one original VM, LAN/WAN NIC roles and a compact separate
guest-route disclosure; configuration can toggle routes and guest forwarding.
Native JSON retains all declarations. Bicep starters do not deploy equivalent
VM/NIC/guest settings, and captures do not reconstruct guest state.

Phase 2 adds **opnazure-twonics.json**, preserving one original WAN-primary
VM and its trusted LAN NIC. Windows routing through the firewall is explicitly
opted in; detaching the route table leaves a created-but-unassociated table.
The more-specific management-source Internet exception is evaluated independently.
The sample's optional manual guest DNAT is **not** the source template's
`InboundDNATTargetIP` automation (which is Active-Active-only).

For `guestTranslation: declared`, existing `inventory.routerSnatPolicies`
(`nva-snat`) must name `egressInterfaceId`; matching forwarded workload tuples
use that actual private interface, followed by its one directly associated
Standard static instance public IP. A public IP on the NVA does not translate
an unchanged workload source. Existing `routerDnatPolicies` (`nva-dnat`) name
`ingressInterfaceId`; optional `sourceTranslation: interface` additionally
requires `sourceTranslationInterfaceId` matching the selected guest egress.
Public platform mapping precedes guest DNAT; WAN inbound and LAN outbound NSGs
use the appropriate pre/post-translation tuples. Conditional responses reverse
only that flow's mappings and independently evaluate guest and Azure routing;
a failed or bypassing reply is not optimistic success.

Unknown guest translation/forwarding, unknown capture egress, ambiguous routes
and missing original public mappings remain unassessed. Interface-bound NAT
is read-only in the compact disclosure and authored in native JSON; legacy
single-interface NAT forms are not offered for these appliances.
The TwoNics slice does **not** qualify arbitrary interface-aware NAT Gateway/public-LB chains,
BGP/overlay combinations, Gateway LB/VXLAN, guest policy,
OS readiness, CARP/pfsync/XMLRPC, observed health or session continuity.

Phase 3 adds **opnazure-active-active.json**: two original dual-NIC NVA VMs,
one nonfloating internal HA-ports LAN pool and one compatible public WAN pool
on the same original VMs. Management inbound NAT, floating service and outbound
SNAT remain intact. Native admission allows nonfloating `haPortsForwarding`
only with explicit original interface-qualified ownership; legacy unqualified
shapes keep their previous boundaries. Original selected LAN evidence is
resolved by the complete workload/NIC/IP reference, never by VM name alone.

Forwarded workload Internet egress applies declared guest WAN SNAT then the
exact WAN public LB outbound mapping; NVA-originated outbound is distinct.
The public service selects independently and preserves its floating tuple at
WAN filtering before explicitly declared guest DNAT. Optional LAN source
translation establishes return to the selected firewall; preserved-client
return is independently routed and can fail. The two LBs do not share modeled
hashing, guaranteed symmetry or guest/session state. Health and NSG permission
are per original interface; whole-VM failure applies to both. Unknown guest or
health evidence never supplies a successful selection. VNet detail shows compact
LB rule modes and original NIC memberships under one VM. Native/packet, built
worker/worktree stdio and bilingual browser tests use the shipped JSON.
These are authored steady-state assumptions, not live Azure proof; Gateway
LB/VXLAN, arbitrary additional translators and BGP/overlay remain unassessed.

### Bounded internal HA-ports NVA forwarding (#245)

Native topology v2 and the platform's flow/route checks and packet predicates
support the legacy single-NIC slice with one internal Standard LB/frontend/pool
and one floating HA-ports rule. Use the existing frontend's private IP as a
subnet UDR `VirtualAppliance` next hop. The rule declares `haPorts: true`,
`floatingIp: true`, protocol `all`, frontend/backend ports `0`, and
`haPortsForwarding: "preserve-tuple"`. The last field explicitly declares
modeled guest forwarding; merely importing an Azure HA-ports rule does not
establish that assumption.

Each pool member must retain original workload/NIC/IP-configuration identities
and match a single-NIC/single-IP `nva-vm` backing device's private IP/subnet.
The existing probe declarations supply unverified healthy/unhealthy snapshots;
probe NSGs are checked separately from client-data NSGs. Unknown eligibility
fails closed, and no known-eligible backend stops the new flow. Eligible members
are selected by stable original-ID order for illustration, not Azure hashing.
Disabling a selected NVA's forwarding does not silently change declared health.

For an authored whole-VM failure, set `simulatedVmFailure: true` on the original
native v2 `vnets[].appliances[]` entry with `kind: "nva-vm"`. This is distinct
from disabling forwarding or changing a probe snapshot. It preserves all
configuration and probe declarations, excludes the failed NVA from LB backend
eligibility, blocks associated NIC/direct endpoint and transit forwarding
(`dropped-vm-failed`), and withholds its ARS/VWAN NVA BGP advertisements.
`simulation.nvaBgpPeers[originalApplianceId][]` reports `state: "vm-failed"`;
the outer BGP neighbor reports `availability: "unavailable"`, not a new
platform result status. Remove the flag to restore configured behavior.
This models a failed/restored configuration snapshot, not elapsed convergence,
live probe health, guest recovery or session continuity. MCP capabilities and
mode-only `get_schema.inventoryShapes.nvaVmFailure` describe the field; no new
tool, request envelope or contract version is required.

Forwarding resolves the VIP to the original NVA without DNAT or SNAT and keeps
the route table's next hop as the VIP. Native `hops[].haPorts` and
`packet.haPorts` identify the frontend, rule, pool, eligible/selected original
backend and probe evidence. The packet view exposes both independently traced
legs, tuple preservation and symmetry; `requiredBackend` can bind that original
NVA backend. A different return NVA/bypass cannot pass the configured predicate.
Conditional response permission does not establish a live NVA session.

The same original NIC/IP backends may also belong to at most one separate
public outbound-only Standard LB in the same VNet. This bounded exception needs
one public frontend with a known Standard static public IP, one known pool
containing exactly the internal pool's original tuples, and explicit TCP/UDP
outbound rules referencing that frontend/pool. No probes, load-balancing rules,
inbound NAT rules or unknown rule/membership state are allowed on that second
LB. This qualifies each NVA's own directly routed Internet SNAT independently
of the private LB's declared health; it does not compose public inbound traffic
or workload-transit Internet egress with HA selection. It adds no guest SNAT,
Azure cross-LB symmetry or session-resilience guarantee.

The original `tests/fixtures/ha-ports.ts` qualifies workload-to-branch and
workload-to-workload paths, declared standby selection, independent return
faults and an unaffected local witness. This is not a published learner mission;
curriculum guidance/questions and award compatibility remain separate gates.

Outside the explicit original Active-Active composition documented above,
nonfloating HA ports, multi-NIC backends, additional backend NAT policies and
workload-transit Internet egress remain unassessed. Multiple internal
frontends/pools, multi-IP NICs, arbitrary shared-backend LBs/NAT chains and
ambiguous/missing ownership are not qualified by either slice.
No probes/timers, Azure hashing, convergence, backend OS readiness,
VMSS orchestration, state replication or session continuity are simulated.
Azure supports more layouts than this intentionally bounded first slice.

Reference: [HA ports and configuration-specific symmetry](https://learn.microsoft.com/azure/load-balancer/load-balancer-ha-ports-overview).

## Clients and data flow

| Client | Execution and persistence | Network / privilege boundary |
| --- | --- | --- |
| Web | Existing UI/engines and diagnostics workers remain browser-local. `src/platform/browser.ts` adds a separately tested worker contract adapter for new consumers; the existing UI is not wholesale migrated to that facade. Recovery stays per browser origin; explicit file saves use browser capabilities or downloads. | Website loading needs connectivity; this is not offline fresh-navigation support. Optional configured cloud accounts provide explicit topology storage/sharing and signed-in curriculum synchronization. They are not simulation backends. Azure captures are imported files, not direct browser CLI access. |
| Local MCP | `platform-dist/mcp.cjs`, Node workers, process-local jobs/evidence. No file, Azure, shell or UI mutation tools. | Stdio only; no HTTP listener. Your selected AI provider can receive tool inputs/results. Local MCP does **not** make hosted Copilot offline. |
| Windows desktop | Packaged React UI/assets in Electron; isolated Node workers and deliberate file dialogs. Same native JSON and existing capture review. | Renderer has no Node, filesystem or generic IPC/process API. Anonymous startup/local modeling make no automatic HTTP(S) requests. Optional signed-in cloud access uses the main-process API broker; the renderer stays network-locked. No updates, telemetry or crash uploads. Feedback/share-link features are disabled. Azure collection uses its separate local read-only CLI broker. |

File operations use the [document lifecycle contract](docs/document-lifecycle.md):
desktop paths stay behind document-bound main-process tokens, and browser
overwrite authority stays with the original private handle and file revision.
Neither exposes arbitrary renderer paths or a generic shell capability.

Simulation remains local in all three clients. Browser/desktop flow exports
render locally on demand; MCP rendering uses bounded, process-local jobs and
expiring artifact chunks, not file writes or uploads. Execution budgets are
defined in `platformLimits`; render budgets in `capabilities.rendering.limits`,
both in [`contract.ts`](src/platform/contract.ts). Job retention is enforced by
[`platform/jobs.ts`](platform/jobs.ts) and
[`platform/render-jobs.ts`](platform/render-jobs.ts).
Cloud consent, account isolation and conditional ETags remain separate from
these local jobs. Cloud sharing scale and restore assumptions are documented
under [cloud operations](docs/cloud-accounts.md#operational-evidence-and-follow-ups).
Signed distribution remains #146, subject to its publisher, cost and
exact-artifact approval gates; it is not enabled by these contracts.

Core/Node bundle import guards reject React, browser locale state and browser
worker dependencies. Presentation helpers accept a renderer rather than reading
mutable browser state. UI English/Japanese labels remain client-local; machine
evidence uses the engines' canonical English prose and identifiers. The optional
contract locale does not mutate global locale or change routing decisions.

## Contract v1

[`src/platform/contract.ts`](src/platform/contract.ts) defines supported versions,
capabilities and limits. This example uses platform contract version 1; newer
application/DNS declarations require the separately described v2 contract.
Discover capabilities at runtime; an explicit incompatible version is rejected.

```json
{
  "contractVersion": 1,
  "operation": "simulate",
  "document": {
    "mode": "full",
    "topology": {
      "version": 2,
      "kind": "azure-network-topology",
      "name": "Empty example",
      "vnets": [],
      "vwanHubs": [],
      "udrTables": [],
      "vnetPeerings": [],
      "erLocations": [],
      "erLinks": [],
      "erGlobalReachLinks": [],
      "sites": [],
      "vpnConnections": [],
      "siteLinks": []
    }
  }
}
```

The sole simulation mode is `full`, using native
`version: 2, kind: "azure-network-topology"`. Old modes and native v1 topology
JSON are rejected explicitly. Platform contract versions 1 and 2 are separate
from topology version 2. Desktop acquisition retains `vwan` for selected-WAN
capture and `full` for resource-group capture; these collection scopes are not
simulation providers. `validate` returns an admitted native
document; `simulate` adds engine tables; `evaluate` also requires explicit goals:

- `flow`: unique ID, owned source/target, concrete source/destination IPv4 and
  `allow`/`deny`. Native endpoints use `{kind: "subnet", vnetId, subnetId}` or
  `{kind: "site", siteId}`. Subnet-free VNets additionally use
  `{kind: "vnet", vnetId}` with an address in their declared IPv4 space;
  require `capabilities.vnetAddressSpaceEndpoints`. This is address-space
  routing, not a fabricated subnet/NIC/workload or packet/application endpoint.
  Exact-table queries retain their existing subnet/hub owners.
  An optional `requiredFirewallHubId` (VWAN) or
  `requiredApplianceId` (Azure-network) checks modeled inspection.
- `route`: unique ID, exact IPv4 prefix, `present`/`absent`, and table identity.
  VWAN uses a hub ID plus optional `hubTableId`; Azure-network uses its exact
  simulation subnet table key (the original subnet ID). For an Azure-network
  hub assertion, use the original hub ID as `table` and explicitly set
  `hubTableId` to an exact owned table ID. The mixed engine maintains separate
  Default/custom/None RIBs; legacy `vwanHubRibs` remains its Default projection.
  `hubTableId` never falls back to a subnet table. Missing owners, unknown
  scopes and retained unsupported hub-table/policy/attachment configuration
  remain `not assessed` for both presence and absence. Native documents and
  unknown extension fields are preserved; retention is not semantic support.
- `packet`: unique ID, a supported `packet` request, fixed original
  `sourceAddress`/`destinationAddress`, and `configured`/`blocked` expectation.
  Optional `requiredBackend` binds an original workload/NIC/IP-configuration
  triple and its exact private `address`. Place these goals in `requirements`,
  not the top-level simulation-only `packet` field. `configured` requires
  supported forward mapping/routing/filtering and a supported symmetric response;
  `blocked` checks proven initiation denial, not a broken or unknown response.
  Missing/changed identities and unknown health/allocation/policies never pass.

Each goal is `satisfied`, `violated` or `not assessed`, with evidence/reasons.
Missing or ambiguous ownership, unobserved imported controls, incomplete
convergence or unsupported inspection never become a passing grade.
Alternate valid designs are accepted against goals, not compared with one
reference JSON. Unknown top-level/request/goal fields are rejected.

These are steady-state configuration assertions, not observed Azure packet
delivery, runtime firewall/NAT/session enforcement, bandwidth/SLA or convergence-time guarantees.
HRP edits reevaluate immediately without Azure's possible route-bounce behavior.

Plain JSON admission bounds depth (32), aggregate values (100,000),
arrays (4,096), input (4 MB), total hub/VNet/site/workload/NIC/public-IP nodes
(512) and goals (64).

## Mixed hub tables and original workload detail

The contextual mixed hub editor exposes custom tables/labels and attachment
association/propagation. Labels are case-sensitive, association selects the
ingress lookup table and None suppresses propagation. Branches associate with
Default and share effective propagation destinations; branch edits synchronize
those destinations without silently changing captured/unknown provenance.
An unknown hub-table scope requires the explicit **Use edited hub table scope**
action; simply adding or renaming a table does not certify captured completeness.
Remote label propagation uses the original hub/table/route identities.

**Workspace controls > Capability coverage** inventories dedicated VWAN,
classic and mixed capabilities with explicit native-model limits. The same
matrix is exposed by MCP capabilities. Both native formats remain authoritative;
no second editable graph or automatic cross-format conversion is introduced.

Mixed hubs reuse the dedicated VWAN HRP selector, including local/remote
preference and the distinction between VPN gateways and NVAs. Hub-owned maps
are assigned to exact ER/VPN IDs or the original attached VNet ID, independently
on ingress and egress. VNet policies include its spoke NVA advertisements.
Integrated SD-WAN bypasses hub maps, but supports site policies. Static VPN
prefixes bypass BGP policies. Summaries retain contributors for forwarding;
aggregate holes remain unreachable. Mixed ER exports use selected associated
table routes, including remote and VPN origins, subject to existing ER scope,
Global Reach and private-ASN rules. Hub/site export feedback is bounded to 64
passes; incomplete or cyclic selection cannot certify any routing assertion.
Mixed ER link weights remain effective within ER selection; ASPath hub
preference still compares path length first.

The original `vpnConnections` collection retains its IDs and default VPN
meaning. Optional `transport: "SDWAN"` requires a BGP-enabled hub target;
`learnSiteRoutes` and `propagateDefaultRoute` expose hub branch controls.
ER hub links accept the same optional learning/default controls. Optional
`allowBranchToBranchTraffic: false` suppresses branch-origin hub exports, not
hub learning, VNet connectivity, site links or independent Global Reach. This
is route-propagation control, not a packet ACL. Site inbound local preference
defaults to 100 and is reset at inter-router boundaries; outbound local-preference
assignments are rejected. The existing native rule/ASN validator remains shared.

An original appliance can set `vwanBgpEnabled: true` to peer with its hosting
VNet's attached hub. BGP and IP forwarding must also be enabled; its original
ASN, advertised prefixes/attributes, overlay links and VNet connection are
reused. No duplicate router/site is created. The NVA inspector and connection
inspector expose these controls; hub/site policy markers retain exact owned
connection IDs, keyboard activation and rule previews.

Custom tables combined with routing intent and unsupported static hub next hops remain
not assessed in the Full Hybrid provider. The bounded single-hub local Firewall subset
and per-direction inspection predicates are documented in
[static Firewall routing](docs/hub-firewall-static-routing.md). Unknown propagation and incomplete table
scope remain conservative; retained source is not proof of isolation. Bicep
starters explicitly warn about omitted hub policies, branch controls and NVA
peerings; native JSON/share URLs preserve them. Dedicated controls and native
v2 documents remain available, without a retired provider selector or native v1
runtime conversion. Supported Internet egress and NSG packet
contracts are described here; public ingress and Standard Load Balancers have
their separate bounded packet contracts above.

Optional `topology.inventory` contains `workloads`, `nics` and `publicIps`.
A workload has `id`, `name`, `nicIds` and an optional existing router
`backingDeviceId`. A NIC has `id`, `name`, an original
`owner: {kind: "vnet", id}` and `ipConfigurations`. Each configuration
has `id`, `name`, a real owned `subnetId`, optional `privateIp` and optional
`publicIpId`. Public-IP records have `id`, `name` and optional `address`.
Entity IDs are unique, IP-configuration IDs are scoped to a NIC, and addresses
may be absent but are never synthesized. VNets explicitly declare
`subnets: [{id, name, prefix}]`.
Private addresses must be usable in one owned subnet and must not duplicate
another NIC, private endpoint or independently represented router. A workload
cannot span network owners; one router backing identity is not a second router.

**VNet detail** is available for selected VNets and their context menus
in Full Hybrid. It edits the original saved graph, reuses its native
simulation and preserves entity IDs and overview coordinates. Search caps
visible cards/endpoints at 100; NIC associations remain explicit. Unknown or
unsupported services are not displayed as healthy discovered inventory.
With inventory present, VNet/subnet prefix text commits atomically on blur so
incomplete keystrokes cannot invalidate owned addresses. Native JSON preserves
the inventory; Bicep starters explicitly warn that they do not deploy it.

`simulate` accepts an optional `packet` (not an evaluation requirement):

```json
{
  "source": {"kind": "workload", "workloadId": "vm", "nicId": "nic", "ipConfigurationId": "primary"},
  "target": {"kind": "external", "address": "20.50.60.70"},
  "protocol": "tcp",
  "sourcePort": 49152,
  "destinationPort": 443
}
```

Either endpoint may reference an owned workload IP configuration. Only explicit
public IPv4 external addresses and TCP/UDP ports 1–65535 are supported.
Private/connected destinations and known public-IP associations are not
reclassified as Internet. The result's `packet` section preserves endpoint
identities and independently reports forward/reply `reachable`, `unreachable`
or `not-assessed` routing, original route/edge/table references and five-tuples.
Without supported translation, reply routing is a separate hypothetical probe.
Explicit direct Standard NAT Gateway (including public prefixes) and instance
public-IP egress expose illustrative SNAT tuples and `conditional-response`
inverse mapping, not unsolicited Internet initiation. Private subnet defaults
are preserved exactly; an Internet route without an outbound method is blocked.
Selected UDR/router/gateway routes precede source-subnet NAT.

Either private endpoint may instead be an explicit test assumption:
`{"kind":"subnet-host","owner":{"kind":"vnet","id":"original-vnet"},"subnetId":"original-subnet","address":"10.1.1.4"}`.
This additive packet endpoint creates no workload, NIC, IP configuration or
allocation. It supports native-v2 ordinary VNet subnets only, reusing native
owner-aware forward/reply routing and declared subnet NSG evaluation. Original
owner/subnet binding, Azure usable addresses and known allocations are checked;
infrastructure, delegated, overlapping and dedicated service subnets are
rejected. The UI suggests network-base plus four, skipping declared allocations,
but neither suggestion nor admission proves that an address is free in Azure.
Hypothetical hosts do not infer NIC filtering, guest/listener readiness, service
membership, translation or application delivery. Internet/service mappings stay
unassessed, and a permitted subnet NSG alone cannot certify a configured flow.
Exact workload identities and curriculum observation keys remain distinct.

For private native-v2 probes, either endpoint may also be
`{"kind":"site-host","siteId":"original-site","address":"172.22.1.10"}`.
The address must belong to that original site's prefixes; overlapping addresses
never select a different site. Site-to-site, site-to-workload and
site-to-hypothetical-subnet TCP/UDP probes reuse native routing and declared
Azure filters without requiring an LB or Application Gateway. No on-premises
host inventory, filter permission, listener or application delivery is inferred;
unknown filtering cannot satisfy a configured-packet requirement. Internet and
service mappings are unassessed. A VPN NAT boundary still requires the separate
original connection/direction-bound `vpnPacket` request.

Optional `inventory.routerSnatPolicies` reference one original `hub` or
`appliance`, never a copied router. `firewall-network-rules` supports Standard
static `publicIpIds`, optional `privateRanges` (default `IANAPrivateRanges`:
RFC1918 + RFC6598), and declared `zoneRedundant`. Custom exclusions replace the
defaults; never/always sentinels are `0.0.0.0/0` and `255.255.255.255/32`.
`nva-snat` declares one source/destination CIDR and TCP/UDP matching rule, with
explicit `sourcePrefixes`, `destinationPrefixes`, `protocol` (`tcp`, `udp`,
`any`) and router `publicIpIds`. Matching guest traffic SNATs to the original
private interface before its public outbound mapping.
NVA rules reference native-v2 appliances. Known StandardV2 instance mappings are unsupported.
Unknown captured subnet NAT associations remain unknown even with a declared
NIC/router public pool; explicitly resolve the subnet association before
claiming an ultimate public mapping.

Classic non-zone-redundant Firewall + Standard NAT Gateway uses an illustrative
Firewall **private** handoff then the NAT Gateway public address, not two public
NATs. Router responses independently check routing back to the original NIC
after inverse translation, including declared static discard/next-hop rules.
Unknown allocations, multiple-router NAT, unsupported forced-tunnel translation,
custom Firewall exclusions combined with NAT Gateway, StandardV2/IPv6/NAT64,
application-rule proxying, dynamic ports/capacity/timers remain unassessed.
For private SNAT, the configured interface is only a representative of backend
allocation. Translation is `snat`, `none`, or `not-assessed`; `egress` separately
distinguishes configured, blocked, legacy-implicit and unknown behavior.
Public-IP association alone establishes neither inbound DNAT nor a listener.
Delivery and guest/firewall readiness remain not assessed; supported NSG denial
is reported separately from routing and translation.
The MCP schema and bounded `packet` evidence section expose the same contract;
web workers, Node workers and offline Electron use the same adapters.
Node/browser jobs have a hard 15-second ceiling and 8 MB result ceiling; callers
can lower them. Node worker heaps are bounded (192 MB old/32 MB young generation),
with at most two active workers. Cancellation terminates computation; capacity
is released after worker termination. Timed-out/cancelled/output-limited jobs
mark unchecked goals `not assessed`, never partially passed.

Node/MCP handles are process-local, limited to eight and expire after ten
minutes. Completed and cancelled jobs still occupy retained slots. Use
`release_job` after retrieving evidence and starting any required renders;
it cancels unfinished work, waits for worker termination and removes the handle
and evidence. Unknown, already released and expired handles are errors.
Existing independent render jobs and artifacts remain usable. Active-worker
capacity and retained-result capacity have separate error guidance; cancellation
alone does not free a retained slot.
Evidence handles are not resumable computation or a semantic cache.
The document revision is an informational non-cryptographic fingerprint,
not a provenance/security hash. Existing UI diagnostic continuation remains
available through its existing UI, not this initial service contract.

### Original subnet/NIC NSGs

Optional `inventory.networkSecurityGroups` contain original `id`, `name`, `rules`,
optional `region` and `rulesStatus: "unknown"`. Rules declare unique names/IDs and
direction/priority pairs (100–4096), inbound/outbound direction, allow/deny,
TCP/UDP/any, source/destination IPv4/CIDR selectors and individual/ranged ports.
`inventory.nsgAssociations` bind one original `{kind:"spoke"|"vnet",id}` owner and
`{kind:"subnet"|"nic",id}` target to an `nsgId`, or preserve `status:"unknown"`.
No copied subnet/NIC or inferred association is created. Legacy optional absence
survives round-trip; removing an original target prunes its association, not
unassociated original NSG resources. Known GatewaySubnet/AzureFirewallSubnet
customer NSG associations are rejected; captured uncertainty remains visible.

`packet.nsg.forward`/`reply` report `allowed`, `denied` or `not-assessed`, ordered
checks, original owner/target, NSG/rule ID, priority, direction and five-tuple.
Outbound checks run NIC then subnet before public SNAT; inbound checks run subnet
then NIC on private tuples. Original NVA backing subnet/NIC checks surround
declared private guest SNAT. An unknown NVA interface/NIC or earlier translator
does not establish filtering permission. A deny stops packet-tuple evidence,
not the underlying native effective routes. `packet.security: "denied"` means
an NSG denies this new initiation; an NSG allow never certifies full security,
guest forwarding, a listener or application delivery.

Built-in defaults retain priorities 65000/65001/65500. VirtualNetwork is resolved
from original owner and native local/peering/BGP/UDR scope, never blanket RFC1918;
incomplete coverage remains unknown. Internet excludes known scoped VNet prefixes.
AzureLoadBalancer allows only explicit health-probe context, not arbitrary public
clients. Dynamic tags/ASGs and unsupported protocols remain unassessed, never
wildcard-allowed. Illustrative translated address/port domains are compared as
domains, not exact allocated values.

Each invocation is a fresh initiation against the current topology. For a fully
NSG-allowed flow, a response may reuse its bounded hypothetical flow record,
reversing known enforcement tuples without applying new reverse-initiation rules.
Unknown return translation prevents exact response NSG evidence. No persistent
session ledger, Azure state inspection or timer/capacity behavior is modeled.
Standard public VM/LB ingress's associated-NSG requirement is service-specific;
its context is not generalized to all internal/outbound flows. Standard LB
backend admission is service-specific, including internal frontends; actual
public ingress and LB forwarding use their separate bounded engines above.

The graded connectivity catalog includes explicit egress and separate LB
probe/client permission lessons. NIC-versus-subnet denial and response-versus-
reverse-initiation remain additional candidate lessons, not separate graded badges.

References: [NSG processing and statefulness](https://learn.microsoft.com/en-us/azure/virtual-network/network-security-groups-overview),
[ordered subnet/NIC processing](https://learn.microsoft.com/en-us/azure/virtual-network/network-security-group-how-it-works),
[service-tag scope](https://learn.microsoft.com/en-us/azure/virtual-network/service-tags-overview),
[Firewall subnet restrictions](https://learn.microsoft.com/en-us/azure/firewall/firewall-faq).

## Local MCP / Copilot skill

Prerequisites: **Node 22+** and an MCP-compatible AI client. Choose one installation:

- **Portable package:** download a published **Local MCP server** release
  (`mcp-v<version>`) from [GitHub releases](https://github.com/erjosito/vwan-visual-topology/releases?q=mcp-v).
  This is the MCP package, not the Windows installer or a promotion receipt.
- **Source checkout:** use a trusted checkout, restore dependencies with `npm ci`,
  then run `npm run build:platform`. `npm run mcp` starts the standalone stdio
  server from the repository root. `.github/mcp.json` declares that local server.

The [independent release pipeline](docs/releasing.md) publishes the portable
package without building the web app or Windows installer.
Extract into a new directory, run `npm ci --omit=dev --ignore-scripts`, and
configure the client to launch `node` with the absolute path to `mcp.cjs`.
For example, merge this entry into your client's MCP-server configuration
(the surrounding property name can differ by client):

```json
{
  "mcpServers": {
    "azure-network-simulator": {
      "command": "node",
      "args": ["C:\\Tools\\AzNetSim-MCP\\mcp.cjs"]
    }
  }
}
```

For source builds, use the absolute path to `platform-dist/mcp.cjs` instead.
Both `node_modules` and `platform-dist` are generated, gitignored directories:
a fresh checkout or worktree must restore dependencies and build its own platform.
If startup reports `MODULE_NOT_FOUND` before the MCP initialize handshake,
check the configured entry path first. Run `npm ci` and `npm run build:platform`
in the intended checkout, then restart the server. Building one worktree does not
repair a registration pointing to another checkout. Keep `mcp.cjs`, `worker.cjs`
and `render-worker.cjs` from the same build; prefer a portable package at a stable
path if the development worktree will be removed.
The repository allowlist includes `query_evidence` and `release_job`, so clients
can inspect scoped evidence and reclaim retained jobs without restarting.
Review/enable the server through your client's trust flow; configuration does
not grant blanket permissions. Node must be on the client's PATH, or `command`
must be the absolute path to its executable. The server uses stdio, not a URL
or hosted endpoint.

Restart the client/server to use the new package; web and Windows releases do
not replace an already-running MCP process. To update, extract the new package
into a separate directory, restore its dependencies, update the configured path
and restart. Do not mix files from different versions.

For a first simulation, ask the connected client to:

1. Read `get_capabilities` and `get_schema` for the intended topology mode, using
   the schema's native example rather than inventing fields.
2. Run `start_simulation` with `operation: "validate"`, then read `get_job`.
   Correct admission errors before interpreting routing results. Retrieve any
   needed evidence, then `release_job` to free the validation job's slot.
3. Run `operation: "evaluate"` with explicit supported flow or exact-route
   assertions. Read the job and bounded evidence, distinguishing pass, fail
   and unassessed requirements. Results model steady-state configuration, not
   live Azure delivery or convergence.
4. Retrieve needed evidence and start any required renders before calling
   `release_job`. Cancel unwanted computation with `cancel_job` if its
   not-assessed result must remain available; release it when no longer needed.

The tools do not deploy Azure resources or edit an open canvas. Although the
server runs locally, tool inputs and results may reach your selected AI provider;
local MCP does not make hosted Copilot offline. Follow your data policy.

The simulation tools are `get_capabilities`, `get_schema`, `start_simulation`,
`get_job`, `get_evidence`, `query_evidence`, `cancel_job`, `release_job`. They provide native examples,
bounded JSON evidence chunks (up to 16,000 characters), explicit job status
and requirement assessments. Concatenate all requested chunks before parsing
JSON. `get_job.sections` lists sections present in that result. Its `limitations`
summary contains at most 20 entries; retrieve the `limitations` evidence section
for the complete list, and `routingLimitations` for available typed routing
coverage records. `get_evidence.available` distinguishes absent optional sections
(`false`, JSON `null`) from present empty arrays (`true`, JSON `[]`).
Existing section names, offsets and chunk limits are unchanged. Transport
buffering is bounded independently of job admission.

### Topic-specific schema discovery

`get_schema({mode, topic})` returns an independently usable JSON Schema (Draft 7),
without the large legacy capability/example response. Topics are `request`,
`requirements`, `endpoints`, `packet` and `evidence-query`. Omit `topic` to retain
the existing authored examples and notes. Mode-specific flow endpoints preserve
original ownership fields; packet source/destination shapes distinguish
destination-only services. Requirement variants include flow inspection,
exact-table routes, packet backend bindings and VPN tunnel eligibility.

The request envelope reuses the MCP transport definition, with typed requirements
and packet endpoints for discovery. Response metadata distinguishes platform
contract versions (1/2), native topology versions (1 for VWAN, 2 for Azure/Full
Hybrid) and the installed engine revision. Compatibility notes explain operation
gates and provider-specific unassessed cases.

Coverage is **structural**, not authoritative semantic admission. IPv4 validity,
ownership, unique IDs, waypoint compatibility, operation gates and aggregate
budgets still require shared validation. `document.topology`, `application` and
`vpnTransition.previousTopology` are explicitly opaque: complete native topology
and application JSON Schemas remain deferred. Retrieve authored examples for these
fields and run `operation: "validate"` before interpreting results. An accepted
schema does not prove modeled support, passing requirements or live delivery.
`evidence-query` describes the selector, not the handle/pagination wrapper.

### Targeted retained evidence

Use `query_evidence` on a finished job to retrieve one existing assessment or
an original owned route table without downloading the entire result section.
It does not recompute routing, create an assessment or mutate retained evidence.
Select exactly one of:

```json
[
  {"kind":"assessment","assessmentId":"original-requirement-id"},
  {"kind":"routes","table":{"kind":"subnet","vnetId":"original-vnet-id","subnetId":"original-subnet-id"},"prefix":"10.50.0.0/16"},
  {"kind":"routes","table":{"kind":"hub","hubId":"original-hub-id","tableId":"defaultRouteTable"}}
]
```

Pass the selector as `query` alongside the job `handle`. Standalone VWAN uses
hub tables only; Hub-and-Spoke/Full Hybrid support owned subnet and hub tables.
Hub table IDs are explicit, including custom tables; there is no fallback to
Default or another owner's table. Optional `prefix` is an exact canonical IPv4
CIDR match, not a destination lookup, containment test or longest-prefix match.
Omit it to retrieve the whole selected table.

The response echoes the selector, source revision/engine and result status.
`jsonText` contains only the selected evidence and its coverage/limitations,
plus job errors. Concatenate chunks using `offset` / `nextOffset` before parsing.
Limits are 1-16,000 characters, default 8,000, so even one large assessment can
be retrieved without truncation. **`complete` means retrieval completion;
`scopeComplete` describes modeled coverage, not live delivery or a new grade.**
An assessed violation is still a complete assessment.

`available:false` means the requested assessment or simulation evidence is
missing, with an explicit reason; it never certifies absence of a route.
A valid owned table with no matching prefix is `available:true` with empty
route collections, and can still have `scopeComplete:false`.
Subnet queries preserve native table metadata, inactive routes and separate
suppressed BGP/peering collections. Hub queries preserve native decisions and
all their selected/alternative candidates, or mixed-provider BGP entries and
their original `preferred` flags. No candidates are re-ranked.

Azure route queries reuse the existing exact-table coverage rules and scoped
limitations. Assessments retain their original outcome, reasons and coverage;
when no scoped coverage exists, limitations are conservatively document-wide
and labeled as such. VWAN table coverage and convergence remain explicit.
Malformed/combined selectors, mismatched owners, unknown tables, invalid prefixes
and out-of-range offsets are errors. Released/expired/unknown job handles are
errors as before. BGP peer inspection and arbitrary JSON paths are not supported;
`get_evidence` remains unchanged for full-section exports.

### Animated flow artifacts

The path explorer offers **Export flow diagram** for an individual owned pair
in either native provider. GIF and animated SVG loops last 1.5 or 2 seconds;
PNG exports a still frame. Both clients use the same logical export scene and
motion geometry, rather than a screenshot of the interactive canvas. Firewall
inspection is expanded as a separate node. Forward/return evidence is independent;
unknown legs have no moving traffic, and blocked legs stop at their last
evidenced node. Up to six directional alternatives are shown without choosing a
favorable ECMP path. Longer paths are rejected rather than silently truncated.
The view does not expand physical interfaces or gateway internals.

MCP workflow:

1. Evaluate an explicit `flow` requirement and retain its job handle and ID.
2. Call `start_render` with `handle`, `assessmentId`, and optional
   `options: {format: "gif", durationMs: 2000, width: 1200}`.
   Once all required renders have started and simulation evidence is retrieved,
   `release_job` may remove the simulation without affecting those renders.
3. Read `get_render_job` until finished; it reports the source engine/revision,
   assessment outcome, per-leg logical nodes, artifact length and SHA-256.
4. Fetch `get_artifact` byte chunks (maximum 12,000 bytes). **Decode each base64
   chunk separately**, concatenate decoded bytes in offset order, then check
   total length and SHA-256. A caller may deliberately save the result.
5. Use `release_render` after retrieval; `cancel_render` cancels unfinished work
   without changing the source simulation.

Rendering is optional and isolated from routing computation. Node uses a bounded
worker with local resvg rasterization and gifenc encoding; no browser executable,
HTTP listener, remote rendering service or shell encoder is required. The web
client uses a local Canvas raster and the same scene/frame/encoding logic.
Static content is rasterized once; only circle pixels change between frames.
GIFs use 20 fps (30 or 40 frames). SVG/PNG require no GIF encoding.

The codec has its own lazy bundle, and capability discovery imports only the
small options contract, not rendering geometry. Export controls remain available
with the workspace when offline; rendering/encoding is loaded on deliberate
export. Measured workspace startup is about 322 KB local gzip with these controls,
so its browser regression ceiling is 325 KB (previously 320 KB). The 140 KB
entry-only ceiling and 1.2 MB raw workspace ceiling are unchanged; both startup
graphs explicitly exclude the GIF codec.

Render limits: width 640-1400, at most ten nodes per lane, 8 MB output,
one active render, four retained handles, 30 seconds per job, ten-minute expiry.
Release artifacts to free retained capacity. Expiry/cancellation never certifies
a flow. Only existing result handles are accepted: no arbitrary HTML, URLs,
filesystem paths, UI mutation or uploads. Labels are XML-escaped.
Explicit browser downloads do not overwrite or import a topology.

Every artifact is **illustrative routing evidence**, not a packet capture,
Firewall permission/session test, live delivery guarantee or latency prediction.
Animation duration is presentation-only. Raster font appearance can differ by OS.

`.github/skills/network-simulation/SKILL.md` guides requirement capture,
validation, assessment and up to three reviewed repairs, followed by explicit
JSON handoff for deliberate UI import. Unsupported goals stay visible.
Actual SDK stdio discovery/assessment/evidence/cancellation is tested.
This is not certification of arbitrary AI-generated designs or a claim that
an interactive Copilot synthesis session has been exercised.

## Windows development build

Supported initial target: Windows x64, stable pinned Electron 42.11.18,
Node 22 for development. Azure integration requires **already installed**
Azure CLI and PowerShell 7 on PATH and an existing authenticated session.
The MVP supports **public Azure only**. Other OSes/clouds are not certified.

```powershell
npm ci
npm run build:desktop
npm run desktop
npm run test:desktop
$env:DESKTOP_EXECUTABLE = Join-Path (Get-Location) 'release\win-unpacked\Azure Network Simulator.exe'
npm run test:desktop
```

`release` contains an assisted per-user NSIS installer and packaged application.
Artifacts are unsigned **development** builds, not enterprise production
releases. The root `package.json` supplies the semantic app/installer version,
starting at `0.1.0`; its installer is `Azure-Network-Simulator-0.1.0-x64.exe`.
Windows resource versions use `0.1.0.0`, and CI verifies those actual resources
and the packaged runtime. Commit a source version bump before building a new
release; publication never changes versions or tested bytes. Publication is a separate manual
promotion of the tested candidate, not an effect of merging or packaging.
See the [release runbook](docs/releasing.md). The application and installer use
the repository's Windows icon resources.

Electron loads local `app://simulator/` assets, not a local HTTP service.
Sandboxing, context isolation, CSP and main-frame/origin-checked IPC are enforced.
Documentation windows have no preload/bridge. External navigation/windows,
webviews and renderer HTTP(S) fetches are blocked. Local docs, samples,
JSON/Bicep/collector exports and existing diagnostics remain available.

Configured Windows builds support optional personal Microsoft cloud accounts:
MSAL Node opens only a validated Microsoft sign-in URL in the system browser,
uses PKCE and a bounded loopback callback, and encrypts the credential cache
with Windows DPAPI. Access/refresh tokens stay in the main process. Cloud library
and learning-progress requests use fixed, schema-checked IPC operations and
the embedded HTTPS API endpoint, not renderer networking. Configuration,
account switching, sign-out and live interoperability qualification are documented
in [cloud accounts](docs/cloud-accounts.md#configure-windows-cloud-sign-in).

The renderer bridge exposes fixed local-file, Azure collection, simulation and
cloud methods declared in `src/platform/desktop.ts`; there is no generic invoke,
shell string or event bus.
CLI reads use a fixed PowerShell wrapper with explicit tenant/subscription.
Collection requires a native confirmation (default Cancel), chosen WAN or
resource group, and read-only existing collectors. Authentication/scope/cloud
checks occur before collecting. No `az login`, `account set`, dynamic extension
installation, elevation or resource mutation is attempted.
The broker/wrapper also override child-process CLI usage telemetry and file
logging to disabled without changing the user's CLI configuration. Chromium
proxy discovery is disabled for local assets; Azure CLI's separate enterprise
proxy settings remain intact.

Metadata reads stop after 60 seconds; collection after 20 minutes; combined
stdout/stderr is capped at 2 MB and not forwarded to the renderer. Final capture
admission is capped at 4 MB. The underlying collector can create a larger
temporary output before rejection; the existing VWAN UI has a narrower 2 MB
file-import limit (Hub & Spoke/Full use 4 MB). Review/import retains those
existing limits; the broker ceiling does not enlarge the UI's admission limit.
Neither ceiling is a filesystem quota.

The standalone `collect-azure-network.ps1` pins an explicit subscription (or
resolves the current subscription once) on every resource read. It projects
allowlisted non-secret fields at the CLI and serialization boundaries. Limits
are 500 subprocesses, 20 minutes overall, 60 seconds per subprocess by default,
2 million stdout characters, 65,536 stderr characters, 6 MB retained projected data and an
8 MB final UTF-8 envelope; command/runtime/output limits can be lowered with
the documented script parameters. Both process pipes are drained concurrently;
timed-out or oversized subprocess trees are terminated. No CLI error text,
credentials, account user records or automatic extension installation is exported.

The existing capture v2 format gains additive `observationVersion: 1`,
selected subscription/tenant/cloud context, configuration completeness,
per-section states and per-NIC observation coverage. Succeeded-empty,
denied, failed, timed-out, truncated, unsupported and not-requested results are
distinct. Collection is non-atomic and completeness is a collector report,
not a certification of the network. Import accepts older v2 captures with
unknown coverage and disables absence-based mismatch claims for them.
Missing/unsupported address ownership stays explicit in import warnings and
`unknownAddressing`: unrepresentable resources/routes are omitted from the
simulated subset, not assigned demo prefixes or endpoint IPs. Partial or
unsupported configurations cannot earn a complete-match badge. Only adequately
covered observations establish absent routes; present legacy observations
remain usable. Preserve the original local capture for its inventory/provenance.

Known credential fields are stripped, but captures still contain sensitive
network/resource identifiers, observations and limitations. Partial captures
retain warnings and must pass the existing importer before handoff.
CLI/auth/permission/cloud/timeout errors remain local and request the user
to inspect the selected scope and existing session.

No live Azure discovery runs at application startup. Tests use mocked CLI
operations and sanitized captures; a user-selected live scope/endpoint-policy
validation remains a release gate. Explicit CLI reads can contact Azure identity
and management endpoints according to the user's existing Azure/cloud policy.
Disabling renderer networking does not isolate the user's CLI from Azure.

### Complete bounded diagnostics measurements

`npm run benchmark:diagnostics -- <output.json>` retains the declared 500/1,000-prefix
source-star and ECMP/N-1 workloads, bounded continuation and wide-reference parity.
`DIAGNOSTICS_ROOT` selects frozen baseline source without changing the harness.
`node scripts/compare-diagnostics.mjs <baseline-source> <baseline-dist> <candidate-dist> <output.json>`
runs six serial alternating SSR pairs and four actual production-browser worker pairs.
It requires clean committed source, verifies immutable artifacts and complete report,
workload and budget identities, and retains individual runs and descriptive ranges.
The browser fixture supplies a valid hub region for native import; its report hashes
are compared separately from SSR. Browser timing includes continuation, rendering and
worker message copies; batch-boundary heap samples are not a true peak-memory bound.
Closed affected-flow disclosures defer DOM mounting, not assessment or report evidence;
expanding them restores every flow and directional trace. Scenario-local parsed route
ranges preserve longest-prefix selection without sharing state across failures.

### Exact web artifact and startup gates

`npm run test:production` serves the already-built `dist` with its SWA static
headers, asset caching and navigation-fallback exclusions. It does not rebuild,
substitute the Vite dev server, emulate Azure authentication/APIs, or claim Azure
compression/latency equivalence. CI runs the existing semantic suite and this
additional exact-artifact suite before uploading/deploying that same `dist`.
Production test traces have a separate output directory so other runners cannot
delete their downloads or traces.

The blocking external `theme-bootstrap.js` resolves stored/system theme before
React/CSS paint without loosening the self-only script CSP. Inactive workspace
JavaScript roots load on demand; presentation styles retain their shared eager
order so popup layering, motion and theme overrides do not depend on visiting
another mode first. This retains shared dependencies, mode-specific state,
recoverable loading/failure controls, native JSON/history and offline workers.

`npm run measure:production -- <output.json>` records the initial referenced
asset graph, settled cold-start JS/CSS requests per mode, first optional-panel
and first inactive-workspace latency, first Japanese switch, and a fresh-context
Japanese initial workspace. `PRODUCTION_ROOT` selects an existing
artifact for baseline reproduction. Gzip sizes are computed locally, not
observed Azure transfers; loopback timing samples are not a network-performance
promise. Compared with the published 8d9d76d artifact, the measured entry graph
fell from 354,192 to about 135,346 local-gzip bytes, and settled per-mode requests
from 354,192 to about 293,995–299,890 bytes. The initial request graph excludes the
inactive workspace JavaScript; the first switch now pays its loading cost. Measured local
ready/panel/switch timings are retained separately, with neither speed nor
peak-memory improvements assumed. CI enforces bounded entry/per-mode byte
budgets and tests defaults/overrides, pre-paint theme, workers, optional panels,
failure recovery and cached offline operations.

The default-English entry and settled workspace local-gzip budgets are now
130,000 and 300,000 bytes respectively (the existing 1,200,000-byte workspace
raw ceiling is unchanged). The shared Japanese catalog loads only for a saved
Japanese preference or an explicit language switch; Japanese startup waits for
it before rendering the workspace. A pending/failed switch preserves the current
language, originals and drafts, with explicit reload recovery. Already-loaded
languages can switch while offline; this is not offline fresh-navigation support.
Japanese startup and first-switch costs are measured separately, not counted as
an improvement to the English budget.

`node scripts/compare-production.mjs <baseline-dist> <candidate-dist> <output.json>`
runs the same measurement harness against immutable artifacts in twenty alternating
AB/BA pairs, isolating each invocation in a fresh browser process. It preserves raw
runs beside the summary, full raw timing arrays, nearest-rank p95, environment
qualifications and artifact hashes. Run it without concurrent local tests/builds.

## Shared samples and workspace evolution

All current workspaces use the same searchable sample gallery, native modal
focus/keyboard behavior, responsive theme styling and load/error feedback.
Catalogs remain capability-specific; the gallery does not convert one topology
schema into another. Loading over an existing design requires confirmation and
offers the existing JSON exporter before replacing the design and undo history.
Closing a pending gallery load cancels it; failed or stale loads cannot replace
the active design. Explicit native v2 sample links retain their admission behavior;
there is no separate H&S/Full selector.

The original #85 shell foundation is now used by #138's single-workspace
rollout described above. Offline Electron and Virtual WAN routing capabilities
use the same Full Hybrid native v2 provider. Native v1 documents are not
converted into runtime documents. Shared presentation does not replace the
native routing/control-plane implementation.

The current roots also reuse `WorkspaceTools` for collapsible/searchable
creation controls and selection-driven context actions. It calls existing
root-owned handlers rather than registering global callbacks or importing
another engine/editor into the entry bundle. Nested actions retain their
current prerequisite/disabled and failure-recovery gates and mount only when
expanded or requested by search. Classic deletion
uses the existing confirmation path. Full Hybrid exposes its implemented
virtual-hub creation; this does not supply missing custom-table parity.

The palette reserves canvas space below the unchanged full-width global bar
on wide screens and becomes a dismissible
non-modal drawer on narrow screens. Explicit opening focuses search; Escape
and the close control restore the opener. A narrow-screen action dismisses
the drawer before opening its editor. Canvas maximization temporarily hides
it without losing its choice. `aznet-workspace-tools:v1` stores only
`open`/`closed`, shared across compatible editors; invalid/unavailable
storage falls back to viewport-appropriate in-session behavior. Searching,
collapsing and inspecting do not modify topology JSON, saved coordinates,
simulation inputs or practice progress.

This shell supports the single-workspace rollout without schema migration.
Global workspace/file/analysis controls and legacy sample shortcuts remain.
Context-action terminology and semantics
remain supplied by their compatible root; no unsupported Internet/workload
controls are advertised.

Object discovery derives a read-only `WorkspaceObject` projection from each
existing editable graph. Provider family, selection kind, opaque ID and (for
classic child devices/subnets) VNet owner ID form a structured identity.
React keys serialize that tuple rather than joining unescaped user IDs.
The projection preserves the existing `ObjectSelection`/`AzSelectedEntity`
payloads; it is not another document wrapper, editable graph or canonical
schema conversion. Both root selection handlers retain explicit route
inspection scope until the user requests a route action.

`Find objects` indexes current canvas-selectable nodes, subnets, gateways,
Route Servers, appliances and links, including disabled devices. Route tables,
route maps and private endpoints still use their existing owner configuration;
discovery does not invent standalone selection handlers for them. Names,
labels, IDs and parent names remain opaque user data. The index is requested
only when its disclosure opens or search needs it; at most 100 matching buttons
are rendered, with a refine-search notice rather than a topology size limit.
Selection clears search and collapses discovery to surface contextual actions,
focusing their heading on wide screens or the restored opener on narrow ones.
No inventory selection changes saved designs, coordinates, undo history or
routing inputs.
Status badges read only enabled flags supported by the corresponding model;
retained extension fields on other records are not interpreted as status.

On short wide windows, a wrapped global/native header can extend beyond the
viewport. The palette then clamps its top to retain at least 240px of usable
height (or the available viewport), temporarily overlapping the lower header
instead of placing all controls offscreen. Normal-height placement stays below
the measured header. Selecting an object scrolls its contextual heading into
the panel before focusing it; both development and packaged Electron exercise
real pointer selection at 1024x640.

## Storage, installation and maintenance

Native topology/workspace and display preferences persist in Electron's local
user-data profile (the product's directory under `%APPDATA%`), separately from
the hosted web origins. Browser/desktop JSON round trips are interchangeable.
Uninstalling/reinstalling must not be assumed to erase saved scenarios; delete
the product-specific profile deliberately if retention policy requires it.
The smoke harness uses its own `test-artifacts/desktop` profiles.

File opens require native dialogs. Exports use save dialogs; captures use a
private temporary directory deleted after success/failure. Normal application
shutdown cancels active CLI work and waits for process exit and capture cleanup;
an OS crash/forced termination cannot guarantee that cleanup. These files are
not encrypted by the application. OS account permissions and disk protection
apply. A user-chosen OneDrive/network/synchronized export location can upload
files independently of the simulator. Do not put confidential captures in
test artifacts, CI artifacts, issues or AI prompts.

There is no automatic updater or background release check. Development updates
are rebuilt/reinstalled manually; export saved JSON before upgrades.
The [desktop operations runbook](docs/desktop-operations.md) assigns repository
maintainer runtime/dependency patching responsibility and response targets,
separates embedded Node/Chromium from system prerequisites, and defines
enterprise install/update/rollback/retention qualification. Named owner/backup
acceptance, target-environment installer lifecycle tests and release approval
remain production gates, not results of packaged-app smoke tests.
Production signing (Azure Artifact Signing or equivalent, publisher validation),
SmartScreen/reputation, final icons/metadata, signed download channel and release
approvals remain external production gates. Signing alone does not guarantee
instant SmartScreen reputation.

## Validation / CI

`npm test` builds the platform and runs the native engine plus platform tests.
`npm run test:platform` covers Full Hybrid parity/round trips, retired-mode and
native v1 rejection, isolated import
graphs/locale, alternative designs, violated/unknown goals, malformed inputs,
worker limits/cancellation and real MCP stdio.
`npm run test:collector` exercises the existing read-only collectors.
`npm run test:desktop-cli` exercises the actual fixed PowerShell wrapper with
mocked CLI responses for expired authentication, wrong tenant/cloud and
explicit read-only subscription scope.
The browser suite includes actual contract-worker parity and cancellation,
alongside existing routing/import/UI regressions.
It also launches real Electron for the offline application-contract workflow.
On display-less Linux runners, run it as
`xvfb-run -a npm run test:e2e -- --workers=2`; the matching Playwright Docker
image used by CI includes Xvfb. Headless Chromium alone does not provide the
display required by Electron. The test itself remains enabled and unchanged.
Native application inventory admission stays on the synchronous import path,
but request/evidence evaluation and detail-only Japanese catalogs stay with
their lazy inspection UI. Both the entry and active-workspace production
asset budgets remain enforced by the existing production smoke suite.

`npm run test:desktop` launches actual Electron and checks Full Hybrid engine
parity, retired-mode rejection, native v2 JSON import/export/persistence,
packaged offline assets, narrow bridge,
renderer Node isolation, disabled outbound integrations and remote-fetch
blocking. The same harness accepts `DESKTOP_EXECUTABLE` to test ASAR packaging
and the external worker resource. It does not authenticate to Azure.
Windows CI builds/tests unsigned NSIS development candidates; Ubuntu retains
the existing web quality gates. Neither job deploys or publishes on merge.
The separate manual **Release** workflow verifies an exact successful main-push
CI run/attempt before promoting its tested bytes. Both jobs must pass for any
release target. Its default preflight has no production side effects; see the
[release runbook](docs/releasing.md) for explicit deployment and publication.

`npm run test:desktop-network` adds an actual Chromium startup-to-shutdown
net-log check, reachable loopback/PAC canary and HTTP(S)/WS(S) probes for both
the app and bridge-free documentation. It also checks the session HTTP(S)
filter independently of CSP. It accepts `DESKTOP_EXECUTABLE`, retains only
synthetic summaries, and deletes its raw log/profile. This is not an OS-wide
trace or live Azure CLI endpoint evidence. See the operations runbook for the
explicit authenticated-capture scope and enterprise network-acceptance gates.
