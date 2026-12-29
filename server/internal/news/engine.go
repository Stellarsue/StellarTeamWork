package news

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Engine concurrently queries its providers and combines their results.
type Engine struct {
	providers []Provider
	options   Options
}

// New constructs an Engine. The options argument is optional for convenient
// use in handlers and tests.
func New(providers []Provider, options ...Options) *Engine {
	opts := Options{}
	if len(options) > 0 {
		opts = options[0]
	}
	if opts.HTTPClient == nil {
		opts.HTTPClient = http.DefaultClient
	}
	if opts.MaxResults <= 0 {
		opts.MaxResults = 100
	}
	if opts.Concurrency <= 0 {
		opts.Concurrency = len(providers)
		if opts.Concurrency < 1 {
			opts.Concurrency = 1
		}
	}
	copyProviders := append([]Provider(nil), providers...)
	return &Engine{providers: copyProviders, options: opts}
}

// Providers returns a copy of the configured providers.
func (e *Engine) Providers() []Provider {
	if e == nil {
		return nil
	}
	return append([]Provider(nil), e.providers...)
}

// Search queries all providers concurrently. Individual provider failures are
// represented in SearchResponse.Providers, allowing healthy providers to
// return useful results. The returned error is reserved for invalid input or
// cancellation of the aggregate request.
func (e *Engine) Search(ctx context.Context, req SearchRequest) (SearchResponse, error) {
	if e == nil {
		return SearchResponse{}, errors.New("news: nil engine")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if strings.TrimSpace(req.Query) == "" {
		return SearchResponse{}, errors.New("news: query is required")
	}
	if req.Count < 0 || req.Limit < 0 {
		return SearchResponse{}, errors.New("news: count must be non-negative")
	}
	if req.Count > e.options.MaxResults {
		req.Count = e.options.MaxResults
	}
	if req.Limit > e.options.MaxResults {
		req.Limit = e.options.MaxResults
	}
	if req.From.IsZero() && !req.Since.IsZero() {
		req.From = req.Since
	}
	if req.To.IsZero() && !req.Until.IsZero() {
		req.To = req.Until
	}
	if !req.From.IsZero() && !req.To.IsZero() && req.From.After(req.To) {
		return SearchResponse{}, errors.New("news: from must not be after to")
	}

	if e.options.RequestTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, e.options.RequestTimeout)
		defer cancel()
	}
	if len(e.providers) == 0 {
		return SearchResponse{Query: req.Query, Articles: []Article{}, Results: []Article{}, Items: []Article{}, Providers: []ProviderStatus{}}, nil
	}

	type result struct {
		index    int
		name     string
		articles []Article
		err      error
		duration time.Duration
	}
	results := make([]result, len(e.providers))
	jobs := make(chan int)
	workers := e.options.Concurrency
	if workers > len(e.providers) {
		workers = len(e.providers)
	}
	var wg sync.WaitGroup
	worker := func() {
		defer wg.Done()
		for i := range jobs {
			provider := e.providers[i]
			name := providerName(provider, i)
			started := time.Now()
			callCtx := ctx
			var cancel context.CancelFunc
			if e.options.ProviderTimeout > 0 {
				callCtx, cancel = context.WithTimeout(ctx, e.options.ProviderTimeout)
			}
			articles, err := provider.Search(callCtx, req)
			if cancel != nil {
				cancel()
			}
			results[i] = result{index: i, name: name, articles: articles, err: err, duration: time.Since(started)}
		}
	}
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		go worker()
	}
	for i := range e.providers {
		select {
		case jobs <- i:
		case <-ctx.Done():
			close(jobs)
			wg.Wait()
			return SearchResponse{}, ctx.Err()
		}
	}
	close(jobs)
	wg.Wait()

	response := SearchResponse{Query: req.Query, Articles: make([]Article, 0), Providers: make([]ProviderStatus, 0, len(results))}
	seenURL := make(map[string]struct{})
	seenTitle := make(map[string]struct{})
	max := req.count()
	if max > e.options.MaxResults {
		max = e.options.MaxResults
	}
	perProvider := make([][]Article, len(results))
	for _, item := range results {
		latency := item.duration.Milliseconds()
		status := ProviderStatus{Name: item.name, Provider: item.name, Status: "ok", Success: true, Duration: latency, DurationMS: latency, LatencyMS: latency}
		if item.err != nil {
			status.Status = "error"
			status.Success = false
			status.Error = providerErrorMessage(item.err)
		}
		for _, article := range item.articles {
			if !articleInRange(article, req) {
				continue
			}
			article.URL = NormalizeURL(article.URL)
			if strings.TrimSpace(article.Title) == "" && article.URL == "" {
				continue
			}
			if article.Provider == "" {
				article.Provider = item.name
			}
			status.Count++
			urlKey := article.URL
			titleKey := normalizeTitle(article.Title)
			if (urlKey != "" && has(seenURL, urlKey)) || (titleKey != "" && has(seenTitle, titleKey)) {
				continue
			}
			if urlKey != "" {
				seenURL[urlKey] = struct{}{}
			}
			if titleKey != "" {
				seenTitle[titleKey] = struct{}{}
			}
			perProvider[item.index] = append(perProvider[item.index], article)
		}
		response.Providers = append(response.Providers, status)
	}
	// Select in round-robin order so one provider cannot consume the complete
	// result budget before other configured sources contribute.
	for offset := 0; len(response.Articles) < max; offset++ {
		added := false
		for _, articles := range perProvider {
			if offset >= len(articles) {
				continue
			}
			response.Articles = append(response.Articles, articles[offset])
			added = true
			if len(response.Articles) == max {
				break
			}
		}
		if !added {
			break
		}
	}
	response.Total = len(response.Articles)
	response.Results = response.Articles
	response.Items = response.Articles
	if e.options.SortByPublished {
		sortArticles(response.Articles)
		response.Results = response.Articles
		response.Items = response.Articles
	}
	return response, nil
}

func providerName(provider Provider, index int) string {
	if named, ok := provider.(NamedProvider); ok && strings.TrimSpace(named.Name()) != "" {
		return named.Name()
	}
	return fmt.Sprintf("provider-%d", index+1)
}

func articleInRange(article Article, req SearchRequest) bool {
	if article.PublishedAt.IsZero() {
		return true
	}
	from, to := req.from(), req.to()
	if !from.IsZero() && article.PublishedAt.Before(from) {
		return false
	}
	if !to.IsZero() && article.PublishedAt.After(to) {
		return false
	}
	return true
}

func has(m map[string]struct{}, key string) bool {
	_, ok := m[key]
	return ok
}

func providerErrorMessage(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, context.Canceled):
		return "canceled"
	default:
		return "provider request failed"
	}
}

// NewFromEnv creates an Engine from API keys and endpoint overrides in the
// process environment. Providers without an API key remain disabled.
func NewFromEnv() *Engine {
	return NewFromConfig(loadConfigFromEnv())
}

// NewFromConfig creates an Engine from explicit provider configuration.
func NewFromConfig(config Config) *Engine {
	config = normalizeConfig(config)
	providers := make([]Provider, 0, 4)
	if providerKey(config.Tavily) != "" {
		providers = append(providers, newTavily(config.Tavily))
	}
	if providerKey(config.Brave) != "" {
		providers = append(providers, newBraveNews(config.Brave))
	}
	if providerKey(config.NewsAPI) != "" {
		providers = append(providers, newNewsAPI(config.NewsAPI))
	}
	if providerKey(config.Bocha) != "" {
		providers = append(providers, newBocha(config.Bocha))
	}
	if len(providers) == 0 {
		return nil
	}
	return New(providers, config.Options)
}

func normalizeConfig(config Config) Config {
	if providerKey(config.Tavily) == "" && config.TavilyAPIKey != "" {
		config.Tavily.APIKey = config.TavilyAPIKey
	}
	if config.Tavily.Endpoint == "" {
		config.Tavily.Endpoint = config.TavilyEndpoint
	}
	if providerKey(config.Brave) == "" {
		if config.BraveAPIKey != "" {
			config.Brave.APIKey = config.BraveAPIKey
		} else {
			config.Brave.APIKey = config.BraveNewsAPIKey
		}
	}
	if config.Brave.Endpoint == "" {
		config.Brave.Endpoint = config.BraveEndpoint
		if config.Brave.Endpoint == "" {
			config.Brave.Endpoint = config.BraveNewsEndpoint
		}
	}
	if providerKey(config.NewsAPI) == "" && config.NewsAPIKey != "" {
		config.NewsAPI.APIKey = config.NewsAPIKey
	}
	if config.NewsAPI.Endpoint == "" {
		config.NewsAPI.Endpoint = config.NewsAPIEndpoint
	}
	if providerKey(config.Bocha) == "" {
		if config.BochaAPIKey != "" {
			config.Bocha.APIKey = config.BochaAPIKey
		} else {
			config.Bocha.APIKey = config.BochaWebSearchAPIKey
		}
	}
	if config.Bocha.Endpoint == "" {
		config.Bocha.Endpoint = config.BochaEndpoint
		if config.Bocha.Endpoint == "" {
			config.Bocha.Endpoint = config.BochaWebSearchEndpoint
		}
	}
	if config.Options.HTTPClient != nil {
		if config.Tavily.HTTPClient == nil {
			config.Tavily.HTTPClient = config.Options.HTTPClient
		}
		if config.Brave.HTTPClient == nil {
			config.Brave.HTTPClient = config.Options.HTTPClient
		}
		if config.NewsAPI.HTTPClient == nil {
			config.NewsAPI.HTTPClient = config.Options.HTTPClient
		}
		if config.Bocha.HTTPClient == nil {
			config.Bocha.HTTPClient = config.Options.HTTPClient
		}
	}
	return config
}

func loadConfigFromEnv() Config {
	requestTimeout := firstDuration("NEWS_SEARCH_TIMEOUT", "NEWS_REQUEST_TIMEOUT_MS")
	if requestTimeout <= 0 {
		requestTimeout = 8 * time.Second
	}
	return Config{
		Tavily:  NewsProviderConfig{APIKey: firstEnv("TAVILY_API_KEY", "TAVILY_KEY", "NEWS_TAVILY_API_KEY"), Endpoint: firstEnv("TAVILY_ENDPOINT", "NEWS_TAVILY_ENDPOINT")},
		Brave:   NewsProviderConfig{APIKey: firstEnv("BRAVE_SEARCH_API_KEY", "BRAVE_API_KEY", "BRAVE_NEWS_API_KEY", "NEWS_BRAVE_API_KEY"), Endpoint: firstEnv("BRAVE_NEWS_ENDPOINT", "BRAVE_ENDPOINT", "NEWS_BRAVE_ENDPOINT")},
		NewsAPI: NewsProviderConfig{APIKey: firstEnv("NEWSAPI_API_KEY", "NEWS_API_KEY", "NEWSAPI_KEY"), Endpoint: firstEnv("NEWSAPI_ENDPOINT", "NEWS_API_ENDPOINT", "NEWSAPI_BASE_URL")},
		Bocha:   NewsProviderConfig{APIKey: firstEnv("BOCHA_API_KEY", "BOCHA_KEY", "BOCHA_WEB_SEARCH_API_KEY", "NEWS_BOCHA_API_KEY"), Endpoint: firstEnv("BOCHA_ENDPOINT", "BOCHA_WEB_SEARCH_ENDPOINT", "NEWS_BOCHA_ENDPOINT")},
		Options: Options{
			MaxResults:     envInt("NEWS_MAX_RESULTS", 100),
			Concurrency:    envInt("NEWS_PROVIDER_CONCURRENCY", 4),
			RequestTimeout: requestTimeout,
		},
	}
}

func providerKey(c NewsProviderConfig) string {
	if c.APIKey != "" {
		return strings.TrimSpace(c.APIKey)
	}
	return strings.TrimSpace(c.Key)
}

func firstEnv(names ...string) string {
	for _, name := range names {
		if value := strings.TrimSpace(os.Getenv(name)); value != "" {
			return value
		}
	}
	return ""
}

func envInt(name string, fallback int) int {
	value, err := strconv.Atoi(strings.TrimSpace(os.Getenv(name)))
	if err != nil || value <= 0 {
		return fallback
	}
	return value
}

func envDurationMS(name string) time.Duration {
	value, err := strconv.Atoi(strings.TrimSpace(os.Getenv(name)))
	if err != nil || value <= 0 {
		return 0
	}
	return time.Duration(value) * time.Millisecond
}

func firstDuration(durationName, millisecondsName string) time.Duration {
	if raw := strings.TrimSpace(os.Getenv(durationName)); raw != "" {
		if value, err := time.ParseDuration(raw); err == nil && value > 0 {
			return value
		}
	}
	return envDurationMS(millisecondsName)
}
