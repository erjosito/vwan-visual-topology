# Resource-driven private DNS

The first internal evaluator for [#212](https://github.com/erjosito/vwan-visual-topology/issues/212)
is `evaluatePrivateDns(topology, request)` in `src/private-dns.ts`.
It accepts an already-admitted native v1/v2 document as read-only identity context
and a separate, strictly validated version-1 DNS request/configuration.

The native web and Electron editors separate **Checks > DNS assessment** from
**Tools > DNS configuration**. Assessment is read-only and
uses saved configuration. Choose a client VNet and a modeled target from
dropdowns; lookup never requires typing an FQDN. **Configure DNS** opens the
configuration view for deliberate edits. Missing client DNS settings, including
those in older documents, stay unspecified rather than silently becoming
Azure-provided DNS. The assessment shows the current setting and directs users
to configure it explicitly.

Saved private DNS zones appear as global resources below the
network in all three canvas modes. Dashed DNS links show only explicitly declared
VNet links, with unknown completion labeled separately. They do not represent
packet paths, forwarding connectivity or proof of successful name resolution.
Unlinked zones remain visible. Use **Fit view** to include
the entire DNS band. Click a zone, or focus it and press Enter or Space, to open
its records and VNet links in the existing DNS manager. Changes reach the canvas
only after **Apply DNS changes**, with the usual Undo, Redo and reload behavior.
Documents without saved zones do not load the optional DNS canvas scene.
Zones display the official Azure DNS Zones icon. Drag a zone to reposition it,
or focus it and use the arrow keys (Shift for a larger step). Positions are saved
per layout with Undo, Redo and reload support; resetting the layout restores
automatic placement. Moving a zone keeps its declared VNet links attached.
An answer does not establish DNS transport, packet reachability or application
availability. Results invalidate when their configuration or original resources
change. Apply saves one normal, undoable configuration edit.
Closing an unfinished draft requires an explicit discard decision.

The assessment grades **private-zone resolution**, not arbitrary public DNS:
an Azure-provided client with complete zone/link inventory and no initial
matching private-zone link fails that private-resolution requirement. It does
not fabricate an NXDOMAIN response. Custom/unknown client DNS, partial inventory,
unknown matching links, ambiguous authorities, unmodeled fallback and CNAME
handoffs outside the private model remain unassessed.

For an explicitly modeled, completed Blob endpoint in that complete, unlinked,
Azure-provided-DNS case, the typed lookup additionally reports **Public resolution
expected** with `<account>.blob.core.windows.net`. This is a symbolic expectation,
not a live lookup or numeric A answer; no public IP is invented or passed to
routing/packet evaluation. Linked private authorities still take precedence,
including private overrides of the public service name. A linked complete zone
missing its record can return NXDOMAIN, while enabled/unknown internet fallback
retains uncertainty. Public DNS resolution does not establish access or bypass
Storage public-network restrictions. See
[Storage private endpoint DNS behavior](https://learn.microsoft.com/en-us/azure/storage/common/storage-private-endpoints#dns-changes-for-private-endpoints).

This private-zone lookup is **not a general platform/MCP lookup operation or graded exercise**.
The existing Traffic Manager `kind: 'dns'` request and advertised application
providers retain their meanings. Platform/worker admission and native JSON
round trips preserve the optional configuration, but do not evaluate DNS as a
side effect of routing.

Synchronous saved-document admission lives in `src/dns-admission.ts` and
`src/dns-workspace-admission.ts`. The resource catalog, query evaluator and dialog
remain lazy; normal startup does not load DNS lookup or presentation code.
The existing `private-dns.ts` and `private-dns-workspace.ts` exports are retained.
The per-workspace compressed-startup ceiling increases from 300,000 to 303,000
local gzip bytes for mandatory strict admission, not lookup UI. The separated
build measured about 302,000 bytes for hub-and-spoke/Full Hybrid; this is a local
asset-size measurement, not an observed browser delay or Azure transfer size.

## Bounded Firewall DNS proxy assessment

The existing DNS configuration and assessment dialogs also support an original
native-v2 Firewall DNS proxy with one unambiguous original RFC1918 workload
resolver. Firewall DNS settings remain authored in the attached **Firewall
Policy**. DNS configuration adds only custom client server IPv4 addresses and
explicit resolver response declarations. It does not duplicate policy settings.

Under **DNS configuration**, select the client VNet, choose custom DNS and save
its server addresses. Select an original resolver workload/NIC/IP, then declare
an exact query name and one response: positive A addresses/TTL, explicitly
authoritative NXDOMAIN or NODATA/TTL, unknown, or forwarding to an original
Firewall. Saving these declarations is a draft edit; **Apply DNS changes** saves
them together with the existing Undo/Redo and discard behavior. Removing an
original resolver allocation prunes its declarations.

Under **DNS assessment > Firewall DNS proxy**, select the original Firewall,
client workload and modeled target. Explicitly declare whether the selected
client uses its saved VNet DNS settings. VNet configuration alone does not prove
applied guest or NIC DNS settings. Choose UDP or TCP for this independent
assessment. The two protocols do not imply retry or fallback.

The evaluator reports the client-to-Firewall and Firewall-to-resolver paths
separately, including native forward routes, subnet/NIC filtering and conditional
returns. Firewall upstream source/ephemeral values are representative, not an
instance allocation; return routes cover every usable instance address in the
bounded `/24` through `/26` Firewall subnet. A known denied filter or unreachable
path cannot be bypassed by a supplied positive answer. Mixed possible instance
returns remain unassessed. Extra routers and translation stages are unqualified.

**Declared exchange configured** means the supported configuration and both
independent transport legs permit the supplied positive evidence. It is not an
observed response, resolver correctness, live DNS, cached answer or application
availability. Authoritative NXDOMAIN and NODATA remain separate negative results.
Missing settings, legacy custom settings without server addresses, missing answer
evidence, explicitly unknown answers, direct self-forwarding and declared
resolver-to-Firewall loops have distinct evidence. Loops do not invent SERVFAIL.
Known wrong client DNS fails this proxy-path requirement, not global DNS.

All configured upstreams retain individual evidence. With multiple upstreams,
the aggregate always remains unassessed, even if supplied answers agree. No
server selection, health, failover or cache state is simulated. Empty, complete
policy server settings denote Azure DNS, whose transport remains unassessed in
this slice. Public/platform DNS, Private Resolver endpoints and on-premises
resolver transport are also unassessed; they are not fabricated as VM endpoints.

The optional saved fields are:

```typescript
application.privateDns.clients[0].servers = ['10.0.0.4'] // only with dnsServers: 'custom'
application.privateDns.resolvers = [{
  id: 'original-resolver-declaration',
  endpoint: { workloadId: 'resolver-vm', nicId: 'resolver-nic', ipConfigurationId: 'resolver-ip' },
  responses: [{
    id: 'original-response-declaration',
    name: 'app.example.test',
    response: { kind: 'answered', addresses: ['10.2.0.4'], ttl: 300 },
  }],
}]
```

Documents without these fields retain their existing meaning. Lookup does not
reconstruct answers from application `dnsBindings`, an endpoint's IP, private-zone
links in an unrelated resolver context or VNet peering. Optional client/Firewall
A-answer comparisons are explicit supplied snapshots, separate from the proxy
answer and application bindings. No DNS result automatically changes hostname
matching, HTTP retargeting, non-inspected HTTPS destinations or subsequent packet
evaluation.

The same evaluator is available in shared browser workers, headless and local
MCP through a separate contract-v2 `simulate` payload:

```json
{
  "firewallDns": {
    "version": 1,
    "applianceId": "original-firewall",
    "client": {
      "kind": "workload",
      "workloadId": "original-client",
      "nicId": "original-client-nic",
      "ipConfigurationId": "original-client-ip"
    },
    "clientUsesVnetDns": true,
    "name": "app.example.test",
    "type": "A",
    "cache": "fresh",
    "protocol": "udp",
    "sourcePort": 49152
  }
}
```

Supply the normal `contractVersion: 2`, `operation: "simulate"` and original
native-v2 document envelope. This payload cannot be mixed with packet, application,
transition or graded requirement requests. Discover `capabilities.firewallDns`
and `get_schema` topic `firewall-dns`; retrieve the complete bounded
`firewallDns` evidence section before interpreting it. The envelope remains
`not assessed` because DNS availability is never verified.

Service reference: [Azure Firewall DNS settings](https://learn.microsoft.com/en-us/azure/firewall/dns-settings).

## Resources and persistence

In VNet-based workspaces, **Add private endpoint** opens the same authoring
dialog from the subnet context menu, Workspace controls/Tools, or subnet
configuration. Select the VNet/subnet and name, then choose
**Generic / unknown** or **Azure Storage Blob** explicitly. A generic endpoint's
service label never implies a Blob account or creates DNS configuration.

New endpoints automatically prefill the first unused private IPv4 address in the
selected modeled subnet, using the same allocator as Azure Firewall. You can
overwrite it; selecting a different subnet replaces it with that subnet's default.
Editing an existing endpoint preserves its saved address. No suggestion button
or extra click is required.
Allocation skips Azure's first four reserved addresses (including the network
address), the last address, and addresses assigned to modeled NICs, private
endpoints, appliances and private load-balancer frontends. A subnet starting at
`10.2.2.0` therefore starts allocating at `10.2.2.4`, not `.1`. Suggestions are
editable and do not query live Azure availability; an exhausted subnet reports
an error instead of choosing a reserved address.

The action bar stays visible while configuration scrolls. Blob endpoints use
**Next: Review and save**, followed by **Save and close**; review alone does not
save anything. Generic endpoints use **Save and close** directly. **Cancel**
continues to protect unsaved changes with a discard confirmation.

For Blob, enter the storage account name, completion state and optional
**Private DNS zone group**. Choose an existing Blob private zone, or explicitly
create one if none exists, then select the modeled VNets to link. Existing links
keep their current completion, fallback and autoregistration settings.
**Review private endpoint** shows the endpoint, Blob identity, zone group,
new zone and new links without saving. Return to configuration to revise choices,
or confirm **Create private endpoint** / **Save private endpoint** to write them
together as one undoable document edit, referencing the same
endpoint ID. **Edit private endpoint** reuses that identity rather than creating
a second one. Switching to generic removes only that endpoint's Blob identity.
Cancellation leaves both the topology and DNS unchanged.

A zone group generates managed A records; VNet links are added only when explicitly
selected and reviewed. Client DNS settings and autoregistration are not changed.
Manage those deliberately under **DNS resources**, which remains the shared
authority for zones, records and links. A new zone alone does not establish name
resolution. These edits model a design; they do not provision Azure resources.

The strictly validated optional `application.privateDns` extension contains:

```typescript
{
  version: 1,
  configuration: { version: 1, coverage: 'complete', zones: [], links: [] },
  clients: [],              // explicit VNet/spoke owner and DNS-server setting
  registrationLinkIds: [], // at most one registration zone per original VNet
  resources: []             // typed Blob, VM and on-premises DNS identities
}
```

Documents without this extension remain unchanged. No migration adds DNS
settings or assumes Azure-provided DNS for existing networks. Earlier clients
reject the new strict application field instead of silently ignoring it.
Native saves and Undo/Redo retain the full extension; Bicep export explicitly
warns that it does not deploy DNS. Removing original VNets, workloads, private
endpoints or sites removes only their dependent DNS bindings, not the zones.

- **Blob:** declare the storage account name and bind an original private
  endpoint. Its dropdown target is `<account>.blob.core.windows.net`.
  The Azure public-cloud service-name rule maps the lookup to
  `<account>.privatelink.blob.core.windows.net`; this is modeled service
  behavior, not a live public DNS observation. An explicitly assigned Blob
  private-zone group generates its A record from the current endpoint IP.
  An endpoint IP, generic service label or VNet peering alone creates no
  DNS visibility. Completion must be declared; unknown completion cannot answer.
- **VM:** declare a DNS host label on an original workload and enable
  autoregistration on its VNet's zone link. The dropdown derives the qualified
  name. Managed A records are rebuilt from current resources, never saved as
  stale IP snapshots. This bounded subset requires a single modeled VM NIC
  with an unambiguous primary IPv4 and explicit running state. Stopped VMs
  contribute no autoregistered record. Missing primary/running facts leave
  resolution unassessed and managed record coverage incomplete.
- **On-premises:** declare the original site, DNS server name/address,
  hosted zone and host label. The resulting name is selectable, but forwarding
  and resolver transport remain explicitly unassessed. This is a catalog
  declaration, not a working on-premises resolver.
- **Authored records:** exact private A/CNAME record sets also appear
  automatically as modeled DNS targets. Zone names and relative record labels
  are entered during resource/configuration authoring, not retyped for lookup.

Managed record sets use a simulator TTL of 300 seconds; elapsed cache behavior
is not modeled. Conflicting manual/managed names are rejected rather than
overwritten. Autoregistration and zone groups do not create links implicitly.
Unknown/partial link, coverage and fallback settings survive unrelated edits;
they are editable under Advanced DNS settings. The resource catalog is bounded
to 128 identities, and managed records share the evaluator's existing limits.
DNS resource identities and zones also count toward the platform node budget.

The service-name and registration rules follow
[Azure Storage private endpoints](https://learn.microsoft.com/en-us/azure/storage/common/storage-private-endpoints)
and [private-zone autoregistration](https://learn.microsoft.com/en-us/azure/dns/private-dns-autoregistration).

## Input

The low-level evaluator remains callable independently. Its explicit request
is not itself the saved workspace shape:

```typescript
const result = evaluatePrivateDns(admittedTopology, {
  version: 1,
  name: 'app.example.test.',
  type: 'A',
  cache: 'fresh',
  resolver: {
    owner: { kind: 'vnet', id: 'original-vnet-id' },
    dnsServers: 'azure-provided',
  },
  configuration: {
    version: 1,
    coverage: 'complete',
    zones: [{
      id: 'original-zone-id',
      name: 'example.test',
      recordSetCoverage: 'complete',
      recordSets: [{
        id: 'original-record-set-id',
        name: 'app',
        type: 'A',
        ttl: 300,
        addresses: ['10.2.1.4'],
      }],
    }],
    links: [{
      id: 'original-link-id',
      zoneId: 'original-zone-id',
      owner: { kind: 'vnet', id: 'original-vnet-id' },
      state: 'completed',
      resolutionPolicy: 'Default',
    }],
  },
})
```

Owners are original `{kind: 'vnet', id}` identities for native v2, or
`{kind: 'spoke', id}` for native v1. A same-named owner in the wrong provider is
not interchangeable. Every resolver/link owner and linked zone must exist.
Links, not peering, transit, routes or the existence of private IPs, establish
private-zone visibility. The resolver context explicitly declares which DNS
settings are in use; the evaluator does not discover guest/NIC/VNet DNS settings.

Names use the existing ASCII hostname subset: case-insensitive, optional final
dot, no wildcards, URLs, IP literals or search suffixes. Zones and CNAME targets
are absolute multi-label names. Record names are relative to their zone, with
`@` for its apex. CNAME sets have `target` instead of `addresses`; they cannot
coexist with A sets at the same name or with the implicit SOA at the apex.
Each A set is nonempty and contains unique IPv4 addresses. TTLs are per record
set, 1-2147483647 seconds; no cache or elapsed time is simulated.

`configuration.coverage: 'complete'` declares that all relevant private zones
and links for this context are present. `partial` prevents an assessed answer
because omitted configuration could change zone selection.
`recordSetCoverage: 'complete'` separately declares the entire namespace of that
zone is represented by the admitted A/CNAME sets, plus the implicit apex SOA and
empty non-terminals. Do not mark an inventory complete if unsupported records,
wildcards or automatically registered records have been omitted.
`partial` still permits an explicitly present, complete record set to answer,
but an absent set is unknown rather than an authoritative negative.

Unknown versions/fields, invalid references, conflicting names, unsupported
record types and malformed values throw admission errors. Valid but unsupported
evaluation contexts return `not-assessed`; they are not healthy answers or
grading passes. This model contract is not a full ARM deployment validator.

## Results and boundaries

- `answered`, `NOERROR`: all addresses in the terminal A set, preserving configured
  order, TTL and original zone/record-set IDs. Address resolution proves neither
  DNS transport nor reachability of the resulting IP.
- `negative`, `NXDOMAIN`, `negative: 'nxdomain'`: an absent name in a complete
  linked zone with `resolutionPolicy: 'Default'`. An alias chain can terminate
  with this negative answer.
- `negative`, `NOERROR`, `negative: 'nodata'`: an existing apex or empty
  non-terminal has no A set. This is not NXDOMAIN and does not trigger
  NXDOMAIN-specific fallback.
- `not-assessed`, null response code: unresolved public/forwarded names, custom
  or unknown DNS settings, incomplete facts, unknown matching link state,
  overlapping matching zones, unsupported internet fallback, alias loops or
  exhausted hop bounds. No speculative SERVFAIL, public answer or successful
  partial answer is fabricated.

Ordered steps retain queried names, canonical CNAME targets, per-record TTLs,
stable reason codes and original zone/link/record-set references. Each CNAME
target is resolved afresh in the same explicit VNet context, including across
separately linked zones. There is no implicit fallback from one matching
private zone to another; overlapping-zone selection is deliberately unassessed.
Unknown unrelated zone links do not block an otherwise explicit answer.
`NxDomainRedirect` or unknown resolution policy prevents a final NXDOMAIN
claim, but does not invalidate a known positive private answer or NODATA.

The limits are simulator bounds, not Azure quotas: 32 zones, 256 links, 256 sets
per zone, 1024 sets total, 20 addresses per A set and 16 CNAME transitions.
Exactly 16 transitions may reach a terminal answer; a further alias is
unassessed. There are no live DNS requests, public recursion, conditional
forwarders, Private Resolver endpoints, inferred records, DNS transport checks,
application composition, cache history or availability claims.

## Semantic references

Reviewed against Microsoft Learn on 2026-12-03. Focused synthetic tests exercise
these document-derived rules; they are not independent live Azure qualification.

- [Private DNS zone resolution and restrictions](https://learn.microsoft.com/en-us/azure/dns/private-dns-privatednszone)
- [Private DNS capabilities and supported record types](https://learn.microsoft.com/en-us/azure/dns/private-dns-overview)
- [Private-zone VNet links and completion](https://learn.microsoft.com/en-us/azure/dns/private-dns-virtual-network-links)
- [Record sets, relative names, TTLs and CNAME constraints](https://learn.microsoft.com/en-us/azure/dns/dns-zones-records)
- [NXDOMAIN internet fallback and link resolution policy](https://learn.microsoft.com/en-us/azure/dns/private-dns-fallback)
- [Existing names and empty non-terminals, RFC 4592 section 2.2](https://www.rfc-editor.org/rfc/rfc4592.html#section-2.2)
- [NXDOMAIN versus NODATA, RFC 2308 section 2.2](https://www.rfc-editor.org/rfc/rfc2308.html#section-2.2)
