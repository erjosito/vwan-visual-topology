# Parent-executed provider actions

These are execution helpers, **not live results**. The parent owns deployment,
purchases, runtime limits, private-ledger custody and dependency cleanup.
No provider request is made on import. Do not execute a buy from this child.

`provider_actions.py` is a separate narrow action allowlist; the reviewed
quote-only `bootstrap_guest.py` is unchanged. Current public Megaport collection
examples establish `/v3/networkdesign/{validate,buy}`, nested `associatedVxcs`,
`/v2/secure/{azure,google}/{key}`, generic `/v2/product/{uid}` readback and
POST `/v3/product/{uid}/action/CANCEL_NOW`. Its examples often use term12:
**do not copy that commitment**. This helper forces documented `term:1`
(No Minimum Term) and `autoRenewTerm:false` in every created MCR/VXC.

No Minimum Term cannot renew a minimum commitment. The create schema does not
document `autoRenewTerm`; omitted validation/readback echoes do not establish its
enforcement. Every purchase still requires actual `contractTermMonths == 1`
readback before dependent orders. Returned `autoRenewTerm:true` blocks further
orders. The separate owned-MCR update sends only the documented false flag;
no shared company defaults, ASNs or term changes are allowed.

## Protected caller

Import `provider_transport` from this directory. `fresh_host(config, ledger_path,
group_name, run_id)` creates an isolated instance of the reviewed Bootstrap
class with **new** group/run names. It performs no deployment. Call
`host.preflight()` then `host.provision(baseline, public_key)` explicitly in the
parent. This preserves current catalog/live-capacity validation, exact
creation/attachment ledger, private-only vault route, no grants, no SSH, and
the original two-hour host deadline with one-hour work cutoff.
Do not invoke the bootstrap CLI: its `finally` intentionally destroys the host
immediately after the quote. Instead place all protected operations between
provision and a parent `finally` that reconciles/cancels owned provider products
**before** `host.cleanup()`. The control host is temporary. The parent may reuse
that same owned VM as the VPN/BGP speaker with narrow protected IPsec selectors
that preserve management egress; no second VM is required.
Do not keep it alive across the deadline waiting for external approval.

Parent library call (do not print the returned receipt):

```python
result = provider_transport.run_protected(
    arm=host.arm,
    vm_id=host.rid("Microsoft.Compute/virtualMachines", "bootstrap-vm"),
    vault_id=host.vault_id,
    private_ip=host.state["privateIp"],
    operation=operation,
    ledger=host.state,
    tags=host.tags,
    save=host.save,
)
```

`operation` exists only in parent memory; it is sent as an ARM
**protectedParameter**, not a command argument, parameter file or log.
Service/pairing keys and credentials are never written to the parent ledger.
Vault access uses the caller's existing authorized token/private endpoint,
not new identity grants. ALL guest output, including commercial prices, is a
cryptography AES256-GCM envelope with an ephemeral RSA4096-OAEP-SHA256 wrapped key
and bound associated data; only the parent decrypts it in memory. Private
allowlisted receipts are saved to the caller's existing private ledger, never
the repository. Both ends require the maintained cryptography package.
The protected managed command is replaced with `true`/empty parameters and
read back in a `finally`. ARM non-echo of protected values is not proof of
physical backend erasure.

## Operation shapes

Use Python dictionaries, not serialized files containing keys.

- `{"action":"lookup-azure","serviceKey":<memory-only>}` returns at most eight
  compatible port identities, bandwidth and primary/secondary type.
- `{"action":"lookup-google","pairingKey":<memory-only>}` returns at most eight
  pairing-compatible ports and supported bandwidths. A truncated result is
  explicitly flagged; do not guess an omitted endpoint.
- MCR: `action:"mcr", locationId:<observed int>, name:<unique jomore name>`.
- Azure pair: `action:"azure-vxcs", mcrUid, mcrName, serviceKey,
  endpoints:[{productUid:<observed primary>,name:<unique jomore name>},
  {productUid:<observed secondary>,name:<unique jomore name>}]`.
- Google: `action:"google-vxc", mcrUid, mcrName, pairingKey,
  endpoints:[{productUid:<pairing-compatible GOOGLE port>,name:<unique jomore name>}]`.
  The selected port must also independently match the current GOOGLE catalog.
  Exactly50Mbps; provider configures BGP; no fabricated interface IPs. Optional
  cloud-end VLAN is omitted so documented provider autoprovisioning selects it,
  rather than asserting zero is an observed Azure outer VLAN.
- All three orders additionally require `mode:"validate",currency:<observed>,
  maximumMonthlyRate:<private reviewed ceiling for this exact order>`.
  Save private returned `payloadSha256`; then repeat the same operation with
  `mode:"buy",validatedPayloadSha256:<that digest>`. The helper revalidates the
  exact payload and prices immediately before submitting once.
- All existing-product operations require
  `ownedProducts:[{"uid":<creation-returned uid>,"name":<exact created name>}]`;
  VXC ordering must include the owned parent MCR. Parent checks creation
  response against attempted unique names before extending this list.
- Readback: `action:"inspect",uid,name,ownedProducts`. Unknown term stops orders;
  No Minimum Term with omitted renewal flag is reported explicitly.
- MCR flag: `action:"disable-mcr-renewal",uid,name,ownedProducts`, then inspect.
- Cancellation: `action:"cancel",uid,name,ownedProducts,
  externalAttachmentsReleased:true`. Parent supplies the boolean only after
  observing deletion of exact dependent Azure peering/Google attachments.
  Cancel VXCs first. MCR cancellation refuses active/unknown/missing child
  lists, preventing cascade into an unrelated connection.
- Recovery: `action:"reconcile",names:[<one to three exact attempted names>]`.
  This is read-only and **does not establish ownership**. Match new IDs against
  the pre-buy product baseline and exact attempted request/response before any
  adoption or cancellation. Never repeat an uncertain buy.

Before any purchase the parent must retain a baseline of existing products
(no secrets/commercial raw response in logs). The helper internally checks
exact names against the current list and records attempted names/command ID in
the durable private ledger before submission. A repeated buy for any previously
attempted name is rejected locally, even after an uncertain result.
Nonzero setup/hourly/daily charges, missing named price rows, wrong currencies,
commitment echoes and exceeded ceilings block purchases rather than assuming
the monthly figure is sufficient. Product response-shape differences fail
closed with an encrypted reason; update against observed private schema, not
by weakening price/ownership checks.

Cancellation acceptance is not cleanup verification. Poll owned product
readback until terminal/deleted, preserve a sanitized exact-ID receipt, and
verify shared-vault baseline/unrelated products remain unchanged.

## Sources and offline checks

- [Official collection](https://dev.megaport.com/)
- [MCR order](https://docs.megaport.com/api/api-mcr)
- [MCR Azure](https://docs.megaport.com/api/api-mcr-vxc-azure)
- [MCR Google](https://docs.megaport.com/api/api-mcr-vxc-csp)
- [Auto-renewal applies to minimum terms](https://docs.megaport.com/portal-admin/auto-renew)

`python -m unittest discover -s verification\2026-12-vwan-extended -p "*_test.py" -q`
runs original bootstrap plus new offline provider guardrails and an actual
RSA/AESGCM encrypt/decrypt roundtrip. These tests do not establish provider
purchase success, live route parity or complete cloud cleanup.
