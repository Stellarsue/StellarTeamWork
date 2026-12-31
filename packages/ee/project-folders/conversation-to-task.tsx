"use client";

import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Loader2, MessageSquare, Square } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { DropdownMenuItem } from "@multica/ui/components/ui/dropdown-menu";
import { api } from "@multica/core/api";
import { useCreateIssue } from "@multica/core/issues/mutations";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueViewEverywhereOptions } from "@multica/core/issue-views/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { ChatMessage, ChatSession, LocalCodexMessageRecord, LocalCodexThreadRecord } from "@multica/core/types";
import type { IssueView } from "@multica/core/api/schemas";
import type { SidebarFolder } from "@multica/core/projects/folder-tree";
import { useWorkspaceId } from "@multica/core/hooks";
import { useFoldersT } from "./i18n";
import { projectFolderListOptions } from "./data";

type ConversationKind = "chat" | "local_codex";

interface ConversationSource {
  id: string;
  key: string;
  kind: ConversationKind;
  title: string;
  projectId: string;
  projectName: string;
}

type ConversationMessages = readonly (Pick<ChatMessage, "role" | "content"> | LocalCodexMessageRecord)[];

interface LoadedConversation {
  source: ConversationSource;
  messages: ConversationMessages;
}

/** Channel-created chats are platform records and are not user conversations. */
export function isPlatformTaskRecord(session: Pick<ChatSession, "channel_source">): boolean {
  return Boolean(session.channel_source);
}

export function selectableIssueViews(
  views: readonly IssueView[],
  projectIds: ReadonlySet<string>,
): IssueView[] {
  return views
    .filter(
      (view) =>
        view.assignment_mode === "manual" &&
        (view.scope_type !== "project" || (typeof view.scope_id === "string" && projectIds.has(view.scope_id))),
    )
    .sort((left, right) => left.name.localeCompare(right.name));
}

interface ConversationToTaskDialogState {
  folder: SidebarFolder | null;
  open: (folder: SidebarFolder) => void;
  close: () => void;
}

export const useConversationToTaskStore = create<ConversationToTaskDialogState>((set) => ({
  folder: null,
  open: (folder) => set({ folder }),
  close: () => set({ folder: null }),
}));

export function ConversationToTaskFolderMenuItem({ folder }: { folder: SidebarFolder }) {
  const t = useFoldersT();
  const open = useConversationToTaskStore((state) => state.open);

  return (
    <DropdownMenuItem onClick={() => open(folder)}>
      <MessageSquare className="size-3.5" />
      {t("conversation_to_task")}
    </DropdownMenuItem>
  );
}

function sourceKey(kind: ConversationKind, id: string): string {
  return `${kind}:${id}`;
}

function displayTitle(title: string, fallback: string): string {
  return title.trim() || fallback;
}

function formatTranscript(
  source: ConversationSource,
  messages: readonly (Pick<ChatMessage, "role" | "content"> | LocalCodexMessageRecord)[],
  t: ReturnType<typeof useFoldersT>,
): string {
  const transcript = messages
    .filter((message) => {
      const text = "content" in message ? message.content : message.text;
      return text.trim() !== "" && ("content" in message || message.role !== "progress");
    })
    .map((message) => {
      const text = "content" in message ? message.content : message.text;
      const role = message.role === "user" ? t("conversation_to_task_user") : t("conversation_to_task_assistant");
      return `### ${role}\n\n${text.trim()}`;
    })
    .join("\n\n");
  const header = [
    `${t("conversation_to_task_source")}: ${source.kind === "chat" ? t("conversation_to_task_chat") : t("conversation_to_task_local_codex")}`,
    `${t("conversation_to_task_project")}: ${source.projectName}`,
    `${t("conversation_to_task_id")}: ${source.id}`,
  ].join("\n");
  const body = transcript || t("conversation_to_task_no_messages");
  const description = `${header}\n\n## ${t("conversation_to_task_transcript")}\n\n${body}`;
  return Array.from(description).slice(0, 65536).join("");
}

function ConversationRow({
  source,
  selected,
  onToggle,
  t,
}: {
  source: ConversationSource;
  selected: boolean;
  onToggle: () => void;
  t: ReturnType<typeof useFoldersT>;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
        selected ? "border-brand bg-brand/5" : "border-surface-border hover:bg-accent"
      }`}
    >
      {selected ? <Check className="size-4 shrink-0 text-brand" /> : <Square className="size-4 shrink-0" />}
      <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{source.title}</span>
        <span className="block truncate text-caption text-muted-foreground">
          {source.projectName} · {source.kind === "chat" ? t("conversation_to_task_chat") : t("conversation_to_task_local_codex")}
        </span>
      </span>
    </button>
  );
}

function ConversationToTaskDialog({ folder, onClose }: { folder: SidebarFolder; onClose: () => void }) {
  const t = useFoldersT();
  const workspaceId = useWorkspaceId();
  const createIssue = useCreateIssue();
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [selectionInitialized, setSelectionInitialized] = useState(false);
  const [selectedViewId, setSelectedViewId] = useState("");
  const [converting, setConverting] = useState(false);

  const { data: folderData, isPending: foldersPending } = useQuery(projectFolderListOptions(workspaceId));
  const { data: projects = [], isPending: projectsPending } = useQuery(projectListOptions(workspaceId));
  const { data: chatSessions = [], isPending: chatSessionsPending } = useQuery(
    chatSessionsOptions(workspaceId),
  );
  const { data: localThreads = [], isPending: localThreadsPending } = useQuery({
    queryKey: ["local-codex", "remote-threads", workspaceId],
    queryFn: async () => (await api.listLocalCodexThreads()).threads,
  });
  const { data: issueViews = [], isPending: issueViewsPending } = useQuery(issueViewEverywhereOptions(workspaceId));

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const projectIds = useMemo(
    () =>
      new Set(
        (folderData?.filed ?? [])
          .filter((filed) => filed.folder_id === folder.id && projectById.has(filed.project_id))
          .map((filed) => filed.project_id),
      ),
    [folder.id, folderData?.filed, projectById],
  );
  const targetViews = useMemo(
    () => selectableIssueViews(issueViews, projectIds),
    [issueViews, projectIds],
  );
  const selectedView = targetViews.find((view) => view.id === selectedViewId) ?? targetViews[0];
  const sources = useMemo<ConversationSource[]>(() => {
    const chatSources = chatSessions
      .filter(
        (session) =>
          session.status !== "archived" &&
          !isPlatformTaskRecord(session) &&
          session.project_id &&
          projectIds.has(session.project_id),
      )
      .map((session) => toChatSource(session, projectById.get(session.project_id! )?.title ?? folder.name, t));
    const localSources = localThreads
      .filter((thread) => !thread.archived && thread.project_id && projectIds.has(thread.project_id))
      .map((thread) => toLocalCodexSource(thread, projectById.get(thread.project_id!)?.title ?? folder.name, t));
    return [...chatSources, ...localSources].sort((left, right) => left.title.localeCompare(right.title));
  }, [chatSessions, folder.name, localThreads, projectById, projectIds, t]);
  const loading = foldersPending || projectsPending || chatSessionsPending || localThreadsPending || issueViewsPending;
  const selectedSources = sources.filter((source) => selectedKeys.has(source.key));
  const busy = converting || createIssue.isPending;

  useEffect(() => {
    if (!selectionInitialized && !loading) {
      setSelectedKeys(new Set(sources.map((source) => source.key)));
      setSelectionInitialized(true);
    }
  }, [loading, selectionInitialized, sources]);

  useEffect(() => {
    if (selectedViewId && targetViews.some((view) => view.id === selectedViewId)) return;
    setSelectedViewId(targetViews[0]?.id ?? "");
  }, [selectedViewId, targetViews]);

  const toggle = (key: string) => {
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    setSelectedKeys((current) =>
      current.size === sources.length ? new Set() : new Set(sources.map((source) => source.key)),
    );
  };

  const convert = async () => {
    if (selectedSources.length === 0) return;
    setConverting(true);
    let created = 0;
    let details: LoadedConversation[] = [];
    try {
      details = await Promise.all(
        selectedSources.map(async (source) => ({
          source,
          messages: source.kind === "chat"
            ? await api.listChatMessages(source.id)
            : (await api.getLocalCodexThread(source.id)).messages,
        })),
      );
      for (const detail of details) {
        const issue = await createIssue.mutateAsync({
          title: detail.source.title,
          description: formatTranscript(detail.source, detail.messages, t),
          project_id: detail.source.projectId,
        });
        if (selectedView) await api.addIssueToView(selectedView.id, issue.id);
        created += 1;
      }
      toast.success(t("conversation_to_task_created", { count: String(created) }));
      onClose();
    } catch {
      toast.error(t("conversation_to_task_failed"));
      if (created > 0) {
        setSelectedKeys((current) => {
          const next = new Set(current);
          details.slice(0, created).forEach((detail) => next.delete(detail.source.key));
          return next;
        });
      }
    } finally {
      setConverting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("conversation_to_task_title")}</DialogTitle>
          <DialogDescription>{t("conversation_to_task_description", { name: folder.name })}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-caption text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("conversation_to_task_loading")}
          </div>
        ) : sources.length === 0 ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-caption text-muted-foreground">
            {t("conversation_to_task_empty")}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="conversation-to-task-view" className="text-caption font-medium">
                {t("conversation_to_task_view_label")}
              </label>
              <Select
                items={targetViews.map((view) => ({ value: view.id, label: view.name }))}
                value={selectedView?.id ?? ""}
                onValueChange={(value) => value && setSelectedViewId(value)}
              >
                <SelectTrigger
                  id="conversation-to-task-view"
                  className="w-full"
                  disabled={busy || targetViews.length === 0}
                  aria-label={t("conversation_to_task_view_label")}
                >
                  <SelectValue placeholder={t("conversation_to_task_view_placeholder")}>
                    {() => selectedView?.name ?? t("conversation_to_task_view_placeholder")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {targetViews.map((view) => (
                    <SelectItem key={view.id} value={view.id}>
                      {view.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {targetViews.length === 0 && (
                <p className="text-caption text-muted-foreground">{t("conversation_to_task_view_empty")}</p>
              )}
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-caption text-muted-foreground">
                {t("conversation_to_task_selected", { count: String(selectedSources.length) })}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={toggleAll}>
                {selectedSources.length === sources.length
                  ? t("conversation_to_task_deselect_all")
                  : t("conversation_to_task_select_all")}
              </Button>
            </div>
            <div className="max-h-[min(50vh,28rem)] space-y-2 overflow-y-auto pr-1">
              {sources.map((source) => (
                <ConversationRow
                  key={source.key}
                  source={source}
                  selected={selectedKeys.has(source.key)}
                  onToggle={() => toggle(source.key)}
                  t={t}
                />
              ))}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={loading || selectedSources.length === 0 || !selectedView || busy}
            onClick={() => void convert()}
          >
            {createIssue.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {createIssue.isPending ? t("conversation_to_task_converting") : t("conversation_to_task_convert")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function toChatSource(session: ChatSession, projectName: string, t: ReturnType<typeof useFoldersT>): ConversationSource {
  return {
    id: session.id,
    key: sourceKey("chat", session.id),
    kind: "chat",
    title: displayTitle(session.title, t("conversation_to_task_untitled")),
    projectId: session.project_id!,
    projectName,
  };
}

function toLocalCodexSource(
  thread: LocalCodexThreadRecord,
  projectName: string,
  t: ReturnType<typeof useFoldersT>,
): ConversationSource {
  return {
    id: thread.id,
    key: sourceKey("local_codex", thread.id),
    kind: "local_codex",
    title: displayTitle(thread.title, t("conversation_to_task_untitled")),
    projectId: thread.project_id!,
    projectName,
  };
}

export function ConversationToTaskHost() {
  const folder = useConversationToTaskStore((state) => state.folder);
  const close = useConversationToTaskStore((state) => state.close);
  if (!folder) return null;
  return <ConversationToTaskDialog folder={folder} onClose={close} />;
}
