package handler

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

func TestDirectModelProfileHasNoCommandOrPublicKey(t *testing.T) {
	dbfx.Runtime(t, "Direct API test machine", testutil.Cols{"daemon_id": "direct-machine", "runtime_mode": "local"})
	w := httptest.NewRecorder()
	req := newRequest("POST", "/api/workspaces/"+testWorkspaceID+"/runtime-profiles", map[string]any{
		"daemon_id": "direct-machine", "display_name": "Direct API test", "profile_kind": protocol.DirectModelProvider,
		"openai_base_url": "https://api.minimax.cn/v1/", "openai_model": "MiniMax-M4", "openai_api_key": "private-test-key",
		"protocol_family": "codex", "command_name": "codex", "fixed_args": []string{"legacy"},
	})
	testHandler.CreateRuntimeProfile(w, withURLParam(req, "id", testWorkspaceID))
	if w.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	var profile RuntimeProfileResponse
	if err := json.Unmarshal(w.Body.Bytes(), &profile); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { testPool.Exec(context.Background(), `DELETE FROM runtime_profile WHERE id = $1`, profile.ID) })
	if profile.RuntimeType != protocol.DirectModelProvider || profile.ProtocolFamily != protocol.DirectModelProvider || profile.CommandName != "" || len(profile.FixedArgs) != 0 || profile.OpenAIModel == nil || *profile.OpenAIModel != "MiniMax-M4" || strings.Contains(w.Body.String(), "private-test-key") {
		t.Error("direct profile retained launch settings or exposed a secret")
	}
	daemonRequest := withURLParam(newDaemonTokenRequest("GET", "/", nil, testWorkspaceID, "direct-machine"), "workspaceId", testWorkspaceID)
	listing := httptest.NewRecorder()
	testHandler.DaemonListRuntimeProfiles(listing, daemonRequest)
	if listing.Code != http.StatusOK || !strings.Contains(listing.Body.String(), profile.ID) || strings.Contains(listing.Body.String(), "private-test-key") || strings.Contains(listing.Body.String(), openAICompatibleAPIKeyEnv) {
		t.Error("daemon must see the direct profile without credentials")
	}
}

func TestDirectModelCompletionHTTP(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "unrelated-key")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer profile-key" {
			t.Error("unexpected endpoint or credential")
		}
		var req struct {
			Model    string
			Messages []directMessage
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Messages) != 3 || req.Messages[1].Role != "assistant" {
			t.Error("missing history")
		}
		if req.Model != "MiniMax-M4" {
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"error":{"message":"private diagnostic with profile-key"}}`)
			return
		}
		io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"ok","reasoning_content":"private"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":4}}}`)
	}))
	defer srv.Close()
	msgs := []directMessage{{"user", "hello"}, {"assistant", "hi"}, {"user", "again"}}
	call := func(model string) (protocol.DirectModelResponse, error) {
		return requestDirectCompletion(context.Background(), srv.Client(), srv.URL+"/v1/chat/completions", "profile-key", model, msgs)
	}
	out, err := call("MiniMax-M4")
	if err != nil || out.Content != "ok" || out.InputTokens != 6 || out.CacheReadTokens != 4 || out.OutputTokens != 3 {
		t.Fatalf("unexpected result: %+v, %v", out, err)
	}
	if _, err = call("rejected"); err == nil || !strings.Contains(err.Error(), "401") || strings.Contains(err.Error(), "profile-key") {
		t.Fatalf("unexpected error: %v", err)
	}
}
