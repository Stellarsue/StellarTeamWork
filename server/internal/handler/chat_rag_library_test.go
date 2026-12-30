package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/multica-ai/multica/server/internal/rag"
	"github.com/multica-ai/multica/server/internal/testutil"
)

func cleanupChatRAGFixture(t *testing.T, workspaceID, sourceID, scopeID, sessionID string) {
	t.Helper()
	t.Cleanup(func() {
		ctx := context.Background()
		if sessionID != "" {
			_, _ = testPool.Exec(ctx, `DELETE FROM rag_retrieval_run WHERE workspace_id = $1 AND chat_session_id = $2::uuid`, workspaceID, sessionID)
		}
		if scopeID != "" {
			_, _ = testPool.Exec(ctx, `DELETE FROM rag_scope_source WHERE workspace_id = $1 AND scope_id = $2::uuid`, workspaceID, scopeID)
			_, _ = testPool.Exec(ctx, `DELETE FROM rag_scope WHERE workspace_id = $1 AND id = $2::uuid`, workspaceID, scopeID)
		}
		if sourceID != "" {
			_, _ = testPool.Exec(ctx, `DELETE FROM rag_chunk WHERE workspace_id = $1 AND source_id = $2::uuid`, workspaceID, sourceID)
			_, _ = testPool.Exec(ctx, `DELETE FROM rag_source WHERE workspace_id = $1 AND id = $2::uuid`, workspaceID, sourceID)
		}
	})
}

func seedChatRAGSessionScope(t *testing.T, label string) (sessionID, scopeID, sourceID string) {
	t.Helper()
	ctx := context.Background()
	agentID := createHandlerTestAgent(t, label+"Agent", []byte("[]"))
	sessionID = dbfx.ChatSession(t, agentID, testutil.Cols{"title": "Library session"})
	if _, err := testPool.Exec(ctx, `
		INSERT INTO chat_message (chat_session_id, role, content)
		VALUES ($1::uuid, 'user', $2)`, sessionID, "library transcript needle"); err != nil {
		t.Fatalf("seed chat message: %v", err)
	}
	scope := rag.Scope{
		Kind:        rag.ScopeSession,
		WorkspaceID: testWorkspaceID,
		SessionID:   sessionID,
		OwnerID:     testUserID,
	}
	var err error
	scopeID, err = rag.EnsureScope(ctx, testPool, scope)
	if err != nil {
		t.Fatalf("ensure rag scope: %v", err)
	}
	source, err := rag.IndexManualSource(ctx, testPool, testWorkspaceID, []rag.Scope{scope},
		"text", "Library note", "manual library needle content", "library-test-v1", nil)
	if err != nil {
		t.Fatalf("index manual source: %v", err)
	}
	sourceID = source.ID
	cleanupChatRAGFixture(t, testWorkspaceID, sourceID, scopeID, sessionID)
	return sessionID, scopeID, sourceID
}

func TestWorkspaceRAGLibraryListsExistingData(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ctx := context.Background()
	sessionID, scopeID, sourceID := seedChatRAGSessionScope(t, "ChatRAGLibrary")
	scope := rag.Scope{
		Kind:        rag.ScopeSession,
		WorkspaceID: testWorkspaceID,
		SessionID:   sessionID,
		OwnerID:     testUserID,
	}
	retrieved, err := rag.NewSQLRetriever(testPool).Retrieve(ctx, rag.RetrievalRequest{
		Query: "needle", Scopes: []rag.Scope{scope}, TopK: 5, MaxTokens: 1000, PolicyRevision: "fts-v1",
	})
	if err != nil || len(retrieved.Hits) == 0 {
		t.Fatalf("seed retrieval = %#v, error = %v", retrieved, err)
	}

	req := newRequest("GET", "/api/workspaces/"+testWorkspaceID+"/rag/library", nil)
	req = withChatTestWorkspaceCtx(t, req)
	w := httptest.NewRecorder()
	testHandler.GetWorkspaceRAGLibrary(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("GetWorkspaceRAGLibrary: status = %d, body = %s", w.Code, w.Body.String())
	}
	var snapshot rag.LibrarySnapshot
	if err := json.Unmarshal(w.Body.Bytes(), &snapshot); err != nil {
		t.Fatalf("decode library: %v", err)
	}
	if snapshot.Stats.ScopeCount < 1 || snapshot.Stats.SourceCount < 1 || snapshot.Stats.ChunkCount < 1 {
		t.Fatalf("library stats = %#v, want seeded counts", snapshot.Stats)
	}
	if snapshot.Stats.TranscriptMessageCount < 1 || snapshot.Stats.RetrievalRunCount < 1 {
		t.Fatalf("library stats = %#v, want transcript and run counts", snapshot.Stats)
	}

	var foundScope *rag.ScopeView
	for i := range snapshot.Scopes {
		if snapshot.Scopes[i].ID == scopeID {
			foundScope = &snapshot.Scopes[i]
		}
	}
	if foundScope == nil {
		t.Fatalf("scope %s missing from library: %#v", scopeID, snapshot.Scopes)
	}
	if foundScope.SessionID != sessionID || foundScope.Label != "Library session" || !foundScope.Enabled {
		t.Fatalf("scope = %#v", foundScope)
	}
	if foundScope.SourceCount != 1 || foundScope.ChunkCount != 1 || foundScope.TranscriptMessageCount != 1 {
		t.Fatalf("scope counts = %#v", foundScope)
	}

	var foundSource *rag.SourceView
	for i := range snapshot.Sources {
		if snapshot.Sources[i].ID == sourceID {
			foundSource = &snapshot.Sources[i]
		}
	}
	if foundSource == nil || foundSource.Title != "Library note" || foundSource.ChunkCount != 1 {
		t.Fatalf("source missing or incomplete: %#v", foundSource)
	}
	if len(foundSource.ScopeKeys) != 1 || foundSource.ScopeKeys[0] != scope.Key() {
		t.Fatalf("source scope keys = %#v, want %q", foundSource.ScopeKeys, scope.Key())
	}

	var foundRun *rag.RetrievalRunSummary
	for i := range snapshot.Runs {
		if snapshot.Runs[i].ChatSessionID == sessionID {
			foundRun = &snapshot.Runs[i]
		}
	}
	if foundRun == nil || foundRun.Query != "needle" || foundRun.HitCount < 1 || foundRun.SessionTitle != "Library session" {
		t.Fatalf("run missing or incomplete: %#v", foundRun)
	}
}

func TestWorkspaceRAGScopeDetailAndDebug(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	sessionID, scopeID, sourceID := seedChatRAGSessionScope(t, "ChatRAGScopeDebug")
	scope := rag.Scope{
		Kind:        rag.ScopeSession,
		WorkspaceID: testWorkspaceID,
		SessionID:   sessionID,
		OwnerID:     testUserID,
	}

	detailReq := newRequest("GET", "/api/workspaces/"+testWorkspaceID+"/rag/scopes/"+scopeID, nil)
	detailReq = withURLParam(detailReq, "scopeId", scopeID)
	detailReq = withChatTestWorkspaceCtx(t, detailReq)
	detailW := httptest.NewRecorder()
	testHandler.GetWorkspaceRAGScope(detailW, detailReq)
	if detailW.Code != http.StatusOK {
		t.Fatalf("GetWorkspaceRAGScope: status = %d, body = %s", detailW.Code, detailW.Body.String())
	}
	var detail rag.ScopeDetail
	if err := json.Unmarshal(detailW.Body.Bytes(), &detail); err != nil {
		t.Fatalf("decode scope detail: %v", err)
	}
	if detail.Scope.ID != scopeID || len(detail.Sources) != 1 || detail.Sources[0].ID != sourceID {
		t.Fatalf("scope detail = %#v", detail)
	}

	debugReq := newRequest("POST", "/api/workspaces/"+testWorkspaceID+"/rag/scopes/"+scopeID+"/debug", map[string]any{
		"query": "needle", "top_k": 3, "max_tokens": 500,
	})
	debugReq = withURLParam(debugReq, "scopeId", scopeID)
	debugReq = withChatTestWorkspaceCtx(t, debugReq)
	debugW := httptest.NewRecorder()
	testHandler.DebugWorkspaceRAGScope(debugW, debugReq)
	if debugW.Code != http.StatusOK {
		t.Fatalf("DebugWorkspaceRAGScope: status = %d, body = %s", debugW.Code, debugW.Body.String())
	}
	var result rag.RetrievalContext
	if err := json.Unmarshal(debugW.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode debug result: %v", err)
	}
	if result.Status != "ok" || len(result.Hits) == 0 {
		t.Fatalf("debug result = %#v", result)
	}
	if len(result.ScopeKeys) != 1 || result.ScopeKeys[0] != scope.Key() {
		t.Fatalf("debug scope keys = %#v, want %q", result.ScopeKeys, scope.Key())
	}
	if result.Hits[0].Citation.SourceID != sourceID {
		t.Fatalf("first hit = %#v, want source %s", result.Hits[0], sourceID)
	}
}

func TestWorkspaceRAGLibraryHidesInvisibleScopes(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ctx := context.Background()
	_, sessionScopeID, sourceID := seedChatRAGSessionScope(t, "ChatRAGVisibility")
	// The source was created above; clean it up with the session scope rather
	// than leaving it attached to a hidden project scope test.
	_ = sourceID

	projectID := dbfx.Project(t, "Hidden RAG project", testutil.Cols{"visibility": "private"})
	projectScope := rag.Scope{
		Kind:        rag.ScopeProject,
		WorkspaceID: testWorkspaceID,
		ProjectID:   projectID,
		OwnerID:     testUserID,
	}
	projectScopeID, err := rag.EnsureScope(ctx, testPool, projectScope)
	if err != nil {
		t.Fatalf("ensure project scope: %v", err)
	}
	cleanupChatRAGFixture(t, testWorkspaceID, "", projectScopeID, "")
	if _, err := rag.IndexManualSource(ctx, testPool, testWorkspaceID, []rag.Scope{projectScope},
		"text", "Hidden note", "hidden project content", "library-hidden-test", nil); err != nil {
		t.Fatalf("index hidden source: %v", err)
	}
	// The hidden source is removed with the project scope's memberships.
	t.Cleanup(func() {
		_, _ = testPool.Exec(context.Background(), `
			DELETE FROM rag_chunk WHERE workspace_id = $1 AND source_id IN (
				SELECT source_id FROM rag_scope_source WHERE workspace_id = $1 AND scope_id = $2::uuid)`,
			testWorkspaceID, projectScopeID)
		_, _ = testPool.Exec(context.Background(), `
			DELETE FROM rag_source WHERE workspace_id = $1 AND id IN (
				SELECT source_id FROM rag_scope_source WHERE workspace_id = $1 AND scope_id = $2::uuid)`,
			testWorkspaceID, projectScopeID)
	})

	visible, err := rag.ListLibrary(ctx, testPool, testWorkspaceID, rag.LibraryAccess{
		ViewerID:         testUserID,
		HiddenProjectIDs: []string{projectID},
	}, 0)
	if err != nil {
		t.Fatalf("list library: %v", err)
	}
	if !containsRAGScope(visible.Scopes, sessionScopeID) {
		t.Fatalf("own session scope must remain visible: %#v", visible.Scopes)
	}
	if containsRAGScope(visible.Scopes, projectScopeID) {
		t.Fatalf("hidden project scope leaked into library: %#v", visible.Scopes)
	}
	for _, source := range visible.Sources {
		if source.Title == "Hidden note" {
			t.Fatalf("hidden project source leaked into library: %#v", source)
		}
	}

	other, err := rag.ListLibrary(ctx, testPool, testWorkspaceID, rag.LibraryAccess{
		ViewerID:         "00000000-0000-0000-0000-000000000001",
		HiddenProjectIDs: []string{projectID},
	}, 0)
	if err != nil {
		t.Fatalf("list library as another viewer: %v", err)
	}
	if containsRAGScope(other.Scopes, sessionScopeID) || containsRAGScope(other.Scopes, projectScopeID) {
		t.Fatalf("another viewer saw scopes they do not own: %#v", other.Scopes)
	}
}

func containsRAGScope(scopes []rag.ScopeView, id string) bool {
	for _, scope := range scopes {
		if scope.ID == id {
			return true
		}
	}
	return false
}
