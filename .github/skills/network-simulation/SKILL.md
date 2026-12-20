---
name: network-simulation
description: Create or evaluate Azure networking topology JSON with the local simulator MCP. Use for Virtual WAN, hub-and-spoke or Full Hybrid designs, effective routes, modeled forwarding and explicit requirement checks.
---

# Local network simulation

Use the `azure-network-simulator` MCP tools for deterministic results. Do not
invent routing outcomes or replace the engine with your own networking rules.
The server must already be installed/built and enabled; do not silently install
tools, grant permissions or enable an external service.

## Privacy and limits

The engine/MCP run locally, but tool inputs and results may reach your selected
AI provider. Do not claim cloud Copilot is offline or safe for confidential data
merely because the MCP transport is local. Follow the user's data policy.
These tools do not authorize file writes, Azure commands, deployments or changes
to an open simulator canvas. No generic shell or collection tool is provided.

## Workflow

1. Use only `mode: full` with a native v2 topology. Virtual WAN and hub-and-spoke
   are architectures within Full Hybrid, not separate modes. Do not alias retired
   mode values or convert legacy VWAN v1 JSON.
   Discover `get_capabilities` and `get_schema` for Full Hybrid. When
   offered, add `topic` (`request`, `requirements`, `endpoints`, `packet` or
   `evidence-query`) for a compact Draft 7 JSON Schema. Omit topic for authored
   examples. Coverage is structural: topology, application and previousTopology
   remain explicitly opaque; ownership, IPv4 and operation/waypoint compatibility
   still require native validation. Schema acceptance is not modeled support.
   Preserve native v2 topology identities and explicit unsupported behavior.
2. Record every user requirement and assumption. Translate supported goals
   into uniquely identified `flow` or exact-table `route` assertions; list
   interpretive, bandwidth, SLA, firewall-policy and other unsupported goals
   separately. Never silently omit a goal and claim the whole request passed.
3. Construct JSON from the documented example and run `start_simulation` with
   `operation: validate`. Read `get_job`; fix configuration errors before grading.
   Retrieve any needed evidence, then `release_job` to reclaim its retained slot.
4. Start `operation: evaluate` with the reviewed explicit assertions. Read job
   status with sensible waits, not tight polling. Read bounded `get_evidence`
   chunks for failed or unknown assertions and relevant routes. Concatenate all
   chunks before interpreting JSON; a partial chunk is not a complete result.
   `get_job.sections` lists present sections. Its limitations summary is capped
   at 20 entries; fetch `limitations` and available `routingLimitations` evidence
   for full uncertainty/coverage. `available:false` with JSON `null` means an
   optional section is absent, not a verified empty result.
5. Revise at most three times, recording which assumption/configuration changed.
   Cancel unwanted work with `cancel_job` when retaining its result is useful.
   Completed/cancelled jobs still occupy one of eight retained slots for up to
   ten minutes. Use `release_job` after evidence retrieval and starting required
   renders; it cancels unfinished work, waits for termination and removes the
   handle/evidence. Unknown, released and expired handles are errors.
   Budget exhaustion, missing ownership,
   unsupported controls and `not assessed` never count as successful checks.
6. Present the native JSON for deliberate import through the existing web or
   desktop UI. Include engine/contract version, per-requirement outcomes,
   witnesses, limitations and unresolved goals. Do not overwrite files or mutate
   the current UI unless the user separately authorizes that operation.

The simulator models steady-state routing, not elapsed Azure convergence,
traffic delivery, firewall rules/NAT/session enforcement or vendor internals.
It reevaluates HRP changes immediately and does not require route bouncing.

## Azure discovery to native topology

Treat Azure inventory, captured route observations and an authored simulation
as different evidence sources. Structural Azure capture import does not
reconstruct external advertisements, spoke NVA BGP peers, interface IPs or
downstream routing. An ASN, hub `ASPath` preference or Routing Intent is not
an observed BGP route or an NVA declaration.

- Preserve one native spoke per original VNet, its hub attachment and every
  known canonical IPv4 prefix. Do not silently combine VNets, truncate arrays,
  drop connections or change VPN/ExpressRoute transports to make validation pass.
- Preserve each original VNet and every known canonical prefix in native v2.
  Retain explicit unknown-address capture uncertainty; an unread address space
  cannot establish modeled reachability. Obtain missing inventory or describe
  the unresolved scope; never invent addresses. Native admission limits are
  application budgets, not Azure quotas.
- Preserve supplied `learnSiteRoutes` settings in a structural correction.
  A separate simulation candidate may enable learning of supplied site prefixes
  only as an explicit assumption. Sites with no prefixes or downstream exports
  cannot generate advertisements merely by enabling learning. Do not substitute
  model-default ASNs for captured ASN evidence or invent observed AS paths.
- Compare resource IDs, attachments, prefix sets, connection transports and
  learning settings before and after transformation. Report every difference,
  including omitted resources and native defaults applied during admission.
- Validate the exact output through `start_simulation`, then use uniquely
  identified route assertions for the intended modeled advertisements.
  Import success establishes structural validity, not live routing parity.

See `docs/azure-files.md` for the customer-facing discovery checklist.

## Targeted evidence

When `query_evidence` is offered, prefer it for a specific failed/unknown
assessment or route table. Supply the finished job `handle` and exactly one
typed `query`:

- `{kind:"assessment",assessmentId:"original-requirement-id"}`
- `{kind:"routes",table:{kind:"subnet",vnetId:"original-vnet",subnetId:"original-subnet"},prefix:"10.50.0.0/16"}`
- `{kind:"routes",table:{kind:"hub",hubId:"original-hub",tableId:"original-table"}}`

The optional prefix is an exact canonical IPv4 CIDR, never an address lookup.
Full Hybrid supports original hub and subnet tables. Subnet owners must match; hub queries
never fall back to Default. No BGP peer or arbitrary JSON-path selectors exist.
All selected/non-selected candidates and suppressed subnet routes are retained.
Concatenate bounded `jsonText` pages in offset order, following `nextOffset`;
`complete` means only retrieval completion. `scopeComplete` is modeled coverage,
not a passing requirement or live delivery. Keep revision, engine, result status,
original assessment outcomes and all returned limitations with the answer.
`available:false` explicitly reports missing evidence; an available empty table
or exact-prefix result is different and cannot establish absence when scope is
incomplete. Full-section `get_evidence` remains available and unchanged.

## Optional flow diagrams

When runtime capabilities include `rendering`, use `start_render` with a
completed evaluation handle and exact flow `assessmentId`. Options select
GIF/animated SVG/PNG, 1500/2000 ms and width 640-1400. Read `get_render_job`,
then fetch all `get_artifact` chunks. Decode each base64 chunk separately and
concatenate bytes by offset; verify total length and SHA-256 before handing off.
Use `release_render` after retrieval or `cancel_render` to stop unwanted work.
Saving an artifact requires separate caller file-write authorization.
After starting all needed renders and retrieving simulation evidence,
`release_job` may remove the source simulation; existing independent renders
and their artifacts remain available.

The shared logical scene expands Firewall hops and preserves independent
forward/return and unknown/stopped states. It is not a screenshot of the current
canvas or proof of packet delivery, permissions, sessions or elapsed timing.
Do not label unknowns as successes or interpret circle speed as latency.
