package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/rag"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ChatRAGScopeUpdateRequest deliberately accepts a logical kind rather than a
// database id. The handler maps the kind to the server-derived session
// resolution, so a caller cannot smuggle another project's scope id.
type ChatRAGScopeUpdateRequest struct {
	Kind     string          `json:"kind"`
	Enabled  *bool           `json:"enabled"`
	Settings json.RawMessage `json:"settings"`
}

type ChatRAGSourceRequest struct {
	SourceType     string          `json:"source_type"`
	Title          string          `json:"title"`
	Content        string          `json:"content"`
	SourceRevision string          `json:"source_revision"`
	SourceRef      json.RawMessage `json:"source_ref"`
}

type chatRAGScopesResponse struct {
	Scopes []rag.ScopeState `json:"scopes"`
}

type chatRAGSourcesResponse struct {
	Sources []rag.SourceSummary `json:"sources"`
}

func writeChatRAGSourceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, rag.ErrUnsupportedManualSourceType), errors.Is(err, rag.ErrInvalidSourceReference),
		errors.Is(err, rag.ErrMissingSourceType), errors.Is(err, rag.ErrMissingSourceContent),
		errors.Is(err, rag.ErrInvalidChunkConfig), strings.Contains(err.Error(), "scope workspace mismatch"):
		writeError(w, http.StatusBadRequest, err.Error())
	case strings.Contains(err.Error(), "indexer is unavailable"):
		writeError(w, http.StatusServiceUnavailable, "rag source indexing is unavailable")
	default:
		writeError(w, http.StatusInternalServerError, "failed to index rag source")
	}
}

// chatRAGResolution applies the same visibility rules as retrieval. A hidden
// project is omitted from the allow-list instead of causing a visible session
// to disappear. A folder is included only when it still belongs to the
// session creator in this workspace.
func (h *Handler) chatRAGResolution(w http.ResponseWriter, r *http.Request, session db.ChatSession) (rag.Resolution, bool) {
	projectVisible := true
	if session.ProjectID.Valid {
		hidden, err := h.hiddenProjects(r, uuidToString(session.WorkspaceID))
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to resolve project access")
			return rag.Resolution{}, false
		}
		projectVisible = hidden.CanSeeProject(session.ProjectID)
	}
	folderVisible := false
	if session.ChatFolderID.Valid {
		_, err := h.Queries.GetChatFolderForUser(r.Context(), db.GetChatFolderForUserParams{
			ID: session.ChatFolderID, WorkspaceID: session.WorkspaceID, CreatorID: session.CreatorID,
		})
		folderVisible = err == nil
	}
	resolution, err := rag.ResolveScopes(rag.SessionContext{
		WorkspaceID:    uuidToString(session.WorkspaceID),
		SessionID:      uuidToString(session.ID),
		CreatorID:      uuidToString(session.CreatorID),
		ProjectID:      uuidToString(session.ProjectID),
		FolderID:       uuidToString(session.ChatFolderID),
		ProjectVisible: projectVisible,
		FolderVisible:  folderVisible,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to resolve rag scopes")
		return rag.Resolution{}, false
	}
	return resolution, true
}

func (h *Handler) requireChatRAGDB(w http.ResponseWriter) bool {
	if h == nil || h.DB == nil {
		writeError(w, http.StatusServiceUnavailable, "rag storage is unavailable")
		return false
	}
	return true
}

func (h *Handler) loadChatRAGSession(w http.ResponseWriter, r *http.Request) (db.ChatSession, rag.Resolution, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return db.ChatSession{}, rag.Resolution{}, false
	}
	workspaceID := ctxWorkspaceID(r.Context())
	session, ok := h.gatePublicChatSessionForUser(w, r, userID, workspaceID, chi.URLParam(r, "sessionId"))
	if !ok {
		return db.ChatSession{}, rag.Resolution{}, false
	}
	resolution, ok := h.chatRAGResolution(w, r, session)
	return session, resolution, ok
}

func (h *Handler) ListChatRAGScopes(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	_, resolution, ok := h.loadChatRAGSession(w, r)
	if !ok {
		return
	}
	states, err := rag.ListScopeStates(r.Context(), h.DB, ctxWorkspaceID(r.Context()), resolution.Scopes)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load rag scopes")
		return
	}
	writeJSON(w, http.StatusOK, chatRAGScopesResponse{Scopes: states})
}

func (h *Handler) UpdateChatRAGScope(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	_, resolution, ok := h.loadChatRAGSession(w, r)
	if !ok {
		return
	}
	var req ChatRAGScopeUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	kind := rag.ScopeKind(strings.TrimSpace(req.Kind))
	if kind == "" {
		kind = rag.ScopeSession
	}
	var target *rag.Scope
	for i := range resolution.Scopes {
		if resolution.Scopes[i].Kind == kind {
			scope := resolution.Scopes[i]
			target = &scope
			break
		}
	}
	if target == nil {
		writeError(w, http.StatusNotFound, "rag scope not found")
		return
	}
	id, err := rag.EnsureScope(r.Context(), h.DB, *target)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to materialize rag scope")
		return
	}
	if len(req.Settings) > 0 && !json.Valid(req.Settings) {
		writeError(w, http.StatusBadRequest, "settings must be valid JSON")
		return
	}
	state, err := rag.UpdateScope(r.Context(), h.DB, ctxWorkspaceID(r.Context()), id, req.Enabled, req.Settings)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag scope not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to update rag scope")
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) ListChatRAGSources(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	_, resolution, ok := h.loadChatRAGSession(w, r)
	if !ok {
		return
	}
	sources, err := rag.ListSources(r.Context(), h.DB, ctxWorkspaceID(r.Context()), resolution.Scopes)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list rag sources")
		return
	}
	writeJSON(w, http.StatusOK, chatRAGSourcesResponse{Sources: sources})
}

func (h *Handler) CreateChatRAGSource(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	_, resolution, ok := h.loadChatRAGSession(w, r)
	if !ok {
		return
	}
	var req ChatRAGSourceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if h.TxStarter == nil {
		writeError(w, http.StatusServiceUnavailable, "rag storage is unavailable")
		return
	}
	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start rag transaction")
		return
	}
	defer tx.Rollback(r.Context())
	source, err := rag.IndexManualSource(r.Context(), tx, ctxWorkspaceID(r.Context()), resolution.Scopes, req.SourceType, req.Title, req.Content, req.SourceRevision, req.SourceRef)
	if err != nil {
		writeChatRAGSourceError(w, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit rag source")
		return
	}
	writeJSON(w, http.StatusCreated, source)
}

func (h *Handler) createRAGSourceForScope(w http.ResponseWriter, r *http.Request, scope rag.Scope) {
	if !h.requireChatRAGDB(w) {
		return
	}
	var req ChatRAGSourceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if h.TxStarter == nil {
		writeError(w, http.StatusServiceUnavailable, "rag storage is unavailable")
		return
	}
	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start rag transaction")
		return
	}
	defer tx.Rollback(r.Context())
	source, err := rag.IndexManualSource(r.Context(), tx, scope.WorkspaceID, []rag.Scope{scope}, req.SourceType, req.Title, req.Content, req.SourceRevision, req.SourceRef)
	if err != nil {
		writeChatRAGSourceError(w, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit rag source")
		return
	}
	writeJSON(w, http.StatusCreated, source)
}

func (h *Handler) CreateProjectRAGSource(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.projectRAGScope(w, r)
	if ok {
		h.createRAGSourceForScope(w, r, scope)
	}
}

func (h *Handler) CreateChatFolderRAGSource(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.folderRAGScope(w, r)
	if ok {
		h.createRAGSourceForScope(w, r, scope)
	}
}

type chatRAGDebugRequest struct {
	SessionID string `json:"session_id"`
	Query     string `json:"query"`
	TopK      int    `json:"top_k"`
	MaxTokens int    `json:"max_tokens"`
}

func (h *Handler) DebugChatRAG(w http.ResponseWriter, r *http.Request) {
	session, resolution, ok := h.loadChatRAGSession(w, r)
	if !ok {
		return
	}
	if h.RAGRetriever == nil {
		writeJSON(w, http.StatusOK, rag.RetrievalContext{Status: "disabled", PolicyRevision: chatRAGPolicyRevision})
		return
	}
	var req chatRAGDebugRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	h.debugChatRAGWithResolution(w, r, session, resolution, req)
}

func (h *Handler) DebugWorkspaceRAG(w http.ResponseWriter, r *http.Request) {
	var req chatRAGDebugRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.SessionID) == "" {
		writeError(w, http.StatusBadRequest, "session_id is required")
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	session, ok := h.gatePublicChatSessionForUser(w, r, userID, workspaceIDFromURL(r, "id"), req.SessionID)
	if !ok {
		return
	}
	resolution, ok := h.chatRAGResolution(w, r, session)
	if !ok {
		return
	}
	if h.RAGRetriever == nil {
		writeJSON(w, http.StatusOK, rag.RetrievalContext{Status: "disabled", PolicyRevision: chatRAGPolicyRevision})
		return
	}
	h.debugChatRAGWithResolution(w, r, session, resolution, req)
}

func (h *Handler) debugChatRAGWithResolution(w http.ResponseWriter, r *http.Request, session db.ChatSession, resolution rag.Resolution, req chatRAGDebugRequest) {
	if strings.TrimSpace(req.Query) == "" {
		writeError(w, http.StatusBadRequest, "query is required")
		return
	}
	if req.TopK > 12 {
		req.TopK = 12
	}
	if req.MaxTokens > 10000 {
		req.MaxTokens = 10000
	}
	result, err := h.RAGRetriever.Retrieve(r.Context(), rag.RetrievalRequest{
		Query: req.Query, Scopes: resolution.Scopes, TopK: req.TopK, MaxTokens: req.MaxTokens,
		PolicyRevision: chatRAGPolicyRevision,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "rag retrieval failed")
		return
	}
	_ = session
	writeJSON(w, http.StatusOK, result)
}

func (h *Handler) projectRAGScope(w http.ResponseWriter, r *http.Request) (rag.Scope, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return rag.Scope{}, false
	}
	workspaceID := ctxWorkspaceID(r.Context())
	projectID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "project id")
	if !ok {
		return rag.Scope{}, false
	}
	if !h.requireProjectVisible(w, r, workspaceID, projectID, http.StatusNotFound, "project not found") {
		return rag.Scope{}, false
	}
	return rag.Scope{Kind: rag.ScopeProject, WorkspaceID: workspaceID, ProjectID: uuidToString(projectID), OwnerID: userID}, true
}

func (h *Handler) folderRAGScope(w http.ResponseWriter, r *http.Request) (rag.Scope, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return rag.Scope{}, false
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if !h.requireChatOwnerAccess(w, r, userID, workspaceID) {
		return rag.Scope{}, false
	}
	folderID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "folderId"), "chat folder id")
	if !ok {
		return rag.Scope{}, false
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return rag.Scope{}, false
	}
	creatorUUID, ok := parseUUIDOrBadRequest(w, userID, "creator id")
	if !ok {
		return rag.Scope{}, false
	}
	if _, err := h.Queries.GetChatFolderForUser(r.Context(), db.GetChatFolderForUserParams{ID: folderID, WorkspaceID: workspaceUUID, CreatorID: creatorUUID}); err != nil {
		writeError(w, http.StatusNotFound, "chat folder not found")
		return rag.Scope{}, false
	}
	projectID := ""
	if rawProjectID := strings.TrimSpace(r.URL.Query().Get("project_id")); rawProjectID != "" {
		projectUUID, ok := parseUUIDOrBadRequest(w, rawProjectID, "project id")
		if !ok || !h.requireProjectVisible(w, r, workspaceID, projectUUID, http.StatusNotFound, "project not found") {
			return rag.Scope{}, false
		}
		projectID = uuidToString(projectUUID)
	}
	return rag.Scope{Kind: rag.ScopeFolder, WorkspaceID: workspaceID, ProjectID: projectID, FolderID: uuidToString(folderID), OwnerID: userID}, true
}

func (h *Handler) getRAGSubjectScope(w http.ResponseWriter, r *http.Request, scope rag.Scope) {
	if !h.requireChatRAGDB(w) {
		return
	}
	states, err := rag.ListScopeStates(r.Context(), h.DB, scope.WorkspaceID, []rag.Scope{scope})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load rag scope")
		return
	}
	if len(states) == 0 {
		writeError(w, http.StatusNotFound, "rag scope not found")
		return
	}
	writeJSON(w, http.StatusOK, states[0])
}

func (h *Handler) listRAGSubjectSources(w http.ResponseWriter, r *http.Request, scope rag.Scope) {
	if !h.requireChatRAGDB(w) {
		return
	}
	sources, err := rag.ListSources(r.Context(), h.DB, scope.WorkspaceID, []rag.Scope{scope})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list rag sources")
		return
	}
	writeJSON(w, http.StatusOK, chatRAGSourcesResponse{Sources: sources})
}

func (h *Handler) updateRAGSubjectScope(w http.ResponseWriter, r *http.Request, scope rag.Scope) {
	if !h.requireChatRAGDB(w) {
		return
	}
	var req ChatRAGScopeUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Kind != "" && rag.ScopeKind(req.Kind) != scope.Kind {
		writeError(w, http.StatusBadRequest, "scope kind does not match route")
		return
	}
	if len(req.Settings) > 0 && !json.Valid(req.Settings) {
		writeError(w, http.StatusBadRequest, "settings must be valid JSON")
		return
	}
	id, err := rag.EnsureScope(r.Context(), h.DB, scope)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to materialize rag scope")
		return
	}
	state, err := rag.UpdateScope(r.Context(), h.DB, scope.WorkspaceID, id, req.Enabled, req.Settings)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag scope not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to update rag scope")
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) GetProjectRAG(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.projectRAGScope(w, r)
	if ok {
		h.getRAGSubjectScope(w, r, scope)
	}
}

func (h *Handler) UpdateProjectRAG(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.projectRAGScope(w, r)
	if ok {
		h.updateRAGSubjectScope(w, r, scope)
	}
}

func (h *Handler) ListProjectRAGSources(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.projectRAGScope(w, r)
	if ok {
		h.listRAGSubjectSources(w, r, scope)
	}
}

func (h *Handler) GetChatFolderRAG(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.folderRAGScope(w, r)
	if ok {
		h.getRAGSubjectScope(w, r, scope)
	}
}

func (h *Handler) UpdateChatFolderRAG(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.folderRAGScope(w, r)
	if ok {
		h.updateRAGSubjectScope(w, r, scope)
	}
}

func (h *Handler) ListChatFolderRAGSources(w http.ResponseWriter, r *http.Request) {
	scope, ok := h.folderRAGScope(w, r)
	if ok {
		h.listRAGSubjectSources(w, r, scope)
	}
}
