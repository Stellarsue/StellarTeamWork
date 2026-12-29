package rag

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// ScopeKind identifies the durable boundary used by retrieval. A scope is a
// logical namespace. The vector store may share physical tables or indexes,
// but every query must carry the complete allow-list returned by ResolveScopes.
type ScopeKind string

const (
	ScopeSession ScopeKind = "chat_session"
	ScopeProject ScopeKind = "project"
	ScopeFolder  ScopeKind = "chat_folder"
)

var (
	ErrMissingWorkspace      = errors.New("rag workspace id is required")
	ErrMissingSession        = errors.New("rag chat session id is required")
	ErrFolderProjectMismatch = errors.New("rag folder is bound to a different project")
)

// SessionContext is the server-authoritative binding read from chat_session and
// the permission checks performed by the caller. IDs are kept as strings so
// this package remains independent of sqlc and pgx.
type SessionContext struct {
	WorkspaceID string
	SessionID   string
	CreatorID   string

	ProjectID string
	FolderID  string

	// ProjectVisible is set only after the caller has applied the same project
	// visibility rules used by the chat claim path. FolderVisible includes the
	// creator/owner check for the personal chat folder.
	ProjectVisible bool
	FolderVisible  bool

	// FolderProjectID is optional. Existing chat folders are not project-bound.
	// When populated, it must match ProjectID before the folder scope can be
	// used. This lets the product add project-bound folders without changing
	// the session scope contract.
	FolderProjectID string
}

// Scope is a fully-qualified retrieval namespace. The fields are intentionally
// explicit because the query layer must bind workspace and exact scope columns
// instead of filtering a broad workspace result in application code.
type Scope struct {
	Kind        ScopeKind
	WorkspaceID string
	ProjectID   string
	FolderID    string
	SessionID   string
	OwnerID     string
}

// Key returns a stable logical namespace key suitable for cache keys,
// retrieval snapshots, and audit records. Empty components are preserved so an
// unbound personal folder cannot collide with a project-bound folder.
func (s Scope) Key() string {
	return fmt.Sprintf("%s:%s:%s:%s:%s", s.Kind, s.WorkspaceID, s.ProjectID, s.FolderID, s.SessionID)
}

// IsValid reports whether a scope has the identifiers required for its kind.
func (s Scope) IsValid() bool {
	if strings.TrimSpace(s.WorkspaceID) == "" {
		return false
	}
	switch s.Kind {
	case ScopeSession:
		return strings.TrimSpace(s.SessionID) != ""
	case ScopeProject:
		return strings.TrimSpace(s.ProjectID) != ""
	case ScopeFolder:
		return strings.TrimSpace(s.FolderID) != ""
	default:
		return false
	}
}

// Resolution contains the exact scopes the retriever may query. The order is
// deterministic and gives the caller a natural precedence for prompt packing.
type Resolution struct {
	Scopes []Scope

	SessionIncluded bool
	ProjectIncluded bool
	FolderIncluded  bool
}

// ScopeKeys returns the allow-list in the same order as Resolution.Scopes.
func (r Resolution) ScopeKeys() []string {
	keys := make([]string, 0, len(r.Scopes))
	for _, scope := range r.Scopes {
		keys = append(keys, scope.Key())
	}
	return keys
}

// Has reports whether the exact logical scope is allowed.
func (r Resolution) Has(candidate Scope) bool {
	candidateKey := candidate.Key()
	for _, scope := range r.Scopes {
		if scope.Key() == candidateKey {
			return true
		}
	}
	return false
}

// ResolveScopes builds the retrieval allow-list from a chat session. The
// session scope is always first, followed by a visible project and then the
// matching folder scope. No workspace-wide scope is added implicitly.
func ResolveScopes(input SessionContext) (Resolution, error) {
	if strings.TrimSpace(input.WorkspaceID) == "" {
		return Resolution{}, ErrMissingWorkspace
	}
	if strings.TrimSpace(input.SessionID) == "" {
		return Resolution{}, ErrMissingSession
	}

	resolution := Resolution{
		Scopes: []Scope{{
			Kind:        ScopeSession,
			WorkspaceID: input.WorkspaceID,
			SessionID:   input.SessionID,
			OwnerID:     input.CreatorID,
		}},
		SessionIncluded: true,
	}

	projectID := strings.TrimSpace(input.ProjectID)
	if projectID != "" && input.ProjectVisible {
		resolution.Scopes = append(resolution.Scopes, Scope{
			Kind:        ScopeProject,
			WorkspaceID: input.WorkspaceID,
			ProjectID:   projectID,
			OwnerID:     input.CreatorID,
		})
		resolution.ProjectIncluded = true
	}

	folderID := strings.TrimSpace(input.FolderID)
	if folderID == "" || !input.FolderVisible {
		return resolution, nil
	}
	// Existing personal folders are keyed by the session project when one is
	// present. If that project is no longer visible, omitting the folder is
	// required to prevent the folder path from reintroducing its messages.
	if projectID != "" && !input.ProjectVisible {
		return resolution, nil
	}
	folderProjectID := strings.TrimSpace(input.FolderProjectID)
	if folderProjectID != "" && !input.ProjectVisible {
		// A project-bound folder inherits the project's visibility. Keeping the
		// session scope available while omitting the folder prevents a private
		// project from being reintroduced through a personal folder binding.
		return resolution, nil
	}
	if folderProjectID != "" && folderProjectID != projectID {
		return Resolution{}, ErrFolderProjectMismatch
	}

	resolution.Scopes = append(resolution.Scopes, Scope{
		Kind:        ScopeFolder,
		WorkspaceID: input.WorkspaceID,
		ProjectID:   projectID,
		FolderID:    folderID,
		OwnerID:     input.CreatorID,
	})
	resolution.FolderIncluded = true
	return resolution, nil
}

// RetrievalRequest is the only input a retriever needs from the chat claim
// layer. Scopes must come from ResolveScopes and must never be accepted from a
// client request.
type RetrievalRequest struct {
	TaskID         string
	Query          string
	Scopes         []Scope
	TopK           int
	MaxTokens      int
	PolicyRevision string
}

// Citation identifies the source behind one retrieved chunk. It is safe to
// persist as task-scoped metadata and to expose to the web client after the
// assistant reply is complete.
type Citation struct {
	ChunkID    string  `json:"chunk_id"`
	SourceID   string  `json:"source_id"`
	SourceType string  `json:"source_type"`
	Title      string  `json:"title"`
	URI        string  `json:"uri,omitempty"`
	ScopeKey   string  `json:"scope_key"`
	Score      float64 `json:"score"`
}

// Hit is a compact chunk selected for prompt injection.
type Hit struct {
	Text       string   `json:"text"`
	Citation   Citation `json:"citation"`
	TokenCount int      `json:"token_count"`
}

// RetrievalContext is returned by a retriever and carried through one task.
// The context is intentionally run-scoped. It must not become durable system
// instructions or be merged into the user's chat message.
type RetrievalContext struct {
	Query          string   `json:"query"`
	PolicyRevision string   `json:"policy_revision"`
	ScopeKeys      []string `json:"scope_keys"`
	Hits           []Hit    `json:"hits"`
	TokenCount     int      `json:"token_count"`
	Status         string   `json:"status"`
}

// Retriever abstracts the storage and embedding implementation from chat
// handlers. A pgvector implementation and an external vector store can both
// satisfy this interface.
type Retriever interface {
	Retrieve(ctx context.Context, request RetrievalRequest) (RetrievalContext, error)
}
