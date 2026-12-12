param(
    [Parameter(Mandatory)] [string]$Archive,
    [string]$Destination,
    [string]$CompareWith,
    [string]$ChecksumFile
)
$ErrorActionPreference = 'Stop'
$file = (Resolve-Path -LiteralPath $Archive).Path
if (!$ChecksumFile) { $ChecksumFile = "$file.sha256" }
$expectedHash = ((Get-Content -LiteralPath $ChecksumFile -Raw -Encoding ASCII) -split '\s+')[0]
if ($expectedHash -notmatch '^[a-fA-F0-9]{64}$' -or
    (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expectedHash) {
    throw "Package checksum mismatch: $file"
}
if (!$Destination) { $Destination = [IO.Path]::ChangeExtension($file, $null) }
$folder = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $folder) { throw "Choose an unused extraction directory: $folder" }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$inputZip = [IO.Compression.ZipFile]::OpenRead($file)
try {
    foreach ($entry in $inputZip.Entries) {
        $target = [IO.Path]::GetFullPath([IO.Path]::Combine($folder,$entry.FullName))
        if (!$target.StartsWith($folder+'\',[StringComparison]::OrdinalIgnoreCase) -or
            $entry.FullName -match '(:|DoNotShip|_BackUpThisFolder|\.pdb$|\.log$|\.bak$|\.tmp$|(^|[/\\])(settings|opening-v1|archive)\.json$)') {
            throw "Unexpected entry: $($entry.FullName)"
        }
    }
} finally { $inputZip.Dispose() }
[IO.Compression.ZipFile]::ExtractToDirectory($file,$folder)
foreach ($name in 'StationSub07.exe','TuanjiePlayer.dll','BUILD.txt','ASSETS.md','README.txt','NOTICES.txt',
                   'StationSub07_Data/Plugins/x86_64/Sub07OpeningVoice.dll','StationSub07_Data/globalgamemanagers',
                   'MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll') {
    if (!(Test-Path -LiteralPath "$folder/$name" -PathType Leaf)) { throw "Missing $name in $file" }
}
$shipped = @(Get-ChildItem -LiteralPath $folder -File -Recurse -Force)
if ($CompareWith) {
    $root = (Resolve-Path -LiteralPath $CompareWith).Path.TrimEnd('\')
    $original = @(Get-ChildItem -LiteralPath $root -Force |
        Where-Object { $_.Name -notmatch 'DoNotShip|_BackUpThisFolder|\.pdb$|\.log$' } |
        ForEach-Object {
            if ($_.PSIsContainer) { Get-ChildItem -LiteralPath $_.FullName -File -Recurse -Force }
            else { $_ }
        })
    if ($original.Count -ne $shipped.Count) { throw "Expected $($original.Count) files, got $($shipped.Count)." }
    foreach ($item in $original) {
        $relative = $item.FullName.Substring($root.Length+1)
        if ((Get-FileHash -LiteralPath $item.FullName).Hash -ne (Get-FileHash -LiteralPath "$folder/$relative").Hash) {
            throw "Unexpected change in $relative"
        }
    }
    Write-Output "Matched all $($original.Count) source files."
}
Get-Content -LiteralPath "$folder/BUILD.txt" -Encoding UTF8 | Select-String '^(revision|build)=' | ForEach-Object { $_.Line }
Write-Output "Verified $($shipped.Count) files at $folder"
