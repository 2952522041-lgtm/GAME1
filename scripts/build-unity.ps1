param(
    [string]$Editor = "D:/Tuanjie/Editors/1.11.3/Editor/Tuanjie.exe",
    [ValidateSet("Verify", "EditMode", "PlayMode", "Build", "Zip")][string]$Step = "Verify",
    [string]$Filter,
    [string]$Label = [DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss-fff")
)

$ErrorActionPreference = "Stop"
$project = (Resolve-Path -LiteralPath "$PSScriptRoot/../Unity/StationSub07").Path
if ($Label -notmatch '^[a-zA-Z0-9_-]+$') { throw "Invalid build label." }
[IO.Directory]::CreateDirectory("$project/Logs") | Out-Null

function Invoke-StationEditor {
    param([string]$Action)
    $log = Join-Path $project "Logs/$Label-$Action.log"
    $xml = Join-Path $project "Logs/$Label-$Action.xml"
    if ((Test-Path -LiteralPath $log) -or (Test-Path -LiteralPath $xml)) { throw "Pick a new label for $Action." }
    $options = '-batchmode -force-d3d11 -projectPath "{0}" -logFile "{1}" ' -f $project,$log
    if ($Action -eq "Build") {
        $options += "-quit -buildTarget Win64 -executeMethod Sub07.Editor.WindowsBuild.Build"
    }
    else {
        $options += '-runTests -testPlatform {0} -testResults "{1}"' -f $Action,$xml
        if ($Filter) { $options += ' -testFilter "{0}"' -f $Filter }
    }
    Write-Output "Starting $Action ($log)"
    $p = Start-Process -FilePath $Editor -WindowStyle Hidden -ArgumentList $options -PassThru
    try {
        $p.WaitForExit()
        if ($Action -ne "Build" -and (Test-Path -LiteralPath $xml)) {
            [xml]$report = Get-Content -LiteralPath $xml -Encoding UTF8 -Raw
            $run = $report.'test-run'
            Write-Output "$Action $($run.result) $($run.passed)/$($run.total)"
            $report.SelectNodes('//test-case[@result!="Passed"]') | ForEach-Object { $_.fullname; $_.failure.InnerText }
            if (!$run.total -or [int]$run.total -le 0 -or $run.passed -ne $run.total) { throw "Review $xml" }
        }
        elseif ($Action -ne "Build" -or !(Select-String -LiteralPath $log -Pattern '^SUB07_BUILD_OK' -Quiet)) {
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

function Export-StationZip {
    $build = Join-Path $project "Builds/Windows"
    $zip = Join-Path $project "Builds/StationSub07-$Label-win64.zip"
    if (Test-Path -LiteralPath $zip) { throw "Already exists: $zip" }
    $parts = Get-ChildItem -LiteralPath $build | Where-Object { $_.Name -notmatch 'DoNotShip|_BackUpThisFolder|\.pdb$|\.log$' }
    foreach ($name in 'StationSub07.exe', 'StationSub07_Data', 'TuanjiePlayer.dll', 'MonoBleedingEdge') {
        if ($name -notin $parts.Name) { throw "Incomplete Windows folder: missing $name" }
    }
    Compress-Archive -LiteralPath $parts.FullName -DestinationPath $zip -CompressionLevel Optimal
    Get-FileHash -LiteralPath $zip -Algorithm SHA256 | Format-List
}

if ($Step -eq "Verify") {
    foreach ($part in "EditMode", "PlayMode", "Build") { Invoke-StationEditor $part }
    Export-StationZip
}
elseif ($Step -eq "Zip") { Export-StationZip }
else { Invoke-StationEditor $Step }
