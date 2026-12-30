package handler

import (
	"net/http"
	"strings"

	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// instanceAdminForEmail compares account logins case-insensitively against the
// deployment's INSTANCE_ADMIN_EMAILS allowlist. The env list is the source of
// truth, so deleting or demoting an administrator cannot lock the operator out
// of the deployment itself.
func (h *Handler) instanceAdminForEmail(email string) bool {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return false
	}
	for _, candidate := range h.cfg.InstanceAdminEmails {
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
