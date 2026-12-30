package handler

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/multica-ai/multica/server/internal/agentsecret"
	"github.com/multica-ai/multica/server/internal/news"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const newsEngineConfigSettingsKey = "news_engine_config"

// stripNewsEngineConfig removes the private provider credential from settings
// payloads that are sent to daemons or other workspace consumers.
func stripNewsEngineConfig(settingsRaw []byte) []byte {
	if len(settingsRaw) == 0 {
		return settingsRaw
	}
	var settings map[string]json.RawMessage
	if err := json.Unmarshal(settingsRaw, &settings); err != nil {
		return settingsRaw
	}
	if _, ok := settings[newsEngineConfigSettingsKey]; !ok {
		return settingsRaw
	}
	delete(settings, newsEngineConfigSettingsKey)
	clean, err := json.Marshal(settings)
	if err != nil {
		return settingsRaw
	}
	return clean
}

type storedNewsEngineConfig struct {
	Provider string `json:"provider"`
	APIKey   string `json:"api_key"`
	Endpoint string `json:"endpoint,omitempty"`
}

type newsEngineConfigRequest struct {
	Provider string `json:"provider"`
	APIKey   string `json:"api_key,omitempty"`
	Endpoint string `json:"endpoint,omitempty"`
	Clear    bool   `json:"clear,omitempty"`
}

type newsEngineConfigResponse struct {
	Provider         string `json:"provider"`
	Endpoint         string `json:"endpoint,omitempty"`
	Configured       bool   `json:"configured"`
	APIKeyConfigured bool   `json:"api_key_configured"`
	Source           string `json:"source"`
}

func normalizeNewsProvider(value string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	switch normalized {
	case "tavily", "brave", "brave_news", "newsapi", "bocha":
		if normalized == "brave_news" {
			return "brave"
		}
		return normalized
	default:
		return ""
	}
}

func (h *Handler) newsWorkspace(r *http.Request) (db.Workspace, bool) {
	if raw := strings.TrimSpace(chi.URLParam(r, "id")); raw != "" {
		id, err := util.ParseUUID(raw)
		if err == nil {
			workspace, err := h.Queries.GetWorkspace(r.Context(), id)
			if err == nil {
				return workspace, true
			}
		}
		return db.Workspace{}, false
	}
	if raw := strings.TrimSpace(r.Header.Get("X-Workspace-ID")); raw != "" {
		id, err := util.ParseUUID(raw)
		if err == nil {
			workspace, err := h.Queries.GetWorkspace(r.Context(), id)
			if err == nil {
				return workspace, true
			}
		}
	}
	if slug := strings.TrimSpace(r.Header.Get("X-Workspace-Slug")); slug != "" {
		workspace, err := h.Queries.GetWorkspaceBySlug(r.Context(), slug)
		if err == nil {
			return workspace, true
		}
	}
	return db.Workspace{}, false
}

func decodeNewsEngineConfig(h *Handler, workspace db.Workspace) (storedNewsEngineConfig, bool, error) {
	if len(workspace.Settings) == 0 {
		return storedNewsEngineConfig{}, false, nil
	}
	var settings map[string]json.RawMessage
	if err := json.Unmarshal(workspace.Settings, &settings); err != nil {
		return storedNewsEngineConfig{}, false, err
	}
	raw, ok := settings[newsEngineConfigSettingsKey]
	if !ok || len(raw) == 0 || string(raw) == "null" {
		return storedNewsEngineConfig{}, false, nil
	}
	plain, err := h.AgentSecrets.OpenJSON(agentsecret.FieldNewsEngineConfig, workspace.ID, raw)
	if err != nil {
		return storedNewsEngineConfig{}, false, err
	}
	var config storedNewsEngineConfig
	if err := json.Unmarshal(plain, &config); err != nil {
		return storedNewsEngineConfig{}, false, err
	}
	config.Provider = normalizeNewsProvider(config.Provider)
	config.APIKey = strings.TrimSpace(config.APIKey)
	config.Endpoint = strings.TrimSpace(config.Endpoint)
	if config.Provider == "" || config.APIKey == "" {
		return storedNewsEngineConfig{}, false, nil
	}
	return config, true, nil
}

func (h *Handler) newsEngineForRequest(r *http.Request) news.Searcher {
	workspace, ok := h.newsWorkspace(r)
	if !ok {
		return h.NewsEngine
	}
	// Search is mounted on a user-scoped route, so do not let an arbitrary
	// workspace header select another workspace's provider credential.
	userID := strings.TrimSpace(requestUserID(r))
	if userID != "" {
		uid, err := util.ParseUUID(userID)
		if err != nil {
			return h.NewsEngine
		}
		if _, err := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
			UserID: uid, WorkspaceID: workspace.ID,
		}); err != nil {
			return h.NewsEngine
		}
	}
	config, configured, err := decodeNewsEngineConfig(h, workspace)
	if err != nil {
		// The environment-backed engine remains a safe fallback during a key
		// rotation or when a rolling deployment has not loaded the data key yet.
		slog.Warn("news engine workspace config unavailable", "workspace_id", uuidToString(workspace.ID), "error", err)
		return h.NewsEngine
	}
	if !configured {
		return h.NewsEngine
	}
	providerConfig := news.NewsProviderConfig{APIKey: config.APIKey, Endpoint: config.Endpoint}
	newsConfig := news.Config{Options: news.Options{RequestTimeout: 8 * time.Second}}
	switch config.Provider {
	case "tavily":
		newsConfig.Tavily = providerConfig
	case "brave":
		newsConfig.Brave = providerConfig
	case "newsapi":
		newsConfig.NewsAPI = providerConfig
	case "bocha":
		newsConfig.Bocha = providerConfig
	default:
		return h.NewsEngine
	}
	return news.NewFromConfig(newsConfig)
}

func (h *Handler) GetNewsEngineConfig(w http.ResponseWriter, r *http.Request) {
	workspace, ok := h.newsWorkspace(r)
	if !ok {
		writeError(w, http.StatusNotFound, "workspace not found")
		return
	}
	config, configured, err := decodeNewsEngineConfig(h, workspace)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read news configuration")
		return
	}
	response := newsEngineConfigResponse{Configured: configured, APIKeyConfigured: configured, Source: "workspace"}
	if configured {
		response.Provider = config.Provider
		response.Endpoint = config.Endpoint
	} else if h.NewsEngine != nil {
		response.Configured = true
		response.APIKeyConfigured = true
		response.Source = "environment"
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) UpdateNewsEngineConfig(w http.ResponseWriter, r *http.Request) {
	workspace, ok := h.newsWorkspace(r)
	if !ok {
		writeError(w, http.StatusNotFound, "workspace not found")
		return
	}
	var request newsEngineConfigRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	request.Provider = normalizeNewsProvider(request.Provider)
	request.APIKey = strings.TrimSpace(request.APIKey)
	request.Endpoint = strings.TrimSpace(request.Endpoint)
	if request.Provider == "" && !request.Clear {
		writeError(w, http.StatusBadRequest, "provider must be one of tavily, brave, newsapi or bocha")
		return
	}
	if len([]rune(request.APIKey)) > 4096 || len([]rune(request.Endpoint)) > 2048 {
		writeError(w, http.StatusBadRequest, "news configuration value is too long")
		return
	}
	if request.Endpoint != "" {
		parsed, err := url.Parse(request.Endpoint)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			writeError(w, http.StatusBadRequest, "endpoint must be an http(s) URL without credentials, query parameters or fragments")
			return
		}
	}

	settings := map[string]json.RawMessage{}
	if len(workspace.Settings) > 0 {
		if err := json.Unmarshal(workspace.Settings, &settings); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read workspace settings")
			return
		}
	}
	previous, previousConfigured, err := decodeNewsEngineConfig(h, workspace)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read existing news configuration")
		return
	}
	if request.Clear {
		delete(settings, newsEngineConfigSettingsKey)
	} else {
		if request.APIKey == "" {
			if !previousConfigured || request.Provider != previous.Provider {
				writeError(w, http.StatusBadRequest, "api_key is required when no key is configured")
				return
			}
			request.APIKey = previous.APIKey
		}
		if request.Endpoint == "" && previousConfigured && request.Provider == previous.Provider {
			request.Endpoint = previous.Endpoint
		}
		plain, err := json.Marshal(storedNewsEngineConfig{Provider: request.Provider, APIKey: request.APIKey, Endpoint: request.Endpoint})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to encode news configuration")
			return
		}
		sealed, err := h.AgentSecrets.SealJSON(agentsecret.FieldNewsEngineConfig, workspace.ID, plain)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "news configuration encryption is unavailable")
			return
		}
		settings[newsEngineConfigSettingsKey] = json.RawMessage(sealed)
	}
	settingsJSON, err := json.Marshal(settings)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to encode workspace settings")
		return
	}
	if _, err := h.Queries.UpdateWorkspace(r.Context(), db.UpdateWorkspaceParams{ID: workspace.ID, Settings: settingsJSON}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save news configuration")
		return
	}
	h.GetNewsEngineConfig(w, r)
}
