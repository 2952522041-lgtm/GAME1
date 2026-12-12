# Run from a standalone checks kit or use -Archive in a source checkout.
# Every invocation uses an empty extraction directory and new temporary slots.
param(
    [string]$Archive,
    [string]$Output,
    [switch]$All,
    [switch]$Watch,
    [switch]$Stills,
    [switch]$RequireVoice
)
$ErrorActionPreference = 'Stop'
$kit = Test-Path -LiteralPath "$PSScriptRoot/game.sha256" -PathType Leaf
if ($kit) {
    $tools = Join-Path $PSScriptRoot 'scripts'
    $sum = "$PSScriptRoot/game.sha256"
    $label = (Get-Content -LiteralPath $sum -Raw -Encoding ASCII).Trim()
    if ($label -notmatch '^[a-f0-9]{64}  (StationSub07-[A-Za-z0-9_-]+-win64\.zip)$') { throw 'Invalid checks manifest.' }
    $filename = $Matches[1]
    if (!$Archive) {
        $Archive = Join-Path $PSScriptRoot $filename
        if (!(Test-Path -LiteralPath $Archive)) { $Archive = Join-Path (Split-Path $PSScriptRoot -Parent) $filename }
    }
} else {
    if (!$Archive) { throw 'Supply -Archive with an original player ZIP and its adjacent .sha256 file.' }
    $tools = $PSScriptRoot
    $sum = "$Archive.sha256"
}
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
if (!$Output) { $Output = Split-Path $archivePath -Parent }
$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
$results = Join-Path ([IO.Path]::GetFullPath($Output)) "Review-$stamp"
if (Test-Path -LiteralPath $results) { throw "Choose a fresh results directory: $results" }
[void][IO.Directory]::CreateDirectory($results)
Write-Output "Checks and extracted Player: $results"
& "$tools/verify-unity-package.ps1" -Archive $archivePath -ChecksumFile $sum -Destination "$results/Player"
$player = "$results/Player/StationSub07.exe"
& "$tools/test-unity-player.ps1" -Player $player -Output $results -Mode Startup
& "$tools/test-unity-player.ps1" -Player $player -Output $results -RequireVoice:$RequireVoice
$route = if ($All) { 'all' } else { 'poster' }
& "$tools/test-unity-campaign.ps1" -Player $player -Output $results -Route $route -Timeout 360 -Watch:$Watch -Stills:$Stills

# A compact receipt that excludes paths, Windows usernames, save IDs and raw logs.
$startup = @(Get-ChildItem -LiteralPath $results -Recurse -File -Filter 'startup.csv' |
    ForEach-Object { Import-Csv -LiteralPath $_.FullName })
$info = Get-Content -LiteralPath "$results/Player/BUILD.txt" -Encoding UTF8
$buildLine = @($info -match '^build=')
if ($buildLine.Count -ne 1 -or $buildLine[0] -notmatch '^build=([0-9a-f]{32}) target=StandaloneWindows64 development=false$') {
    throw 'Release build identifier missing'
}
$guid = $Matches[1]
if ($startup.Count -ne 3 -or @($startup | Where-Object { $_.build -ne $guid }).Count) { throw 'Startup measurement mismatch.' }
$campaign = @(Get-ChildItem -LiteralPath $results -Directory -Filter 'campaign-*')
if ($campaign.Count -ne 1) { throw 'No campaign summary.' }
$checks = @(Import-Csv -LiteralPath "$($campaign[0].FullName)/summary.csv" -Encoding UTF8)
$receipt = @('StationSub07 | Windows verification', "utc=$stamp") +
    @($info -match '^(revision|build)=') +
    @("zip_sha256=$((Get-FileHash -LiteralPath $archivePath).Hash.ToLowerInvariant())",
      "startup_processes=$($startup.Count) smoke_processes=9 campaign_processes=$($checks.Count)",
      "route=$route watch=$([bool]$Watch) stills=$([bool]$Stills) require_voice=$([bool]$RequireVoice)",
      $checks[-1].archive, 'PASS')
[IO.File]::WriteAllLines("$results/receipt.txt",[string[]]$receipt,[Text.UTF8Encoding]::new($false))
$receipt | Write-Output
