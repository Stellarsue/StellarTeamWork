param(
  [Parameter(Mandatory = $true)]
  [string]$BackendUrl,
  [string]$PublicOrigin = "",
  [string]$BinaryPath = ""
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($PublicOrigin)) { $PublicOrigin = $BackendUrl }
if ([string]::IsNullOrWhiteSpace($BinaryPath)) {
  $BinaryPath = $env:MULTICA_LOCAL_CODEX_AGENT_BIN
}
if ([string]::IsNullOrWhiteSpace($BinaryPath)) {
  $BinaryPath = Join-Path $PSScriptRoot "multica-local-codex-agent.exe"
}
if (-not (Test-Path -LiteralPath $BinaryPath -PathType Leaf)) {
  throw "Local Codex Agent binary not found: $BinaryPath"
}

$installDir = if ($env:MULTICA_LOCAL_CODEX_AGENT_DIR) {
  $env:MULTICA_LOCAL_CODEX_AGENT_DIR
} else {
  Join-Path $env:LOCALAPPDATA "Multica\LocalCodex"
}
$target = Join-Path $installDir "multica-local-codex-agent.exe"
$runner = Join-Path $installDir "run-agent.ps1"
New-Item -ItemType Directory -Force -Path $installDir | Out-Null
Copy-Item -LiteralPath $BinaryPath -Destination $target -Force

function Escape-PowerShellSingleQuoted([string]$Value) {
  return $Value.Replace("'", "''")
}

$backend = Escape-PowerShellSingleQuoted $BackendUrl.TrimEnd('/')
$origin = Escape-PowerShellSingleQuoted $PublicOrigin.TrimEnd('/')
$directory = Escape-PowerShellSingleQuoted $(if ($env:LOCAL_CODEX_DIRECTORY) { $env:LOCAL_CODEX_DIRECTORY } else { Join-Path $env:USERPROFILE ".codex" })
$targetQuoted = Escape-PowerShellSingleQuoted $target
$runnerContents = @"
`$env:LOCAL_CODEX_BACKEND_URL = '$backend'
`$env:LOCAL_CODEX_PUBLIC_ORIGIN = '$origin'
`$env:LOCAL_CODEX_GATEWAY_ADDR = '127.0.0.1:47362'
`$env:LOCAL_CODEX_DIRECTORY = '$directory'
& '$targetQuoted'
"@
Set-Content -LiteralPath $runner -Value $runnerContents -Encoding UTF8

# Stop a previous single-agent install. The legacy gateway is also stopped so
# it cannot keep port 47362 occupied after an upgrade.
Get-Process -Name "multica-local-codex-agent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 47362 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object {
    Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -like "*multica-local-codex*" } |
      Stop-Process -Force -ErrorAction SilentlyContinue
  }

$startup = [Environment]::GetFolderPath("Startup")
$oldShortcuts = @(
  (Join-Path $startup "Multica Local Codex Gateway.lnk"),
  (Join-Path $startup "Multica Local Codex Reader.lnk")
)
foreach ($oldShortcut in $oldShortcuts) {
  Remove-Item -LiteralPath $oldShortcut -Force -ErrorAction SilentlyContinue
}
$shortcutPath = Join-Path $startup "Multica Local Codex Agent.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$powershell = (Get-Command powershell -ErrorAction Stop).Source
$shortcut.TargetPath = $powershell
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`""
$shortcut.WorkingDirectory = $installDir
$shortcut.WindowStyle = 7
$shortcut.Save()

Start-Process -FilePath $powershell -ArgumentList @(
  "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", $runner
) -WorkingDirectory $installDir -WindowStyle Hidden | Out-Null

Write-Host "Stellarsue Local Codex Agent 已安装并启动。"
Write-Host "Gateway: http://127.0.0.1:47362"
