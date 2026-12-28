"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Loader2, MessageSquare, User, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { useCurrentWorkspace } from "@multica/core/paths";
import { RichContent } from "../rich-content";
import { useT } from "../i18n";
import { LocalCodexChangesCard } from "./local-codex-changes-card";
import {
  fetchLocalCodexThread,
  fetchRemoteLocalCodexThread,
  type LocalCodexMessage,
  type LocalCodexThread,
} from "./local-codex-projects";
import { useAppShell } from "./app-shell-context";

function formatMessageTime(value: LocalCodexMessage["time"]): string {
  if (value === null) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function TranscriptMessage({ message }: { message: LocalCodexMessage }) {
  const { t } = useT("layout");
  const isUser = message.role === "user";
  const isProgress = message.role === "progress";
  const label =
    isUser
      ? t(($) => $.sidebar.local_codex_message_user)
      : isProgress
        ? t(($) => $.sidebar.local_codex_message_progress)
        : t(($) => $.sidebar.local_codex_message_assistant);
  const time = formatMessageTime(message.time);
  const text = message.text || "（空消息）";

  if (isUser) {
    return (
      <article className="flex items-end justify-end gap-3 py-3">
        <div className="min-w-0 max-w-[min(80%,48rem)]">
          <div className="mb-1.5 flex items-center justify-end gap-2 px-1 text-caption text-muted-foreground">
            <span className="font-medium text-foreground">{label}</span>
            {time ? <time>{time}</time> : null}
          </div>
          <div className="rounded-2xl rounded-br-md bg-muted px-4 py-3 text-body text-foreground shadow-surface">
            <RichContent content={text} density="compact" phase="settled" />
          </div>
        </div>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <User className="size-4" />
        </span>
      </article>
    );
  }

  return (
    <article className={cn("flex items-start gap-3 py-3", isProgress && "opacity-80")}>
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full",
          isProgress ? "bg-muted text-muted-foreground" : "bg-brand/10 text-brand",
        )}
      >
        {isProgress ? <Loader2 className="size-4" /> : <Bot className="size-4" />}
      </span>
      <div className="min-w-0 max-w-[min(86%,52rem)]">
        <div className="mb-1.5 flex items-center gap-2 px-1 text-caption text-muted-foreground">
          <span className="font-medium text-foreground">{label}</span>
          {time ? <time>{time}</time> : null}
        </div>
        <div
          className={cn(
            "rounded-2xl rounded-tl-md border px-4 py-3 text-body shadow-surface",
            isProgress ? "border-transparent bg-muted/60 text-muted-foreground" : "border-surface-border bg-card",
          )}
        >
          <RichContent content={text} density="compact" phase="settled" />
        </div>
      </div>
    </article>
  );
}

export function LocalCodexSessionPanel({ thread }: { thread: LocalCodexThread }) {
  const { t } = useT("layout");
  const shell = useAppShell();
  const workspaceId = useCurrentWorkspace()?.id ?? "";
  const scrollRef = useRef<HTMLDivElement>(null);
  const transcriptQuery = useQuery({
    queryKey: ["local-codex", "thread", workspaceId, thread.remoteId ?? thread.localThreadId ?? thread.id],
    queryFn: () =>
      thread.remoteId
        ? fetchRemoteLocalCodexThread(thread.remoteId)
        : fetchLocalCodexThread(thread.localThreadId ?? thread.id),
    staleTime: 30_000,
  });
  const messageCount = transcriptQuery.data?.messages.length ?? 0;
  const localThreadId = thread.localThreadId ?? (!thread.remoteId ? thread.id : null);

  useEffect(() => {
    if (!messageCount) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [thread.id, messageCount]);

  return (
    <aside
      data-mc="local-codex-session-panel"
      className="relative z-10 flex h-full min-w-0 w-full flex-1 flex-col border-l border-surface-border bg-page-canvas"
    >
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b bg-card px-4 md:px-8">
        <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-body font-semibold">{thread.title || "未命名会话"}</h2>
          <p className="truncate text-caption text-muted-foreground">
            {[thread.model, thread.branch].filter(Boolean).join(" · ") || "本地 Codex 会话"}
          </p>
        </div>
        <IconButton
          label={t(($) => $.sidebar.close_local_codex_session)}
          size="icon-sm"
          variant="ghost"
          onClick={shell?.closeLocalCodexThread}
        >
          <X />
        </IconButton>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {transcriptQuery.isPending ? (
          <div className="flex min-h-32 items-center justify-center text-caption text-muted-foreground">
            <Loader2 className="mr-2 animate-spin" />{t(($) => $.sidebar.local_codex_session_loading)}
          </div>
        ) : transcriptQuery.error ? (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-caption text-warning">
            {transcriptQuery.error instanceof Error ? transcriptQuery.error.message : "读取会话失败，请重试"}
          </div>
        ) : transcriptQuery.data?.messages.length ? (
          <div className="mx-auto w-full max-w-4xl px-4 py-6 md:px-8 md:py-8">
            <div className="divide-y divide-transparent">
              {transcriptQuery.data.messages.map((message, index) => (
                <TranscriptMessage key={`${message.time ?? "message"}-${index}`} message={message} />
              ))}
            </div>
          </div>
        ) : (
          <div className="flex min-h-32 items-center justify-center text-caption text-muted-foreground">
            {t(($) => $.sidebar.local_codex_session_empty)}
          </div>
        )}
        <LocalCodexChangesCard threadId={localThreadId} />
      </div>
    </aside>
  );
}
