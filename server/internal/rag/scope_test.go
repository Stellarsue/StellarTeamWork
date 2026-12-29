package rag

import (
	"context"
	"errors"
	"testing"
)

func TestResolveScopesIncludesSessionProjectAndProjectBoundFolder(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:     "ws-1",
		SessionID:       "session-1",
		CreatorID:       "user-1",
		ProjectID:       "project-a",
		FolderID:        "folder-a",
		FolderProjectID: "project-a",
		ProjectVisible:  true,
		FolderVisible:   true,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if len(got.Scopes) != 3 {
		t.Fatalf("scope count = %d, want 3", len(got.Scopes))
	}
	if got.Scopes[0].Kind != ScopeSession || got.Scopes[1].Kind != ScopeProject || got.Scopes[2].Kind != ScopeFolder {
		t.Fatalf("scope order = %#v", got.Scopes)
	}
	if got.Scopes[2].ProjectID != "project-a" {
		t.Fatalf("folder project = %q, want project-a", got.Scopes[2].ProjectID)
	}
	if got.Has(Scope{Kind: ScopeProject, WorkspaceID: "ws-1", ProjectID: "project-b"}) {
		t.Fatal("project-b must not be allowed")
	}
}

func TestResolveScopesOmitsInvisibleProjectAndFolder(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:    "ws-1",
		SessionID:      "session-1",
		CreatorID:      "user-1",
		ProjectID:      "project-a",
		FolderID:       "folder-a",
		ProjectVisible: false,
		FolderVisible:  false,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if len(got.Scopes) != 1 || got.Scopes[0].Kind != ScopeSession {
		t.Fatalf("scopes = %#v, want session only", got.Scopes)
	}
}

func TestResolveScopesAllowsUnboundPersonalFolderWithoutProject(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:   "ws-1",
		SessionID:     "session-1",
		CreatorID:     "user-1",
		FolderID:      "folder-a",
		FolderVisible: true,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if len(got.Scopes) != 2 || got.Scopes[1].ProjectID != "" {
		t.Fatalf("scopes = %#v, want session plus unbound folder", got.Scopes)
	}
}

func TestResolveScopesRejectsCrossProjectFolder(t *testing.T) {
	_, err := ResolveScopes(SessionContext{
		WorkspaceID:     "ws-1",
		SessionID:       "session-1",
		ProjectID:       "project-a",
		FolderID:        "folder-b",
		FolderProjectID: "project-b",
		ProjectVisible:  true,
		FolderVisible:   true,
	})
	if !errors.Is(err, ErrFolderProjectMismatch) {
		t.Fatalf("error = %v, want ErrFolderProjectMismatch", err)
	}
}

func TestResolveScopesOmitsProjectBoundFolderWhenProjectIsInvisible(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:     "ws-1",
		SessionID:       "session-1",
		ProjectID:       "project-a",
		FolderID:        "folder-a",
		FolderProjectID: "project-a",
		ProjectVisible:  false,
		FolderVisible:   true,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if len(got.Scopes) != 1 || got.Scopes[0].Kind != ScopeSession {
		t.Fatalf("scopes = %#v, want session only", got.Scopes)
	}
}

func TestResolveScopesOmitsUnboundFolderWhenSessionProjectIsInvisible(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:    "ws-1",
		SessionID:      "session-1",
		ProjectID:      "project-a",
		FolderID:       "folder-a",
		ProjectVisible: false,
		FolderVisible:  true,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if len(got.Scopes) != 1 || got.Scopes[0].Kind != ScopeSession {
		t.Fatalf("scopes = %#v, want session only", got.Scopes)
	}
}

func TestResolveScopesRequiresWorkspaceAndSession(t *testing.T) {
	if _, err := ResolveScopes(SessionContext{SessionID: "s"}); !errors.Is(err, ErrMissingWorkspace) {
		t.Fatalf("workspace error = %v", err)
	}
	if _, err := ResolveScopes(SessionContext{WorkspaceID: "w"}); !errors.Is(err, ErrMissingSession) {
		t.Fatalf("session error = %v", err)
	}
}

func TestScopeKeySeparatesProjectBoundFolders(t *testing.T) {
	a := Scope{Kind: ScopeFolder, WorkspaceID: "ws", ProjectID: "project-a", FolderID: "folder"}
	b := Scope{Kind: ScopeFolder, WorkspaceID: "ws", ProjectID: "project-b", FolderID: "folder"}
	if a.Key() == b.Key() {
		t.Fatal("folder scope keys must differ across projects")
	}
}

func TestResolveScopesSeparatesUnboundFolderBySessionProject(t *testing.T) {
	got, err := ResolveScopes(SessionContext{
		WorkspaceID:    "ws",
		SessionID:      "session",
		ProjectID:      "project-a",
		FolderID:       "folder",
		ProjectVisible: true,
		FolderVisible:  true,
	})
	if err != nil {
		t.Fatalf("ResolveScopes() error = %v", err)
	}
	if got.Scopes[2].ProjectID != "project-a" {
		t.Fatalf("unbound folder scope project = %q, want project-a", got.Scopes[2].ProjectID)
	}
}

func TestRetrieverInterfaceCanCarryRunScopedContext(t *testing.T) {
	var retriever Retriever = fakeRetriever{}
	got, err := retriever.Retrieve(context.Background(), RetrievalRequest{
		Query:          "release",
		Scopes:         []Scope{{Kind: ScopeSession, WorkspaceID: "ws", SessionID: "s"}},
		TopK:           4,
		MaxTokens:      800,
		PolicyRevision: "v1",
	})
	if err != nil {
		t.Fatalf("Retrieve() error = %v", err)
	}
	if got.PolicyRevision != "v1" || len(got.Hits) != 1 {
		t.Fatalf("context = %#v", got)
	}
}

type fakeRetriever struct{}

func (fakeRetriever) Retrieve(_ context.Context, request RetrievalRequest) (RetrievalContext, error) {
	return RetrievalContext{
		Query:          request.Query,
		PolicyRevision: request.PolicyRevision,
		ScopeKeys:      []string{request.Scopes[0].Key()},
		Hits:           []Hit{{Text: "release notes", TokenCount: 2}},
		TokenCount:     2,
		Status:         "ok",
	}, nil
}
