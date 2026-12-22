package daemon

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

func TestDirectModelWithoutCLI(t *testing.T) {
	// Neither registration nor a task can rely on a local agent binary.
	t.Setenv("PATH", t.TempDir())
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/daemon/workspaces/ws/runtime-profiles":
			io.WriteString(w, `{"runtime_profiles":[{"id":"profile","display_name":"MiniMax","profile_kind":"openai_compatible","openai_base_url":"https://api.minimax.cn/v1","openai_model":"MiniMax-M4","enabled":true,"command_name":"codex","protocol_family":"codex","fixed_args":["unused"]}]}`)
		case "/api/daemon/runtimes/runtime/models/discovery/result":
			var result struct {
				Status    string
				Supported bool
				Models    []struct {
					ID      string
					Default bool
				}
			}
			if err := json.NewDecoder(r.Body).Decode(&result); err != nil || !result.Supported || result.Status != "completed" || len(result.Models) != 1 || result.Models[0].ID != "MiniMax-M4" || !result.Models[0].Default {
				t.Errorf("unexpected direct API catalog: %+v, %v", result, err)
			}
			io.WriteString(w, "{}")
		case "/api/daemon/tasks/task/start", "/api/daemon/tasks/task/messages":
			io.WriteString(w, `{}`)
		case "/api/daemon/tasks/task/direct-completion":
			data, _ := io.ReadAll(r.Body)
			var in protocol.DirectModelRequest
			if err := json.Unmarshal(data, &in); err != nil || in.Input != "hello" || !strings.Contains(in.System, "be concise") || in.DispatchedAt == "" || strings.Contains(string(data), "secret") {
				t.Error("incorrect direct text payload")
			}
			io.WriteString(w, `{"content":"hi","model":"MiniMax-M4","input_tokens":7,"output_tokens":2}`)
		default:
			t.Errorf("unexpected request to %s", r.URL.Path)
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	defer srv.Close()
	d := &Daemon{client: NewClient(srv.URL), logger: slog.Default(), runtimeIndex: map[string]Runtime{"runtime": {ID: "runtime", Provider: protocol.DirectModelProvider, ProfileID: "profile"}}}
	var runtimes, failed []map[string]string
	reg := protocol.RestartRegistration{}
	d.appendProfileRuntimes(context.Background(), "ws", &runtimes, &failed, &reg)
	if len(runtimes) != 1 || runtimes[0]["type"] != protocol.DirectModelProvider || len(failed) > 0 {
		t.Fatalf("wrong registration: %v %v", runtimes, failed)
	}
	spec, ok := d.customProfileLaunchForRuntime("runtime")
	if !ok || spec.path != "" || len(spec.fixedArgs) != 0 || spec.openAIModel != "MiniMax-M4" {
		t.Fatalf("direct profile has unexpected launch metadata: %+v", spec)
	}
	d.handleModelList(context.Background(), d.runtimeIndex["runtime"], "discovery")
	task := Task{ID: "task", WorkspaceID: "ws", AgentID: "agent", RuntimeID: "runtime", DispatchedAt: "2026-01-01T00:00:00Z", ChatMessage: "hello", ChatSessionID: "session",
		Agent: &AgentData{ID: "agent", Name: "direct", Instructions: "be concise", CustomEnv: map[string]string{"DO_NOT_SEND": "secret"}}}
	result, err := d.runTask(context.Background(), task, protocol.DirectModelProvider, 0, d.logger)
	if err != nil || result.Status != "completed" || result.Comment != "hi" || len(result.Usage) != 1 || result.Usage[0].Model != "MiniMax-M4" || result.Usage[0].InputTokens != 7 {
		t.Fatalf("unexpected result: %+v, %v", result, err)
	}
	if _, err = d.runTask(context.Background(), task, "codex", 0, d.logger); err == nil || !strings.Contains(err.Error(), "direct API profile") {
		t.Fatalf("legacy binding failed to reject CLI fallback: %v", err)
	}
}
