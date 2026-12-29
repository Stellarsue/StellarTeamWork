package daemon

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

// Keep the task lifecycle on the daemon, but send only text to the server.
// Do not construct a CLI prompt, resolve a binary, or inject the agent's environment.
func (d *Daemon) runDirectModelTask(ctx context.Context, task Task, log *slog.Logger) (TaskResult, error) {
	prepareCtx, cancelPrepare := context.WithTimeout(ctx, d.effectiveTaskPrepareTimeout())
	defer cancelPrepare()
	stop := d.startTaskPrepareLeaseExtender(prepareCtx, task, log)
	defer stop()
	if err := d.ensureTaskSkillBundles(prepareCtx, &task); err != nil {
		return TaskResult{}, err
	}
	if _, err := d.client.StartTask(prepareCtx, task); err != nil {
		return TaskResult{}, fmt.Errorf("start direct API task: %w", err)
	}
	cancelPrepare()
	timeout := 190 * time.Second
	if d.cfg.AgentTimeout > 0 && d.cfg.AgentTimeout < timeout {
		timeout = d.cfg.AgentTimeout
	}
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var out protocol.DirectModelResponse
	path := fmt.Sprintf("/api/daemon/tasks/%s/direct-completion", task.ID)
	if err := d.client.postJSONVia(callCtx, d.client.bundleClient, path, directModelInput(task), &out); err != nil {
		return TaskResult{}, fmt.Errorf("direct API completion failed: %w", err)
	}
	if strings.TrimSpace(out.Content) == "" {
		return TaskResult{}, fmt.Errorf("direct API returned no text")
	}
	_, err := d.client.ReportTaskMessages(ctx, task.ID, []TaskMessageData{{Seq: 1, Type: "text", Content: out.Content, CreatedAt: time.Now().UTC()}}, 0)
	if err != nil {
		log.Warn("could not report direct API transcript", "task_id", task.ID, "error", err)
	}
	return TaskResult{Status: "completed", Comment: out.Content, Usage: []TaskUsageEntry{{
		Provider: protocol.DirectModelProvider, Model: out.Model, InputTokens: out.InputTokens,
		OutputTokens: out.OutputTokens, CacheReadTokens: out.CacheReadTokens,
	}}}, nil
}

func directModelInput(task Task) protocol.DirectModelRequest {
	var system, input []string
	add := func(parts *[]string, values ...string) {
		for _, v := range values {
			if strings.TrimSpace(v) != "" {
				*parts = append(*parts, v)
			}
		}
	}
	add(&system, "You are "+task.Agent.Name+". This is a text-only session. You cannot run commands, access local files or call tools. Do not claim to have performed external actions.", task.Agent.Instructions, task.WorkspaceContext, task.ProjectTitle, task.ProjectDescription)
	if task.ProjectWorkflow != nil {
		add(&system, task.ProjectWorkflow.Brief)
	}
	for _, skill := range task.Agent.Skills {
		if skill.Source != "builtin" {
			add(&system, skill.Content)
		}
	}
	add(&input, task.IssueIdentifier, task.HandoffNote, task.TriggerCommentContent, task.DocTitle, task.DocThreadQuote,
		task.DocCommentContent, task.AutopilotTitle, task.AutopilotDescription, task.QuickCreatePrompt, task.ChatMessage,
		chatRAGPromptBlock(task.ChatRAGContext))
	if len(input) == 0 && task.ChatIntro {
		add(&input, "Introduce yourself briefly.")
	}
	return protocol.DirectModelRequest{DispatchedAt: task.DispatchedAt, System: strings.Join(system, "\n\n"), Input: strings.Join(input, "\n\n")}
}
