# Virtual WAN hub route-table contexts

The simulator supports explicit local hub route tables, connection association,
and dynamic propagation to table IDs and labels. It does not derive these controls
from an effective-route snapshot. See [#22](https://github.com/erjosito/vwan-visual-topology/issues/22)
for the design contract, calibration and scope.

Use **Connect to virtual hub** on a VNet or **Connect to spoke** on a hub to
create a connection without opening an additional configuration panel.
Choose **Configure virtual hub connection** on the connected VNet when you
want to edit its association, propagation or default-route settings.

Choose **Association and propagation** from the **Virtual WAN node's contextual
menu** in standalone VWAN or Full Hybrid to inspect the selected WAN's saved
configuration. The compact read-only matrix groups route-table columns by hub.
Each cell shows **A** for association, **P** for propagation, or both; **?** means
propagation is unknown and a dash means neither is selected. Table identity
includes WAN, hub and table IDs, so repeated names remain separate.

In Full Hybrid, the hub BGP route inspector also includes a collapsed
**Association and propagation** section with the same WAN-scoped matrix.
Expand it to compare saved configuration with the selected table's learned
routes without opening another dialog. VNet row-header tooltips and accessible
descriptions include the VNet address prefixes; the connection search also
matches those prefixes.

Search connections or filter by origin hub, connection type, configuration state,
or propagation table name/ID/label. Counts identify hidden rows and columns.
Hover over row/column headers or cells for raw IDs, case-sensitive labels,
contributing local export tables and unresolved evidence. The same descriptions
are available to assistive technology on focusable headers and cells.
None is shown as a no-propagation control, not an ordinary destination column.
Disabled connections retain their saved settings. Routing-intent policy
expectations remain in connection descriptions without replacing saved/captured settings;
private-intent None is not classified as broken isolation.

Markers describe configuration selection, not learned routes, prefix selection,
packet delivery or live Azure state. Local-only sharing and omitted labels can
be intentional. The inspector does not change configuration, route results,
layout or history, and does not infer uncaptured connection types.

## Model and compatibility

Existing version-1 authored designs without these optional properties retain
Default association/propagation. New designs and imported configurations can use:

```json
{
  "routeTables": [
    { "id": "business", "name": "Business", "labels": ["business"] }
  ],
  "routeTablesStatus": "captured"
}
```

The table inventory belongs to a hub. Each attached spoke, branch connection or
hub-side ER link can retain a separate configuration:

```json
{
  "hubRouting": {
    "status": "configured",
    "associatedTableId": "business",
    "propagatedTableIds": ["business"],
    "labels": ["business"]
  }
}
```

This example is a **VNet** connection. VPN, ER and integrated branch connections
must associate with `defaultRouteTable`, not `business`. Spoke BGP NVAs inherit
their hosting VNet connection's controls; that hosting connection must also
associate with Default. Branches and NVA hosting connections within a hub must
have the same effective propagation destinations, even when expressed with
different equivalent ID/label syntax.

`configured` means explicit model input; `captured` means captured configuration;
`unknown` preserves missing or unsupported controls without claiming reachability.
Known references must resolve in the local hub inventory. Reserved Default/None
IDs are canonicalized; duplicate IDs differing only in case are rejected.
**Labels are case-sensitive and distinct from table IDs and display names.**
Preserve the actual Azure payload, including native `default`/`none` labels;
do not replace them with a portal display label.

Association selects a connection's outbound forwarding table. Propagation
controls where that connection's routes are visible; it does not select the
connection's outbound table. None means no propagation, not no association.
Empty label lists use the Default label unless None is explicit.

## Selection, tracing and inspection

Candidates are selected independently in each table before inter-hub export.
Dynamic remote advertisements follow destination labels, retain their origin
table context, and do not leak into unrelated Default tables. A connection's
propagation label need not exist on an origin table: live Default and custom
VNet-table controls demonstrated this case. In the custom control, explicit
local red propagation was retained while the origin table label changed;
the remote red table still selected that VNet origin. Reverse propagation
remained isolated because the destination no longer carried the red label.
The origin-context interpretation is
conservative when exports are remote-only or multiple origin contexts disagree.
Shared labels on multiple origin tables are supported when the selected origin
choices agree. The live shared-source control selected the SE red VNet in local
and remote red/blue tables; merely adding shared labels without changing the
source propagation preserved red/blue isolation. Conflicting origin choices
still remain **Not assessed**.
Default routes do not propagate between hubs.

VNet ingress and NVA ingress use their connection association. The hub-origin
path selector and BGP-table inspector expose explicit table selection. Forward
and return directions are evaluated independently. Longest-prefix lookup is
performed inside the selected table, not by filtering a preselected global BGP table.

Unsupported static next hops, incomplete inventory/configuration, ambiguous
remote context, and custom contexts involving secured hubs produce **Not
assessed**, not a synthetic network failure or a healthy result. Arbitrary
firewall rules, NAT, sessions and vendor NVA behavior are not certified.

## Mixed-workspace spoke routes under routing intent

The native v2 spoke effective-route projection distinguishes the policy routes
received by a VNet from the hub's learned destinations used for onward forwarding:

| Hub policies | Routes projected to an attached spoke |
| --- | --- |
| Neither | Selected learned destinations from the associated hub table |
| Private only | RFC1918 aggregates (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) and configured additional private prefixes |
| Internet only | Learned destinations, plus `0.0.0.0/0` when the connection enables default propagation |
| Both | Private policy prefixes, plus the opt-in Internet default |

Policy routes use the Virtual Network Gateway source in the subnet table.
An equal-prefix BGP default overrides the System Internet default; UDRs retain
their precedence. Local/directly peered System ranges remain protected and win
longest-prefix lookup against covering policy summaries. Disabling BGP
propagation suppresses these advertisements, and disabling intent withdraws
the derived prefixes without deleting the original learned destinations.
A learned default remains subject to the connection's existing default control.

Do not apply the spoke summary projection to VPN/ExpressRoute advertisements:
Microsoft documents individual learned prefixes for ordinary on-premises
connections. ExpressRoute transit enabled by Microsoft Support is a separate
boundary, not implied support. Policy prefixes do not make uncovered aggregate
addresses reachable; forwarding still needs an actual onward route.

This matrix is documentation-derived regression coverage, not a new live Azure
qualification. Custom secured-hub contexts remain **Not assessed**. The planning
model does not reproduce Azure's irreversible association/propagation changes
or restore previous Azure configuration when intent is removed.
See [Microsoft routing-intent considerations and effective routes](https://learn.microsoft.com/azure/virtual-wan/how-to-routing-policies).

## Capture and comparison boundaries

The read-only collector adds `routingContextVersion: 1` to its existing capture
contract. It projects table identities, labels and static controls, and VNet
association/propagation with explicit provenance. It checks hub BGP inventory;
gateway presence or unobserved branch controls prevents authoritative full-scope
absence claims. No site, advertisement or NVA is fabricated.

An imported design with unobserved branch inputs or unconfirmed WAN transit
controls is also **Not assessed** for path certification, even if its captured
VNet configuration is readable. A structural projection cannot establish that
omitted sources or controls do not affect forwarding.

Effective-route capture queries discovered routable custom tables as well as
Default, never None. It reserves Default coverage at the 100-table global limit
and retains request, time, resource, row and byte bounds. Configuration inventory
remains bounded to 64 tables per hub.

Choose the same table identity in **Azure files > Compare with Azure capture**
and in the design. A missing, denied, failed, stale, unrequested or nonmatching
snapshot is not an empty table. Missing-route claims additionally require
complete authoritative configuration scope, explicit expected prefixes and a
complete expected design. Structural identity, selected next hops and optional
AS paths remain separate comparison dimensions.

An attached capture mapped to a hub is authoritative for snapshot lookup: a
missing selected custom table does not fall back to an older persisted table.
Persisted snapshots remain available for hubs not mapped by that attachment,
with their own collector metadata rather than the attachment's provenance.

Native JSON/storage retain the optional fields and unknown references.
Persisted legacy imports with disclosed limitations but no context metadata
migrate conservatively to unknown. Bicep export rejects custom, static or unknown
controls it cannot emit rather than silently dropping them.

## First-party references

- [Hub association, propagation, labels, None, branch constraints and inter-hub restrictions](https://learn.microsoft.com/azure/virtual-wan/about-virtual-hub-routing)
- [Configure virtual hub routing](https://learn.microsoft.com/azure/virtual-wan/how-to-virtual-hub-routing)
- [Spoke BGP NVA hosting-connection and dual-session requirements](https://learn.microsoft.com/azure/virtual-wan/scenario-bgp-peering-hub#benefits-and-considerations)
- [Configure BGP peering to an NVA](https://learn.microsoft.com/azure/virtual-wan/create-bgp-peering-hub-portal)

The documented portal label spelling is not proof of case-insensitive native
matching. The controlled case-sensitive target-label result and its unchanged
origin-table control are recorded separately in
[#22's calibration evidence](https://github.com/erjosito/vwan-visual-topology/issues/22#issuecomment-6868732333).

## Replay fixtures and calibration status

The [fixture manifest](../tests/fixtures/azure-vwan-contexts/manifest.json) records
SHA-256 hashes of the **published sanitized bytes**, not the original private
captures. The fixtures are executable import/path regressions:

| Fixture | Provenance and expected interpretation |
| --- | --- |
| `native-custom-baseline.json` | Actual two-region red/blue association/propagation and selected local/remote VNet origins. Unknown branch and transit scope is retained, so imported paths remain Not assessed. |
| `native-empty-ne.json` | An actual empty propagation request was accepted and normalized by Azure to Default table ID and lowercase `default` label, with red association retained. This is not an accepted native explicit-empty configuration. |
| `native-none-ne.json` | Actual None propagation removes the NE red VNet prefix from observed local/remote tables while the connection retains red association and its table retains positive SE red input. Unknown scope remains explicit. |
| `native-origin-label-absent.json` | Actual custom-table origin-label fallback: NE red retains SE red while the SE table's red label is absent. The converse SE destination-label isolation is retained, with unknown branch/transit scope. |
| `native-shared-source.json` | Actual shared labels on both red/blue tables and SE red ID plus shared-label propagation. The SE red VNet appears in both colors locally/remotely; opaque branch/transit scope remains Not assessed. |
| `native-default.json` | Actual two-hub collector output from November 14, 2026. Resource identities and public addresses are replaced. Both Default label spellings, unknown branch inputs and the unconfirmed WAN transit flag are retained; paths remain Not assessed. |
| `synthetic-custom.json` | Synthetic business-table association/propagation with two VNets. This is a regression case, not live Azure evidence. |
| `synthetic-isolated.json` | Synthetic None propagation while retaining business association. Forward and return reachability differ. This is not live Azure evidence. |
| `synthetic-mixed-intent.json` | Synthetic custom tables combined with private routing intent. Coverage must remain Not assessed. This is not live Azure evidence. |

The original lab's independent deadline cleanup began during a laptop outage.
Its unexecuted custom controls were not counted as passing. The separately
authorized replacement lab executed the native red/blue, normalized-empty,
None, missing-origin-label and shared-source controls described above. See the
[sanitized live report](https://github.com/erjosito/vwan-hrp-custom-tables-lab-20261114)
for request/accepted/readback evidence, selected VNet origins and restorations.
These fixtures calibrate the tested control-plane subset; they do not certify
unobserved branches, arbitrary enforcement or packet delivery.
