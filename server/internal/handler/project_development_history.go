package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type projectDevelopmentHistoryRequest struct {
	AgentID string `json:"agent_id"`
}

type projectDevelopmentHistoryConfigResponse struct {
	ID          string `json:"id"`
	ProjectID   string `json:"project_id"`
	AgentID     string `json:"agent_id"`
	AgentName   string `json:"agent_name"`
	CreatedAt   string `json:"created_at"`
	RefreshedAt string `json:"refreshed_at"`
}

type projectDevelopmentHistoryMessageResponse struct {
	Role    string `json:"role"`
	Content string `json:"content"`
	Time    *int64 `json:"time"`
	Ordinal int32  `json:"ordinal"`
}

type projectDevelopmentHistoryConversationResponse struct {
	ID                 string                                     `json:"id"`
	Title              string                                     `json:"title"`
	Model              *string                                    `json:"model"`
	Updated            *int64                                     `json:"updated"`
	MessageCount       int                                        `json:"message_count"`
	RequestMarkdown    string                                     `json:"request_markdown"`
	ResolutionMarkdown string                                     `json:"resolution_markdown"`
	Messages           []projectDevelopmentHistoryMessageResponse `json:"messages"`
}

type projectDevelopmentHistoryWeekResponse struct {
	WeekStart       string                                          `json:"week_start"`
	WeekEnd         string                                          `json:"week_end"`
	ThreadCount     int                                             `json:"thread_count"`
	MessageCount    int                                             `json:"message_count"`
	SummaryMarkdown string                                          `json:"summary_markdown"`
	Conversations   []projectDevelopmentHistoryConversationResponse `json:"conversations"`
}

type projectDevelopmentHistoryResponse struct {
	Created       bool                                     `json:"created"`
	Config        *projectDevelopmentHistoryConfigResponse `json:"config"`
	Weeks         []projectDevelopmentHistoryWeekResponse  `json:"weeks"`
	TotalThreads  int                                      `json:"total_threads"`
	TotalMessages int                                      `json:"total_messages"`
}

type developmentHistoryConversation struct {
	id                 string
	title              string
	model              *string
	updated            *int64
	messageCount       int
	requestMarkdown    string
	resolutionMarkdown string
	messages           []projectDevelopmentHistoryMessageResponse
}

type developmentHistoryWeek struct {
	start         time.Time
	conversations map[string]*developmentHistoryConversation
	messageCount  int
}

func (h *Handler) developmentHistoryProject(w http.ResponseWriter, r *http.Request) (string, string, pgtype.UUID, pgtype.UUID, bool) {
	userID, workspaceID, workspaceUUID, ok := h.localCodexWorkspace(w, r)
	if !ok {
		return "", "", pgtype.UUID{}, pgtype.UUID{}, false
	}
	projectID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return "", "", pgtype.UUID{}, pgtype.UUID{}, false
	}
	project, err := h.Queries.GetProjectInWorkspace(r.Context(), db.GetProjectInWorkspaceParams{ID: projectID, WorkspaceID: workspaceUUID})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "project not found")
		} else {
			writeError(w, http.StatusInternalServerError, "failed to read project")
		}
		return "", "", pgtype.UUID{}, pgtype.UUID{}, false
	}
	if !h.requireProjectVisible(w, r, workspaceID, project.ID, http.StatusNotFound, "project not found") {
		return "", "", pgtype.UUID{}, pgtype.UUID{}, false
	}
	return userID, workspaceID, workspaceUUID, projectID, true
}

func developmentHistoryWeekStart(t time.Time) time.Time {
	t = t.UTC()
	daysSinceMonday := (int(t.Weekday()) + 6) % 7
	return time.Date(t.Year(), t.Month(), t.Day()-daysSinceMonday, 0, 0, 0, 0, time.UTC)
}

func developmentHistorySnippet(text string) string {
	text = strings.Join(strings.Fields(sanitizeNullBytes(text)), " ")
	if text == "" {
		return ""
	}
	runes := []rune(text)
	if len(runes) > 180 {
		return string(runes[:180]) + "…"
	}
	return text
}

func (h *Handler) projectDevelopmentHistoryConfig(r *http.Request, workspaceID, projectID pgtype.UUID) (*projectDevelopmentHistoryConfigResponse, error) {
	var id, storedProjectID, agentID pgtype.UUID
	var agentName string
	var createdAt, refreshedAt pgtype.Timestamptz
	err := h.DB.QueryRow(r.Context(), `
		SELECT h.id, h.project_id, h.agent_id, a.name, h.created_at, h.refreshed_at
		FROM project_development_history h
		JOIN agent a ON a.id = h.agent_id
		WHERE h.workspace_id = $1 AND h.project_id = $2
	`, workspaceID, projectID).Scan(&id, &storedProjectID, &agentID, &agentName, &createdAt, &refreshedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &projectDevelopmentHistoryConfigResponse{
		ID: uuidToString(id), ProjectID: uuidToString(storedProjectID), AgentID: uuidToString(agentID), AgentName: agentName,
		CreatedAt: createdAt.Time.UTC().Format(time.RFC3339), RefreshedAt: refreshedAt.Time.UTC().Format(time.RFC3339),
	}, nil
}

func developmentHistoryConversationSummary(conversation *developmentHistoryConversation) string {
	title := conversation.title
	if title == "" {
		title = "未命名会话"
	}
	resolution := developmentHistorySnippet(conversation.resolutionMarkdown)
	request := developmentHistorySnippet(conversation.requestMarkdown)
	if resolution != "" {
		return fmt.Sprintf("%s：%s", title, resolution)
	}
	if request != "" {
		return fmt.Sprintf("%s：%s", title, request)
	}
	return fmt.Sprintf("%s的开发过程", title)
}

func normalizeDevelopmentHistorySummaryLine(line string) string {
	line = strings.TrimSpace(line)
	line = strings.TrimSpace(strings.TrimPrefix(line, "- "))
	if index := strings.Index(line, "、"); index > 0 {
		prefix := line[:index]
		allDigits := true
		for _, character := range prefix {
			if character < '0' || character > '9' {
				allDigits = false
				break
			}
		}
		if allDigits {
			line = strings.TrimSpace(line[index+len("、"):])
		}
	}
	for _, prefix := range []string{"我完成了「", "我处理了「", "我记录了「"} {
		if !strings.HasPrefix(line, prefix) {
			continue
		}
		rest := line[len(prefix):]
		if closing := strings.Index(rest, "」"); closing >= 0 {
			title := rest[:closing]
			rest = strings.TrimSpace(rest[closing+len("」"):])
			rest = strings.TrimPrefix(rest, "：")
			if rest != "" {
				return fmt.Sprintf("%s：%s", title, rest)
			}
			return title
		}
	}
	if strings.HasPrefix(line, "**") {
		if closing := strings.Index(line[2:], "**"); closing >= 0 {
			title := line[2 : closing+2]
			rest := strings.TrimSpace(line[closing+4:])
			rest = strings.TrimPrefix(rest, "：")
			if arrow := strings.LastIndex(rest, "→"); arrow >= 0 {
				rest = strings.TrimSpace(rest[arrow+len("→"):])
			}
			if rest != "" {
				return fmt.Sprintf("%s：%s", title, rest)
			}
			return title
		}
	}
	return line
}

// normalizeDevelopmentHistorySummary upgrades snapshots written by older
// versions from unordered Markdown bullets to the numbered list shown in the
// right-hand summary panel. New snapshots already use the numbered format.
func normalizeDevelopmentHistorySummary(summary string) string {
	lines := strings.Split(summary, "\n")
	number := 1
	for index, line := range lines {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "- ") && !strings.Contains(trimmed, "、") {
			continue
		}
		lines[index] = fmt.Sprintf("%d、%s", number, normalizeDevelopmentHistorySummaryLine(trimmed))
		number++
	}
	return strings.Join(lines, "\n")
}

func developmentHistoryWeekResponse(week *developmentHistoryWeek) projectDevelopmentHistoryWeekResponse {
	conversations := make([]projectDevelopmentHistoryConversationResponse, 0, len(week.conversations))
	for _, conversation := range week.conversations {
		conversations = append(conversations, projectDevelopmentHistoryConversationResponse{
			ID: conversation.id, Title: conversation.title, Model: conversation.model, Updated: conversation.updated,
			MessageCount: conversation.messageCount, RequestMarkdown: conversation.requestMarkdown,
			ResolutionMarkdown: conversation.resolutionMarkdown, Messages: conversation.messages,
		})
	}
	sort.Slice(conversations, func(i, j int) bool {
		if conversations[i].Title == conversations[j].Title {
			return conversations[i].ID < conversations[j].ID
		}
		return conversations[i].Title < conversations[j].Title
	})
	summaryLines := make([]string, 0, len(conversations))
	for _, conversation := range conversations {
		internal := week.conversations[conversation.ID]
		if internal != nil {
			summaryLines = append(summaryLines, fmt.Sprintf("%d、%s", len(summaryLines)+1, developmentHistoryConversationSummary(internal)))
		}
	}
	return projectDevelopmentHistoryWeekResponse{
		WeekStart: week.start.Format("2006-01-02"), WeekEnd: week.start.AddDate(0, 0, 6).Format("2006-01-02"),
		ThreadCount: len(conversations), MessageCount: week.messageCount,
		SummaryMarkdown: strings.Join(summaryLines, "\n"), Conversations: conversations,
	}
}

func (h *Handler) buildProjectDevelopmentTimeline(ctx context.Context, executor dbExecutor, workspaceID string, userID, projectID pgtype.UUID) ([]projectDevelopmentHistoryWeekResponse, int, int, error) {
	rows, err := executor.Query(ctx, `
		SELECT t.id, t.title, t.model, t.local_updated_at_ms,
		       m.role, m.content, m.local_created_at_ms, m.ordinal
		FROM local_codex_thread t
		LEFT JOIN local_codex_message m ON m.thread_id = t.id
		WHERE t.workspace_id = $1 AND t.user_id = $2 AND t.project_id = $3
		ORDER BY COALESCE(m.local_created_at_ms, t.local_updated_at_ms, 0), m.ordinal
	`, workspaceID, userID, projectID)
	if err != nil {
		return nil, 0, 0, err
	}
	defer rows.Close()
	weeks := make(map[time.Time]*developmentHistoryWeek)
	threadIDs := make(map[string]struct{})
	totalMessages := 0
	for rows.Next() {
		var id pgtype.UUID
		var title string
		var model, role, content pgtype.Text
		var updatedMS, messageTimeMS pgtype.Int8
		var ordinal pgtype.Int4
		if err := rows.Scan(&id, &title, &model, &updatedMS, &role, &content, &messageTimeMS, &ordinal); err != nil {
			return nil, 0, 0, err
		}
		threadID := uuidToString(id)
		threadIDs[threadID] = struct{}{}
		ms := localCodexNullableInt64(messageTimeMS)
		if ms == nil {
			ms = localCodexNullableInt64(updatedMS)
		}
		if ms == nil {
			now := time.Now().UTC().UnixMilli()
			ms = &now
		}
		weekStart := developmentHistoryWeekStart(time.UnixMilli(*ms))
		week := weeks[weekStart]
		if week == nil {
			week = &developmentHistoryWeek{start: weekStart, conversations: make(map[string]*developmentHistoryConversation)}
			weeks[weekStart] = week
		}
		conversation := week.conversations[threadID]
		if conversation == nil {
			conversation = &developmentHistoryConversation{id: threadID, title: title, model: localCodexNullableString(model), updated: localCodexNullableInt64(updatedMS)}
			week.conversations[threadID] = conversation
		}
		if !role.Valid || !content.Valid {
			continue
		}
		message := projectDevelopmentHistoryMessageResponse{
			Role: role.String, Content: sanitizeNullBytes(content.String), Time: localCodexNullableInt64(messageTimeMS), Ordinal: ordinal.Int32,
		}
		conversation.messages = append(conversation.messages, message)
		if role.String == "user" && conversation.requestMarkdown == "" {
			conversation.requestMarkdown = message.Content
		}
		if role.String == "assistant" {
			conversation.resolutionMarkdown = message.Content
		}
		if role.String != "progress" {
			conversation.messageCount++
			week.messageCount++
			totalMessages++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, 0, 0, err
	}
	weekKeys := make([]time.Time, 0, len(weeks))
	for key := range weeks {
		weekKeys = append(weekKeys, key)
	}
	sort.Slice(weekKeys, func(i, j int) bool { return weekKeys[i].After(weekKeys[j]) })
	result := make([]projectDevelopmentHistoryWeekResponse, 0, len(weekKeys))
	for _, key := range weekKeys {
		result = append(result, developmentHistoryWeekResponse(weeks[key]))
	}
	return result, len(threadIDs), totalMessages, nil
}

func (h *Handler) persistProjectDevelopmentSnapshots(
	ctx context.Context,
	executor dbExecutor,
	historyID, workspaceID, userID, projectID pgtype.UUID,
	workspaceKey string,
	replaceEmpty bool,
) (int, int, error) {
	weeks, totalThreads, totalMessages, err := h.buildProjectDevelopmentTimeline(ctx, executor, workspaceKey, userID, projectID)
	if err != nil {
		return 0, 0, err
	}
	if len(weeks) == 0 && !replaceEmpty {
		return 0, 0, nil
	}
	if _, err := executor.Exec(ctx, `DELETE FROM project_development_history_snapshot WHERE history_id = $1`, historyID); err != nil {
		return 0, 0, err
	}
	for _, week := range weeks {
		conversations, err := json.Marshal(week.Conversations)
		if err != nil {
			return 0, 0, err
		}
		weekStart, err := time.Parse("2006-01-02", week.WeekStart)
		if err != nil {
			return 0, 0, err
		}
		weekEnd, err := time.Parse("2006-01-02", week.WeekEnd)
		if err != nil {
			return 0, 0, err
		}
		if _, err := executor.Exec(ctx, `
			INSERT INTO project_development_history_snapshot
			(history_id, week_start, week_end, summary_markdown, conversation_count, message_count, conversations)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, historyID, weekStart, weekEnd, week.SummaryMarkdown, week.ThreadCount, week.MessageCount, conversations); err != nil {
			return 0, 0, err
		}
	}
	return totalThreads, totalMessages, nil
}

func (h *Handler) loadProjectDevelopmentSnapshots(ctx context.Context, historyID pgtype.UUID) ([]projectDevelopmentHistoryWeekResponse, int, int, error) {
	rows, err := h.DB.Query(ctx, `
		SELECT week_start, week_end, summary_markdown, conversation_count, message_count, conversations
		FROM project_development_history_snapshot
		WHERE history_id = $1
		ORDER BY week_start DESC
	`, historyID)
	if err != nil {
		return nil, 0, 0, err
	}
	defer rows.Close()
	weeks := make([]projectDevelopmentHistoryWeekResponse, 0)
	threadIDs := make(map[string]struct{})
	totalMessages := 0
	for rows.Next() {
		var start, end pgtype.Date
		var summary string
		var conversationCount, messageCount int
		var raw []byte
		if err := rows.Scan(&start, &end, &summary, &conversationCount, &messageCount, &raw); err != nil {
			return nil, 0, 0, err
		}
		var conversations []projectDevelopmentHistoryConversationResponse
		if err := json.Unmarshal(raw, &conversations); err != nil {
			return nil, 0, 0, err
		}
		for _, conversation := range conversations {
			threadIDs[conversation.ID] = struct{}{}
		}
		weeks = append(weeks, projectDevelopmentHistoryWeekResponse{
			WeekStart: start.Time.UTC().Format("2006-01-02"), WeekEnd: end.Time.UTC().Format("2006-01-02"),
			ThreadCount: conversationCount, MessageCount: messageCount, SummaryMarkdown: normalizeDevelopmentHistorySummary(summary), Conversations: conversations,
		})
		totalMessages += messageCount
	}
	if err := rows.Err(); err != nil {
		return nil, 0, 0, err
	}
	return weeks, len(threadIDs), totalMessages, nil
}

func (h *Handler) projectDevelopmentHistoryResponse(w http.ResponseWriter, r *http.Request, userID, workspaceKey string, workspaceID, projectID pgtype.UUID) {
	config, err := h.projectDevelopmentHistoryConfig(r, workspaceID, projectID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read development history configuration")
		return
	}
	response := projectDevelopmentHistoryResponse{Created: config != nil, Config: config, Weeks: []projectDevelopmentHistoryWeekResponse{}}
	if config != nil {
		historyID := parseUUID(config.ID)
		response.Weeks, response.TotalThreads, response.TotalMessages, err = h.loadProjectDevelopmentSnapshots(r.Context(), historyID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read development history snapshots")
			return
		}
		if len(response.Weeks) == 0 {
			_, _, err = h.persistProjectDevelopmentSnapshots(r.Context(), h.DB, historyID, workspaceID, parseUUID(userID), projectID, workspaceKey, true)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "failed to create development history snapshot")
				return
			}
			response.Weeks, response.TotalThreads, response.TotalMessages, err = h.loadProjectDevelopmentSnapshots(r.Context(), historyID)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "failed to read development history snapshots")
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) GetProjectDevelopmentHistory(w http.ResponseWriter, r *http.Request) {
	userID, workspaceKey, workspaceID, projectID, ok := h.developmentHistoryProject(w, r)
	if ok {
		h.projectDevelopmentHistoryResponse(w, r, userID, workspaceKey, workspaceID, projectID)
	}
}

func (h *Handler) CreateProjectDevelopmentHistory(w http.ResponseWriter, r *http.Request) {
	userID, workspaceKey, workspaceID, projectID, ok := h.developmentHistoryProject(w, r)
	if !ok {
		return
	}
	var req projectDevelopmentHistoryRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.AgentID = strings.TrimSpace(req.AgentID)
	if req.AgentID == "" {
		writeError(w, http.StatusBadRequest, "agent_id is required")
		return
	}
	agent, ok := h.loadAgentForUser(w, r, req.AgentID)
	if !ok || agent.WorkspaceID != workspaceID {
		if ok {
			writeError(w, http.StatusBadRequest, "agent must belong to this workspace")
		}
		return
	}
	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create development history")
		return
	}
	defer tx.Rollback(r.Context())
	var historyID pgtype.UUID
	if err := tx.QueryRow(r.Context(), `
		INSERT INTO project_development_history (workspace_id, project_id, created_by_user_id, agent_id, created_at, updated_at, refreshed_at)
		VALUES ($1, $2, $3, $4, now(), now(), now())
		ON CONFLICT (workspace_id, project_id) DO UPDATE SET agent_id = EXCLUDED.agent_id, updated_at = now(), refreshed_at = now()
		RETURNING id
	`, workspaceID, projectID, parseUUID(userID), agent.ID).Scan(&historyID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create development history")
		return
	}
	if _, _, err := h.persistProjectDevelopmentSnapshots(r.Context(), tx, historyID, workspaceID, parseUUID(userID), projectID, workspaceKey, true); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save development history snapshots")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit development history")
		return
	}
	h.projectDevelopmentHistoryResponse(w, r, userID, workspaceKey, workspaceID, projectID)
}

func (h *Handler) RefreshProjectDevelopmentHistory(w http.ResponseWriter, r *http.Request) {
	userID, workspaceKey, workspaceID, projectID, ok := h.developmentHistoryProject(w, r)
	if !ok {
		return
	}
	config, err := h.projectDevelopmentHistoryConfig(r, workspaceID, projectID)
	if err != nil || config == nil {
		if errors.Is(err, pgx.ErrNoRows) || config == nil {
			writeError(w, http.StatusNotFound, "development history not found")
		} else {
			writeError(w, http.StatusInternalServerError, "failed to read development history")
		}
		return
	}
	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to refresh development history")
		return
	}
	defer tx.Rollback(r.Context())
	if _, _, err := h.persistProjectDevelopmentSnapshots(r.Context(), tx, parseUUID(config.ID), workspaceID, parseUUID(userID), projectID, workspaceKey, false); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to refresh development history snapshots")
		return
	}
	if _, err := tx.Exec(r.Context(), `UPDATE project_development_history SET refreshed_at = now(), updated_at = now() WHERE workspace_id = $1 AND project_id = $2`, workspaceID, projectID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to refresh development history")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit development history refresh")
		return
	}
	h.projectDevelopmentHistoryResponse(w, r, userID, workspaceKey, workspaceID, projectID)
}
