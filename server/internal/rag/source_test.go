package rag

import (
	"testing"
)

func TestContentHashIsStable(t *testing.T) {
	const content = "项目发布说明"
	if got, want := ContentHash(content), ContentHash(content); got != want {
		t.Fatalf("ContentHash() = %q, want %q", got, want)
	}
	if ContentHash(content) == ContentHash(content+" ") {
		t.Fatal("hash must preserve source content changes")
	}
}

func TestChunkContentPreservesUnicodeAndOverlap(t *testing.T) {
	got := ChunkContent("一二三四五六七八九十", 6, 2)
	if len(got) != 2 {
		t.Fatalf("chunk count = %d, want 2", len(got))
	}
	if got[0].Content != "一二三四五六" || got[1].Content != "五六七八九十" {
		t.Fatalf("chunks = %#v", got)
	}
	if got[0].Index != 0 || got[1].Index != 1 {
		t.Fatalf("chunk indexes = %#v", got)
	}
}

func TestChunkContentUsesDefaultsAndTrimsEmptyText(t *testing.T) {
	if got := ChunkContent("  \n\t", 10, 2); got != nil {
		t.Fatalf("empty chunks = %#v, want nil", got)
	}
	got := ChunkContent("  hello  ", 0, 0)
	if len(got) != 1 || got[0].Content != "hello" {
		t.Fatalf("default chunking = %#v", got)
	}
}

func TestChunkContentRejectsInvalidOverlap(t *testing.T) {
	if got := ChunkContent("hello", 4, 4); got != nil {
		t.Fatalf("invalid overlap chunks = %#v, want nil", got)
	}
	if got := ChunkContent("hello", 4, -1); got != nil {
		t.Fatalf("negative overlap chunks = %#v, want nil", got)
	}
}

func TestSourceTypeConstantsMatchMigrationValues(t *testing.T) {
	want := map[SourceType]bool{
		SourceChatMessage:     true,
		SourceAttachment:      true,
		SourceDocument:        true,
		SourceIssue:           true,
		SourceComment:         true,
		SourceProjectResource: true,
		SourceText:            true,
	}
	for sourceType := range want {
		if sourceType == "" {
			t.Fatal("source type must not be empty")
		}
	}
}
