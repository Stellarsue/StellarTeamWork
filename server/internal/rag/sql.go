package rag

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// RowQuerier is the small database surface needed by the SQL retriever. The
// chat handler injects the existing primary database executor, keeping query
// and embedding details out of the handler package.
type RowQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

// SQLRetriever is the first storage adapter for RAG. It uses PostgreSQL's
// simple-language full text index as a deterministic baseline. The Retriever
// interface leaves room for a pgvector or external vector adapter later.
type SQLRetriever struct {
	db RowQuerier
}

func NewSQLRetriever(db RowQuerier) *SQLRetriever {
	if db == nil {
		return nil
	}
	return &SQLRetriever{db: db}
}

func (r *SQLRetriever) Retrieve(ctx context.Context, request RetrievalRequest) (RetrievalContext, error) {
	out := RetrievalContext{
		Query:          request.Query,
		PolicyRevision: request.PolicyRevision,
		Status:         "disabled",
	}
	if r == nil || r.db == nil || strings.TrimSpace(request.Query) == "" || len(request.Scopes) == 0 {
		return out, nil
	}

	ids := make([]string, 0, len(request.Scopes))
	keysByID := make(map[string]string, len(request.Scopes))
	workspaceID := ""
	for _, scope := range request.Scopes {
		if !scope.IsValid() {
			continue
		}
		if workspaceID == "" {
			workspaceID = scope.WorkspaceID
		} else if workspaceID != scope.WorkspaceID {
			return RetrievalContext{}, fmt.Errorf("rag scopes span multiple workspaces")
		}
		id, err := ensureScope(ctx, r.db, scope)
		if err != nil {
			return RetrievalContext{}, fmt.Errorf("ensure rag scope: %w", err)
		}
		ids = append(ids, id)
		keysByID[id] = scope.Key()
		out.ScopeKeys = append(out.ScopeKeys, scope.Key())
	}
	if len(ids) == 0 {
		return out, nil
	}
	dbScopeIDs, err := parseUUIDArray(ids)
	if err != nil {
		return RetrievalContext{}, fmt.Errorf("parse rag scope ids: %w", err)
	}

	limit := request.TopK
	if limit <= 0 || limit > 12 {
		limit = 8
	}
	rows, err := r.db.Query(ctx, `
		SELECT c.id::text,
		       s.id::text,
		       c.content,
		       c.token_count,
		       c.metadata,
		       s.title,
		       s.source_type,
		       membership.scope_id::text,
		       ts_rank_cd(c.search_vector, plainto_tsquery('simple', $3)) AS score
		FROM rag_scope_source membership
		JOIN rag_scope scope
		  ON scope.id = membership.scope_id
		 AND scope.workspace_id = membership.workspace_id
		 AND scope.status = 'active'
		 AND scope.enabled
		JOIN rag_source s
		  ON s.id = membership.source_id
		 AND s.workspace_id = membership.workspace_id
		 AND s.status = 'indexed'
		JOIN rag_chunk c
		  ON c.source_id = s.id
		 AND c.workspace_id = s.workspace_id
		WHERE membership.workspace_id = $1
		  AND membership.scope_id = ANY($2::uuid[])
		  AND c.search_vector @@ plainto_tsquery('simple', $3)
		ORDER BY score DESC, c.id
		LIMIT $4`, workspaceID, dbScopeIDs, request.Query, limit)
	if err != nil {
		return RetrievalContext{}, fmt.Errorf("search rag chunks: %w", err)
	}

	maxTokens := request.MaxTokens
	if maxTokens <= 0 {
		maxTokens = 2400
	}
	for rows.Next() {
		var (
			chunkID, sourceID, content, title, sourceType, scopeID string
			tokenCount                                             int
			metadata                                               []byte
			score                                                  float64
		)
		if err := rows.Scan(&chunkID, &sourceID, &content, &tokenCount, &metadata, &title, &sourceType, &scopeID, &score); err != nil {
			return RetrievalContext{}, fmt.Errorf("scan rag chunk: %w", err)
		}
		if tokenCount <= 0 {
			tokenCount = approximateTokenCount(content)
		}
		if out.TokenCount+tokenCount > maxTokens {
			break
		}
		var sourceMeta struct {
			URI string `json:"uri"`
		}
		if len(metadata) > 0 {
			_ = json.Unmarshal(metadata, &sourceMeta)
		}
		out.Hits = append(out.Hits, Hit{
			Text:       content,
			TokenCount: tokenCount,
			Citation: Citation{
				ChunkID:    chunkID,
				SourceID:   sourceID,
				SourceType: sourceType,
				Title:      title,
				URI:        sourceMeta.URI,
				ScopeKey:   keysByID[scopeID],
				Score:      score,
			},
		})
		out.TokenCount += tokenCount
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return RetrievalContext{}, fmt.Errorf("iterate rag chunks: %w", err)
	}
	// Chat transcripts are available immediately, before an asynchronous
	// ingestion worker has materialized rag_source/rag_chunk rows. The query
	// still joins through the server-created scope ids, so project and folder
	// boundaries remain enforced by the same allow-list.
	if len(out.Hits) == 0 {
		transcriptHits, err := r.retrieveTranscript(ctx, workspaceID, dbScopeIDs, keysByID, request.Query, limit)
		if err != nil {
			return RetrievalContext{}, err
		}
		for _, hit := range transcriptHits {
			if out.TokenCount+hit.TokenCount > maxTokens {
				break
			}
			out.Hits = append(out.Hits, hit)
			out.TokenCount += hit.TokenCount
		}
	}
	if len(out.Hits) > 0 {
		out.Status = "ok"
	} else {
		out.Status = "no_hits"
	}
	// Auditing is best effort. A retrieval audit write must never turn a
	// successful chat turn into a failed chat claim.
	if err := r.persistRetrievalRun(ctx, workspaceID, dbScopeIDs, request, out); err != nil {
		// The caller still receives the retrieved context. Audit storage is
		// intentionally best effort and never blocks the chat response.
		slog.Warn("persist rag retrieval run failed", "chat_session_id", sessionIDForScopes(request.Scopes), "error", err)
	}
	return out, nil
}

func sessionIDForScopes(scopes []Scope) string {
	for _, scope := range scopes {
		if scope.Kind == ScopeSession {
			return scope.SessionID
		}
	}
	return ""
}

func (r *SQLRetriever) persistRetrievalRun(ctx context.Context, workspaceID string, scopeIDs []pgtype.UUID, request RetrievalRequest, result RetrievalContext) error {
	sessionID := sessionIDForScopes(request.Scopes)
	if sessionID == "" {
		return nil
	}
	chunkIDs := make([]string, 0, len(result.Hits))
	for _, hit := range result.Hits {
		if hit.Citation.ChunkID != "" {
			chunkIDs = append(chunkIDs, hit.Citation.ChunkID)
		}
	}
	payload, err := json.Marshal(result.Hits)
	if err != nil {
		return err
	}
	dbChunkIDs, err := parseUUIDArray(chunkIDs)
	if err != nil {
		return fmt.Errorf("parse rag chunk ids: %w", err)
	}
	rows, err := r.db.Query(ctx, `
		INSERT INTO rag_retrieval_run (
			workspace_id, task_id, chat_session_id, query, scope_ids, chunk_ids, results, policy_revision
		) VALUES (
			$1, NULLIF($2, '')::uuid, $3::uuid, $4, $5::uuid[], $6::uuid[], $7::jsonb, $8
		)`, workspaceID, request.TaskID, sessionID, request.Query, scopeIDs, dbChunkIDs, payload, result.PolicyRevision)
	if err != nil {
		return err
	}
	rows.Close()
	return rows.Err()
}

func (r *SQLRetriever) retrieveTranscript(ctx context.Context, workspaceID string, scopeIDs []pgtype.UUID, keysByID map[string]string, query string, limit int) ([]Hit, error) {
	rows, err := r.db.Query(ctx, `
		WITH candidates AS (
			SELECT m.id::text AS message_id,
			       m.content,
			       GREATEST(1, char_length(m.content) / 4) AS token_count,
			       COALESCE(NULLIF(cs.title, ''), 'Chat history') AS title,
			       scope.id::text AS scope_id,
			       CASE scope.kind WHEN 'chat_session' THEN 1 WHEN 'chat_folder' THEN 2 ELSE 3 END AS scope_priority,
			       CASE
			         WHEN to_tsvector('simple', m.content) @@ plainto_tsquery('simple', $3) THEN 1.0
			         ELSE 0.1
			       END AS score,
			       m.created_at
			FROM rag_scope scope
			JOIN chat_session cs
			  ON cs.workspace_id = scope.workspace_id
			 AND (
				(scope.kind = 'chat_session' AND cs.id = scope.chat_session_id)
				OR (scope.kind = 'project' AND cs.project_id = scope.project_id)
				OR (scope.kind = 'chat_folder' AND cs.chat_folder_id = scope.chat_folder_id
				 AND (scope.project_id IS NULL OR cs.project_id = scope.project_id))
			 )
			JOIN chat_message m ON m.chat_session_id = cs.id
			WHERE scope.workspace_id = $1
			  AND scope.id = ANY($2::uuid[])
			  AND scope.status = 'active'
			  AND scope.enabled
			  AND trim(m.content) <> ''
			  AND (
				to_tsvector('simple', m.content) @@ plainto_tsquery('simple', $3)
				OR m.content ILIKE '%' || $3 || '%'
			  )
		), ranked AS (
			SELECT candidates.*,
			       row_number() OVER (PARTITION BY message_id ORDER BY scope_priority, scope_id) AS message_scope_rank
			FROM candidates
		)
		SELECT message_id, content, token_count, title, scope_id, score
		FROM ranked
		WHERE message_scope_rank = 1
		ORDER BY score DESC, created_at DESC, message_id
		LIMIT $4`, workspaceID, scopeIDs, query, limit)
	if err != nil {
		return nil, fmt.Errorf("search chat transcript for rag: %w", err)
	}
	defer rows.Close()

	hits := make([]Hit, 0, limit)
	for rows.Next() {
		var messageID, content, title, scopeID string
		var tokenCount int
		var score float64
		if err := rows.Scan(&messageID, &content, &tokenCount, &title, &scopeID, &score); err != nil {
			return nil, fmt.Errorf("scan chat transcript for rag: %w", err)
		}
		hits = append(hits, Hit{
			Text:       content,
			TokenCount: tokenCount,
			Citation: Citation{
				ChunkID:    messageID,
				SourceID:   messageID,
				SourceType: "chat_message",
				Title:      title,
				ScopeKey:   keysByID[scopeID],
				Score:      score,
			},
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate chat transcript for rag: %w", err)
	}
	return hits, nil
}

func ensureScope(ctx context.Context, db RowQuerier, scope Scope) (string, error) {
	var insertSQL string
	var args []any
	switch scope.Kind {
	case ScopeSession:
		insertSQL = `INSERT INTO rag_scope (workspace_id, kind, chat_session_id, owner_id)
			VALUES ($1, 'chat_session', $2::uuid, NULLIF($3, '')::uuid)
			ON CONFLICT DO NOTHING RETURNING id::text`
		args = []any{scope.WorkspaceID, scope.SessionID, scope.OwnerID}
	case ScopeProject:
		insertSQL = `INSERT INTO rag_scope (workspace_id, kind, project_id, owner_id)
			VALUES ($1, 'project', $2::uuid, NULLIF($3, '')::uuid)
			ON CONFLICT DO NOTHING RETURNING id::text`
		args = []any{scope.WorkspaceID, scope.ProjectID, scope.OwnerID}
	case ScopeFolder:
		insertSQL = `INSERT INTO rag_scope (workspace_id, kind, project_id, chat_folder_id, owner_id)
			VALUES ($1, 'chat_folder', NULLIF($2, '')::uuid, $3::uuid, NULLIF($4, '')::uuid)
			ON CONFLICT DO NOTHING RETURNING id::text`
		args = []any{scope.WorkspaceID, scope.ProjectID, scope.FolderID, scope.OwnerID}
	default:
		return "", fmt.Errorf("unsupported scope kind %q", scope.Kind)
	}

	rows, err := db.Query(ctx, insertSQL, args...)
	if err != nil {
		return "", err
	}
	if rows.Next() {
		var id string
		err = rows.Scan(&id)
		rows.Close()
		return id, err
	}
	rows.Close()

	var lookupSQL string
	var lookupArgs []any
	switch scope.Kind {
	case ScopeSession:
		lookupSQL = `SELECT id::text FROM rag_scope WHERE workspace_id = $1 AND kind = 'chat_session' AND chat_session_id = $2::uuid AND status <> 'deleted'`
		lookupArgs = []any{scope.WorkspaceID, scope.SessionID}
	case ScopeProject:
		lookupSQL = `SELECT id::text FROM rag_scope WHERE workspace_id = $1 AND kind = 'project' AND project_id = $2::uuid AND status <> 'deleted'`
		lookupArgs = []any{scope.WorkspaceID, scope.ProjectID}
	case ScopeFolder:
		lookupSQL = `SELECT id::text FROM rag_scope WHERE workspace_id = $1 AND kind = 'chat_folder' AND chat_folder_id = $2::uuid AND project_id IS NOT DISTINCT FROM NULLIF($3, '')::uuid AND status <> 'deleted'`
		lookupArgs = []any{scope.WorkspaceID, scope.FolderID, scope.ProjectID}
	}
	rows, err = db.Query(ctx, lookupSQL, lookupArgs...)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return "", err
		}
		return "", fmt.Errorf("rag scope was not created")
	}
	var id string
	if err := rows.Scan(&id); err != nil {
		return "", err
	}
	return id, nil
}

// EnsureScope materializes a logical scope and returns its durable id.  It is
// exported for management endpoints that need to inspect or mutate a scope
// before the first retrieval has created its row.  The scope itself must come
// from server-side access checks, never from an untrusted client selector.
func EnsureScope(ctx context.Context, db RowQuerier, scope Scope) (string, error) {
	return ensureScope(ctx, db, scope)
}

func approximateTokenCount(text string) int {
	count := len([]rune(strings.TrimSpace(text))) / 4
	if count < 1 {
		return 1
	}
	return count
}

func parseUUIDArray(values []string) ([]pgtype.UUID, error) {
	out := make([]pgtype.UUID, 0, len(values))
	for _, value := range values {
		parsed, err := uuid.Parse(value)
		if err != nil {
			return nil, err
		}
		out = append(out, pgtype.UUID{Bytes: parsed, Valid: true})
	}
	return out, nil
}
