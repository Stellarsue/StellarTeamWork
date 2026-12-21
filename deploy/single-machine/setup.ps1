param(
    [string]$ServerUrl = "http://localhost:8080",
    [string]$AppUrl = "http://localhost:3000",
    [switch]$Remote
)

$ErrorActionPreference = "Stop"
$packageRoot = $PSScriptRoot
$cli = Join-Path $packageRoot "bin/multica.exe"

if (-not (Test-Path -LiteralPath $cli)) {
    throw "Bundled Multica CLI was not found at $cli. Run .\build.ps1 first."
}

$env:PATH = (Join-Path $packageRoot "bin") + ";" + $env:PATH
$args = @(
    "setup", "self-host",
    "--server-url", $ServerUrl,
    "--app-url", $AppUrl
)
if ($Remote) {
    $args += "--remote"
}

& $cli @args
exit $LASTEXITCODE
