package rag

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	DefaultIndexVersion = "fts-v1"
	DefaultChunkSize    = 1200
	DefaultChunkOverlap = 180
)

type SourceType string

const (
	SourceChatMessage     SourceType = "chat_message"
	SourceAttachment      SourceType = "attachment"
	SourceDocument        SourceType = "doc"
	SourceIssue           SourceType = "issue"
	SourceComment         SourceType = "comment"
	SourceProjectResource SourceType = "project_resource"
	SourceText            SourceType = "text"
)

var (
	ErrMissingSourceContent = errors.New("rag source content is required")
	ErrMissingSourceType    = errors.New("rag source type is required")
	ErrInvalidChunkConfig   = errors.New("rag chunk size and overlap are invalid")
)

// SourceInput is a normalized text source. Fetching attachment bytes, docs, or
// issue content belongs to the caller. This package only owns hashing,
// chunking, scope membership, and persistence.
type SourceInput struct {
	WorkspaceID string
	SourceType  SourceType
	SourceRef   map[string]any
	Title       string
	Revision    string
	Content     string
	Metadata    map[string]any
	Scopes      []Scope

	ChunkSize    int
	ChunkOverlap int
	IndexVersion string
}

type SourceChunk struct {
	Index      int
	Content    string
	TokenCount int
	Metadata   map[string]any
}

type SourceIndexResult struct {
	SourceID    string
	ContentHash string
	ChunkIDs    []string
	ScopeKeys   []string
	Status      string
}

// ContentHash is stable across retries and independent of the source title or
// scope membership. The same immutable text can therefore be indexed once and
// attached to multiple project or session scopes.
func ContentHash(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

// ChunkContent deterministically splits UTF-8 content by rune count. A stable
// chunker keeps source revisions reproducible and works for CJK text without
// cutting a multibyte character in half.
func ChunkContent(content string, chunkSize, overlap int) []SourceChunk {
	content = strings.TrimSpace(content)
	if content == "" {
		return nil
	}
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}
	if overlap < 0 || overlap >= chunkSize {
		return nil
	}
	runes := []rune(content)
	step := chunkSize - overlap
	chunks := make([]SourceChunk, 0, (len(runes)+step-1)/step)
	for start := 0; start < len(runes); start += step {
		end := start + chunkSize
		if end > len(runes) {
			end = len(runes)
		}
		text := strings.TrimSpace(string(runes[start:end]))
		if text != "" {
			chunks = append(chunks, SourceChunk{
				Index:      len(chunks),
				Content:    text,
				TokenCount: approximateTokenCount(text),
			})
		}
		if end == len(runes) {
			break
		}
	}
	return chunks
}

// Indexer persists normalized sources and leaves the embedding implementation
// behind a separate vector adapter. This keeps the FTS baseline usable on
// PostgreSQL installations that do not enable pgvector.
type Indexer interface {
	Index(ctx context.Context, input SourceInput) (SourceIndexResult, error)
}

// SQLIndexer writes the source, chunks, and exact scope memberships using the
// same RowQuerier abstraction as SQLRetriever. All statements bind
// workspace_id and scope ids. No client-provided scope is trusted here.
type SQLIndexer struct {
	db RowQuerier
}

func NewSQLIndexer(db RowQuerier) *SQLIndexer {
	if db == nil {
		return nil
	}
	return &SQLIndexer{db: db}
}

func (i *SQLIndexer) Index(ctx context.Context, input SourceInput) (SourceIndexResult, error) {
	if i == nil || i.db == nil {
		return SourceIndexResult{}, errors.New("rag source indexer is unavailable")
	}
	if strings.TrimSpace(input.WorkspaceID) == "" {
		return SourceIndexResult{}, ErrMissingWorkspace
	}
	if input.SourceType == "" {
		return SourceIndexResult{}, ErrMissingSourceType
	}
	content := strings.TrimSpace(input.Content)
	if content == "" {
		return SourceIndexResult{}, ErrMissingSourceContent
	}
	if input.Revision == "" {
		input.Revision = "1"
	}
	if input.IndexVersion == "" {
		input.IndexVersion = DefaultIndexVersion
	}
	if input.ChunkSize == 0 {
		input.ChunkSize = DefaultChunkSize
	}
	if input.ChunkOverlap == 0 {
		input.ChunkOverlap = DefaultChunkOverlap
	}
	if input.ChunkOverlap < 0 || input.ChunkOverlap >= input.ChunkSize {
		return SourceIndexResult{}, ErrInvalidChunkConfig
	}
	chunks := ChunkContent(content, input.ChunkSize, input.ChunkOverlap)
	if len(chunks) == 0 {
		return SourceIndexResult{}, ErrMissingSourceContent
	}

	workspaceID := input.WorkspaceID
	scopeIDs := make([]string, 0, len(input.Scopes))
	result := SourceIndexResult{ContentHash: ContentHash(content), Status: "pending"}
	for _, scope := range input.Scopes {
		if !scope.IsValid() {
			continue
		}
		if scope.WorkspaceID != workspaceID {
			return SourceIndexResult{}, fmt.Errorf("rag source scope workspace mismatch")
		}
		id, err := ensureScope(ctx, i.db, scope)
		if err != nil {
			return SourceIndexResult{}, fmt.Errorf("ensure rag source scope: %w", err)
		}
		scopeIDs = append(scopeIDs, id)
		result.ScopeKeys = append(result.ScopeKeys, scope.Key())
	}
	if len(scopeIDs) == 0 {
		return SourceIndexResult{}, errors.New("rag source requires at least one valid scope")
	}

	refJSON, err := json.Marshal(input.SourceRef)
	if err != nil {
		return SourceIndexResult{}, fmt.Errorf("marshal rag source reference: %w", err)
	}
	if input.SourceRef == nil {
		refJSON = []byte(`{}`)
	}
	sourceRows, err := i.db.Query(ctx, `
		INSERT INTO rag_source (
			workspace_id, source_type, source_ref, content_hash, source_revision,
			title, status, error
		) VALUES ($1, $2, $3::jsonb, $4, $5, $6, 'pending', NULL)
		ON CONFLICT (workspace_id, source_type, content_hash, source_revision)
		DO UPDATE SET
			source_ref = EXCLUDED.source_ref,
			title = EXCLUDED.title,
			status = 'pending',
			error = NULL,
			updated_at = now()
		RETURNING id::text`, workspaceID, string(input.SourceType), string(refJSON), result.ContentHash, input.Revision, input.Title)
	if err != nil {
		return SourceIndexResult{}, fmt.Errorf("upsert rag source: %w", err)
	}
	if !sourceRows.Next() {
		sourceRows.Close()
		return SourceIndexResult{}, errors.New("upsert rag source returned no id")
	}
	if err := sourceRows.Scan(&result.SourceID); err != nil {
		sourceRows.Close()
		return SourceIndexResult{}, fmt.Errorf("scan rag source id: %w", err)
	}
	sourceRows.Close()
	if err := sourceRows.Err(); err != nil {
		return SourceIndexResult{}, fmt.Errorf("read rag source id: %w", err)
	}

	if err := i.run(ctx, `DELETE FROM rag_chunk WHERE workspace_id = $1 AND source_id = $2::uuid AND index_version = $3`, workspaceID, result.SourceID, input.IndexVersion); err != nil {
		return i.fail(ctx, result.SourceID, fmt.Errorf("clear rag chunks: %w", err))
	}
	for _, chunk := range chunks {
		metadata, err := json.Marshal(input.Metadata)
		if err != nil {
			return i.fail(ctx, result.SourceID, fmt.Errorf("marshal rag chunk metadata: %w", err))
		}
		if input.Metadata == nil {
			metadata = []byte(`{}`)
		}
		chunkRows, err := i.db.Query(ctx, `
			INSERT INTO rag_chunk (
				workspace_id, source_id, chunk_index, content, token_count,
				metadata, index_version
			) VALUES ($1, $2::uuid, $3, $4, $5, $6::jsonb, $7)
			RETURNING id::text`, workspaceID, result.SourceID, chunk.Index, chunk.Content, chunk.TokenCount, string(metadata), input.IndexVersion)
		if err != nil {
			return i.fail(ctx, result.SourceID, fmt.Errorf("insert rag chunk: %w", err))
		}
		var chunkID string
		if !chunkRows.Next() || chunkRows.Scan(&chunkID) != nil {
			chunkRows.Close()
			return i.fail(ctx, result.SourceID, errors.New("insert rag chunk returned no id"))
		}
		chunkRows.Close()
		result.ChunkIDs = append(result.ChunkIDs, chunkID)
	}
	for _, scopeID := range scopeIDs {
		if err := i.run(ctx, `
			INSERT INTO rag_scope_source (workspace_id, scope_id, source_id)
			VALUES ($1, $2::uuid, $3::uuid)
			ON CONFLICT (scope_id, source_id) DO NOTHING`, workspaceID, scopeID, result.SourceID); err != nil {
			return i.fail(ctx, result.SourceID, fmt.Errorf("attach rag source scope: %w", err))
		}
	}
	if err := i.run(ctx, `UPDATE rag_source SET status = 'indexed', updated_at = now() WHERE workspace_id = $1 AND id = $2::uuid`, workspaceID, result.SourceID); err != nil {
		return i.fail(ctx, result.SourceID, fmt.Errorf("mark rag source indexed: %w", err))
	}
	result.Status = "indexed"
	return result, nil
}

func (i *SQLIndexer) run(ctx context.Context, query string, args ...any) error {
	rows, err := i.db.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	rows.Close()
	return rows.Err()
}

func (i *SQLIndexer) fail(ctx context.Context, sourceID string, err error) (SourceIndexResult, error) {
	_, _ = i.db.Query(ctx, `UPDATE rag_source SET status = 'failed', error = $1, updated_at = now() WHERE id = $2::uuid`, err.Error(), sourceID)
	return SourceIndexResult{SourceID: sourceID, Status: "failed"}, err
}

// EmbeddingProvider is deliberately independent of SQLIndexer. Deployments
// can add an OpenAI-compatible, local, or self-hosted embedding provider
// without forcing pgvector into the baseline migration set.
type EmbeddingProvider interface {
	Embed(ctx context.Context, texts []string) ([][]float32, error)
}

type VectorChunk struct {
	ID         string
	Scope      Scope
	Content    string
	Embedding  []float32
	TokenCount int
}

type VectorSearchRequest struct {
	QueryEmbedding []float32
	Scopes         []Scope
	TopK           int
	MaxTokens      int
}

type VectorHit struct {
	ChunkID    string
	SourceID   string
	Scope      Scope
	Content    string
	Score      float64
	TokenCount int
}

// VectorStore is the optional semantic adapter. The FTS SQLRetriever remains
// the default when this interface is not configured. Implementations must
// enforce the exact scopes in VectorSearchRequest inside the vector query.
type VectorStore interface {
	Upsert(ctx context.Context, chunks []VectorChunk) error
	Search(ctx context.Context, request VectorSearchRequest) ([]VectorHit, error)
}
