package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type workspaceAccountAdminFixture struct {
	user   db.User
	member db.Member
}

func newWorkspaceAccountAdminFixture(t *testing.T, role string) workspaceAccountAdminFixture {
	t.Helper()
	if testHandler == nil || testPool == nil || dbfx == nil {
		t.Skip("handler test database is unavailable")
	}
	username := "managed-" + strings.ToLower(uuid.NewString()) + "@example.test"
	user, err := testHandler.Queries.CreatePasswordUser(context.Background(), db.CreatePasswordUserParams{
		Name:     "Managed Account",
		Username: username,
		Password: "correct horse battery staple",
	})
	if err != nil {
		t.Fatalf("create managed account: %v", err)
	}
	member, err := testHandler.Queries.CreateMember(context.Background(), db.CreateMemberParams{
		WorkspaceID: parseUUID(testWorkspaceID),
		UserID:      user.ID,
		Role:        role,
	})
	if err != nil {
		_, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, user.ID)
		t.Fatalf("create managed membership: %v", err)
	}
	t.Cleanup(func() {
		if states := auth.ActiveAccountStates(); states != nil {
			states.MarkDisabled(context.Background(), uuidToString(user.ID), false)
		}
		_, _ = testPool.Exec(context.Background(), `DELETE FROM account_deletion WHERE user_id = $1`, user.ID)
		_, _ = testPool.Exec(context.Background(), `DELETE FROM account_token_quota WHERE user_id = $1`, user.ID)
		_, _ = testPool.Exec(context.Background(), `DELETE FROM member WHERE user_id = $1`, user.ID)
		_, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, user.ID)
	})
	return workspaceAccountAdminFixture{user: user, member: member}
}

func TestUpdateWorkspaceAccountDisablesAndReenablesPasswordLogin(t *testing.T) {
	fixture := newWorkspaceAccountAdminFixture(t, "member")
	username := fixture.user.Email
	password := "correct horse battery staple"
	path := "/api/workspaces/" + testWorkspaceID + "/accounts/" + uuidToString(fixture.user.ID)

	request := func(disabled bool) {
		req := withURLParams(newRequest(http.MethodPatch, path, UpdateWorkspaceAccountRequest{Disabled: &disabled}),
			"id", testWorkspaceID, "userId", uuidToString(fixture.user.ID))
		testutil.Call(t, testHandler.UpdateWorkspaceAccount, req).Want(http.StatusOK)
	}

	request(true)
	var disabledAt *string
	if err := testPool.QueryRow(context.Background(), `SELECT disabled_at::text FROM "user" WHERE id = $1`, fixture.user.ID).Scan(&disabledAt); err != nil {
		t.Fatalf("read disabled_at after disabling: %v", err)
	}
	if disabledAt == nil {
		t.Fatal("disabled account has no disabled_at timestamp")
	}
	testutil.Call(t, testHandler.PasswordLogin, testutil.JSONRequest(http.MethodPost, "/auth/password-login", PasswordLoginRequest{
		Username: username,
		Password: password,
	})).Want(http.StatusForbidden)

	request(false)
	disabledAt = nil
	if err := testPool.QueryRow(context.Background(), `SELECT disabled_at::text FROM "user" WHERE id = $1`, fixture.user.ID).Scan(&disabledAt); err != nil {
		t.Fatalf("read disabled_at after enabling: %v", err)
	}
	if disabledAt != nil {
		t.Fatal("enabled account still has disabled_at timestamp")
	}
	testutil.Call(t, testHandler.PasswordLogin, testutil.JSONRequest(http.MethodPost, "/auth/password-login", PasswordLoginRequest{
		Username: username,
		Password: password,
	})).Want(http.StatusOK)
}

func TestWorkspaceAccountAdminCannotManageSelfOrOwner(t *testing.T) {
	target := newWorkspaceAccountAdminFixture(t, "owner")
	targetPath := "/api/workspaces/" + testWorkspaceID + "/accounts/" + uuidToString(target.user.ID)
	disabled := true

	ownerTarget := withURLParams(newRequest(http.MethodPatch, targetPath, UpdateWorkspaceAccountRequest{Disabled: &disabled}),
		"id", testWorkspaceID, "userId", uuidToString(target.user.ID))
	testutil.Call(t, testHandler.UpdateWorkspaceAccount, ownerTarget).Want(http.StatusForbidden)

	selfPath := "/api/workspaces/" + testWorkspaceID + "/accounts/" + testUserID
	selfDelete := withURLParams(newRequest(http.MethodDelete, selfPath, nil), "id", testWorkspaceID, "userId", testUserID)
	testutil.Call(t, testHandler.DeleteWorkspaceAccount, selfDelete).Want(http.StatusForbidden)
}

func TestDeleteWorkspaceAccountCreatesCleanupQueueAndTombstonesAccount(t *testing.T) {
	fixture := newWorkspaceAccountAdminFixture(t, "member")
	userID := uuidToString(fixture.user.ID)
	path := "/api/workspaces/" + testWorkspaceID + "/accounts/" + userID
	req := withURLParams(newRequest(http.MethodDelete, path, nil), "id", testWorkspaceID, "userId", userID)
	testutil.Call(t, testHandler.DeleteWorkspaceAccount, req).Want(http.StatusAccepted)

	var deletedAt *string
	if err := testPool.QueryRow(context.Background(), `SELECT deleted_at::text FROM "user" WHERE id = $1`, fixture.user.ID).Scan(&deletedAt); err != nil {
		t.Fatalf("read deleted_at: %v", err)
	}
	if deletedAt == nil {
		t.Fatal("deleted account was not tombstoned")
	}
	var requestedVia string
	if err := testPool.QueryRow(context.Background(), `SELECT requested_via FROM account_deletion WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, fixture.user.ID).Scan(&requestedVia); err != nil {
		t.Fatalf("read account deletion queue: %v", err)
	}
	if requestedVia != "workspace_admin" {
		t.Fatalf("requested_via = %q, want workspace_admin", requestedVia)
	}
}
