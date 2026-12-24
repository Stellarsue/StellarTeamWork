// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  buildSessionKnowledgeGenerationPrompt,
  findSessionKnowledgeReply,
  formatSessionKnowledgeTranscript,
} from "./session-knowledge";

describe("session knowledge documents", () => {
  it("omits progress messages and preserves speaker sections", () => {
    const result = formatSessionKnowledgeTranscript([
      { role: "progress", content: "working" },
      { role: "user", content: "What is the plan?" },
      { role: "assistant", content: "Use the migration checklist." },
    ]);

    expect(result.truncated).toBe(false);
    expect(result.text).toContain("### 用户");
    expect(result.text).toContain("### 智能体");
    expect(result.text).not.toContain("working");
  });

  it("keeps both ends of an overlong transcript", () => {
    const result = formatSessionKnowledgeTranscript(
      [{ role: "user", content: "a".repeat(200_000) }],
      120_000,
    );

    expect(result.truncated).toBe(true);
    expect(result.text).toContain("原始会话过长，中间内容已省略");
  });

  it("builds an adaptive outline prompt with the transcript", () => {
    const prompt = buildSessionKnowledgeGenerationPrompt({
      title: "Release notes",
      projectTitle: "Platform",
      sourceTitle: "Deploy discussion",
      sourceKind: "chat",
      transcript: "### 智能体\n\nThe algorithm uses a cache.",
      customInstructions: "Explain the algorithm principle.",
    });

    expect(prompt).toContain("文档标题：Release notes");
    expect(prompt).toContain("<session-transcript>");
    expect(prompt).toContain("The algorithm uses a cache.");
    expect(prompt).toContain("算法原理");
    expect(prompt).toContain("Explain the algorithm principle.");
  });

  it("matches the submitted turn before falling back to an unkeyed assistant reply", () => {
    const sent = {
      message_id: "user-2",
      task_id: "task-2",
      message_task_id: "task-2",
      message_created_at: "2026-12-23T10:00:00Z",
      created_at: "2026-12-23T10:00:00Z",
    };
    const messages = [
      {
        id: "assistant-1",
        chat_session_id: "session",
        role: "assistant" as const,
        content: "old reply",
        task_id: "task-1",
        created_at: "2026-12-23T09:59:00Z",
      },
      {
        id: "user-2",
        chat_session_id: "session",
        role: "user" as const,
        content: "prompt",
        task_id: "task-2",
        created_at: "2026-12-23T10:00:00Z",
      },
      {
        id: "assistant-2",
        chat_session_id: "session",
        role: "assistant" as const,
        content: "new reply",
        task_id: null,
        created_at: "2026-12-23T10:01:00Z",
      },
    ];

    expect(findSessionKnowledgeReply(messages, sent)?.content).toBe("new reply");
  });

  it("prefers the assistant row keyed by the submitted task", () => {
    const sent = {
      message_id: "user-1",
      task_id: "task-1",
      message_created_at: "2026-12-23T10:00:00Z",
      created_at: "2026-12-23T10:00:00Z",
    };
    const messages = [
      {
        id: "user-1",
        chat_session_id: "session",
        role: "user" as const,
        content: "prompt",
        task_id: "task-1",
        created_at: "2026-12-23T10:00:00Z",
      },
      {
        id: "assistant-unkeyed",
        chat_session_id: "session",
        role: "assistant" as const,
        content: "fallback",
        task_id: null,
        created_at: "2026-12-23T10:01:00Z",
      },
      {
        id: "assistant-keyed",
        chat_session_id: "session",
        role: "assistant" as const,
        content: "keyed",
        task_id: "task-1",
        created_at: "2026-12-23T10:02:00Z",
      },
    ];

    expect(findSessionKnowledgeReply(messages, sent)?.content).toBe("keyed");
  });
});
