package main

import (
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	addr := envOr("LOCAL_CODEX_GATEWAY_ADDR", "127.0.0.1:47362")
	handler := localCodexHandler(localCodexConfig{
		ReaderURL:   envOr("LOCAL_CODEX_READER_URL", "http://127.0.0.1:47361"),
		BackendURL:  envOr("LOCAL_CODEX_BACKEND_URL", "http://127.0.0.1:8080"),
		PublicOrigin: envOr("LOCAL_CODEX_PUBLIC_ORIGIN", "http://localhost:3000"),
		DataDir:     envOr("LOCAL_CODEX_DATA_DIR", defaultDataDir()),
	})
	server := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("Stellarsue Windows Codex gateway listening on http://%s", addr)
	log.Fatal(server.ListenAndServe())
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
