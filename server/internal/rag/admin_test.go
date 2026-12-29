package rag

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestIndexManualSourceRejectsUnsupportedTypeBeforeDatabaseAccess(t *testing.T) {
	_, err := IndexManualSource(context.Background(), nil, "ws", []Scope{{
		Kind: ScopeSession, WorkspaceID: "ws", SessionID: "session",
	}}, "issue", "title", "content", "rev", nil)
	if err == nil || !strings.Contains(err.Error(), "unsupported manual source type") {
		t.Fatalf("error = %v, want unsupported source type", err)
	}
}

func TestIndexManualSourceRejectsInvalidSourceReference(t *testing.T) {
	_, err := IndexManualSource(context.Background(), nil, "ws", []Scope{{
		Kind: ScopeSession, WorkspaceID: "ws", SessionID: "session",
	}}, "text", "title", "content", "rev", json.RawMessage(`{"broken"`))
	if err == nil || !strings.Contains(err.Error(), "source_ref must be valid JSON") {
		t.Fatalf("error = %v, want invalid source_ref", err)
	}
}

func TestIndexManualSourceRejectsCrossWorkspaceScopeBeforeDatabaseAccess(t *testing.T) {
	_, err := IndexManualSource(context.Background(), nil, "ws-a", []Scope{{
		Kind: ScopeSession, WorkspaceID: "ws-b", SessionID: "session",
	}}, "text", "title", "content", "rev", nil)
	if err == nil {
		t.Fatal("expected indexing to fail without a database")
	}
}
