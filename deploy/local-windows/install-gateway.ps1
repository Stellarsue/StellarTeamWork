$ErrorActionPreference = "Stop"
$gateway = Join-Path $PSScriptRoot "multica-local-codex-gateway.exe"
if (-not (Test-Path -LiteralPath $gateway)) {
  & (Join-Path $PSScriptRoot "build-gateway.ps1")
}

$startup = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startup "Multica Local Codex Gateway.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $gateway
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Save()
Write-Host "已写入当前用户启动项：$shortcutPath"

$listening = Get-NetTCPConnection -LocalPort 47362 -State Listen -ErrorAction SilentlyContinue
if (-not $listening) {
  Start-Process -FilePath $gateway -WorkingDirectory $PSScriptRoot -WindowStyle Hidden | Out-Null
  Start-Sleep -Milliseconds 500
}
Write-Host "Windows Codex 网关已安装并启动，地址为 http://127.0.0.1:47362"
