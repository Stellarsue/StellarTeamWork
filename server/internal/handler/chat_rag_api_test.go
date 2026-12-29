package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/multica-ai/multica/server/internal/rag"
)

type recordingChatRAGRetriever struct {
	request rag.RetrievalRequest
}

func (r *recordingChatRAGRetriever) Retrieve(_ context.Context, request rag.RetrievalRequest) (rag.RetrievalContext, error) {
	r.request = request
	return rag.RetrievalContext{Query: request.Query, ScopeKeys: resolutionKeys(request.Scopes), PolicyRevision: request.PolicyRevision, Status: "no_hits"}, nil
}

func resolutionKeys(scopes []rag.Scope) []string {
	keys := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		keys = append(keys, scope.Key())
	}
	return keys
}

func TestDebugChatRAGUsesServerDerivedSessionScopes(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	agentID := createHandlerTestAgent(t, "ChatRAGDebugAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)
	retriever := &recordingChatRAGRetriever{}
	previous := testHandler.RAGRetriever
	testHandler.RAGRetriever = retriever
	t.Cleanup(func() { testHandler.RAGRetriever = previous })

	// A caller-supplied project_id is intentionally ignored. The request is
	// authorized against the session row and only its server-derived session
	// scope reaches the retriever.
	req := newRequest("POST", "/api/chat/sessions/"+sessionID+"/rag/debug", map[string]any{
		"query":      "release notes",
		"top_k":      99,
		"max_tokens": 50000,
		"project_id": "00000000-0000-0000-0000-000000000001",
		"scope_ids":  []string{"00000000-0000-0000-0000-000000000002"},
	})
	req = withURLParam(req, "sessionId", sessionID)
	req = withChatTestWorkspaceCtx(t, req)
	w := httptest.NewRecorder()
	testHandler.DebugChatRAG(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("DebugChatRAG: status = %d, body = %s", w.Code, w.Body.String())
	}
	var response rag.RetrievalContext
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if retriever.request.Query != "release notes" {
		t.Fatalf("query = %q, want release notes", retriever.request.Query)
	}
	if retriever.request.TopK != 12 || retriever.request.MaxTokens != 10000 {
		t.Fatalf("limits = top_k=%d max_tokens=%d, want capped values", retriever.request.TopK, retriever.request.MaxTokens)
	}
	if len(retriever.request.Scopes) != 1 || retriever.request.Scopes[0].Kind != rag.ScopeSession || retriever.request.Scopes[0].SessionID != sessionID {
		t.Fatalf("retriever scopes = %#v, want only session %s", retriever.request.Scopes, sessionID)
	}
}

func TestCreateChatRAGSourceIndexesManualText(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	agentID := createHandlerTestAgent(t, "ChatRAGSourceAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)
	var sourceID string
	t.Cleanup(func() {
		if sourceID == "" {
			return
		}
		ctx := context.Background()
		_, _ = testPool.Exec(ctx, `DELETE FROM rag_scope_source WHERE source_id = $1`, sourceID)
		_, _ = testPool.Exec(ctx, `DELETE FROM rag_chunk WHERE source_id = $1`, sourceID)
		_, _ = testPool.Exec(ctx, `DELETE FROM rag_source WHERE id = $1`, sourceID)
		_, _ = testPool.Exec(ctx, `DELETE FROM rag_scope WHERE chat_session_id = $1`, sessionID)
	})
	req := newRequest("POST", "/api/chat/sessions/"+sessionID+"/rag/sources", map[string]any{
		"source_type": "text",
		"title":       "Release notes",
		"content":     "The release is ready for review.",
		"source_ref":  map[string]any{"origin": "handler-test"},
	})
	req = withURLParam(req, "sessionId", sessionID)
	req = withChatTestWorkspaceCtx(t, req)
	w := httptest.NewRecorder()
	testHandler.CreateChatRAGSource(w, req)
	if w.Code != http.StatusCreated {
		t.Fatalf("CreateChatRAGSource: status = %d, body = %s", w.Code, w.Body.String())
	}
	var source rag.SourceSummary
	if err := json.Unmarshal(w.Body.Bytes(), &source); err != nil {
		t.Fatalf("decode source response: %v", err)
	}
	sourceID = source.ID
	if source.SourceType != "text" || source.ChunkCount != 1 || source.Status != "indexed" {
		t.Fatalf("source = %#v", source)
	}
	var chunkCount int
	if err := testPool.QueryRow(context.Background(), `SELECT count(*) FROM rag_chunk WHERE source_id = $1`, sourceID).Scan(&chunkCount); err != nil {
		t.Fatalf("count source chunks: %v", err)
	}
	if chunkCount != 1 {
		t.Fatalf("chunk count = %d, want 1", chunkCount)
	}
	listReq := newRequest("GET", "/api/chat/sessions/"+sessionID+"/rag/sources", nil)
	listReq = withURLParam(listReq, "sessionId", sessionID)
	listReq = withChatTestWorkspaceCtx(t, listReq)
	listW := httptest.NewRecorder()
	testHandler.ListChatRAGSources(listW, listReq)
	if listW.Code != http.StatusOK {
		t.Fatalf("ListChatRAGSources: status = %d, body = %s", listW.Code, listW.Body.String())
	}
	var listed chatRAGSourcesResponse
	if err := json.Unmarshal(listW.Body.Bytes(), &listed); err != nil {
		t.Fatalf("decode source list response: %v", err)
	}
	if len(listed.Sources) != 1 || listed.Sources[0].ID != sourceID {
		t.Fatalf("listed sources = %#v, want source %s", listed.Sources, sourceID)
	}
}
