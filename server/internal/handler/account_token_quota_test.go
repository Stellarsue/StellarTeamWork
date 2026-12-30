package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestSetAccountTokenQuotaPersistsAndClearsLimit(t *testing.T) {
	target := newWorkspaceAccountAdminFixture(t, "member")
	path := "/api/workspaces/" + testWorkspaceID + "/accounts/" + uuidToString(target.user.ID)

	setQuota := func(body any) MemberWithUserResponse {
		req := withURLParams(
			newRequest(http.MethodPut, path, body),
			"id", testWorkspaceID,
			"userId", uuidToString(target.user.ID),
		)
		response := testutil.Call(t, testHandler.SetAccountTokenQuota, req).Want(http.StatusOK)
		var member MemberWithUserResponse
		if err := json.NewDecoder(response.Body).Decode(&member); err != nil {
			t.Fatalf("decode quota response: %v", err)
		}
		return member
	}

	updated := setQuota(map[string]any{"token_limit": 1000})
	if updated.TokenQuota == nil || updated.TokenQuota.Limit == nil || *updated.TokenQuota.Limit != 1000 {
		t.Fatalf("token quota = %+v, want limit 1000", updated.TokenQuota)
	}

	var storedLimit *int64
	if err := testPool.QueryRow(context.Background(),
		`SELECT token_limit FROM account_token_quota WHERE workspace_id = $1 AND user_id = $2`,
		testWorkspaceID, target.user.ID,
	).Scan(&storedLimit); err != nil {
		t.Fatalf("read stored quota: %v", err)
	}
	if storedLimit == nil || *storedLimit != 1000 {
		t.Fatalf("stored token_limit = %v, want 1000", storedLimit)
	}

	listReq := withURLParams(
		newRequest(http.MethodGet, "/api/workspaces/"+testWorkspaceID+"/members", nil),
		"id", testWorkspaceID,
	)
	listResponse := testutil.Call(t, testHandler.ListMembersWithUser, listReq).Want(http.StatusOK)
	var members []MemberWithUserResponse
	if err := json.NewDecoder(listResponse.Body).Decode(&members); err != nil {
		t.Fatalf("decode members: %v", err)
	}
	found := false
	for _, member := range members {
		if member.UserID != uuidToString(target.user.ID) {
			continue
		}
		found = true
		if member.TokenQuota == nil || member.TokenQuota.Limit == nil || *member.TokenQuota.Limit != 1000 {
			t.Fatalf("listed member quota = %+v, want limit 1000", member.TokenQuota)
		}
	}
	if !found {
		t.Fatalf("member %s missing from ListMembersWithUser", uuidToString(target.user.ID))
	}

	cleared := setQuota(map[string]any{"token_limit": nil})
	if cleared.TokenQuota == nil || cleared.TokenQuota.Limit != nil {
		t.Fatalf("cleared token quota = %+v, want an unlimited quota", cleared.TokenQuota)
	}
	storedLimit = nil
	if err := testPool.QueryRow(context.Background(),
		`SELECT token_limit FROM account_token_quota WHERE workspace_id = $1 AND user_id = $2`,
		testWorkspaceID, target.user.ID,
	).Scan(&storedLimit); err != nil {
		t.Fatalf("read cleared quota: %v", err)
	}
	if storedLimit != nil {
		t.Fatalf("stored token_limit after clear = %v, want NULL", *storedLimit)
	}
}

func TestSetAccountTokenQuotaValidatesInputAndMembership(t *testing.T) {
	target := newWorkspaceAccountAdminFixture(t, "member")
	path := "/api/workspaces/" + testWorkspaceID + "/accounts/" + uuidToString(target.user.ID)

	status := func(body any) int {
		req := withURLParams(
			newRequest(http.MethodPut, path, body),
			"id", testWorkspaceID,
			"userId", uuidToString(target.user.ID),
		)
		return testutil.Call(t, testHandler.SetAccountTokenQuota, req).Code
	}

	if got := status(map[string]any{}); got != http.StatusBadRequest {
		t.Fatalf("missing token_limit status = %d, want 400", got)
	}
	if got := status(map[string]any{"token_limit": -1}); got != http.StatusBadRequest {
		t.Fatalf("negative token_limit status = %d, want 400", got)
	}
	if got := status(map[string]any{"token_limit": "1000"}); got != http.StatusBadRequest {
		t.Fatalf("non-integer token_limit status = %d, want 400", got)
	}
	if got := status(map[string]any{"token_limit": maxAccountTokenLimit + 1}); got != http.StatusBadRequest {
		t.Fatalf("oversized token_limit status = %d, want 400", got)
	}

	unknownID := uuid.NewString()
	unknownPath := "/api/workspaces/" + testWorkspaceID + "/accounts/" + unknownID
	unknown := withURLParams(
		newRequest(http.MethodPut, unknownPath, map[string]any{"token_limit": 10}),
		"id", testWorkspaceID,
		"userId", unknownID,
	)
	testutil.Call(t, testHandler.SetAccountTokenQuota, unknown).Want(http.StatusNotFound)
}
