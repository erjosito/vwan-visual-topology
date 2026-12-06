# AzNetSim project handoff

Prepared on 6 December 2026 for continuing work on another laptop.

## Executive summary

The recent direction is to make AzNetSim a more explainable, usable network
design and troubleshooting tool, rather than simply expand its feature count.
The main strands are explicit DNS/Private Endpoint authoring and evidence,
clearer route inspection, and a single current Learning curriculum with better
guidance and reliable progress preservation.

The best next step is a short human acceptance pass across UI, Learning and
DNS, followed by focused fixes based on the resulting evidence. Passing
automated checks does not settle whether the workflows are understandable or
whether an existing personal workspace behaves as expected.

DNS is one part of that pass, not the only outstanding user action. The
original C04 Learning report still needs the affected saved state to establish
its cause. The new routing matrix is merged but not in the published web build.

## Release and migration state

| Area | Confirmed state |
| --- | --- |
| Published web | v0.14.2 at <https://aznet-simulator.com>, verified after promotion on 4 December |
| Published web source | `1053be6a5b765340272b61e1c4d53445eb0511c1` |
| Web release receipt | [promotion-web-47392808156](https://github.com/erjosito/vwan-visual-topology/releases/tag/promotion-web-47392808156) |
| Current remote main | `80bc1f26fa6c61404520ce24acc95fb8b003de22`, checked on 6 December |
| Main-only addition | Read-only VWAN association/propagation matrix, merged in [#571](https://github.com/erjosito/vwan-visual-topology/pull/571), not deployed |
| Other release targets | Last verified publication was v0.14.0 for desktop, MCP, statistics and user-cloud; no updates to these targets in the v0.14.2 release |
| Microsoft Store | Not changed by this release; current certification status has not been freshly checked |
| Local AzNetSim code | All 35 session working trees clean; all session HEAD histories preserved on origin on 6 December |

The older PE/DNS and UI histories were pushed to
`erjosito-private-endpoint-authoring` and `erjosito-single-row-toolbar`.
They preserve local history, not new outstanding feature deliveries.
One local stash exactly duplicates the already-merged curriculum propagation
fix in [#566](https://github.com/erjosito/vwan-visual-topology/pull/566).

This report is on `erjosito-release-artifact-cleanup`, an older coordinator
branch. Read the report from that branch, but start new implementation from
current main, not from this branch's old application code. Session artifacts,
browser state and credentials are not part of Git preservation.

## Direction of the work

### 1. Explicit authoring and trustworthy evidence

Private Endpoint creation now uses one shared flow from subnet configuration,
the subnet context menu and Tools. Supported Blob authoring captures service
identity, optional private-zone integration and deliberately selected VNet
links. Review does not mutate the document; saving is one undoable edit.
Available-IP suggestions and persistent action controls make the flow easier
to finish.

DNS assessment and DNS configuration are separate. Saved zones and explicit
VNet links are visible on the canvas, but their connectors are not packet
paths. Results distinguish private answers, expected public resolution,
authoritative negatives and insufficient evidence. The public Blob result is
symbolic, not an invented public IP or a live lookup.

The broader DNS/PaaS issues remain open because the implemented slice is not
full hybrid forwarding, service authorization or end-to-end application access.
See [#212](https://github.com/erjosito/vwan-visual-topology/issues/212),
[#213](https://github.com/erjosito/vwan-visual-topology/issues/213) and
[private DNS documentation on main](https://github.com/erjosito/vwan-visual-topology/blob/main/docs/private-dns.md).

### 2. Reduce interface friction without hiding meaning

Recent improvements prioritize inspection in context menus, avoid opening a
configuration dialog immediately after a VNet-to-hub connection is created,
and make WAN nodes smaller and more recognizable.

The next usability question is whether these changes actually reduce the
feeling of an overwhelming interface. Keep
[#228](https://github.com/erjosito/vwan-visual-topology/issues/228) open until
human evaluation supports a conclusion, rather than treating individual UI
changes as proof of overall usability.

### 3. Strengthen Learning before expanding it

Only the current curriculum is playable. Legacy records are retained without
converting them into current credit. Progress restoration, early native path
orientation and actionable configuration feedback have improved.

The four-spoke curriculum now uses the intended Default propagation label.
The proven restored-state diagnostic defect now explains an unexpected saved
UDR table instead of hiding why an otherwise visible inspection cannot pass.
However, the exact original C04 screenshot stall is still unconfirmed:
[#564](https://github.com/erjosito/vwan-visual-topology/issues/564) remains open.
Do not describe that original report as fully fixed.

### 4. Explain routing configuration before adding more automation

The new read-only matrix exposes local association and resolved propagation
targets across a selected WAN, including ID/label provenance and unknown or
managed states. A configuration marker is not proof of learned routes or
packet delivery. Intentional isolation must not be reported as a fault.

The broader evaluation work in
[#568](https://github.com/erjosito/vwan-visual-topology/issues/568) is still
open. The merged matrix is a first inspection surface, not completion of every
research and intent-aware diagnostic requirement.

## Suggested human acceptance pass

These are proposed checks, not claims that you previously committed to each
one. Begin on the published web build. Test the matrix separately on a
source-verified current-main preview, since it is not in live v0.14.2.
Save a backup before deliberately changing an existing workspace or progress.

| Priority / area | What to try | What to evaluate |
| --- | --- | --- |
| 1. UI discoverability | Without agent instructions, find effective routes, DNS assessment, DNS configuration and Private Endpoint creation. Try both context-menu and Tools entry points. | Can you predict where actions belong? Do any menus still feel crowded or misleading? |
| 1. Editing safety | Create a hub connection, edit a PE, cancel a draft, save, Undo/Redo and reload. Repeat on a narrow window and with keyboard navigation. | No unsolicited configuration popup; save actions stay reachable; cancel preserves the original; saved identities and DNS links survive reload without duplicates. |
| 1. Learning entry and progression | Start C01, try early path guidance, then perform the requested native inspection. Continue into the managed WAN lessons. | Guidance explains what to observe; hints/orientation do not award credit by themselves; genuine requested actions advance the lesson without unrelated steps. |
| 1. Learning restore / C04 | Resume your existing progress and retry C04's Partner inspection. If available, use the original affected backup first. | Progress remains intact. If configuration blocks credit, the message names the condition and remedy. Record any remaining stall before resetting or discarding state. |
| 2. Private DNS positive case | Author a completed Blob PE, explicitly choose zone integration and a completed VNet link, configure the client VNet to use Azure DNS, then select that VNet and Blob target under Checks > DNS assessment. | The expected private PE IP is returned. DNS success is not presented as proof of Storage access or routing success. |
| 2. DNS negative / unknown cases | Remove the relevant VNet link; separately try an older document with unspecified client DNS, and a complete linked private zone with a missing authored record and Default fallback policy. | Supported unlinked Blob case: private-resolution assessment fails and symbolic public resolution is expected. Unspecified/custom/incomplete context: not assessed. Missing name in a complete linked authority: NXDOMAIN, not an invented public answer. |
| 2. DNS persistence / visualization | Cancel DNS changes, then apply them, Undo/Redo and reload. Use Fit view and open a saved zone from the canvas. | Only saved changes affect the canvas; unlinked zones remain visible; dashed links mean explicit DNS links, not transit or peering. |
| 3. Matrix on current main | Open it from the original VWAN node in native VWAN and Full Hybrid. Compare local-only propagation with Default-label distribution, same-named tables in different hubs, disabled connections and routing-intent-managed rows. | Scope and provenance are understandable; intentional isolation is not called broken; filters reveal hidden counts; opening/closing the read-only view changes no configuration. |

For the missing-record DNS case, use an authored record in a synthetic private
zone, or deliberately remove the Blob zone-group association first. A managed
Blob A record is generated from the endpoint; deleting a displayed managed
record is not a reliable way to construct an authoritative-negative fixture.

If time is limited, do UI discoverability and one fresh/resumed Learning flow
first, then the positive/unlinked Blob DNS pair. These give the most useful
feedback on the recently shipped work without requiring a large Azure lab.

### Evidence to capture

For each finding, include the exact build/version or source SHA, workspace
mode, language, browser/window size, reproduction steps, expected versus actual
behavior, and a sanitized native topology or Learning backup where relevant.
Screenshots are useful, but saved state is particularly important for C04.
Do not reset progress before capturing the failing state.

Real Azure DNS comparison is a separate, optional qualification step. No new
lab deployment is implied by this report. Synthetic simulator checks and the
documentation-derived rules are not independent live Azure evidence.

## Suggested agent-side next steps

1. **Turn human findings into narrow reproductions and fixes.** Keep one owner
   per coherent change. Prioritize broken editing/restore behavior and
   unrecognized valid Learning actions ahead of further interface expansion.
2. **Finish the C04 diagnosis when the affected backup is available.** Separate
   unmet authored requirements from evidence visibility/freshness defects;
   preserve genuine-inspection and no-credit protections.
3. **Qualify the matrix's human usability, then prepare a later release only
   when requested.** Different bytes must not replace the already-published
   web v0.14.2 under the same version. Main still has version 0.14.2; reserve
   the next version before building a new release candidate.
4. **Reconcile roadmap scope with delivered slices.** Record which parts of
   #212/#213/#568 are implemented versus still proposed, rather than closing
   broad issues because one surface shipped. Use
   [#544](https://github.com/erjosito/vwan-visual-topology/issues/544) to keep
   incremental compatibility and usability work ahead of speculative breadth.
5. **Extend coverage only after the feedback stabilizes.** Hybrid DNS,
   DNS/service Learning evidence and MCP workflows remain staged follow-ups,
   not implied capabilities of the current DNS UI.

No automatic release, Store submission, Azure provisioning or issue closure
is authorized by these recommendations.

## Resuming on the other laptop

Fetch origin and use current main for new work. The local-history preservation
branches are available if an older session needs its exact commits.
Read this report alongside `docs/private-dns.md`, `docs/releasing.md` and the
linked issues. Recheck live release and issue state before acting: this report
is a dated handoff, not a rolling status dashboard.
