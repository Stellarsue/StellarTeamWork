// Local-only login for one configured account. No session or key is stored here.
package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

var (
	email       = os.Getenv("LOCAL_LOGIN_ACCOUNT")
	pin         = os.Getenv("LOCAL_LOGIN_PIN")
	backendURL  = configuredURL("LOCAL_CODEX_BACKEND_URL", "http://backend:8080")
	frontendURL = configuredURL("LOCAL_CODEX_FRONTEND_URL", "http://frontend:3000")
	proxyLogin  = strings.EqualFold(os.Getenv("LOCAL_CODEX_PROXY_LOGIN"), "1") ||
		strings.EqualFold(os.Getenv("LOCAL_CODEX_PROXY_LOGIN"), "true")
	client = &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
)

func configuredURL(name, fallback string) *url.URL {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		raw = fallback
	}
	target, err := url.Parse(raw)
	if err != nil || target.Host == "" || (target.Scheme != "http" && target.Scheme != "https") || target.User != nil {
		log.Fatalf("Invalid %s", name)
	}
	target.Path = strings.TrimRight(target.Path, "/")
	target.RawQuery = ""
	target.Fragment = ""
	return target
}

func backendRequestURL(path string) string {
	target := *backendURL
	target.Path = strings.TrimRight(backendURL.Path, "/") + path
	target.RawPath = ""
	return target.String()
}

const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>登录 Stellarsue</title><link rel="icon" href="/favicon.svg">
<style>
*{box-sizing:border-box}body{margin:0;color:#19191b;background:#fafafa;font:15px system-ui,sans-serif;display:grid;min-height:100svh;place-items:center}
main{width:min(360px,90vw);text-align:center;background:white;border:1px solid #e7e7e7;border-radius:16px;padding:36px 28px;box-shadow:0 4px 20px #00000005}
h1{font-size:23px;letter-spacing:-.5px;margin:12px 0 8px}p{color:#68686e;margin:0 0 24px;font-size:14px;line-height:1.6}
button{font:inherit;cursor:pointer;border:none;border-radius:9px;background:#141416;color:white;padding:11px;width:100%}button:hover{background:#303035}
</style><main><img src="/favicon.svg" alt="Stellarsue" width="44" height="44"><h1>登录 Stellarsue</h1>
<p>使用这台电脑上的本地账号</p><form method="post"><button>进入工作台</button></form></main></html>`

func auth(r *http.Request, path string, body map[string]string) (int, []string) {
	data, _ := json.Marshal(body)
	req, _ := http.NewRequestWithContext(r.Context(), "POST", backendRequestURL("/auth/"+path), bytes.NewReader(data))
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return 503, nil
	}
	defer res.Body.Close()
	io.Copy(io.Discard, res.Body)
	return res.StatusCode, res.Header.Values("Set-Cookie")
}

func signedIn(r *http.Request) bool {
	req, _ := http.NewRequestWithContext(r.Context(), "GET", backendRequestURL("/api/me"), nil)
	if authorization := strings.TrimSpace(r.Header.Get("Authorization")); authorization != "" {
		req.Header.Set("Authorization", authorization)
	} else if c, err := r.Cookie("multica_auth"); err == nil {
		req.AddCookie(c)
	} else {
		return false
	}
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	io.Copy(io.Discard, res.Body)
	return res.StatusCode == 200
}

func show(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	io.WriteString(w, strings.Replace(page, "使用这台电脑上的本地账号", message, 1))
}

func login(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != "http://"+r.Host || (r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
		http.Error(w, "Forbidden", 403)
		return
	}
	// Only the server supplies the account. Keep Stellarsue's session issuance and rate limits.
	status, _ := auth(r, "send-code", map[string]string{"email": email})
	if status != 200 && status != 429 {
		show(w, 503, "本地登录服务暂时不可用，请稍后重试。")
		return
	}
	verified, cookies := auth(r, "verify-code", map[string]string{"email": email, "code": pin})
	if verified != 200 || len(cookies) == 0 {
		if status == 429 || verified == 429 {
			show(w, 429, "刚刚登录过，请等一分钟再试。")
			return
		}
		show(w, 503, "登录失败，请检查本地服务。")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	for _, c := range cookies {
		w.Header().Add("Set-Cookie", c)
	}
	http.SetCookie(w, &http.Cookie{Name: "multica_logged_in", Value: "1", Path: "/", MaxAge: 31536000, SameSite: http.SameSiteLaxMode})
	if r.URL.Query().Get("local-codex") == "1" {
		http.Redirect(w, r, readerPath, 303)
		return
	}
	dest := "/login"
	if r.URL.RawQuery != "" {
		dest += "?" + r.URL.RawQuery
	}
	http.Redirect(w, r, dest, 303)
}

func main() {
	if directGateway {
		addr := strings.TrimSpace(os.Getenv("LOCAL_CODEX_GATEWAY_ADDR"))
		if addr == "" {
			addr = "127.0.0.1:47362"
		}
		log.Printf("Stellarsue local Codex gateway listening on http://%s", addr)
		server := http.Server{Addr: addr, Handler: codexHandler(), ReadHeaderTimeout: 10 * time.Second}
		log.Fatal(server.ListenAndServe())
	}
	if !proxyLogin && (!regexp.MustCompile("^[0-9]{6}$").MatchString(pin) || !regexp.MustCompile("^[a-zA-Z0-9._+%-]+@[a-zA-Z0-9.-]+$").MatchString(email)) {
		log.Fatal("Invalid local login configuration")
	}
	proxy := httputil.NewSingleHostReverseProxy(frontendURL)
	director := proxy.Director
	proxy.Director = func(r *http.Request) {
		director(r)
		r.Host = frontendURL.Host
	}
	reader := codexHandler()
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "localhost:3000" && r.Host != "127.0.0.1:3000" {
			http.Error(w, "Invalid host", 403)
			return
		}
		if strings.HasPrefix(r.URL.Path, readerPath) {
			reader.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == "/login" && !proxyLogin {
			if r.Method == "GET" && r.URL.Query().Get("local-codex") == "1" && signedIn(r) {
				http.Redirect(w, r, readerPath, 303)
				return
			}
			if r.Method == "POST" {
				login(w, r)
				return
			}
			if r.Method == "GET" && !signedIn(r) {
				show(w, 200, "使用这台电脑上的本地账号")
				return
			}
		}
		proxy.ServeHTTP(w, r)
	})
	srv := http.Server{Addr: ":3000", Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
