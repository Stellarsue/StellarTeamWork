package handler

import (
	"encoding/json"
	"net/http"
	"strings"
)

type InstanceAdminSettingsResponse struct {
	AdminEmails []string `json:"admin_emails"`
	Source      string   `json:"source"`
}

type UpdateInstanceAdminSettingsRequest struct {
	AdminEmails []string `json:"admin_emails"`
}

func (h *Handler) GetInstanceAdminSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireInstanceAdmin(w, r); !ok {
		return
	}
	emails, source, err := h.instanceAdminSettings(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load instance administrator settings")
		return
	}
	writeJSON(w, http.StatusOK, InstanceAdminSettingsResponse{
		AdminEmails: emails,
		Source:      source,
	})
}

func (h *Handler) UpdateInstanceAdminSettings(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	var request UpdateInstanceAdminSettingsRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	emails := normalizeInstanceAdminEmails(request.AdminEmails)
	if len(emails) == 0 {
		writeError(w, http.StatusBadRequest, "at least one instance administrator is required")
		return
	}
	if len(emails) > 100 {
		writeError(w, http.StatusBadRequest, "too many instance administrators")
		return
	}
	for _, email := range emails {
		if len([]rune(email)) > 320 {
			writeError(w, http.StatusBadRequest, "instance administrator login is too long")
			return
		}
	}
	requesterEmail := strings.ToLower(strings.TrimSpace(requester.Email))
	if !containsInstanceAdminEmail(emails, requesterEmail) {
		writeError(w, http.StatusForbidden, "you must keep your own login as an instance administrator")
		return
	}
	if _, err := h.Queries.UpsertInstanceAdminSettings(r.Context(), emails); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save instance administrator settings")
		return
	}
	h.setInstanceAdminEmails(emails)
	writeJSON(w, http.StatusOK, InstanceAdminSettingsResponse{
		AdminEmails: emails,
		Source:      "database",
	})
}

func containsInstanceAdminEmail(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
