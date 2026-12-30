package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/multica-ai/multica/server/internal/rag"
)

// ragLibraryAccess derives the viewer scope for the workspace RAG inspector.
// It reuses the same hidden-project and creator rules the chat and project RAG
// endpoints apply, so listing never widens what retrieval would expose.
func (h *Handler) ragLibraryAccess(w http.ResponseWriter, r *http.Request, workspaceID string) (rag.LibraryAccess, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return rag.LibraryAccess{}, false
	}
	hidden, err := h.hiddenProjects(r, workspaceID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to resolve rag access")
		return rag.LibraryAccess{}, false
	}
	hiddenIDs := hidden.IDs()
	ids := make([]string, 0, len(hiddenIDs))
	for _, id := range hiddenIDs {
		ids = append(ids, uuidToString(id))
	}
	return rag.LibraryAccess{ViewerID: userID, HiddenProjectIDs: ids}, true
}

// GetWorkspaceRAGLibrary lists the RAG scopes, sources and retrieval runs in
// the workspace that the requesting owner/admin may inspect.
func (h *Handler) GetWorkspaceRAGLibrary(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	workspaceID := workspaceIDFromURL(r, "id")
	access, ok := h.ragLibraryAccess(w, r, workspaceID)
	if !ok {
		return
	}
	snapshot, err := rag.ListLibrary(r.Context(), h.DB, workspaceID, access, 0)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load rag library")
		return
	}
	writeJSON(w, http.StatusOK, snapshot)
}

// GetWorkspaceRAGScope returns one visible scope with its sources and runs.
func (h *Handler) GetWorkspaceRAGScope(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	workspaceID := workspaceIDFromURL(r, "id")
	scopeID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "scopeId"), "scope id")
	if !ok {
		return
	}
	access, ok := h.ragLibraryAccess(w, r, workspaceID)
	if !ok {
		return
	}
	detail, err := rag.GetScopeDetail(r.Context(), h.DB, workspaceID, uuidToString(scopeID), access)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag scope not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load rag scope")
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

// GetWorkspaceRAGSource returns one visible source and its stored chunks.
func (h *Handler) GetWorkspaceRAGSource(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	workspaceID := workspaceIDFromURL(r, "id")
	sourceID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "sourceId"), "source id")
	if !ok {
		return
	}
	access, ok := h.ragLibraryAccess(w, r, workspaceID)
	if !ok {
		return
	}
	detail, err := rag.GetSourceDetail(r.Context(), h.DB, workspaceID, uuidToString(sourceID), access)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag source not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load rag source")
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

// GetWorkspaceRAGRun replays the hits recorded by one retrieval run.
func (h *Handler) GetWorkspaceRAGRun(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	workspaceID := workspaceIDFromURL(r, "id")
	runID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "runId"), "retrieval run id")
	if !ok {
		return
	}
	access, ok := h.ragLibraryAccess(w, r, workspaceID)
	if !ok {
		return
	}
	detail, err := rag.GetRetrievalRunDetail(r.Context(), h.DB, workspaceID, uuidToString(runID), access)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag retrieval run not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load rag retrieval run")
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

// DebugWorkspaceRAGScope runs the workspace retriever against one stored
// scope. A chat session scope mirrors a real chat claim: the server derives
// the session's visible project and folder scopes as well. Project and folder
// scopes retrieve exactly their own range.
func (h *Handler) DebugWorkspaceRAGScope(w http.ResponseWriter, r *http.Request) {
	if !h.requireChatRAGDB(w) {
		return
	}
	workspaceID := workspaceIDFromURL(r, "id")
	scopeID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "scopeId"), "scope id")
	if !ok {
		return
	}
	access, ok := h.ragLibraryAccess(w, r, workspaceID)
	if !ok {
		return
	}
	var req chatRAGDebugRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if h.RAGRetriever == nil {
		writeJSON(w, http.StatusOK, rag.RetrievalContext{Status: "disabled", PolicyRevision: chatRAGPolicyRevision})
		return
	}
	view, err := rag.GetScopeView(r.Context(), h.DB, workspaceID, uuidToString(scopeID), access)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rag scope not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load rag scope")
		return
	}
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
	scopes := []rag.Scope{view.RetrievalScope()}
	if view.Kind == rag.ScopeSession {
		session, ok := h.gatePublicChatSessionForUser(w, r, access.ViewerID, workspaceID, view.SessionID)
		if !ok {
			return
		}
		resolution, ok := h.chatRAGResolution(w, r, session)
		if !ok {
			return
		}
		scopes = resolution.Scopes
	}
	result, err := h.RAGRetriever.Retrieve(r.Context(), rag.RetrievalRequest{
		Query: req.Query, Scopes: scopes, TopK: req.TopK, MaxTokens: req.MaxTokens,
		PolicyRevision: chatRAGPolicyRevision,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "rag retrieval failed")
		return
	}
	writeJSON(w, http.StatusOK, result)
}
