# Windows 本地 Codex 网关

Windows 网关运行在用户自己的电脑上。它只监听回环地址，把 Web 的 `/auth/local-codex/` 请求转发到本机 Codex 读取器。读取器以只读方式访问当前用户的 `%USERPROFILE%\.codex`，不会把会话写入 Multica 数据库。

## 开发模式

下面的命令从仓库根目录执行。前端继续使用 `3000`，Next.js 开发配置会把 `/auth/local-codex/*` 转发到 `127.0.0.1:47362`。

```powershell
.\deploy\local-windows\install-reader.ps1 -RegisterTask
.\deploy\local-windows\install-gateway.ps1
```

首次扫描时，已登录 Multica 的当前浏览器会通过网关自动完成授权。需要手动授权时，可以运行下面的命令。

```powershell
python .\deploy\local-windows\authorize.py
```

然后打开 `http://localhost:3000`，在工作区菜单中选择“扫描本地 Codex 项目”。

## 前置条件

- Python 3 已加入 PATH
- Go 已加入 PATH，或者先手动编译 `multica-local-codex-gateway.exe`
- Web 前端运行在 `3000`
- Multica 后端运行在 `8080`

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
