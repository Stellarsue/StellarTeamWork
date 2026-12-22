param(
  [switch]$Hidden
)

$ErrorActionPreference = "Stop"
$dataDir = if ($env:LOCAL_CODEX_DATA_DIR) { $env:LOCAL_CODEX_DATA_DIR } else { Join-Path $env:LOCALAPPDATA "Multica\LocalCodex" }
$serverPath = Join-Path $dataDir "server.py"
if (-not (Test-Path -LiteralPath $serverPath)) {
  throw "找不到读取器，请先运行 install-reader.ps1。"
}
$python = Get-Command python -ErrorAction Stop
if ($Hidden) {
  Start-Process -FilePath $python.Source -ArgumentList @("-B", $serverPath) -WorkingDirectory $dataDir -WindowStyle Hidden
} else {
  & $python.Source -B $serverPath
}
