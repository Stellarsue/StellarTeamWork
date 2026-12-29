package rag

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	ErrUnsupportedManualSourceType = errors.New("unsupported manual source type")
	ErrInvalidSourceReference      = errors.New("source_ref must be valid JSON")
)

// AdminDB is the deliberately small database surface needed by RAG
// management. Keeping this interface in the rag package prevents handlers
// from depending on table details while still allowing a transaction to be
// injected by tests and write endpoints.
type AdminDB interface {
	RowQuerier
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

type rowReader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// ScopeState is the management projection of one RAG namespace. Settings are
// kept as raw JSON so unknown future knobs survive a read/update round trip.
type ScopeState struct {
	ID          string          `json:"id"`
	Kind        ScopeKind       `json:"kind"`
	WorkspaceID string          `json:"workspace_id"`
	ProjectID   string          `json:"project_id,omitempty"`
	FolderID    string          `json:"folder_id,omitempty"`
	SessionID   string          `json:"session_id,omitempty"`
	OwnerID     string          `json:"owner_id,omitempty"`
	Enabled     bool            `json:"enabled"`
	Status      string          `json:"status"`
	Revision    int64           `json:"revision"`
	Settings    json.RawMessage `json:"settings"`
	SourceCount int             `json:"source_count"`
	ChunkCount  int             `json:"chunk_count"`
}

// SourceSummary is safe to expose to the management UI. Source content is
// intentionally omitted from list responses and is returned only by the
// retrieval debug endpoint as a bounded hit.
type SourceSummary struct {
	ID             string          `json:"id"`
	SourceType     string          `json:"source_type"`
	SourceRef      json.RawMessage `json:"source_ref"`
	Title          string          `json:"title"`
	ContentHash    string          `json:"content_hash"`
	SourceRevision string          `json:"source_revision"`
	Status         string          `json:"status"`
	Error          string          `json:"error,omitempty"`
	ChunkCount     int             `json:"chunk_count"`
	ScopeKeys      []string        `json:"scope_keys"`
}

// ScopeState loads an already materialized scope. Callers that want a default
// row should call EnsureScope first.
func LoadScopeState(ctx context.Context, db rowReader, workspaceID, scopeID string) (ScopeState, error) {
	return scanScopeState(db.QueryRow(ctx, scopeStateSQL+" WHERE s.workspace_id = $1 AND s.id = $2::uuid", workspaceID, scopeID))
}

// UpdateScope updates only fields explicitly supplied by the caller and
// increments the revision used by ingestion workers and caches.
func UpdateScope(ctx context.Context, db AdminDB, workspaceID, scopeID string, enabled *bool, settings json.RawMessage) (ScopeState, error) {
	row := db.QueryRow(ctx, `
		UPDATE rag_scope
		SET enabled = COALESCE($3, enabled),
		    settings = COALESCE($4::jsonb, settings),
		    revision = revision + 1,
		    updated_at = now()
		WHERE workspace_id = $1 AND id = $2::uuid AND status <> 'deleted'
		RETURNING id::text, kind, workspace_id::text,
		          COALESCE(project_id::text, ''), COALESCE(chat_folder_id::text, ''),
		          COALESCE(chat_session_id::text, ''), COALESCE(owner_id::text, ''),
		          enabled, status, revision, COALESCE(settings::text, '{}'),
		          (SELECT count(*)::int FROM rag_scope_source ss WHERE ss.workspace_id = rag_scope.workspace_id AND ss.scope_id = rag_scope.id),
		          (SELECT count(DISTINCT c.id)::int FROM rag_scope_source ss JOIN rag_chunk c ON c.workspace_id = ss.workspace_id AND c.source_id = ss.source_id WHERE ss.workspace_id = rag_scope.workspace_id AND ss.scope_id = rag_scope.id)`,
		workspaceID, scopeID, enabled, nullableJSON(settings))
	return scanScopeState(row)
}

// ListScopeStates returns only the exact server-derived scopes. It never
// expands a workspace-wide query, which is the key project isolation rule.
func ListScopeStates(ctx context.Context, db AdminDB, workspaceID string, scopes []Scope) ([]ScopeState, error) {
	result := make([]ScopeState, 0, len(scopes))
	for _, scope := range scopes {
		if !scope.IsValid() || scope.WorkspaceID != workspaceID {
			continue
		}
		id, err := EnsureScope(ctx, db, scope)
		if err != nil {
			return nil, err
		}
		state, err := LoadScopeState(ctx, db, workspaceID, id)
		if err != nil {
			return nil, err
		}
		result = append(result, state)
	}
	return result, nil
}

// ListSources lists sources attached to the exact scope allow-list. A source
// is returned once even if it belongs to multiple nested scopes.
func ListSources(ctx context.Context, db RowQuerier, workspaceID string, scopes []Scope) ([]SourceSummary, error) {
	ids := make([]string, 0, len(scopes))
	keys := make(map[string]string, len(scopes))
	for _, scope := range scopes {
		if !scope.IsValid() || scope.WorkspaceID != workspaceID {
			continue
		}
		id, err := EnsureScope(ctx, db, scope)
		if err != nil {
			return nil, err
		}
		ids = append(ids, id)
		keys[id] = scope.Key()
	}
	if len(ids) == 0 {
		return []SourceSummary{}, nil
	}
	dbIDs, err := parseUUIDArray(ids)
	if err != nil {
		return nil, err
	}
	rows, err := db.Query(ctx, `
		SELECT src.id::text, src.source_type, COALESCE(src.source_ref::text, '{}'),
		       COALESCE(src.title, ''), COALESCE(src.content_hash, ''),
		       COALESCE(src.source_revision, ''), src.status, COALESCE(src.error, ''),
		       (SELECT count(*)::int FROM rag_chunk c WHERE c.workspace_id = src.workspace_id AND c.source_id = src.id),
		       array_agg(DISTINCT ss.scope_id::text ORDER BY ss.scope_id::text)
		FROM rag_source src
		JOIN rag_scope_source ss
		  ON ss.workspace_id = src.workspace_id AND ss.source_id = src.id
		JOIN rag_scope scope
		  ON scope.workspace_id = ss.workspace_id AND scope.id = ss.scope_id
		WHERE src.workspace_id = $1 AND ss.scope_id = ANY($2::uuid[])
		GROUP BY src.id, src.workspace_id, src.source_type, src.source_ref, src.title,
		         src.content_hash, src.source_revision, src.status, src.error, src.updated_at
		ORDER BY src.updated_at DESC, src.id`, workspaceID, dbIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	byID := make(map[string]*SourceSummary)
	for rows.Next() {
		var source SourceSummary
		var scopeIDs []string
		if err := rows.Scan(&source.ID, &source.SourceType, &source.SourceRef, &source.Title, &source.ContentHash, &source.SourceRevision, &source.Status, &source.Error, &source.ChunkCount, &scopeIDs); err != nil {
			return nil, err
		}
		if len(source.SourceRef) == 0 {
			source.SourceRef = json.RawMessage(`{}`)
		}
		for _, scopeID := range scopeIDs {
			if key := keys[scopeID]; key != "" {
				source.ScopeKeys = append(source.ScopeKeys, key)
			}
		}
		byID[source.ID] = &source
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	result := make([]SourceSummary, 0, len(byID))
	for _, source := range byID {
		result = append(result, *source)
	}
	return result, nil
}

// IndexManualSource upserts a text/doc source, materializes deterministic
// chunks, and
// attaches it to every exact scope in scopes. It is intentionally limited to
// source types supported by the manual management UI.
func IndexManualSource(ctx context.Context, db AdminDB, workspaceID string, scopes []Scope, sourceType, title, content, sourceRevision string, sourceRef json.RawMessage) (SourceSummary, error) {
	sourceType = strings.TrimSpace(sourceType)
	if sourceType != "text" && sourceType != "doc" {
		return SourceSummary{}, fmt.Errorf("%w %q", ErrUnsupportedManualSourceType, sourceType)
	}
	content = strings.TrimSpace(content)
	if content == "" {
		return SourceSummary{}, fmt.Errorf("source content is required")
	}
	if len(sourceRef) == 0 {
		sourceRef = json.RawMessage(`{"kind":"manual"}`)
	}
	if !json.Valid(sourceRef) {
		return SourceSummary{}, ErrInvalidSourceReference
	}
	if sourceRevision == "" {
		sourceRevision = "manual-v1"
	}
	var sourceRefMap map[string]any
	if err := json.Unmarshal(sourceRef, &sourceRefMap); err != nil {
		return SourceSummary{}, ErrInvalidSourceReference
	}
	indexed, err := NewSQLIndexer(db).Index(ctx, SourceInput{
		WorkspaceID: workspaceID,
		SourceType:  SourceType(sourceType),
		SourceRef:   sourceRefMap,
		Title:       title,
		Revision:    sourceRevision,
		Content:     content,
		Scopes:      scopes,
	})
	if err != nil {
		return SourceSummary{}, err
	}
	return SourceSummary{
		ID: indexed.SourceID, SourceType: sourceType, SourceRef: sourceRef,
		Title: title, ContentHash: indexed.ContentHash, SourceRevision: sourceRevision,
		Status: indexed.Status, ChunkCount: len(indexed.ChunkIDs), ScopeKeys: indexed.ScopeKeys,
	}, nil
}

const scopeStateSQL = `
	SELECT s.id::text, s.kind, s.workspace_id::text,
	       COALESCE(s.project_id::text, ''), COALESCE(s.chat_folder_id::text, ''),
	       COALESCE(s.chat_session_id::text, ''), COALESCE(s.owner_id::text, ''),
	       s.enabled, s.status, s.revision, COALESCE(s.settings::text, '{}'),
	       (SELECT count(*)::int FROM rag_scope_source ss WHERE ss.workspace_id = s.workspace_id AND ss.scope_id = s.id),
	       (SELECT count(DISTINCT c.id)::int FROM rag_scope_source ss JOIN rag_chunk c ON c.workspace_id = ss.workspace_id AND c.source_id = ss.source_id WHERE ss.workspace_id = s.workspace_id AND ss.scope_id = s.id)
	FROM rag_scope s`

func scanScopeState(row pgx.Row) (ScopeState, error) {
	var state ScopeState
	var kind string
	var settings string
	if err := row.Scan(&state.ID, &kind, &state.WorkspaceID, &state.ProjectID, &state.FolderID, &state.SessionID, &state.OwnerID, &state.Enabled, &state.Status, &state.Revision, &settings, &state.SourceCount, &state.ChunkCount); err != nil {
		return ScopeState{}, err
	}
	state.Kind = ScopeKind(kind)
	if settings == "" {
		settings = "{}"
	}
	state.Settings = json.RawMessage(settings)
	return state, nil
}

func nullableJSON(value json.RawMessage) any {
	if len(value) == 0 {
		return nil
	}
	return string(value)
}
