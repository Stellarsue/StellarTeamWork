package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const (
	localCodexSyncBodyLimit = 32 << 20
	localCodexMaxMessages   = 4000
	localCodexMaxTextBytes  = 4 << 20
)

type localCodexSyncMessage struct {
	Ordinal int32  `json:"ordinal"`
	Role    string `json:"role"`
	Text    string `json:"text"`
	Time    *int64 `json:"time"`
}

type localCodexSyncRequest struct {
	SourceID       string                  `json:"source_id"`
	LocalThreadID  string                  `json:"local_thread_id"`
	LocalProjectID *string                 `json:"local_project_id"`
	ProjectID      *string                 `json:"project_id"`
	Title          string                  `json:"title"`
	Updated        *int64                  `json:"updated"`
	Archived       bool                    `json:"archived"`
	Model          *string                 `json:"model"`
	Branch         *string                 `json:"branch"`
	Messages       []localCodexSyncMessage `json:"messages"`
}

type localCodexThreadResponse struct {
	ID             string                      `json:"id"`
	SourceID       string                      `json:"source_id"`
	LocalThreadID  string                      `json:"local_thread_id"`
	LocalProjectID *string                     `json:"local_project_id"`
	ProjectID      *string                     `json:"project_id"`
	Title          string                      `json:"title"`
	Updated        *int64                      `json:"updated"`
	Archived       bool                        `json:"archived"`
	Model          *string                     `json:"model"`
	Branch         *string                     `json:"branch"`
	Messages       []localCodexMessageResponse `json:"messages,omitempty"`
}

type localCodexMessageResponse struct {
	Ordinal int32  `json:"ordinal"`
	Role    string `json:"role"`
	Text    string `json:"text"`
	Time    *int64 `json:"time"`
}

type localCodexThreadRow struct {
	ID             pgtype.UUID
	SourceID       string
	LocalThreadID  string
	LocalProjectID pgtype.Text
	ProjectID      pgtype.UUID
	Title          string
	Updated        pgtype.Int8
	Archived       bool
	Model          pgtype.Text
	Branch         pgtype.Text
}

const localCodexThreadSelect = `
	id, source_id, local_thread_id, local_project_id, project_id,
	title, local_updated_at_ms, archived, model, git_branch
`

func localCodexNullableString(value pgtype.Text) *string {
	if !value.Valid {
		return nil
	}
	return &value.String
}

func localCodexNullableUUID(value pgtype.UUID) *string {
	if !value.Valid {
		return nil
	}
	result := uuidToString(value)
	return &result
}

func localCodexNullableInt64(value pgtype.Int8) *int64 {
	if !value.Valid {
		return nil
	}
	result := value.Int64
	return &result
}

func localCodexThreadResponseFromRow(row localCodexThreadRow) localCodexThreadResponse {
	return localCodexThreadResponse{
		ID:             uuidToString(row.ID),
		SourceID:       row.SourceID,
		LocalThreadID:  row.LocalThreadID,
		LocalProjectID: localCodexNullableString(row.LocalProjectID),
		ProjectID:      localCodexNullableUUID(row.ProjectID),
		Title:          row.Title,
		Updated:        localCodexNullableInt64(row.Updated),
		Archived:       row.Archived,
		Model:          localCodexNullableString(row.Model),
		Branch:         localCodexNullableString(row.Branch),
	}
}

func scanLocalCodexThread(row pgx.Row) (localCodexThreadRow, error) {
	var result localCodexThreadRow
	err := row.Scan(
		&result.ID,
		&result.SourceID,
		&result.LocalThreadID,
		&result.LocalProjectID,
		&result.ProjectID,
		&result.Title,
		&result.Updated,
		&result.Archived,
		&result.Model,
		&result.Branch,
	)
	return result, err
}

func (h *Handler) localCodexWorkspace(w http.ResponseWriter, r *http.Request) (string, string, pgtype.UUID, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return "", "", pgtype.UUID{}, false
	}
	workspaceID := h.resolveWorkspaceID(r)
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return "", "", pgtype.UUID{}, false
	}
	if _, ok := h.requireWorkspaceMember(w, r, workspaceID, "workspace not found"); !ok {
		return "", "", pgtype.UUID{}, false
	}
	return userID, workspaceID, workspaceUUID, true
}

func validateLocalCodexSyncRequest(w http.ResponseWriter, req *localCodexSyncRequest) bool {
	req.SourceID = strings.TrimSpace(req.SourceID)
	req.LocalThreadID = strings.TrimSpace(req.LocalThreadID)
	req.Title = sanitizeNullBytes(strings.TrimSpace(req.Title))
	if req.SourceID == "" || len(req.SourceID) > 128 {
		writeError(w, http.StatusBadRequest, "source_id is required and must be at most 128 characters")
		return false
	}
	if req.LocalThreadID == "" || len(req.LocalThreadID) > 512 {
		writeError(w, http.StatusBadRequest, "local_thread_id is required and must be at most 512 characters")
		return false
	}
	if len(req.Title) > 500 {
		writeError(w, http.StatusBadRequest, "title must be at most 500 characters")
		return false
	}
	if len(req.Messages) > localCodexMaxMessages {
		writeError(w, http.StatusBadRequest, "too many local Codex messages")
		return false
	}
	for i := range req.Messages {
		message := &req.Messages[i]
		if message.Role != "user" && message.Role != "assistant" && message.Role != "progress" {
			writeError(w, http.StatusBadRequest, "message role must be user, assistant or progress")
			return false
		}
		message.Text = sanitizeNullBytes(message.Text)
		if len(message.Text) > localCodexMaxTextBytes {
			writeError(w, http.StatusBadRequest, "local Codex message is too large")
			return false
		}
	}
	return true
}

func (h *Handler) validateLocalCodexProject(w http.ResponseWriter, r *http.Request, workspaceID string, projectID *string) bool {
	if projectID == nil || strings.TrimSpace(*projectID) == "" {
		return true
	}
	parsed, ok := parseUUIDOrBadRequest(w, strings.TrimSpace(*projectID), "project_id")
	if !ok {
		return false
	}
	project, err := h.Queries.GetProjectInWorkspace(r.Context(), db.GetProjectInWorkspaceParams{
		ID: parsed, WorkspaceID: parseUUID(workspaceID),
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, "project_id must reference a project in this workspace")
		return false
	}
	return h.requireProjectVisible(w, r, workspaceID, project.ID, http.StatusBadRequest, "project_id must reference a visible project")
}

// SyncLocalCodexThread stores a read-only copy of one local Codex transcript.
// The local reader remains the source of truth on the originating computer.
func (h *Handler) SyncLocalCodexThread(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, localCodexSyncBodyLimit)
	var req localCodexSyncRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if !validateLocalCodexSyncRequest(w, &req) {
		return
	}
	userID, workspaceID, workspaceUUID, ok := h.localCodexWorkspace(w, r)
	if !ok {
		return
	}
	if !h.validateLocalCodexProject(w, r, workspaceID, req.ProjectID) {
		return
	}
	userUUID := parseUUID(userID)

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start local Codex sync")
		return
	}
	defer tx.Rollback(r.Context())

	var projectValue any
	if req.ProjectID != nil && strings.TrimSpace(*req.ProjectID) != "" {
		projectValue = parseUUID(strings.TrimSpace(*req.ProjectID))
	}
	var localProjectValue any
	if req.LocalProjectID != nil && strings.TrimSpace(*req.LocalProjectID) != "" {
		localProjectValue = sanitizeNullBytes(strings.TrimSpace(*req.LocalProjectID))
	}
	var modelValue any
	if req.Model != nil && strings.TrimSpace(*req.Model) != "" {
		modelValue = sanitizeNullBytes(strings.TrimSpace(*req.Model))
	}
	var branchValue any
	if req.Branch != nil && strings.TrimSpace(*req.Branch) != "" {
		branchValue = sanitizeNullBytes(strings.TrimSpace(*req.Branch))
	}
	var updatedValue any
	if req.Updated != nil {
		updatedValue = *req.Updated
	}

	var threadID pgtype.UUID
	err = tx.QueryRow(r.Context(), `
		INSERT INTO local_codex_thread (
			workspace_id, user_id, source_id, local_thread_id, local_project_id,
			project_id, title, model, git_branch, local_updated_at_ms, archived,
			created_at, updated_at, synced_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), now(), now())
		ON CONFLICT (workspace_id, user_id, source_id, local_thread_id) DO UPDATE SET
			local_project_id = EXCLUDED.local_project_id,
			project_id = EXCLUDED.project_id,
			title = EXCLUDED.title,
			model = EXCLUDED.model,
			git_branch = EXCLUDED.git_branch,
			local_updated_at_ms = EXCLUDED.local_updated_at_ms,
			archived = EXCLUDED.archived,
			updated_at = now(),
			synced_at = now()
		RETURNING id
	`, workspaceUUID, userUUID, req.SourceID, req.LocalThreadID, localProjectValue, projectValue,
		req.Title, modelValue, branchValue, updatedValue, req.Archived).Scan(&threadID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save local Codex session")
		return
	}
	if _, err = tx.Exec(r.Context(), `DELETE FROM local_codex_message WHERE thread_id = $1`, threadID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to replace local Codex messages")
		return
	}
	for _, message := range req.Messages {
		var timeValue any
		if message.Time != nil {
			timeValue = *message.Time
		}
		if _, err = tx.Exec(r.Context(), `
			INSERT INTO local_codex_message (thread_id, ordinal, role, content, local_created_at_ms)
			VALUES ($1, $2, $3, $4, $5)
		`, threadID, message.Ordinal, message.Role, message.Text, timeValue); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to save local Codex messages")
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit local Codex sync")
		return
	}

	row, err := scanLocalCodexThread(h.DB.QueryRow(r.Context(), `
		SELECT `+localCodexThreadSelect+` FROM local_codex_thread WHERE id = $1
	`, threadID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read synced local Codex session")
		return
	}
	response := localCodexThreadResponseFromRow(row)
	response.Messages = make([]localCodexMessageResponse, 0, len(req.Messages))
	for _, message := range req.Messages {
		response.Messages = append(response.Messages, localCodexMessageResponse{
			Ordinal: message.Ordinal, Role: message.Role, Text: message.Text, Time: message.Time,
		})
	}
	writeJSON(w, http.StatusOK, response)
}

// ListLocalCodexThreads returns the current user's synced sessions in the active workspace.
func (h *Handler) ListLocalCodexThreads(w http.ResponseWriter, r *http.Request) {
	userID, _, workspaceUUID, ok := h.localCodexWorkspace(w, r)
	if !ok {
		return
	}
	rows, err := h.DB.Query(r.Context(), `
		SELECT `+localCodexThreadSelect+`
		FROM local_codex_thread
		WHERE workspace_id = $1 AND user_id = $2
		ORDER BY COALESCE(local_updated_at_ms, 0) DESC, updated_at DESC, id
	`, workspaceUUID, parseUUID(userID))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list local Codex sessions")
		return
	}
	defer rows.Close()
	threads := make([]localCodexThreadResponse, 0)
	for rows.Next() {
		var row localCodexThreadRow
		if err := rows.Scan(&row.ID, &row.SourceID, &row.LocalThreadID, &row.LocalProjectID, &row.ProjectID, &row.Title, &row.Updated, &row.Archived, &row.Model, &row.Branch); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read local Codex sessions")
			return
		}
		threads = append(threads, localCodexThreadResponseFromRow(row))
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read local Codex sessions")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"threads": threads, "total": len(threads)})
}

// GetLocalCodexThread returns one synced transcript owned by the current user.
func (h *Handler) GetLocalCodexThread(w http.ResponseWriter, r *http.Request) {
	userID, _, workspaceUUID, ok := h.localCodexWorkspace(w, r)
	if !ok {
		return
	}
	threadID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	row, err := scanLocalCodexThread(h.DB.QueryRow(r.Context(), `
		SELECT `+localCodexThreadSelect+`
		FROM local_codex_thread
		WHERE id = $1 AND workspace_id = $2 AND user_id = $3
	`, threadID, workspaceUUID, parseUUID(userID)))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "local Codex session not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read local Codex session")
		return
	}
	rows, err := h.DB.Query(r.Context(), `
		SELECT ordinal, role, content, local_created_at_ms
		FROM local_codex_message
		WHERE thread_id = $1
		ORDER BY ordinal
	`, threadID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read local Codex messages")
		return
	}
	defer rows.Close()
	response := localCodexThreadResponseFromRow(row)
	response.Messages = make([]localCodexMessageResponse, 0)
	for rows.Next() {
		var message localCodexMessageResponse
		var timeValue pgtype.Int8
		if err := rows.Scan(&message.Ordinal, &message.Role, &message.Text, &timeValue); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read local Codex messages")
			return
		}
		message.Time = localCodexNullableInt64(timeValue)
		response.Messages = append(response.Messages, message)
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read local Codex messages")
		return
	}
	writeJSON(w, http.StatusOK, response)
}
