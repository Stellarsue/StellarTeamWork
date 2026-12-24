"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenText, Loader2, Sparkles } from "@multica/ui/icons";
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
import { api } from "@multica/core/api";
import { agentListOptions } from "@multica/core/workspace/queries";
import { docKeys, docTreeOptions } from "@multica/core/docs";
import {
  buildSessionKnowledgeGenerationPrompt,
  findSessionKnowledgeReply,
  formatSessionKnowledgeTranscript,
  type SessionKnowledgeMessage,
} from "@multica/core/docs/session-knowledge";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Agent, ChatMessage, ChatSession, Doc, DocFolder, DocTree, Project, SendChatMessageResponse } from "@multica/core/types";
import { useNavigation } from "../navigation";
import { useT } from "../i18n";
import {
  fetchLocalCodexThread,
  fetchRemoteLocalCodexThread,
  type LocalCodexThread,
} from "./local-codex-projects";

export type SessionKnowledgeSource =
  | { kind: "chat"; project: Project; session: ChatSession }
  | { kind: "local_codex"; project: Project; thread: LocalCodexThread };

function sourceTitle(source: SessionKnowledgeSource): string {
  return source.kind === "chat"
    ? source.session.title.trim()
    : source.thread.title.trim();
}

function sourceId(source: SessionKnowledgeSource): string {
  return source.kind === "chat"
    ? source.session.id
    : source.thread.remoteId ?? source.thread.localThreadId ?? source.thread.id;
}

async function loadSourceMessages(source: SessionKnowledgeSource, workspaceId?: string): Promise<SessionKnowledgeMessage[]> {
  if (source.kind === "chat") {
    const messages = await api.listChatMessages(source.session.id, workspaceId ? { workspaceId } : undefined);
    return messages
      .filter((message: ChatMessage) => {
        if (message.role !== "user" && message.role !== "assistant") return false;
        return !["wakeup", "onboarding_kickoff"].includes(message.message_kind ?? "");
      })
      .map((message) => ({ role: message.role, content: message.content }));
  }

  const transcript = source.thread.remoteId
    ? await fetchRemoteLocalCodexThread(source.thread.remoteId)
    : await fetchLocalCodexThread(source.thread.localThreadId ?? source.thread.id);
  return transcript.messages.map((message) => ({ role: message.role, content: message.text }));
}

function folderPath(folder: DocFolder, folders: readonly DocFolder[]): string {
  const parents: string[] = [];
  const byId = new Map(folders.map((item) => [item.id, item]));
  let current: DocFolder | undefined = folder;
  while (current) {
    parents.unshift(current.title);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return parents.join(" / ");
}

function knowledgeAgents(agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => !agent.archived_at && agent.runtime_bound !== false);
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForKnowledgeReply(
  sessionId: string,
  sent: SendChatMessageResponse,
  workspaceId: string,
): Promise<string> {
  const timeoutAt = Date.now() + 180_000;
  while (Date.now() < timeoutAt) {
    const messages = await api.listChatMessages(sessionId, { workspaceId });
    const reply = findSessionKnowledgeReply(messages, sent);
    if (reply) {
      if (reply.failure_reason) throw new Error(reply.content || "智能体处理失败");
      if (reply.message_kind === "no_response" || !reply.content.trim()) {
        throw new Error("智能体没有生成知识文档内容");
      }
      return reply.content.trim();
    }
    await wait(1_000);
  }
  throw new Error("智能体处理超时，请稍后重试");
}

export function SessionKnowledgeDialog({
  source,
  open,
  onOpenChange,
}: {
  source: SessionKnowledgeSource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("layout");
  const wsId = useWorkspaceId();
  const queryClient = useQueryClient();
  const paths = useWorkspacePaths();
  const navigation = useNavigation();
  const [title, setTitle] = useState("");
  const [agentId, setAgentId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [instructions, setInstructions] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const agentsQuery = useQuery({
    ...agentListOptions(wsId),
    enabled: open && !!wsId,
  });
  const docsQuery = useQuery({
    ...docTreeOptions(wsId),
    enabled: open && !!wsId,
  });
  const transcriptQuery = useQuery({
    queryKey: ["session-knowledge", wsId, source?.kind ?? "", source ? sourceId(source) : ""],
    queryFn: () => loadSourceMessages(source!, wsId),
    enabled: open && !!source,
    staleTime: 30_000,
  });

  const agents = useMemo(() => knowledgeAgents(agentsQuery.data ?? []), [agentsQuery.data]);
  const folders = useMemo(
    () =>
      (docsQuery.data?.folders ?? [])
        .filter((folder) => folder.visibility === "workspace")
        .sort((a, b) => folderPath(a, docsQuery.data?.folders ?? []).localeCompare(folderPath(b, docsQuery.data?.folders ?? []))),
    [docsQuery.data?.folders],
  );

  useEffect(() => {
    if (!open || !source) return;
    setTitle(sourceTitle(source) || t(($) => $.panels.work.session_knowledge.untitled));
    setAgentId(source.kind === "chat" ? source.session.agent_id : "");
    setFolderId("");
    setInstructions(t(($) => $.panels.work.session_knowledge.default_instructions));
    setSubmitting(false);
  }, [open, source, t]);

  useEffect(() => {
    if (!open || agentId || agents.length === 0) return;
    setAgentId(agents[0]!.id);
  }, [agentId, agents, open]);

  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const selectedFolder = folders.find((folder) => folder.id === folderId);
  const sourceMessages = transcriptQuery.data ?? [];
  const displaySourceTitle = source ? sourceTitle(source) : "";
  const canSubmit =
    !!source &&
    !!selectedAgent &&
    sourceMessages.some((message) => message.role !== "progress" && message.content.trim()) &&
    !submitting &&
    !transcriptQuery.isPending;

  const handleSubmit = async () => {
    if (!source || !selectedAgent || !canSubmit) return;
    setSubmitting(true);
    // The parent keeps this dialog mounted with a null source after closing,
    // so the non-blocking worker and its status card continue to run.
    onOpenChange(false);
    let temporarySession: ChatSession | null = null;
    let generatedContent = false;
    let archiveSucceeded = false;
    try {
      const transcript = formatSessionKnowledgeTranscript(sourceMessages).text;
      const prompt = buildSessionKnowledgeGenerationPrompt({
        title: title.trim() || sourceTitle(source),
        projectTitle: source.project.title,
        sourceTitle: sourceTitle(source),
        sourceKind: source.kind,
        transcript,
        customInstructions: instructions,
      });
      temporarySession = await api.createChatSession({
        agent_id: selectedAgent.id,
        title: `知识文档整理 · ${title.trim() || sourceTitle(source)}`,
        project_id: source.project.id,
      }, { workspaceId: wsId });
      const sent = await api.sendChatMessage(temporarySession.id, prompt, undefined, { workspace: { workspaceId: wsId } });
      const content = await waitForKnowledgeReply(temporarySession.id, sent, wsId);
      generatedContent = true;
      const document = await api.createDoc({
        title: title.trim() || t(($) => $.panels.work.session_knowledge.untitled),
        content,
        folderId: folderId || null,
        visibility: selectedFolder?.visibility ?? "workspace",
        message: t(($) => $.panels.work.session_knowledge.create_message),
      }, { workspaceId: wsId });
      archiveSucceeded = true;
      queryClient.setQueryData<Doc>(docKeys.detail(wsId, document.id), document);
      queryClient.setQueryData<DocTree>(docKeys.tree(wsId), (tree) =>
        tree
          ? {
              ...tree,
              docs: [...tree.docs.filter((doc) => doc.id !== document.id), document],
            }
          : tree,
      );
      void queryClient.invalidateQueries({ queryKey: docKeys.all(wsId) });
      toast.success(t(($) => $.panels.work.session_knowledge.started), {
        action: {
          label: t(($) => $.nav.docs),
          onClick: () => navigation.push(paths.docDetail(document.id)),
        },
      });
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : t(($) => $.panels.work.session_knowledge.failed);
      toast.error(message, generatedContent
        ? { description: t(($) => $.panels.work.session_knowledge.recovery_hint) }
        : undefined);
    } finally {
      // Keep the generated assistant reply when document creation fails. The
      // previous cleanup deleted the only copy, making a transient Docs error
      // unrecoverable. Successful archives still remove the temporary session.
      if (temporarySession && archiveSucceeded) {
        await api.deleteChatSession(temporarySession.id, { workspaceId: wsId }).catch(() => undefined);
      }
      setSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
        <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpenText className="size-4 text-brand" />
            {t(($) => $.panels.work.session_knowledge.title)}
          </DialogTitle>
          <DialogDescription>
            {t(($) => $.panels.work.session_knowledge.description)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-brand/20 bg-brand/5 p-3 text-caption">
            <div className="font-medium text-foreground">{displaySourceTitle}</div>
            <div className="mt-1 text-muted-foreground">
              {source?.project.title} · {sourceMessages.length} {t(($) => $.panels.work.session_knowledge.messages)}
            </div>
          </div>

          <label className="block text-caption font-medium">
            {t(($) => $.panels.work.session_knowledge.agent)}
            <select
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
              disabled={agentsQuery.isPending || submitting}
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t(($) => $.panels.work.session_knowledge.select_agent)}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>{agent.name}</option>
              ))}
            </select>
          </label>

          <label className="block text-caption font-medium">
            {t(($) => $.panels.work.session_knowledge.document_title)}
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={submitting}
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>

          <label className="block text-caption font-medium">
            {t(($) => $.panels.work.session_knowledge.folder)}
            <select
              value={folderId}
              onChange={(event) => setFolderId(event.target.value)}
              disabled={docsQuery.isPending || submitting}
              className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t(($) => $.panels.work.session_knowledge.root_folder)}</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>{folderPath(folder, folders)}</option>
              ))}
            </select>
          </label>

          <label className="block text-caption font-medium">
            {t(($) => $.panels.work.session_knowledge.instructions)}
            <textarea
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              disabled={submitting}
              placeholder={t(($) => $.panels.work.session_knowledge.instructions_placeholder)}
              rows={3}
              className="mt-1 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>

          {transcriptQuery.isPending && (
            <div className="flex items-center gap-2 text-caption text-muted-foreground">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
              {t(($) => $.panels.work.session_knowledge.loading)}
            </div>
          )}
          {transcriptQuery.error && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-caption text-warning">
              {transcriptQuery.error instanceof Error
                ? transcriptQuery.error.message
                : t(($) => $.panels.work.session_knowledge.load_failed)}
            </div>
          )}
          {!transcriptQuery.isPending && !transcriptQuery.error && sourceMessages.length === 0 && (
            <div className="rounded-lg border border-dashed p-3 text-caption text-muted-foreground">
              {t(($) => $.panels.work.session_knowledge.empty)}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t(($) => $.panels.work.session_knowledge.cancel)}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={!canSubmit}>
            {submitting ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <Sparkles className="size-3.5" />}
            {submitting
              ? t(($) => $.panels.work.session_knowledge.creating)
              : t(($) => $.panels.work.session_knowledge.create)}
          </Button>
        </DialogFooter>
        </DialogContent>
      </Dialog>
      {submitting && (
        <div
          className="pointer-events-none fixed right-4 bottom-20 z-[80] w-[min(22rem,calc(100vw-2rem))]"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 rounded-xl border border-brand/20 bg-card/95 p-3 shadow-lg backdrop-blur-sm">
            <div className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
              <Sparkles className="size-4 animate-pulse motion-reduce:animate-none" />
              <Loader2 className="absolute -inset-1 size-11 animate-spin text-brand/50 motion-reduce:animate-none" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-caption font-medium text-foreground">
                {t(($) => $.panels.work.session_knowledge.waiting_title)}
              </div>
              <div className="mt-0.5 line-clamp-2 text-micro text-muted-foreground">
                {t(($) => $.panels.work.session_knowledge.waiting_description)}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
