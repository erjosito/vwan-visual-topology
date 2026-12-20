param(
    [Parameter(Mandatory)][string]$EvidenceDirectory,
    [Parameter(Mandatory)][ValidateSet('Baseline', 'ConfigureIsolation', 'Isolation')][string]$Phase
)
$ErrorActionPreference = 'Stop'
$directory = (Resolve-Path $EvidenceDirectory).Path
$manifest = Get-Content (Join-Path $directory 'manifest.json') -Raw | ConvertFrom-Json
$ownership = Get-Content (Join-Path $directory 'ownership.json') -Raw | ConvertFrom-Json
$subscription = $manifest.subscription
$rg = $manifest.resourceGroup
$run = Join-Path $directory ("{0}-{1}" -f $Phase, [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff'))
New-Item $run -ItemType Directory | Out-Null
function Invoke-Az([string[]]$Arguments, [string]$File) {
    $result = & az @Arguments --subscription $subscription --only-show-errors -o json 2> (Join-Path $run "$File.stderr.txt")
    if ($LASTEXITCODE -ne 0) { throw "Azure operation failed: $($Arguments[0..2] -join ' ')" }
    if ($File) { $result | Set-Content (Join-Path $run $File) -Encoding utf8 }
    return ($result | ConvertFrom-Json -Depth 100)
}
$group = Invoke-Az @('group', 'show', '-n', $rg) 'ownership-check.json'
if ($group.id -ine $ownership.resourceGroupId -or $group.tags.correlation -ne $manifest.correlation -or
    $ownership.correlation -ne $manifest.correlation -or $group.tags.created_by -ne 'copilot-lab') {
    throw 'Creation ledger and current resource-group ownership do not agree.'
}
$deployment = Invoke-Az @('deployment', 'group', 'show', '-g', $rg, '-n', 'app-export') 'deployment-check.json'
if ($deployment.properties.provisioningState -ne 'Succeeded') { throw 'Wait for the original app-export deployment to succeed.' }
$base = "$($group.id)/providers/Microsoft.Network"
$hubs = @('qualification-north', 'qualification-west')
foreach ($hub in $hubs) {
    Invoke-Az @('network', 'vhub', 'wait', '-g', $rg, '-n', $hub,
        '--created', '--interval', '30', '--timeout', '1200') "$hub-ready.json" | Out-Null
    Invoke-Az @('network', 'vhub', 'show', '-g', $rg, '-n', $hub) "$hub-config.json" | Out-Null
}
if ($Phase -eq 'ConfigureIsolation') {
    foreach ($hub in $hubs) {
        foreach ($color in @('red', 'blue')) {
            Invoke-Az @('network', 'vhub', 'route-table', 'create', '-g', $rg, '--vhub-name', $hub,
                '-n', $color, '--labels', $color) "$hub-$color-created.json" | Out-Null
        }
        $prefix = if ($hub -eq 'qualification-north') { 'north' } else { 'west' }
        foreach ($color in @('red', 'blue')) {
            Invoke-Az @('network', 'vhub', 'connection', 'update', '-g', $rg, '--vhub-name', $hub,
                '-n', "$prefix-$color", '--associated-route-table', "$base/virtualHubs/$hub/hubRouteTables/$color",
                '--propagated-route-tables', "$base/virtualHubs/$hub/hubRouteTables/$color",
                "$base/virtualHubs/$hub/hubRouteTables/defaultRouteTable", '--labels', $color, 'default') "$hub-$color-connection.json" | Out-Null
        }
    }
    Write-Output "Isolation configured; evidence: $run"
    return
}
$all = @('10.81.0.0/16', '10.82.0.0/16', '10.83.0.0/16', '10.84.0.0/16')
$tables = if ($Phase -eq 'Baseline') { @('defaultRouteTable') } else { @('red', 'blue') }
$clock = [Diagnostics.Stopwatch]::StartNew()
$attempt = 0
do {
    $attempt++
    $checks = @()
    foreach ($hub in $hubs) {
        foreach ($table in $tables) {
            $routes = Invoke-Az @('network', 'vhub', 'get-effective-routes', '-g', $rg, '-n', $hub,
                '--resource-type', 'RouteTable', '--resource-id', "$base/virtualHubs/$hub/hubRouteTables/$table") "$attempt-$hub-$table.json"
            $prefixes = @($routes.value | ForEach-Object { $_.addressPrefixes })
            $expected = switch ($table) { 'red' { @($all[0], $all[2]) }; 'blue' { @($all[1], $all[3]) }; default { $all } }
            $absent = @($all | Where-Object { $_ -notin $expected })
            $checks += @{ hub = $hub; table = $table; capturedAt = [DateTime]::UtcNow.ToString('o')
                expected = $expected; forbidden = $absent; observed = $prefixes
                passed = @($expected | Where-Object { $_ -notin $prefixes }).Count -eq 0 -and
                    @($absent | Where-Object { $_ -in $prefixes }).Count -eq 0 }
        }
    }
    $checks | ConvertTo-Json -Depth 20 | Set-Content (Join-Path $run "$attempt-checks.json") -Encoding utf8
    $passed = @($checks | Where-Object { !$_.passed }).Count -eq 0
    if (!$passed) { Start-Sleep -Seconds 30 }
} while (!$passed -and $clock.Elapsed.TotalMinutes -lt 20)
if (!$passed) { throw "Expected route-presence/absence matrix did not converge within 20 minutes; see $run" }
$checks | ConvertTo-Json -Depth 20 | Set-Content (Join-Path $directory "$Phase-route-checks.json") -Encoding utf8
$collector = Join-Path $PSScriptRoot '..\..\public\scripts\collect-azure-vwan.ps1'
$wanId = "$base/virtualWans/qualification-wan"
if ($Phase -eq 'Baseline') {
    & $collector -VirtualWanId $wanId -OutputFile (Join-Path $directory 'baseline-v1.json')
    if (!$?) { throw 'Configuration collector failed.' }
}
$filename = if ($Phase -eq 'Baseline') { 'baseline-v2.json' } else { 'isolated-v2.json' }
& $collector -VirtualWanId $wanId -IncludeEffectiveRoutes -OutputFile (Join-Path $directory $filename)
if (!$?) { throw 'Observation collector failed.' }
Write-Output "Route assertions and shipped collector completed; evidence: $run"
