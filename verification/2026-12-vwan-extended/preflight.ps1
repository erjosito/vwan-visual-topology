param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$SubscriptionId,
    [Parameter(Mandatory)][string]$VaultName,
    [Parameter(Mandatory)][string]$MetadataSecretName,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [string]$ResourceGroupName = 'lab-vwan-extended-20261215-3c6c5467'
)
$ErrorActionPreference = 'Stop'
$directory = [IO.Path]::GetFullPath($OutputDirectory)
$historical = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\2026-12-vwan\evidence'))
if ($directory.StartsWith($historical, [StringComparison]::OrdinalIgnoreCase)) { throw 'Historical evidence is immutable.' }
[IO.Directory]::CreateDirectory($directory) | Out-Null
$startedAt = [DateTime]::UtcNow.ToString('o')

function Read-Az([string[]]$Arguments) {
    $result = & az @Arguments --subscription $SubscriptionId --only-show-errors -o json 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'Read-only ARM preflight failed. No deployment or permission changes were attempted.' }
    return ($result -join "`n" | ConvertFrom-Json -Depth 100)
}
function Read-Vault {
    $vault = Read-Az @('keyvault', 'show', '--name', $VaultName)
    $snapshot = [ordered]@{
        publicNetworkAccess = $vault.properties.publicNetworkAccess
        enableRbacAuthorization = $vault.properties.enableRbacAuthorization
        networkAcls = $vault.properties.networkAcls
        privateEndpointConnections = $vault.properties.privateEndpointConnections
    } | ConvertTo-Json -Depth 30 -Compress
    return @{ publicNetworkAccess = $vault.properties.publicNetworkAccess
        privateEndpointConnections = @($vault.properties.privateEndpointConnections | Where-Object { $null -ne $_ }).Count
        networkConfigurationSha256 = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($snapshot))).ToLowerInvariant() }
}
$before = Read-Vault
$groupAbsentBefore = !(Read-Az @('group', 'exists', '--name', $ResourceGroupName))
$skus = @(Read-Az @('vm', 'list-skus', '-l', 'swedencentral', '--resource-type', 'virtualMachines',
    '--query', "[?name=='Standard_B2ts_v2'].{name:name,restrictions:restrictions}"))
if ($skus.Count -ne 1 -or @($skus[0].restrictions).Count -ne 0) {
    throw 'Planned B2ts_v2 catalog gate failed. Reprice and review rather than silently changing size.'
}
$metadata = & az keyvault secret list-versions --vault-name $VaultName --name $MetadataSecretName `
    --subscription $SubscriptionId --query '[].attributes.enabled' --only-show-errors -o json 2>&1
$metadataExit = $LASTEXITCODE
$metadataText = $metadata -join "`n"
$access = if ($metadataExit -eq 0) { 'metadata-reachable-not-proof-of-secret-access' }
    elseif ($metadataText.Contains('ForbiddenByConnection')) { 'ForbiddenByConnection' }
    else { throw 'Metadata probe failed for a different reason. Inspect privately; no secret values were requested.' }
$metadata = $null
$metadataText = $null
$after = Read-Vault
$groupAbsentAfter = !(Read-Az @('group', 'exists', '--name', $ResourceGroupName))
if (!$groupAbsentBefore -or !$groupAbsentAfter) { throw 'Proposed group already exists; it must not be adopted or deleted.' }
if ($before.networkConfigurationSha256 -ne $after.networkConfigurationSha256) {
    throw 'Shared-vault configuration changed during read-only preflight; inspect independently, do not overwrite it.'
}
$result = [ordered]@{
    startedAt = $startedAt; completedAt = [DateTime]::UtcNow.ToString('o')
    source = 'Live read-only Azure CLI; account/resource identifiers withheld'
    subscriptionSelection = 'Explicit parameter; coordinator verified prior creation ledger target'
    region = 'swedencentral'; plannedSku = 'Standard_B2ts_v2'
    catalogGate = 'passed'; liveCapacityGate = 'not-run-no-approved-task-resource-group'
    vaultBefore = $before; vaultAfter = $after; metadataAccess = $access
    concreteBootstrapApproval = 'not-granted-user-unavailable'
    proposedGroupAbsentBefore = $groupAbsentBefore; proposedGroupAbsentAfter = $groupAbsentAfter
    createdAzureResources = @(); createdMegaportProducts = @(); createdGoogleResources = @()
    createdRoleAssignments = @(); createdSharedVaultConnections = @()
    cleanupRequired = $false; deletionCommandsExecuted = 0
    cleanupBoundary = 'No resources created; group absence and unchanged shared-vault configuration verified, not a deletion receipt'
}
$result | ConvertTo-Json -Depth 20 | Set-Content (Join-Path $directory 'read-only-preflight.json') -Encoding utf8NoBOM
$result | ConvertTo-Json -Depth 20
