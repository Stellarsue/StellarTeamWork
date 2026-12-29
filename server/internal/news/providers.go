package news

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	tavilyDefaultEndpoint  = "https://api.tavily.com/search"
	braveDefaultEndpoint   = "https://api.search.brave.com/res/v1/news/search"
	newsAPIDefaultEndpoint = "https://newsapi.org/v2/everything"
	bochaDefaultEndpoint   = "https://api.bocha.cn/v1/web-search"
)

type TavilyProvider struct {
	config NewsProviderConfig
}

type BraveNewsProvider struct {
	config NewsProviderConfig
}

type NewsAPIProvider struct {
	config NewsProviderConfig
}

type BochaWebSearchProvider struct {
	config NewsProviderConfig
}

// NewTavilyProvider constructs a Tavily provider. It accepts either a
// NewsProviderConfig, an API key string, or an API key followed by an endpoint.
func NewTavilyProvider(args ...any) *TavilyProvider {
	return newTavily(providerConfigFromArgs(tavilyDefaultEndpoint, args...))
}

func NewBraveNewsProvider(args ...any) *BraveNewsProvider {
	return newBraveNews(providerConfigFromArgs(braveDefaultEndpoint, args...))
}

func NewNewsAPIProvider(args ...any) *NewsAPIProvider {
	return newNewsAPI(providerConfigFromArgs(newsAPIDefaultEndpoint, args...))
}

func NewBochaWebSearchProvider(args ...any) *BochaWebSearchProvider {
	return newBocha(providerConfigFromArgs(bochaDefaultEndpoint, args...))
}

// Short constructor aliases are provided for callers that use provider names
// directly.
func NewTavily(args ...any) *TavilyProvider        { return NewTavilyProvider(args...) }
func NewBraveNews(args ...any) *BraveNewsProvider  { return NewBraveNewsProvider(args...) }
func NewNewsAPI(args ...any) *NewsAPIProvider      { return NewNewsAPIProvider(args...) }
func NewBocha(args ...any) *BochaWebSearchProvider { return NewBochaWebSearchProvider(args...) }
func NewBraveProvider(args ...any) *BraveNewsProvider {
	return NewBraveNewsProvider(args...)
}
func NewNewsProvider(args ...any) *NewsAPIProvider { return NewNewsAPIProvider(args...) }
func NewBochaProvider(args ...any) *BochaWebSearchProvider {
	return NewBochaWebSearchProvider(args...)
}

func newTavily(config NewsProviderConfig) *TavilyProvider {
	config = finalizeConfig(config, tavilyDefaultEndpoint)
	return &TavilyProvider{config: config}
}

func newBraveNews(config NewsProviderConfig) *BraveNewsProvider {
	config = finalizeConfig(config, braveDefaultEndpoint)
	return &BraveNewsProvider{config: config}
}

func newNewsAPI(config NewsProviderConfig) *NewsAPIProvider {
	config = finalizeConfig(config, newsAPIDefaultEndpoint)
	return &NewsAPIProvider{config: config}
}

func newBocha(config NewsProviderConfig) *BochaWebSearchProvider {
	config = finalizeConfig(config, bochaDefaultEndpoint)
	return &BochaWebSearchProvider{config: config}
}

func providerConfigFromArgs(defaultEndpoint string, args ...any) NewsProviderConfig {
	config := NewsProviderConfig{Endpoint: defaultEndpoint}
	for _, arg := range args {
		switch value := arg.(type) {
		case NewsProviderConfig:
			config = mergeConfig(config, value)
		case *NewsProviderConfig:
			if value != nil {
				config = mergeConfig(config, *value)
			}
		case string:
			if config.APIKey == "" && config.Key == "" {
				config.APIKey, config.Key = value, value
			} else {
				config.Endpoint = value
			}
		case ProviderOption:
			value(&config)
		}
	}
	return finalizeConfig(config, defaultEndpoint)
}

func mergeConfig(base, override NewsProviderConfig) NewsProviderConfig {
	if override.APIKey != "" || override.Key != "" {
		base.APIKey, base.Key = override.APIKey, override.Key
	}
	if override.Endpoint != "" {
		base.Endpoint = override.Endpoint
	}
	if override.BaseURL != "" {
		base.BaseURL = override.BaseURL
	}
	if override.HTTPClient != nil {
		base.HTTPClient = override.HTTPClient
	}
	if override.Client != nil {
		base.Client = override.Client
	}
	if override.Timeout > 0 {
		base.Timeout = override.Timeout
	}
	return base
}

func finalizeConfig(config NewsProviderConfig, defaultEndpoint string) NewsProviderConfig {
	if config.APIKey == "" {
		config.APIKey = config.Key
	}
	if config.Key == "" {
		config.Key = config.APIKey
	}
	if config.Endpoint == "" {
		config.Endpoint = config.BaseURL
	}
	if config.Endpoint == "" {
		config.Endpoint = defaultEndpoint
	}
	if config.HTTPClient == nil {
		config.HTTPClient = config.Client
	}
	if config.HTTPClient == nil {
		config.HTTPClient = http.DefaultClient
	}
	return config
}

func (p *TavilyProvider) Name() string             { return "tavily" }
func (p *BraveNewsProvider) Name() string          { return "brave_news" }
func (p *NewsAPIProvider) Name() string            { return "newsapi" }
func (p *BochaWebSearchProvider) Name() string     { return "bocha" }
func (p *TavilyProvider) Endpoint() string         { return p.config.Endpoint }
func (p *BraveNewsProvider) Endpoint() string      { return p.config.Endpoint }
func (p *NewsAPIProvider) Endpoint() string        { return p.config.Endpoint }
func (p *BochaWebSearchProvider) Endpoint() string { return p.config.Endpoint }

func (p *TavilyProvider) Search(ctx context.Context, req SearchRequest) ([]Article, error) {
	payload := map[string]any{
		"api_key":        p.config.APIKey,
		"query":          req.Query,
		"topic":          "news",
		"search_depth":   "advanced",
		"max_results":    req.count(),
		"include_answer": false,
	}
	if req.Freshness != "" {
		payload["time_range"] = tavilyTimeRange(req.Freshness)
	} else if req.Days > 0 {
		payload["time_range"] = tavilyDaysRange(req.Days)
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	data, err := doRequest(ctx, p.config, http.MethodPost, p.config.Endpoint, "application/json", body, nil)
	if err != nil {
		return nil, err
	}
	rows, err := decodeArticles(data, "results")
	if err != nil {
		return nil, err
	}
	articles := make([]Article, 0, len(rows))
	for _, row := range rows {
		article := articleFromMap(row, p.Name())
		if validArticle(article) {
			articles = append(articles, article)
		}
	}
	return articles, nil
}

func (p *BraveNewsProvider) Search(ctx context.Context, req SearchRequest) ([]Article, error) {
	endpoint, err := addQuery(p.config.Endpoint, map[string]string{"q": req.Query, "count": strconv.Itoa(req.count())})
	if err != nil {
		return nil, err
	}
	if req.Freshness != "" || req.Days > 0 {
		endpoint, _ = addQuery(endpoint, map[string]string{"freshness": braveFreshness(req.Freshness, req.Days)})
	} else if !req.from().IsZero() {
		endpoint, _ = addQuery(endpoint, map[string]string{"freshness": "pm"})
	}
	if req.Language != "" {
		endpoint, _ = addQuery(endpoint, map[string]string{"search_lang": strings.ToLower(strings.Split(req.Language, "-")[0])})
	}
	headers := http.Header{"Accept": []string{"application/json"}, "X-Subscription-Token": []string{p.config.APIKey}}
	data, err := doRequest(ctx, p.config, http.MethodGet, endpoint, "", nil, headers)
	if err != nil {
		return nil, err
	}
	rows, err := decodeArticles(data, "results")
	if err != nil {
		return nil, err
	}
	articles := make([]Article, 0, len(rows))
	for _, row := range rows {
		article := articleFromMap(row, p.Name())
		if article.Source == "" {
			article.Source = nestedString(row, "source", "name", "url")
		}
		if article.ImageURL == "" {
			article.ImageURL = nestedString(row, "thumbnail", "src", "url")
		}
		if validArticle(article) {
			articles = append(articles, article)
		}
	}
	return articles, nil
}

func (p *NewsAPIProvider) Search(ctx context.Context, req SearchRequest) ([]Article, error) {
	params := map[string]string{"q": req.Query, "pageSize": strconv.Itoa(req.count()), "sortBy": "publishedAt"}
	if !req.from().IsZero() {
		params["from"] = req.from().Format(time.RFC3339)
	}
	if !req.to().IsZero() {
		params["to"] = req.to().Format(time.RFC3339)
	}
	if req.Language != "" {
		params["language"] = strings.ToLower(strings.Split(req.Language, "-")[0])
	}
	endpoint, err := addQuery(p.config.Endpoint, params)
	if err != nil {
		return nil, err
	}
	headers := http.Header{"X-Api-Key": []string{p.config.APIKey}}
	data, err := doRequest(ctx, p.config, http.MethodGet, endpoint, "", nil, headers)
	if err != nil {
		return nil, err
	}
	rows, err := decodeArticles(data, "articles")
	if err != nil {
		return nil, err
	}
	articles := make([]Article, 0, len(rows))
	for _, row := range rows {
		article := articleFromMap(row, p.Name())
		if article.Source == "" {
			article.Source = nestedString(row, "source", "name", "url")
		}
		if validArticle(article) {
			articles = append(articles, article)
		}
	}
	return articles, nil
}

func (p *BochaWebSearchProvider) Search(ctx context.Context, req SearchRequest) ([]Article, error) {
	payload := map[string]any{"query": req.Query, "count": req.count(), "summary": true}
	if req.Freshness != "" {
		payload["freshness"] = bochaFreshness(req.Freshness)
	} else if req.Days > 0 {
		payload["freshness"] = bochaDaysRange(req.Days)
	} else {
		payload["freshness"] = "noLimit"
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	headers := http.Header{"Authorization": []string{"Bearer " + p.config.APIKey}}
	data, err := doRequest(ctx, p.config, http.MethodPost, p.config.Endpoint, "application/json", body, headers)
	if err != nil {
		return nil, err
	}
	rows, err := decodeBocha(data)
	if err != nil {
		return nil, err
	}
	articles := make([]Article, 0, len(rows))
	for _, row := range rows {
		article := articleFromMap(row, p.Name())
		if validArticle(article) {
			articles = append(articles, article)
		}
	}
	return articles, nil
}

func decodeBocha(data []byte) ([]map[string]json.RawMessage, error) {
	rows, err := decodeArticles(data, "results", "articles", "data")
	if err != nil {
		return nil, err
	}
	if len(rows) > 0 {
		return rows, nil
	}
	var root map[string]json.RawMessage
	if json.Unmarshal(data, &root) != nil {
		return rows, nil
	}
	for _, parent := range []string{"data", "webPages"} {
		value, ok := root[parent]
		if !ok {
			continue
		}
		var nested map[string]json.RawMessage
		if json.Unmarshal(value, &nested) != nil {
			continue
		}
		for _, child := range []string{"value", "results", "items"} {
			if childValue, ok := nested[child]; ok {
				var found []map[string]json.RawMessage
				if json.Unmarshal(childValue, &found) == nil {
					return found, nil
				}
			}
		}
		if childValue, ok := nested["webPages"]; ok {
			var pages map[string]json.RawMessage
			if json.Unmarshal(childValue, &pages) == nil {
				for _, child := range []string{"value", "results", "items"} {
					if rowsValue, ok := pages[child]; ok {
						var found []map[string]json.RawMessage
						if json.Unmarshal(rowsValue, &found) == nil {
							return found, nil
						}
					}
				}
			}
		}
	}
	return rows, nil
}

func addQuery(endpoint string, values map[string]string) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return "", err
	}
	query := u.Query()
	for key, value := range values {
		if value != "" {
			query.Set(key, value)
		}
	}
	u.RawQuery = query.Encode()
	return u.String(), nil
}

func doRequest(ctx context.Context, config NewsProviderConfig, method, endpoint, contentType string, body []byte, headers http.Header) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	requestCtx := ctx
	var cancel context.CancelFunc
	if config.Timeout > 0 {
		requestCtx, cancel = context.WithTimeout(ctx, config.Timeout)
		defer cancel()
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(requestCtx, method, endpoint, reader)
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	for key, values := range headers {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	resp, err := config.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, readErr := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if readErr != nil {
		return nil, readErr
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		message := strings.TrimSpace(string(data))
		if len(message) > 300 {
			message = message[:300]
		}
		if message == "" {
			message = resp.Status
		}
		return nil, fmt.Errorf("provider returned %s: %s", resp.Status, message)
	}
	return data, nil
}

func tavilyTimeRange(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "d", "day", "daily", "1d":
		return "day"
	case "w", "week", "weekly", "7d":
		return "week"
	case "m", "month", "monthly", "30d":
		return "month"
	case "y", "year", "yearly", "365d":
		return "year"
	default:
		return ""
	}
}

func tavilyDaysRange(days int) string {
	switch {
	case days <= 1:
		return "day"
	case days <= 7:
		return "week"
	case days <= 31:
		return "month"
	default:
		return "year"
	}
}

func braveFreshness(raw string, days int) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "pd", "day", "daily", "1d":
		return "pd"
	case "pw", "week", "weekly", "7d":
		return "pw"
	case "pm", "month", "monthly", "30d":
		return "pm"
	case "py", "year", "yearly", "365d":
		return "py"
	}
	if days > 0 {
		switch {
		case days <= 1:
			return "pd"
		case days <= 7:
			return "pw"
		case days <= 31:
			return "pm"
		default:
			return "py"
		}
	}
	return ""
}

func bochaFreshness(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "day", "daily", "1d", "pd":
		return "day"
	case "week", "weekly", "7d", "pw":
		return "week"
	case "month", "monthly", "30d", "pm":
		return "month"
	case "year", "yearly", "365d", "py":
		return "year"
	case "nolimit", "none", "all":
		return "noLimit"
	default:
		return "noLimit"
	}
}

func bochaDaysRange(days int) string {
	switch {
	case days <= 1:
		return "day"
	case days <= 7:
		return "week"
	case days <= 31:
		return "month"
	default:
		return "year"
	}
}
