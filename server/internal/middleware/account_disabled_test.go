package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/multica-ai/multica/server/internal/auth"
)

func TestAuthRejectsAnExistingJWTAfterPersistedAccountIsDisabled(t *testing.T) {
	var disabled atomic.Bool
	states := auth.NewAccountStatesWithDisabled(
		nil,
		func(context.Context, string) (bool, error) { return false, nil },
		func(context.Context, string) (bool, error) { return disabled.Load(), nil },
	)
	previous := auth.ActiveAccountStates()
	auth.SetAccountStates(states)
	t.Cleanup(func() { auth.SetAccountStates(previous) })

	middleware := Auth(nil, nil, nil)
	handler := middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	token := generateToken(validClaims(), auth.JWTSecret())

	request := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		return response
	}

	if response := request(); response.Code != http.StatusOK {
		t.Fatalf("enabled account status = %d, body = %s, want 200", response.Code, response.Body.String())
	}
	disabled.Store(true)
	states.MarkDisabled(context.Background(), "test-user-id", true)
	if response := request(); response.Code != http.StatusForbidden {
		t.Fatalf("disabled account status = %d, body = %s, want 403", response.Code, response.Body.String())
	}
}
