package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeGatewaySecret(t *testing.T, dir, name, value string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(value+"\n"), 0o600); err != nil {
		t.Fatalf("write %s: %v", name, err)
	}
}

func newGatewayTestServers(t *testing.T) (backendURL, readerURL string, readerAuth *string) {
	t.Helper()
	const gatewayToken = "gateway-token"
	const readerKey = "reader-key"

	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/me" {
			http.Error(w, "unexpected backend path", http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+gatewayToken && r.Header.Get("Cookie") != "multica_auth=legacy-session" {
			http.Error(w, "missing gateway token", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(backend.Close)

	var gotReaderAuth string
	reader := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotReaderAuth = r.Header.Get("Authorization")
		if r.URL.Path != "/index" {
			http.Error(w, "unexpected reader path", http.StatusNotFound)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != `{}` {
			http.Error(w, "unexpected reader body", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"projects":[],"threads":[]}`)
	}))
	t.Cleanup(reader.Close)

	// The test only needs the configured values. Keeping the constants here
	// makes it impossible for a successful test to accidentally forward the
	// browser's gateway credential to the reader.
	_ = readerKey
	return backend.URL, reader.URL, &gotReaderAuth
}

func TestLocalCodexHandlerBearerCORSAndReaderBoundary(t *testing.T) {
	dataDir := t.TempDir()
	writeGatewaySecret(t, dataDir, "reader.key", strings.Repeat("a", 64))
	writeGatewaySecret(t, dataDir, "device.key", strings.Repeat("b", 64))
	backendURL, readerURL, gotReaderAuth := newGatewayTestServers(t)
	publicOrigin := "https://multica.example.com"

	handler := localCodexHandler(localCodexConfig{
		ReaderURL:    readerURL,
		BackendURL:   backendURL,
		PublicOrigin: publicOrigin,
		DataDir:      dataDir,
	})

	preflight := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:47362/auth/local-codex/index", nil)
	preflight.Host = "127.0.0.1:47362"
	preflight.Header.Set("Origin", publicOrigin)
	preflight.Header.Set("Access-Control-Request-Method", http.MethodPost)
	preflight.Header.Set("Access-Control-Request-Headers", "authorization, content-type, x-multica-local")
	preflightResponse := httptest.NewRecorder()
	handler.ServeHTTP(preflightResponse, preflight)
	if preflightResponse.Code != http.StatusNoContent {
		t.Fatalf("preflight status = %d, want 204", preflightResponse.Code)
	}
	if got := preflightResponse.Header().Get("Access-Control-Allow-Origin"); got != publicOrigin {
		t.Fatalf("preflight allow-origin = %q, want %q", got, publicOrigin)
	}
	if got := preflightResponse.Header().Get("Access-Control-Allow-Private-Network"); got != "true" {
		t.Fatalf("preflight allow-private-network = %q, want true", got)
	}

	bridgeRequest := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:47362/auth/local-codex/bridge", nil)
	bridgeRequest.Host = "127.0.0.1:47362"
	bridgeResponse := httptest.NewRecorder()
	handler.ServeHTTP(bridgeResponse, bridgeRequest)
	if bridgeResponse.Code != http.StatusOK {
		t.Fatalf("bridge status = %d, want 200", bridgeResponse.Code)
	}
	if got := bridgeResponse.Header().Get("Content-Security-Policy"); !strings.Contains(got, "frame-ancestors "+publicOrigin) {
		t.Fatalf("bridge CSP = %q, want public origin", got)
	}
	if !strings.Contains(bridgeResponse.Body.String(), publicOrigin) {
		t.Fatalf("bridge body does not contain configured public origin")
	}
	if !strings.Contains(bridgeResponse.Body.String(), "resizeTo(1, 1)") || !strings.Contains(bridgeResponse.Body.String(), "moveTo(-10000, -10000)") {
		t.Fatalf("bridge body does not minimize the helper window")
	}

	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:47362/auth/local-codex/index", strings.NewReader(`{}`))
	request.Host = "127.0.0.1:47362"
	request.Header.Set("Origin", publicOrigin)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Multica-Local", "1")
	request.Header.Set("Authorization", "Bearer gateway-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("bearer request status = %d, want 200 (body: %s)", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != publicOrigin {
		t.Fatalf("response allow-origin = %q, want %q", got, publicOrigin)
	}
	if *gotReaderAuth != "Bearer "+strings.Repeat("a", 64) {
		t.Fatalf("reader authorization = %q, want dedicated reader key", *gotReaderAuth)
	}

	blocked := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:47362/auth/local-codex/index", strings.NewReader(`{}`))
	blocked.Host = "127.0.0.1:47362"
	blocked.Header.Set("Origin", "https://evil.example.com")
	blocked.Header.Set("Content-Type", "application/json")
	blocked.Header.Set("X-Multica-Local", "1")
	blocked.Header.Set("Authorization", "Bearer gateway-token")
	blockedResponse := httptest.NewRecorder()
	handler.ServeHTTP(blockedResponse, blocked)
	if blockedResponse.Code != http.StatusForbidden {
		t.Fatalf("invalid origin status = %d, want 403", blockedResponse.Code)
	}
}

func TestLocalCodexHandlerKeepsLegacyDeviceCookiePairing(t *testing.T) {
	dataDir := t.TempDir()
	deviceKey := strings.Repeat("b", 64)
	writeGatewaySecret(t, dataDir, "reader.key", strings.Repeat("a", 64))
	writeGatewaySecret(t, dataDir, "device.key", deviceKey)
	backendURL, readerURL, _ := newGatewayTestServers(t)
	publicOrigin := "http://localhost:3000"

	handler := localCodexHandler(localCodexConfig{
		ReaderURL:    readerURL,
		BackendURL:   backendURL,
		PublicOrigin: publicOrigin,
		DataDir:      dataDir,
	})
	request := httptest.NewRequest(http.MethodPost, "http://localhost:3000/auth/local-codex/index", strings.NewReader(`{}`))
	request.Host = "localhost:3000"
	request.Header.Set("Origin", publicOrigin)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Multica-Local", "1")
	request.AddCookie(&http.Cookie{Name: "multica_auth", Value: "legacy-session"})
	request.AddCookie(&http.Cookie{Name: "multica_codex_device", Value: deviceKey})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("legacy cookie request status = %d, want 200 (body: %s)", response.Code, response.Body.String())
	}
}
