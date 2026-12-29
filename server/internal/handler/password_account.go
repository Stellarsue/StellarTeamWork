package handler

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// CreatePasswordAccountRequest provisions a local account directly. The
// account value is stored in the user's email column for compatibility with
// existing identity and JWT payloads. It can be an email address or a local
// account name.
type CreatePasswordAccountRequest struct {
	Username    string `json:"username"`
	Account     string `json:"account,omitempty"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
	Name        string `json:"name,omitempty"`
	Role        string `json:"role"`
}

// CreatePasswordAccount creates a user, password credential, and workspace
// membership in one transaction. Only workspace owners and admins can call
// this endpoint. The password is hashed by PostgreSQL's pgcrypto extension.
func (h *Handler) CreatePasswordAccount(w http.ResponseWriter, r *http.Request) {
	workspaceID := workspaceIDFromURL(r, "id")
	requester, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return
	}
	if !roleAllowed(requester.Role, "owner", "admin") {
		writeError(w, http.StatusForbidden, "insufficient permissions")
		return
	}

	var req CreatePasswordAccountRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	username := strings.TrimSpace(req.Username)
	if username == "" {
		username = strings.TrimSpace(req.Account)
	}
	username = strings.ToLower(username)
	if username == "" {
		writeError(w, http.StatusBadRequest, "username is required")
		return
	}
	if len(username) > 320 {
		writeError(w, http.StatusBadRequest, "username is too long")
		return
	}
	if req.Password == "" {
		writeError(w, http.StatusBadRequest, "password is required")
		return
	}
	// bcrypt only uses the first 72 bytes. Rejecting longer values avoids a
	// surprising credential collision where two passwords would authenticate
	// identically after truncation.
	if len([]byte(req.Password)) > 72 {
		writeError(w, http.StatusBadRequest, "password is too long")
		return
	}

	role, valid := normalizeMemberRole(req.Role)
	if !valid || role == "owner" || projectaccess.IsGuestRole(role) {
		writeError(w, http.StatusBadRequest, "role must be admin or member")
		return
	}

	name := strings.TrimSpace(req.DisplayName)
	if name == "" {
		name = strings.TrimSpace(req.Name)
	}
	if name == "" {
		name = username
	}

	limit, err := h.memberLimitFor(r.Context(), requester.WorkspaceID, role, false)
	if err != nil {
		if isLimitReached(err) {
			writeLimitReached(w, err)
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := h.Queries.WithTx(tx)
	if err := limit.lock(r.Context(), qtx); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}
	limitAdmission, err := limit.admit(r.Context(), qtx)
	if err != nil {
		_ = tx.Rollback(r.Context())
		limitAdmission.record(r.Context())
		if isLimitReached(err) {
			writeLimitReached(w, err)
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}

	user, err := qtx.CreatePasswordUser(r.Context(), db.CreatePasswordUserParams{
		Name:     name,
		Username: username,
		Password: req.Password,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "an account with this username already exists")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}

	member, err := qtx.CreateMember(r.Context(), db.CreateMemberParams{
		WorkspaceID: requester.WorkspaceID,
		UserID:      user.ID,
		Role:        role,
	})
	if err != nil {
		if isUniqueViolation(err) {
			writeError(w, http.StatusConflict, "account is already a member of this workspace")
			return
		}
		if isNotFound(err) {
			writeErrorCode(w, http.StatusConflict, workspaceDeletionPendingCode, workspaceDeletionPendingMessage)
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to create account membership")
		return
	}
	onboardedUser, err := qtx.MarkUserOnboarded(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to initialize account")
		return
	}
	user = onboardedUser

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create account")
		return
	}
	limitAdmission.record(r.Context())

	memberResponse := h.memberWithUserResponse(member, user)
	wsID := uuidToString(requester.WorkspaceID)
	h.publish(protocol.EventMemberAdded, wsID, "member", requestUserID(r), map[string]any{
		"member": memberResponse,
	})
	writeJSON(w, http.StatusCreated, memberResponse)
}
