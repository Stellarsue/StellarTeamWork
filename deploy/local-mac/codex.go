package main

import (
	"crypto/subtle"
	"io"
	"net/http"
	"net/http/httputil"
	"os"
	"strings"
	"time"
)

const readerPath = "/auth/local-codex/"

var deviceKey = os.Getenv("LOCAL_CODEX_DEVICE_KEY")
var directGateway = strings.EqualFold(os.Getenv("LOCAL_CODEX_DIRECT"), "1") || strings.EqualFold(os.Getenv("LOCAL_CODEX_DIRECT"), "true")
var readerURL = configuredURL("LOCAL_CODEX_READER_URL", defaultReaderURL())
var publicOrigin = strings.TrimRight(strings.TrimSpace(os.Getenv("LOCAL_CODEX_PUBLIC_ORIGIN")), "/")

func defaultReaderURL() string {
	if directGateway {
		return "http://127.0.0.1:47361"
	}
	return "http://host.docker.internal:47361"
}

func codexHandler() http.Handler {
	readerKey := os.Getenv("LOCAL_CODEX_READER_KEY")
	proxy := httputil.NewSingleHostReverseProxy(readerURL)
	// Local data must never be routed through HTTP_PROXY.
	proxy.Transport = &http.Transport{Proxy: nil, ResponseHeaderTimeout: 30 * time.Second}
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, _ error) {
		http.Error(w, "Local Codex reader unavailable", http.StatusServiceUnavailable)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		origin := r.Header.Get("Origin")
		if origin != "" {
			configuredOrigin := publicOrigin
			if configuredOrigin == "" {
				configuredOrigin = "http://localhost:3000"
			}
			if !allowedOrigin(origin, configuredOrigin, r.Host) {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Multica-Local")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Private-Network", "true")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		path := strings.TrimPrefix(r.URL.Path, readerPath)
		if !directGateway && r.Host == "127.0.0.1:3000" && path == "" && r.Method == "GET" {
			http.Redirect(w, r, "http://localhost:3000"+readerPath, 303)
			return
		}
		if (!directGateway && path != "bridge" && r.Host != "localhost:3000") || r.URL.RawQuery != "" || r.URL.RawPath != "" {
			http.Error(w, "Forbidden", 403)
			return
		}
		switch path {
		case "bridge":
			if r.Method != "GET" {
				http.Error(w, "Bad method", 405)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			configuredOrigin := publicOrigin
			if configuredOrigin == "" {
				configuredOrigin = "http://localhost:3000"
			}
			w.Header().Set("Content-Security-Policy", localCodexBridgeCSP(configuredOrigin))
			w.Header().Set("Cross-Origin-Opener-Policy", "unsafe-none")
			_, _ = io.WriteString(w, localCodexBridgeHTML(configuredOrigin))
			return
		case "", "app.js", "app.css":
			if r.Method != "GET" {
				http.Error(w, "Bad method", 405)
				return
			}
			if path == "" && !signedIn(r) {
				http.Redirect(w, r, "/login?local-codex=1", 303)
				return
			}
		case "index", "search", "thread", "changes":
			if r.Method != "POST" || (!directGateway && r.Header.Get("Origin") != "http://localhost:3000") ||
				(!directGateway && r.Header.Get("Sec-Fetch-Site") != "same-origin") || r.Header.Get("X-Multica-Local") != "1" ||
				r.Header.Get("Content-Type") != "application/json" || r.ContentLength <= 0 || r.ContentLength > 4096 {
				http.Error(w, "Forbidden", 403)
				return
			}
			if !signedIn(r) {
				http.Error(w, "Sign in", 401)
				return
			}
			if r.Header.Get("Authorization") == "" {
				c, err := r.Cookie("multica_codex_device")
				if err != nil || len(deviceKey) != 64 || subtle.ConstantTimeCompare([]byte(c.Value), []byte(deviceKey)) != 1 {
					http.Error(w, "Pair this browser", 403)
					return
				}
			}
		default:
			http.NotFound(w, r)
			return
		}
		// Forward only the request body. No session cookies or browser credentials reach the reader.
		r.Header = make(http.Header)
		if len(readerKey) != 64 {
			http.Error(w, "Reader unavailable", 503)
			return
		}
		r.Header.Set("Authorization", "Bearer "+readerKey)
		r.Header.Set("Content-Type", "application/json")
		r.URL.Path = "/" + path
		r.Host = readerURL.Host
		proxy.ServeHTTP(w, r)
	})
}

func allowedOrigin(origin, publicOrigin, host string) bool {
	if origin == publicOrigin || origin == "http://"+host || origin == "https://"+host {
		return true
	}
	// The development Web app can reach the loopback Gateway through a
	// same-origin Next.js rewrite. The Gateway only listens on loopback, so
	// accepting these two local origins does not expose it to remote origins.
	if origin == "http://localhost:3000" || origin == "http://127.0.0.1:3000" {
		return true
	}
	return (publicOrigin == "http://localhost:3000" && origin == "http://127.0.0.1:3000") ||
		(publicOrigin == "http://127.0.0.1:3000" && origin == "http://localhost:3000")
}
