param(
  [int]$Port = 47362,
  [string]$BackendUrl = "http://127.0.0.1:8080",
  [string]$PublicOrigin = "http://localhost:3000"
)

$ErrorActionPreference = "Stop"
$gateway = Join-Path $PSScriptRoot "multica-local-codex-gateway.exe"
if (-not (Test-Path -LiteralPath $gateway)) {
  & (Join-Path $PSScriptRoot "build-gateway.ps1")
}
$env:LOCAL_CODEX_GATEWAY_ADDR = "127.0.0.1:$Port"
$env:LOCAL_CODEX_BACKEND_URL = $BackendUrl
$env:LOCAL_CODEX_PUBLIC_ORIGIN = $PublicOrigin
$dataDir = $env:LOCAL_CODEX_DATA_DIR
if (-not $dataDir) {
  $dataDir = Join-Path $env:LOCALAPPDATA "Multica\LocalCodex"
}
$env:LOCAL_CODEX_DATA_DIR = $dataDir
Write-Host "Windows Codex 网关已启动，地址为 http://127.0.0.1:$Port"
& $gateway
