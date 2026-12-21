$ErrorActionPreference = "Stop"
$cli = Join-Path $PSScriptRoot "bin/multica.exe"

if (-not (Test-Path -LiteralPath $cli)) {
    throw "Bundled Multica CLI was not found at $cli. Run .\build.ps1 first."
}

& $cli daemon status --output json
exit $LASTEXITCODE
