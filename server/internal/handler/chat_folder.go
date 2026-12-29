package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const chatFolderNameMaxLen = 100

type ChatFolderResponse struct {
	ID          string `json:"id"`
	WorkspaceID string `json:"workspace_id"`
	CreatorID   string `json:"creator_id"`
	Name        string `json:"name"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

type ChatFolderWriteRequest struct {
	Name string `json:"name"`
}

func chatFolderToResponse(folder db.ChatFolder) ChatFolderResponse {
	return ChatFolderResponse{
		ID:          uuidToString(folder.ID),
		WorkspaceID: uuidToString(folder.WorkspaceID),
		CreatorID:   uuidToString(folder.CreatorID),
		Name:        folder.Name,
		CreatedAt:   timestampToString(folder.CreatedAt),
		UpdatedAt:   timestampToString(folder.UpdatedAt),
	}
}

func validateChatFolderName(w http.ResponseWriter, name string) (string, bool) {
	name = strings.TrimSpace(name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return "", false
	}
	if !utf8.ValidString(name) || len([]rune(name)) > chatFolderNameMaxLen {
		writeError(w, http.StatusBadRequest, "name is too long")
		return "", false
	}
	return name, true
}

func chatFolderDuplicate(w http.ResponseWriter, err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		writeError(w, http.StatusConflict, "a chat folder with that name already exists")
		return true
	}
	return false
}

func (h *Handler) ListChatFolders(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if !h.requireChatOwnerAccess(w, r, userID, workspaceID) {
		return
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	creatorUUID, ok := parseUUIDOrBadRequest(w, userID, "creator id")
	if !ok {
		return
	}
	folders, err := h.Queries.ListChatFoldersByCreator(r.Context(), db.ListChatFoldersByCreatorParams{
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list chat folders")
		return
	}
	resp := make([]ChatFolderResponse, 0, len(folders))
	for _, folder := range folders {
		resp = append(resp, chatFolderToResponse(folder))
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) CreateChatFolder(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if !h.requireChatOwnerAccess(w, r, userID, workspaceID) {
		return
	}
	var req ChatFolderWriteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name, ok := validateChatFolderName(w, req.Name)
	if !ok {
		return
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	creatorUUID, ok := parseUUIDOrBadRequest(w, userID, "creator id")
	if !ok {
		return
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := h.Queries.WithTx(tx)
	if _, err := qtx.LockWorkspaceForChatSessionCreate(r.Context(), workspaceUUID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to lock workspace")
		return
	}
	folder, err := qtx.CreateChatFolder(r.Context(), db.CreateChatFolderParams{
		ID:          dbid.NewV7(),
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
		Name:        name,
	})
	if err != nil {
		if chatFolderDuplicate(w, err) {
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to create chat folder")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit chat folder")
		return
	}
	response := chatFolderToResponse(folder)
	h.publishChat(protocol.EventChatFolderCreated, workspaceID, "member", userID, response.ID, response)
	writeJSON(w, http.StatusCreated, response)
}

func (h *Handler) RenameChatFolder(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	folderID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "folderId"), "chat folder id")
	if !ok || !h.requireChatOwnerAccess(w, r, userID, workspaceID) {
		return
	}
	var req ChatFolderWriteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name, ok := validateChatFolderName(w, req.Name)
	if !ok {
		return
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	creatorUUID, ok := parseUUIDOrBadRequest(w, userID, "creator id")
	if !ok {
		return
	}
	folder, err := h.Queries.RenameChatFolder(r.Context(), db.RenameChatFolderParams{
		ID:          folderID,
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
		Name:        name,
	})
	if err != nil {
		if chatFolderDuplicate(w, err) {
			return
		}
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "chat folder not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to rename chat folder")
		return
	}
	response := chatFolderToResponse(folder)
	h.publishChat(protocol.EventChatFolderUpdated, workspaceID, "member", userID, response.ID, response)
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) DeleteChatFolder(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if !h.requireChatOwnerAccess(w, r, userID, workspaceID) {
		return
	}
	folderID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "folderId"), "chat folder id")
	if !ok {
		return
	}
	workspaceUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	creatorUUID, ok := parseUUIDOrBadRequest(w, userID, "creator id")
	if !ok {
		return
	}

	tx, err := h.TxStarter.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	qtx := h.Queries.WithTx(tx)
	if _, err := qtx.LockWorkspaceForChatSessionCreate(r.Context(), workspaceUUID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "workspace not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to lock workspace")
		return
	}
	if _, err := qtx.LockChatFolderForChatSessionCreate(r.Context(), db.LockChatFolderForChatSessionCreateParams{
		ID:          folderID,
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "chat folder not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to lock chat folder")
		return
	}
	if err := qtx.ClearChatSessionFolder(r.Context(), db.ClearChatSessionFolderParams{
		FolderID:    folderID,
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to clear chat folder sessions")
		return
	}
	folder, err := qtx.DeleteChatFolder(r.Context(), db.DeleteChatFolderParams{
		ID:          folderID,
		WorkspaceID: workspaceUUID,
		CreatorID:   creatorUUID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "chat folder not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to delete chat folder")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to commit chat folder deletion")
		return
	}
	h.publishChat(protocol.EventChatFolderDeleted, workspaceID, "member", userID, uuidToString(folder.ID), map[string]string{
		"folder_id": uuidToString(folder.ID),
	})
	writeJSON(w, http.StatusOK, map[string]string{"id": uuidToString(folder.ID)})
}
