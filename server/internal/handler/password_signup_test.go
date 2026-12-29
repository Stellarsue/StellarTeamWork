package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestPasswordSignupCreatesAndAuthenticatesAccount(t *testing.T) {
	if testHandler == nil || testPool == nil {
		t.Skip("handler test database is unavailable")
	}

	username := strings.ToLower("signup-" + t.Name() + "@example.test")
	response := testutil.Call(t, testHandler.PasswordSignup, testutil.JSONRequest(
		http.MethodPost,
		"/auth/password-signup",
		PasswordSignupRequest{
			Username:    username,
			Password:    "correct horse battery staple",
			DisplayName: "Self Serve User",
		},
	)).Want(http.StatusOK)

	var login LoginResponse
	if err := json.NewDecoder(response.Body).Decode(&login); err != nil {
		t.Fatalf("decode password signup response: %v", err)
	}
	if login.Token == "" || login.User.Email != username || login.User.Name != "Self Serve User" {
		t.Fatalf("password signup response = %+v", login)
	}

	var userID string
	if err := testPool.QueryRow(context.Background(), `SELECT id FROM "user" WHERE email = $1`, username).Scan(&userID); err != nil {
		t.Fatalf("created user: %v", err)
	}
	t.Cleanup(func() {
		_, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, userID)
	})

	var verified bool
	if err := testPool.QueryRow(context.Background(), `SELECT password_hash = crypt($1, password_hash) FROM "user" WHERE id = $2`, "correct horse battery staple", userID).Scan(&verified); err != nil {
		t.Fatalf("verify password hash: %v", err)
	}
	if !verified {
		t.Fatal("stored password hash does not verify")
	}
}

func TestPasswordSignupRejectsExistingAccount(t *testing.T) {
	if testHandler == nil || testPool == nil {
		t.Skip("handler test database is unavailable")
	}

	username := strings.ToLower("signup-duplicate-" + t.Name() + "@example.test")
	user, err := testHandler.Queries.CreatePasswordUser(context.Background(), db.CreatePasswordUserParams{
		Name: username, Username: username, Password: "existing password",
	})
	if err != nil {
		t.Fatalf("create existing user: %v", err)
	}
	t.Cleanup(func() { _, _ = testPool.Exec(context.Background(), `DELETE FROM "user" WHERE id = $1`, user.ID) })

	testutil.Call(t, testHandler.PasswordSignup, testutil.JSONRequest(
		http.MethodPost,
		"/auth/password-signup",
		PasswordSignupRequest{Username: username, Password: "new password"},
	)).Want(http.StatusConflict)
}
