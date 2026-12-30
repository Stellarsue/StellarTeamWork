package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/multica-ai/multica/server/internal/news"
)

const newsSearchBodyLimit = 64 << 10

type newsSearchInput struct {
	Query      string `json:"query"`
	Language   string `json:"language,omitempty"`
	Count      int    `json:"count,omitempty"`
	Limit      int    `json:"limit,omitempty"`
	MaxResults int    `json:"max_results,omitempty"`
	Days       int    `json:"days,omitempty"`
	Freshness  string `json:"freshness,omitempty"`
	From       string `json:"from,omitempty"`
	To         string `json:"to,omitempty"`
}

// SearchNews exposes the multi-provider news engine to authenticated users.
// Provider credentials stay on the server and are never accepted from the
// request body.
func (h *Handler) SearchNews(w http.ResponseWriter, r *http.Request) {
	engine := h.newsEngineForRequest(r)
	if engine == nil {
		writeErrorCode(w, http.StatusServiceUnavailable, "news_search_unavailable", "news search is not configured")
		return
	}

	var input newsSearchInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, newsSearchBodyLimit)).Decode(&input); err != nil {
		writeErrorCode(w, http.StatusBadRequest, "invalid_json", "invalid news search request")
		return
	}
	input.Query = strings.TrimSpace(input.Query)
	in := news.SearchRequest{
		Query:     input.Query,
		Language:  strings.TrimSpace(input.Language),
		Count:     input.Count,
		Limit:     input.Limit,
		Days:      input.Days,
		Freshness: strings.TrimSpace(input.Freshness),
	}
	if input.From != "" {
		parsed, err := parseNewsSearchTime(input.From)
		if err != nil {
			writeErrorCode(w, http.StatusBadRequest, "invalid_from", "from must be an RFC3339 timestamp or YYYY-MM-DD")
			return
		}
		in.From = parsed
	}
	if input.To != "" {
		parsed, err := parseNewsSearchTime(input.To)
		if err != nil {
			writeErrorCode(w, http.StatusBadRequest, "invalid_to", "to must be an RFC3339 timestamp or YYYY-MM-DD")
			return
		}
		// A date-only upper bound is inclusive for callers. Move it to the
		// next midnight so articles published during that day are retained.
		if len(strings.TrimSpace(input.To)) == len("2006-01-02") {
			parsed = parsed.Add(24 * time.Hour)
		}
		in.To = parsed
	}
	if input.MaxResults > 0 {
		in.Count = input.MaxResults
	}
	if in.Query == "" {
		writeErrorCode(w, http.StatusBadRequest, "missing_query", "query is required")
		return
	}
	if len([]rune(in.Query)) > 512 {
		writeErrorCode(w, http.StatusBadRequest, "query_too_long", "query must be at most 512 characters")
		return
	}
	if in.Count < 0 || in.Limit < 0 || input.MaxResults < 0 || in.Days < 0 {
		writeErrorCode(w, http.StatusBadRequest, "invalid_search_options", "count, limit and days must be non-negative")
		return
	}

	result, err := engine.Search(r.Context(), in)
	if err != nil {
		writeErrorCode(w, http.StatusBadGateway, "news_search_failed", "news providers are temporarily unavailable")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func parseNewsSearchTime(raw string) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	if value, err := time.Parse(time.RFC3339, raw); err == nil {
		return value, nil
	}
	return time.Parse("2006-01-02", raw)
}
