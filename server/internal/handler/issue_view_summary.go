package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/pkg/dbid"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const issueViewSummaryBodyMaxBytes = 2 * 1024 * 1024

type IssueViewSummaryResponse struct {
	ID                 string          `json:"id"`
	WorkspaceID        string          `json:"workspace_id"`
	ViewID             string          `json:"view_id"`
	CreatorID          string          `json:"creator_id"`
	AgentID            string          `json:"agent_id"`
	ChatSessionID      string          `json:"chat_session_id"`
	Generation         int32           `json:"generation"`
	Status             string          `json:"status"`
	Snapshot           json.RawMessage `json:"snapshot"`
	Content            *string         `json:"content"`
	TaskCount          int32           `json:"task_count"`
	CompletedTaskCount int32           `json:"completed_task_count"`
	StartedAt          string          `json:"started_at"`
	CompletedAt        *string         `json:"completed_at"`
	UpdatedAt          string          `json:"updated_at"`
}

func issueViewSummaryToResponse(summary db.IssueViewSummary) IssueViewSummaryResponse {
	var content *string
	if summary.Content.Valid {
		value := summary.Content.String
		content = &value
	}
	var completedAt *string
	if summary.CompletedAt.Valid {
		value := timestampToString(summary.CompletedAt)
		completedAt = &value
	}
	return IssueViewSummaryResponse{
		ID:                 uuidToString(summary.ID),
		WorkspaceID:        uuidToString(summary.WorkspaceID),
		ViewID:             uuidToString(summary.ViewID),
		CreatorID:          uuidToString(summary.CreatorID),
		AgentID:            uuidToString(summary.AgentID),
		ChatSessionID:      uuidToString(summary.ChatSessionID),
		Generation:         summary.Generation,
		Status:             summary.Status,
		Snapshot:           json.RawMessage(summary.Snapshot),
		Content:            content,
		TaskCount:          summary.TaskCount,
		CompletedTaskCount: summary.CompletedTaskCount,
		StartedAt:          timestampToString(summary.StartedAt),
		CompletedAt:        completedAt,
		UpdatedAt:          timestampToString(summary.UpdatedAt),
	}
}

type StartIssueViewSummaryRequest struct {
	AgentID            string          `json:"agent_id"`
	ChatSessionID      string          `json:"chat_session_id"`
	Snapshot           json.RawMessage `json:"snapshot"`
	TaskCount          int32           `json:"task_count"`
	CompletedTaskCount int32           `json:"completed_task_count"`
}

func (h *Handler) GetIssueViewSummary(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	view, wsUUID, ok := h.loadIssueViewForUser(w, r, userID)
	if !ok {
		return
	}
	summary, err := h.Queries.GetIssueViewSummary(r.Context(), wsUUID, view.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusOK, nil)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue view summary")
		return
	}
	writeJSON(w, http.StatusOK, issueViewSummaryToResponse(summary))
}

func (h *Handler) StartIssueViewSummary(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	view, wsUUID, ok := h.loadIssueViewForUser(w, r, userID)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, issueViewSummaryBodyMaxBytes)
	var req StartIssueViewSummaryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || !isJSONObject(req.Snapshot) {
		writeError(w, http.StatusBadRequest, "invalid summary snapshot")
		return
	}
	if req.TaskCount < 0 || req.CompletedTaskCount < 0 || req.CompletedTaskCount > req.TaskCount {
		writeError(w, http.StatusBadRequest, "invalid summary task counts")
		return
	}
	agentID, ok := parseUUIDOrBadRequest(w, req.AgentID, "agent id")
	if !ok {
		return
	}
	sessionID, ok := parseUUIDOrBadRequest(w, req.ChatSessionID, "chat session id")
	if !ok {
		return
	}
	session, err := h.Queries.GetChatSessionInWorkspace(r.Context(), db.GetChatSessionInWorkspaceParams{
		ID: sessionID, WorkspaceID: wsUUID,
	})
	if err != nil || session.CreatorID != parseUUID(userID) || session.AgentID != agentID {
		writeError(w, http.StatusForbidden, "chat session is not available for this summary")
		return
	}
	summary, err := h.Queries.UpsertIssueViewSummary(r.Context(), db.UpsertIssueViewSummaryParams{
		WorkspaceID:        wsUUID,
		ViewID:             view.ID,
		CreatorID:          parseUUID(userID),
		AgentID:            agentID,
		ChatSessionID:      sessionID,
		Snapshot:           req.Snapshot,
		TaskCount:          req.TaskCount,
		CompletedTaskCount: req.CompletedTaskCount,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start issue view summary")
		return
	}
	writeJSON(w, http.StatusAccepted, issueViewSummaryToResponse(summary))
}

type CompleteIssueViewSummaryRequest struct {
	Generation int32  `json:"generation"`
	Status     string `json:"status"`
	Content    string `json:"content"`
}

func (h *Handler) ListPendingIssueViewSummaries(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, h.resolveWorkspaceID(r), "workspace id")
	if !ok {
		return
	}
	items, err := h.Queries.ListPendingIssueViewSummariesForCreator(r.Context(), wsUUID, parseUUID(userID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list pending issue view summaries")
		return
	}
	response := make([]IssueViewSummaryResponse, len(items))
	for i, item := range items {
		response[i] = issueViewSummaryToResponse(item)
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) CompleteIssueViewSummary(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, h.resolveWorkspaceID(r), "workspace id")
	if !ok {
		return
	}
	summaryID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "summary id")
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, issueViewSummaryBodyMaxBytes)
	var req CompleteIssueViewSummaryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid completion body")
		return
	}
	if req.Generation < 1 || (req.Status != "completed" && req.Status != "failed") {
		writeError(w, http.StatusBadRequest, "invalid summary completion")
		return
	}
	req.Content = strings.TrimSpace(req.Content)
	if req.Content == "" || len([]rune(req.Content)) > 200_000 {
		writeError(w, http.StatusBadRequest, "summary content must be between 1 and 200000 characters")
		return
	}
	completed, err := h.Queries.CompleteIssueViewSummary(r.Context(), db.CompleteIssueViewSummaryParams{
		ID: summaryID, WorkspaceID: wsUUID, CreatorID: parseUUID(userID),
		Generation: req.Generation, Status: req.Status, Content: req.Content,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		current, currentErr := h.Queries.GetIssueViewSummaryByID(r.Context(), wsUUID, summaryID)
		if currentErr == nil && current.Generation == req.Generation && current.Status != "pending" {
			writeJSON(w, http.StatusOK, issueViewSummaryToResponse(current))
			return
		}
		writeError(w, http.StatusConflict, "summary is no longer pending")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to complete issue view summary")
		return
	}
	if completed.Status == "completed" || completed.Status == "failed" {
		h.notifyIssueViewSummaryCompleted(r.Context(), completed)
	}
	writeJSON(w, http.StatusOK, issueViewSummaryToResponse(completed))
}

func (h *Handler) notifyIssueViewSummaryCompleted(ctx context.Context, summary db.IssueViewSummary) {
	var snapshot struct {
		ViewName string `json:"view_name"`
	}
	_ = json.Unmarshal(summary.Snapshot, &snapshot)
	details, _ := json.Marshal(map[string]string{
		"view_id":    uuidToString(summary.ViewID),
		"summary_id": uuidToString(summary.ID),
	})
	title := snapshot.ViewName
	if title == "" {
		title = "视图总结"
	}
	_, _, _ = inbox.Deliver(ctx, h.Queries, h.Bus, inbox.Notification{Params: db.CreateInboxItemParams{
		ID:            dbid.NewV7(),
		WorkspaceID:   summary.WorkspaceID,
		RecipientType: "member",
		RecipientID:   summary.CreatorID,
		Type:          "issue_view_summary_completed",
		Severity:      "info",
		IssueID:       pgtype.UUID{},
		Title:         title,
		Body:          pgtype.Text{String: summaryNotificationBody(summary.Status), Valid: true},
		ActorType:     pgtype.Text{String: "system", Valid: true},
		Details:       details,
	}})
}

func summaryNotificationBody(status string) string {
	if status == "failed" {
		return "视图任务总结生成失败，请在视图菜单中更新总结。"
	}
	return "视图任务总结已完成，可以在视图菜单中查看。"
}

// HandleIssueViewSummaryChatDone completes a pending summary at the same
// durable boundary as the chat assistant message. The web client still polls
// as a recovery path for older servers and transient event delivery gaps.
func (h *Handler) HandleIssueViewSummaryChatDone(event events.Event) {
	payload, ok := event.Payload.(protocol.ChatDonePayload)
	if !ok || event.WorkspaceID == "" || payload.ChatSessionID == "" {
		return
	}
	workspaceID := parseUUIDOrInvalid(event.WorkspaceID)
	if !workspaceID.Valid {
		return
	}
	sessionID := parseUUIDOrInvalid(payload.ChatSessionID)
	if !sessionID.Valid {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	summary, err := h.Queries.GetIssueViewSummaryByChatSession(ctx, workspaceID, sessionID)
	if err != nil {
		return
	}
	content := strings.TrimSpace(payload.Content)
	if content == "" {
		content = "智能体完成了本次总结，但没有返回文字内容。"
	}
	completed, err := h.Queries.CompleteIssueViewSummary(ctx, db.CompleteIssueViewSummaryParams{
		ID: summary.ID, WorkspaceID: summary.WorkspaceID, CreatorID: summary.CreatorID,
		Generation: summary.Generation, Status: "completed", Content: content,
	})
	if err != nil {
		return
	}
	h.notifyIssueViewSummaryCompleted(ctx, completed)
}

// HandleIssueViewSummaryTaskFailed settles a terminal chat task failure so a
// failed summary cannot remain pending forever. Intermediate automatic retries
// keep the summary pending until the final chat outcome arrives.
func (h *Handler) HandleIssueViewSummaryTaskFailed(event events.Event) {
	if event.WorkspaceID == "" || event.ChatSessionID == "" {
		return
	}
	fields, ok := event.Payload.(map[string]any)
	if ok {
		if retryPending, ok := fields["retry_pending"].(bool); ok && retryPending {
			return
		}
	}
	workspaceID := parseUUIDOrInvalid(event.WorkspaceID)
	sessionID := parseUUIDOrInvalid(event.ChatSessionID)
	if !workspaceID.Valid || !sessionID.Valid {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	summary, err := h.Queries.GetIssueViewSummaryByChatSession(ctx, workspaceID, sessionID)
	if err != nil {
		return
	}
	content := "视图任务总结生成失败。"
	if ok {
		if message, ok := fields["error"].(string); ok && strings.TrimSpace(message) != "" {
			content += " " + strings.TrimSpace(message)
		}
	}
	completed, err := h.Queries.CompleteIssueViewSummary(ctx, db.CompleteIssueViewSummaryParams{
		ID: summary.ID, WorkspaceID: summary.WorkspaceID, CreatorID: summary.CreatorID,
		Generation: summary.Generation, Status: "failed", Content: content,
	})
	if err != nil {
		return
	}
	h.notifyIssueViewSummaryCompleted(ctx, completed)
}
