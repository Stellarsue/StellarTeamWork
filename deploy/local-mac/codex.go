package main

import (
	"crypto/subtle"
	"net/http"
	"net/http/httputil"
	"os"
	"strings"
	"time"
)

const readerPath = "/auth/local-codex/"

var deviceKey = os.Getenv("LOCAL_CODEX_DEVICE_KEY")
var readerURL = configuredURL("LOCAL_CODEX_READER_URL", "http://host.docker.internal:47361")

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
		path := strings.TrimPrefix(r.URL.Path, readerPath)
		if r.Host == "127.0.0.1:3000" && path == "" && r.Method == "GET" {
			http.Redirect(w, r, "http://localhost:3000"+readerPath, 303)
			return
		}
		if r.Host != "localhost:3000" || r.URL.RawQuery != "" || r.URL.RawPath != "" {
			http.Error(w, "Forbidden", 403)
			return
		}
		switch path {
		case "", "app.js", "app.css":
			if r.Method != "GET" {
				http.Error(w, "Bad method", 405)
				return
			}
			if path == "" && !signedIn(r) {
				http.Redirect(w, r, "/login?local-codex=1", 303)
				return
			}
		case "index", "search", "thread":
			if r.Method != "POST" || r.Header.Get("Origin") != "http://localhost:3000" ||
				r.Header.Get("Sec-Fetch-Site") != "same-origin" || r.Header.Get("X-Multica-Local") != "1" ||
				r.Header.Get("Content-Type") != "application/json" || r.ContentLength <= 0 || r.ContentLength > 4096 {
				http.Error(w, "Forbidden", 403)
				return
			}
			if !signedIn(r) {
				http.Error(w, "Sign in", 401)
				return
			}
			c, err := r.Cookie("multica_codex_device")
			if err != nil || len(deviceKey) != 64 || subtle.ConstantTimeCompare([]byte(c.Value), []byte(deviceKey)) != 1 {
				http.Error(w, "Pair this browser", 403)
				return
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
