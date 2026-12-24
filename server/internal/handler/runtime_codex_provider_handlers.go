package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/go-chi/chi/v5"
	obsmetrics "github.com/multica-ai/multica/server/internal/metrics"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

var codexProviderIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

func sanitizeCodexProviderURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host + strings.TrimRight(u.EscapedPath(), "/")
}

func sanitizeCodexProviders(input []protocol.CodexModelProvider) []protocol.CodexModelProvider {
	out := make([]protocol.CodexModelProvider, 0, min(len(input), 128))
	seen := make(map[string]struct{}, len(input))
	for _, provider := range input {
		id := strings.TrimSpace(provider.ID)
		if !codexProviderIDPattern.MatchString(id) {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, protocol.CodexModelProvider{
			ID:                 id,
			Name:               strings.TrimSpace(provider.Name),
			BaseURL:            sanitizeCodexProviderURL(provider.BaseURL),
			WireAPI:            strings.TrimSpace(provider.WireAPI),
			RequiresOpenAIAuth: provider.RequiresOpenAIAuth,
			SupportsWebsockets: provider.SupportsWebsockets,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (h *Handler) InitiateCodexProviderSwitch(w http.ResponseWriter, r *http.Request) {
	if h.CodexProviderSwitchStore == nil {
		writeError(w, http.StatusServiceUnavailable, "Codex provider switching is unavailable")
		return
	}
	runtimeID := chi.URLParam(r, "runtimeId")
	rt, member, ok := h.requireRuntimeReadAccess(w, r, obsmetrics.RuntimeLookupSourceRuntimeAPI, runtimeID)
	if !ok {
		return
	}
	if rt.RuntimeMode != "local" || rt.Provider != "codex" {
		writeError(w, http.StatusBadRequest, "runtime is not a local Codex runtime")
		return
	}
	if !h.canEditRuntime(r, member, rt) {
		writeError(w, http.StatusForbidden, "only runtime owners and workspace admins can switch Codex providers")
		return
	}
	var body struct {
		ProviderID string `json:"provider_id"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	body.ProviderID = strings.TrimSpace(body.ProviderID)
	if !codexProviderIDPattern.MatchString(body.ProviderID) {
		writeError(w, http.StatusBadRequest, "invalid provider_id")
		return
	}
	request, err := h.CodexProviderSwitchStore.Create(r.Context(), uuidToString(rt.ID), body.ProviderID, uuidToString(member.UserID))
	if err != nil {
		if errors.Is(err, errCodexProviderSwitchInProgress) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to enqueue Codex provider switch")
		return
	}
	h.requestDaemonPendingWork(uuidToString(rt.ID), protocol.PendingWorkKindCodexProviderSwitch)
	writeJSON(w, http.StatusOK, request)
}

func (h *Handler) GetCodexProviderSwitchRequest(w http.ResponseWriter, r *http.Request) {
	if h.CodexProviderSwitchStore == nil {
		writeError(w, http.StatusServiceUnavailable, "Codex provider switching is unavailable")
		return
	}
	runtimeID := chi.URLParam(r, "runtimeId")
	rt, member, ok := h.requireRuntimeReadAccess(w, r, obsmetrics.RuntimeLookupSourceRuntimeModelPoll, runtimeID)
	if !ok {
		return
	}
	request, err := h.CodexProviderSwitchStore.Get(r.Context(), chi.URLParam(r, "requestId"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load Codex provider switch")
		return
	}
	if request == nil || request.RuntimeID != uuidToString(rt.ID) {
		writeError(w, http.StatusNotFound, "request not found")
		return
	}
	if !h.canEditRuntime(r, member, rt) && (request.InitiatorUserID != uuidToString(member.UserID) || !h.requestIsUser(r, member.UserID)) {
		writeError(w, http.StatusForbidden, "only runtime owners, workspace admins, and the switch initiator can view this request")
		return
	}
	writeJSON(w, http.StatusOK, request)
}

func (h *Handler) ReportCodexProviderSwitch(w http.ResponseWriter, r *http.Request) {
	if h.CodexProviderSwitchStore == nil {
		writeError(w, http.StatusServiceUnavailable, "Codex provider switching is unavailable")
		return
	}
	runtimeID := chi.URLParam(r, "runtimeId")
	rt, ok := h.requireDaemonRuntimeAccess(w, r, runtimeID)
	if !ok {
		return
	}
	requestID := chi.URLParam(r, "requestId")
	existing, err := h.CodexProviderSwitchStore.Get(r.Context(), requestID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load Codex provider switch")
		return
	}
	if existing == nil || existing.RuntimeID != runtimeID {
		writeError(w, http.StatusNotFound, "request not found")
		return
	}
	if existing.Status == CodexProviderSwitchCompleted || existing.Status == CodexProviderSwitchFailed || existing.Status == CodexProviderSwitchTimeout {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
		return
	}
	var body struct {
		Status          string                        `json:"status"`
		CurrentProvider string                        `json:"current_provider"`
		Providers       []protocol.CodexModelProvider `json:"providers"`
		Error           string                        `json:"error"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	switch body.Status {
	case "completed":
		currentProvider := strings.TrimSpace(body.CurrentProvider)
		if !codexProviderIDPattern.MatchString(currentProvider) {
			writeError(w, http.StatusBadRequest, "invalid current_provider")
			return
		}
		providers := sanitizeCodexProviders(body.Providers)
		if err := h.CodexProviderSwitchStore.Complete(r.Context(), requestID, currentProvider, providers); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to persist Codex provider switch")
			return
		}
		if err := h.persistCodexProviderMetadata(r, uuidToString(rt.ID), currentProvider, providers); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to refresh runtime provider metadata")
			return
		}
		h.PublishRuntimeRefresh(uuidToString(rt.WorkspaceID), "system", "", "codex_provider_switched")
	case "failed":
		if err := h.CodexProviderSwitchStore.Fail(r.Context(), requestID, strings.TrimSpace(body.Error)); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to persist Codex provider switch")
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "invalid status")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) persistCodexProviderMetadata(r *http.Request, runtimeID string, current string, providers []protocol.CodexModelProvider) error {
	if h.DB == nil {
		return nil
	}
	patch, err := json.Marshal(map[string]any{
		"codex_model_provider":  current,
		"codex_model_providers": providers,
	})
	if err != nil {
		return err
	}
	_, err = h.DB.Exec(r.Context(), `
		UPDATE agent_runtime
		SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb, updated_at = now()
		WHERE id = $2
	`, patch, runtimeID)
	return err
}
