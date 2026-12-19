# On-demand best-practice review

Open **Checks > Best-practice review** to review the current design locally.
The review and its EN/JA copy load only when invoked. It does not contact Azure,
scrape documentation, change routes, populate routing-warning badges or award
learning completion.

This is a small curated review, not an Azure compliance claim or proof of
inventory completeness. Results group by rule and outcome with resource counts.
Expand a group for applicability, actual configuration, context, conditional
recommendations, official guidance, pinned evidence and resource/route navigation.
Large groups initially render 25 resources, with explicit incremental expansion.

## Initial rule contract

Corpus `2026-12-19.1`, verified **2026-12-19**, rules version **1**:

| Rule | Observable fields | Conservative outcome |
| --- | --- | --- |
| `er-transit` | Enabled ER connections, gateway receive flags/capture status, hub receive flag and explicit source-hub route-tagging status | Contextual review, never an automatic deviation. Omitted/uncaptured controls or unknown relevant source upgrades are not assessed. Disabled flags do not prove isolation. |
| `er-gateway-subnet-size` | Enabled ER gateway, GatewaySubnet IPv4 prefix, modeled connected circuit identities | Recommend /27 or larger for most designs; /26 or larger with 16 connected circuits. A smaller subnet is a planning deviation, not proof of routing failure. |
| `er-gateway-bgp-propagation` | GatewaySubnet route-table association and `disableBgpRoutePropagation` | A captured disabled setting is a deviation from documented gateway-availability guidance. A missing referenced table is not assessed; no associated table is not applicable. |
| `er-operational-validation` | Presence of modeled ER connections | Live failover, monitoring and management-reachability evidence is not assessed. |

The review does not invent isolation policy, infer upgrades from route maps,
treat receive controls as packet ACLs or routing preference, or claim to know
actual learned remote prefixes. Use **Inspect modeled routes** and existing Flow
tools before deciding whether connectivity changes are appropriate. Imported
inventories and circuit counts can be partial; the recommendations are conditional
on captured/modelled fields, not inferred live configuration.

## Public evidence and deliberate updates

Official Microsoft Learn pages:

- [ExpressRoute virtual network gateways](https://learn.microsoft.com/azure/expressroute/expressroute-about-virtual-network-gateways)
- [Virtual WAN ExpressRoute association](https://learn.microsoft.com/azure/virtual-wan/virtual-wan-expressroute-portal)

The implementation pins the corresponding public MicrosoftDocs/azure-docs
Markdown to commit `c940df72503e05dba9131c4de29e2da9d4c17a69`.
The gateway BGP requirement is in the page's included
[`vpn-gateway-gwudr-warning.md`](https://github.com/MicrosoftDocs/azure-docs/blob/c940df72503e05dba9131c4de29e2da9d4c17a69/includes/vpn-gateway-gwudr-warning.md).
Links provide attribution; the application contains original short explanations,
not an ingested or redistributed checklist corpus. No private corpus is needed.

To change guidance, review the official page and pinned includes, document
semantic changes, update rule/corpus versions and verification date, and run
focused tests plus startup-graph qualification. Do not silently replace advice
at runtime. Retiring a rule leaves previous decisions inspectable until the user
removes them.

## Saved decisions

Recommendations and contextual reviews can be acknowledged or marked as an
accepted design exception, with an optional rationale. They remain discoverable
under **Acknowledged / accepted exceptions**. Unknowns cannot be acknowledged as
successful checks.

`bestPracticeAcknowledgements` is optional, bounded native-document metadata.
It round-trips through JSON/native and cloud document admission without a schema
version bump. Decisions fingerprint rule/corpus version, resource identity,
outcome and the specific relevant configuration/evidence. Name, layout, unrelated
workload changes, language and ordering of connection objects do not invalidate
them. Relevant changes bring findings back to attention. Previous unmatched
decisions remain visible with their rationale and can be removed explicitly.
They do not suppress current findings. Metadata is excluded from routing input.
Saving/removing a decision, and undoing/redoing that metadata-only change, also
preserves an already submitted packet Flow result without rerunning it. This is
limited to review metadata: real topology edits and their undo/redo still
invalidate submitted packet evidence.

Rationale stays in the saved design and therefore travels with any copy the user
exports or shares. Do not enter secrets. No review telemetry or external AI
service is involved.

No live lab is required for this bounded configuration review. Operational
validation remains expressly not assessed rather than inferred from fixtures.
