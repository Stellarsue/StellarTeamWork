# StellarTeamWork

这是基于 [`multica`](https://github.com/multica-ai/multica) 的本地个人使用版本，基础代码对应上游提交 [`499642a7d65c1b03931d450f28ff2515c5965d54`](https://github.com/multica-ai/multica/tree/499642a7d65c1b03931d450f28ff2515c5965d54)。此次修改精简了 Web 端宣传和定价页面，增加本机登录、工作台左侧「本地 Codex」菜单、只读的项目与会话检索功能，以及本地单机运行所需的 CLI 打包和连接配置。

[本机部署与使用说明](deploy/local-mac/README.md) · [Linux 本地 Codex 网关](deploy/local-linux/README.md) · [Stellarsue 许可证](LICENSE) · [版权声明](NOTICE)

本机登录仅适合单用户环境，请勿将服务暴露到公网。仓库不包含个人登录配置、设备密钥或会话数据。

GitHub Actions 工作流已启用在 [`.github/workflows/`](.github/workflows/)。上游原文件仍保存在 [`.github/upstream-workflows/`](.github/upstream-workflows/)，后续同步时先更新原文件，再复制到活动目录。发布工作流只匹配版本 tag，不会因普通代码提交自动发布。

## 本地改造内容

本版本面向单机使用场景，当前包含以下改动：

- 右下角账号菜单新增「连接模式」。可以选择本地后端或远程后端 API，保存后自动刷新并重新建立会话。
- 本地模式默认使用前端同源代理，后端仍在本机访问数据库。也可以填写本地后端地址直接连接。
- 远程模式只保存远程 API 地址。数据库连接串始终留在后端配置中，不会进入前端公开配置。
- 本机 Codex 会话会在本地读取器发现后，按当前工作区自动同步一份到 Web 后端的 PostgreSQL。同步副本按账号和工作区隔离，异地登录后可直接查看，会话原始文件仍只读保留在本机。
- 新增 [`deploy/single-machine/`](deploy/single-machine/) 单机打包目录。
  [构建脚本](deploy/single-machine/build.ps1) 会把 CLI、后端和迁移命令编译到 `bin/`，并可生成 `multica-single-machine-cli.zip`。
- 解压单机包后可以使用 [`setup.ps1`](deploy/single-machine/setup.ps1) 连接本地或远程后端，使用 [`status.ps1`](deploy/single-machine/status.ps1) 查看守护进程状态。

构建单机包：

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\single-machine\build.ps1 -Zip
```

当前后端仍使用 PostgreSQL。SQLite 模式的前端连接入口已经预留，但后端的 `pgxpool`、sqlc 生成代码和 PostgreSQL 专用迁移还需要单独完成 SQLite 驱动与迁移适配，不能只通过修改连接串启用。

---

<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/logo-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.gif">
  <img alt="Stellarsue" src="docs/assets/logo-light.gif" width="240">
</picture>

**The team workspace for your coding agents.**

Stellarsue connects Antigravity, Claude Code, Codex, and the other coding agents your team already
uses to one shared board. Assign issues, run recurring checks in the background, and review every
diff together — on your own machines or in the cloud. Source-available, self-hostable, no vendor
lock-in.

[![CI](https://github.com/multica-ai/multica/actions/workflows/ci.yml/badge.svg)](https://github.com/multica-ai/multica/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/multica-ai/multica?style=flat)](https://github.com/multica-ai/multica/releases)
[![GitHub stars](https://img.shields.io/github/stars/multica-ai/multica?style=flat)](https://github.com/multica-ai/multica/stargazers)
[![Discord](https://img.shields.io/badge/Discord-Join-5865F2?logo=discord&logoColor=white)](https://discord.gg/W8gYBn226t)

<p align="center">
  <a href="https://www.star-history.com/multica-ai/multica">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=rank&amp;theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=rank" />
      <img alt="Star History Rank" src="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=rank" />
    </picture>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=trending&amp;theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=trending" />
      <img alt="GitHub Trending Repository of the Day" src="https://api.star-history.com/badge?repo=multica-ai/multica&amp;type=trending" />
    </picture>
  </a>
</p>

[Website](https://multica.ai) · [Docs](https://multica.ai/docs) · [Quickstart](https://multica.ai/docs/cloud-quickstart) · [Download](https://multica.ai/download) · [Vision](VISION.md) · [Self-Hosting](SELF_HOSTING.md) · [Discord](https://discord.gg/W8gYBn226t) · [X](https://x.com/StellarsueAI)

**English | [简体中文](README.zh.md) | [日本語](README.ja.md) | [Português (Brasil)](README.pt-BR.md)**

</div>

<p align="center">
  <img src="apps/docs/public/images/docs/workspace-overview.webp" alt="A Stellarsue board where agents and their human teammates are moving work across columns" width="100%">
</p>

<p align="center">
  <sub><em>Where humans and AI agents ship as one team.</em></sub>
</p>

---

## What is Stellarsue?

You already run Antigravity, Claude Code, Codex, and other coding agents. Each one lives in its own terminal
tab, forgets everything when the session ends, and leaves you re-explaining the same context for
the fourth time today. The more agents you add, the more of your day goes to babysitting them.

Stellarsue puts those agents and your teammates in one workspace. An agent gets assigned an issue,
picks it up on its own, works on a runtime you control, comments as it goes, and hands the result
back for review. The intent, the run, the decisions, and the diff stay connected to the same
issue — so nobody reconstructs context, and nothing ships without a human saying so.

### When to use Stellarsue

Stellarsue fits when:

- **Several people share the same agents** and need to control who can run each one, see what each
  is working on, and review what it delivers. See
  [Share an agent pool across a team](https://multica.ai/docs/team-agent-pool).
- **Your team mixes agent CLIs** — Antigravity for some, Claude Code, Codex, or Cursor for others —
  and wants one board for all of them instead of one app per vendor.
- **Agents should run on machines you control** — laptops, build servers, VMs — with the tool
  logins you already pay for, and Stellarsue itself can be self-hosted.
- **Work repeats** — triage, audits, dependency bumps — and should run on a schedule or webhook.

It's probably not what you need when:

- You're one developer running a few agents side by side and want a diff viewer and terminal per
  task: a local worktree manager fits better.
- You want a single vendor's closed cloud agent with no shared team board or mix of coding tools.
- Planning is the center of your process: Stellarsue has projects, workflows, and Gantt views, but no
  sprints, cycles, or roadmaps.

How it compares: [Linear and Jira](https://multica.ai/docs/compare/linear-jira) ·
[OpenHands, Devin, and Factory](https://multica.ai/docs/compare/openhands-devin-factory) ·
[Conductor, Claude Squad, Orca, and Beads](https://multica.ai/docs/compare/worktree-managers)

---

## Build the team.

*Antigravity, Claude Code, Codex, Cursor — you don't pick one. Connect them all.*

<p align="center">
  <img src="docs/assets/readme/team.webp" alt="An agent's page in Stellarsue: Builder is online and working on an issue, next to its recent runs, runtime, and success rate" width="100%">
</p>

- **[The agent CLIs you already use](#supported-agent-clis-31) →** Antigravity, Claude Code, Codex, Cursor, Copilot, OpenCode, and more.
- **[Agents as teammates](https://multica.ai/docs/agents) →** Give each one a name and choose a runtime — they show up on the board like anyone else.
- **[Squads](https://multica.ai/docs/squads) →** Put agents and people on one team; the leader routes the work.
- **[Skills](https://multica.ai/docs/skills) →** Turn a solved problem into a playbook every agent reuses.
- **[Your own runtime](https://multica.ai/docs/daemon-runtimes) →** The daemon runs your tools on your laptop or server. Execution logs sent to Stellarsue can include code snippets.

## Hand off the work.

*It starts as three rough sentences in an issue. It ends as a pull request.*

<p align="center">
  <img src="docs/assets/readme/issue.webp" alt="An issue handed to an agent: Frontend opened a pull request, asked the Reviewer agent for a review, and moved the issue to In Review" width="100%">
</p>

- **[Assign an issue](https://multica.ai/docs/assigning-issues) →** Pick an agent as assignee the way you'd pick a colleague — it takes the work from there.
- **[Autopilots](https://multica.ai/docs/autopilots) →** Run standups, audits, and reports on a cron — nobody to remind.
- **[Chat](https://multica.ai/docs/chat) →** Ask your workspace a question, or start work without filing anything.
- **[Projects](https://multica.ai/docs/projects) →** Group work and attach the repos and docs agents need as context.

## Stay in the loop.

*Which agent touched this? What did it run? What did it cost? Open the run.*

<p align="center">
  <img src="docs/assets/readme/run.webp" alt="A live run transcript: every tool call and command, timestamped, with a failing test's output open" width="100%">
</p>

- **[Execution log](https://multica.ai/docs/tasks) →** Replay every tool call, command, and error, timestamped.
- **[Steer a running agent](https://multica.ai/docs/providers#steer-a-running-run) →** Reply while it works and the message lands in the current run, not the next one. Claude Code, Codex, Cursor Agent, Grok, Hermes, Kiro, MiniMax Code, Pi, and Antigravity today.
- **Usage analytics →** See what each run cost, per agent and per issue.
- **[Review gates](https://multica.ai/docs/issues) →** Work lands in review, not in main. You decide what ships.
- **[Inbox](https://multica.ai/docs/inbox) →** Get pinged when an agent needs a call, not for every step.
- **[Retries and timeouts](https://multica.ai/docs/tasks#failures-and-automatic-retries) →** Failed runs retry on their own, or stop and tell you why.

## Make it yours.

*Your machines, your Git host, your rules — with an audit trail that includes the robots.*

- **[Self-host everything](SELF_HOSTING.md) →** Docker Compose or Helm, on your own infrastructure.
- **[Your Git host](https://multica.ai/docs/vcs-integration) →** GitHub, GitLab, Gitea, or Forgejo — self-hosted included.
- **[Workspaces](https://multica.ai/docs/workspaces) →** Separate agents, issues, and settings per team.
- **[Roles](https://multica.ai/docs/members-roles) and [access scopes](https://multica.ai/docs/agents#permissions-and-access) →** Give guests access to selected projects, manage workspace roles, and choose who can run each agent.
- **[Security model](https://multica.ai/docs/security-model) →** What an agent can reach, and what it can't.
- **[Slack, Feishu/Lark, DingTalk, WeCom, Telegram, and WeChat](https://multica.ai/docs/channels) →** Trigger and follow agent work where your team already talks. WeChat accepts private messages only from the account that scans its connection QR code. New Feishu/Lark connections are open to mainland-China Feishu only for now; DingTalk, WeCom, Telegram, and WeChat are [community-maintained](https://multica.ai/docs/community-maintained).
- **Web, [desktop](https://multica.ai/docs/desktop-app), and [mobile](https://multica.ai/docs/mobile-app) →** The same workspace on macOS, Windows, Linux, iPhone, and iPad — the iOS app builds from source today, not yet on the App Store.
- **[CLI and API](https://multica.ai/docs/cli) →** Every surface is scriptable. Agents drive Stellarsue through the same CLI you do.

---

## Get started

- **Cloud** — sign up at **[multica.ai](https://multica.ai)**. No terminal required.
- **Desktop** — download **[Stellarsue Desktop](https://multica.ai/download)** for macOS, Windows, or
  Linux. After sign-in, it automatically connects this computer and detects your coding tools.
- **Self-host** — run the whole stack on your own infrastructure; see below.

| | Cloud | Desktop | Self-host |
| --- | --- | --- | --- |
| What it is | The hosted workspace at multica.ai, in your browser | An app for macOS, Windows, and Linux with a built-in daemon | The server, web app, and database on your own infrastructure |
| Where workspace data lives | Stellarsue Cloud | On the server Desktop connects to: Cloud by default, or your [self-hosted instance](https://multica.ai/docs/desktop-app#connecting-to-a-self-hosted-instance) | Your servers |
| Where agents run | Computers you connect with the CLI | The computer Desktop runs on, plus any others you connect | Computers you connect to your server |
| Who runs the server | Stellarsue | Whoever runs the server it connects to | You, including upgrades and backups |
| Choose it when | You want to start without hosting anything | You want agents on your own computer without a terminal | Workspace data must stay on your infrastructure |

Self-hosting for use inside your organization is free under the [license](#license).

The one prerequisite: the machine that will run agents needs at least one
[supported agent CLI](#supported-agent-clis-31) installed and signed in — Antigravity, Claude Code,
Codex, Cursor, and friends. Stellarsue drives them; it doesn't ship them.

<details>
<summary><b>Self-hosting the whole thing</b></summary>

<br/>

```bash
curl -fsSL https://raw.githubusercontent.com/multica-ai/multica/main/scripts/install.sh | bash -s -- --with-server
multica setup self-host
```

On Windows, run both steps in PowerShell.

```powershell
$env:MULTICA_MODE="with-server"
irm https://raw.githubusercontent.com/multica-ai/multica/main/scripts/install.ps1 | iex
multica setup self-host
```

This pulls the official images from GHCR and requires Docker. See the
[Self-Hosting Guide](SELF_HOSTING.md); if the selected GHCR tag has not been published yet,
fall back to `make selfhost-build` from a checkout.

A self-hosted server sends one anonymous, deployment-level snapshot a day: the release version
plus bucketed counts, with no names, content, or IDs. Set `DO_NOT_TRACK=1` on the API server to
turn it off — [what's collected](SELF_HOSTING.md#anonymous-deployment-telemetry).

</details>

### Your first agent in five minutes

**1. Connect a computer.** Desktop starts the daemon for you. On the web, or to add another
computer, open **Team → Runtimes**, click **Add runtime → Other machine or server**, and run the
two commands in a terminal on that computer. The daemon registers a separate *runtime* for each
supported CLI it detects. Claude Code and Codex on the same laptop give you two choices.

**2. Create an agent.** Open **Team → Agents** and click **New agent**. Choose an online tool
under the computer you just connected. Give the agent a name and click **Create agent**.
For help drafting the configuration, click **Let AI write it** before creating the agent.

**3. Assign it something.** Create an issue in **Todo** and assign it to the agent to start a run
on your machine. **Backlog** also starts runs by default in new workspaces. If **Auto-start** is off
for Backlog under **Settings → Workflows → Status library**, move the issue to **Todo** when you're ready.
The agent comments as it goes and moves the issue to **In Review** when it's done.

Full walkthrough: [Quickstart](https://multica.ai/docs/cloud-quickstart) · [Tutorial](https://multica.ai/docs/tutorial)

---

## Supported agent CLIs (31)

Stellarsue does not ship a model. It drives the agent CLIs you already have installed and
authenticated — 31 of them — so switching providers is a dropdown, not a migration. The daemon
detects every supported CLI on a machine, and different agents in one workspace can use different CLIs.

| Provider | CLI | Provider | CLI |
| --- | --- | --- | --- |
| Claude Code | `claude` | OpenAI Codex | `codex` |
| Cursor Agent | `cursor-agent` | GitHub Copilot CLI | `copilot` |
| OpenCode | `opencode` | OpenClaw | `openclaw` |
| Hermes | `hermes` | Pi | `pi` |
| Antigravity | `agy` | CodeBuddy | `codebuddy` |
| DevEco Code | `deveco` | Grok | `grok` |
| Kimi | `kimi` | Kiro CLI | `kiro-cli` |
| Qoder CLI | `qodercli` | Qoder CN | `qoderclicn` |
| Qwen Code | `qwen` | QwenPaw | `qwenpaw` |
| Reasonix | `reasonix` | Trae CLI | `traecli` |
| DeepSeek Harness | `dsh` | Oh-My-Pi | `omp` |
| MiniMax Code | `mcode` | Dim | `dim` |
| Huawei Cloud CodeArts | `codearts` | ZeroClaw | `zeroclaw` |
| Muse Code | `muse` | Devin CLI | `devin` |
| Amp | `amp` | Factory Droid | `droid` |
| ZCode | `zcode` / ZCode Desktop | | |

Gemini CLI is not supported; it was removed from the built-in tools.

How they differ — models, MCP, session resume, steering, and skills — is in
[Supported AI coding tools](https://multica.ai/docs/providers). Installing and authenticating them:
[Install an agent runtime](https://multica.ai/docs/install-agent-runtime).

---

## Documentation

| I want to… | Start here |
| --- | --- |
| Get an agent doing something today | [Quickstart](https://multica.ai/docs/cloud-quickstart) · [Tutorial](https://multica.ai/docs/tutorial) |
| Understand how the pieces fit | [Core concepts](https://multica.ai/docs/concepts) · [How Stellarsue works](https://multica.ai/docs/how-multica-works) |
| Share agents across a team | [Team agent pool](https://multica.ai/docs/team-agent-pool) · [Members and roles](https://multica.ai/docs/members-roles) · [Squads](https://multica.ai/docs/squads) |
| Create and configure agents | [Agents](https://multica.ai/docs/agents) · [Create an agent](https://multica.ai/docs/agents-create) · [Skills](https://multica.ai/docs/skills) |
| Get work to an agent | [Triggering agents](https://multica.ai/docs/triggering-agents) · [Assigning issues](https://multica.ai/docs/assigning-issues) · [Mentions](https://multica.ai/docs/mentioning-agents) |
| Connect my machines | [Daemon and runtimes](https://multica.ai/docs/daemon-runtimes) · [Install an agent runtime](https://multica.ai/docs/install-agent-runtime) |
| Connect Git and chat tools | [GitHub](https://multica.ai/docs/github-integration) · [Self-hosted Git](https://multica.ai/docs/vcs-integration) · [Channels](https://multica.ai/docs/channels) |
| Run it on my own infrastructure | [Self-hosting](SELF_HOSTING.md) · [Security model](https://multica.ai/docs/security-model) · [Environment variables](https://multica.ai/docs/environment-variables) |
| Script it | [CLI reference](https://multica.ai/docs/cli) · [CLI and daemon guide](CLI_AND_DAEMON.md) · [Auth tokens](https://multica.ai/docs/auth-tokens) |
| Drive Stellarsue from Antigravity, Claude Code, Codex, or Cursor | [Stellarsue MCP](https://multica.ai/docs/multica-mcp) · [Stellarsue CLI skill](https://github.com/multica-ai/multica-cli) |
| Compare Stellarsue with other tools | [Linear and Jira](https://multica.ai/docs/compare/linear-jira) · [OpenHands, Devin, Factory](https://multica.ai/docs/compare/openhands-devin-factory) · [Worktree managers](https://multica.ai/docs/compare/worktree-managers) |
| Work out why an agent is stuck | [Runs](https://multica.ai/docs/tasks) · [Troubleshooting](https://multica.ai/docs/troubleshooting) |

The docs are also available in [简体中文](https://multica.ai/docs/zh), [繁體中文](https://multica.ai/docs/zh-Hant),
[日本語](https://multica.ai/docs/ja), [한국어](https://multica.ai/docs/ko), [Français](https://multica.ai/docs/fr),
and [Português (Brasil)](https://multica.ai/docs/pt-BR).

---

## Architecture

```
   Web (browser)        Desktop (Electron)        iPhone · iPad (Expo)
         │                      │                          │
         ▼                      │                          │
  ┌──────────────┐              │                          │
  │   Next.js    │              │                          │
  │ pages + API  │              │                          │
  │    proxy     │              │                          │
  └──────┬───────┘              │  HTTPS + WebSocket       │
         ▼                      ▼                          ▼
  ┌───────────────────────────────────────────────────────────┐   ┌───────────────┐
  │                Go backend  (Chi + WebSocket)              │──>│ PostgreSQL 17 │
  └─────────────────────────────┬─────────────────────────────┘   └───────────────┘
                                │  runs over WebSocket
                        ┌───────┴────────┐
                        │  Agent daemon  │  runs on your machine, next to your code
                        └───────┬────────┘
                                │  spawns
            ┌───────────────────┴─────────────────────┐
            │  Antigravity · Claude Code · Codex · …  │
            └─────────────────────────────────────────┘
```

| Layer | Stack |
| --- | --- |
| Web | Next.js 16 (App Router) |
| Desktop | Electron, sharing the web UI packages |
| Mobile | Expo / React Native (iPhone and iPad) |
| Backend | Go (Chi router, sqlc, gorilla/websocket) |
| Database | PostgreSQL 17 (`pgcrypto` + `pg_trgm`) |
| Agent runtime | Local daemon executing any [supported agent CLI](#supported-agent-clis-31) |

---

## Development

Contributors: start with the [Contributing Guide](CONTRIBUTING.md).

**Prerequisites:** [Node.js](https://nodejs.org/) 22, [pnpm](https://pnpm.io/) 10.28.2, [Go](https://go.dev/) 1.26.9, and PostgreSQL 17. Docker remains available for the containerized workflow below.

### Native development without Docker

The local development flow below runs PostgreSQL, the Go API, the agent daemon, and
the Next.js web app as native processes. Docker is not required. Run each
terminal block in a separate terminal and keep the API, daemon, and web terminals
open while developing.

#### Windows PowerShell

Install PostgreSQL 17, Node.js 22, Go 1.26.9, Git, and Corepack first. Create a
database named `multica` and set `DATABASE_URL` in a local, uncommitted `.env`
file. You can start PostgreSQL when it is installed as the Windows service shown
below.

```powershell
cd C:\path\to\StellarTeamWork
corepack enable
corepack pnpm install

Start-Service postgresql-x64-17

Get-Content .env | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z_0-9]*)=(.*)$') {
    [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
  }
}

cd server
go run .\cmd\migrate up
go run .\cmd\server
```

In a second PowerShell terminal, build and start the daemon:

```powershell
cd C:\path\to\StellarTeamWork
go build -o .\server\bin\multica.exe .\server\cmd\multica
& .\server\bin\multica.exe daemon restart --server-url http://localhost:8080
```

In a third PowerShell terminal, start the web app:

```powershell
cd C:\path\to\StellarTeamWork
corepack pnpm --dir apps/web exec next dev --port 3000
```

To scan the current Windows user's local Codex history from the workspace menu, install the
loopback reader and start the Windows gateway in another PowerShell terminal. The first scan
automatically pairs the currently signed-in browser through the local gateway.

```powershell
cd C:\path\to\StellarTeamWork
.\deploy\local-windows\install-reader.ps1 -RegisterTask
.\deploy\local-windows\install-gateway.ps1
python .\deploy\local-windows\authorize.py
```

The reader stays on this computer and reads `%USERPROFILE%\.codex` in read-only mode. The
gateway listens on `127.0.0.1:47362`; the development web app proxies only
`/auth/local-codex/*` to it. Restart the Next.js process after changing `next.config.ts`.

After a local Codex project has been imported into a Stellarsue project, the Work panel
uploads the discovered transcripts in the background to the active workspace. The Web
database stores only the transcript copy and metadata needed for remote viewing. The
local reader remains the source for later refreshes. A browser on another computer can
open the synchronized session without installing the local Codex gateway.

#### macOS

Install Homebrew, Node.js 22, Go 1.26.9, Git, and Corepack first. Install and
start PostgreSQL 17, then create a database named `multica`. Set `DATABASE_URL`
in a local, uncommitted `.env` file.

```bash
brew install postgresql@17
brew services start postgresql@17

cd /path/to/StellarTeamWork
corepack enable
corepack pnpm install

set -a
source .env
set +a

cd server
go run ./cmd/migrate up
go run ./cmd/server
```

In a second terminal, build and start the daemon:

```bash
cd /path/to/StellarTeamWork
go build -o ./server/bin/multica ./server/cmd/multica
./server/bin/multica daemon restart --server-url http://localhost:8080
```

In a third terminal, start the web app:

```bash
cd /path/to/StellarTeamWork
corepack pnpm --dir apps/web exec next dev --port 3000
```

Open `http://localhost:3000/login`. Check the two main services with:

```bash
curl http://localhost:8080/health
curl http://localhost:3000
```

The OpenAI-compatible profiles configured in the UI call the configured API
directly from the Go server and do not start Codex CLI. Agents configured with
Codex continue to use their own Codex CLI configuration. Stop native processes
with `Ctrl+C`. On Windows, stop the PostgreSQL service with
`Stop-Service postgresql-x64-17` when it is no longer needed.

If Codex logs repeated `Reconnecting...` messages and then times out, the network may be blocking its Responses WebSocket. For the official ChatGPT-authenticated Codex provider, back up `~/.codex/config.toml` and use an HTTPS-only provider:

```toml
model_provider = "openai_http"

[model_providers.openai_http]
name = "OpenAI HTTPS"
base_url = "https://chatgpt.com/backend-api/codex"
wire_api = "responses"
requires_openai_auth = true
supports_websockets = false
```

Keep your existing Codex `auth.json`. This workaround is only for the official OpenAI provider. Keep a separately configured custom provider unchanged.

```bash
make dev
```

`make dev` detects the main checkout or worktree, creates the env file and installs dependencies
as needed, prepares the database, runs migrations, and starts the API and web app.
For live co-editing in Docs, start with [`make up`](CONTRIBUTING.md#environments), which also
runs the collaboration service.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow, worktree support, testing, and
troubleshooting. The iOS client lives in [`apps/mobile/`](apps/mobile/) — its
[README](apps/mobile/README.md) covers building it onto your own device.

We release most weekdays, so `main` moves quickly — pull often.

---

## Why "Stellarsue"?

**Mult**iplexed **I**nformation and **C**omputing **A**gent — a nod to Multics, the 1960s
operating system that introduced time-sharing so several people could use one machine as if each
had it to themselves.

Software teams have been single-threaded ever since: one engineer, one task, one context switch
at a time. We think agents make time-sharing relevant again, except the users multiplexing the
system are now both humans and machines. A small team shouldn't feel small.

The longer argument, and where we think this goes: **[VISION.md](VISION.md)**.

---

## License

[Multica License](LICENSE) — the complete Apache License 2.0 text plus additional conditions
covering hosted services, commercial embedding, and branding. Self-host it, modify it, build on
it; the exact terms are in the [LICENSE](LICENSE), attribution notices in [NOTICE](NOTICE).
