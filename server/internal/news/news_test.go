package news

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestNormalizeURL(t *testing.T) {
	got := NormalizeURL("HTTPS://Example.COM:443/path/?utm_source=x&id=3#section")
	if got != "https://example.com/path?id=3" {
		t.Fatalf("NormalizeURL() = %q", got)
	}
}

func TestHTTPProviders(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "Bearer bocha" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":{"webPages":{"value":[{"name":"Bocha item","url":"https://example.com/bocha"}]}}}`))
			return
		}
		if r.Method == http.MethodPost {
			var payload map[string]any
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Errorf("decode POST: %v", err)
			}
			if payload["query"] != "multica" {
				t.Errorf("query = %#v", payload["query"])
			}
			_, _ = w.Write([]byte(`{"results":[{"title":"Tavily item","url":"https://example.com/a","published_date":"2026-01-02T00:00:00Z"}]}`))
			return
		}
		if r.Header.Get("X-Subscription-Token") == "brave" {
			_, _ = w.Write([]byte(`{"results":[{"title":"Brave item","url":"https://example.com/b","description":"desc","published":"2026-01-02T00:00:00Z"}]}`))
			return
		}
		if r.Header.Get("X-Api-Key") == "newsapi" {
			_, _ = w.Write([]byte(`{"articles":[{"title":"News item","url":"https://example.com/c","source":{"name":"Example"},"publishedAt":"2026-01-02T00:00:00Z"}]}`))
			return
		}
		http.Error(w, "unexpected request", http.StatusBadRequest)
	}))
	defer server.Close()

	request := SearchRequest{Query: "multica", Count: 3}
	providers := []Provider{
		NewTavilyProvider(NewsProviderConfig{APIKey: "tavily", Endpoint: server.URL}),
		NewBraveNewsProvider(NewsProviderConfig{APIKey: "brave", Endpoint: server.URL}),
		NewNewsAPIProvider(NewsProviderConfig{APIKey: "newsapi", Endpoint: server.URL}),
		NewBochaWebSearchProvider(NewsProviderConfig{APIKey: "bocha", Endpoint: server.URL}),
	}
	for _, provider := range providers {
		articles, err := provider.Search(context.Background(), request)
		if err != nil {
			t.Fatalf("%T Search() error = %v", provider, err)
		}
		if len(articles) != 1 || articles[0].Title == "" {
			t.Fatalf("%T returned %#v", provider, articles)
		}
	}
}

type fakeProvider struct {
	name     string
	articles []Article
	err      error
	started  chan<- struct{}
	barrier  *sync.WaitGroup
}

func (p fakeProvider) Name() string { return p.name }
func (p fakeProvider) Search(_ context.Context, _ SearchRequest) ([]Article, error) {
	if p.started != nil {
		p.started <- struct{}{}
	}
	if p.barrier != nil {
		p.barrier.Wait()
	}
	return p.articles, p.err
}

func TestEngineDedupAndProviderStatus(t *testing.T) {
	engine := New([]Provider{
		fakeProvider{name: "one", articles: []Article{{Title: "Same headline", URL: "https://EXAMPLE.com/a/?utm_medium=x#part"}, {Title: "Unique", URL: "https://example.com/u"}}},
		fakeProvider{name: "two", articles: []Article{{Title: "same headline", URL: "https://elsewhere.test/duplicate"}, {Title: "Second", URL: "https://example.com/s"}}, err: context.DeadlineExceeded},
	}, Options{MaxResults: 10, Concurrency: 2})
	response, err := engine.Search(context.Background(), SearchRequest{Query: "news", Count: 10})
	if err != nil {
		t.Fatalf("Search() error = %v", err)
	}
	if len(response.Articles) != 3 {
		t.Fatalf("got %d articles, want 3: %#v", len(response.Articles), response.Articles)
	}
	if response.Articles[0].URL != "https://example.com/a" {
		t.Fatalf("URL was not normalized: %q", response.Articles[0].URL)
	}
	if len(response.Providers) != 2 || response.Providers[1].Status != "error" {
		t.Fatalf("provider status = %#v", response.Providers)
	}
	if response.Total != len(response.Articles) || len(response.Results) != len(response.Articles) {
		t.Fatalf("response totals/alias are inconsistent: %#v", response)
	}
}

func TestEngineKeepsProviderDiversity(t *testing.T) {
	engine := New([]Provider{
		fakeProvider{name: "one", articles: []Article{
			{Title: "one-1", URL: "https://one.example/1"},
			{Title: "one-2", URL: "https://one.example/2"},
		}},
		fakeProvider{name: "two", articles: []Article{
			{Title: "two-1", URL: "https://two.example/1"},
		}},
		fakeProvider{name: "three", articles: []Article{
			{Title: "three-1", URL: "https://three.example/1"},
		}},
	}, Options{MaxResults: 4, Concurrency: 3})
	response, err := engine.Search(context.Background(), SearchRequest{Query: "news", Count: 4})
	if err != nil {
		t.Fatal(err)
	}
	if len(response.Articles) != 4 {
		t.Fatalf("got %d articles, want 4: %#v", len(response.Articles), response.Articles)
	}
	providers := map[string]bool{}
	for _, article := range response.Articles {
		providers[article.Provider] = true
	}
	for _, name := range []string{"one", "two", "three"} {
		if !providers[name] {
			t.Fatalf("provider %q did not contribute: %#v", name, response.Articles)
		}
	}
}

func TestEngineRunsProvidersConcurrently(t *testing.T) {
	started := make(chan struct{}, 2)
	var barrier sync.WaitGroup
	barrier.Add(2)
	providers := []Provider{
		fakeProvider{name: "a", started: started, barrier: &barrier},
		fakeProvider{name: "b", started: started, barrier: &barrier},
	}
	engine := New(providers, Options{Concurrency: 2})
	go func() {
		for i := 0; i < 2; i++ {
			<-started
		}
		barrier.Done()
		barrier.Done()
	}()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if _, err := engine.Search(ctx, SearchRequest{Query: "parallel"}); err != nil {
		t.Fatalf("Search() error = %v", err)
	}
}

func TestNewFromEnvEndpointOverride(t *testing.T) {
	t.Setenv("TAVILY_API_KEY", "env-key")
	t.Setenv("TAVILY_ENDPOINT", "https://example.test/search")
	t.Setenv("BRAVE_API_KEY", "")
	t.Setenv("BRAVE_NEWS_API_KEY", "")
	t.Setenv("NEWS_API_KEY", "")
	t.Setenv("BOCHA_API_KEY", "")
	engine := NewFromEnv()
	if len(engine.Providers()) != 1 {
		t.Fatalf("provider count = %d", len(engine.Providers()))
	}
	provider, ok := engine.Providers()[0].(*TavilyProvider)
	if !ok || provider.Endpoint() != "https://example.test/search" {
		t.Fatalf("provider = %#v", engine.Providers()[0])
	}
}

func TestNewFromEnvDisabledWithoutKeys(t *testing.T) {
	for _, name := range []string{
		"TAVILY_API_KEY", "TAVILY_KEY", "NEWS_TAVILY_API_KEY",
		"BRAVE_SEARCH_API_KEY", "BRAVE_API_KEY", "BRAVE_NEWS_API_KEY", "NEWS_BRAVE_API_KEY",
		"NEWSAPI_API_KEY", "NEWS_API_KEY", "NEWSAPI_KEY",
		"BOCHA_API_KEY", "BOCHA_KEY", "BOCHA_WEB_SEARCH_API_KEY", "NEWS_BOCHA_API_KEY",
	} {
		t.Setenv(name, "")
	}
	if engine := NewFromEnv(); engine != nil {
		t.Fatalf("NewFromEnv() = %#v, want nil when no provider key is configured", engine)
	}
}

func TestNewsAPIRequestDateParameters(t *testing.T) {
	var query url.Values
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query = r.URL.Query()
		_, _ = w.Write([]byte(`{"articles":[]}`))
	}))
	defer server.Close()
	provider := NewNewsAPIProvider(NewsProviderConfig{APIKey: "key", Endpoint: server.URL})
	_, err := provider.Search(context.Background(), SearchRequest{Query: "q", From: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), To: time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC), Count: 7})
	if err != nil {
		t.Fatal(err)
	}
	if query.Get("q") != "q" || query.Get("pageSize") != "7" || !strings.Contains(query.Get("from"), "2026-01-01") {
		t.Fatalf("unexpected query %v", query)
	}
}
