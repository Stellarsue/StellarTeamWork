package handler

import (
	"context"
	"log/slog"
	"strings"

	"github.com/multica-ai/multica/server/internal/rag"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const (
	chatRAGPolicyRevision = "fts-v1"
	chatRAGTopK           = 8
	chatRAGMaxTokens      = 2400
)

// retrieveChatRAGContext is deliberately a best-effort enrichment. A failed
// index or search must not reject a user message or change chat task delivery.
// The retriever receives only the server-derived scope allow-list and the
// current task's message, never a client-provided project or folder selector.
func (h *Handler) retrieveChatRAGContext(ctx context.Context, session db.ChatSession, taskID string, projectVisible bool, query string) *rag.RetrievalContext {
	if h == nil || h.RAGRetriever == nil || strings.TrimSpace(query) == "" {
		return nil
	}

	resolution, err := rag.ResolveScopes(rag.SessionContext{
		WorkspaceID:    uuidToString(session.WorkspaceID),
		SessionID:      uuidToString(session.ID),
		CreatorID:      uuidToString(session.CreatorID),
		ProjectID:      uuidToString(session.ProjectID),
		FolderID:       uuidToString(session.ChatFolderID),
		ProjectVisible: projectVisible,
		// Chat folders are personal history containers in the current schema.
		// They are included only when the session carries a valid folder id.
		FolderVisible: session.ChatFolderID.Valid,
	})
	if err != nil {
		slog.Warn("chat rag scope resolution failed", "chat_session_id", uuidToString(session.ID), "error", err)
		return nil
	}

	retrieved, err := h.RAGRetriever.Retrieve(ctx, rag.RetrievalRequest{
		TaskID:         taskID,
		Query:          query,
		Scopes:         resolution.Scopes,
		TopK:           chatRAGTopK,
		MaxTokens:      chatRAGMaxTokens,
		PolicyRevision: chatRAGPolicyRevision,
	})
	if err != nil {
		slog.Warn("chat rag retrieval failed", "chat_session_id", uuidToString(session.ID), "error", err)
		return nil
	}
	if retrieved.Status != "ok" || len(retrieved.Hits) == 0 {
		return nil
	}
	return &retrieved
}
