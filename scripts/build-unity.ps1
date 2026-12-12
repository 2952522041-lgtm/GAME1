param(
    [string]$Editor = "D:/Tuanjie/Editors/1.11.3/Editor/Tuanjie.exe",
    [ValidateSet("Verify", "EditMode", "PlayMode", "Build", "Development", "Zip")][string]$Step = "Verify",
    [string]$Filter,
    [switch]$CheckPackage,
    [string]$Label = [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss-fff")
)

$ErrorActionPreference = "Stop"
$project = (Resolve-Path -LiteralPath "$PSScriptRoot/../Unity/StationSub07").Path
if ($Label -notmatch '^[a-zA-Z0-9_-]+$') { throw "Invalid build label." }
[IO.Directory]::CreateDirectory("$project/Logs") | Out-Null

# Use Git when available, while keeping a project-only offline build possible.
$revision = 'source-export'
if (Get-Command git.exe -ErrorAction SilentlyContinue) {
    $repository = (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
    if (Test-Path -LiteralPath "$repository/.git") {
        $revision = git.exe -C $repository rev-parse HEAD
        if ($LASTEXITCODE -ne 0) { throw "Cannot identify project revision" }
        $changes = git.exe -C $repository status --porcelain
        if ($LASTEXITCODE -ne 0) { throw "Cannot check project status" }
        if ($changes) { $revision += '-modified' }
    }
}

function Invoke-StationEditor {
    param([string]$Action)
    $log = Join-Path $project "Logs/$Label-$Action.log"
    $xml = Join-Path $project "Logs/$Label-$Action.xml"
    if ((Test-Path -LiteralPath $log) -or (Test-Path -LiteralPath $xml)) { throw "Pick a new label for $Action." }
    $options = '-batchmode -force-d3d11 -projectPath "{0}" -logFile "{1}" ' -f $project,$log
    $pack = $Action -in "Build","Development"
    if ($pack) {
        $method = if ($Action -eq 'Development') { 'BuildDevelopment' } else { 'Build' }
        $options += "-quit -buildTarget Win64 -executeMethod Sub07.Editor.WindowsBuild.$method"
    }
    else {
        $options += '-runTests -testPlatform {0} -testResults "{1}"' -f $Action,$xml
        if ($Filter) { $options += ' -testFilter "{0}"' -f $Filter }
    }
    Write-Output "Starting $Action ($log)"
    $previous = $env:SUB07_BUILD_REVISION
    try {
        $env:SUB07_BUILD_REVISION = $revision
        $p = Start-Process -FilePath $Editor -WindowStyle Hidden -ArgumentList $options -PassThru
    }
    finally { $env:SUB07_BUILD_REVISION = $previous }
    try {
        $p.WaitForExit()
        if (!$pack -and (Test-Path -LiteralPath $xml)) {
            [xml]$report = Get-Content -LiteralPath $xml -Encoding UTF8 -Raw
            $run = $report.'test-run'
            Write-Output "$Action $($run.result) $($run.passed)/$($run.total)"
            $report.SelectNodes('//test-case[@result!="Passed"]') | ForEach-Object { $_.fullname; $_.failure.InnerText }
            if (!$run.total -or [int]$run.total -le 0 -or $run.passed -ne $run.total) { throw "Review $xml" }
        }
        elseif (!$pack -or !(Select-String -LiteralPath $log -Pattern '^SUB07_BUILD_OK' -Quiet)) {
            Get-Content -LiteralPath $log -Encoding UTF8 | Select-String 'error CS|^Exception|^Error building'
            throw "Missing $Action results. See $log"
        }
        if ($p.ExitCode -ne 0) { throw "$Action exit code $($p.ExitCode). See $log" }
        if (Select-String -LiteralPath $log -Pattern '^Shader error|^Identifier uniqueness violation:' -Quiet) {
            throw "Shader compilation or asset identity check failed. See $log"
        }
    }
    finally { $p.Dispose() }
}

function Export-StationNotices {
    param([string]$BuildPath)
    $notice = [Text.StringBuilder]::new()
    [void]$notice.AppendLine('StationSub07 | Package license texts and third-party notices')
    [void]$notice.AppendLine('Includes development dependencies for reference.')
    $locked = Get-Content -LiteralPath "$project/Packages/packages-lock.json" -Encoding UTF8 -Raw | ConvertFrom-Json
    foreach ($entry in $locked.dependencies.PSObject.Properties) {
        $key = $entry.Name + '@' + $entry.Value.version
        foreach ($name in 'LICENSE.md','Third Party Notices.md') {
            $file = Join-Path $project "Library/PackageCache/$key/$name"
            if (!(Test-Path -LiteralPath $file -PathType Leaf)) { continue }
            [void]$notice.AppendLine()
            [void]$notice.AppendLine("---- $key / $name ----")
            [void]$notice.AppendLine([IO.File]::ReadAllText($file))
        }
    }
    if ($notice.Length -lt 200) { throw 'No package notices found. Run this after a local build.' }
    [IO.File]::WriteAllText("$BuildPath/NOTICES.txt",$notice.ToString(),[Text.UTF8Encoding]::new($false))
}

function Export-StationZip {
    $build = Join-Path $project "Builds/Windows"
    $zip = Join-Path $project "Builds/StationSub07-$Label-win64.zip"
    if (Test-Path -LiteralPath $zip) { throw "Already exists: $zip" }
    foreach ($name in 'StationSub07.exe', 'StationSub07_Data/globalgamemanagers', 'TuanjiePlayer.dll',
        'StationSub07_Data/Plugins/x86_64/Sub07OpeningVoice.dll', 'MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll', 'BUILD.txt') {
        if (!(Test-Path -LiteralPath "$build/$name" -PathType Leaf)) { throw "Incomplete Windows folder: missing $name" }
    }
    if (!(Select-String -LiteralPath "$build/BUILD.txt" -Pattern '^build=\S+ .+ development=false$' -Quiet)) {
        throw 'Only a release player may be packaged.'
    }
    $docs = (Resolve-Path -LiteralPath "$PSScriptRoot/../docs/windows").Path
    foreach ($file in 'README.txt','ASSETS.md') {
        Copy-Item -LiteralPath "$docs/$file" -Destination "$build/$file"
    }
    Export-StationNotices $build
    $parts = Get-ChildItem -LiteralPath $build | Where-Object { $_.Name -notmatch 'DoNotShip|_BackUpThisFolder|\.pdb$|\.log$' }
    Compress-Archive -LiteralPath $parts.FullName -DestinationPath $zip -CompressionLevel Optimal
    $digest = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$zip.sha256", "$digest  $([IO.Path]::GetFileName($zip))`n", [Text.Encoding]::ASCII)
    Write-Output "SHA256 $digest  $zip"
    if ($CheckPackage) {
        & "$PSScriptRoot/verify-unity-package.ps1" -Archive $zip -CompareWith $build
    }
}

if ($Step -eq "Verify") {
    foreach ($part in "EditMode", "PlayMode", "Build") { Invoke-StationEditor $part }
    Export-StationZip
}
elseif ($Step -eq "Zip") { Export-StationZip }
else { Invoke-StationEditor $Step }
