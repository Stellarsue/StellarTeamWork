package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/auth"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type UpdateWorkspaceAccountRequest struct {
	Disabled *bool `json:"disabled"`
}

// workspaceAccountTarget loads a member by the account id used by the account
// management UI and applies the admin-only safety boundaries shared by both
// state changes and deletion.
func (h *Handler) workspaceAccountTarget(w http.ResponseWriter, r *http.Request) (db.Member, db.User, bool) {
	workspaceID := workspaceIDFromURL(r, "id")
	requester, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return db.Member{}, db.User{}, false
	}
	if !roleAllowed(requester.Role, "owner", "admin") {
		writeError(w, http.StatusForbidden, "insufficient permissions")
		return db.Member{}, db.User{}, false
	}

	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return db.Member{}, db.User{}, false
	}
	if userID == requester.UserID {
		writeError(w, http.StatusForbidden, "you cannot manage your own account")
		return db.Member{}, db.User{}, false
	}
	target, err := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
		UserID: userID, WorkspaceID: requester.WorkspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "account is not a member of this workspace")
		return db.Member{}, db.User{}, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load account")
		return db.Member{}, db.User{}, false
	}
	if target.Role == "owner" {
		writeError(w, http.StatusForbidden, "owner accounts cannot be managed here")
		return db.Member{}, db.User{}, false
	}
	user, err := h.Queries.GetUser(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "account not found")
		return db.Member{}, db.User{}, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load account")
		return db.Member{}, db.User{}, false
	}
	if user.DeletedAt.Valid {
		writeError(w, http.StatusConflict, "account is already deleted")
		return db.Member{}, db.User{}, false
	}
	return target, user, true
}

// UpdateWorkspaceAccount enables or disables a workspace account without
// touching any of its records. Disabling is persisted on the user row and is
// checked by every authentication path, including existing sessions.
func (h *Handler) UpdateWorkspaceAccount(w http.ResponseWriter, r *http.Request) {
	target, _, ok := h.workspaceAccountTarget(w, r)
	if !ok {
		return
	}
	var req UpdateWorkspaceAccountRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Disabled == nil {
		writeError(w, http.StatusBadRequest, "disabled is required")
		return
	}
	updated, err := h.Queries.SetUserDisabled(r.Context(), db.SetUserDisabledParams{
		ID: target.UserID, Disabled: *req.Disabled,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusConflict, "account is already deleted")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update account")
		return
	}
	auth.ActiveAccountStates().MarkDisabled(r.Context(), uuidToString(target.UserID), *req.Disabled)
	resp := h.memberWithUserResponse(target, updated)
	h.publish(protocol.EventMemberUpdated, uuidToString(target.WorkspaceID), "member", requestUserID(r), map[string]any{
		"member": resp,
	})
	if *req.Disabled {
		h.publish(protocol.EventAccountDisabled, "", "member", uuidToString(target.UserID), map[string]any{
			"user_id": uuidToString(target.UserID),
		})
	}
	writeJSON(w, http.StatusOK, resp)
}

// DeleteWorkspaceAccount tombstones an account and starts the same resumable
// cleanup pipeline used by self-service deletion. Workspace admins do not need
// the account's email code, but the account is still locked and all cleanup is
// recorded in account_deletion so an interrupted run can resume safely.
func (h *Handler) DeleteWorkspaceAccount(w http.ResponseWriter, r *http.Request) {
	_, user, ok := h.workspaceAccountTarget(w, r)
	if !ok {
		return
	}
	workspaces, err := h.Queries.ListAccountDeletionWorkspaces(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare account deletion")
		return
	}
	checkedDeletes := make(map[string]bool, len(workspaces))
	for _, workspace := range workspaces {
		checkedDeletes[uuidToString(workspace.WorkspaceID)] = true
	}
	commit, err := h.commitAccountDeletion(r.Context(), user.ID, user.Email, pgtype.UUID{}, "workspace_admin", checkedDeletes)
	if !h.writeAccountDeletionCommitError(w, r, err, user.Email) {
		return
	}
	afterCtx := context.WithoutCancel(r.Context())
	h.afterAccountDeletionCommit(afterCtx, uuidToString(user.ID), commit)
	deletionID := commit.deletion.ID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), accountDeletionLease)
		defer cancel()
		h.RunAccountDeletionCleanup(ctx, deletionID)
	}()
	writeJSON(w, http.StatusAccepted, map[string]string{
		"status":      "deleting",
		"deletion_id": uuidToString(deletionID),
	})
}
