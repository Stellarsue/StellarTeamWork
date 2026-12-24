package handler

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ListIssueViewsForIssue returns the views that explicitly contain an issue.
// The response is still filtered by the normal view visibility rules.
func (h *Handler) ListIssueViewsForIssue(w http.ResponseWriter, r *http.Request) {
	_, ok := requireUserID(w, r)
	if !ok {
		return
	}
	wsUUID, ok := parseUUIDOrBadRequest(w, h.resolveWorkspaceID(r), "workspace id")
	if !ok {
		return
	}
	issueID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "issueId"), "issue id")
	if !ok {
		return
	}
	if _, err := h.Queries.GetIssueInWorkspace(r.Context(), db.GetIssueInWorkspaceParams{
		ID: issueID, WorkspaceID: wsUUID,
	}); err != nil {
		writeError(w, http.StatusNotFound, "issue not found")
		return
	}
	views, err := h.Queries.ListIssueViewsForIssue(r.Context(), db.ListIssueViewsForIssueParams{
		WorkspaceID: wsUUID,
		IssueID:     issueID,
		OwnerID:     parseUUIDOrInvalid(h.privateViewerID(r)),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list issue views")
		return
	}
	views, ok = h.visibleIssueViews(w, r, wsUUID, views)
	if !ok {
		return
	}
	response := make([]IssueViewResponse, len(views))
	for i, view := range views {
		response[i] = issueViewToResponse(view)
	}
	writeJSON(w, http.StatusOK, response)
}

func (h *Handler) issueViewIssueTarget(w http.ResponseWriter, r *http.Request, userID string) (db.IssueView, pgtype.UUID, pgtype.UUID, bool) {
	view, wsUUID, ok := h.loadIssueViewForUser(w, r, userID)
	if !ok {
		return db.IssueView{}, pgtype.UUID{}, pgtype.UUID{}, false
	}
	if !h.canManageIssueView(r, view, userID) {
		writeError(w, http.StatusForbidden, "insufficient permissions")
		return db.IssueView{}, pgtype.UUID{}, pgtype.UUID{}, false
	}
	issueID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "issueId"), "issue id")
	if !ok {
		return db.IssueView{}, pgtype.UUID{}, pgtype.UUID{}, false
	}
	if _, err := h.Queries.GetIssueInWorkspace(r.Context(), db.GetIssueInWorkspaceParams{
		ID: issueID, WorkspaceID: wsUUID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "issue not found")
		} else {
			writeError(w, http.StatusInternalServerError, "failed to load issue")
		}
		return db.IssueView{}, pgtype.UUID{}, pgtype.UUID{}, false
	}
	if view.AssignmentMode != "manual" {
		writeError(w, http.StatusBadRequest, "only manual views can contain explicit issues")
		return db.IssueView{}, pgtype.UUID{}, pgtype.UUID{}, false
	}
	return view, wsUUID, issueID, true
}

func (h *Handler) AddIssueViewIssue(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	view, wsUUID, issueID, ok := h.issueViewIssueTarget(w, r, userID)
	if !ok {
		return
	}
	if err := h.Queries.AddIssueViewIssue(r.Context(), db.AddIssueViewIssueParams{
		WorkspaceID: wsUUID,
		ViewID:      view.ID,
		IssueID:     issueID,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to add issue to view")
		return
	}
	h.publishIssueViewChanged(view, view.Visibility == "workspace", userID, "issue_added")
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) DeleteIssueViewIssue(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	view, wsUUID, issueID, ok := h.issueViewIssueTarget(w, r, userID)
	if !ok {
		return
	}
	if _, err := h.Queries.DeleteIssueViewIssue(r.Context(), db.DeleteIssueViewIssueParams{
		WorkspaceID: wsUUID,
		ViewID:      view.ID,
		IssueID:     issueID,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to remove issue from view")
		return
	}
	h.publishIssueViewChanged(view, view.Visibility == "workspace", userID, "issue_removed")
	w.WriteHeader(http.StatusNoContent)
}
