package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/news"
)

type fakeNewsEngine struct {
	request  news.SearchRequest
	response news.SearchResponse
	err      error
}

func (f *fakeNewsEngine) Search(_ context.Context, request news.SearchRequest) (news.SearchResponse, error) {
	f.request = request
	return f.response, f.err
}

func TestSearchNews(t *testing.T) {
	engine := &fakeNewsEngine{response: news.SearchResponse{Total: 1}}
	h := &Handler{NewsEngine: engine}
	req := httptest.NewRequest(http.MethodPost, "/api/news/search", strings.NewReader(`{"query":" AI ","language":"zh-CN","max_results":5}`))
	res := httptest.NewRecorder()

	h.SearchNews(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", res.Code, res.Body.String())
	}
	if engine.request.Query != "AI" || engine.request.Language != "zh-CN" || engine.request.Count != 5 {
		t.Fatalf("request = %+v", engine.request)
	}
	var body news.SearchResponse
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Total != 1 {
		t.Fatalf("response = %+v", body)
	}
}

func TestSearchNewsValidation(t *testing.T) {
	cases := []struct {
		name string
		body string
		code int
	}{
		{name: "missing query", body: `{}`, code: http.StatusBadRequest},
		{name: "invalid json", body: `{`, code: http.StatusBadRequest},
		{name: "too long", body: `{"query":"` + strings.Repeat("a", 513) + `"}`, code: http.StatusBadRequest},
		{name: "invalid from", body: `{"query":"AI","from":"tomorrow"}`, code: http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := &Handler{NewsEngine: &fakeNewsEngine{}}
			res := httptest.NewRecorder()
			h.SearchNews(res, httptest.NewRequest(http.MethodPost, "/api/news/search", strings.NewReader(tc.body)))
			if res.Code != tc.code {
				t.Fatalf("status = %d, want %d: %s", res.Code, tc.code, res.Body.String())
			}
		})
	}
}

func TestSearchNewsProviderFailure(t *testing.T) {
	h := &Handler{NewsEngine: &fakeNewsEngine{err: errors.New("upstream failure")}}
	res := httptest.NewRecorder()
	h.SearchNews(res, httptest.NewRequest(http.MethodPost, "/api/news/search", strings.NewReader(`{"query":"AI"}`)))
	if res.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", res.Code)
	}
	if strings.Contains(res.Body.String(), "upstream failure") {
		t.Fatal("provider error must not be exposed")
	}
}

func TestSearchNewsUnavailable(t *testing.T) {
	h := &Handler{}
	res := httptest.NewRecorder()
	h.SearchNews(res, httptest.NewRequest(http.MethodPost, "/api/news/search", strings.NewReader(`{"query":"AI"}`)))
	if res.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", res.Code)
	}
}
