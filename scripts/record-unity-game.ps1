param(
    [string]$Player,
    [Parameter(Mandatory)][string]$Output,
    [ValidateSet('demo','soundcheck','blackout','rain')][string]$Route='demo',
    [string]$Ffmpeg="ffmpeg",
    [string]$Ffprobe="ffprobe"
)

$ErrorActionPreference='Stop'
if (!$Player) { $Player = "$PSScriptRoot/../Unity/StationSub07/Builds/Windows/StationSub07.exe" }
. "$PSScriptRoot/desktop-routes.ps1"
# These two capture scripts also use the common interaction fragments, without
# adding new test runs or recording commands to the portable gameplay checks.
$sequence = $Route
if ($Route -in 'blackout','rain') {
    $capture = Get-Content -LiteralPath "$PSScriptRoot/../tests/desktop/film-$Route.txt" -Encoding UTF8 |
        ForEach-Object { $_.Trim() } | Where-Object { $_ -and !$_.StartsWith('#') }
    $sequence = 'record-' + $Route
    $routes[$sequence] = @($capture)
}
$exe=(Resolve-Path -LiteralPath $Player).Path
$encoder=(Get-Command $Ffmpeg -CommandType Application).Source
$reader=(Get-Command $Ffprobe -CommandType Application).Source
$path=[IO.Path]::GetFullPath($Output)
if ([IO.Path]::GetExtension($path) -ne '.mp4' -or (Test-Path -LiteralPath $path)) { throw "Choose a new MP4 path." }
[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
$log=[IO.Path]::ChangeExtension($path,'.player.log')
if (Test-Path -LiteralPath $log) { throw "Would replace $log" }
$id=[Guid]::NewGuid().ToString('N')
$slot=Join-Path ([IO.Path]::GetTempPath()) "Sub07-smoke-$id"
[void][IO.Directory]::CreateDirectory($slot)
$steps=(Expand-StationRoute $sequence) -join [char]10
[IO.File]::WriteAllText("$slot/steps.txt",$steps,[Text.UTF8Encoding]::new($false))
$flags='-force-d3d11 -screen-fullscreen 0 -screen-width 1280 -screen-height 720 -logFile "{0}" -sub07-offscreen -sub07-campaign -sub07-film -sub07-smoke-slot {1}' -f $log,$id
$process=Start-Process -FilePath $exe -WindowStyle Hidden -PassThru -ArgumentList $flags
Write-Output "Player log: $log"
Write-Output "Temporary slot: $slot"
$picture=Join-Path $slot "player.rgb"
$audio=Join-Path $slot "mix.pcm"
try {
    if (!$process.WaitForExit(600000)) { throw "Recording timeout: $log" }
    $events=Get-Content -Encoding UTF8 -LiteralPath $log
    $events -match '^SUB07_FILM' | Write-Output
    if ($process.ExitCode -ne 0 -or !($events -match '^SUB07_CAMPAIGN_PASS') -or !($events -match '^SUB07_FILM_VOICE')) {
        $events -match '^SUB07_STEP|^SUB07_CAMPAIGN_FAIL|Exception:|^Error' | Select-Object -Last 6
        throw "Failed to record the Player. See $log"
    }
    $start=($events -match '^SUB07_FILM_START')[0]
    $end=($events -match '^SUB07_FILM_OK')[0]
    if ($start -notmatch 'rate=(\d+) channels=(\d+) fps=(\d+)') { throw 'Missing capture parameters.' }
    $hz,$channels,$fps=$Matches[1],$Matches[2],$Matches[3]
    if ($end -notmatch 'frames=(\d+) audio=(\d+)') { throw 'Missing capture counts.' }
    $frames,$samples=[long]$Matches[1],[long]$Matches[2]
    if ((Get-Item -LiteralPath $picture).Length -ne $frames*1280*720*3 -or
        (Get-Item -LiteralPath $audio).Length -ne $samples*$channels*4) { throw "Incomplete game streams." }
    $fade=($frames-15)
    & $encoder -nostdin -hide_banner -loglevel error -f rawvideo -framerate $fps -pix_fmt rgb24 -video_size 1280x720 -i $picture -f f32le -ac $channels -ar $hz -i $audio -vf "vflip,fade=t=in:s=0:n=10,fade=t=out:s=${fade}:n=15" -af "loudnorm=I=-19:TP=-2:LRA=12,aresample=48000,afade=t=in:d=0.18,areverse,afade=t=in:d=0.40,areverse" -c:v libx264 -preset fast -threads 6 -crf 17 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart -n $path
    if ($LASTEXITCODE -ne 0) { throw "Failed to encode $path" }
    $metadata= & $reader -loglevel error -show_entries stream=codec_type,codec_name,width,height,duration,nb_frames -of json $path | ConvertFrom-Json
    $metadata.streams | Format-Table
    $v=$metadata.streams|Where-Object {$_.codec_type -eq 'video'}
    $a=$metadata.streams|Where-Object {$_.codec_type -eq 'audio'}
    if (!$a -or !$v -or [long]$v.nb_frames -ne $frames -or [Math]::Abs([double]$v.duration-[double]$a.duration) -gt 0.12) {
        throw "Encoded stream length mismatch."
    }
    Get-FileHash -LiteralPath $path -Algorithm SHA256 | Format-List
}
finally {
    if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
    # These two new files in the generated GUID slot are the only raw buffers.
    foreach ($item in $picture,$audio) { if (Test-Path -LiteralPath $item -PathType Leaf) { Remove-Item -LiteralPath $item } }
}
