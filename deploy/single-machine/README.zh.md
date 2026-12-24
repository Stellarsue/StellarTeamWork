# Multica 单机打包目录

这个目录用于生成可以复制到另一台 Windows 电脑的本地包。CLI、服务端和迁移命令都会放入 `bin/`，运行包内脚本不需要从 GitHub 下载 Multica CLI。

## 构建

在仓库根目录执行：

```powershell
.\deploy\single-machine\build.ps1
```

需要同时生成压缩包时执行：

```powershell
.\deploy\single-machine\build.ps1 -Zip
```

生成的文件包括：

- `bin\multica.exe`，Multica CLI 和本地守护进程
- `bin\multica-server.exe`，Multica 后端服务
- `bin\multica-migrate.exe`，数据库迁移命令
- `migrations\`，数据库迁移 SQL 文件
- `multica-single-machine-cli.zip`，可复制到其他 Windows 电脑的包

脚本优先使用仓库内的 `go-local\go\bin\go.exe`，找不到时才使用系统 PATH 中的 Go。构建过程不需要访问 GitHub 发布包。

## 一键启动

双击 `start-all.bat`。它会依次检查 PostgreSQL、执行数据库迁移、启动后端、启动网页前端，并打开登录页。当前仓库目录存在时，脚本会自动使用 `apps/web` 作为前端；如果前端在其他目录，可以先设置：

```powershell
$env:MULTICA_REPO_DIR = "C:\path\to\StellarTeamWork"
```

如果电脑安装了 Docker Desktop 而 PostgreSQL 尚未启动，脚本会自动启动包内或仓库里的 PostgreSQL Compose 服务。脚本默认使用开发环境验证码 `888888`，登录页面需要验证码时可以直接输入这个值。

常用选项：

```powershell
.\start-all.bat /no-setup   # 只启动数据库、后端和网页，不启动 CLI 守护进程
.\start-all.bat /dry-run    # 只检查包内文件和路径，不启动服务
.\start-all.bat /show-windows # 显示后端、前端和 CLI 窗口，便于排查问题
```

默认模式会隐藏后端、前端和 CLI 的黑色控制台窗口，启动完成后启动器也会自动退出。运行日志会写入 `logs\` 目录。

停止服务时双击 `stop-all.bat`。它会停止后端、网页前端和 CLI 守护进程。如果 PostgreSQL 是由 `start-all.bat` 自动通过 Docker 启动的，也会停止该数据库；原本已经运行的 PostgreSQL 会保留。

这个包仍然需要 Node.js 22+、pnpm 或 Corepack 来运行网页前端。如果只复制包目录而没有复制前端源码，请设置 `MULTICA_FRONTEND_DIR` 指向一个包含 `package.json` 的 `apps/web` 目录。

## 连接现有本地服务

解压后，在包目录执行：

```powershell
.\setup.ps1 -ServerUrl http://localhost:8080 -AppUrl http://localhost:3000
```

查看守护进程状态：

```powershell
.\status.ps1
```

## SQLite 说明

当前后端仍使用 PostgreSQL。数据库层由 `pgxpool`、sqlc 生成代码和 PostgreSQL 迁移组成，不能通过把 `DATABASE_URL` 改成 `sqlite://...` 直接切换。单机 SQLite 需要单独的驱动、迁移方言、查询适配和锁/JSON/时间类型测试。这个打包目录先固定了 CLI、服务端和迁移命令的位置，为后续 SQLite 单机模式提供包结构，当前不会伪装成已经支持 SQLite。
