package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/multica-ai/multica/server/internal/auth"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// PasswordSignupRequest contains the credentials for a self-serve local
// account. The account value is stored in the user's email column so it can
// use the existing identity and JWT fields.
type PasswordSignupRequest struct {
	Username    string `json:"username"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
}

// PasswordSignup creates a local account and signs the new user in. It uses
// the same signup restrictions as email-code and Google signup, while leaving
// workspace membership to the normal onboarding flow.
func (h *Handler) PasswordSignup(w http.ResponseWriter, r *http.Request) {
	var req PasswordSignupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	username := strings.ToLower(strings.TrimSpace(req.Username))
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
	// surprising credential collision where two passwords authenticate alike.
	if len([]byte(req.Password)) > 72 {
		writeError(w, http.StatusBadRequest, "password is too long")
		return
	}

	if auth.IsTemporarilyDisabledUserEmail(username) {
		writeError(w, http.StatusForbidden, auth.TemporarilyDisabledUserError)
		return
	}
	if !auth.IsEmailAccessAllowed(username) {
		writeError(w, http.StatusForbidden, ErrEmailNotAllowed.Error())
		return
	}

	if _, err := h.Queries.GetUserByEmail(r.Context(), username); err == nil {
		writeError(w, http.StatusConflict, "an account with this username already exists")
		return
	} else if !isNotFound(err) {
		writeError(w, http.StatusInternalServerError, "failed to check account")
		return
	}

	if err := h.checkSignupAllowed(r.Context(), username, true); err != nil {
		var signupErr SignupError
		if errors.As(err, &signupErr) {
			writeError(w, http.StatusForbidden, signupErr.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to check signup eligibility")
		return
	}

	name := strings.TrimSpace(req.DisplayName)
	if name == "" {
		name = username
	}
	user, err := h.Queries.CreatePasswordUser(r.Context(), db.CreatePasswordUserParams{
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

	h.finishPasswordLogin(w, r, user, true)
}
