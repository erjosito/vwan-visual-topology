param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$directory = [IO.Path]::GetFullPath($OutputDirectory)
$historical = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\2026-12-vwan\evidence'))
if ($directory.StartsWith($historical, [StringComparison]::OrdinalIgnoreCase)) { throw 'Historical evidence is immutable.' }
[IO.Directory]::CreateDirectory($directory) | Out-Null
$definitions = @(
    @{ key = 'vm'; filter = "armRegionName eq 'swedencentral' and productName eq 'Virtual Machines Bsv2 Series' and armSkuName eq 'Standard_B2ts_v2' and meterName eq 'B2ts v2'"; unit = '1 Hour' },
    @{ key = 'publicIp'; filter = "armRegionName eq 'swedencentral' and productName eq 'IP Addresses' and meterName eq 'Standard IPv4 Static Public IP'"; unit = '1 Hour' },
    @{ key = 'privateEndpoint'; filter = "armRegionName eq 'Global' and productName eq 'Virtual Network Private Link' and meterName eq 'Standard Private Endpoint'"; unit = '1 Hour' },
    @{ key = 'disk'; filter = "armRegionName eq 'swedencentral' and productName eq 'Standard SSD Managed Disks' and meterName eq 'E4 LRS Disk'"; unit = '1/Month' },
    @{ key = 'diskOperations'; filter = "armRegionName eq 'swedencentral' and productName eq 'Standard SSD Managed Disks' and meterName eq 'E4 LRS Disk Operations'"; unit = '10K' },
    @{ key = 'privateIngress'; filter = "armRegionName eq 'Global' and productName eq 'Virtual Network Private Link' and meterName eq 'Standard Data Processed - Ingress' and tierMinimumUnits eq 0"; unit = '1 GB' },
    @{ key = 'privateEgress'; filter = "armRegionName eq 'Global' and productName eq 'Virtual Network Private Link' and meterName eq 'Standard Data Processed - Egress' and tierMinimumUnits eq 0"; unit = '1 GB' }
)
$meters = @{}
$rows = @()
foreach ($definition in $definitions) {
    $url = 'https://prices.azure.com/api/retail/prices?$filter=' + [uri]::EscapeDataString("priceType eq 'Consumption' and $($definition.filter)")
    $items = @()
    $next = $url
    $pages = 0
    do {
        $page = Invoke-RestMethod $next
        $items += @($page.Items)
        $next = $page.NextPageLink
        $pages++
        if ($next -and $pages -ge 10) { throw 'Retail response pagination exceeded bound; do not assume complete prices.' }
    } while ($next)
    if ($items.Count -ne 1 -or $items[0].currencyCode -ne 'USD' -or
        $items[0].unitOfMeasure -ne $definition.unit -or $items[0].retailPrice -le 0) {
        throw "Ambiguous or invalid public meter $($definition.key); no estimate is authorized."
    }
    $item = $items[0]
    $meters[$definition.key] = [decimal]$item.retailPrice
    $rows += @{ key = $definition.key; source = $url; productName = $item.productName
        meterName = $item.meterName; meterId = $item.meterId; region = $item.armRegionName
        currency = $item.currencyCode; unit = $item.unitOfMeasure; retailPrice = $item.retailPrice
        effectiveStartDate = $item.effectiveStartDate }
}
$result = @{
    retrievedAt = [DateTime]::UtcNow.ToString('o')
    source = 'Public Azure Retail Prices API; not an account-effective quote'
    meters = $rows; bootstrapHours = 2; monthlyProrationHoursAssumption = 730
    fixedBootstrapEstimateUsd = [math]::Round(2 * ($meters.vm + $meters.publicIp + $meters.privateEndpoint + $meters.disk / 730), 6)
    proposedBootstrapBudgetUsd = 5; bootstrapApproved = $false
    caveats = @('Budget is an agent stop/deletion boundary, not a provider-enforced cap.',
        'Traffic, disk operations, Key Vault requests, bandwidth, tax, deletion timing and actual billing proration are additional.',
        'No private DNS zone or shared-disk mount is planned.',
        'Public prices do not establish Megaport account-effective charges; purchase remains blocked.')
}
$result | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $directory 'public-bootstrap-prices.json') -Encoding utf8NoBOM
$result | Select-Object retrievedAt, fixedBootstrapEstimateUsd, proposedBootstrapBudgetUsd | ConvertTo-Json
