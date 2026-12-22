param(
  [switch]$RegisterTask
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\")).Path
$dataDir = if ($env:LOCAL_CODEX_DATA_DIR) { $env:LOCAL_CODEX_DATA_DIR } else { Join-Path $env:LOCALAPPDATA "Multica\LocalCodex" }
$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
  throw "找不到 python。请先安装 Python 3，并确认 python 已加入 PATH。"
}

New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
foreach ($name in @("reader.py", "server.py", "app.js", "app.css", "index.html")) {
  Copy-Item -LiteralPath (Join-Path $root "deploy\local-codex\$name") -Destination (Join-Path $dataDir $name) -Force
}

function Ensure-Secret([string]$Path) {
  if (Test-Path -LiteralPath $Path) {
    $value = (Get-Content -LiteralPath $Path -Raw).Trim()
    if ($value.Length -eq 64 -and $value -match '^[0-9a-f]+$') { return $value }
    throw "密钥文件格式错误：$Path"
  }
  $bytes = New-Object byte[] 32
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
  $value = ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
  Set-Content -LiteralPath $Path -Value $value -NoNewline -Encoding ascii
  return $value
}

$readerKey = Ensure-Secret (Join-Path $dataDir "reader.key")
$deviceKey = Ensure-Secret (Join-Path $dataDir "device.key")
$serverPath = Join-Path $dataDir "server.py"

function Install-StartupShortcut {
  $startup = [Environment]::GetFolderPath("Startup")
  $shortcutPath = Join-Path $startup "Multica Local Codex Reader.lnk"
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $python.Source
  $shortcut.Arguments = "-B `"$serverPath`""
  $shortcut.WorkingDirectory = $dataDir
  $shortcut.WindowStyle = 7
  $shortcut.Save()
  Write-Host "已写入当前用户启动项：$shortcutPath"
}

if ($RegisterTask) {
  $taskName = "Multica Local Codex Reader"
  try {
    $action = New-ScheduledTaskAction -Execute $python.Source -Argument "-B `"$serverPath`"" -WorkingDirectory $dataDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Force -ErrorAction Stop | Out-Null
    Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Write-Host "已注册并启动 Windows 计划任务：$taskName"
  } catch {
    Write-Warning "计划任务注册失败，将改用当前用户启动文件夹。原因：$($_.Exception.Message)"
    Install-StartupShortcut
    Start-Process -FilePath $python.Source -ArgumentList @("-B", $serverPath) -WorkingDirectory $dataDir -WindowStyle Hidden
  }
} else {
  Write-Host "读取器文件已安装到：$dataDir"
  Write-Host "请使用 start-reader.ps1 启动读取器，或加 -RegisterTask 注册登录启动任务。"
}

Write-Host "读取器端口：127.0.0.1:47361"
Write-Host "设备授权密钥已保存到：$(Join-Path $dataDir 'device.key')"
