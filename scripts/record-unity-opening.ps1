param(
    [Parameter(Mandatory)][string]$Player,
    [Parameter(Mandatory)][string]$Output,
    [string]$Ffmpeg = "ffmpeg"
)

$ErrorActionPreference = "Stop"
$exe = (Resolve-Path -LiteralPath $Player).Path
$movie = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $movie) { throw "Output already exists: $movie" }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($movie)) | Out-Null
$captureId = [guid]::NewGuid().ToString("N")
$playerLog = Join-Path ([IO.Path]::GetDirectoryName($movie)) ("record-" + $captureId + ".log")
$argsPlayer = '-sub07-perf -sub07-record-route -sub07-shadows off -sub07-cap 60 -screen-width 1280 -screen-height 720 -screen-fullscreen 0 -force-d3d11 -logFile "' + $playerLog + '"'
$p = Start-Process -FilePath $exe -WindowStyle Normal -ArgumentList $argsPlayer -PassThru
$encoder = $null
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    while ($p.MainWindowHandle -eq 0 -or !(Test-Path -LiteralPath $playerLog) -or
        !(Select-String -LiteralPath $playerLog -Pattern 'SUB07_PERF_BEGIN' -Quiet)) {
        if ($p.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw "Player did not enter the route. See $playerLog" }
        Start-Sleep -Milliseconds 100
        $p.Refresh()
    }
    # gfxcapture targets this HWND only and also works when other windows overlap the game.
    $filter = "gfxcapture=hwnd=$($p.MainWindowHandle.ToInt64()):capture_cursor=0:max_framerate=30,hwdownload,format=bgra,format=yuv420p[v]"
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command $Ffmpeg -CommandType Application).Source
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.Arguments = "-hide_banner -loglevel warning -n -filter_complex `"$filter`" -map [v] -an -r 30 -c:v libx264 -crf 21 -preset veryfast -movflags +faststart `"$movie`""
    $encoder = [Diagnostics.Process]::Start($info)
    if (!$p.WaitForExit(90000)) { throw "Route completion timed out. See $playerLog" }
    if ($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $playerLog -Pattern 'SUB07_PERF_OK' -Quiet)) {
        throw "Player route failed. See $playerLog"
    }
    if (!$encoder.HasExited) {
        $encoder.StandardInput.WriteLine("q")
        $encoder.StandardInput.Flush()
        if (!$encoder.WaitForExit(10000)) { throw "Encoder did not finish." }
    }
    if ($encoder.ExitCode -ne 0) { throw "Window capture failed with exit code $($encoder.ExitCode)." }
    Get-Item -LiteralPath $movie
}
finally {
    if (!$p.HasExited) { $p.Kill() }
    $p.Dispose()
    if ($null -ne $encoder) {
        if (!$encoder.HasExited) { $encoder.Kill() }
        $encoder.Dispose()
    }
}
