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
- `multica-single-machine-cli.zip`，可复制到其他 Windows 电脑的包

脚本优先使用仓库内的 `go-local\go\bin\go.exe`，找不到时才使用系统 PATH 中的 Go。构建过程不需要访问 GitHub 发布包。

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
