package rag

import (
	"context"
	"strings"
)

// HybridRetriever composes the deterministic SQL retriever with an optional
// embedding provider and vector store. Vector dependencies are injected by the
// server bootstrap, so deployments without pgvector keep the FTS path.
// Retrieval always falls back to lexical search when the optional vector path
// is unavailable or returns an error.
type HybridRetriever struct {
	lexical  Retriever
	embedder EmbeddingProvider
	store    VectorStore
}

func NewHybridRetriever(lexical Retriever, embedder EmbeddingProvider, store VectorStore) *HybridRetriever {
	return &HybridRetriever{lexical: lexical, embedder: embedder, store: store}
}

func (r *HybridRetriever) Retrieve(ctx context.Context, request RetrievalRequest) (RetrievalContext, error) {
	if r == nil || r.store == nil || r.embedder == nil || strings.TrimSpace(request.Query) == "" {
		return retrieveLexical(ctx, r.lexical, request)
	}

	embeddings, err := r.embedder.Embed(ctx, []string{request.Query})
	if err != nil || len(embeddings) != 1 || len(embeddings[0]) == 0 {
		return retrieveLexical(ctx, r.lexical, request)
	}
	limit := request.TopK
	if limit <= 0 || limit > 12 {
		limit = 8
	}
	maxTokens := request.MaxTokens
	if maxTokens <= 0 {
		maxTokens = 2400
	}
	vectorHits, err := r.store.Search(ctx, VectorSearchRequest{
		QueryEmbedding: embeddings[0],
		Scopes:         request.Scopes,
		TopK:           limit,
		MaxTokens:      maxTokens,
	})
	if err != nil {
		return retrieveLexical(ctx, r.lexical, request)
	}

	result := RetrievalContext{
		Query:          request.Query,
		PolicyRevision: request.PolicyRevision,
		Status:         "no_hits",
		ScopeKeys:      scopeKeys(request.Scopes),
	}
	allowed := make(map[string]struct{}, len(request.Scopes))
	for _, scope := range request.Scopes {
		if scope.IsValid() {
			allowed[scope.Key()] = struct{}{}
		}
	}
	seen := make(map[string]struct{}, len(vectorHits))
	for _, hit := range vectorHits {
		if !hit.Scope.IsValid() || hit.Scope.WorkspaceID == "" {
			continue
		}
		if _, ok := allowed[hit.Scope.Key()]; !ok {
			continue
		}
		if hit.ChunkID != "" {
			if _, ok := seen[hit.ChunkID]; ok {
				continue
			}
			seen[hit.ChunkID] = struct{}{}
		}
		tokenCount := hit.TokenCount
		if tokenCount <= 0 {
			tokenCount = approximateTokenCount(hit.Content)
		}
		if result.TokenCount+tokenCount > maxTokens {
			break
		}
		result.Hits = append(result.Hits, Hit{
			Text:       hit.Content,
			TokenCount: tokenCount,
			Citation: Citation{
				ChunkID:    hit.ChunkID,
				SourceID:   hit.SourceID,
				SourceType: "vector",
				ScopeKey:   hit.Scope.Key(),
				Score:      hit.Score,
			},
		})
		result.TokenCount += tokenCount
		if len(result.Hits) >= limit {
			break
		}
	}
	if len(result.Hits) > 0 {
		result.Status = "ok"
		return result, nil
	}
	return retrieveLexical(ctx, r.lexical, request)
}

func retrieveLexical(ctx context.Context, lexical Retriever, request RetrievalRequest) (RetrievalContext, error) {
	if lexical == nil {
		return RetrievalContext{
			Query:          request.Query,
			PolicyRevision: request.PolicyRevision,
			ScopeKeys:      scopeKeys(request.Scopes),
			Status:         "disabled",
		}, nil
	}
	return lexical.Retrieve(ctx, request)
}

func scopeKeys(scopes []Scope) []string {
	keys := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		if scope.IsValid() {
			keys = append(keys, scope.Key())
		}
	}
	return keys
}

var _ Retriever = (*HybridRetriever)(nil)
