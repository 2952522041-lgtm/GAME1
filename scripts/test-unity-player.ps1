param(
    [string]$Player = "$PSScriptRoot/../Unity/StationSub07/Builds/Windows/StationSub07.exe",
    [string]$Output = "$PSScriptRoot/../Unity/StationSub07/Logs",
    [ValidateSet("Smoke", "Profile", "Startup")][string]$Mode = "Smoke",
    [ValidateSet("all", "720p-off", "1080p-off", "1080p-on")][string]$Only = "all",
    [switch]$RequireVoice,
    [ValidateRange(30, 360)][int]$Cap = 120
)

$ErrorActionPreference = "Stop"
$exe = (Resolve-Path -LiteralPath $Player).Path
$folder = Join-Path ([IO.Path]::GetFullPath($Output)) ("player-" + $Mode + "-" + [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss-fff"))
[IO.Directory]::CreateDirectory($folder) | Out-Null
Write-Output "Results: $folder"

function Invoke-StationPlayer {
    param([string]$Name, [string]$Flags, [string]$Success, [int]$Width = 1280, [int]$Height = 720, [int]$Timeout = 90)
    $log = Join-Path $folder ($Name + ".log")
    $options = '-force-d3d11 -screen-fullscreen 0 -screen-width {0} -screen-height {1} -logFile "{2}" {3}' -f $Width,$Height,$log,$Flags
    $process = Start-Process -FilePath $exe -ArgumentList $options -WindowStyle Hidden -PassThru
    try {
        # Mono does not report working set peaks on every Windows player. Query the OS
        # from outside the game, with no allocations inside the frame being measured.
        $peak = [long]0
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (!$process.WaitForExit(500)) {
            if ($timer.Elapsed.TotalSeconds -gt $Timeout) { throw "Timeout: $log" }
            try {
                $process.Refresh()
                $peak = [Math]::Max($peak, [long]$process.PeakWorkingSet64)
            }
            catch [InvalidOperationException] {
                if (!$process.HasExited) { throw }
            }
        }
        [PSCustomObject]@{run=$Name; working_set_peak_bytes=$peak; seconds=[Math]::Round($timer.Elapsed.TotalSeconds, 3)} |
            Export-Csv -LiteralPath (Join-Path $folder 'processes.csv') -NoTypeInformation -Encoding UTF8 -Append
        if (!(Test-Path -LiteralPath $log)) { throw "Player did not create $log" }
        $lines = Get-Content -LiteralPath $log -Encoding UTF8
        Write-Output "$Name ($($process.ExitCode))"
        $lines | Where-Object { $_ -match '^SUB07_|^(\w+\.)*\w*Exception:|^Error' }
        if ($process.ExitCode -ne 0 -or !($lines -match $Success) -or
            ($lines -match '^SUB07_\w+_FAIL|^(\w+\.)*\w*Exception:')) { throw "Player failed: $log" }
        if ($Name -like "*-resume" -and (!($lines -match '^SUB07_CORRIDOR_PASS') -or
            ($RequireVoice -and !($lines -match '^SUB07_SMOKE_VOICE')))) { throw "Incomplete resume: $log" }
        if ($Name -like "*-desk" -and !($lines -match '^SUB07_DESK_PASS')) { throw "Incomplete desk check: $log" }
    }
    finally {
        if (!$process.HasExited) { $process.Kill() }
        $process.Dispose()
    }
}

if ($Mode -eq "Smoke") {
    foreach ($choice in "cooperate", "demand", "silence") {
        # Each answer gets a new disposable save directory, shared only by its three launches.
        $slot = [guid]::NewGuid().ToString("N")
        foreach ($stage in "save", "resume", "desk") {
            $flags = "-sub07-smoke -sub07-smoke-stage $stage -sub07-smoke-choice $choice -sub07-smoke-slot $slot"
            if ($RequireVoice) { $flags += " -sub07-smoke-voice" }
            if ($choice -eq "cooperate" -and $stage -eq "desk") { $flags += " -sub07-soak" }
            Invoke-StationPlayer "$choice-$stage" $flags '^SUB07_SMOKE_PASS'
        }
    }
}
else {
    $flags = '-sub07-perf -sub07-offscreen -sub07-out "{0}" -sub07-cap {1}' -f $folder,$Cap
    if ($Mode -eq "Profile") {
        powercfg /getactivescheme | Out-File (Join-Path $folder "power.txt") -Encoding utf8
        Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | Export-Csv (Join-Path $folder "gpu.csv") -NoTypeInformation -Encoding utf8
        if ($Only -in "all","720p-off") { Invoke-StationPlayer "720p-off" "$flags -sub07-shadows off" '^SUB07_PERF_OK' 1280 720 480 }
        if ($Only -in "all","1080p-off") { Invoke-StationPlayer "1080p-off" "$flags -sub07-shadows off" '^SUB07_PERF_OK' 1920 1080 480 }
        if ($Only -in "all","1080p-on") { Invoke-StationPlayer "1080p-on" "$flags -sub07-shadows on" '^SUB07_PERF_OK' 1920 1080 480 }
    }
    else {
        foreach ($trial in 1..3) {
            Invoke-StationPlayer "start-$trial" "$flags -sub07-startup-only -sub07-shadows off" '^SUB07_STARTUP_OK' 1920 1080
        }
    }
}
