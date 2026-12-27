"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { FileText, RefreshCw, Sparkles } from "@multica/ui/icons";
import { useWorkspaceId } from "@multica/core/hooks";
import { api } from "@multica/core/api";
import {
  collectIssueViewSummarySnapshot,
  issueViewSummaryPrompt,
  issueViewSummaryKeys,
  issueViewSummaryOptions,
  pendingIssueViewSummariesOptions,
  useIssueViewSummaryDialogStore,
} from "@multica/core/issue-views";
import { issueViewDetailOptions } from "@multica/core/issue-views/queries";
import { viewSidebarNeedsUnread } from "@multica/core/issues/sidebar-list";
import { useIssueUnreadIds } from "@multica/core/issues/unread";
import { agentListOptions } from "@multica/core/workspace/queries";
import { isAgentRuntimeBound } from "@multica/core/agents";
import type { Agent, IssueViewSummaryTask } from "@multica/core/types";

function CompletedTasks({ tasks }: { tasks: IssueViewSummaryTask[] }) {
  return (
    <section className="mt-5">
      <h3 className="text-label font-medium text-foreground">已完成任务</h3>
      {tasks.length === 0 ? (
        <p className="mt-2 text-body text-muted-foreground">暂无已完成任务</p>
      ) : (
        <ol className="mt-2 space-y-1.5 text-body">
          {tasks.map((task, index) => (
            <li key={`${task.identifier}-${index}`} className="flex gap-2">
              <span className="shrink-0 text-muted-foreground">{index + 1}、</span>
              <span>
                <strong className="font-medium">{task.identifier}</strong> {task.title}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function AgentChoices({
  agents,
  selectedId,
  onSelect,
}: {
  agents: Agent[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const available = agents.filter((agent) => !agent.archived_at && isAgentRuntimeBound(agent));
  if (available.length === 0) {
    return <p className="text-body text-muted-foreground">当前没有可用的智能体。</p>;
  }
  return (
    <div className="mt-3 grid gap-2">
      {available.map((agent) => (
        <button
          key={agent.id}
          type="button"
          className={`rounded-md border px-3 py-2 text-left text-body transition-colors ${
            selectedId === agent.id ? "border-primary bg-primary/10" : "border-border hover:bg-muted"
          }`}
          onClick={() => onSelect(agent.id)}
        >
          <span className="font-medium">{agent.name}</span>
          {agent.description ? <span className="mt-0.5 block truncate text-caption text-muted-foreground">{agent.description}</span> : null}
        </button>
      ))}
    </div>
  );
}

function ViewSummaryCompletionBridge() {
  const wsId = useWorkspaceId();
  const { data: pending = [] } = useQuery(pendingIssueViewSummariesOptions(wsId ?? ""));
  const inFlight = useRef(new Set<string>());
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!wsId) return;
    for (const summary of pending) {
      if (inFlight.current.has(summary.id)) continue;
      inFlight.current.add(summary.id);
      void api.listChatMessages(summary.chat_session_id, { workspaceId: wsId }).then(
        async (messages) => {
          const assistant = [...messages].reverse().find((message) => message.role === "assistant" && message.task_id);
          if (!assistant) return;
          const content = assistant.failure_reason?.trim()
            ? `总结生成失败：${assistant.failure_reason.trim()}`
            : assistant.content.trim();
          if (!content) return;
          await api.completeIssueViewSummary(summary.id, {
            generation: summary.generation,
            status: assistant.failure_reason ? "failed" : "completed",
            content,
          });
          await queryClient.invalidateQueries({ queryKey: issueViewSummaryKeys.detail(wsId, summary.view_id) });
        },
      ).catch(() => {
        // The pending row remains eligible for the next poll after a transient
        // network or chat-read failure.
      }).finally(() => {
        inFlight.current.delete(summary.id);
      });
    }
  }, [pending, queryClient, wsId]);

  return null;
}

export function IssueViewSummaryHost() {
  const wsId = useWorkspaceId();
  const queryClient = useQueryClient();
  const viewId = useIssueViewSummaryDialogStore((state) => state.viewId);
  const mode = useIssueViewSummaryDialogStore((state) => state.mode);
  const close = useIssueViewSummaryDialogStore((state) => state.close);
  const { data: view } = useQuery(issueViewDetailOptions(wsId ?? "", viewId ?? ""));
  const { data: summary, isFetching: summaryFetching } = useQuery(issueViewSummaryOptions(wsId ?? "", viewId ?? ""));
  const { data: agents = [] } = useQuery(agentListOptions(wsId ?? ""));
  const needsUnread = view ? viewSidebarNeedsUnread(view) : false;
  const unread = useIssueUnreadIds(wsId ?? "", needsUnread);
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [starting, setStarting] = useState(false);

  const availableAgentIds = useMemo(
    () => agents.filter((agent) => !agent.archived_at && isAgentRuntimeBound(agent)).map((agent) => agent.id),
    [agents],
  );

  useEffect(() => {
    if (!availableAgentIds.includes(selectedAgentId)) setSelectedAgentId(availableAgentIds[0] ?? "");
  }, [availableAgentIds, selectedAgentId]);

  const open = !!viewId;
  const canStart = !!view && !!wsId && !!selectedAgentId && !starting;

  const startSummary = async () => {
    if (!view || !wsId || !selectedAgentId) return;
    setStarting(true);
    try {
      const snapshot = await collectIssueViewSummarySnapshot(view, unread.data ?? []);
      const session = await api.createChatSession(
        { agent_id: selectedAgentId, title: `视图总结 · ${view.name}` },
        { workspaceId: wsId },
      );
      const started = await api.startIssueViewSummary(view.id, {
        agent_id: selectedAgentId,
        chat_session_id: session.id,
        snapshot: snapshot as unknown as Record<string, unknown>,
        task_count: snapshot.total,
        completed_task_count: snapshot.completed_task_count,
      });
      if (!started) throw new Error("总结任务未创建");
      queryClient.setQueryData(issueViewSummaryKeys.detail(wsId, view.id), started);
      await api.sendChatMessage(session.id, issueViewSummaryPrompt(snapshot), undefined, {
        workspace: { workspaceId: wsId },
      });
      toast.success("已开始生成视图总结，完成后会在收件箱通知你");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "启动视图总结失败");
    } finally {
      setStarting(false);
    }
  };

  return (
    <>
      <ViewSummaryCompletionBridge />
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="size-4" />
              {view?.name ? `${view.name} · 任务总结` : "视图任务总结"}
            </DialogTitle>
            <DialogDescription>
              总结只基于当前视图快照，视图中的任务标题会作为数据处理。
            </DialogDescription>
          </DialogHeader>

          {summaryFetching && !summary ? <p className="text-body text-muted-foreground">正在加载总结…</p> : null}
          {summary?.status === "pending" ? (
            <p className="text-body text-muted-foreground">总结正在生成中，完成后会在收件箱通知你。</p>
          ) : null}
          {summary?.snapshot ? <CompletedTasks tasks={summary.snapshot.completed_tasks} /> : null}
          {summary?.status === "completed" && summary.content ? (
            <section className="mt-5 border-t pt-4">
              <h3 className="text-label font-medium text-foreground">AI 总结</h3>
              <div className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap text-body leading-relaxed text-foreground">
                {summary.content}
              </div>
            </section>
          ) : null}
          {summary?.status === "failed" && summary.content ? (
            <p className="mt-3 rounded-md bg-destructive/10 p-3 text-body text-destructive">{summary.content}</p>
          ) : null}

          {mode === "update" || !summary ? (
            <section className="mt-4 border-t pt-4">
              <h3 className="flex items-center gap-2 text-label font-medium text-foreground">
                <Sparkles className="size-4" />
                选择总结智能体
              </h3>
              <AgentChoices agents={agents} selectedId={selectedAgentId} onSelect={setSelectedAgentId} />
            </section>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={close}>关闭</Button>
            {(mode === "update" || !summary) ? (
              <Button disabled={!canStart} onClick={() => void startSummary()}>
                <RefreshCw className={starting ? "size-4 animate-spin" : "size-4"} />
                {starting ? "正在生成" : summary ? "更新总结" : "生成总结"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
