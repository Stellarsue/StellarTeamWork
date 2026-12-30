package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/auth"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// UserTokenQuotaResponse is an account's instance-wide token allowance plus
// its all-time usage and the total already assigned to workspace members.
type UserTokenQuotaResponse struct {
	Limit     *int64 `json:"limit"`
	Used      int64  `json:"used"`
	Allocated int64  `json:"allocated"`
}

type InstanceUserMembershipResponse struct {
	WorkspaceID   string `json:"workspace_id"`
	WorkspaceName string `json:"workspace_name"`
	WorkspaceSlug string `json:"workspace_slug"`
	Role          string `json:"role"`
}

type InstanceUserResponse struct {
	ID              string                           `json:"id"`
	Name            string                           `json:"name"`
	Email           string                           `json:"email"`
	AvatarURL       *string                          `json:"avatar_url"`
	CreatedAt       string                           `json:"created_at"`
	UpdatedAt       string                           `json:"updated_at"`
	Disabled        bool                             `json:"disabled"`
	IsInstanceAdmin bool                             `json:"is_instance_admin"`
	HasPassword     bool                             `json:"has_password"`
	TokenQuota      *UserTokenQuotaResponse          `json:"token_quota"`
	Memberships     []InstanceUserMembershipResponse `json:"memberships"`
}

func userTokenQuotaResponse(limit pgtype.Int8, used, allocated int64) *UserTokenQuotaResponse {
	response := &UserTokenQuotaResponse{Used: used, Allocated: allocated}
	if limit.Valid {
		value := limit.Int64
		response.Limit = &value
	}
	return response
}

func (h *Handler) instanceUserMemberships(
	ctx context.Context,
	userID pgtype.UUID,
) ([]InstanceUserMembershipResponse, error) {
	rows, err := h.Queries.ListInstanceUserMemberships(ctx, []pgtype.UUID{userID})
	if err != nil {
		return nil, err
	}
	return instanceMembershipResponses(rows), nil
}

func instanceMembershipResponses(rows []db.ListInstanceUserMembershipsRow) []InstanceUserMembershipResponse {
	items := make([]InstanceUserMembershipResponse, 0, len(rows))
	for _, row := range rows {
		items = append(items, InstanceUserMembershipResponse{
			WorkspaceID:   uuidToString(row.WorkspaceID),
			WorkspaceName: row.WorkspaceName,
			WorkspaceSlug: row.WorkspaceSlug,
			Role:          row.Role,
		})
	}
	return items
}

func (h *Handler) instanceUserResponseFromListRow(
	row db.ListInstanceUsersRow,
	memberships []InstanceUserMembershipResponse,
) InstanceUserResponse {
	if memberships == nil {
		memberships = []InstanceUserMembershipResponse{}
	}
	return InstanceUserResponse{
		ID:              uuidToString(row.ID),
		Name:            row.Name,
		Email:           row.Email,
		AvatarURL:       h.resolveAvatarURLPtr(textToPtr(row.AvatarUrl)),
		CreatedAt:       timestampToString(row.CreatedAt),
		UpdatedAt:       timestampToString(row.UpdatedAt),
		Disabled:        row.DisabledAt.Valid,
		IsInstanceAdmin: h.instanceAdminForEmail(row.Email),
		HasPassword:     row.HasPassword,
		TokenQuota:      userTokenQuotaResponse(row.TokenLimit, row.TokenUsed, row.TokenAllocated),
		Memberships:     memberships,
	}
}

func (h *Handler) instanceUserResponseFromGetRow(
	row db.GetInstanceUserRow,
	memberships []InstanceUserMembershipResponse,
) InstanceUserResponse {
	if memberships == nil {
		memberships = []InstanceUserMembershipResponse{}
	}
	return InstanceUserResponse{
		ID:              uuidToString(row.ID),
		Name:            row.Name,
		Email:           row.Email,
		AvatarURL:       h.resolveAvatarURLPtr(textToPtr(row.AvatarUrl)),
		CreatedAt:       timestampToString(row.CreatedAt),
		UpdatedAt:       timestampToString(row.UpdatedAt),
		Disabled:        row.DisabledAt.Valid,
		IsInstanceAdmin: h.instanceAdminForEmail(row.Email),
		HasPassword:     row.HasPassword,
		TokenQuota:      userTokenQuotaResponse(row.TokenLimit, row.TokenUsed, row.TokenAllocated),
		Memberships:     memberships,
	}
}

func (h *Handler) loadInstanceUserResponse(
	ctx context.Context,
	userID pgtype.UUID,
) (InstanceUserResponse, error) {
	row, err := h.Queries.GetInstanceUser(ctx, userID)
	if err != nil {
		return InstanceUserResponse{}, err
	}
	memberships, err := h.instanceUserMemberships(ctx, userID)
	if err != nil {
		return InstanceUserResponse{}, err
	}
	return h.instanceUserResponseFromGetRow(row, memberships), nil
}

func (h *Handler) ListInstanceUsers(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireInstanceAdmin(w, r); !ok {
		return
	}
	rows, err := h.Queries.ListInstanceUsers(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list users")
		return
	}
	ids := make([]pgtype.UUID, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	membershipsByUser := make(map[string][]InstanceUserMembershipResponse)
	if len(ids) > 0 {
		memberships, err := h.Queries.ListInstanceUserMemberships(r.Context(), ids)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to list users")
			return
		}
		for _, row := range memberships {
			key := uuidToString(row.UserID)
			membershipsByUser[key] = append(membershipsByUser[key], InstanceUserMembershipResponse{
				WorkspaceID:   uuidToString(row.WorkspaceID),
				WorkspaceName: row.WorkspaceName,
				WorkspaceSlug: row.WorkspaceSlug,
				Role:          row.Role,
			})
		}
	}
	response := make([]InstanceUserResponse, 0, len(rows))
	for _, row := range rows {
		response = append(response, h.instanceUserResponseFromListRow(
			row,
			membershipsByUser[uuidToString(row.ID)],
		))
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) GetInstanceUser(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireInstanceAdmin(w, r); !ok {
		return
	}
	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return
	}
	response, err := h.loadInstanceUserResponse(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	writeJSON(w, http.StatusOK, response)
}

type CreateInstanceUserRequest struct {
	Username    string `json:"username"`
	Account     string `json:"account,omitempty"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
	Name        string `json:"name,omitempty"`
	TokenLimit  *int64 `json:"token_limit"`
}

func (h *Handler) CreateInstanceUser(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireInstanceAdmin(w, r); !ok {
		return
	}
	var req CreateInstanceUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	username := strings.ToLower(strings.TrimSpace(req.Username))
	if username == "" {
		username = strings.ToLower(strings.TrimSpace(req.Account))
	}
	if username == "" {
		writeError(w, http.StatusBadRequest, "username is required")
		return
	}
	if len(username) > 320 {
		writeError(w, http.StatusBadRequest, "username is too long")
		return
	}
	if h.instanceAdminForEmail(username) {
		writeError(w, http.StatusConflict, "this login is reserved for an instance administrator")
		return
	}
	if req.Password == "" {
		writeError(w, http.StatusBadRequest, "password is required")
		return
	}
	if len([]byte(req.Password)) > 72 {
		writeError(w, http.StatusBadRequest, "password is too long")
		return
	}
	name := strings.TrimSpace(req.DisplayName)
	if name == "" {
		name = strings.TrimSpace(req.Name)
	}
	if name == "" {
		name = username
	}
	if req.TokenLimit != nil && (*req.TokenLimit < 0 || *req.TokenLimit > maxAccountTokenLimit) {
		writeError(w, http.StatusBadRequest, "token_limit is out of range")
		return
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create user")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := h.Queries.WithTx(tx)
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
		writeError(w, http.StatusInternalServerError, "failed to create user")
		return
	}
	if _, err := qtx.MarkUserOnboarded(r.Context(), user.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to initialize user")
		return
	}
	if req.TokenLimit != nil {
		if err := qtx.SetUserTokenQuota(r.Context(), db.SetUserTokenQuotaParams{
			UserID:     user.ID,
			TokenLimit: pgtype.Int8{Int64: *req.TokenLimit, Valid: true},
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to create user quota")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create user")
		return
	}
	response, err := h.loadInstanceUserResponse(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	writeJSON(w, http.StatusCreated, response)
}

type UpdateInstanceUserRequest struct {
	Name       *string         `json:"name"`
	Username   *string         `json:"username"`
	Email      *string         `json:"email"`
	Password   *string         `json:"password"`
	Disabled   *bool           `json:"disabled"`
	TokenLimit json.RawMessage `json:"token_limit"`
}

func (h *Handler) UpdateInstanceUser(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return
	}
	var req UpdateInstanceUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	target, err := h.Queries.GetUser(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && target.DeletedAt.Valid) {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}

	name := target.Name
	email := target.Email
	profileChanged := false
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
		if name == "" {
			writeError(w, http.StatusBadRequest, "name is required")
			return
		}
		profileChanged = profileChanged || name != target.Name
	}
	if req.Email != nil || req.Username != nil {
		rawEmail := req.Email
		if req.Username != nil {
			rawEmail = req.Username
		}
		email = strings.ToLower(strings.TrimSpace(*rawEmail))
		if email == "" {
			writeError(w, http.StatusBadRequest, "username is required")
			return
		}
		if len(email) > 320 {
			writeError(w, http.StatusBadRequest, "username is too long")
			return
		}
		if !strings.EqualFold(email, target.Email) {
			if h.instanceAdminForEmail(target.Email) || h.instanceAdminForEmail(email) {
				writeError(w, http.StatusConflict, "instance administrator logins are managed by the deployment")
				return
			}
			email = strings.ToLower(strings.TrimSpace(email))
			profileChanged = true
		} else {
			email = target.Email
		}
	}
	password := ""
	if req.Password != nil {
		if *req.Password == "" {
			writeError(w, http.StatusBadRequest, "password is required")
			return
		}
		if len([]byte(*req.Password)) > 72 {
			writeError(w, http.StatusBadRequest, "password is too long")
			return
		}
		password = *req.Password
	}
	if req.Disabled != nil {
		if target.ID == requester.ID && *req.Disabled {
			writeError(w, http.StatusForbidden, "you cannot disable your own account")
			return
		}
		if *req.Disabled && h.instanceAdminForEmail(target.Email) {
			writeError(w, http.StatusForbidden, "instance administrator accounts cannot be disabled here")
			return
		}
	}

	var quotaLimit *int64
	quotaPresent := len(req.TokenLimit) > 0
	if quotaPresent {
		value, message := decodeTokenLimitValue(req.TokenLimit)
		if message != "" {
			writeError(w, http.StatusBadRequest, message)
			return
		}
		quotaLimit = value
		if quotaLimit != nil {
			quota, err := h.Queries.GetUserTokenQuota(r.Context(), target.ID)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "failed to load user quota")
				return
			}
			if quota.TokenAllocated > *quotaLimit {
				writeError(w, http.StatusConflict, "token_limit is below the tokens already assigned to workspaces")
				return
			}
		}
	}
	if !profileChanged && password == "" && req.Disabled == nil && !quotaPresent {
		writeError(w, http.StatusBadRequest, "no fields to update")
		return
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update user")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := h.Queries.WithTx(tx)
	if profileChanged {
		if _, err := qtx.UpdateInstanceUser(r.Context(), db.UpdateInstanceUserParams{
			ID:    target.ID,
			Name:  name,
			Email: email,
		}); err != nil {
			if isUniqueViolation(err) {
				writeError(w, http.StatusConflict, "an account with this username already exists")
				return
			}
			writeError(w, http.StatusInternalServerError, "failed to update user")
			return
		}
	}
	if password != "" {
		if _, err := qtx.SetInstanceUserPassword(r.Context(), db.SetInstanceUserPasswordParams{
			ID:       target.ID,
			Password: password,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to update password")
			return
		}
	}
	if req.Disabled != nil {
		if _, err := qtx.SetUserDisabled(r.Context(), db.SetUserDisabledParams{
			ID:       target.ID,
			Disabled: *req.Disabled,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to update account access")
			return
		}
	}
	if quotaPresent {
		var limit pgtype.Int8
		if quotaLimit != nil {
			limit = pgtype.Int8{Int64: *quotaLimit, Valid: true}
		}
		if err := qtx.SetUserTokenQuota(r.Context(), db.SetUserTokenQuotaParams{
			UserID:     target.ID,
			TokenLimit: limit,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to update user quota")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update user")
		return
	}
	if req.Disabled != nil {
		auth.ActiveAccountStates().MarkDisabled(r.Context(), uuidToString(target.ID), *req.Disabled)
		if *req.Disabled {
			h.publish(protocol.EventAccountDisabled, "", "member", uuidToString(target.ID), map[string]any{
				"user_id": uuidToString(target.ID),
			})
		}
	}
	response, err := h.loadInstanceUserResponse(r.Context(), target.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) SetInstanceUserTokenQuota(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireInstanceAdmin(w, r); !ok {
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
	limit, message := decodeTokenLimitValue(rawLimit)
	if message != "" {
		writeError(w, http.StatusBadRequest, message)
		return
	}
	target, err := h.Queries.GetUser(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && target.DeletedAt.Valid) {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	if limit != nil {
		quota, err := h.Queries.GetUserTokenQuota(r.Context(), target.ID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load user quota")
			return
		}
		if quota.TokenAllocated > *limit {
			writeError(w, http.StatusConflict, "token_limit is below the tokens already assigned to workspaces")
			return
		}
	}
	var stored pgtype.Int8
	if limit != nil {
		stored = pgtype.Int8{Int64: *limit, Valid: true}
	}
	if err := h.Queries.SetUserTokenQuota(r.Context(), db.SetUserTokenQuotaParams{
		UserID:     target.ID,
		TokenLimit: stored,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update user quota")
		return
	}
	response, err := h.loadInstanceUserResponse(r.Context(), target.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) DeleteInstanceUser(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return
	}
	if userID == requester.ID {
		writeError(w, http.StatusForbidden, "you cannot delete your own account here")
		return
	}
	target, err := h.Queries.GetUser(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && target.DeletedAt.Valid) {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return
	}
	if h.instanceAdminForEmail(target.Email) {
		writeError(w, http.StatusForbidden, "instance administrator accounts cannot be deleted here")
		return
	}
	workspaces, err := h.Queries.ListAccountDeletionWorkspaces(r.Context(), target.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to prepare account deletion")
		return
	}
	checkedDeletes := make(map[string]bool, len(workspaces))
	for _, workspace := range workspaces {
		checkedDeletes[uuidToString(workspace.WorkspaceID)] = true
	}
	commit, err := h.commitAccountDeletion(r.Context(), target.ID, target.Email, pgtype.UUID{}, "instance_admin", checkedDeletes)
	if !h.writeAccountDeletionCommitError(w, r, err, target.Email) {
		return
	}
	afterCtx := context.WithoutCancel(r.Context())
	h.afterAccountDeletionCommit(afterCtx, uuidToString(target.ID), commit)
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
