# Parent-executed private-access bootstrap helpers

These helpers completed a directly approved **quote-only bootstrap** on
2026-12-15; see the [sanitized execution receipt](evidence/approved-bootstrap.json)
and [outcome](README.md#subsequent-approved-quote-only-bootstrap). This is not
live hybrid routing qualification. The executing session owns the private
ledger and cleanup. A new execution still requires its own concrete approval;
no provider purchase or larger hybrid lab is authorized by these helpers.

## Exact entry points

Use Python 3.10+ and a signed-in Azure CLI on the parent's execution host.
The local Python and guest Python must have the maintained `cryptography`
library available for RSA-OAEP. The helper does not install it or weaken the
encryption boundary; absence blocks quoting and triggers cleanup. Preserve:
`bootstrap_helper.py`, `bootstrap_guest.py` and `bootstrap_helper_test.py`.
Review the scripts before enabling the mutation command.

Create a **private** configuration outside the repository containing exactly:

```json
{
  "subscriptionId": "<prior-creation-ledger-selected-lab-subscription>",
  "vaultResourceId": "<observed-full-shared-vault-resource-ID>",
  "sshPublicKeyPath": "C:\\Users\\<user>\\.ssh\\id_rsa.pub"
}
```

Use the already verified prior-lab subscription, not a default account or an
inferred configuration target. The vault subscription is independently parsed
from its observed resource ID. No secret/token belongs in this file. Keep the
ledger outside repositories, shared folders and public artifacts: it contains
resource/account identities and **private account-effective commercial prices**.
Use a private session directory protected by the host's current-user ACL.

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
python .\verification\2026-12-vwan-extended\bootstrap_helper_test.py -v
python .\verification\2026-12-vwan-extended\bootstrap_helper.py preflight --config <private-config.json> --ledger <new-private-ledger.json>
# Only the parent with direct approval may run:
python .\verification\2026-12-vwan-extended\bootstrap_helper.py run --config <private-config.json> --ledger <new-private-ledger.json> --approved-bootstrap
# Explicit recovery using exactly that ledger, if cleanup was interrupted:
python .\verification\2026-12-vwan-extended\bootstrap_helper.py cleanup --config <private-config.json> --ledger <same-private-ledger.json>
```

`preflight` does not mutate Azure/provider resources. `run` refuses an existing
group, resource or ledger; journals exact IDs before create requests; and always
attempts cleanup in `finally`. Do not interrupt the parent while paid resources
exist. Keep its process alive through the cleanup receipt. An unexpected
ownership/configuration discrepancy stops automatic deletion rather than
overriding another actor's resources; use the exact ledger for recovery.

## Fixed scope and safety boundaries

The helper fixes Sweden Central, `Standard_B2ts_v2`, Ubuntu 22.04 Gen2, a 30-GB
Standard SSD OS disk, one Standard IPv4 PIP, VM NIC, empty-custom-rule NSG and
VNet VM/PE subnets. It permits no SKU/region substitution. VM authentication
uses an existing **public** key; it creates no identity or RBAC assignment and
opens no public SSH port. A denied existing CLI-user vault identity is a blocker,
not permission to grant access.

The exact previously absent group name is fixed in source. The first creation
starts a two-hour wall-clock ledger deadline and a US$5 agent boundary. Work
stops at 60 minutes to reserve an hour for command replacement and cleanup.
This is not a provider-enforced billing cap or guarantee against delayed Azure
deletion. Operations have bounded waits; the final receipt explicitly reports
whether cleanup finished within two hours. The public bootstrap estimate in the
main report is not an account-effective Azure invoice.

Before provisioning the VM, a Provider-level ARM VM-template validation must
pass in the creation-proven group. This checks the reviewed SKU/image/network
template but **does not reserve or guarantee physical allocation**. An actual
capacity failure stops the run and triggers cleanup, never a larger SKU.
The live capacity probe uses a validation request only, not a probe VM.

The PE uses a manual cross-subscription-compatible request. Approval addresses
only the new connection whose target independently matches the exact owned PE;
pre-existing connection IDs cannot be adopted. No private DNS zone, shared
public-access change or bypass change is made. The observed PE NIC address is
used by a Python TLS connection that retains the vault hostname for certificate
and SNI validation.

New resources are tagged and journaled; the generated PE NIC is recorded from
the PE response because its lifecycle belongs to Azure. Cleanup refuses
unledgered group resources or changed ownership tags (generated PE NIC and
independently VM-returned, creation-verified OS disk excepted),
deletes only the owned PE/exact new shared-vault attachments and group, and checks
group/attachment absence, preserved baseline connections and unchanged selected
shared-vault network/access configuration. It never restores a shared snapshot
over another actor's changes.

After partial VM provisioning, an initially absent anticipated OS disk can be
reconciled only when the tagged owned VM references that exact disk and the
disk's `managedBy` independently points back to the same VM. A matching name
alone never establishes ownership.

## Protected quote path and limitations

The existing Azure CLI user's vault-resource token is captured in local process
memory and sent directly in the HTTPS Managed Run Command
`protectedParameters` body. It is never a CLI argument, script interpolation,
ordinary parameter or ledger field. The guest removes the token environment
variable, fetches only the two configured Megaport secrets through the PE and
authenticates to Megaport in memory. Guest HTTP redirects are not followed.
Exception responses/bodies and credentials are never serialized.

The provider HTTP allowlist permits only token authentication, GET
market/location/Azure-partner catalog, POST v4 pricebook, and POST v3
`networkdesign/validate`. **No `buy`, product edit, cancellation, identity or
cloud creation endpoint is reachable through it.** The guest filters catalogs
before returning anything; billing contacts, account addresses and identifiers
are not retained.

Selection prefers an observed active-market 1-Gbps MCR in Stockholm, Frankfurt,
then Amsterdam. A Stockholm Azure endpoint must be independently observed in
the provider partner catalog. Missing or changed catalog shapes stop safely,
rather than guessing endpoint IDs or reusing historical products. The quote
requests use `term: 1`; the non-purchasing MCR validation payload additionally
uses `autoRenewTerm: false` and a name containing `jomore`. Missing response
echoes remain null, **not proof** of contract enforcement.

The location-based 50-Mbps Azure VXC price is indicative for one VXC and is
marked with prospective multiplicity two. It is not a service-key-specific
two-path order validation. No ExpressRoute circuit/service key is created.
The quote helper does not establish an independent MCR-side advertiser.
The coordinator's advertiser research remains separate. It does not retrieve
optional Google quotes or create any Google resource.

Before any vault secret is requested, the guest checks the `cryptography`
library and a fresh parent-generated RSA-4096 public key. Each bounded commercial
price record is encrypted with library RSA-OAEP/SHA256 (including MGF1/SHA256).
Only ciphertext and noncommercial metadata reach Run Command output. The private
RSA key is generated, retained and used for decryption in local process memory;
it never enters guest parameters, files, command arguments or logs.
Decrypted commercial numeric fields stay in the parent's external private ledger.
Do not print or commit that ledger or the guest's complete Run Command output.
Only allowlisted status/cleanup booleans are printed by the parent helper.
Public reporting should retain request identity, currency, selected public
location IDs, term/no-renewal echo status and explicit limitations, omitting
account-specific amounts and identifiers.

Every quote attempt is followed by a successful PUT replacing the command with
`true` and empty protected parameters, and a readback of that replacement.
Secret fields can be omitted from read responses, so this is an API replacement
receipt, **not independent proof of secure erasure** from guest/agent memory or
provider history. The VM/agent must be trusted; infrastructure is deleted in the
same bounded run.

## Verification status and official contracts

Offline tests cover endpoint/host rejection, expiring work budgets, pre-existing
resource/attachment preservation, unledgered-resource deletion refusal, protected
parameter replacement on failure, secret-free receipts, catalog selection and
price/term response handling and partial VM-disk ownership reconciliation.
The parent execution verified physical allocation, private secret access,
account-effective quotes and actual cleanup, with **14 offline tests** passing.
The MCR validation response did not confirm term/no-renewal enforcement;
service-key-specific VXC orders and full hybrid behavior remain unverified.

Current contracts were checked read-only on 2026-12-15:

- [Linux Managed Run Command](https://learn.microsoft.com/en-us/azure/virtual-machines/linux/run-command-managed)
- [Managed Run Command PUT, API 2024-07-01](https://learn.microsoft.com/en-us/rest/api/compute/virtual-machine-run-commands/create-or-update?view=rest-compute-2024-07-01)
- [Megaport current API collection](https://dev.megaport.com/): MCR/VXC v4
  prospective pricebook fields; MCR v3 validation explicitly does not commit
  an order.
- [MCR pricing/No Minimum Term](https://docs.megaport.com/finance/mcr-pricing/):
  portal default terms are not safe purchase defaults.
