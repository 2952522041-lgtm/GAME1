param(
    [string]$Player = "$PSScriptRoot/../Unity/StationSub07/Builds/Windows/StationSub07.exe",
    [string]$Output = "$PSScriptRoot/../Unity/StationSub07/Logs",
    [string]$Route = 'all',
    [switch]$Stills,
    [switch]$Watch,
    [switch]$Trace,
    [switch]$NoPrefetch,
    [ValidateSet(720,1080)][int]$Height = 720,
    [ValidateRange(60,1800)][int]$Timeout = 180
)

$ErrorActionPreference = 'Stop'
if ($Trace -and $Stills) { throw 'Run CPU trace and PNG capture separately.' }
$exe = (Resolve-Path -LiteralPath $Player).Path
. "$PSScriptRoot/desktop-routes.ps1"

$names = @($routes.Keys | Where-Object { $_ -like 'test-*' } | ForEach-Object { $_.Substring(5) })
if ($Route -ne 'all') {
    if ($names -notcontains $Route) { throw "Unknown -Route $Route. Available: $($names -join ', ')" }
    $names = @($Route)
}
if (!$names.Count) { throw 'No desktop routes found.' }
$folder = Join-Path ([IO.Path]::GetFullPath($Output)) ('campaign-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff'))
[void][IO.Directory]::CreateDirectory($folder)
# A new GUID shares the gallery between these fresh games without reading a retail slot.
$id = [Guid]::NewGuid().ToString('N')
$slot = Join-Path ([IO.Path]::GetTempPath()) "Sub07-smoke-$id"
[void][IO.Directory]::CreateDirectory($slot)
$encoding = [Text.UTF8Encoding]::new($false)
$allMatches = [Collections.Generic.HashSet[string]]::new()
$lastAudit = ''
Write-Output "Results: $folder"
Write-Output "Test-only slot: $slot"
$width = [int]($Height * 16 / 9)
foreach ($name in $names) {
    $actions = @(Expand-StationRoute "test-$name")
    # Optionally play the entire take. Stills then also sample the performance.
    if ($Watch) { $actions = @($actions -replace '^skip$','watch') }
    $parts = ($actions -join [char]10) -split '(?m)^restart$'
    if ($actions -notcontains 'new' -or !($actions -match '^expect ending ')) { throw "$name needs a fresh start and expected ending." }
    $part = 0
    $runId = ''
    foreach ($script in $parts) {
        $part++
        $steps = $script.Trim()
        if ($part -gt 1) { $steps = "resume`n$steps" }
        $key = "$name-$part"
        $log = Join-Path $folder "$key.log"
        [IO.File]::WriteAllText("$slot/steps.txt", $steps, $encoding)
        [IO.File]::WriteAllText("$folder/$key.txt", $steps, $encoding)
        $flags = '-force-d3d11 -screen-fullscreen 0 -screen-width {0} -screen-height {1} -logFile "{2}" -sub07-offscreen -sub07-campaign -sub07-smoke-slot {3}' -f $width,$Height,$log,$id
        if ($Stills) { $flags += ' -sub07-stills' }
        if ($Trace) { $flags += ' -sub07-trace' }
        if ($NoPrefetch) { $flags += ' -sub07-no-prefetch' }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $process = Start-Process -FilePath $exe -ArgumentList $flags -WindowStyle Hidden -PassThru
        try {
            if (!$process.WaitForExit(1000*$Timeout)) { throw "Timeout: $log" }
            if ($Stills) {
                $destination = Join-Path $folder $key
                [void][IO.Directory]::CreateDirectory($destination)
                Get-ChildItem -LiteralPath $slot -Filter '*.png' -File | ForEach-Object {
                    Move-Item -LiteralPath $_.FullName -Destination $destination
                }
            }
            if ($Trace -and (Test-Path -LiteralPath "$slot/dev-markers.csv")) {
                Move-Item -LiteralPath "$slot/dev-markers.csv" -Destination "$folder/$key.markers.csv"
            }
            $lines = Get-Content -LiteralPath $log -Encoding UTF8
            $pass = $lines -match '^SUB07_CAMPAIGN_PASS '
            $audit = $lines -match '^SUB07_AUDIT '
            $fail = $lines -match '^SUB07_CAMPAIGN_FAIL|^(\w+\.)*\w*Exception:|^Shader error|^Error'
            if ($process.ExitCode -ne 0 -or $pass.Count -ne 1 -or !$audit -or $fail) {
                $fail | Write-Output
                $lines -match '^SUB07_STEP' | Select-Object -Last 1
                throw "Player exit $($process.ExitCode). See $log"
            }
            $perAction = @($lines -match '^SUB07_ACTION ')
            if ($perAction.Count) {
                $perAction | ForEach-Object {
                    if ($_ -match 'step=(\d+) peak_ms=([0-9.]+) count=(\d+) over100=(\d+) action=(.+)$') {
                        [PSCustomObject]@{ route=$name; part=$part; step=$Matches[1]; peak_ms=$Matches[2];
                            frames=$Matches[3]; over100=$Matches[4]; action=$Matches[5] }
                    }
                } | Export-Csv "$folder/actions.csv" -Encoding UTF8 -Append -NoTypeInformation
            }
            $lastAudit = $audit[-1]
            if ($lastAudit -notmatch ' run=([0-9a-f]{32}) ') { throw "Missing run id in $log" }
            if ($runId -and $runId -ne $Matches[1]) { throw "Run changed on resume in $log" }
            $runId = $Matches[1]
            $lines -match '^SUB07_MATCH ' | ForEach-Object { [void]$allMatches.Add($_.Split(' ')[1]) }
            Write-Output "$key $pass"
            [PSCustomObject]@{
                route=$name; part=$part; seconds=[Math]::Round($timer.Elapsed.TotalSeconds,3)
                run=$runId; summary=$pass[0]; archive=($lastAudit -split ' run=')[0]
            } | Export-Csv "$folder/summary.csv" -Encoding UTF8 -Append -NoTypeInformation
        } finally {
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit(10000) | Out-Null }
            $process.Dispose()
        }
    }
}
Write-Output $lastAudit
Write-Output "Matched $($allMatches.Count) statements"
if ($Route -eq 'all') {
    $reference = Get-Content "$PSScriptRoot/../migration/sub07.reference.json" -Encoding UTF8 -Raw | ConvertFrom-Json
    foreach ($statement in $reference.statements) {
        if (!$allMatches.Contains($statement.id)) { throw "Missing recorder proof: $($statement.id)" }
    }
    foreach ($card in $reference.endings) {
        if (!$lastAudit.Contains($card.id)) { throw "Missing ending: $($card.id)" }
    }
    if (!$lastAudit.Contains("timeline=$($reference.timeline.Count) ")) { throw 'Incomplete timeline' }
}
