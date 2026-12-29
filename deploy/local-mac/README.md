# 在这台 Mac 上使用 Stellarsue

工作台位于 [localhost:3000](http://localhost:3000/)，点击左侧「工作」下的「本地 Codex」菜单或左下角终端图标，打开[本地 Codex](http://localhost:3000/auth/local-codex/)。服务使用这台 Mac 的个人开发配置。下面的命令都从仓库根目录执行。

## 推荐方式：安装单一 Local Codex Agent

发布版 Desktop 会随包启动 Local Codex Agent。只使用远程 Web 工作台时，下载发布页中对应架构的 `multica-local-codex-agent-mac-x64` 或 `multica-local-codex-agent-mac-arm64`，然后运行下面的安装脚本。它会把 Agent 注册为当前用户的后台启动项，不需要编译 Go，也不需要配置读取器和网关两个服务。

```sh
deploy/local-agent/install-mac.sh \
  https://multica.example.com \
  https://multica.example.com \
  ./multica-local-codex-agent-mac-arm64
```

脚本会停止旧版读取器和网关，Agent 仍只监听 `127.0.0.1:47362`。卸载时执行 `launchctl bootout "gui/$(id -u)/local.multica.codex-agent"`，再删除 `~/Library/LaunchAgents/local.multica.codex-agent.plist` 和 `~/Library/Application Support/Multica/LocalCodex`。

## 登录和授权

- 本地网关为一个固定账号执行 Stellarsue 的开发登录流程。点击「进入工作台」即可，重复登录可能需要等一分钟。任何能使用本机回环端口的人都可以进入这个工作台。请勿在共享主机上运行或将端口转发到外部网络。
- Codex 历史需要有效的工作台会话和单独的浏览器授权。双击 `deploy/local-codex/打开本地Codex.command`，会在默认浏览器中打开记录。浏览器授权 30 天有效。授权程序只在回环地址开一个临时端口，完成后自动退出。
- 清除 localhost 上的 `multica_codex_device` Cookie 可取消当前浏览器授权。换用浏览器时，可将新浏览器设为默认后再运行授权程序。设备密钥、读取服务密钥和登录配置只放在本机，不要分享 `.env`、Docker 环境变量或浏览器 Cookie。
- 本地 Codex 汇总当前 macOS 用户的项目和普通会话，可按项目、标题、正文及归档状态过滤。会话可能跨越多个 Stellarsue 工作区。项目匹配依次使用当前项目编号、旧版映射和最具体的工作目录。无法匹配的会话保留在「未归类」。
- 点击「刷新」获取最新记录。读取服务以只读方式打开 `~/.codex` 下的 `state_5.sqlite`、`.codex-global-state.sqlite` 和 `thread_history_1.sqlite`。它返回用户与 Codex 的文字，并按会话工作目录读取当前 Git 工作区的差异，进度消息默认折叠。不会访问附件、收集工具输出或把会话写入 Stellarsue 数据库。文字和代码中原有的敏感信息仍可能显示。Codex 更新数据库结构后可能需要同步修改适配器。

## 启动、停止和检查

Docker Desktop 运行时，已有容器使用 `unless-stopped` 策略。网页、网关、后端和数据库使用本地覆盖配置。不要另外启动默认配置占用 3000 端口。

```sh
deploy/local-mac/compose ps
deploy/local-mac/compose up -d --pull never
deploy/local-mac/compose stop
```

如果 Stellarsue 运行在云服务器上，仍可在这台 Mac 上读取本地 Codex。先启动读取器，然后运行直连模式的本地网关。云端网页会在浏览器中直接请求 `127.0.0.1:47362`，这台 Mac 不需要另外启动 Web 前端。

```sh
python3 -B deploy/local-mac/install-reader.py
mkdir -p .multica/local-login
GOWORK=off CGO_ENABLED=0 go build -o .multica/local-login/login deploy/local-mac/*.go
python3 -B deploy/local-mac/install-gateway.py \
  --backend-url http://43.143.209.246:6018 \
  --public-origin http://43.143.209.246:6018
```

打开云端地址并完成登录后，再打开「扫描本地 Codex 项目」。短期 Gateway 令牌由云端会话签发，只发送到本机回环网关。

读取程序由当前用户的 macOS 启动代理在登录时启动，独立于 Docker。它只监听 `127.0.0.1:47361`，请求需要网关单独提供的密钥。程序安装在 `~/Library/Application Support/Multica/LocalCodex`。下面的命令依次用于查看状态、停止服务和重新安装启动。需要永久停用时，在停止后移除对应的 plist。

```sh
launchctl print "gui/$(id -u)/local.multica.codex-reader"
launchctl print "gui/$(id -u)/local.multica.codex-gateway"
launchctl bootout "gui/$(id -u)/local.multica.codex-reader"
launchctl bootout "gui/$(id -u)/local.multica.codex-gateway"
python3 -B deploy/local-mac/install-reader.py
```

启动代理文件为 `~/Library/LaunchAgents/local.multica.codex-reader.plist`。修改 `deploy/local-codex/` 下的页面或 Python 代码后，重新运行安装脚本即可。

## 在当前检出目录重新构建

本地 `.env` 已设定 `LOCAL_LOGIN_ACCOUNT` 和六位开发验证码 `LOCAL_LOGIN_PIN`，保留 `600` 权限。读取服务安装脚本在首次安装时生成两个独立的随机密钥。网关二进制生成在 Git 忽略的 `.multica/local-login` 下。以下配置适用于当前 Intel Mac、Docker Desktop 和已安装的前端依赖及镜像。

```sh
set -e
mkdir -p .multica/local-login
python3 -B deploy/local-mac/install-reader.py
GOWORK=off CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o .multica/local-login/login.new deploy/local-mac/*.go
mv .multica/local-login/login.new .multica/local-login/login
deploy/local-mac/compose up -d --pull never --force-recreate --no-deps local-login
```

前端构建脚本开启本地入口，使用本机已安装且 Next.js 版本匹配的 Linux 运行环境打包前端产物。

```sh
sh deploy/local-mac/build-web.sh && bash deploy/local-mac/package-web.sh && deploy/local-mac/compose up -d --pull never --no-deps frontend
```

运行模拟数据测试可使用 `python3 -B -m unittest discover -s deploy/local-codex`。集成测试 `node deploy/local-mac/check-reader.cjs` 使用临时 Chrome 会话读取真实本地数据，要求已有项目、已归档的会话及包含 Codex 文字和进度的记录。它会触发本地登录冷却时间。
