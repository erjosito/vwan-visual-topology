# Bounded private DNS evaluator

The first internal evaluator for [#212](https://github.com/erjosito/vwan-visual-topology/issues/212)
is `evaluatePrivateDns(topology, request)` in `src/private-dns.ts`.
It accepts an already-admitted native v1/v2 document as read-only identity context
and a separate, strictly validated version-1 DNS request/configuration.

This is **not yet a saved-document extension, public platform/MCP operation,
worker operation, DNS authoring UI or graded exercise**. Do not put this request
into native JSON or reinterpret the existing Traffic Manager `kind: 'dns'`
application request. Existing application contracts, advertised providers,
routing, saves and default UI are unchanged. Public discovery, versioned storage,
worker integration and UI require their own subsequent compatibility work.

## Input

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
