package rag

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// The library endpoints are read-only inspector surfaces for the settings
// page. They deliberately stay bounded so a large workspace cannot turn one
// page load into an unbounded scan.
const (
	libraryScopeLimit  = 200
	librarySourceLimit = 200
	libraryRunLimit    = 50
	libraryChunkLimit  = 100
)

// LibraryAccess bounds a workspace RAG library query to the rows one viewer
// may inspect. Sessions and folders are personal (creator-only); projects use
// the same visibility rule as the rest of the product, where a private project
// is hidden unless the viewer is one of its members. The handler derives this
// from the authenticated request — never from a client selector.
type LibraryAccess struct {
	ViewerID         string
	HiddenProjectIDs []string
}

// LibraryStats summarizes the RAG rows visible to the requesting viewer.
// TranscriptMessageCount covers the fallback retriever that reads chat
// messages directly when no indexed chunk exists, so an empty source list
// still shows that retrieval has knowledge to work with.
type LibraryStats struct {
	ScopeCount             int `json:"scope_count"`
	EnabledScopeCount      int `json:"enabled_scope_count"`
	SourceCount            int `json:"source_count"`
	IndexedSourceCount     int `json:"indexed_source_count"`
	ChunkCount             int `json:"chunk_count"`
	TranscriptMessageCount int `json:"transcript_message_count"`
	RetrievalRunCount      int `json:"retrieval_run_count"`
}

// ScopeView is a scope state plus the subject title and transcript count the
// inspector needs to explain what the scope currently contains.
type ScopeView struct {
	ScopeState
	Label                  string    `json:"label"`
	TranscriptMessageCount int       `json:"transcript_message_count"`
	UpdatedAt              time.Time `json:"updated_at"`
}

// SourceView adds membership and timing to the safe source summary.
type SourceView struct {
	SourceSummary
	ScopeIDs  []string  `json:"scope_ids"`
	UpdatedAt time.Time `json:"updated_at"`
}

// RetrievalRunSummary is one recorded retrieval without its hit payload.
type RetrievalRunSummary struct {
	ID             string    `json:"id"`
	TaskID         string    `json:"task_id,omitempty"`
	ChatSessionID  string    `json:"chat_session_id"`
	SessionTitle   string    `json:"session_title"`
	Query          string    `json:"query"`
	HitCount       int       `json:"hit_count"`
	ScopeCount     int       `json:"scope_count"`
	ChunkCount     int       `json:"chunk_count"`
	PolicyRevision string    `json:"policy_revision"`
	CreatedAt      time.Time `json:"created_at"`
}

// LibrarySnapshot is the workspace inspector's landing payload.
type LibrarySnapshot struct {
	Stats   LibraryStats          `json:"stats"`
	Scopes  []ScopeView           `json:"scopes"`
	Sources []SourceView          `json:"sources"`
	Runs    []RetrievalRunSummary `json:"runs"`
}

// ScopeDetail lists what one scope contains and the runs that used it.
type ScopeDetail struct {
	Scope   ScopeView             `json:"scope"`
	Sources []SourceView          `json:"sources"`
	Runs    []RetrievalRunSummary `json:"runs"`
}

// SourceChunkView is one stored chunk preview.
type SourceChunkView struct {
	ID           string          `json:"id"`
	ChunkIndex   int             `json:"chunk_index"`
	Content      string          `json:"content"`
	TokenCount   int             `json:"token_count"`
	IndexVersion string          `json:"index_version"`
	Metadata     json.RawMessage `json:"metadata"`
	CreatedAt    time.Time       `json:"created_at"`
}

// SourceDetail pairs a source with its stored chunks.
type SourceDetail struct {
	Source SourceView        `json:"source"`
	Chunks []SourceChunkView `json:"chunks"`
}

// RetrievalRunDetail replays the chunks actually recorded for one run. Hits
// whose scope is no longer visible to the viewer are dropped rather than
// re-exposing content after access was revoked.
type RetrievalRunDetail struct {
	ID             string    `json:"id"`
	TaskID         string    `json:"task_id,omitempty"`
	ChatSessionID  string    `json:"chat_session_id"`
	SessionTitle   string    `json:"session_title"`
	Query          string    `json:"query"`
	ScopeIDs       []string  `json:"scope_ids"`
	ScopeKeys      []string  `json:"scope_keys"`
	ChunkIDs       []string  `json:"chunk_ids"`
	Hits           []Hit     `json:"hits"`
	TokenCount     int       `json:"token_count"`
	PolicyRevision string    `json:"policy_revision"`
	Status         string    `json:"status"`
	CreatedAt      time.Time `json:"created_at"`
}

// RetrievalScope converts a stored scope back into the retrieval namespace.
func (s ScopeState) RetrievalScope() Scope {
	return Scope{
		Kind:        s.Kind,
		WorkspaceID: s.WorkspaceID,
		ProjectID:   s.ProjectID,
		FolderID:    s.FolderID,
		SessionID:   s.SessionID,
		OwnerID:     s.OwnerID,
	}
}

// The joins and predicate below are shared by every library query so the list,
// the detail pages and the counts can never disagree about visibility.
const visibleScopeJoinsSQL = `
	LEFT JOIN project p
	  ON p.workspace_id = s.workspace_id AND p.id = s.project_id
	LEFT JOIN chat_folder f
	  ON f.workspace_id = s.workspace_id AND f.id = s.chat_folder_id
	LEFT JOIN chat_session cs
	  ON cs.workspace_id = s.workspace_id AND cs.id = s.chat_session_id`

const visibleScopeWhereSQL = `
	s.workspace_id = $1
	AND s.status <> 'deleted'
	AND (
		(s.kind = 'project' AND p.id IS NOT NULL AND NOT (s.project_id = ANY($2::uuid[])))
		OR (s.kind = 'chat_folder' AND f.id IS NOT NULL AND f.creator_id = $3::uuid
			AND (s.project_id IS NULL OR NOT (s.project_id = ANY($2::uuid[]))))
		OR (s.kind = 'chat_session' AND cs.id IS NOT NULL AND cs.creator_id = $3::uuid)
	)`

// scopeTranscriptMessagesSQL mirrors the transcript fallback in
// retrieveTranscript: only non-empty chat messages reachable through this
// scope are counted.
const scopeTranscriptMessagesSQL = `
	(SELECT count(*)::int
	 FROM chat_session tcs
	 JOIN chat_message tm ON tm.chat_session_id = tcs.id
	 WHERE tcs.workspace_id = s.workspace_id
	   AND trim(tm.content) <> ''
	   AND (
	     (s.kind = 'chat_session' AND tcs.id = s.chat_session_id)
	     OR (s.kind = 'project' AND tcs.project_id = s.project_id)
	     OR (s.kind = 'chat_folder' AND tcs.chat_folder_id = s.chat_folder_id
	         AND (s.project_id IS NULL OR tcs.project_id = s.project_id))
	   ))`

const scopeViewSelectSQL = `
	SELECT s.id::text, s.kind, s.workspace_id::text,
	       COALESCE(s.project_id::text, ''), COALESCE(s.chat_folder_id::text, ''),
	       COALESCE(s.chat_session_id::text, ''), COALESCE(s.owner_id::text, ''),
	       s.enabled, s.status, s.revision, COALESCE(s.settings::text, '{}'),
	       (SELECT count(*)::int FROM rag_scope_source ss
	         WHERE ss.workspace_id = s.workspace_id AND ss.scope_id = s.id),
	       (SELECT count(DISTINCT c.id)::int
	          FROM rag_scope_source ss
	          JOIN rag_chunk c
	            ON c.workspace_id = ss.workspace_id AND c.source_id = ss.source_id
	         WHERE ss.workspace_id = s.workspace_id AND ss.scope_id = s.id),
	       s.updated_at,
	       CASE s.kind
	         WHEN 'project' THEN COALESCE(p.title, '')
	         WHEN 'chat_folder' THEN COALESCE(f.name, '')
	         WHEN 'chat_session' THEN COALESCE(cs.title, '')
	         ELSE ''
	       END,
	       ` + scopeTranscriptMessagesSQL + `
	FROM rag_scope s` + visibleScopeJoinsSQL

type rowScanner interface {
	Scan(dest ...any) error
}

func scanScopeView(row rowScanner) (ScopeView, error) {
	var (
		view     ScopeView
		kind     string
		settings string
	)
	if err := row.Scan(
		&view.ID, &kind, &view.WorkspaceID,
		&view.ProjectID, &view.FolderID, &view.SessionID, &view.OwnerID,
		&view.Enabled, &view.Status, &view.Revision, &settings,
		&view.SourceCount, &view.ChunkCount, &view.UpdatedAt,
		&view.Label, &view.TranscriptMessageCount,
	); err != nil {
		return ScopeView{}, err
	}
	view.Kind = ScopeKind(kind)
	if settings == "" {
		settings = "{}"
	}
	view.Settings = json.RawMessage(settings)
	return view, nil
}

func scanSourceView(row rowScanner, keyByID map[string]string) (SourceView, error) {
	var (
		source   SourceView
		ref      string
		scopeIDs []string
	)
	if err := row.Scan(
		&source.ID, &source.SourceType, &ref,
		&source.Title, &source.ContentHash, &source.SourceRevision,
		&source.Status, &source.Error, &source.ChunkCount,
		&scopeIDs, &source.UpdatedAt,
	); err != nil {
		return SourceView{}, err
	}
	if strings.TrimSpace(ref) == "" {
		ref = "{}"
	}
	source.SourceRef = json.RawMessage(ref)
	source.ScopeIDs = scopeIDs
	if source.ScopeIDs == nil {
		source.ScopeIDs = []string{}
	}
	source.ScopeKeys = make([]string, 0, len(scopeIDs))
	for _, id := range scopeIDs {
		if key, ok := keyByID[id]; ok {
			source.ScopeKeys = append(source.ScopeKeys, key)
		}
	}
	return source, nil
}

func scanRetrievalRunSummary(row rowScanner) (RetrievalRunSummary, error) {
	var run RetrievalRunSummary
	if err := row.Scan(
		&run.ID, &run.TaskID, &run.ChatSessionID, &run.SessionTitle,
		&run.Query, &run.HitCount, &run.ScopeCount, &run.ChunkCount,
		&run.PolicyRevision, &run.CreatedAt,
	); err != nil {
		return RetrievalRunSummary{}, err
	}
	return run, nil
}

func libraryScopeParams(access LibraryAccess) ([]pgtype.UUID, error) {
	if strings.TrimSpace(access.ViewerID) == "" {
		return nil, errors.New("rag library viewer is required")
	}
	hidden, err := parseUUIDArray(access.HiddenProjectIDs)
	if err != nil {
		return nil, fmt.Errorf("parse hidden project ids: %w", err)
	}
	return hidden, nil
}

// visibleScopeKeys maps every visible scope id to its stable logical key and
// returns the ids in deterministic order. Source membership is projected
// through this map, so a source shared with an invisible scope never reveals
// that scope.
func visibleScopeKeys(ctx context.Context, db RowQuerier, workspaceID string, hidden []pgtype.UUID, viewerID string) (map[string]string, []string, error) {
	rows, err := db.Query(ctx, `
		SELECT s.id::text, s.kind, s.workspace_id::text,
		       COALESCE(s.project_id::text, ''), COALESCE(s.chat_folder_id::text, ''),
		       COALESCE(s.chat_session_id::text, '')
		FROM rag_scope s`+visibleScopeJoinsSQL+`
		WHERE `+visibleScopeWhereSQL+`
		ORDER BY s.id`, workspaceID, hidden, viewerID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	keys := make(map[string]string)
	ids := make([]string, 0)
	for rows.Next() {
		var id, kind, ws, projectID, folderID, sessionID string
		if err := rows.Scan(&id, &kind, &ws, &projectID, &folderID, &sessionID); err != nil {
			return nil, nil, err
		}
		ids = append(ids, id)
		keys[id] = Scope{
			Kind:        ScopeKind(kind),
			WorkspaceID: ws,
			ProjectID:   projectID,
			FolderID:    folderID,
			SessionID:   sessionID,
		}.Key()
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	return keys, ids, nil
}

func listVisibleSources(ctx context.Context, db RowQuerier, workspaceID string, scopeIDs []string, keyByID map[string]string, limit int) ([]SourceView, error) {
	out := make([]SourceView, 0)
	if len(scopeIDs) == 0 {
		return out, nil
	}
	dbScopeIDs, err := parseUUIDArray(scopeIDs)
	if err != nil {
		return nil, fmt.Errorf("parse source scope ids: %w", err)
	}
	rows, err := db.Query(ctx, `
		SELECT src.id::text, src.source_type, COALESCE(src.source_ref::text, '{}'),
		       COALESCE(src.title, ''), COALESCE(src.content_hash, ''),
		       COALESCE(src.source_revision, ''), src.status, COALESCE(src.error, ''),
		       (SELECT count(*)::int FROM rag_chunk c
		         WHERE c.workspace_id = src.workspace_id AND c.source_id = src.id),
		       COALESCE(array_agg(DISTINCT ss.scope_id::text ORDER BY ss.scope_id::text)
		         FILTER (WHERE ss.scope_id IS NOT NULL), '{}'::text[]),
		       src.updated_at
		FROM rag_source src
		JOIN rag_scope_source ss
		  ON ss.workspace_id = src.workspace_id AND ss.source_id = src.id
		WHERE src.workspace_id = $1
		  AND src.status <> 'deleted'
		  AND ss.scope_id = ANY($2::uuid[])
		GROUP BY src.id, src.workspace_id, src.source_type, src.source_ref,
		         src.title, src.content_hash, src.source_revision, src.status,
		         src.error, src.updated_at
		ORDER BY src.updated_at DESC, src.id
		LIMIT $3`, workspaceID, dbScopeIDs, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		source, err := scanSourceView(rows, keyByID)
		if err != nil {
			return nil, err
		}
		out = append(out, source)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func listRetrievalRuns(ctx context.Context, db RowQuerier, workspaceID, viewerID, scopeID string, limit int) ([]RetrievalRunSummary, error) {
	out := make([]RetrievalRunSummary, 0)
	query := `
		SELECT r.id::text, COALESCE(r.task_id::text, ''), r.chat_session_id::text,
		       COALESCE(cs.title, ''), r.query,
		       COALESCE(jsonb_array_length(r.results), 0)::int,
		       COALESCE(array_length(r.scope_ids, 1), 0)::int,
		       COALESCE(array_length(r.chunk_ids, 1), 0)::int,
		       r.policy_revision, r.created_at
		FROM rag_retrieval_run r
		JOIN chat_session cs
		  ON cs.workspace_id = r.workspace_id AND cs.id = r.chat_session_id
		WHERE r.workspace_id = $1 AND cs.creator_id = $3::uuid`
	args := []any{workspaceID, nil, viewerID, limit}
	if scopeID != "" {
		query += ` AND $2::uuid = ANY(r.scope_ids)`
		args[1] = scopeID
	} else {
		query += ` AND $2::uuid IS NULL`
	}
	query += ` ORDER BY r.created_at DESC, r.id LIMIT $4`
	rows, err := db.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		run, err := scanRetrievalRunSummary(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func loadLibraryStats(ctx context.Context, db AdminDB, workspaceID string, hidden []pgtype.UUID, viewerID string) (LibraryStats, error) {
	var stats LibraryStats
	err := db.QueryRow(ctx, `
		WITH visible_scopes AS (
			SELECT s.id, s.workspace_id, s.kind, s.project_id, s.chat_folder_id,
			       s.chat_session_id, s.enabled
			FROM rag_scope s`+visibleScopeJoinsSQL+`
			WHERE `+visibleScopeWhereSQL+`
		)
		SELECT
			(SELECT count(*)::int FROM visible_scopes),
			(SELECT count(*)::int FROM visible_scopes WHERE enabled),
			(SELECT count(DISTINCT src.id)::int
			   FROM rag_source src
			   JOIN rag_scope_source ss
			     ON ss.workspace_id = src.workspace_id AND ss.source_id = src.id
			   JOIN visible_scopes vs ON vs.id = ss.scope_id
			  WHERE src.workspace_id = $1 AND src.status <> 'deleted'),
			(SELECT count(DISTINCT src.id)::int
			   FROM rag_source src
			   JOIN rag_scope_source ss
			     ON ss.workspace_id = src.workspace_id AND ss.source_id = src.id
			   JOIN visible_scopes vs ON vs.id = ss.scope_id
			  WHERE src.workspace_id = $1 AND src.status = 'indexed'),
			(SELECT count(*)::int
			   FROM rag_chunk c
			  WHERE c.workspace_id = $1
			    AND EXISTS (
			      SELECT 1 FROM rag_scope_source ss
			      JOIN visible_scopes vs ON vs.id = ss.scope_id
			      WHERE ss.workspace_id = c.workspace_id AND ss.source_id = c.source_id)),
			(SELECT count(DISTINCT tm.id)::int
			   FROM visible_scopes s
			   JOIN chat_session tcs
			     ON tcs.workspace_id = s.workspace_id
			    AND (
			      (s.kind = 'chat_session' AND tcs.id = s.chat_session_id)
			      OR (s.kind = 'project' AND tcs.project_id = s.project_id)
			      OR (s.kind = 'chat_folder' AND tcs.chat_folder_id = s.chat_folder_id
			          AND (s.project_id IS NULL OR tcs.project_id = s.project_id))
			    )
			   JOIN chat_message tm ON tm.chat_session_id = tcs.id
			  WHERE trim(tm.content) <> ''),
			(SELECT count(*)::int
			   FROM rag_retrieval_run r
			   JOIN chat_session cs
			     ON cs.workspace_id = r.workspace_id AND cs.id = r.chat_session_id
			  WHERE r.workspace_id = $1 AND cs.creator_id = $3::uuid)`,
		workspaceID, hidden, viewerID).Scan(
		&stats.ScopeCount, &stats.EnabledScopeCount,
		&stats.SourceCount, &stats.IndexedSourceCount,
		&stats.ChunkCount, &stats.TranscriptMessageCount,
		&stats.RetrievalRunCount,
	)
	if err != nil {
		return LibraryStats{}, err
	}
	return stats, nil
}

// ListLibrary returns every RAG row the viewer may inspect in the workspace:
// visible scopes, sources attached to them and recent retrieval runs. A
// non-positive limit uses the default bound.
func ListLibrary(ctx context.Context, db AdminDB, workspaceID string, access LibraryAccess, limit int) (LibrarySnapshot, error) {
	out := LibrarySnapshot{
		Scopes:  []ScopeView{},
		Sources: []SourceView{},
		Runs:    []RetrievalRunSummary{},
	}
	if db == nil {
		return out, errors.New("rag library is unavailable")
	}
	hidden, err := libraryScopeParams(access)
	if err != nil {
		return out, err
	}
	if limit <= 0 {
		limit = libraryScopeLimit
	}
	if limit > 500 {
		limit = 500
	}

	stats, err := loadLibraryStats(ctx, db, workspaceID, hidden, access.ViewerID)
	if err != nil {
		return out, fmt.Errorf("load rag library stats: %w", err)
	}
	out.Stats = stats

	scopeRows, err := db.Query(ctx, scopeViewSelectSQL+`
		WHERE `+visibleScopeWhereSQL+`
		ORDER BY s.updated_at DESC, s.id
		LIMIT $4`, workspaceID, hidden, access.ViewerID, limit)
	if err != nil {
		return out, fmt.Errorf("list rag scopes: %w", err)
	}
	for scopeRows.Next() {
		view, err := scanScopeView(scopeRows)
		if err != nil {
			scopeRows.Close()
			return out, fmt.Errorf("scan rag scope: %w", err)
		}
		out.Scopes = append(out.Scopes, view)
	}
	if err := scopeRows.Err(); err != nil {
		scopeRows.Close()
		return out, fmt.Errorf("iterate rag scopes: %w", err)
	}
	scopeRows.Close()

	keyByID, scopeIDs, err := visibleScopeKeys(ctx, db, workspaceID, hidden, access.ViewerID)
	if err != nil {
		return out, fmt.Errorf("load rag scope keys: %w", err)
	}
	out.Sources, err = listVisibleSources(ctx, db, workspaceID, scopeIDs, keyByID, librarySourceLimit)
	if err != nil {
		return out, fmt.Errorf("list rag sources: %w", err)
	}
	out.Runs, err = listRetrievalRuns(ctx, db, workspaceID, access.ViewerID, "", libraryRunLimit)
	if err != nil {
		return out, fmt.Errorf("list rag retrieval runs: %w", err)
	}
	return out, nil
}

// GetScopeView loads one visible scope. A scope that is missing, deleted or
// hidden from the viewer returns pgx.ErrNoRows so callers can answer 404
// without revealing whether it exists.
func GetScopeView(ctx context.Context, db rowReader, workspaceID, scopeID string, access LibraryAccess) (ScopeView, error) {
	hidden, err := libraryScopeParams(access)
	if err != nil {
		return ScopeView{}, err
	}
	return scanScopeView(db.QueryRow(ctx, scopeViewSelectSQL+`
		WHERE `+visibleScopeWhereSQL+` AND s.id = $4::uuid`,
		workspaceID, hidden, access.ViewerID, scopeID))
}

// GetScopeDetail lists the sources bound to one visible scope plus the
// recorded runs that included it.
func GetScopeDetail(ctx context.Context, db AdminDB, workspaceID, scopeID string, access LibraryAccess) (ScopeDetail, error) {
	if db == nil {
		return ScopeDetail{}, errors.New("rag library is unavailable")
	}
	view, err := GetScopeView(ctx, db, workspaceID, scopeID, access)
	if err != nil {
		return ScopeDetail{}, err
	}
	keyByID := map[string]string{view.ID: view.RetrievalScope().Key()}
	sources, err := listVisibleSources(ctx, db, workspaceID, []string{view.ID}, keyByID, librarySourceLimit)
	if err != nil {
		return ScopeDetail{}, fmt.Errorf("list scope sources: %w", err)
	}
	runs, err := listRetrievalRuns(ctx, db, workspaceID, access.ViewerID, view.ID, libraryRunLimit)
	if err != nil {
		return ScopeDetail{}, fmt.Errorf("list scope runs: %w", err)
	}
	return ScopeDetail{Scope: view, Sources: sources, Runs: runs}, nil
}

// GetSourceDetail returns a visible source together with its stored chunks.
// A source is visible only through at least one visible scope membership.
func GetSourceDetail(ctx context.Context, db AdminDB, workspaceID, sourceID string, access LibraryAccess) (SourceDetail, error) {
	if db == nil {
		return SourceDetail{}, errors.New("rag library is unavailable")
	}
	hidden, err := libraryScopeParams(access)
	if err != nil {
		return SourceDetail{}, err
	}
	keyByID, scopeIDs, err := visibleScopeKeys(ctx, db, workspaceID, hidden, access.ViewerID)
	if err != nil {
		return SourceDetail{}, fmt.Errorf("load rag scope keys: %w", err)
	}
	if len(scopeIDs) == 0 {
		return SourceDetail{}, pgx.ErrNoRows
	}
	dbScopeIDs, err := parseUUIDArray(scopeIDs)
	if err != nil {
		return SourceDetail{}, fmt.Errorf("parse source scope ids: %w", err)
	}
	source, err := scanSourceView(db.QueryRow(ctx, `
		SELECT src.id::text, src.source_type, COALESCE(src.source_ref::text, '{}'),
		       COALESCE(src.title, ''), COALESCE(src.content_hash, ''),
		       COALESCE(src.source_revision, ''), src.status, COALESCE(src.error, ''),
		       (SELECT count(*)::int FROM rag_chunk c
		         WHERE c.workspace_id = src.workspace_id AND c.source_id = src.id),
		       array_agg(DISTINCT ss.scope_id::text ORDER BY ss.scope_id::text),
		       src.updated_at
		FROM rag_source src
		JOIN rag_scope_source ss
		  ON ss.workspace_id = src.workspace_id AND ss.source_id = src.id
		WHERE src.workspace_id = $1
		  AND src.id = $2::uuid
		  AND src.status <> 'deleted'
		  AND ss.scope_id = ANY($3::uuid[])
		GROUP BY src.id, src.workspace_id, src.source_type, src.source_ref,
		         src.title, src.content_hash, src.source_revision, src.status,
		         src.error, src.updated_at`, workspaceID, sourceID, dbScopeIDs), keyByID)
	if err != nil {
		return SourceDetail{}, err
	}

	chunks := make([]SourceChunkView, 0)
	rows, err := db.Query(ctx, `
		SELECT id::text, chunk_index, content, token_count, index_version,
		       COALESCE(metadata::text, '{}'), created_at
		FROM rag_chunk
		WHERE workspace_id = $1 AND source_id = $2::uuid
		ORDER BY chunk_index, id
		LIMIT $3`, workspaceID, sourceID, libraryChunkLimit)
	if err != nil {
		return SourceDetail{}, fmt.Errorf("list source chunks: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			chunk    SourceChunkView
			metadata string
		)
		if err := rows.Scan(
			&chunk.ID, &chunk.ChunkIndex, &chunk.Content, &chunk.TokenCount,
			&chunk.IndexVersion, &metadata, &chunk.CreatedAt,
		); err != nil {
			return SourceDetail{}, fmt.Errorf("scan source chunk: %w", err)
		}
		if strings.TrimSpace(metadata) == "" {
			metadata = "{}"
		}
		chunk.Metadata = json.RawMessage(metadata)
		chunks = append(chunks, chunk)
	}
	if err := rows.Err(); err != nil {
		return SourceDetail{}, fmt.Errorf("iterate source chunks: %w", err)
	}
	return SourceDetail{Source: source, Chunks: chunks}, nil
}

// GetRetrievalRunDetail replays one recorded run for its owning session
// creator. Hit payloads are filtered to scopes the viewer can still see.
func GetRetrievalRunDetail(ctx context.Context, db AdminDB, workspaceID, runID string, access LibraryAccess) (RetrievalRunDetail, error) {
	if db == nil {
		return RetrievalRunDetail{}, errors.New("rag library is unavailable")
	}
	hidden, err := libraryScopeParams(access)
	if err != nil {
		return RetrievalRunDetail{}, err
	}
	var (
		detail      RetrievalRunDetail
		resultsJSON string
	)
	if err := db.QueryRow(ctx, `
		SELECT r.id::text, COALESCE(r.task_id::text, ''), r.chat_session_id::text,
		       COALESCE(cs.title, ''), r.query,
		       COALESCE((SELECT array_agg(x::text ORDER BY ord)
		          FROM unnest(r.scope_ids) WITH ORDINALITY AS t(x, ord)), '{}'::text[]),
		       COALESCE((SELECT array_agg(x::text ORDER BY ord)
		          FROM unnest(r.chunk_ids) WITH ORDINALITY AS t(x, ord)), '{}'::text[]),
		       COALESCE(r.results::text, '[]'), r.policy_revision, r.created_at
		FROM rag_retrieval_run r
		JOIN chat_session cs
		  ON cs.workspace_id = r.workspace_id AND cs.id = r.chat_session_id
		 AND cs.creator_id = $3::uuid
		WHERE r.workspace_id = $1 AND r.id = $2::uuid`,
		workspaceID, runID, access.ViewerID).Scan(
		&detail.ID, &detail.TaskID, &detail.ChatSessionID, &detail.SessionTitle,
		&detail.Query, &detail.ScopeIDs, &detail.ChunkIDs,
		&resultsJSON, &detail.PolicyRevision, &detail.CreatedAt,
	); err != nil {
		return RetrievalRunDetail{}, err
	}
	if detail.ScopeIDs == nil {
		detail.ScopeIDs = []string{}
	}
	if detail.ChunkIDs == nil {
		detail.ChunkIDs = []string{}
	}

	var hits []Hit
	if err := json.Unmarshal([]byte(resultsJSON), &hits); err != nil {
		return RetrievalRunDetail{}, fmt.Errorf("decode retrieval run results: %w", err)
	}
	keyByID, _, err := visibleScopeKeys(ctx, db, workspaceID, hidden, access.ViewerID)
	if err != nil {
		return RetrievalRunDetail{}, fmt.Errorf("load rag scope keys: %w", err)
	}
	visibleKeys := make(map[string]struct{}, len(keyByID))
	for _, key := range keyByID {
		visibleKeys[key] = struct{}{}
	}
	detail.ScopeKeys = make([]string, 0, len(detail.ScopeIDs))
	for _, id := range detail.ScopeIDs {
		if key, ok := keyByID[id]; ok {
			detail.ScopeKeys = append(detail.ScopeKeys, key)
		}
	}
	detail.Hits = make([]Hit, 0, len(hits))
	for _, hit := range hits {
		if _, ok := visibleKeys[hit.Citation.ScopeKey]; !ok {
			continue
		}
		detail.Hits = append(detail.Hits, hit)
		detail.TokenCount += hit.TokenCount
	}
	if len(detail.Hits) > 0 {
		detail.Status = "ok"
	} else {
		detail.Status = "no_hits"
	}
	return detail, nil
}
