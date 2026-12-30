package handler

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func normalizeInstanceAdminEmails(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		normalized := strings.ToLower(strings.TrimSpace(value))
		if normalized == "" {
			continue
		}
		if _, exists := seen[normalized]; exists {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, normalized)
	}
	return result
}

func (h *Handler) setInstanceAdminEmails(emails []string) {
	h.instanceAdminEmailsMu.Lock()
	h.instanceAdminEmails = append([]string(nil), normalizeInstanceAdminEmails(emails)...)
	h.instanceAdminEmailsMu.Unlock()
}

func (h *Handler) instanceAdminEmailsSnapshot() []string {
	h.instanceAdminEmailsMu.RLock()
	emails := append([]string(nil), h.instanceAdminEmails...)
	h.instanceAdminEmailsMu.RUnlock()
	if len(emails) > 0 {
		return emails
	}
	return normalizeInstanceAdminEmails(h.cfg.InstanceAdminEmails)
}

func (h *Handler) instanceAdminSettings(ctx context.Context) ([]string, string, error) {
	emails := normalizeInstanceAdminEmails(h.cfg.InstanceAdminEmails)
	if h.Queries == nil {
		return emails, "environment", nil
	}
	settings, err := h.Queries.GetInstanceAdminSettings(ctx)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return emails, "environment", nil
		}
		return nil, "", err
	}
	if !settings.Configured {
		return emails, "environment", nil
	}
	return normalizeInstanceAdminEmails(settings.AdminEmails), "database", nil
}

func (h *Handler) initializeInstanceAdminEmails(ctx context.Context) {
	emails, _, err := h.instanceAdminSettings(ctx)
	if err != nil {
		slog.Warn("instance admin settings unavailable, using environment allowlist", "error", err)
		emails = h.cfg.InstanceAdminEmails
	}
	h.setInstanceAdminEmails(emails)
}

// instanceAdminForEmail compares account logins case-insensitively against the
// persisted instance allowlist, falling back to INSTANCE_ADMIN_EMAILS until an
// operator saves the first database-backed configuration.
func (h *Handler) instanceAdminForEmail(email string) bool {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return false
	}
	for _, candidate := range h.instanceAdminEmailsSnapshot() {
		if strings.EqualFold(strings.TrimSpace(candidate), normalized) {
			return true
		}
	}
	return false
}

func (h *Handler) isInstanceAdminUser(user db.User) bool {
	return !user.DeletedAt.Valid && !user.DisabledAt.Valid && h.instanceAdminForEmail(user.Email)
}

// requireInstanceAdmin resolves the caller and enforces the instance-level
// allowlist. Routes additionally use RequireHumanActor so a task token cannot
// inherit an administrator's access.
func (h *Handler) requireInstanceAdmin(w http.ResponseWriter, r *http.Request) (db.User, bool) {
	userID := requestUserID(r)
	parsed, err := util.ParseUUID(userID)
	if err != nil {
		writeError(w, http.StatusForbidden, "instance administrator access required")
		return db.User{}, false
	}
	user, err := h.Queries.GetUser(r.Context(), parsed)
	if err != nil {
		writeError(w, http.StatusForbidden, "instance administrator access required")
		return db.User{}, false
	}
	if !h.isInstanceAdminUser(user) {
		writeError(w, http.StatusForbidden, "instance administrator access required")
		return db.User{}, false
	}
	return user, true
}
