package rag

import (
	"context"
	"errors"
	"testing"
)

type testEmbedder struct {
	err error
}

func (e testEmbedder) Embed(context.Context, []string) ([][]float32, error) {
	if e.err != nil {
		return nil, e.err
	}
	return [][]float32{{0.1, 0.2}}, nil
}

type testVectorStore struct {
	hits []VectorHit
	err  error
}

func (s testVectorStore) Upsert(context.Context, []VectorChunk) error { return nil }
func (s testVectorStore) Search(context.Context, VectorSearchRequest) ([]VectorHit, error) {
	return s.hits, s.err
}

type testRetriever struct {
	result RetrievalContext
}

func (r testRetriever) Retrieve(context.Context, RetrievalRequest) (RetrievalContext, error) {
	return r.result, nil
}

func TestHybridRetrieverUsesOnlyAllowedVectorScopes(t *testing.T) {
	allowed := Scope{Kind: ScopeSession, WorkspaceID: "ws", SessionID: "session"}
	other := Scope{Kind: ScopeSession, WorkspaceID: "ws", SessionID: "other"}
	r := NewHybridRetriever(
		testRetriever{result: RetrievalContext{Status: "lexical"}},
		testEmbedder{},
		testVectorStore{hits: []VectorHit{
			{ChunkID: "hidden", Scope: other, Content: "hidden", Score: 0.99},
			{ChunkID: "visible", Scope: allowed, Content: "visible", Score: 0.8},
		}},
	)
	got, err := r.Retrieve(context.Background(), RetrievalRequest{Query: "query", Scopes: []Scope{allowed}})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != "ok" || len(got.Hits) != 1 || got.Hits[0].Text != "visible" {
		t.Fatalf("unexpected vector result %#v", got)
	}
}

func TestHybridRetrieverFallsBackWhenVectorStoreFails(t *testing.T) {
	lexical := RetrievalContext{Status: "lexical", Hits: []Hit{{Text: "fallback"}}}
	r := NewHybridRetriever(
		testRetriever{result: lexical},
		testEmbedder{},
		testVectorStore{err: errors.New("vector unavailable")},
	)
	got, err := r.Retrieve(context.Background(), RetrievalRequest{Query: "query"})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != "lexical" || len(got.Hits) != 1 || got.Hits[0].Text != "fallback" {
		t.Fatalf("unexpected fallback result %#v", got)
	}
}

func TestHybridRetrieverWithoutVectorDependenciesUsesLexical(t *testing.T) {
	lexical := RetrievalContext{Status: "lexical"}
	r := NewHybridRetriever(testRetriever{result: lexical}, nil, nil)
	got, err := r.Retrieve(context.Background(), RetrievalRequest{Query: "query"})
	if err != nil || got.Status != "lexical" {
		t.Fatalf("unexpected lexical result %#v, err=%v", got, err)
	}
}
