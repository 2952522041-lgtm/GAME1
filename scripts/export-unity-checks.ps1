# Creates an optional QA companion to an already verified player ZIP.
# Only the named text files travel with it. No player data or machine logs.
param(
    [Parameter(Mandatory)][string]$Archive,
    [string]$Output
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
$file = (Resolve-Path -LiteralPath $Archive).Path
$leaf = [IO.Path]::GetFileName($file)
if ($leaf -notmatch '^StationSub07-[a-zA-Z0-9_-]+-win64\.zip$') { throw 'Use the original player ZIP name.' }
$sum = (Get-Content -LiteralPath "$file.sha256" -Raw -Encoding ASCII).Trim()
$sha = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
if ($sum -ne "$sha  $leaf") { throw 'Mismatched game archive or .sha256 file.' }
if (!$Output) { $Output = $file -replace '-win64\.zip$','-checks.zip' }
$outputFile = [IO.Path]::GetFullPath($Output)
if ($outputFile -notmatch '\.zip$' -or (Test-Path -LiteralPath $outputFile) -or
    (Test-Path -LiteralPath "$outputFile.sha256")) { throw 'Choose an unused checks ZIP path.' }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$items = [ordered]@{
    'README.txt' = "$root/docs/windows/CHECKS.txt"
    'Run.ps1' = "$root/scripts/test-unity-transfer.ps1"
    'game.sha256' = "$file.sha256"
    'tests/desktop/campaign.txt' = "$root/tests/desktop/campaign.txt"
    'migration/sub07.reference.json' = "$root/migration/sub07.reference.json"
}
foreach ($script in 'verify-unity-package.ps1','desktop-routes.ps1','test-unity-player.ps1',
                    'test-unity-campaign.ps1','profile-unity-campaign.ps1','check-unity-profiles.mjs') {
    $items.Add("scripts/$script","$root/scripts/$script")
}
foreach ($path in $items.Values) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing $path" }
}
$zip = [IO.Compression.ZipFile]::Open($outputFile,[IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($entry in $items.GetEnumerator()) {
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$entry.Value,$entry.Key)
    }
} finally { $zip.Dispose() }
$digest = (Get-FileHash -LiteralPath $outputFile -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$outputFile.sha256","$digest  $([IO.Path]::GetFileName($outputFile))" + [char]10,[Text.Encoding]::ASCII)
Write-Output "SHA256 $digest  $outputFile"
