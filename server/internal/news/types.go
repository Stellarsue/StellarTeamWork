package news

import (
	"context"
	"net/http"
	"time"
)

// Article is a normalized news result returned by a provider.
type Article struct {
	Title       string    `json:"title"`
	URL         string    `json:"url"`
	Description string    `json:"description,omitempty"`
	Content     string    `json:"content,omitempty"`
	Source      string    `json:"source,omitempty"`
	PublishedAt time.Time `json:"published_at,omitempty"`
	ImageURL    string    `json:"image_url,omitempty"`
	Provider    string    `json:"provider,omitempty"`
}

// Result and NewsArticle are compatibility aliases for Article.
type Result = Article
type NewsArticle = Article

// SearchRequest controls a news search. Count (or Limit) caps the number of
// results returned by each provider and by the aggregate response.
type SearchRequest struct {
	Query string    `json:"query"`
	From  time.Time `json:"from,omitempty"`
	To    time.Time `json:"to,omitempty"`
	// Since and Until are aliases useful to callers that prefer those names.
	Since time.Time `json:"since,omitempty"`
	Until time.Time `json:"until,omitempty"`
	// PublishedAfter and PublishedBefore are additional date aliases.
	PublishedAfter  time.Time `json:"published_after,omitempty"`
	PublishedBefore time.Time `json:"published_before,omitempty"`
	Count           int       `json:"count,omitempty"`
	Limit           int       `json:"limit,omitempty"`
	Days            int       `json:"days,omitempty"`
	Freshness       string    `json:"freshness,omitempty"`
	Language        string    `json:"language,omitempty"`
}

// SearchResponse is the aggregate result. Providers includes one status for
// every provider, including providers that failed while others succeeded.
type SearchResponse struct {
	Query     string           `json:"query,omitempty"`
	Articles  []Article        `json:"articles"`
	Providers []ProviderStatus `json:"providers"`
	Total     int              `json:"total"`
	// Results is an in-memory alias for callers that use search terminology.
	// It is omitted from JSON to keep the wire response unambiguous.
	Results []Article `json:"-"`
	Items   []Article `json:"-"`
}

// ProviderStatus describes one provider invocation.
type ProviderStatus struct {
	Name       string `json:"name"`
	Provider   string `json:"provider,omitempty"`
	Status     string `json:"status"`
	Success    bool   `json:"-"`
	Count      int    `json:"count"`
	Error      string `json:"error,omitempty"`
	Duration   int64  `json:"duration_ms,omitempty"`
	DurationMS int64  `json:"-"`
	LatencyMS  int64  `json:"-"`
}

// Provider searches one news source. Providers should return normalized
// Article values when possible. The engine normalizes URLs and deduplicates
// results returned by all providers.
type Provider interface {
	Search(context.Context, SearchRequest) ([]Article, error)
}

// Searcher is the aggregate search contract implemented by Engine. It is
// useful when a handler accepts a real engine or a small test double.
type Searcher interface {
	Search(context.Context, SearchRequest) (SearchResponse, error)
}

// NamedProvider optionally supplies a stable display name for provider status.
type NamedProvider interface {
	Provider
	Name() string
}

// Options controls Engine behavior.
type Options struct {
	HTTPClient      *http.Client
	MaxResults      int
	Concurrency     int
	ProviderTimeout time.Duration
	RequestTimeout  time.Duration
	SortByPublished bool
}

// ProviderOption customizes a NewsProviderConfig.
type ProviderOption func(*NewsProviderConfig)

// NewsProviderConfig configures an individual HTTP provider. Endpoint and
// HTTPClient are intentionally public so tests and private deployments can
// point a provider at an httptest server or proxy.
type NewsProviderConfig struct {
	APIKey     string
	Key        string
	Endpoint   string
	BaseURL    string
	HTTPClient *http.Client
	Client     *http.Client
	Timeout    time.Duration
}

// Config is an environment-style configuration useful for callers that want
// to construct an Engine without reading process environment variables.
type Config struct {
	Tavily  NewsProviderConfig
	Brave   NewsProviderConfig
	NewsAPI NewsProviderConfig
	Bocha   NewsProviderConfig
	// The flat fields are convenient for configuration files and preserve
	// compatibility with callers that do not need per-provider structs.
	TavilyAPIKey           string
	BraveAPIKey            string
	BraveNewsAPIKey        string
	NewsAPIKey             string
	BochaAPIKey            string
	BochaWebSearchAPIKey   string
	TavilyEndpoint         string
	BraveEndpoint          string
	BraveNewsEndpoint      string
	NewsAPIEndpoint        string
	BochaEndpoint          string
	BochaWebSearchEndpoint string
	Options                Options
}

// ProviderEndpoints collects endpoint overrides for the four built-in APIs.
type ProviderEndpoints struct {
	Tavily    string
	BraveNews string
	NewsAPI   string
	Bocha     string
}

func WithEndpoint(endpoint string) ProviderOption {
	return func(c *NewsProviderConfig) { c.Endpoint = endpoint }
}

func WithHTTPClient(client *http.Client) ProviderOption {
	return func(c *NewsProviderConfig) { c.HTTPClient = client }
}

func WithAPIKey(key string) ProviderOption {
	return func(c *NewsProviderConfig) { c.APIKey, c.Key = key, key }
}

func (r SearchRequest) count() int {
	if r.Count > 0 {
		return r.Count
	}
	if r.Limit > 0 {
		return r.Limit
	}
	return 10
}

func (r SearchRequest) from() time.Time {
	for _, t := range []time.Time{r.From, r.Since, r.PublishedAfter} {
		if !t.IsZero() {
			return t
		}
	}
	if r.Days > 0 {
		return time.Now().Add(-time.Duration(r.Days) * 24 * time.Hour)
	}
	return time.Time{}
}

func (r SearchRequest) to() time.Time {
	for _, t := range []time.Time{r.To, r.Until, r.PublishedBefore} {
		if !t.IsZero() {
			return t
		}
	}
	return time.Time{}
}
