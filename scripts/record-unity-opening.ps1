param(
    [string]$Player,
    [Parameter(Mandatory)][string]$Output,
    [string]$Ffmpeg = "ffmpeg"
)

$ErrorActionPreference = "Stop"
if (!$Player) { $Player = "$PSScriptRoot/../Unity/StationSub07/Builds/Windows/StationSub07.exe" }
$exe = (Resolve-Path -LiteralPath $Player).Path
$encoder = (Get-Command $Ffmpeg -CommandType Application).Source
$movie = [IO.Path]::GetFullPath($Output)
if (Test-Path -LiteralPath $movie) { throw "Output already exists: $movie" }
$directory = [IO.Path]::GetDirectoryName($movie)
[IO.Directory]::CreateDirectory($directory) | Out-Null
$captureId = [guid]::NewGuid().ToString("N")
$playerLog = Join-Path $directory ("record-" + $captureId + ".log")
# Only the Player's own rendered backbuffer is captured. Reserve about 2 GB until encoding finishes.
$raw = Join-Path $directory ("record-" + $captureId + ".rgb")
$argsPlayer = '-sub07-record-route -sub07-offscreen -sub07-frames "{0}" -sub07-shadows off -sub07-cap 60 -screen-width 1280 -screen-height 720 -screen-fullscreen 0 -force-d3d11 -logFile "{1}"' -f $raw,$playerLog
$p = Start-Process -FilePath $exe -WindowStyle Hidden -ArgumentList $argsPlayer -PassThru
try {
    if (!$p.WaitForExit(100000)) { throw "Route completion timed out. See $playerLog" }
    if ($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $playerLog -Pattern '^SUB07_PERF_OK' -Quiet)) {
        throw "Player route failed. See $playerLog"
    }
    $length = (Get-Item -LiteralPath $raw).Length
    if ($length % (1280 * 720 * 3) -ne 0 -or $length -lt (1280 * 720 * 3 * 30 * 20)) {
        throw "Incomplete recording. See $playerLog"
    }
    & $encoder -hide_banner -loglevel error -n -f rawvideo -pixel_format rgb24 -video_size 1280x720 -framerate 30 -i $raw -vf vflip -pix_fmt yuv420p -an -c:v libx264 -crf 19 -preset veryfast -movflags +faststart $movie
    if ($LASTEXITCODE -ne 0) { throw "Encoding failed with exit code $LASTEXITCODE." }
    Get-Item -LiteralPath $movie
}
finally {
    if (!$p.HasExited) { $p.Kill(); $p.WaitForExit() }
    $p.Dispose()
    if (Test-Path -LiteralPath $raw) { Remove-Item -LiteralPath $raw }
}
