# Shared first-person interactions for verification, profiling and recorded runs.
$routes = [ordered]@{}
$block = $null
foreach ($raw in (Get-Content "$PSScriptRoot/../tests/desktop/campaign.txt" -Encoding UTF8)) {
    $line = $raw.Trim()
    if (!$line -or $line.StartsWith('#')) { continue }
    if ($line -match '^\[([A-Za-z0-9_-]+)\]$') {
        $block = $Matches[1]
        if ($routes.Contains($block)) { throw "Duplicate route fragment $block" }
        $routes[$block] = [Collections.Generic.List[string]]::new()
    } else {
        if (!$block) { throw "Action without a route fragment" }
        $routes[$block].Add($line)
    }
}

function Expand-StationRoute {
    param([string]$Name, [string[]]$Parents = @())
    if (!$routes.Contains($Name) -or $Parents -contains $Name) { throw "Invalid route reference $Name" }
    foreach ($action in $routes[$Name]) {
        if ($action.StartsWith('@')) { Expand-StationRoute $action.Substring(1) ($Parents + $Name) }
        else { $action }
    }
}
