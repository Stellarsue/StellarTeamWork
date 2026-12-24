package handler

import "testing"

func TestDevelopmentHistoryConversationSummaryUsesWorkerVoice(t *testing.T) {
	summary := developmentHistoryConversationSummary(&developmentHistoryConversation{
		title:              "软著",
		requestMarkdown:    "请整理软件著作权材料",
		resolutionMarkdown: "我整理了材料并补充了文件路径。",
	})

	if summary != "软著：我整理了材料并补充了文件路径。" {
		t.Fatalf("summary = %q", summary)
	}
}

func TestNormalizeDevelopmentHistorySummaryRewritesLegacyRequestResolutionLine(t *testing.T) {
	legacy := "- **软著**：请整理软件著作权材料 → 已补充材料和文件路径。"
	got := normalizeDevelopmentHistorySummary(legacy)
	want := "1、软著：已补充材料和文件路径。"
	if got != want {
		t.Fatalf("normalized summary = %q, want %q", got, want)
	}
}

func TestNormalizeDevelopmentHistorySummaryRemovesForcedWorkerPrefix(t *testing.T) {
	legacy := "1、我完成了「软著」：已补充材料和文件路径。"
	got := normalizeDevelopmentHistorySummary(legacy)
	want := "1、软著：已补充材料和文件路径。"
	if got != want {
		t.Fatalf("normalized summary = %q, want %q", got, want)
	}
}
