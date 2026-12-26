package handler

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const (
	defaultWorkspaceKnowledgeBaseFolderTitle = "公共知识库"
	defaultWorkspaceKnowledgeBaseDocTitle    = "常见问题排查：本地与公网 Codex 项目扫描超时"
	defaultWorkspaceKnowledgeBaseDocContent  = `问题现象
点击“扫描本地 Codex 项目”后提示“本地 Codex Gateway 桥接接口加载超时”，界面显示发现 0 个项目。本地地址和公网地址都可能出现。

根因
本地 Codex 服务分成两个进程。读取器监听 127.0.0.1:47361，Gateway 监听 127.0.0.1:47362。读取器正常但 Gateway 未启动时，页面访问桥接接口会超时。这个问题与 PostgreSQL、SQLite 和工作区数据同步无关。
公网 HTTP 页面访问当前电脑的 127.0.0.1 时，还会受到浏览器 Private Network Access 限制。HTTPS 公网域名可以减少桥接限制，但 Gateway 仍需要在当前电脑后台运行。

排查步骤
1. 检查端口
lsof -nP -iTCP:47361 -sTCP:LISTEN
lsof -nP -iTCP:47362 -sTCP:LISTEN

2. 检查桥接接口
curl -i -H 'Origin: http://localhost:3000' http://127.0.0.1:47362/auth/local-codex/bridge
返回 200 表示 Gateway 已响应。连接失败或超时表示 Gateway 未启动。

3. 检查 macOS 后台服务
launchctl print gui/$(id -u)/local.multica.codex-reader
launchctl print gui/$(id -u)/local.multica.codex-gateway

解决办法
在项目根目录执行。先安装读取器，再构建并安装 Gateway。Gateway 会注册为 macOS LaunchAgent，登录后自动后台启动。

python3 -B deploy/local-mac/install-reader.py
mkdir -p .multica/local-login
GOWORK=off CGO_ENABLED=0 go build -o .multica/local-login/login deploy/local-mac/*.go
python3 -B deploy/local-mac/install-gateway.py \\
  --backend-url <公网 Origin> \\
  --public-origin <公网 Origin>

后续遇到同类问题
- 47361 不监听：重新执行 install-reader.py。
- 47362 不监听：重新构建并执行 install-gateway.py。
- 桥接返回 200，但项目读取返回 401：刷新网页并重新登录，再检查浏览器授权。
- 公网地址、域名或 HTTP/HTTPS 发生变化：使用新的完整公网 Origin 重新执行 install-gateway.py。
- 页面显示数据库 503：这是 API 或数据库连接问题，与 Codex Gateway 桥接超时是两条独立链路。`
)

func seedDefaultWorkspaceDocs(ctx context.Context, q *db.Queries, workspaceID, creatorID pgtype.UUID) error {
	content := defaultWorkspaceKnowledgeBaseDocContent
	if latest, err := q.GetLatestPublicKnowledgeBaseDoc(ctx, db.ListPublicKnowledgeBaseDocsForUpdateParams{
		FolderTitle: defaultWorkspaceKnowledgeBaseFolderTitle,
		DocTitle:    defaultWorkspaceKnowledgeBaseDocTitle,
	}); err == nil {
		content = latest.Content
	}
	folder, err := q.CreateDocFolder(ctx, db.CreateDocFolderParams{
		WorkspaceID:   workspaceID,
		Title:         defaultWorkspaceKnowledgeBaseFolderTitle,
		Visibility:    docVisibilityWorkspace,
		CreatedByType: "member",
		CreatedByID:   creatorID,
	})
	if err != nil {
		return err
	}

	doc, err := q.CreateDoc(ctx, db.CreateDocParams{
		WorkspaceID: workspaceID,
		FolderID:    folder.ID,
		Title:       defaultWorkspaceKnowledgeBaseDocTitle,
		Content:     content,
		Visibility:  docVisibilityWorkspace,
		AuthorType:  "member",
		AuthorID:    creatorID,
	})
	if err != nil {
		return err
	}
	if _, err := q.InsertDocVersion(ctx, db.InsertDocVersionParams{
		DocID:        doc.ID,
		WorkspaceID:  workspaceID,
		Number:       1,
		Title:        doc.Title,
		Content:      doc.Content,
		AuthorType:   "member",
		AuthorID:     creatorID,
		Message:      "创建默认公共知识库",
		Action:       "create",
		Contributors: docContributorsJSON([]DocContributor{{Type: "member", ID: uuidToString(creatorID)}}),
	}); err != nil {
		return err
	}
	return recordDocRevision(ctx, q, doc)
}
