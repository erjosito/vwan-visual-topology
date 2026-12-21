# Single-hub static Firewall inspection and bypass

Both native VWAN providers (`vwan` and `full`) can assess a bounded single-hub
design with an explicitly declared original local Azure Firewall, CIDR static
routes in Default/custom hub tables, and **both routing intents disabled**.
Existing association, propagation and label rules still apply. The diagram and
tables describe modeled routing, not Firewall-policy permission, established
sessions, guest readiness or application delivery.

## Native authoring and API

On the existing hub object, declare the Firewall and use its exact original ID
as the static next hop. The same fields work on `hubs[]` in native v1 and
`vwanHubs[]` in native v2; this fragment is not a complete topology:

```json
{
  "id": "hub-local",
  "firewall": { "id": "fw-local", "name": "Original local Firewall" },
  "routingIntent": { "private": false, "internet": false, "privatePrefixes": [] },
  "routeTables": [{
    "id": "defaultRouteTable",
    "name": "Default",
    "labels": ["default"],
    "staticRoutes": [{
      "name": "inspect-private",
      "destinationType": "CIDR",
      "destinations": ["10.0.0.0/8"],
      "nextHopType": "ResourceId",
      "nextHop": "fw-local"
    }]
  }]
}
```

In the hub configuration dialog, use **Static hub Firewall routing** to declare
the identity and edit routes. In Full Hybrid, each hub route table groups its
name, case-sensitive propagation labels, static routes and removal action
together. Default and None identities remain protected, and tables referenced
by connections cannot be removed. Changing an identity does not silently retarget
old routes: select the new target explicitly. Native JSON import/export and
save/reload retain the original identities, tables and routes. The hub's
effective-route inspector exposes static selection and a separate Firewall
onward-route view.

Declaring or removing the local Firewall preserves the existing table scope,
including hubs without an explicit `routeTables` declaration. Undeclared
optional fields remain absent in the live document used for verification,
not just after save/reload.

For an existing `kind: "flow"` requirement with `expectation: "allow"`, add:

```json
"firewallPolicy": {
  "hubId": "hub-local",
  "forward": "required",
  "reverse": "bypassed"
}
```

Both values must be `required` or `bypassed`. Do not combine this field with
legacy `requiredFirewallHubId` or `requiredApplianceId`. Each direction is traced
independently; a forward-only route does not satisfy an allow requirement.
A missing/unknown Firewall identity cannot satisfy even a bypass predicate.
The MCP tools `get_capabilities` and `get_schema` describe this contract;
`start_simulation`, `get_job` and bounded `get_evidence` expose the same native
simulation/assessment evidence as the local API and browser worker. An already
running older MCP process needs the new built source and a restart.

## Selection and evidence

Longest prefix wins. For equal prefixes, a supported static Firewall route
precedes learned/connected alternatives. After inspection, the engine performs
a **different onward lookup** against original local connected/imported routes,
including routes whose hub-table propagation was suppressed. It does not reuse
the ingress static aggregate or invent a second inspection loop. Missing onward
routes are explicit. Native v1 assesses its enumerated paths; native v2 leaves
ambiguous distinct Firewall onward ECMP choices unassessed rather than choosing
a favorable traffic hash. This is not exhaustive arbitrary ECMP qualification.

Unknown resource/IP next hops, noncanonical prefixes, multiple hubs, static
branch-to-branch inspection, and static/custom inspection combined with routing
intent remain unassessed. Ordinary learned branch-to-branch bypass can still be
assessed. Arbitrary NVAs, inter-hub inspection and live Firewall rules/NAT are
not implemented by this contract. Bicep export is not a deployment-equivalence
certificate for the retained static Firewall design.

## Published example and qualification

The document-derived fixtures in `tests/fixtures/hub-firewall.ts` deliberately
separate three contracts:

| Fixture | What it demonstrates |
| --- | --- |
| `published-vnet` | Trusted/trusted bypass; VNet/untrusted and VNet/branch inspection. Static branch inspection is unassessed. |
| `published-branch` | Trusted and branch more-specifics propagate to Default. An untrusted VNet also associated with Default therefore bypasses to trusted, while the reply inspects. |
| `separate-untrusted` | A distinct untrusted association table restores the intended model matrix: trusted/branch bypass, untrusted/branch inspection and trusted/untrusted inspection in both directions. |

Removing branch propagation from Default alone does not remove trusted
more-specifics visible to untrusted sources. Destination-only lookup cannot
distinguish two sources using the same table. The separate-table variant is a
**simulator candidate for the branch-inclusive design, not a general
live-Azure-qualified recommendation**. A three-VNet reduction has the bounded
observations below.

The expectations are hand-authored rather than generated by the engine under
test. Passing these tests is document-derived model-contract evidence, not an
Azure semantic-fidelity percentage or a live deployment result.

## Bounded live observations (2026-11-16)

[Lab report and sanitized evidence](https://github.com/erjosito/azure-vwan-firewall-static-lab-20261116)
cover one Sweden Central hub, routing intent disabled, Azure Firewall Standard,
and exactly three VNet/Ubuntu endpoints. No hybrid gateway or real branch was
deployed. The original three experiments each ran 24 timestamped TCP/UDP probes
with independent destination receipts and local service-readiness controls.
Firewall policy allowed TCP 18080/UDP 18082 and explicitly denied TCP 18081/UDP
18083 throughout.

| Three-VNet reduction | Observed echoes | Important observation |
| --- | --- | --- |
| `published-vnet` | 16/24 | Trusted/trusted traffic, including deny-control ports, bypassed; cross-domain allow ports worked and deny ports failed. |
| `published-branch` | 10/24 | Shared Default exposed direct trusted /16s to untrusted. Deny-control UDP requests reached trusted guests directly even though their replies failed. Allowed cross-domain TCP also failed. |
| `separate-untrusted` | 16/24 | A separate untrusted source table restored bidirectional allow-port TCP/UDP echoes and deny-control failures; trusted/trusted still bypassed. |

These are observed echo counts, **not pass rates or session-delivery predictions**.
The shared-Default result demonstrates why routing-only `delivered` must not be
read as a successful stateful Firewall session. Firewall-log coverage and its
instrumentation attempts are recorded separately in the report; missing logs
are never evidence of bypass.

The lab found and fixed an ID-only propagation bug: explicit propagation table
IDs with `labels: []` must not implicitly request the Default label. Only a
truly empty set of both IDs and labels retains the legacy Default fallback.
Before the fix, eight of the 36 hand-authored provider assessments disagreed;
after the fix, all 36 matched their routing predicates. This is bounded
model-contract evidence supported by active-table Azure RIBs and traffic,
not a qualification percentage for the engine.

Effective-route calls for the same hub were serialized after concurrent reads
returned misleading identical snapshots. Unassociated Azure tables returned
empty effective RIBs even when configured statics existed; the simulator still
precomputes unused tables. Qualification therefore covers **active source lookup
tables and the tested forwarding**, not exact unused-table API equivalence.
Equal-prefix static precedence, hybrid/branch forwarding, HRP, multi-hub,
routing-intent combinations, arbitrary NVAs and general session behavior remain
outside this experiment.

Official references:

- [Static hub routes](https://learn.microsoft.com/azure/virtual-wan/static-routes)
- [Selective Firewall bypass](https://learn.microsoft.com/azure/virtual-wan/firewall-custom-bypass)
- [Virtual hub routing](https://learn.microsoft.com/azure/virtual-wan/about-virtual-hub-routing)
