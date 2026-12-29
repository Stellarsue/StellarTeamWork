package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestCreatePasswordAccountStoresHashAndCreatesMembership(t *testing.T) {
	if testHandler == nil || testPool == nil || dbfx == nil {
		t.Skip("handler test database is unavailable")
	}

	username := "provisioned-" + t.Name() + "@example.test"
	username = strings.ToLower(username)
	req := withURLParam(newRequest(http.MethodPost, "/api/workspaces/"+testWorkspaceID+"/accounts", CreatePasswordAccountRequest{
		Username:    username,
		Password:    "correct horse battery staple",
		DisplayName: "Provisioned User",
		Role:        "member",
	}), "id", testWorkspaceID)
	testutil.Call(t, testHandler.CreatePasswordAccount, req).Want(http.StatusCreated)

	var userID string
	if err := testPool.QueryRow(context.Background(), `SELECT id FROM "user" WHERE email = $1`, username).Scan(&userID); err != nil {
		t.Fatalf("created user: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(context.Background(), `DELETE FROM member WHERE user_id = $1`, userID)
		_, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, userID)
	})

	var hash string
	if err := testPool.QueryRow(context.Background(), `SELECT password_hash FROM "user" WHERE id = $1`, userID).Scan(&hash); err != nil {
		t.Fatalf("read password hash: %v", err)
	}
	if hash == "" || hash == "correct horse battery staple" {
		t.Fatalf("password was not stored as a hash: %q", hash)
	}
	var verified bool
	if err := testPool.QueryRow(context.Background(), `SELECT password_hash = crypt($1, password_hash) FROM "user" WHERE id = $2`, "correct horse battery staple", userID).Scan(&verified); err != nil {
		t.Fatalf("verify password hash: %v", err)
	}
	if !verified {
		t.Fatal("stored password hash does not verify")
	}

	user, err := testHandler.Queries.AuthenticatePasswordUser(context.Background(), db.AuthenticatePasswordUserParams{
		Username: username,
		Password: "correct horse battery staple",
	})
	if err != nil {
		t.Fatalf("authenticate provisioned account: %v", err)
	}
	if user.Email != username {
		t.Fatalf("authenticated account email = %q, want %q", user.Email, username)
	}
	if _, err := testHandler.Queries.GetMemberByUserAndWorkspace(context.Background(), db.GetMemberByUserAndWorkspaceParams{
		UserID:      user.ID,
		WorkspaceID: parseUUID(testWorkspaceID),
	}); err != nil {
		t.Fatalf("created membership: %v", err)
	}
	if _, err := testHandler.Queries.AuthenticatePasswordUser(context.Background(), db.AuthenticatePasswordUserParams{
		Username: username,
		Password: "wrong password",
	}); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("wrong password error = %v, want pgx.ErrNoRows", err)
	}

	loginResponse := testutil.Call(t, testHandler.PasswordLogin, testutil.JSONRequest(http.MethodPost, "/auth/password-login", PasswordLoginRequest{
		Username: username,
		Password: "correct horse battery staple",
	})).Want(http.StatusOK)
	var login LoginResponse
	if err := json.NewDecoder(loginResponse.Body).Decode(&login); err != nil {
		t.Fatalf("decode password login response: %v", err)
	}
	if login.User.Email != username || login.Token == "" {
		t.Fatalf("password login response = %+v", login)
	}
}

func TestGetConfigEnablesPasswordLoginForProvisionedAccount(t *testing.T) {
	if testHandler == nil || testPool == nil {
		t.Skip("handler test database is unavailable")
	}
	username := "config-password-" + t.Name() + "@example.test"
	user, err := testHandler.Queries.CreatePasswordUser(context.Background(), db.CreatePasswordUserParams{
		Name: username, Username: username, Password: "config password",
	})
	if err != nil {
		t.Fatalf("create password user: %v", err)
	}
	t.Cleanup(func() { _, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, user.ID) })

	response := testutil.Call(t, testHandler.GetConfig, testutil.JSONRequest(http.MethodGet, "/api/config", nil)).Want(http.StatusOK)
	var config struct {
		PasswordLoginEnabled bool `json:"password_login_enabled"`
	}
	if err := json.NewDecoder(response.Body).Decode(&config); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	if !config.PasswordLoginEnabled {
		t.Fatal("password_login_enabled = false with a provisioned password account")
	}
}
