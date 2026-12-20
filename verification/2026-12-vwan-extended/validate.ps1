param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$directory = [IO.Path]::GetFullPath($OutputDirectory)
$historical = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\2026-12-vwan\evidence'))
if ($directory.StartsWith($historical, [StringComparison]::OrdinalIgnoreCase)) { throw 'Historical evidence is immutable.' }
[IO.Directory]::CreateDirectory($directory) | Out-Null
$prefix = Join-Path ([IO.Path]::GetTempPath()) ("vwan-extended-" + [Guid]::NewGuid().ToString('N'))
$bundle = "$prefix.mjs"
$arm = "$prefix-arm.json"
$tests = "$prefix-tests.json"
$matrix = "$prefix-matrix.mjs"
$priorOutput = $env:VWAN_EXTENDED_OUTPUT
try {
    & npm run build:platform
    if ($LASTEXITCODE -ne 0) { throw 'Current platform build failed.' }
    & npx tsc --ignoreConfig --noEmit --target ES2023 --module esnext --moduleResolution bundler `
        --esModuleInterop --skipLibCheck --jsx react-jsx --types node `
        verification\2026-12-vwan-extended\qualify.ts
    if ($LASTEXITCODE -ne 0) { throw 'Qualification harness type check failed.' }
    & npx esbuild verification\2026-12-vwan-extended\qualify.ts --bundle --platform=node --format=esm "--outfile=$bundle"
    if ($LASTEXITCODE -ne 0) { throw 'Qualification harness build failed.' }
    $env:VWAN_EXTENDED_OUTPUT = $directory
    & node $bundle
    $qualificationExit = $LASTEXITCODE
    if ($qualificationExit -notin @(0, 2)) { throw 'Qualification found a violated assertion or failed reproduction.' }
    $summary = Get-Content (Join-Path $directory 'summary.json') -Raw | ConvertFrom-Json -Depth 100
    $unknownCompetition = @($summary.authoredScenarios | Where-Object { $_.competition.outcome -eq 'not assessed' }).Count
    if (($qualificationExit -eq 2) -ne ($unknownCompetition -gt 0)) { throw 'Unknown exit and retained evidence disagree.' }
    & az bicep build --file (Join-Path $directory 'supported-starter.bicep') --outfile $arm --only-show-errors
    if ($LASTEXITCODE -ne 0) { throw 'Exact generated Bicep failed local compilation.' }
    $compiled = Get-Content $arm -Raw | ConvertFrom-Json -Depth 100
    $instances = 0
    foreach ($resource in $compiled.resources) {
        if (!$resource.copy) { $instances++; continue }
        if ($resource.copy.count -notmatch "^\[length\(parameters\('([^']+)'\)\)\]$") {
            throw 'Unexpected compiled loop expression; do not guess resource instance count.'
        }
        $instances += @($compiled.parameters.($Matches[1]).defaultValue).Count
    }
    if (@($compiled.resources).Count -ne 5 -or $instances -ne 6) { throw 'Unexpected compiled deployment scope.' }
    & npx esbuild verification\wan-route-matrix.ts --bundle --platform=node --format=esm "--outfile=$matrix"
    if ($LASTEXITCODE -ne 0) { throw 'Observed/model CLI build failed.' }
    foreach ($name in @('baseline-v2', 'isolated-v2')) {
        $capture = Join-Path $historical "$name.json"
        $at = ([DateTimeOffset](Get-Content $capture -Raw | ConvertFrom-Json -Depth 100).capturedAt).ToUniversalTime().ToString('o')
        & node $matrix $capture (Join-Path $directory "$name-requirements.json") $at |
            Set-Content (Join-Path $directory "$name-cli-matrix.json") -Encoding utf8NoBOM
        if ($LASTEXITCODE -ne 0) { throw "Independent historical matrix failed: $name." }
    }
    & npx vitest run src/azure-net/wan-files.test.ts src/azure-net/mixed-capabilities.test.ts `
        src/azure-net/wan-route-assertions.test.ts platform/assessment.test.ts --reporter=json "--outputFile=$tests"
    if ($LASTEXITCODE -ne 0) { throw 'Targeted platform/import/export regression tests failed.' }
    $testResult = Get-Content $tests -Raw | ConvertFrom-Json -Depth 100
    $receipt = @{
        completedAt = [DateTime]::UtcNow.ToString('o')
        platformBuild = 'passed'; harnessTypeCheck = 'passed'
        qualificationExit = $qualificationExit; unassessedCompetitionCases = $unknownCompetition
        localBicepCompilation = 'passed'; compiledResourceDeclarations = @($compiled.resources).Count
        defaultParameterResourceInstances = $instances
        armValidation = 'not-run-no-approved-task-resource-group'; whatIf = 'not-run'; deployment = 'not-run'
        historicalIndependentCliMatrices = @('baseline-v2: exit 0', 'isolated-v2: exit 0')
        regressionTests = @{ passed = $testResult.numPassedTests; failed = $testResult.numFailedTests; success = $testResult.success }
        liveQualified = $false
    }
    $receipt | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $directory 'validation.json') -Encoding utf8NoBOM
    foreach ($file in Get-ChildItem -LiteralPath $directory -File) {
        if ($file.Extension -notin @('.json', '.bicep')) { continue }
        $text = [IO.File]::ReadAllText($file.FullName).Replace("`r`n", "`n")
        [IO.File]::WriteAllText($file.FullName, $text, [Text.UTF8Encoding]::new($false))
    }
    $hashes = @(Get-ChildItem -LiteralPath $directory -File | Where-Object Name -ne 'SHA256SUMS.json' |
        Sort-Object Name | ForEach-Object {
            @{ file = $_.Name; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
        })
    [IO.File]::WriteAllText((Join-Path $directory 'SHA256SUMS.json'),
        (($hashes | ConvertTo-Json -Depth 5).Replace("`r`n", "`n") + "`n"), [Text.UTF8Encoding]::new($false))
    $receipt | ConvertTo-Json -Depth 10
} finally {
    $env:VWAN_EXTENDED_OUTPUT = $priorOutput
    foreach ($file in @($bundle, $arm, $tests, $matrix)) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
}
