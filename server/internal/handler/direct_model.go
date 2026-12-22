package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/multica-ai/multica/server/internal/agentsecret"
	obsmetrics "github.com/multica-ai/multica/server/internal/metrics"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
	"github.com/multica-ai/multica/server/pkg/remotemcp"
)

type directMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// DirectModelCompletion only accepts text for an active claim. The daemon cannot
// choose an endpoint, credential, model, or an arbitrary conversation to read.
func (h *Handler) DirectModelCompletion(w http.ResponseWriter, r *http.Request) {
	task, ws, ok := h.requireDaemonTaskAccessWithWorkspace(w, r, chi.URLParam(r, "taskId"))
	if !ok {
		return
	}
	var req protocol.DirectModelRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid direct model request")
		return
	}
	when, err := time.Parse(time.RFC3339Nano, req.DispatchedAt)
	if err != nil || task.Status != "running" || !task.DispatchedAt.Valid || !task.DispatchedAt.Time.Equal(when) {
		writeError(w, http.StatusConflict, "task claim is stale or inactive")
		return
	}
	ctx := r.Context()
	rt, err := h.getAgentRuntime(ctx, obsmetrics.RuntimeLookupSourceDaemonAPI, task.RuntimeID)
	if err != nil || uuidToString(rt.WorkspaceID) != ws || rt.Provider != protocol.DirectModelProvider || !rt.ProfileID.Valid {
		writeError(w, http.StatusForbidden, "task requires a direct API runtime")
		return
	}
	profile, err := h.Queries.GetRuntimeProfileForWorkspace(ctx, db.GetRuntimeProfileForWorkspaceParams{ID: rt.ProfileID, WorkspaceID: rt.WorkspaceID})
	if err != nil || !profile.Enabled || profile.ProfileKind != protocol.DirectModelProvider || (profile.DaemonID.Valid && profile.DaemonID != rt.DaemonID) {
		writeError(w, http.StatusForbidden, "direct API profile is unavailable")
		return
	}
	a, err := h.Queries.GetAgent(ctx, task.AgentID)
	if err != nil || a.WorkspaceID != rt.WorkspaceID || a.RuntimeID != task.RuntimeID {
		writeError(w, http.StatusConflict, "agent runtime binding changed")
		return
	}
	model := strings.TrimSpace(a.Model.String)
	if model == "" {
		model = strings.TrimSpace(profile.OpenAIModel.String)
	}
	base, err := validateOpenAICompatibleBaseURL(profile.OpenAIBaseURL.String)
	if err != nil || model == "" {
		writeError(w, http.StatusBadRequest, "direct API profile needs a base URL and model")
		return
	}
	raw, err := h.AgentSecrets.Read(agentsecret.FieldRuntimeProfileEnv, profile.WorkspaceID, profile.Env, profile.EnvSealed)
	var env map[string]string
	if err != nil || json.Unmarshal(raw, &env) != nil || strings.TrimSpace(env[openAICompatibleAPIKeyEnv]) == "" {
		writeError(w, http.StatusInternalServerError, "direct API credential unavailable")
		return
	}
	messages, err := h.directMessages(ctx, task, ws, req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	endpoint, err := url.Parse(base + "/chat/completions")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid direct API URL")
		return
	}
	client := remotemcp.NewSecureHTTPClient(endpoint)
	defer client.CloseIdleConnections()
	client.Timeout = 3 * time.Minute
	out, err := requestDirectCompletion(ctx, client, endpoint.String(), strings.TrimSpace(env[openAICompatibleAPIKeyEnv]), model, messages)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *Handler) directMessages(ctx context.Context, task db.AgentTaskQueue, ws string, req protocol.DirectModelRequest) ([]directMessage, error) {
	var messages []directMessage
	if strings.TrimSpace(req.System) != "" {
		messages = append(messages, directMessage{"system", req.System})
	}
	// Bound history by the first input owned by this task. Later messages
	// (including sends queued while it runs) belong to another turn.
	if task.ChatSessionID.Valid && task.ChatInputTaskID.Valid && !task.ForceFreshSession {
		inputs, err := h.Queries.ListChatInputMessages(ctx, task.ChatInputTaskID)
		if err != nil {
			return nil, errors.New("could not load chat input")
		}
		if len(inputs) > 0 && inputs[0].ChatSessionID == task.ChatSessionID {
			rows, err := h.Queries.ListChatMessagesPage(ctx, db.ListChatMessagesPageParams{
				ChatSessionID: task.ChatSessionID, Limit: 24, BeforeCreatedAt: inputs[0].CreatedAt, BeforeID: inputs[0].ID,
			})
			if err != nil {
				return nil, errors.New("could not load chat history")
			}
			for i := len(rows) - 1; i >= 0; i-- {
				m := rows[i]
				if m.ChannelContextRevision != task.ChannelContextRevision || m.FailureReason.Valid || strings.TrimSpace(m.Content) == "" || (m.Role != "assistant" && m.Role != "user") {
					continue
				}
				messages = append(messages, directMessage{m.Role, m.Content})
			}
		}
	}
	input := req.Input
	if task.IssueID.Valid {
		issue, err := h.Queries.GetIssue(ctx, task.IssueID)
		if err != nil || uuidToString(issue.WorkspaceID) != ws {
			return nil, errors.New("could not load task issue")
		}
		input = issue.Title + "\n" + issue.Description.String + "\n\n" + input
	}
	if strings.TrimSpace(input) == "" {
		return nil, errors.New("direct API requires a text message")
	}
	return append(messages, directMessage{"user", input}), nil
}

// Keep this request independent of ambient SDK credentials and provider settings.
// Never surface provider response bodies, transport errors or authorization headers.
func requestDirectCompletion(ctx context.Context, client *http.Client, endpoint, key, model string, messages []directMessage) (protocol.DirectModelResponse, error) {
	var out protocol.DirectModelResponse
	body, err := json.Marshal(map[string]any{"model": model, "messages": messages, "stream": false})
	if err != nil {
		return out, errors.New("could not encode direct API request")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return out, errors.New("invalid direct API endpoint")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return out, errors.New("direct API timed out")
		}
		return out, errors.New("could not connect to direct API, check URL, public DNS and TLS")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return out, fmt.Errorf("direct API returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		Choices []struct {
			Message directMessage `json:"message"`
			Finish  string        `json:"finish_reason"`
		} `json:"choices"`
		Usage struct {
			Prompt     int64 `json:"prompt_tokens"`
			Completion int64 `json:"completion_tokens"`
			Details    struct {
				Cached int64 `json:"cached_tokens"`
			} `json:"prompt_tokens_details"`
		} `json:"usage"`
		BaseResp struct {
			Code int `json:"status_code"`
		} `json:"base_resp"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&result); err != nil {
		return out, errors.New("invalid direct API chat completion")
	}
	if result.BaseResp.Code != 0 {
		return out, fmt.Errorf("direct API returned provider error %d", result.BaseResp.Code)
	}
	if len(result.Choices) == 0 || strings.TrimSpace(result.Choices[0].Message.Content) == "" {
		return out, errors.New("direct API returned no text")
	}
	if result.Choices[0].Finish == "length" {
		return out, errors.New("direct API response exceeded the model token limit")
	}
	usage := result.Usage
	cached := max(0, min(usage.Prompt, usage.Details.Cached))
	return protocol.DirectModelResponse{Model: model, Content: result.Choices[0].Message.Content,
		InputTokens: max(0, usage.Prompt-cached), OutputTokens: max(0, usage.Completion), CacheReadTokens: cached}, nil
}
