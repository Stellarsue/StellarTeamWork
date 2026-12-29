package news

import (
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"
	"unicode"
)

// NormalizeURL removes URL fragments and common analytics parameters while
// preserving meaningful query parameters.
func NormalizeURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return raw
	}
	u.Scheme = strings.ToLower(u.Scheme)
	u.Host = strings.ToLower(u.Host)
	if host, port, err := strings.Cut(u.Host, ":"); err {
		if (u.Scheme == "http" && port == "80") || (u.Scheme == "https" && port == "443") {
			u.Host = host
		}
	}
	u.Fragment = ""
	if u.Path == "/" {
		u.Path = ""
	} else if strings.HasSuffix(u.Path, "/") {
		u.Path = strings.TrimRight(u.Path, "/")
	}
	query := u.Query()
	for key := range query {
		lower := strings.ToLower(key)
		if strings.HasPrefix(lower, "utm_") || lower == "fbclid" || lower == "gclid" || lower == "dclid" || lower == "msclkid" || lower == "mc_cid" || lower == "mc_eid" || lower == "ref" || lower == "ref_src" {
			query.Del(key)
		}
	}
	u.RawQuery = query.Encode()
	return u.String()
}

// NormalizeArticleURL is an explicit alias for callers working with article
// terminology.
func NormalizeArticleURL(raw string) string { return NormalizeURL(raw) }

// NormalizeTitle canonicalizes whitespace and case for title deduplication.
func NormalizeTitle(title string) string { return normalizeTitle(title) }

func normalizeTitle(title string) string {
	return strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(title))), " ")
}

func sortArticles(articles []Article) {
	sort.SliceStable(articles, func(i, j int) bool {
		if articles[i].PublishedAt.IsZero() {
			return false
		}
		if articles[j].PublishedAt.IsZero() {
			return true
		}
		return articles[i].PublishedAt.After(articles[j].PublishedAt)
	})
}

func parseTime(value string) time.Time {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02", "2006-01-02 15:04:05", "Mon, 02 Jan 2006 15:04:05 MST"} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed
		}
	}
	return time.Time{}
}

func parseJSONTime(value json.RawMessage) time.Time {
	var text string
	if json.Unmarshal(value, &text) == nil {
		return parseTime(text)
	}
	var number float64
	if json.Unmarshal(value, &number) == nil && number > 0 {
		if number > 1e12 {
			number /= 1000
		}
		return time.Unix(int64(number), 0).UTC()
	}
	return time.Time{}
}

func stringValue(m map[string]json.RawMessage, names ...string) string {
	for _, name := range names {
		if value, ok := m[name]; ok {
			var text string
			if json.Unmarshal(value, &text) == nil {
				return text
			}
		}
	}
	return ""
}

func nestedString(m map[string]json.RawMessage, parent string, names ...string) string {
	value, ok := m[parent]
	if !ok {
		return ""
	}
	var nested map[string]json.RawMessage
	if json.Unmarshal(value, &nested) != nil {
		return ""
	}
	return stringValue(nested, names...)
}

func decodeArticles(data []byte, keys ...string) ([]map[string]json.RawMessage, error) {
	var root map[string]json.RawMessage
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}
	for _, key := range keys {
		value, ok := root[key]
		if !ok {
			continue
		}
		var rows []map[string]json.RawMessage
		if json.Unmarshal(value, &rows) == nil {
			return rows, nil
		}
		var nested map[string]json.RawMessage
		if json.Unmarshal(value, &nested) == nil {
			for _, child := range []string{"results", "value", "articles", "data"} {
				if childValue, ok := nested[child]; ok {
					if json.Unmarshal(childValue, &rows) == nil {
						return rows, nil
					}
				}
			}
		}
	}
	return []map[string]json.RawMessage{}, nil
}

func titleFrom(m map[string]json.RawMessage) string {
	return strings.TrimSpace(stringValue(m, "title", "name", "headline"))
}

func descriptionFrom(m map[string]json.RawMessage) string {
	return strings.TrimSpace(stringValue(m, "description", "snippet", "content", "summary", "abstract"))
}

func urlFrom(m map[string]json.RawMessage) string {
	return strings.TrimSpace(stringValue(m, "url", "link", "web_url"))
}

func publishedFrom(m map[string]json.RawMessage) time.Time {
	for _, name := range []string{"published_at", "publishedAt", "published_date", "publishedDate", "published", "date", "datePublished", "dateLastCrawled", "created_at"} {
		if raw, ok := m[name]; ok {
			if parsed := parseJSONTime(raw); !parsed.IsZero() {
				return parsed
			}
		}
	}
	return time.Time{}
}

func articleFromMap(m map[string]json.RawMessage, provider string) Article {
	articleURL := NormalizeURL(urlFrom(m))
	source := strings.TrimSpace(stringValue(m, "source", "source_name"))
	if source == "" && articleURL != "" {
		if parsed, err := url.Parse(articleURL); err == nil {
			source = parsed.Hostname()
		}
	}
	return Article{
		Title:       titleFrom(m),
		URL:         articleURL,
		Description: descriptionFrom(m),
		Content:     strings.TrimSpace(stringValue(m, "content", "raw_content")),
		Source:      source,
		PublishedAt: publishedFrom(m),
		ImageURL:    strings.TrimSpace(stringValue(m, "image", "image_url", "thumbnail")),
		Provider:    provider,
	}
}

func validArticle(article Article) bool {
	return article.Title != "" || article.URL != ""
}

func hasControl(s string) bool {
	for _, r := range s {
		if unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' {
			return true
		}
	}
	return false
}
