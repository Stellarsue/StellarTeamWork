package daemon

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/multica-ai/multica/server/internal/util"
)

// toolOutputPreviewBudget keeps the existing byte budget for tool_result
// previews. It does not limit the full output consumed by the agent.
const toolOutputPreviewBudget = 8192

// toolImageOutputPreviewBudget is intentionally separate from the ordinary
// tool-output budget. Codex's built-in image generation returns a complete
// base64 image in the item result. Cutting that JSON at 8 KiB produces a
// syntactically invalid image that no chat renderer can recover. Keep a hard
// ceiling so a malformed or unexpectedly large provider result cannot turn a
// transcript batch into an unbounded upload.
const toolImageOutputPreviewBudget = 8 << 20

func containsInlineImage(value any, depth int) bool {
	if depth > 4 {
		return false
	}
	switch typed := value.(type) {
	case []any:
		for _, item := range typed {
			if containsInlineImage(item, depth+1) {
				return true
			}
		}
	case map[string]any:
		itemType, _ := typed["type"].(string)
		if itemType == "image_generation_call" || itemType == "imageGeneration" || itemType == "image_generation" {
			if result, ok := typed["result"].(string); ok && result != "" {
				return true
			}
		}
		if itemType == "image" {
			if source, ok := typed["source"].(map[string]any); ok {
				if data, ok := source["data"].(string); ok && data != "" {
					return true
				}
			}
			if data, ok := typed["data"].(string); ok && data != "" {
				return true
			}
		}
		for _, key := range []string{"content", "result", "output", "image"} {
			if containsInlineImage(typed[key], depth+1) {
				return true
			}
		}
	}
	return false
}

func isInlineImageToolOutput(output string) bool {
	trimmed := strings.TrimSpace(output)
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "data:image/") {
		return true
	}
	hasImageGeneration := strings.Contains(lower, "image_generation") || strings.Contains(lower, "imagegeneration")
	if len(trimmed) < 32 ||
		(!strings.Contains(lower, `"image"`) && !hasImageGeneration) ||
		(!strings.Contains(trimmed, `"data"`) && !strings.Contains(lower, "data:image/") &&
			!(hasImageGeneration && strings.Contains(trimmed, `"result"`))) {
		return false
	}
	var value any
	if err := json.Unmarshal([]byte(trimmed), &value); err != nil {
		return false
	}
	return containsInlineImage(value, 0)
}

// toolOutputPreview returns the longest complete-rune prefix within the budget,
// and whether anything was dropped to fit it. Normalize malformed UTF-8 and
// NULs with the existing persistence sanitizer first, so normalization cannot
// expand a byte-bounded preview past the budget.
//
// truncated describes the SOURCE record only: it says the remainder was never
// uploaded and cannot be recovered by scrolling or expanding. Whatever a client
// does to fit the preview on screen is a separate, reversible concern.
func toolOutputPreview(raw string) (preview string, truncated bool) {
	output := util.SanitizeTextForPostgres(raw)
	budget := toolOutputPreviewBudget
	if isInlineImageToolOutput(output) {
		budget = toolImageOutputPreviewBudget
	}
	if len(output) <= budget {
		return output, false
	}

	end := budget
	// output is valid UTF-8, so at most three continuation bytes are skipped.
	for !utf8.RuneStart(output[end]) {
		end--
	}
	return output[:end], true
}
