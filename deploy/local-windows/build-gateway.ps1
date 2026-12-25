$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\")).Path
$go = Get-Command go -ErrorAction SilentlyContinue
if (-not $go) {
  $portableCandidates = @(
    (Join-Path $root "go-local\go\bin\go.exe"),
    (Join-Path $root "..\go-local\go\bin\go.exe")
  )
  $portable = $portableCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($portable) {
    $go = Get-Item -LiteralPath $portable
  } else {
    throw "找不到 go。请先安装 Go，或把 Go 的 bin 目录加入 PATH。"
  }
}
$output = Join-Path $PSScriptRoot "multica-local-codex-gateway.exe"
$goExecutable = $null
if ($go.Source) {
  $goExecutable = $go.Source
} else {
  $goExecutable = $go.FullName
}
Push-Location $root
try {
  $previous = $env:GO111MODULE
  $env:GO111MODULE = "off"
  & $goExecutable build -o $output .\deploy\local-windows
  if ($LASTEXITCODE -ne 0) { throw "Windows 网关编译失败。" }
  if ($null -eq $previous) { Remove-Item Env:GO111MODULE -ErrorAction SilentlyContinue } else { $env:GO111MODULE = $previous }
} finally {
  Pop-Location
}
Write-Host "Windows 网关已生成：$output"
