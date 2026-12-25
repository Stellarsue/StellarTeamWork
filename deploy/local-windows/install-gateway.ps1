param(
  [string]$BackendUrl = "http://127.0.0.1:8080",
  [string]$PublicOrigin = "http://localhost:3000"
)

$ErrorActionPreference = "Stop"
$gateway = Join-Path $PSScriptRoot "multica-local-codex-gateway.exe"
$sourceFiles = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter "*.go" -File)
$rebuildGateway = -not (Test-Path -LiteralPath $gateway)
if (-not $rebuildGateway -and $sourceFiles.Count -gt 0) {
  $binaryTime = (Get-Item -LiteralPath $gateway).LastWriteTimeUtc
  $rebuildGateway = @($sourceFiles | Where-Object { $_.LastWriteTimeUtc -gt $binaryTime }).Count -gt 0
}
if ($rebuildGateway) {
  & (Join-Path $PSScriptRoot "build-gateway.ps1")
}
$restartGateway = $rebuildGateway

$startup = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startup "Multica Local Codex Gateway.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$powershell = (Get-Command powershell -ErrorAction Stop).Source
$shortcut.TargetPath = $powershell
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'start-gateway.ps1')`" -BackendUrl `"$BackendUrl`" -PublicOrigin `"$PublicOrigin`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Save()
Write-Host "已写入当前用户启动项：$shortcutPath"

$listening = Get-NetTCPConnection -LocalPort 47362 -State Listen -ErrorAction SilentlyContinue
if ($restartGateway -and $listening) {
  foreach ($connection in @($listening)) {
    $process = Get-Process -Id $connection.OwningProcess -ErrorAction SilentlyContinue
    if ($process -and ($process.ProcessName -like "multica-local-codex-gateway*" -or $process.Path -eq $gateway)) {
      Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 300
  $listening = Get-NetTCPConnection -LocalPort 47362 -State Listen -ErrorAction SilentlyContinue
}
if (-not $listening) {
  Start-Process -FilePath $powershell -ArgumentList @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "start-gateway.ps1"),
    "-BackendUrl", $BackendUrl, "-PublicOrigin", $PublicOrigin
  ) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden | Out-Null
  Start-Sleep -Milliseconds 500
}
Write-Host "Windows Codex 网关已安装并启动，地址为 http://127.0.0.1:47362"
Write-Host "远程后端：$BackendUrl"
Write-Host "网页来源：$PublicOrigin"
