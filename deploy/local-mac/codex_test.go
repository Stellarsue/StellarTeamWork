package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestCodexHandlerDirectBearerCORSAndReaderBoundary(t *testing.T) {
	readerKey := strings.Repeat("a", 64)
	t.Setenv("LOCAL_CODEX_READER_KEY", readerKey)

	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/me" || r.Header.Get("Authorization") != "Bearer gateway-token" {
			http.Error(w, "invalid backend request", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer backend.Close()
	reader := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/index" || r.Header.Get("Authorization") != "Bearer "+readerKey {
			http.Error(w, "invalid reader request", http.StatusUnauthorized)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != `{}` {
			http.Error(w, "invalid reader body", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"projects":[],"threads":[]}`)
	}))
	defer reader.Close()

	previousReaderURL := readerURL
	previousBackendURL := backendURL
	previousPublicOrigin := publicOrigin
	previousDirectGateway := directGateway
	t.Cleanup(func() {
		readerURL = previousReaderURL
		backendURL = previousBackendURL
		publicOrigin = previousPublicOrigin
		directGateway = previousDirectGateway
	})
	parsedReaderURL, err := url.Parse(reader.URL)
	if err != nil {
		t.Fatalf("parse reader URL: %v", err)
	}
	readerURL = parsedReaderURL
	parsedBackendURL, err := url.Parse(backend.URL)
	if err != nil {
		t.Fatalf("parse backend URL: %v", err)
	}
	backendURL = parsedBackendURL
	publicOrigin = "https://multica.example.com"
	directGateway = true

	handler := codexHandler()
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:47362/auth/local-codex/index", strings.NewReader(`{}`))
	request.Host = "127.0.0.1:47362"
	request.Header.Set("Origin", publicOrigin)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Multica-Local", "1")
	request.Header.Set("Authorization", "Bearer gateway-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("direct bearer status = %d, want 200 (body: %s)", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != publicOrigin {
		t.Fatalf("allow-origin = %q, want %q", got, publicOrigin)
	}

	bridgeRequest := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47362/auth/local-codex/bridge", nil)
	bridgeRequest.Host = "127.0.0.1:47362"
	bridgeResponse := httptest.NewRecorder()
	handler.ServeHTTP(bridgeResponse, bridgeRequest)
	if bridgeResponse.Code != http.StatusOK {
		t.Fatalf("bridge status = %d, want 200", bridgeResponse.Code)
	}
	if !strings.Contains(bridgeResponse.Body.String(), publicOrigin) {
		t.Fatalf("bridge body does not contain configured public origin")
	}
	if !strings.Contains(bridgeResponse.Body.String(), "resizeTo(1, 1)") || !strings.Contains(bridgeResponse.Body.String(), "moveTo(-10000, -10000)") {
		t.Fatalf("bridge body does not minimize the helper window")
	}
}

func TestAllowedOriginAcceptsConfiguredAndRejectsUnknownOrigins(t *testing.T) {
	if !allowedOrigin("https://multica.example.com", "https://multica.example.com", "127.0.0.1:47362") {
		t.Fatal("configured public origin was rejected")
	}
	for _, origin := range []string{"http://localhost:3000", "http://127.0.0.1:3000"} {
		if !allowedOrigin(origin, "https://multica.example.com", "127.0.0.1:47362") {
			t.Fatalf("local origin %q was rejected", origin)
		}
	}
	if allowedOrigin("https://evil.example.com", "https://multica.example.com", "127.0.0.1:47362") {
		t.Fatal("unknown origin was accepted")
	}
}

func TestDefaultReaderURLFollowsGatewayMode(t *testing.T) {
	previous := directGateway
	t.Cleanup(func() { directGateway = previous })
	directGateway = true
	if got := defaultReaderURL(); got != "http://127.0.0.1:47361" {
		t.Fatalf("direct reader URL = %q, want loopback", got)
	}
	directGateway = false
	if got := defaultReaderURL(); got != "http://host.docker.internal:47361" {
		t.Fatalf("overlay reader URL = %q, want Docker host", got)
	}
}
