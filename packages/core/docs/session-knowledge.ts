import type { ChatMessage, SendChatMessageResponse } from "../types";

export type SessionKnowledgeMessageRole = "user" | "assistant" | "progress";

export interface SessionKnowledgeMessage {
  role: SessionKnowledgeMessageRole;
  content: string;
}

export interface SessionKnowledgeGenerationPromptInput {
  title: string;
  projectTitle: string;
  sourceTitle: string;
  sourceKind: "chat" | "local_codex";
  transcript: string;
  customInstructions?: string;
}

const DEFAULT_MAX_TRANSCRIPT_CHARS = 120_000;
const TRANSCRIPT_HEAD_CHARS = 72_000;
const TRANSCRIPT_TAIL_CHARS = 48_000;

function cleanText(value: string): string {
  return value.replaceAll(String.fromCharCode(0), "").trim();
}

/**
 * Finds the assistant reply for a just-submitted temporary chat turn.
 *
 * The task id is the primary key, but older deployments can omit it from the
 * persisted assistant row. The sent user-message id and creation timestamp
 * keep the fallback scoped to this turn so an earlier reply is never reused.
 */
export function findSessionKnowledgeReply(
  messages: readonly ChatMessage[],
  sent: SendChatMessageResponse,
): ChatMessage | undefined {
  const sentIndex = messages.findIndex((message) => message.id === sent.message_id);
  const afterSent = sentIndex >= 0
    ? messages.slice(sentIndex + 1)
    : messages.filter((message) => {
        if (!sent.message_created_at || !message.created_at) return true;
        const sentAt = Date.parse(sent.message_created_at);
        const messageAt = Date.parse(message.created_at);
        return !Number.isFinite(sentAt) || !Number.isFinite(messageAt) || messageAt >= sentAt;
      });
  const taskIds = new Set<string>(
    [sent.task_id, sent.message_task_id].filter((id): id is string => Boolean(id)),
  );
  return (
    afterSent.find(
      (message) => message.role === "assistant" && message.task_id !== null && taskIds.has(message.task_id),
    ) ?? afterSent.find((message) => message.role === "assistant")
  );
}

function roleLabel(role: Exclude<SessionKnowledgeMessageRole, "progress">): string {
  return role === "user" ? "用户" : "智能体";
}

export function formatSessionKnowledgeTranscript(
  messages: readonly SessionKnowledgeMessage[],
  maxChars = DEFAULT_MAX_TRANSCRIPT_CHARS,
): { text: string; truncated: boolean } {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role === "progress") continue;
    const content = cleanText(message.content);
    if (!content) continue;
    lines.push(`### ${roleLabel(message.role)}\n\n${content}`);
  }

  const text = lines.join("\n\n---\n\n");
  if (text.length <= maxChars) return { text, truncated: false };

  const head = Math.min(TRANSCRIPT_HEAD_CHARS, Math.floor(maxChars * 0.6));
  const tail = Math.min(TRANSCRIPT_TAIL_CHARS, maxChars - head);
  return {
    text: `${text.slice(0, head)}\n\n[原始会话过长，中间内容已省略]\n\n${text.slice(-tail)}`,
    truncated: true,
  };
}

export function buildSessionKnowledgeGenerationPrompt({
  title,
  projectTitle,
  sourceTitle,
  sourceKind,
  transcript,
  customInstructions,
}: SessionKnowledgeGenerationPromptInput): string {
  const extra = cleanText(customInstructions ?? "");
  const sourceType = sourceKind === "chat" ? "工作区聊天" : "本地 Codex 会话";
  return `请把下面的会话记录整理成一篇适合长期查阅和复用的知识文档。请直接输出最终 Markdown，不要输出分析过程、草稿说明或代码围栏。

文档标题：${cleanText(title) || "未命名知识文档"}
项目：${cleanText(projectTitle)}
来源：${sourceType} · ${cleanText(sourceTitle)}

整理要求：
- 先判断文档类型，例如技术方案、问题复盘、会议纪要、操作手册、算法说明或需求分析。
- 根据实际内容自动选择章节，不要输出空章节。至少包含“文档概述”“背景与上下文”“关键结论与决策”“风险与待确认事项”。
- 只有在会话中确实出现相关内容时，才加入目标与非目标、现状分析、术语、架构、模块职责、数据模型、数据流、算法原理、核心逻辑、接口协议、代码配置、示例、实施步骤、测试验证、性能、安全、故障排查、方案取舍、后续计划等章节。
- 在概述之后生成目录，目录链接必须指向最终实际存在的二级或三级标题。
- 只保留会话中有依据的事实。无法确认的内容标记为“待确认”，不要补造结论。
- 删除寒暄、重复讨论和过程性日志，保留代码、命令、配置、数据结构、决策及决策理由。
- 发现密码、Token、密钥或个人隐私时使用“[已隐藏]”替代。
- 文档语言跟随原始会话。结尾补充“参考资料与来源”和 5 到 10 个关键词。
${extra ? `\n补充要求：\n${extra}` : ""}

以下是原始会话记录：

<session-transcript>
${transcript || "暂无可整理的会话内容。"}
</session-transcript>`;
}
