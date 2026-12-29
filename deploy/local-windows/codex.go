package main

import (
	"crypto/subtle"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const readerPath = "/auth/local-codex/"

type localCodexConfig struct {
	ReaderURL    string
	BackendURL   string
	PublicOrigin string
	DataDir      string
}

func localCodexHandler(config localCodexConfig) http.Handler {
	target, err := url.Parse(config.ReaderURL)
	if err != nil {
		panic(err)
	}
	readerKey := readSecret(filepath.Join(config.DataDir, "reader.key"))
	deviceKey := readSecret(filepath.Join(config.DataDir, "device.key"))
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = &http.Transport{Proxy: nil, ResponseHeaderTimeout: 30 * time.Second}
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
		log.Printf("local Codex reader proxy failed: %v", err)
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
			if !allowedOrigin(origin, config.PublicOrigin, r.Host) {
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

		requestPath := r.URL.Path
		if requestPath == strings.TrimSuffix(readerPath, "/") {
			requestPath = readerPath
		}
		path := strings.TrimPrefix(requestPath, readerPath)
		if !strings.HasPrefix(requestPath, readerPath) || r.URL.RawQuery != "" || r.URL.RawPath != "" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		if path == "" && r.Method == http.MethodGet && !signedIn(r, config.BackendURL) {
			http.Redirect(w, r, config.PublicOrigin+"/login?local-codex=1", http.StatusSeeOther)
			return
		}
		switch path {
		case "bridge":
			if r.Method != http.MethodGet {
				http.Error(w, "Bad method", http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Content-Security-Policy", localCodexBridgeCSP(config.PublicOrigin))
			w.Header().Set("Cross-Origin-Opener-Policy", "unsafe-none")
			_, _ = io.WriteString(w, localCodexBridgeHTML(config.PublicOrigin))
			return
		case "", "app.js", "app.css":
			if r.Method != http.MethodGet {
				http.Error(w, "Bad method", http.StatusMethodNotAllowed)
				return
			}
		case "pair":
			if r.Method != http.MethodPost || r.Header.Get("X-Multica-Local") != "1" ||
				r.Header.Get("Content-Type") != "application/json" || r.ContentLength <= 0 || r.ContentLength > 4096 {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			if !signedIn(r, config.BackendURL) {
				http.Error(w, "Sign in", http.StatusUnauthorized)
				return
			}
			if len(deviceKey) != 64 {
				http.Error(w, "Reader unavailable", http.StatusServiceUnavailable)
				return
			}
			http.SetCookie(w, &http.Cookie{
				Name:     "multica_codex_device",
				Value:    deviceKey,
				Path:     readerPath,
				MaxAge:   30 * 24 * 60 * 60,
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"paired":true}`)
			return
		case "index", "search", "thread", "changes":
			if r.Method != http.MethodPost || r.Header.Get("X-Multica-Local") != "1" ||
				r.Header.Get("Content-Type") != "application/json" || r.ContentLength <= 0 || r.ContentLength > 4096 {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			if !signedIn(r, config.BackendURL) {
				http.Error(w, "Sign in", http.StatusUnauthorized)
				return
			}
			// Browser requests from the remote Stellarsue app carry the short-lived
			// gateway bearer directly. The device cookie remains the credential
			// for the legacy standalone local page.
			if r.Header.Get("Authorization") == "" {
				cookie, err := r.Cookie("multica_codex_device")
				if err != nil || len(deviceKey) != 64 || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(deviceKey)) != 1 {
					http.Error(w, "Pair this browser", http.StatusForbidden)
					return
				}
			}
		default:
			http.NotFound(w, r)
			return
		}

		if len(readerKey) != 64 {
			http.Error(w, "Reader unavailable", http.StatusServiceUnavailable)
			return
		}
		// Forward only the request body and a dedicated reader credential.
		r.Header = make(http.Header)
		r.Header.Set("Authorization", "Bearer "+readerKey)
		r.Header.Set("Content-Type", "application/json")
		r.URL.Path = "/" + path
		r.Host = target.Host
		proxy.ServeHTTP(w, r)
	})
}

func allowedOrigin(origin, publicOrigin, host string) bool {
	if origin == publicOrigin {
		return true
	}
	if origin == "http://"+host || origin == "https://"+host {
		return true
	}
	return (publicOrigin == "http://localhost:3000" && origin == "http://127.0.0.1:3000") ||
		(publicOrigin == "http://127.0.0.1:3000" && origin == "http://localhost:3000")
}

func signedIn(r *http.Request, backendURL string) bool {
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, strings.TrimRight(backendURL, "/")+"/api/me", nil)
	if err != nil {
		return false
	}
	if authorization := strings.TrimSpace(r.Header.Get("Authorization")); authorization != "" {
		request.Header.Set("Authorization", authorization)
	} else if cookie, cookieErr := r.Cookie("multica_auth"); cookieErr == nil {
		request.AddCookie(cookie)
	} else {
		return false
	}
	response, err := (&http.Client{Timeout: 5 * time.Second}).Do(request)
	if err != nil {
		return false
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, response.Body)
	return response.StatusCode == http.StatusOK
}

func readSecret(path string) string {
	value, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(value))
}

func defaultDataDir() string {
	if base := os.Getenv("LOCALAPPDATA"); base != "" {
		return filepath.Join(base, "Stellarsue", "LocalCodex")
	}
	base, err := os.UserConfigDir()
	if err != nil {
		base = os.TempDir()
	}
	return filepath.Join(base, "Stellarsue", "LocalCodex")
}
