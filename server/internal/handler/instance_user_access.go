package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/entitlement"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// InstanceUserMenuConfig is the small, public part of workspace settings that
// controls an account's navigation. The rest of workspace settings can contain
// credentials and is intentionally never returned by the instance user API.
type InstanceUserMenuConfig struct {
	Rail           map[string]bool `json:"rail"`
	SettingsGroups map[string]bool `json:"settingsGroups"`
}

type InstanceUserWorkspaceAccessResponse struct {
	ID   string                 `json:"id"`
	Name string                 `json:"name"`
	Slug string                 `json:"slug"`
	Role string                 `json:"role"`
	Menu InstanceUserMenuConfig `json:"menu"`
}

type InstanceUserRuntimeAccessResponse struct {
	AgentRuntimeResponse
	WorkspaceName   string                    `json:"workspace_name"`
	Assigned        bool                      `json:"assigned"`
	WorkspaceMember bool                      `json:"workspace_member"`
	TokenQuota      *MemberTokenQuotaResponse `json:"token_quota,omitempty"`
}

type InstanceUserAccessResponse struct {
	UserID     string                                `json:"user_id"`
	Workspaces []InstanceUserWorkspaceAccessResponse `json:"workspaces"`
	Runtimes   []InstanceUserRuntimeAccessResponse   `json:"runtimes"`
}

type updateInstanceUserMenuRequest struct {
	WorkspaceID string                 `json:"workspace_id"`
	Menu        InstanceUserMenuConfig `json:"menu"`
}

type updateInstanceUserRuntimeAccessRequest struct {
	RuntimeID  string          `json:"runtime_id"`
	Assigned   bool            `json:"assigned"`
	TokenLimit json.RawMessage `json:"token_limit"`
}

var errInstanceUserRuntimeQuotaExceeded = errors.New("runtime token quota exceeds the user's remaining total quota")

var instanceUserRailSpaces = []string{"work", "docs", "team", "chat", "autopilots", "accounting"}
var instanceUserSettingsGroups = []string{"personal", "workspace", "issues", "connections", "tools", "rag", "account", "device"}

func defaultInstanceUserMenuConfig() InstanceUserMenuConfig {
	config := InstanceUserMenuConfig{
		Rail:           make(map[string]bool, len(instanceUserRailSpaces)),
		SettingsGroups: make(map[string]bool, len(instanceUserSettingsGroups)),
	}
	for _, id := range instanceUserRailSpaces {
		config.Rail[id] = true
	}
	for _, id := range instanceUserSettingsGroups {
		config.SettingsGroups[id] = true
	}
	return config
}

func normalizeInstanceUserMenuConfig(raw InstanceUserMenuConfig) InstanceUserMenuConfig {
	config := defaultInstanceUserMenuConfig()
	for _, id := range instanceUserRailSpaces {
		if value, ok := raw.Rail[id]; ok {
			config.Rail[id] = value
		}
	}
	for _, id := range instanceUserSettingsGroups {
		if value, ok := raw.SettingsGroups[id]; ok {
			config.SettingsGroups[id] = value
		}
	}
	return config
}

func instanceUserMenuFromSettings(settings []byte, userID string) InstanceUserMenuConfig {
	config := defaultInstanceUserMenuConfig()
	var root map[string]any
	if json.Unmarshal(settings, &root) != nil {
		return config
	}
	menu, ok := root["menu_management"].(map[string]any)
	if !ok {
		return config
	}
	accounts, ok := menu["accounts"].(map[string]any)
	if !ok {
		return config
	}
	account, ok := accounts[userID].(map[string]any)
	if !ok {
		return config
	}
	decode := func(value any, ids []string, destination map[string]bool) {
		values, ok := value.(map[string]any)
		if !ok {
			return
		}
		for _, id := range ids {
			if enabled, ok := values[id].(bool); ok {
				destination[id] = enabled
			}
		}
	}
	decode(account["rail"], instanceUserRailSpaces, config.Rail)
	decode(account["settingsGroups"], instanceUserSettingsGroups, config.SettingsGroups)
	return config
}

func (h *Handler) instanceUserAccessTarget(w http.ResponseWriter, r *http.Request) (db.User, bool) {
	userID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "userId"), "user id")
	if !ok {
		return db.User{}, false
	}
	target, err := h.Queries.GetUser(r.Context(), userID)
	if errors.Is(err, pgx.ErrNoRows) || target.DeletedAt.Valid {
		writeError(w, http.StatusNotFound, "user not found")
		return db.User{}, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load user")
		return db.User{}, false
	}
	return target, true
}

func (h *Handler) GetInstanceUserAccess(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	target, ok := h.instanceUserAccessTarget(w, r)
	if !ok {
		return
	}

	memberships, err := h.Queries.ListInstanceUserMemberships(r.Context(), []pgtype.UUID{target.ID})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list user access")
		return
	}
	ownerMemberships, err := h.Queries.ListInstanceUserMemberships(r.Context(), []pgtype.UUID{requester.ID})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list user runtimes")
		return
	}
	targetWorkspaceIDs := make(map[string]bool, len(memberships))
	response := InstanceUserAccessResponse{
		UserID:     uuidToString(target.ID),
		Workspaces: make([]InstanceUserWorkspaceAccessResponse, 0, len(memberships)),
		Runtimes:   make([]InstanceUserRuntimeAccessResponse, 0),
	}
	for _, membership := range memberships {
		targetWorkspaceIDs[uuidToString(membership.WorkspaceID)] = true
		workspace, err := h.Queries.GetWorkspace(r.Context(), membership.WorkspaceID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load user access")
			return
		}
		response.Workspaces = append(response.Workspaces, InstanceUserWorkspaceAccessResponse{
			ID:   uuidToString(workspace.ID),
			Name: workspace.Name,
			Slug: workspace.Slug,
			Role: membership.Role,
			Menu: instanceUserMenuFromSettings(workspace.Settings, uuidToString(target.ID)),
		})
	}
	seenRuntimes := make(map[string]bool)
	for _, membership := range ownerMemberships {
		workspace, err := h.Queries.GetWorkspace(r.Context(), membership.WorkspaceID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load user runtimes")
			return
		}
		runtimes, err := h.Queries.ListAgentRuntimesByOwner(r.Context(), db.ListAgentRuntimesByOwnerParams{
			WorkspaceID: workspace.ID,
			OwnerID:     requester.ID,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to list user runtimes")
			return
		}
		for _, runtime := range runtimes {
			runtimeKey := uuidToString(runtime.ID)
			if seenRuntimes[runtimeKey] {
				continue
			}
			seenRuntimes[runtimeKey] = true
			workspaceMember := targetWorkspaceIDs[uuidToString(runtime.WorkspaceID)]
			assigned := workspaceMember && (runtime.Visibility == "public" || (runtime.OwnerID.Valid && runtime.OwnerID == target.ID))
			if !assigned {
				for _, recipient := range runtime.SharedWith {
					if workspaceMember && recipient == target.ID {
						assigned = true
						break
					}
				}
			}
			var tokenQuota *MemberTokenQuotaResponse
			if workspaceMember {
				quota, err := h.Queries.GetMemberTokenQuota(r.Context(), db.GetMemberTokenQuotaParams{
					WorkspaceID: runtime.WorkspaceID,
					UserID:      target.ID,
				})
				if err != nil {
					writeError(w, http.StatusInternalServerError, "failed to load runtime quota")
					return
				}
				tokenQuota = memberTokenQuotaResponse(quota.TokenLimit, quota.TokenUsed)
			}
			response.Runtimes = append(response.Runtimes, InstanceUserRuntimeAccessResponse{
				AgentRuntimeResponse: runtimeToResponse(runtime),
				WorkspaceName:        workspace.Name,
				Assigned:             assigned,
				WorkspaceMember:      workspaceMember,
				TokenQuota:           tokenQuota,
			})
		}
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) UpdateInstanceUserMenu(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	target, ok := h.instanceUserAccessTarget(w, r)
	if !ok {
		return
	}
	var req updateInstanceUserMenuRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	workspaceID, ok := parseUUIDOrBadRequest(w, req.WorkspaceID, "workspace id")
	if !ok {
		return
	}
	member, err := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
		UserID: target.ID, WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "user is not a member of this workspace")
		return
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to verify workspace membership")
		return
	}
	workspace, err := h.Queries.GetWorkspace(r.Context(), workspaceID)
	if err != nil {
		writeError(w, http.StatusNotFound, "workspace not found")
		return
	}
	menu := normalizeInstanceUserMenuConfig(req.Menu)
	var settings map[string]any
	if len(workspace.Settings) > 0 && json.Unmarshal(workspace.Settings, &settings) != nil {
		settings = map[string]any{}
	}
	if settings == nil {
		settings = map[string]any{}
	}
	menuSettings, _ := settings["menu_management"].(map[string]any)
	if menuSettings == nil {
		menuSettings = map[string]any{}
	}
	accounts, _ := menuSettings["accounts"].(map[string]any)
	if accounts == nil {
		accounts = map[string]any{}
	}
	accounts[uuidToString(target.ID)] = menu
	menuSettings["accounts"] = accounts
	settings["menu_management"] = menuSettings
	settingsJSON, err := json.Marshal(settings)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to encode workspace settings")
		return
	}
	updated, err := h.Queries.UpdateWorkspace(r.Context(), db.UpdateWorkspaceParams{
		ID: workspaceID, Settings: settingsJSON,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update menu settings")
		return
	}
	h.publish(protocol.EventWorkspaceUpdated, uuidToString(updated.ID), "member", uuidToString(requester.ID), map[string]any{
		"workspace": h.workspaceToResponse(updated),
	})
	if members, err := h.Queries.ListMembers(r.Context(), updated.ID); err == nil {
		ids := make([]string, 0, len(members))
		for _, member := range members {
			ids = append(ids, uuidToString(member.UserID))
		}
		h.notifyDaemonWorkspacesChanged(ids...)
	}
	writeJSON(w, http.StatusOK, InstanceUserWorkspaceAccessResponse{
		ID: uuidToString(updated.ID), Name: updated.Name, Slug: updated.Slug,
		Role: member.Role, Menu: menu,
	})
}

func (h *Handler) UpdateInstanceUserRuntimeAccess(w http.ResponseWriter, r *http.Request) {
	requester, ok := h.requireInstanceAdmin(w, r)
	if !ok {
		return
	}
	target, ok := h.instanceUserAccessTarget(w, r)
	if !ok {
		return
	}
	var req updateInstanceUserRuntimeAccessRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	runtimeID, ok := parseUUIDOrBadRequest(w, req.RuntimeID, "runtime id")
	if !ok {
		return
	}
	runtime, err := h.Queries.GetAgentRuntime(r.Context(), runtimeID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "runtime not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load runtime")
		return
	}
	_, memberErr := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
		UserID: target.ID, WorkspaceID: runtime.WorkspaceID,
	})
	targetIsMember := memberErr == nil
	if memberErr != nil && !errors.Is(memberErr, pgx.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "failed to verify runtime membership")
		return
	}
	if !targetIsMember && !req.Assigned {
		writeError(w, http.StatusBadRequest, "user is not a member of this runtime workspace")
		return
	}
	if !runtime.OwnerID.Valid {
		writeError(w, http.StatusConflict, "runtime has no owner")
		return
	}
	if runtime.OwnerID != requester.ID {
		writeError(w, http.StatusForbidden, "only your own runtimes can be allocated")
		return
	}
	if !req.Assigned && runtime.OwnerID == target.ID {
		writeError(w, http.StatusForbidden, "the runtime owner cannot be unassigned")
		return
	}
	if runtime.Visibility == "public" && !req.Assigned {
		writeError(w, http.StatusConflict, "public runtimes are available to every workspace member")
		return
	}
	sharedWith := runtimeSharedWithStrings(runtime.SharedWith)
	if req.Assigned && runtime.Visibility != "public" {
		seen := false
		for _, id := range sharedWith {
			if id == uuidToString(target.ID) {
				seen = true
				break
			}
		}
		if !seen && runtime.OwnerID != target.ID {
			sharedWith = append(sharedWith, uuidToString(target.ID))
		}
	} else {
		filtered := sharedWith[:0]
		for _, id := range sharedWith {
			if id != uuidToString(target.ID) {
				filtered = append(filtered, id)
			}
		}
		sharedWith = filtered
	}
	sharing := paidFeature{}
	if req.Assigned {
		sharing = h.paidFeature(r.Context(), runtime.WorkspaceID, entitlement.FeatureRuntimeMemberSharing)
	}
	hasTokenLimit := len(bytes.TrimSpace(req.TokenLimit)) > 0
	var tokenLimit *int64
	if hasTokenLimit {
		var message string
		tokenLimit, message = decodeTokenLimitValue(req.TokenLimit)
		if message != "" {
			writeError(w, http.StatusBadRequest, message)
			return
		}
	}
	sharedWithRequest := sharedWith
	updateHook := runtimeAccessUpdateHook(nil)
	if req.Assigned {
		updateHook = func(ctx context.Context, qtx *db.Queries, _ db.AgentRuntime) error {
			if !targetIsMember {
				_, err := qtx.CreateMember(ctx, db.CreateMemberParams{
					WorkspaceID: runtime.WorkspaceID,
					UserID:      target.ID,
					Role:        "member",
				})
				if err != nil {
					return fmt.Errorf("create runtime workspace membership: %w", err)
				}
				targetIsMember = true
				memberErr = nil
			}
			if !hasTokenLimit {
				return nil
			}
			if err := h.setInstanceUserRuntimeTokenQuota(ctx, qtx, runtime.WorkspaceID, target.ID, tokenLimit); err != nil {
				return err
			}
			return nil
		}
	}
	updated, plan, changed, admission, err := h.updateRuntimeAccessIfNoDependenciesWithHook(
		r.Context(), runtime,
		db.Member{ID: pgtype.UUID{}, WorkspaceID: runtime.WorkspaceID, UserID: runtime.OwnerID, Role: "owner"},
		true,
		UpdateAgentRuntimeRequest{SharedWith: &sharedWithRequest},
		sharing,
		updateHook,
	)
	if err != nil {
		if errors.Is(err, errRuntimeFeatureLocked) {
			writeFeatureLocked(w, entitlement.FeatureRuntimeMemberSharing)
		} else if errors.Is(err, errRuntimeManagedByConnection) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "the Qoder runtime is always shared with the workspace", "code": "runtime_managed_by_connection"})
		} else if errors.Is(err, errInvalidRuntimeShare) {
			writeError(w, http.StatusBadRequest, err.Error())
		} else if errors.Is(err, errInstanceUserRuntimeQuotaExceeded) {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error": err.Error(),
				"code":  "runtime_token_quota_exceeded",
			})
		} else {
			writeError(w, http.StatusInternalServerError, "failed to update runtime access")
		}
		return
	}
	if plan.hasDependencies() {
		writeJSON(w, http.StatusConflict, h.runtimeWorkspaceAccessRevocationResponse(plan, "runtime_has_nonowner_dependents"))
		return
	}
	if changed {
		admission.admitted(r.Context())
		h.publish(protocol.EventDaemonRegister, uuidToString(updated.WorkspaceID), "member", uuidToString(requester.ID), map[string]any{
			"action": "update",
		})
	} else {
		updated = runtime
	}
	if !targetIsMember {
		_, memberErr = h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
			UserID: target.ID, WorkspaceID: updated.WorkspaceID,
		})
		targetIsMember = memberErr == nil
	}
	if memberErr != nil && !errors.Is(memberErr, pgx.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "failed to load runtime membership")
		return
	}
	assigned := targetIsMember && (updated.Visibility == "public" || (updated.OwnerID.Valid && updated.OwnerID == target.ID))
	if !assigned {
		for _, id := range updated.SharedWith {
			if targetIsMember && id == target.ID {
				assigned = true
				break
			}
		}
	}
	workspace, err := h.Queries.GetWorkspace(r.Context(), updated.WorkspaceID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load runtime workspace")
		return
	}
	var tokenQuota *MemberTokenQuotaResponse
	if targetIsMember {
		quota, err := h.Queries.GetMemberTokenQuota(r.Context(), db.GetMemberTokenQuotaParams{
			WorkspaceID: updated.WorkspaceID,
			UserID:      target.ID,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to load runtime quota")
			return
		}
		tokenQuota = memberTokenQuotaResponse(quota.TokenLimit, quota.TokenUsed)
	}
	writeJSON(w, http.StatusOK, InstanceUserRuntimeAccessResponse{
		AgentRuntimeResponse: runtimeToResponse(updated),
		WorkspaceName:        workspace.Name,
		Assigned:             assigned,
		WorkspaceMember:      targetIsMember,
		TokenQuota:           tokenQuota,
	})
}

func (h *Handler) setInstanceUserRuntimeTokenQuota(ctx context.Context, qtx *db.Queries, workspaceID, userID pgtype.UUID, limit *int64) error {
	globalQuota, err := qtx.GetUserTokenQuota(ctx, userID)
	if err != nil {
		return fmt.Errorf("load user token quota: %w", err)
	}
	if limit != nil && globalQuota.TokenLimit.Valid {
		currentQuota, err := qtx.GetMemberTokenQuota(ctx, db.GetMemberTokenQuotaParams{
			WorkspaceID: workspaceID,
			UserID:      userID,
		})
		if err != nil {
			return fmt.Errorf("load workspace token quota: %w", err)
		}
		otherAllocated := globalQuota.TokenAllocated
		if currentQuota.TokenLimit.Valid {
			otherAllocated -= currentQuota.TokenLimit.Int64
		}
		remaining := globalQuota.TokenLimit.Int64 - otherAllocated
		if remaining < 0 {
			remaining = 0
		}
		if *limit > remaining {
			return errInstanceUserRuntimeQuotaExceeded
		}
	}
	var storedLimit pgtype.Int8
	if limit != nil {
		storedLimit = pgtype.Int8{Int64: *limit, Valid: true}
	}
	if err := qtx.SetMemberTokenQuota(ctx, db.SetMemberTokenQuotaParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
		TokenLimit:  storedLimit,
	}); err != nil {
		return fmt.Errorf("set workspace token quota: %w", err)
	}
	return nil
}
