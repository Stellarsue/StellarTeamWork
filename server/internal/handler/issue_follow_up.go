package handler

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

type IssueFollowUpAutopilotResponse struct {
	ID            string  `json:"id"`
	WorkspaceID   string  `json:"workspace_id"`
	IssueID       string  `json:"issue_id"`
	AutopilotID   string  `json:"autopilot_id"`
	CreatedByType string  `json:"created_by_type"`
	CreatedByID   string  `json:"created_by_id"`
	Status        string  `json:"status"`
	TriggeredAt   *string `json:"triggered_at"`
	FailureReason *string `json:"failure_reason"`
	CreatedAt     string  `json:"created_at"`
	UpdatedAt     string  `json:"updated_at"`
}

type CreateIssueFollowUpAutopilotRequest struct {
	AutopilotID string `json:"autopilot_id"`
}

func issueFollowUpAutopilotToResponse(row db.IssueAutopilotFollowUp) IssueFollowUpAutopilotResponse {
	return IssueFollowUpAutopilotResponse{
		ID:            uuidToString(row.ID),
		WorkspaceID:   uuidToString(row.WorkspaceID),
		IssueID:       uuidToString(row.IssueID),
		AutopilotID:   uuidToString(row.AutopilotID),
		CreatedByType: row.CreatedByType,
		CreatedByID:   uuidToString(row.CreatedByID),
		Status:        row.Status,
		TriggeredAt:   timestampToPtr(row.TriggeredAt),
		FailureReason: textToPtr(row.FailureReason),
		CreatedAt:     timestampToString(row.CreatedAt),
		UpdatedAt:     timestampToString(row.UpdatedAt),
	}
}

func (h *Handler) ListIssueFollowUpAutopilots(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	if _, ok := h.workspaceMember(w, r, uuidToString(issue.WorkspaceID)); !ok {
		return
	}
	rows, err := h.Queries.ListIssueAutopilotFollowUps(r.Context(), db.ListIssueAutopilotFollowUpsParams{
		WorkspaceID: issue.WorkspaceID,
		IssueID:     issue.ID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load follow-up automations")
		return
	}
	response := make([]IssueFollowUpAutopilotResponse, 0, len(rows))
	for _, row := range rows {
		response = append(response, issueFollowUpAutopilotToResponse(row))
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) CreateIssueFollowUpAutopilot(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	workspaceID := uuidToString(issue.WorkspaceID)

	var request CreateIssueFollowUpAutopilotRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil || request.AutopilotID == "" {
		writeError(w, http.StatusBadRequest, "autopilot_id is required")
		return
	}
	autopilot, ok := h.loadAutopilotInWorkspace(w, r, request.AutopilotID, workspaceID)
	if !ok {
		return
	}
	actor, ok := h.requireAutopilotWrite(w, r, autopilot, workspaceID)
	if !ok {
		return
	}
	autopilotID, ok := parseUUIDOrBadRequest(w, request.AutopilotID, "autopilot id")
	if !ok {
		return
	}
	row, err := h.Queries.UpsertIssueAutopilotFollowUp(r.Context(), db.UpsertIssueAutopilotFollowUpParams{
		ID:            dbid.NewV7(),
		WorkspaceID:   issue.WorkspaceID,
		IssueID:       issue.ID,
		AutopilotID:   autopilotID,
		CreatedByType: "member",
		CreatedByID:   actor.UserID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to add follow-up automation")
		return
	}

	// A relation added after the source issue is already done should behave the
	// same as one added before completion, so run the claim path immediately.
	if h.AutopilotService != nil {
		h.AutopilotService.DispatchFollowUpsFromIssue(r.Context(), issue)
		if refreshed, refreshErr := h.Queries.GetIssueAutopilotFollowUp(r.Context(), db.GetIssueAutopilotFollowUpParams{
			ID:          row.ID,
			WorkspaceID: issue.WorkspaceID,
			IssueID:     issue.ID,
		}); refreshErr == nil {
			row = refreshed
		}
	}
	writeJSON(w, http.StatusCreated, issueFollowUpAutopilotToResponse(row))
}

func (h *Handler) DeleteIssueFollowUpAutopilot(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	workspaceID := uuidToString(issue.WorkspaceID)
	autopilotID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "autopilotID"), "autopilot id")
	if !ok {
		return
	}
	autopilot, ok := h.loadAutopilotInWorkspace(w, r, chi.URLParam(r, "autopilotID"), workspaceID)
	if !ok {
		return
	}
	if _, ok := h.requireAutopilotWrite(w, r, autopilot, workspaceID); !ok {
		return
	}
	if err := h.Queries.DeleteIssueAutopilotFollowUp(r.Context(), db.DeleteIssueAutopilotFollowUpParams{
		WorkspaceID: issue.WorkspaceID,
		IssueID:     issue.ID,
		AutopilotID: autopilotID,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to remove follow-up automation")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
