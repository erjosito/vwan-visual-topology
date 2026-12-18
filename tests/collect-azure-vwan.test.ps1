#requires -Version 7.0
param([ValidateSet('All', 'Metadata', 'Contexts', 'Bounds', 'Scale', 'P2S', 'ExpressRoute', 'Branches')][string]$Suite = 'All')
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$output = Join-Path $repo 'test-artifacts' 'azure-files' 'collector'
$null = New-Item -ItemType Directory -Force -Path $output
$pwshPath = (Get-Process -Id $PID).Path
$fixture = Join-Path $PSScriptRoot 'fixtures' 'az.ps1'
$driver = Join-Path $output 'az-driver.ps1'
Set-Content -LiteralPath $driver -Value @'
$ErrorActionPreference = 'Stop'
if ($args[0] -in @('version', 'account')) {
    Add-Content -LiteralPath $env:MOCK_METADATA_LOG -Value (ConvertTo-Json -InputObject @($args) -Compress)
    if ($env:MOCK_METADATA_MODE -eq 'failure' -or ($args[0] -eq 'version' -and $env:MOCK_METADATA_MODE -eq 'version-failure')) {
        [Console]::Error.WriteLine('metadata error must-not-be-exported'); exit 1
    }
    if ($args[0] -eq 'version') {
        $version = if ($env:MOCK_METADATA_MODE -eq 'invalid') { 'must-not-be-exported@example.invalid' } else { '2.80.0' }
        @{ 'azure-cli' = $version; extensions = @{ ignored = 'must-not-be-exported' } } | ConvertTo-Json -Compress
    } else {
        $metadata = @{
            subscriptionId = '11111111-1111-1111-1111-111111111111'
            tenantId = '33333333-3333-3333-3333-333333333333'; cloud = 'AzureCloud'
        }
        switch ($env:MOCK_METADATA_MODE) {
            'wrong-subscription' { $metadata.subscriptionId = '22222222-2222-2222-2222-222222222222' }
            'wrong-cloud' { $metadata.cloud = 'AzureUSGovernment' }
            'invalid' { $metadata.tenantId = 'must-not-be-exported@example.invalid' }
            'missing-fields' { $metadata = @{ tenantId = '33333333-3333-3333-3333-333333333333' } }
            'wrong-shape' { $metadata.cloud = @('AzureCloud'); $metadata.subscriptionId = @($metadata.subscriptionId) }
            'null-tenant' { $metadata.tenantId = $null }
        }
        $metadata.user = @{ name = 'must-not-be-exported@example.invalid' }
        $metadata | ConvertTo-Json -Compress
    }
    exit 0
}
if ($args[0] -eq 'network') {
    Add-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Value (ConvertTo-Json -InputObject @($args) -Compress)
    if (($args[0..2] -join ' ') -ne 'network vhub get-effective-routes') { throw 'Unexpected diagnostic command.' }
    if ($args -contains '--no-wait' -or $args -contains '--debug' -or $args -contains '--verbose') { throw 'CLI must wait without verbose credentials/logs.' }
    switch ($env:MOCK_EFFECTIVE_MODE) {
        'denied' { [Console]::Error.WriteLine('AuthorizationFailed 403 Bearer must-not-be-exported'); exit 1 }
        'failed' { [Console]::Error.WriteLine('Internal error token=must-not-be-exported'); exit 1 }
        'unsupported' { [Console]::Error.WriteLine('get-effective-routes is misspelled or not recognized. must-not-be-exported'); exit 1 }
        'missing-extension' { [Console]::Error.WriteLine('The command requires the extension virtual-wan. must-not-be-exported'); exit 1 }
        '429' { [Console]::Error.WriteLine('429 TooManyRequests must-not-be-exported'); exit 1 }
        'timeout' { Start-Sleep -Seconds 30; '{"value":[]}'; exit 0 }
        'bad-json' { 'not-json must-not-be-exported'; exit 0 }
        'bad-envelope' { '{"value":null}'; exit 0 }
        'empty' { '{"value":[]}'; exit 0 }
    }
    $row = @{
        addressPrefixes = @('10.2.0.0/16', '2001:db8::/32')
        nextHops = @('/arbitrary/first', '/arbitrary/second')
        nextHopType = 'Unknown future type'; routeOrigin = 'raw origin'; asPath = $null
    }
    switch ($env:MOCK_EFFECTIVE_MODE) {
        'bad-row' { $row.addressPrefixes = 'not-an-array' }
        'bad-member' { $row.nextHops = @('good', 12) }
        'bad-path' { $row.asPath = @('65000') }
        'unknown-field' { $row.newField = 'not silently discarded' }
        'null-arrays' { $row.addressPrefixes = $null; $row.nextHops = $null }
        'oversize-v2' { $row.routeOrigin = 'x' * 8100000 }
    }
    $count = switch ($env:MOCK_EFFECTIVE_MODE) {
        'table-bound' { 10001 }
        'total-bound' { 10000 }
        default { 1 }
    }
    $rows = [Collections.Generic.List[object]]::new()
    for ($i = 0; $i -lt $count; $i++) { $rows.Add($row) }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'normal') {
        $rows.Add(@{
            addressPrefixes = @('10.3.0.0/16'); nextHops = @('On-link')
            nextHopType = 'Virtual Network Connection'; routeOrigin = '/raw/source'
            asPath = '65000 65000 65520'
        })
    }
    $response = @{ value = $rows.ToArray() }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'pagination') { $response.nextLink = 'https://example.invalid/do-not-follow' }
    $response | ConvertTo-Json -Compress -Depth 20
    exit 0
}
if ($env:MOCK_VNET_COUNT -and $env:MOCK_BULK) {
    $uri = $args[[Array]::IndexOf($args, '--url') + 1]
    $path = [uri]::UnescapeDataString(([uri]$uri).AbsolutePath)
    if ($path -like '*/providers/Microsoft.Network/virtualNetworks') {
        Add-Content -LiteralPath $env:MOCK_AZ_LOG -Value $uri
        $entries = @(for ($i = 0; $i -lt [int]$env:MOCK_VNET_COUNT; $i++) {
            @{ id = "$path/synthetic-$i"; properties = @{
                addressSpace = @{ addressPrefixes = @("172.$(20 + [Math]::Floor($i / 256)).$($i % 256).0/24") }
                secret = 'must-not-be-exported'
            } }
        })
        $entries += @{ id = "$path/unreferenced"; properties = @{ addressSpace = @{ addressPrefixes = @('192.0.2.0/24') }; secret = 'must-not-be-exported' } }
        @{ value = $entries } | ConvertTo-Json -Depth 20 -Compress
        exit 0
    }
}
$uri = $args[[Array]::IndexOf($args, '--url') + 1]
$path = [uri]::UnescapeDataString(([uri]$uri).AbsolutePath)
if ($env:MOCK_BRANCH_MODE -and $path -like '*/vpnSites/branch') {
    Add-Content -LiteralPath $env:MOCK_AZ_LOG -Value $uri
    $base = '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/network/providers/Microsoft.Network'
    @{ id = $path; properties = @{
        virtualWan = @{ id = "$base/virtualWans/wan" }; provisioningState = 'Succeeded'
        addressSpace = @{ addressPrefixes = @('192.0.2.0/24') }; sharedKey = 'must-not-be-exported'
        vpnSiteLinks = @(
            @{ id = "$path/vpnSiteLinks/one"; properties = @{ ipAddress = '203.0.113.1' } }
            @{ id = "$path/vpnSiteLinks/two"; properties = @{ ipAddress = '203.0.113.2' } }
        )
    } } | ConvertTo-Json -Compress -Depth 20
    exit 0
}
if ($env:MOCK_BRANCH_MODE -and $path -match '/(vpnGateways/vpn|expressRouteGateways/er)(/(vpnConnections|expressRouteConnections))?$') {
    Add-Content -LiteralPath $env:MOCK_AZ_LOG -Value $uri
    if ($env:MOCK_BRANCH_MODE -eq 'denied') { [Console]::Error.WriteLine('AuthorizationFailed token=must-not-be-exported'); exit 1 }
    $base = '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/network/providers/Microsoft.Network'
    $hub = "$base/virtualHubs/west"
    if ($path -match '/(vpnConnections|expressRouteConnections)$') {
        $routing = @{ associatedRouteTable = @{ id = "$hub/hubRouteTables/defaultRouteTable" }
            propagatedRouteTables = @{ ids = @(@{ id = "$hub/hubRouteTables/defaultRouteTable" }); labels = @('default') } }
        if ($env:MOCK_BRANCH_MODE -in @('route-map', 'static-route-map')) { $routing.inboundRouteMap = @{ id = "$hub/routeMaps/not-supported" } }
        $link = @{ properties = @{ enableBgp = $true; sharedKey = 'must-not-be-exported' } }
        if ($env:MOCK_BRANCH_MODE -eq 'link-disabled') { $link.properties.enableBgp = $false }
        if ($env:MOCK_BRANCH_MODE -eq 'nat') { $link.properties.ingressNatRules = @(@{ id = '/do-not-read-nat' }) }
        $properties = @{
            provisioningState = 'Succeeded'; routingConfiguration = $routing; enableBgp = $true
            remoteVpnSite = @{ id = "$base/vpnSites/branch" }
            expressRouteCircuitPeering = @{ id = "$base/expressRouteCircuits/circuit/peerings/AzurePrivatePeering" }
            vpnLinkConnections = @($link); sharedKey = 'must-not-be-exported'
        }
        if ($env:MOCK_BRANCH_MODE -eq 'multi-link') { $properties.vpnLinkConnections = @($link, $link) }
        if ($env:MOCK_BRANCH_MODE -like 'static-*') {
            $properties.vpnLinkConnections = @(foreach ($name in @('one', 'two')) {
                @{ properties = @{ enableBgp = $false; provisioningState = 'Succeeded'
                    vpnSiteLink = @{ id = "$base/vpnSites/branch/vpnSiteLinks/$name" }
                    sharedKey = 'must-not-be-exported' } }
            })
            if ($env:MOCK_BRANCH_MODE -eq 'static-nat') {
                $properties.vpnLinkConnections[0].properties.ingressNatRules = @(@{ id = '/do-not-read-nat' })
            }
        }
        if ($env:MOCK_BRANCH_MODE -eq 'weight') { $properties.routingWeight = 100 }
        if ($env:MOCK_BRANCH_MODE -eq 'parent-absent') { $properties.Remove('enableBgp') }
        if ($env:MOCK_BRANCH_MODE -eq 'parent-disabled') { $properties.enableBgp = $false }
        @{ value = @(@{ id = "$path/branch"; properties = $properties }) } | ConvertTo-Json -Compress -Depth 20
    } else {
        @{ id = $path; properties = @{ virtualHub = @{ id = $hub }; provisioningState = 'Succeeded'
            allowNonVirtualWanTraffic = $false; sharedKey = 'must-not-be-exported'
            ipConfigurations = @(@{ publicIpAddress = '198.51.100.1' }, @{ publicIpAddress = '198.51.100.2' }) } } | ConvertTo-Json -Compress -Depth 10
    }
    exit 0
}
if ($env:MOCK_ER_MODE -and $path -like '*/expressRouteGateways/er') {
    Add-Content -LiteralPath $env:MOCK_AZ_LOG -Value $uri
    if ($env:MOCK_ER_MODE -eq 'denied') { [Console]::Error.WriteLine('AuthorizationFailed token=must-not-be-exported'); exit 1 }
    $hub = $path.Replace('/expressRouteGateways/er', '/virtualHubs/west')
    $properties = @{ virtualHub = @{ id = $(if ($env:MOCK_ER_MODE -eq 'ownership') { "$hub-other" } else { $hub }) }; token = 'must-not-be-exported' }
    if ($env:MOCK_ER_MODE -ne 'missing') { $properties.allowNonVirtualWanTraffic = $env:MOCK_ER_MODE -eq 'true' }
    if ($env:MOCK_ER_MODE -eq 'invalid') { $properties.allowNonVirtualWanTraffic = 'false' }
    @{ id = $path; properties = $properties } | ConvertTo-Json -Compress -Depth 10
    exit 0
}
if ($env:MOCK_P2S_MODE -and $path -like '*/p2sVpnGateways/users') {
    Add-Content -LiteralPath $env:MOCK_AZ_LOG -Value $uri
    if ($env:MOCK_P2S_MODE -eq 'denied') { [Console]::Error.WriteLine('AuthorizationFailed 403 token=must-not-be-exported'); exit 1 }
    $hub = $path.Replace('/p2sVpnGateways/users', '/virtualHubs/west')
    $routing = @{ associatedRouteTable = @{ id = "$hub/hubRouteTables/defaultRouteTable" }
        propagatedRouteTables = @{ ids = @(@{ id = "$hub/hubRouteTables/defaultRouteTable" }); labels = @('default') } }
    if ($env:MOCK_P2S_MODE -eq 'route-map') { $routing.inboundRouteMap = @{ id = "$hub/routeMaps/unsupported" } }
    $config = @{ id = "$path/p2sConnectionConfigurations/users"; name = 'Remote users'; properties = @{
        routingConfiguration = $routing; enableInternetSecurity = $false
        vpnClientAddressPool = @{ addressPrefixes = @('172.30.240.0/24') }; token = 'must-not-be-exported'
    } }
    if ($env:MOCK_P2S_MODE -eq 'malformed') { $config.Remove('id') }
    if ($env:MOCK_P2S_MODE -eq 'malformed-pool') { $config.properties.vpnClientAddressPool.addressPrefixes = @('172.30.240.1/24') }
    $gateway = @{ id = $path; properties = @{
        virtualHub = @{ id = $(if ($env:MOCK_P2S_MODE -eq 'ownership') { "$hub-other" } else { $hub }) }
        provisioningState = 'Succeeded'; p2SConnectionConfigurations = @($config)
        vpnServerConfiguration = @{ token = 'must-not-be-exported'; id = '/do-not-read-authentication' }
    } }
    if ($env:MOCK_P2S_MODE -eq 'scale-high') { $gateway.properties.vpnGatewayScaleUnit = 40 }
    if ($env:MOCK_P2S_MODE -eq 'scale-invalid') { $gateway.properties.vpnGatewayScaleUnit = 21 }
    $gateway | ConvertTo-Json -Compress -Depth 20
    exit 0
}
$result = & $env:MOCK_BASE_FIXTURE @args
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$data = $result | ConvertFrom-Json -AsHashtable
$uri = $args[[Array]::IndexOf($args, '--url') + 1]
$path = [uri]::UnescapeDataString(([uri]$uri).AbsolutePath)
if ($path -like '*/hubRouteTables') {
    foreach ($table in $data.value) { $table.id = "$path/$($table.name)" }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'missing-default') { $data.value = @() }
    if ($env:MOCK_EFFECTIVE_MODE -in @('custom', 'none')) {
        $data.value += @{id="$path/business";name='business';properties=@{routes=@();labels=@('red')};secret='must-not-be-exported'}
    }
    if ($env:MOCK_AZ_MODE -eq 'missing-table-labels') { $data.value[0].properties.Remove('labels') }
    if ($env:MOCK_AZ_MODE -eq 'missing-table-routes') { $data.value[0].properties.Remove('routes') }
}
if ($path -like '*/hubVirtualNetworkConnections') {
    if ($env:MOCK_VNET_COUNT) {
        $template = $data.value[0]
        $total = [int]$env:MOCK_VNET_COUNT
        $hubIndex = if ($path -like '*/west2/*') { 1 } else { 0 }
        $data.value = @(for ($i = $hubIndex; $i -lt $total; $i += 2) {
            $connection = $template | ConvertTo-Json -Depth 20 | ConvertFrom-Json -AsHashtable
            $connection.name = "synthetic-$i"
            $connection.properties.remoteVirtualNetwork.id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/network/providers/Microsoft.Network/virtualNetworks/synthetic-$i"
            $connection
        })
    }
    foreach ($connection in $data.value) {
        $connection.id = "$path/$($connection.name)"
        if ($env:MOCK_EFFECTIVE_MODE -ne 'null-security') { $connection.properties.enableInternetSecurity = $env:MOCK_EFFECTIVE_MODE -ne 'false-security' }
        else { $connection.properties.Remove('enableInternetSecurity') }
        if ($env:MOCK_EFFECTIVE_MODE -in @('custom', 'none')) {
            $tablePath = $path.Replace('/hubVirtualNetworkConnections','/hubRouteTables')
            $connection.properties.routingConfiguration.associatedRouteTable.id = "$tablePath/business"
            $target = if ($env:MOCK_EFFECTIVE_MODE -eq 'none') { 'noneRouteTable' } else { 'business' }
            $connection.properties.routingConfiguration.propagatedRouteTables = @{
                ids = @(@{id="$tablePath/$target"})
                labels = $(if ($target -eq 'business') { @('red') } else { @() })
            }
        }
    }
}
if ($path -like '*/providers/Microsoft.Network/virtualHubs' -and $uri -notlike '*skipToken=*') {
    if ($env:MOCK_P2S_MODE) {
        $data.value[0].properties.p2SVpnGateway = @{ id = $data.value[0].id.Replace('/virtualHubs/west', '/p2sVpnGateways/users') }
    }
    if ($env:MOCK_ER_MODE -or $env:MOCK_BRANCH_MODE) {
        $id = $data.value[0].id.Replace('/virtualHubs/west', '/expressRouteGateways/er')
        if ($env:MOCK_ER_MODE -eq 'cross-subscription') { $id = $id.Replace('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222') }
        $data.value[0].properties.expressRouteGateway = @{ id = $id }
    }
    if ($env:MOCK_VNET_COUNT) {
        $first = $data.value[0]
        $data.value += @{ id = "$($first.id)2"; name = 'Synthetic second hub'; location = $first.location; properties = $first.properties }
    }
    if ($env:MOCK_METADATA_MODE -and $env:MOCK_METADATA_MODE -notin @('failure', 'missing-fields')) { $data = @{ value = @() } }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'total-bound') {
        $first = $data.value[0]
        $data.value += @(
            @{ id = "$($first.id)2"; name = 'Second hub'; properties = $first.properties },
            @{ id = "$($first.id)3"; name = 'Third hub'; properties = $first.properties }
        )
    }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'argument-safety') {
        $data.value[0].id = $data.value[0].id.Replace('/network/', '/net & ops!%PATH% (x)/').Replace('/west', '/west & app!%PATH% (x)')
    }
    if ($env:MOCK_EFFECTIVE_MODE -eq 'oversize-v1') { $data.value[0].location = 'x' * 2100000 }
}
$data | ConvertTo-Json -Depth 20 -Compress
'@
$collector = Join-Path $repo 'src' 'collect-azure-vwan.ps1'
$wanId = '/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/network/providers/Microsoft.Network/virtualWans/wan'
if ($IsWindows) {
    $wrapper = Join-Path $output 'az.cmd'
    Set-Content -LiteralPath $wrapper -Value "@echo off`r`n`"$pwshPath`" -NoLogo -NoProfile -File `"$driver`" %*"
} else {
    $wrapper = Join-Path $output 'az'
    Set-Content -LiteralPath $wrapper -Value "#!/bin/sh`nexec '$pwshPath' -NoLogo -NoProfile -File '$driver' `"`$@`""
    & chmod +x $wrapper
}
function Assert($Condition, [string]$Message) { if (!$Condition) { throw $Message } }
$originalPath = $env:PATH
try {
    $env:PATH = "$output$([IO.Path]::PathSeparator)$originalPath"
    $env:MOCK_AZ_LOG = Join-Path $output 'requests.log'
    $env:MOCK_BASE_FIXTURE = $fixture
    $env:MOCK_EFFECTIVE_LOG = Join-Path $output 'effective-requests.log'
    $env:MOCK_METADATA_LOG = Join-Path $output 'metadata-requests.log'
    $env:MOCK_METADATA_MODE = ''
    $env:MOCK_EFFECTIVE_MODE = ''
    $env:MOCK_ER_MODE = ''
    Set-Content -LiteralPath $env:MOCK_METADATA_LOG -Value ''
    Set-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Value ''
    Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
    if ($Suite -in @('All', 'Branches')) {
        $env:MOCK_AZ_MODE = 'normal'
        foreach ($mode in @('normal', 'parent-absent', 'parent-disabled', 'link-disabled', 'denied', 'nat', 'multi-link', 'static-multilink', 'static-nat', 'static-route-map', 'weight', 'route-map')) {
            $env:MOCK_BRANCH_MODE = $mode
            $file = Join-Path $output "branches-$mode.json"
            $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force -IncludeBranches 2>&1 | Out-String
            Assert ($LASTEXITCODE -eq 0) "Branch $mode capture failed: $result"
            $json = Get-Content -LiteralPath $file -Raw
            $capture = $json | ConvertFrom-Json
            $branches = $capture.hubs[0].branchConnections
            $known = $mode -in @('normal', 'parent-absent', 'parent-disabled')
            Assert ($branches.status -eq $(if ($known) { 'captured' } else { 'unknown' })) "$mode must retain honest branch inventory status."
            Assert ($json -notmatch 'must-not-be-exported|do-not-read-nat') 'Branch collection must export only allowlisted structural fields, no secrets or raw errors.'
            if ($known) {
                Assert ($branches.connections.Count -eq 2) 'Capture both ER and VPN connections.'
                Assert ($capture.hubs[0].branchRoutingStatus -eq 'captured') 'Captured structure is distinct from independently supplied advertisements.'
                Assert ($branches.connections[0].circuitId -like '*/expressRouteCircuits/circuit') 'Retain the original ER circuit identity.'
                Assert ($branches.connections[1].siteId -like '*/vpnSites/branch') 'Retain the original VPN site identity.'
                Assert ($branches.connections[1].enableBgp -eq $true) 'The sole VPN link enableBgp is authoritative even when the deprecated parent property is absent or false.'
            }
            if ($mode -eq 'link-disabled') { Assert ($branches.connections[1].enableBgp -eq $false) 'A disabled link cannot be made known by a true deprecated parent enableBgp.' }
            if ($mode -eq 'static-multilink') {
                $static = $capture.staticVpnConfiguration
                Assert ($null -ne $static -and $static.kind -eq 'azure-resource-config') 'Keep static configuration independently of selected route rows.'
                Assert ($static.gateways.Count -eq 1 -and $static.gateways[0].publicIps.Count -eq 2) 'Retain the original local gateway endpoints.'
                $connection = $static.gateways[0].connections[0]
                Assert ($connection.siteLinks.Count -eq 2 -and $connection.links.Count -eq 2) 'Retain both remote site links and their link-connection references.'
                Assert ($connection.sitePrefixes[0] -eq '192.0.2.0/24') 'Capture static exports from site configuration, not effective routes.'
                Assert ($connection.supported -eq $true -and @($connection.links | Where-Object { $_.enableBgp -ne $false }).Count -eq 0) 'Static link support must not invent BGP.'
            }
            if ($mode -eq 'static-route-map') {
                Assert ($capture.staticVpnConfiguration.gateways[0].connections[0].supported -eq $false) 'Static projection must not ignore unsupported connection controls.'
            }
            if ($mode -eq 'static-nat') {
                Assert ($capture.staticVpnConfiguration.gateways[0].connections[0].links[0].supported -eq $false) 'Static projection must not ignore unsupported link NAT.'
            }
            Write-Host "Verified branch $mode capture."
        }
        Remove-Item Env:MOCK_BRANCH_MODE
        if ($Suite -eq 'Branches') { return }
    }
    if ($Suite -in @('All', 'P2S')) {
        $env:MOCK_AZ_MODE = 'vnet-only'
        $env:MOCK_P2S_MODE = 'normal'
        $file = Join-Path $output 'p2s-default.json'
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force 2>&1 | Out-String
        Assert ($LASTEXITCODE -eq 0) "Default collection failed: $result"
        $capture = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        Assert ($null -eq $capture.hubs[0].p2sGateway -and $capture.hubs[0].branchRoutingStatus -eq 'unknown') 'Default collection must not invent P2S configuration.'
        Assert (!(Get-Content $env:MOCK_AZ_LOG | Where-Object { $_ -like '*/p2sVpnGateways/*' })) 'P2S resource reads require opt-in.'
        foreach ($mode in @('normal', 'scale-high', 'scale-invalid', 'denied', 'malformed', 'malformed-pool', 'ownership', 'route-map')) {
            $env:MOCK_P2S_MODE = $mode
            Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
            $file = Join-Path $output "p2s-$mode.json"
            $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force -IncludeP2s 2>&1 | Out-String
            Assert ($LASTEXITCODE -eq 0) "P2S $mode capture failed: $result"
            $json = Get-Content -LiteralPath $file -Raw
            $capture = $json | ConvertFrom-Json
            $gateway = $capture.hubs[0].p2sGateway
            $expected = if ($mode -in @('normal', 'scale-high')) { 'captured' } else { 'unknown' }
            Assert ($gateway.status -eq $expected -and $capture.hubs[0].branchRoutingStatus -eq $expected) "P2S $mode expected $expected gateway and routing scope, got $($gateway.status) and $($capture.hubs[0].branchRoutingStatus)."
            Assert ($json -notmatch 'must-not-be-exported|do-not-read-authentication') 'Authentication/server fields must never be exported.'
            Assert (@(Get-Content $env:MOCK_AZ_LOG | Where-Object { $_ -like '*/p2sVpnGateways/*' }).Count -eq 1) 'Read only the selected-hub gateway, once.'
            if ($mode -eq 'normal') {
                Assert ($null -eq $gateway.scaleUnit) 'Do not infer an omitted gateway scale.'
                Assert ($gateway.configurations[0].pools[0] -eq '172.30.240.0/24') 'Retain the configured address pool.'
                Assert ($gateway.configurations[0].routingConfiguration.labels[0] -ceq 'default') 'Retain case-sensitive P2S propagation labels.'
            }
            if ($mode -eq 'scale-high') { Assert ($gateway.scaleUnit -eq 40) 'Preserve an explicitly captured multi-pair scale.' }
            Write-Host "Verified P2S $mode capture."
        }
        Remove-Item Env:MOCK_P2S_MODE
        if ($Suite -eq 'P2S') { return }
    }
    if ($Suite -in @('All', 'ExpressRoute')) {
        $env:MOCK_AZ_MODE = 'vnet-only'
        foreach ($mode in @('true', 'false', 'missing', 'invalid', 'denied', 'ownership', 'cross-subscription')) {
            $env:MOCK_ER_MODE = $mode
            Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
            $file = Join-Path $output "expressroute-$mode.json"
            $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force 2>&1 | Out-String
            Assert ($LASTEXITCODE -eq 0) "ER $mode capture failed: $result"
            $json = Get-Content -LiteralPath $file -Raw
            $capture = $json | ConvertFrom-Json
            $gateway = $capture.hubs[0].expressRouteGateway
            $known = $mode -in @('true', 'false')
            Assert ($capture.hubs[0].gatewayTypes -contains 'ExpressRoute') 'Retain the gateway inventory even when configuration is unknown.'
            if ($known) {
                Assert ($gateway.allowNonVirtualWanTraffic -is [bool] -and $gateway.allowNonVirtualWanTraffic -eq ($mode -eq 'true')) 'Retain the positive ARM boolean without inversion.'
            } else {
                Assert ($null -eq $gateway.allowNonVirtualWanTraffic -and !$capture.capture.complete) 'Missing, malformed or failed evidence must remain absent and incomplete.'
                Assert ($capture.hubs[0].unsupportedFeatures -like '*ExpressRoute route-learning*') 'Unknown ER settings need an explicit limitation.'
            }
            Assert ($json -notmatch 'must-not-be-exported') 'Do not export unrelated gateway fields or raw authorization errors.'
            $expectedReads = if ($mode -eq 'cross-subscription') { 0 } else { 1 }
            Assert (@(Get-Content $env:MOCK_AZ_LOG | Where-Object { $_ -like '*/expressRouteGateways/*' }).Count -eq $expectedReads) 'Read only the selected subscription and gateway, at most once.'
            Write-Host "Verified ER $mode capture."
        }
        Remove-Item Env:MOCK_ER_MODE
        if ($Suite -eq 'ExpressRoute') { return }
    }
    if ($Suite -in @('All', 'Bounds')) {
        Assert ((Get-FileHash $collector).Hash -eq (Get-FileHash (Join-Path $repo 'public' 'scripts' 'collect-azure-vwan.ps1')).Hash) 'Published and source collectors must match.'
        $tokens = $null
        $parseErrors = $null
        $ast = [Management.Automation.Language.Parser]::ParseFile($collector, [ref]$tokens, [ref]$parseErrors)
        $workBudget = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-VnetWorkBudget' }, $true)
        . ([scriptblock]::Create($workBudget.Extent.Text))
        foreach ($case in @(@(60, 30, $true), @(200, 5, $true), @(61, 17, $false))) {
            $connections = @(for ($i = 0; $i -lt $case[0]; $i++) {
                @{ addressPrefixes = @(for ($p = 0; $p -lt $case[1]; $p++) { "10.$i.$p.0/24" }) }
            })
            $accepted = $true
            try { Assert-VnetWorkBudget @(@{ connections = $connections }) }
            catch { $accepted = $false; Assert ($_.Exception.Message -like '*1000 total spoke IPv4 prefixes*') 'Prefix work bound must fail explicitly.' }
            Assert ($accepted -eq $case[2]) 'Preserve the old 60-spoke envelope and enforce the qualified large-workload prefix budget.'
        }
        foreach ($count in @(61, 1000, 1001)) {
            $env:MOCK_VNET_COUNT = "$count"
            $env:MOCK_AZ_MODE = 'normal'
            $file = Join-Path $output "synthetic-$count.json"
            if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
            $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file 2>&1 | Out-String
            $code = $LASTEXITCODE
            if ($count -gt 1000) {
                Assert ($code -ne 0 -and $result -like '*1000 total VNet connections*') 'Aggregate reference admission must reject the 1001st connection across hubs.'
                Assert (!(Test-Path -LiteralPath $file)) 'Over-budget captures must not be written.'
            } else {
                Assert ($code -eq 0) "Bounded synthetic collector failed: $result"
                $capture = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
                Assert ($capture.hubs.Count -eq 2) 'Synthetic bound case must exercise two hubs in one WAN.'
                $references = @($capture.hubs | ForEach-Object { $_.connections })
                Assert ($references.Count -eq $count) 'References must not be silently truncated at 60 or per hub.'
                Assert (!$capture.complete -and @($references | Where-Object { $null -ne $_.addressPrefixes }).Count -eq 0) 'Unread cross-subscription references still consume the aggregate budget.'
                foreach ($hub in $capture.hubs) {
                    Assert ($hub.unsupportedFeatures.Count -le 100 -and $hub.unsupportedFeatures.Count -eq @($hub.unsupportedFeatures | Select-Object -Unique).Count) 'Repeated per-VNet limitations must not overflow capture warning admission.'
                }
            }
            Write-Host "Verified synthetic $count-reference collector bound."
        }
        Remove-Item Env:MOCK_VNET_COUNT
        if ($Suite -eq 'Bounds') { return }
    }
    if ($Suite -in @('All', 'Scale')) {
        Assert ((Get-FileHash $collector).Hash -eq (Get-FileHash (Join-Path $repo 'public' 'scripts' 'collect-azure-vwan.ps1')).Hash) 'Published and source collectors must match.'
        Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
        $env:MOCK_VNET_COUNT = '501'
        $env:MOCK_BULK = '1'
        $env:MOCK_AZ_MODE = 'normal'
        $file = Join-Path $output 'bulk-501.json'
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force -BulkVnetReads -AllowCrossSubscriptionVnets 2>&1 | Out-String
        Assert ($LASTEXITCODE -eq 0) "Bulk collection must succeed: $result"
        $capture = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
        $references = @($capture.hubs | ForEach-Object { $_.connections })
        Assert ($references.Count -eq 501 -and @($references | Where-Object { $null -ne $_.addressPrefixes }).Count -eq 501) 'All 501 referenced VNet prefixes must be retained.'
        $reads = @(Get-Content -LiteralPath $env:MOCK_AZ_LOG | Where-Object { $_ -like '*/virtualNetworks?*' })
        Assert ($reads.Count -eq 1) 'Bulk read must list the resource group once, not use one CLI call per VNet.'
        Assert ((Get-Content -LiteralPath $file -Raw) -notmatch 'must-not-be-exported|192.0.2.0') 'Unreferenced VNet data must not be exported.'
        Remove-Item Env:MOCK_VNET_COUNT, Env:MOCK_BULK
        Write-Host 'Verified 501-VNet bulk collection within unchanged invocation budget.'
        if ($Suite -eq 'Scale') { return }
    }
    $configModes = if ($Suite -eq 'Metadata') { @('normal') } elseif ($Suite -eq 'Contexts') { @('missing-table-labels', 'missing-table-routes') } else { @('normal', 'static-routes', 'partial', 'cross', 'vnet-only', 'basic', 'bad-next') }
    foreach ($mode in $configModes) {
        Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
        $env:MOCK_AZ_MODE = if ($mode -eq 'cross') { 'partial' } else { $mode }
        $file = Join-Path $output "$mode.json"
        [string[]]$extra = if ($mode -eq 'cross') { @('-AllowCrossSubscriptionVnets') } else { @() }
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force @extra 2>&1 | Out-String
        $code = $LASTEXITCODE
        if ($mode -in @('basic', 'bad-next')) {
            Assert ($code -ne 0) "$mode should fail closed."
            Assert (!(Test-Path -LiteralPath $file)) "$mode must not write a misleading capture."
            Write-Host "Rejected $mode capture as expected."
            continue
        }
        Assert ($code -eq 0) "$mode collector failed: $result"
        Write-Host $result.Trim()
        $json = Get-Content -LiteralPath $file -Raw
        $capture = $json | ConvertFrom-Json
        Assert ($capture.version -eq 1 -and $capture.collectorVersion -eq '1' -and $null -eq $capture.observations) 'Default capture must remain version 1 without diagnostics.'
        Assert ($null -eq $capture.context) 'Default v1 capture must not add metadata context.'
        Assert ($capture.hubs.Count -eq 1) 'WAN filtering/pagination must ignore hubs belonging to other WANs.'
        Assert ($json -notlike '*must-not-be-exported*') 'Unexpected Azure properties must not leak into captures.'
        Assert ($capture.routingContextVersion -eq 1 -and $capture.hubs[0].routeTablesStatus -eq $(if ($mode -like 'missing-table-*') { 'unknown' } else { 'captured' })) 'Capture table inventory provenance explicitly, including missing native fields.'
        Assert ($capture.hubs[0].branchRoutingStatus -eq $(if ($mode -eq 'vnet-only') { 'captured' } else { 'unknown' })) 'Unobserved branch controls must remain unknown, not invented.'
        Assert ($capture.hubs[0].gatewayTypes.Count -eq $(if ($mode -eq 'vnet-only') { 0 } else { 1 })) 'Gateway inventory must preserve actual presence.'
        if ($mode -ne 'missing-table-labels') { Assert ($capture.hubs[0].routeTables[0].labels[0] -ceq 'default') 'Preserve case-sensitive native table labels.' }
        Assert ($capture.hubs[0].connections[0].routingConfiguration.status -eq $(if ($mode -in @('static-routes')) { 'unknown' } else { 'captured' })) 'Retain supported VNet contexts and disclose unsupported static controls.'
        Assert ($capture.hubs[0].connections[0].defaultRouting -eq ($mode -ne 'static-routes')) 'Azure-materialized defaults should be recognized without accepting real static routes.'
        Assert ($capture.hubs[0].connections[0].name -eq 'app') 'Use the actual VNet name, not the connection name.'
        if ($mode -in @('normal', 'static-routes', 'vnet-only', 'missing-table-labels', 'missing-table-routes')) {
            Assert $capture.complete 'Successful reads should yield a complete capture.'
            Assert ($capture.hubs[0].connections[0].addressPrefixes[0] -eq '10.20.0.0/16') 'VNet address space should be captured.'
            Assert ($capture.hubs[0].connections[0].bgpCommunities.virtualNetworkCommunity -eq '12076:20001' -and $capture.hubs[0].connections[0].bgpCommunities.regionalCommunity -eq '12076:50004') 'VNet communities should be captured as metadata.'
        } else {
            Assert (!$capture.complete) 'Denied route-map reads must be disclosed, never silently accepted.'
            Assert ($capture.hubs[0].unsupportedFeatures -like '*could not be read*') 'Denied read must have a limitation.'
            if ($mode -eq 'partial') {
                Assert ($null -eq $capture.hubs[0].connections[1].addressPrefixes) 'Cross-subscription reads need explicit opt-in.'
                Assert ((Get-Content -LiteralPath $env:MOCK_AZ_LOG -Raw) -notlike '*/subscriptions/22222222-*') 'No cross-subscription read without opt-in.'
            } else {
                Assert ($capture.hubs[0].connections[1].addressPrefixes[0] -eq '10.20.0.0/16') 'Opt-in should read only the referenced cross-subscription VNet.'
            }
            Assert ((Get-Content -LiteralPath $env:MOCK_AZ_LOG -Raw) -notlike '*example.invalid*') 'Never follow an external pagination endpoint.'
        }
    }
    Assert ([string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Raw))) 'Default collection must never call effective routes.'
    Assert ([string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $env:MOCK_METADATA_LOG -Raw))) 'Default v1 collection must never query account/version metadata.'
    $env:MOCK_AZ_MODE = 'normal'
    $effectiveModes = if ($Suite -eq 'Metadata') { @('normal', '429', 'missing-extension') } elseif ($Suite -eq 'Contexts') { @('custom', 'none', 'null-security') } else {
        @('normal', 'custom', 'none', 'denied', 'failed', 'unsupported', 'bad-json', 'bad-envelope', 'bad-row', 'bad-member', 'bad-path', 'unknown-field', 'empty', 'null-arrays', 'missing-default', 'pagination', 'table-bound', 'total-bound', 'argument-safety', 'false-security', 'null-security', '429', 'missing-extension')
    }
    foreach ($mode in $effectiveModes) {
        $env:MOCK_EFFECTIVE_MODE = $mode
        Set-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Value ''
        $file = Join-Path $output "effective-$mode.json"
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force -IncludeEffectiveRoutes 2>&1 | Out-String
        Assert ($LASTEXITCODE -eq 0) "$mode effective collector failed: $result"
        $json = Get-Content -LiteralPath $file -Raw
        $capture = $json | ConvertFrom-Json
        $table = $capture.observations.tables[0]
        $expectedStatus = switch ($mode) {
            'denied' { 'denied' }
            { $_ -in @('failed', 'bad-json', '429') } { 'failed' }
            { $_ -in @('unsupported', 'bad-envelope', 'bad-row', 'bad-member', 'bad-path', 'unknown-field', 'missing-default', 'missing-extension') } { 'unsupported' }
            'empty' { 'empty' }
            { $_ -in @('table-bound', 'pagination') } { 'truncated' }
            default { 'complete' }
        }
        Assert ($capture.version -eq 2 -and $capture.collectorVersion -eq '2') "$mode must produce version 2."
        Assert ($capture.context.cloud -ceq 'AzureCloud' -and $capture.context.subscriptionId -ceq '11111111-1111-1111-1111-111111111111' -and $capture.context.tenantId -ceq '33333333-3333-3333-3333-333333333333' -and $capture.context.azureCliVersion -ceq '2.80.0') 'Capture only the known selected context and actual CLI version.'
        Assert ($capture.complete) "$mode observation status must not affect configuration completeness."
        $tableCount = $capture.hubs.Count + $(if ($mode -in @('custom','none')) { 1 } else { 0 })
        Assert ($capture.observations.version -eq 1 -and $capture.observations.tables.Count -eq $tableCount) "$mode observation contract mismatch."
        if ($mode -in @('custom','none')) {
            Assert ($capture.observations.tables[1].resourceId -like '*/hubRouteTables/business') 'Capture the actual custom effective-route table, not a Default substitute.'
            Assert ($capture.hubs[0].connections[0].routingConfiguration.associatedTableId -like '*/hubRouteTables/business') 'Preserve custom association independently of propagation.'
            Assert ($capture.hubs[0].connections[0].routingConfiguration.propagatedTableIds[0] -like "*/hubRouteTables/$(if($mode -eq 'none'){'noneRouteTable'}else{'business'})") 'Preserve custom versus None propagation.'
        }
        Assert ($table.status -eq $expectedStatus) "$mode status was $($table.status), expected $expectedStatus."
        Assert ($table.resourceType -eq 'RouteTable' -and $table.resourceId -ceq "$($table.hubResourceId)/hubRouteTables/defaultRouteTable") "$mode context must retain exact ARM IDs."
        Assert ($table.apiVersion -eq 'az network vhub get-effective-routes') 'Record the chosen CLI operation, not a fictional pinned REST API.'
        Assert ([DateTime]::Parse($capture.observations.startedAt) -le [DateTime]::Parse($capture.observations.completedAt)) 'Observation timestamps must be ordered.'
        Assert ([DateTime]::Parse($table.capturedAt) -le [DateTime]::Parse($capture.observations.completedAt)) 'Per-table timestamp must be present.'
        Assert ($json -notlike '*must-not-be-exported*') "$mode must sanitize CLI errors."
        $connection = $capture.hubs[0].connections[0]
        Assert ($connection.id -like '*/hubVirtualNetworkConnections/connection-to-app') 'Connection identity must be captured.'
        if ($mode -eq 'null-security') { Assert ($null -eq $connection.enableInternetSecurity) 'Absent enableInternetSecurity must stay null.' }
        else { Assert ($connection.enableInternetSecurity -eq ($mode -ne 'false-security')) 'Capture the actual internet-security flag.' }
        if ($mode -eq 'normal') {
            Assert ($table.routes.Count -eq 2) 'Preserve row association.'
            Assert ($table.routes[0].addressPrefixes.Count -eq 2 -and $table.routes[0].addressPrefixes[1] -eq '2001:db8::/32') 'Preserve multiprefix and IPv6 values.'
            Assert ($table.routes[0].nextHops.Count -eq 2 -and $table.routes[0].nextHops[1] -eq '/arbitrary/second') 'Preserve ECMP next hops.'
            Assert ($table.routes[0].nextHopType -eq 'Unknown future type' -and $table.routes[0].asPath -ceq '') 'Preserve unknown next-hop types and normalize null AS path.'
            Assert ($table.routes[1].asPath -ceq '65000 65000 65520') 'Preserve raw AS paths including repetitions.'
        }
        if ($mode -eq 'null-arrays') {
            Assert ($table.routes[0].addressPrefixes -is [array] -and $table.routes[0].addressPrefixes.Count -eq 0 -and $table.routes[0].nextHops -is [array] -and $table.routes[0].nextHops.Count -eq 0) 'Null arrays must normalize to empty arrays, not null.'
        }
        if ($expectedStatus -in @('denied', 'failed', 'unsupported', 'empty')) { Assert ($table.routes -is [array] -and $table.routes.Count -eq 0) "$mode must not invent routes." }
        if ($expectedStatus -in @('denied', 'failed', 'unsupported', 'truncated')) { Assert ($table.warnings.Count -gt 0) "$mode requires a safe warning." }
        if ($mode -eq 'denied') { Assert ($table.warnings[0] -like '*Microsoft.Network/virtualHubs/effectiveRoutes/action*Reader alone*') 'Explain diagnostic-action RBAC, not Reader alone.' }
        if ($mode -eq 'table-bound') { Assert ($table.routes.Count -eq 10000) 'Enforce per-table row bound with explicit truncation.' }
        if ($mode -eq 'total-bound') {
            Assert (@($capture.observations.tables | ForEach-Object { $_.routes }).Count -eq 20000) 'Enforce total row bound.'
            Assert ($capture.observations.tables[2].status -eq 'truncated' -and $capture.observations.tables[2].routes.Count -eq 0) 'Exhausted total budget must never look empty/complete.'
        }
        $calls = @(Get-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG | Where-Object { $_ } | ForEach-Object { ,($_ | ConvertFrom-Json) })
        Assert ($calls.Count -eq $(if ($mode -eq 'missing-default') { 0 } else { $tableCount })) "$mode must query only discovered selected-WAN routable tables, once each."
        foreach ($call in $calls) {
            Assert (($call[0..2] -join ' ') -eq 'network vhub get-effective-routes' -and $call -notcontains '--no-wait') 'Use only the supported async-waiting CLI command.'
            Assert ($call[[Array]::IndexOf($call, '--resource-type') + 1] -ceq 'RouteTable') 'Explicit resource type is mandatory.'
            $id = $call[[Array]::IndexOf($call, '--resource-id') + 1]
            Assert ($id -like '*/hubRouteTables/defaultRouteTable' -or ($mode -in @('custom','none') -and $id -like '*/hubRouteTables/business')) 'Only discovered tables may be queried; None is not a routable lookup table.'
            Assert ($call[[Array]::IndexOf($call, '--subscription') + 1] -eq '11111111-1111-1111-1111-111111111111') 'Explicit subscription scope is mandatory.'
            Assert ($call[[Array]::IndexOf($call, '--output') + 1] -eq 'json' -and $call -contains '--only-show-errors') 'Use ordinary JSON output, not debug headers.'
            Assert ($call[[Array]::IndexOf($call, '--name') + 1] -ceq ($id -split '/')[-3]) 'Hub scope must come from ARM ID, not display name.'
            Assert ($call[[Array]::IndexOf($call, '--resource-group') + 1] -ceq ($id -split '/')[4]) 'Explicit resource group scope is mandatory.'
            if ($mode -eq 'argument-safety') {
                Assert ($call[[Array]::IndexOf($call, '--name') + 1] -ceq 'west & app!%PATH% (x)') 'Shell metacharacters must survive as a single literal argument.'
            }
        }
        Write-Host "Verified effective routes: $mode."
    }
    $sizeModes = if ($Suite -eq 'Metadata') { @() } else { @('oversize-v1', 'oversize-v2') }
    foreach ($mode in $sizeModes) {
        $env:MOCK_EFFECTIVE_MODE = $mode
        $file = Join-Path $output "$mode.json"
        Set-Content -LiteralPath $file -Value 'preserve existing file' -NoNewline
        $extra = if ($mode -eq 'oversize-v2') { @('-IncludeEffectiveRoutes') } else { @() }
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force @extra 2>&1 | Out-String
        Assert ($LASTEXITCODE -ne 0 -and $result -like '*Capture exceeds the app limit*') "$mode must fail before writing: $result"
        Assert ((Get-Content -LiteralPath $file -Raw) -ceq 'preserve existing file') "$mode must not partially overwrite the existing file."
    }
    $env:MOCK_EFFECTIVE_MODE = 'normal'
    foreach ($mode in @('known', 'failure', 'version-failure', 'invalid', 'missing-fields', 'wrong-shape', 'null-tenant', 'wrong-subscription', 'wrong-cloud')) {
        $env:MOCK_METADATA_MODE = $mode
        Set-Content -LiteralPath $env:MOCK_METADATA_LOG -Value ''
        Set-Content -LiteralPath $env:MOCK_AZ_LOG -Value ''
        Set-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Value ''
        $file = Join-Path $output "metadata-$mode.json"
        Set-Content -LiteralPath $file -Value 'preserve existing file' -NoNewline
        $result = & $pwshPath -NoLogo -NoProfile -NonInteractive -File $collector -VirtualWanId $wanId -OutputFile $file -Force -IncludeEffectiveRoutes 2>&1 | Out-String
        $code = $LASTEXITCODE
        Assert ($result -notlike '*must-not-be-exported*') "$mode must not display raw metadata or CLI errors."
        $calls = @(Get-Content -LiteralPath $env:MOCK_METADATA_LOG | Where-Object { $_ } | ForEach-Object { ,($_ | ConvertFrom-Json) })
        Assert ($calls.Count -eq 2) 'Metadata collection must be bounded to one version and one account call, without retries.'
        Assert (($calls[0] -join ' ') -ceq 'version --output json --only-show-errors') 'Only obtain the version JSON, not debug logs.'
        Assert (($calls[1] -join ' ') -ceq "account show --subscription 11111111-1111-1111-1111-111111111111 --query {subscriptionId:id,tenantId:tenantId,cloud:environmentName} --output json --only-show-errors") 'Select only non-personal account fields and the selected subscription.'
        if ($mode -in @('wrong-subscription', 'wrong-cloud')) {
            Assert ($code -ne 0 -and $result -like '*does not match*') "$mode must reject a known scope mismatch."
            Assert ((Get-Content -LiteralPath $file -Raw) -ceq 'preserve existing file') "$mode must preserve an existing file."
            Assert ([string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $env:MOCK_AZ_LOG -Raw))) "$mode must stop before any resource reads."
            Assert ([string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Raw))) "$mode must stop before diagnostics."
        } else {
            Assert ($code -eq 0) "$mode metadata collector failed: $result"
            $json = Get-Content -LiteralPath $file -Raw
            $capture = $json | ConvertFrom-Json
            Assert ((($capture.context.PSObject.Properties.Name | Sort-Object) -join ',') -ceq 'azureCliVersion,cloud,subscriptionId,tenantId') 'Metadata context must have exactly the agreed four fields.'
            Assert ($capture.context.cloud -ceq 'AzureCloud' -and $capture.context.subscriptionId -ceq '11111111-1111-1111-1111-111111111111') 'Retain the requested public-Azure scope.'
            Assert ($capture.complete) 'Missing optional metadata must not change structural completeness.'
            Assert ($json -notlike '*must-not-be-exported*') "$mode must project only validated metadata."
            $knownTenant = $mode -in @('known', 'version-failure')
            $knownVersion = $mode -notin @('failure', 'version-failure', 'invalid')
            if ($knownTenant) {
                Assert ($capture.context.tenantId -ceq '33333333-3333-3333-3333-333333333333' -and $result -like '*Tenant: 33333333-3333-3333-3333-333333333333*') 'Display only the verified selected tenant ID.'
            } else {
                Assert ($null -eq $capture.context.tenantId -and @($capture.warnings | Where-Object { $_ -like '*tenantId is null*' }).Count -eq 1) 'Unknown tenant/scope must be nullable with one explicit warning.'
                Assert ($result -like '*Tenant: unknown*') 'Display unknown metadata explicitly.'
            }
            if ($knownVersion) { Assert ($capture.context.azureCliVersion -ceq '2.80.0') 'Capture the actual azure-cli version only.' }
            else { Assert ($null -eq $capture.context.azureCliVersion -and @($capture.warnings | Where-Object { $_ -like '*azureCliVersion is null*' }).Count -eq 1) 'Unknown/invalid CLI version must be nullable with one explicit warning.' }
            Assert ($result -like '*subscription: 11111111-1111-1111-1111-111111111111*') 'Show selected subscription locally without account PII.'
            if ($mode -eq 'known') { Assert ($capture.warnings.Count -eq 0) 'Verified known metadata needs no warning.' }
            if ($mode -in @('failure', 'missing-fields')) {
                Assert ($capture.hubs.Count -eq 1 -and $capture.observations.tables[0].status -eq 'unsupported' -and $capture.observations.tables[0].routes.Count -eq 0) 'Unverified account cloud/scope must preserve configuration but make route sections unavailable.'
                Assert ($capture.observations.tables[0].warnings[0] -like '*did not confirm AzureCloud*') 'Unverified route scope needs an explicit safe warning.'
                Assert ([string]::IsNullOrWhiteSpace((Get-Content -LiteralPath $env:MOCK_EFFECTIVE_LOG -Raw))) 'Never execute effective-route actions when account cloud/subscription cannot be confirmed.'
            }
        }
        Write-Host "Verified metadata: $mode."
    }
    $env:MOCK_EFFECTIVE_MODE = 'timeout'
    $env:MOCK_METADATA_MODE = ''
    $tokens = $null
    $parseErrors = $null
    $ast = [Management.Automation.Language.Parser]::ParseFile($collector, [ref]$tokens, [ref]$parseErrors)
    $invokeFunction = $ast.Find({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-CaptureAz' }, $true)
    . ([scriptblock]::Create($invokeFunction.Extent.Text))
    $azPath = $wrapper
    $script:requests = 0
    $script:clock = [Diagnostics.Stopwatch]::StartNew()
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $timeoutMessage = ''
    try { $null = Invoke-CaptureAz @('network', 'vhub', 'get-effective-routes') 3 }
    catch { $timeoutMessage = $_.Exception.Message }
    Assert ($timeoutMessage -ceq 'CLI operation timed out.' -and $watch.Elapsed.TotalSeconds -lt 15) 'The real subprocess helper must terminate a hanging CLI at the configured deadline without exporting errors.'
    Write-Host "Collector $Suite integration checks passed, including metadata scope/privacy, 429, missing extension and bounded subprocess timeout."
} finally {
    $env:PATH = $originalPath
    Remove-Item Env:MOCK_AZ_MODE, Env:MOCK_AZ_LOG, Env:MOCK_BASE_FIXTURE, Env:MOCK_EFFECTIVE_MODE, Env:MOCK_EFFECTIVE_LOG, Env:MOCK_METADATA_MODE, Env:MOCK_METADATA_LOG, Env:MOCK_VNET_COUNT, Env:MOCK_ER_MODE, Env:MOCK_BRANCH_MODE -ErrorAction SilentlyContinue
}
