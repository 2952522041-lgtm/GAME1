param(
    [string]$Player = "$PSScriptRoot/../Unity/StationSub07/Builds/Windows/StationSub07.exe",
    [string]$Output = "$PSScriptRoot/../Unity/StationSub07/Logs",
    [ValidateSet('all','720p-off','1080p-off','1080p-on')][string]$Only = 'all',
    [ValidateRange(30,360)][int]$Cap = 120,
    [ValidateRange(1,10)][int]$Rounds = 3,
    [ValidateRange(-1,31)][int]$DeviceIndex = -1,
    [string]$ExpectedGpu,
    [switch]$SkipGpuUsage,
    [switch]$Quick
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Player).Path
. "$PSScriptRoot/desktop-routes.ps1"

$stamp=[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
$folder=Join-Path ([IO.Path]::GetFullPath($Output)) ("station-profile-" + $stamp)
[void][IO.Directory]::CreateDirectory($folder)
$encoding=[Text.UTF8Encoding]::new($false)
$steps=(Expand-StationRoute 'workload') -join [char]10
[IO.File]::WriteAllText("$folder/workload.txt", $steps, $encoding)
Write-Output "Results: $folder"
powercfg.exe /getactivescheme | Out-File "$folder/power.txt" -Encoding UTF8
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,TotalVisibleMemorySize |
    Export-Csv "$folder/os.csv" -NoTypeInformation -Encoding UTF8
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors |
    Export-Csv "$folder/cpu.csv" -NoTypeInformation -Encoding UTF8
Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | Export-Csv "$folder/adapters.csv" -NoTypeInformation -Encoding UTF8
# On some D3D11 Players FrameTimingManager returns no GPU durations. Windows
# can still measure this process's busiest 3D engine over one-second intervals.
# Keep the two statistics separate and never substitute one for the other.
$counterReady = !$SkipGpuUsage -and (Get-Command Get-Counter -ErrorAction SilentlyContinue) -and
    (Get-Counter -ListSet 'GPU Engine' -ErrorAction SilentlyContinue)
$settings=if($Only -eq 'all') { @('720p-off','1080p-off','1080p-on') } else { @($Only) }
if ($Quick) { $Rounds=1 }
foreach ($setup in $settings) {
    $size=if($setup.StartsWith('720')) { '1280 -screen-height 720' } else { '1920 -screen-height 1080' }
    $shadow=$setup.Split('-')[1]
    foreach ($round in 1..$Rounds) {
        $id=[Guid]::NewGuid().ToString('N')
        $slot=Join-Path ([IO.Path]::GetTempPath()) "Sub07-smoke-$id"
        [void][IO.Directory]::CreateDirectory($slot)
        [IO.File]::WriteAllText("$slot/steps.txt", $steps, $encoding)
        $dest=Join-Path $folder "$setup-$round"
        [void][IO.Directory]::CreateDirectory($dest)
        $log=Join-Path $dest 'player.log'
        $flags='-force-d3d11 -screen-fullscreen 0 -screen-width {0} -logFile "{1}" -sub07-offscreen -sub07-campaign -sub07-smoke-slot {2} -sub07-measure -sub07-cap {3} -sub07-shadows {4}' -f $size,$log,$id,$Cap,$shadow
        if ($DeviceIndex -ge 0) { $flags += " -force-device-index $DeviceIndex" }
        if ($Quick) { $flags += ' -sub07-short-profile' }
        $timer=[Diagnostics.Stopwatch]::StartNew()
        $process=Start-Process -FilePath $exe -ArgumentList $flags -WindowStyle Hidden -PassThru
        Write-Output "$setup $round/$Rounds"
        try {
            $gpuReadings = [Collections.Generic.List[object]]::new()
            $counter = '\GPU Engine(pid_' + $process.Id + '_*engtype_3D)\Utilization Percentage'
            $peak=[long]0
            while (!$process.WaitForExit(400)) {
                if ($timer.Elapsed.TotalSeconds -gt 710) { throw "Profile timed out: $log" }
                if ($counterReady -and $timer.Elapsed.TotalSeconds -gt 2) {
                    $start = [DateTime]::UtcNow.ToFileTimeUtc()
                    $raw = Get-Counter -Counter $counter -ErrorAction SilentlyContinue
                    $end = [DateTime]::UtcNow.ToFileTimeUtc()
                    $best = $raw.CounterSamples | Where-Object { $_.Status -in 0,1 -and $_.CookedValue -ge 0 } |
                        Sort-Object CookedValue -Descending | Select-Object -First 1
                    if ($best) {
                        $gpuReadings.Add([PSCustomObject]@{
                            start=$start; end=$end; raw=[math]::Round($best.CookedValue,3)
                            # Timer ratios can stray a fraction above 100 at saturation.
                            busy=[math]::Min(100.0,[math]::Round([double]$best.CookedValue,3))
                        })
                    }
                }
                try {
                    $process.Refresh()
                    $peak=[Math]::Max($peak,[long]$process.PeakWorkingSet64)
                } catch [InvalidOperationException] {
                    if (!$process.HasExited) { throw }
                }
            }
            $lines=Get-Content -LiteralPath $log -Encoding UTF8
            $fail=$lines -match '^SUB07_CAMPAIGN_FAIL|^(\w+\.)*\w*Exception:|^Shader error|^Error'
            $pass=$lines -match '^SUB07_CAMPAIGN_PASS'
            $measure=$lines -match '^SUB07_MEASURE'
            $lines -match '^SUB07_(MEASURE|STUDY)' | Write-Output
            if ($process.ExitCode -ne 0 -or $pass.Count -ne 1 -or $measure.Count -ne 6 -or $fail) {
                $fail | Write-Output
                $lines -match '^SUB07_STEP' | Select-Object -Last 1
                throw "Player exit $($process.ExitCode). See $log"
            }
            $study=$lines -match '^SUB07_STUDY '
            if ($study.Count -ne 1 -or $study[0] -notmatch ' build=(\S+) dev=(\w+) api=(\S+) gpu=(.+) size=(\d+x\d+) cap=(\d+) vsync=(\d+) shadows=(\w+)') {
                throw "Missing graphics configuration in $log"
            }
            $buildId,$dev,$api,$gpu,$actualSize,$actualCap,$vsync,$actualShadow = $Matches[1],$Matches[2],$Matches[3],$Matches[4],$Matches[5],$Matches[6],$Matches[7],$Matches[8]
            if ($ExpectedGpu -and !$gpu.Contains($ExpectedGpu)) { throw "Expected $ExpectedGpu but got $gpu" }
            if ($dev -ne 'False' -or $actualSize -ne ($size -replace ' -screen-height ','x') -or $actualCap -ne $Cap -or $vsync -ne 0 -or
                ($actualShadow -eq 'True') -ne ($shadow -eq 'on')) { throw "Player settings differ. See $log" }
            $samples=Get-ChildItem -LiteralPath $slot -Filter '*.sample.csv'
            if ($samples.Count -ne 6) { throw "Missing samples: $slot" }
            if ($gpuReadings.Count) {
                $gpuReadings | Export-Csv "$dest/engine-utilization.csv" -NoTypeInformation -Encoding UTF8
            }
            foreach ($file in $samples) {
                $sample=Import-Csv -LiteralPath $file.FullName
                # Include complete counter intervals inside a segment only.
                $load = @($gpuReadings | Where-Object { $_.start -ge [long]$sample.start_filetime -and
                                                     $_.end -le [long]$sample.end_filetime })
                $average = if ($load.Count) { [math]::Round(($load | Measure-Object busy -Average).Average,2) }
                $sample | Select-Object @{n='preset';e={$setup}},@{n='round';e={$round}},
                    @{n='gpu_3d_windows';e={$load.Count}},@{n='gpu_3d_pct';e={$average}},
                    @{n='build';e={$buildId}},@{n='gpu';e={$gpu}},@{n='api';e={$api}},@{n='cap';e={$actualCap}},
                    @{n='peak_working_set_bytes';e={$peak}},* |
                    Export-Csv "$folder/summary.csv" -NoTypeInformation -Encoding UTF8 -Append
            }
            Get-ChildItem -LiteralPath $slot -File -Filter '*.csv' |
                ForEach-Object { Move-Item -LiteralPath $_.FullName -Destination $dest }
        } finally {
            if (!$process.HasExited) { $process.Kill(); $process.WaitForExit(10000) | Out-Null }
            $process.Dispose()
        }
    }
}
