package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// maxAccountTokenLimit is the largest integer a browser can represent as a
// safe JSON number. Storing a larger BIGINT would make the quota unreadable
// (and impossible to edit reliably) in the web and desktop clients.
const maxAccountTokenLimit int64 = 9_007_199_254_740_991

// MemberTokenQuotaResponse is the account's cumulative workspace token usage
// and its optional cap. The cap is account-scoped, not runtime-scoped.
type MemberTokenQuotaResponse struct {
	Limit *int64 `json:"limit"`
	Used  int64  `json:"used"`
}

func memberTokenQuotaResponse(limit pgtype.Int8, used int64) *MemberTokenQuotaResponse {
	response := &MemberTokenQuotaResponse{Used: used}
	if limit.Valid {
		value := limit.Int64
		response.Limit = &value
	}
	return response
}

// SetAccountTokenQuota updates the workspace-wide token cap for one member.
// Only owners and admins can call it, and machine credentials are rejected by
// the RequireHumanActor middleware on this admin route.
func (h *Handler) SetAccountTokenQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := workspaceIDFromURL(r, "id")
	requester, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return
	}
	if !roleAllowed(requester.Role, "owner", "admin") {
		writeError(w, http.StatusForbidden, "insufficient permissions")
		return
	}
	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return
	}

	var body map[string]json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	rawLimit, present := body["token_limit"]
	if !present {
		writeError(w, http.StatusBadRequest, "token_limit is required")
		return
	}

	var limit *int64
	if !bytes.Equal(bytes.TrimSpace(rawLimit), []byte("null")) {
		var value int64
		if err := json.Unmarshal(rawLimit, &value); err != nil {
			writeError(w, http.StatusBadRequest, "token_limit must be an integer or null")
			return
		}
		if value < 0 {
			writeError(w, http.StatusBadRequest, "token_limit must be zero or greater")
			return
		}
		if value > maxAccountTokenLimit {
			writeError(w, http.StatusBadRequest, "token_limit is too large")
			return
		}
		limit = &value
	}

	member, err := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
		UserID:      userID,
		WorkspaceID: requester.WorkspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "account is not a member of this workspace")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load account")
		return
	}

	var storedLimit pgtype.Int8
	if limit != nil {
		storedLimit = pgtype.Int8{Int64: *limit, Valid: true}
	}
	if err := h.Queries.SetMemberTokenQuota(r.Context(), db.SetMemberTokenQuotaParams{
		WorkspaceID: requester.WorkspaceID,
		UserID:      userID,
		TokenLimit:  storedLimit,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update account token quota")
		return
	}

	quota, err := h.Queries.GetMemberTokenQuota(r.Context(), db.GetMemberTokenQuotaParams{
		WorkspaceID: requester.WorkspaceID,
		UserID:      userID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load account token quota")
		return
	}
	user, err := h.Queries.GetUser(r.Context(), userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load account")
		return
	}
	response := h.memberWithUserResponse(member, user)
	response.TokenQuota = memberTokenQuotaResponse(quota.TokenLimit, quota.TokenUsed)
	h.publish(protocol.EventMemberUpdated, uuidToString(requester.WorkspaceID), "member", requestUserID(r), map[string]any{
		"member": response,
	})
	writeJSON(w, http.StatusOK, response)
}
