# Windows 本地 Codex 网关

Windows 网关运行在用户自己的电脑上。它只监听回环地址，把 Web 的 `/auth/local-codex/` 请求转发到本机 Codex 读取器。读取器以只读方式访问当前用户的 `%USERPROFILE%\.codex`，不会把会话写入 Stellarsue 数据库。

## 推荐方式：安装单一 Local Codex Agent

发布版 Desktop 会随包启动 Local Codex Agent。只使用远程 Web 工作台时，下载发布页中对应架构的 `multica-local-codex-agent-windows-x64.exe` 或 `multica-local-codex-agent-windows-arm64.exe`，然后运行下面的 PowerShell 脚本。它会写入当前用户启动项，不需要安装 Go、Python，也不需要分别启动读取器和网关。

```powershell
.\deploy\local-agent\install-windows.ps1 `
  -BackendUrl "https://multica.example.com" `
  -PublicOrigin "https://multica.example.com" `
  -BinaryPath ".\multica-local-codex-agent-windows-x64.exe"
```

脚本会停止旧版本地 Codex 进程，并让 Agent 继续只监听 `127.0.0.1:47362`。删除启动项 `Multica Local Codex Agent.lnk` 和 `%LOCALAPPDATA%\Multica\LocalCodex` 即可移除。

## 远程服务器模式

使用远程 Stellarsue 服务器时，每台 Windows 电脑只需后台运行读取器和网关。浏览器继续打开远程网页，网页会直接请求本机的 `127.0.0.1:47362`，不需要在电脑上启动 Web 前端。

远程 Web 构建需要启用本地 Codex 入口。构建时设置 `NEXT_PUBLIC_LOCAL_CODEX=true`。默认 Gateway 地址是 `http://127.0.0.1:47362`，只有修改端口或使用本机代理时才需要设置 `NEXT_PUBLIC_LOCAL_CODEX_GATEWAY_URL`。

```powershell
.\deploy\local-windows\install-reader.ps1 -RegisterTask
.\deploy\local-windows\install-gateway.ps1 "https://multica.example.com" "https://multica.example.com"
```

安装网关时会写入当前用户启动项。将示例地址替换为实际的 Stellarsue 网页和 API 地址。如果网页和 API 使用不同域名，第二个参数填写浏览器打开的网页来源。

## 开发模式

下面的命令从仓库根目录执行。前端继续使用 `3000`，Next.js 开发配置会把 `/auth/local-codex/*` 转发到 `127.0.0.1:47362`。

```powershell
.\deploy\local-windows\install-reader.ps1 -RegisterTask
.\deploy\local-windows\install-gateway.ps1
```

首次扫描时，已登录 Stellarsue 的当前浏览器会通过网关自动完成授权。需要手动授权时，可以运行下面的命令。

```powershell
python .\deploy\local-windows\authorize.py
```

然后打开 `http://localhost:3000`，在工作区菜单中选择“扫描本地 Codex 项目”。

## 前置条件

- Python 3 已加入 PATH
- Go 已加入 PATH，或者先手动编译 `multica-local-codex-gateway.exe`
- 旧版本地覆盖模式的 Web 前端运行在 `3000`
- 旧版本地覆盖模式的 Stellarsue 后端运行在 `8080`

可以通过环境变量覆盖默认地址。

```powershell
$env:LOCAL_CODEX_BACKEND_URL = "http://127.0.0.1:8080"
$env:LOCAL_CODEX_DATA_DIR = "$env:LOCALAPPDATA\Multica\LocalCodex"
```

## 停止和检查

网关和读取器会在当前用户登录时从启动项运行。停止时可以结束两个监听端口对应的进程。

```powershell
Get-NetTCPConnection -LocalPort 47361,47362 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | Stop-Process -Force
```
