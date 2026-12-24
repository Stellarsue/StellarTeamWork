"use client";

import { useMemo, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Check, History, Loader2, RefreshCw, Sparkles } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { DropdownMenuItem } from "@multica/ui/components/ui/dropdown-menu";
import { useWorkspaceId } from "@multica/core/hooks";
import { api } from "@multica/core/api";
import { projectFolderListOptions } from "./data";
import { useFoldersT } from "./i18n";
import { agentListOptions } from "@multica/core/workspace/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { SidebarFolder } from "@multica/core/projects/folder-tree";
import type { LocalCodexMessageRecord, LocalCodexThreadDetail, LocalCodexThreadRecord } from "@multica/core/types";

export interface DevelopmentHistoryConfig {
  agentId: string;
  agentName: string;
  createdAt: string;
}

interface DevelopmentHistoryDialogState {
  folderId: string;
  folderName: string;
  refreshNonce: number;
}

interface DevelopmentHistoryState {
  configs: Record<string, DevelopmentHistoryConfig>;
  dialog: DevelopmentHistoryDialogState | null;
  open: (folder: SidebarFolder, configured: boolean) => void;
  save: (workspaceId: string, folder: SidebarFolder, agent: DevelopmentHistoryConfig) => void;
  refresh: () => void;
  close: () => void;
}

export const developmentHistoryConfigKey = (workspaceId: string, folderId: string) =>
  workspaceId + ":" + folderId;

export const useDevelopmentHistoryStore = create<DevelopmentHistoryState>()(
  persist(
    (set) => ({
      configs: {},
      dialog: null,
      open: (folder, configured) =>
        set({
          dialog: {
            folderId: folder.id,
            folderName: folder.name,
            refreshNonce: configured ? Date.now() : 0,
          },
        }),
      save: (workspaceId, folder, agent) =>
        set((state) => ({
          configs: {
            ...state.configs,
            [developmentHistoryConfigKey(workspaceId, folder.id)]: agent,
          },
          dialog: {
            folderId: folder.id,
            folderName: folder.name,
            refreshNonce: Date.now(),
          },
        })),
      refresh: () =>
        set((state) =>
          state.dialog ? { dialog: { ...state.dialog, refreshNonce: Date.now() } } : state,
        ),
      close: () => set({ dialog: null }),
    }),
    {
      name: "multica.development-history",
      partialize: (state) => ({ configs: state.configs }),
    },
  ),
);

export function DevelopmentHistoryFolderMenuItem({ folder }: { folder: SidebarFolder }) {
  const t = useFoldersT();
  const workspaceId = useWorkspaceId();
  const configured = useDevelopmentHistoryStore((state) =>
    Boolean(state.configs[developmentHistoryConfigKey(workspaceId, folder.id)]),
  );
  const open = useDevelopmentHistoryStore((state) => state.open);

  return (
    <DropdownMenuItem onClick={() => open(folder, configured)}>
      <History className="size-3.5" />
      {configured ? t("refresh_development_history") : t("view_development_history")}
    </DropdownMenuItem>
  );
}

interface HistoryEntry {
  thread: LocalCodexThreadRecord;
  detail: LocalCodexThreadDetail;
  timestamp: number | null;
}

interface WeekGroup {
  key: string;
  start: Date | null;
  entries: HistoryEntry[];
}

function messageTime(message: LocalCodexMessageRecord): number | null {
  return typeof message.time === "number" && Number.isFinite(message.time) ? message.time : null;
}

function threadTimestamp(thread: LocalCodexThreadDetail): number | null {
  if (typeof thread.updated === "number" && Number.isFinite(thread.updated)) return thread.updated;
  return thread.messages.reduce<number | null>((latest, message) => {
    const current = messageTime(message);
    return current !== null && (latest === null || current > latest) ? current : latest;
  }, null);
}

function weekStart(timestamp: number | null): Date | null {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.getDay();
  const distance = day === 0 ? 6 : day - 1;
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - distance);
  return date;
}

function weekKey(timestamp: number | null): string {
  const start = weekStart(timestamp);
  return start ? start.toISOString().slice(0, 10) : "unknown";
}

function compactText(value: string | undefined, maxLength = 220): string {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text.length > maxLength ? text.slice(0, maxLength - 1) + "…" : text;
}

function firstMessage(detail: LocalCodexThreadDetail, role: LocalCodexMessageRecord["role"]): string {
  return compactText(detail.messages.find((message) => message.role === role)?.text);
}

function groupByWeek(entries: HistoryEntry[]): WeekGroup[] {
  const groups = new Map<string, WeekGroup>();
  for (const entry of entries) {
    const key = weekKey(entry.timestamp);
    const existing = groups.get(key);
    if (existing) {
      existing.entries.push(entry);
      continue;
    }
    groups.set(key, { key, start: weekStart(entry.timestamp), entries: [entry] });
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.start) return 1;
    if (!b.start) return -1;
    return b.start.getTime() - a.start.getTime();
  });
}

function formatWeek(group: WeekGroup): string {
  if (!group.start) return "未标注日期";
  const end = new Date(group.start);
  end.setDate(end.getDate() + 6);
  const format = (date: Date) =>
    new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(date);
  return format(group.start) + " - " + format(end);
}

function AgentAvatar({ name, image }: { name: string; image: string | null }) {
  if (image) return <img src={image} alt="" className="size-8 rounded-full object-cover" />;
  return (
    <span className="flex size-8 items-center justify-center rounded-full bg-brand/10 text-caption font-semibold text-brand">
      {name.trim().slice(0, 1).toUpperCase() || "A"}
    </span>
  );
}

function AgentPickerDialog({
  folder,
  workspaceId,
  onClose,
}: {
  folder: SidebarFolder;
  workspaceId: string;
  onClose: () => void;
}) {
  const t = useFoldersT();
  const { data: agents = [], isPending } = useQuery(agentListOptions(workspaceId));
  const availableAgents = agents.filter((agent) => !agent.archived_at);
  const [selectedId, setSelectedId] = useState("");
  const selected = availableAgents.find((agent) => agent.id === selectedId) ?? availableAgents[0];

  const handleCreate = () => {
    if (!selected) return;
    useDevelopmentHistoryStore.getState().save(workspaceId, folder, {
      agentId: selected.id,
      agentName: selected.name,
      createdAt: new Date().toISOString(),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("development_history_create_title")}</DialogTitle>
          <DialogDescription>
            {t("development_history_create_description", { name: folder.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 space-y-2 overflow-y-auto py-2">
          {isPending ? (
            <div className="flex items-center justify-center gap-2 py-8 text-caption text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("development_history_loading_agents")}
            </div>
          ) : availableAgents.length === 0 ? (
            <p className="py-8 text-center text-caption text-muted-foreground">
              {t("development_history_no_agents")}
            </p>
          ) : (
            availableAgents.map((agent) => {
              const active = agent.id === selected?.id;
              return (
                <button
                  key={agent.id}
                  type="button"
                  className={
                    "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors " +
                    (active ? "border-brand bg-brand/5" : "border-surface-border hover:bg-accent")
                  }
                  aria-pressed={active}
                  onClick={() => setSelectedId(agent.id)}
                >
                  <AgentAvatar name={agent.name} image={agent.avatar_url} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium">{agent.name}</span>
                    <span className="block truncate text-caption text-muted-foreground">
                      {agent.description || t("development_history_agent_fallback")}
                    </span>
                  </span>
                  {active && <Check className="size-4 shrink-0 text-brand" />}
                </button>
              );
            })
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="button" size="sm" disabled={!selected} onClick={handleCreate}>
            <Sparkles className="size-3.5" />
            {t("development_history_create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DevelopmentHistoryDialog({
  folder,
  workspaceId,
  config,
  refreshNonce,
  onClose,
}: {
  folder: SidebarFolder;
  workspaceId: string;
  config: DevelopmentHistoryConfig;
  refreshNonce: number;
  onClose: () => void;
}) {
  const t = useFoldersT();
  const refresh = useDevelopmentHistoryStore((state) => state.refresh);
  const { data: folderData } = useQuery(projectFolderListOptions(workspaceId));
  const { data: projects = [] } = useQuery(projectListOptions(workspaceId));
  const filedProjectIds = useMemo(
    () =>
      new Set(
        (folderData?.filed ?? [])
          .filter((filed) => filed.folder_id === folder.id)
          .map((filed) => filed.project_id),
      ),
    [folder.id, folderData?.filed],
  );
  const projectIds = useMemo(() => [...filedProjectIds].sort(), [filedProjectIds]);
  const projectNames = useMemo(
    () =>
      new Map(
        projects
          .filter((project) => filedProjectIds.has(project.id))
          .map((project) => [project.id, project.title]),
      ),
    [filedProjectIds, projects],
  );
  const historyQuery = useQuery({
    queryKey: ["ee", "development-history", workspaceId, folder.id, projectIds.join(","), refreshNonce],
    enabled: projectIds.length > 0,
    queryFn: async () => {
      const result = await api.listLocalCodexThreads();
      const matching = result.threads.filter(
        (thread) => thread.project_id && filedProjectIds.has(thread.project_id),
      );
      const details = await Promise.all(matching.map((thread) => api.getLocalCodexThread(thread.id)));
      return details
        .map((detail, index) => ({
          thread: matching[index]!,
          detail,
          timestamp: threadTimestamp(detail),
        }))
        .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    },
  });

  const groups = useMemo(() => groupByWeek(historyQuery.data ?? []), [historyQuery.data]);
  const totalMessages =
    historyQuery.data?.reduce((total, entry) => total + entry.detail.messages.length, 0) ?? 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-hidden p-0">
        <div className="flex min-h-0 flex-col">
          <DialogHeader className="border-b px-6 pb-4 pt-6">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <History className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate">
                  {t("development_history_title", { name: folder.name })}
                </DialogTitle>
                <DialogDescription className="mt-1">
                  {t("development_history_subtitle", { agent: config.agentName })}
                </DialogDescription>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={historyQuery.isFetching}>
                {historyQuery.isFetching ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
                {t("development_history_refresh")}
              </Button>
            </div>
          </DialogHeader>

          <div className="min-h-0 overflow-y-auto">
            <div className="grid gap-3 border-b px-6 py-4 sm:grid-cols-3">
              <Stat label={t("development_history_projects")} value={filedProjectIds.size} />
              <Stat label={t("development_history_conversations")} value={historyQuery.data?.length ?? 0} />
              <Stat label={t("development_history_messages")} value={totalMessages} />
            </div>

            <div className="px-6 py-6">
              {historyQuery.isPending ? (
                <div className="flex items-center justify-center gap-2 py-16 text-caption text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  {t("development_history_loading")}
                </div>
              ) : historyQuery.isError ? (
                <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-caption text-warning">
                  {t("development_history_error")}
                </p>
              ) : groups.length === 0 ? (
                <div className="rounded-xl border border-dashed p-10 text-center">
                  <Sparkles className="mx-auto mb-3 size-6 text-muted-foreground" />
                  <p className="text-body font-medium">{t("development_history_empty")}</p>
                  <p className="mx-auto mt-1 max-w-lg text-caption text-muted-foreground">
                    {projectIds.length === 0
                      ? t("development_history_no_projects")
                      : t("development_history_sync_hint")}
                  </p>
                </div>
              ) : (
                <div className="relative space-y-8 before:absolute before:bottom-2 before:left-[0.7rem] before:top-2 before:w-px before:bg-surface-border">
                  {groups.map((group) => (
                    <section key={group.key} className="relative pl-8">
                      <div className="absolute left-0 top-0 flex size-6 items-center justify-center rounded-full border bg-card text-brand">
                        <CalendarDays className="size-3.5" />
                      </div>
                      <div className="mb-3 flex items-center gap-2">
                        <h3 className="text-label font-semibold">{formatWeek(group)}</h3>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">
                          {group.entries.length}
                        </span>
                      </div>
                      <div className="space-y-3">
                        {group.entries.map((entry) => (
                          <HistoryThreadCard
                            key={entry.thread.id}
                            entry={entry}
                            projectName={entry.thread.project_id ? projectNames.get(entry.thread.project_id) : undefined}
                            t={t}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-muted/30 px-4 py-3">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="mt-1 text-title font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function HistoryThreadCard({
  entry,
  projectName,
  t,
}: {
  entry: HistoryEntry;
  projectName?: string;
  t: ReturnType<typeof useFoldersT>;
}) {
  const focus = firstMessage(entry.detail, "user");
  const messages = [...entry.detail.messages].reverse();
  const outcome = firstMessage({ ...entry.detail, messages }, "assistant");
  const date = entry.timestamp ? new Date(entry.timestamp).toLocaleDateString("zh-CN") : "";
  return (
    <article className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-body font-medium">
            {entry.thread.title || t("development_history_untitled")}
          </h4>
          <p className="mt-1 text-micro text-muted-foreground">
            {[projectName, entry.thread.model, entry.thread.branch, date].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">
          {entry.detail.messages.length} {t("development_history_message_unit")}
        </span>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg bg-muted/40 p-3">
          <p className="mb-1 text-micro font-medium uppercase tracking-wide text-muted-foreground">
            {t("development_history_focus")}
          </p>
          <p className="text-caption leading-5">{focus || t("development_history_no_summary")}</p>
        </div>
        <div className="rounded-lg bg-brand/5 p-3">
          <p className="mb-1 text-micro font-medium uppercase tracking-wide text-brand">
            {t("development_history_outcome")}
          </p>
          <p className="text-caption leading-5">{outcome || t("development_history_no_summary")}</p>
        </div>
      </div>
    </article>
  );
}

export function DevelopmentHistoryHost() {
  const workspaceId = useWorkspaceId();
  const dialog = useDevelopmentHistoryStore((state) => state.dialog);
  const close = useDevelopmentHistoryStore((state) => state.close);
  const config = useDevelopmentHistoryStore((state) =>
    dialog ? state.configs[developmentHistoryConfigKey(workspaceId, dialog.folderId)] : undefined,
  );
  if (!dialog) return null;
  const folder: SidebarFolder = { id: dialog.folderId, name: dialog.folderName, parent_id: null };
  return config ? (
    <DevelopmentHistoryDialog
      folder={folder}
      workspaceId={workspaceId}
      config={config}
      refreshNonce={dialog.refreshNonce}
      onClose={close}
    />
  ) : (
    <AgentPickerDialog folder={folder} workspaceId={workspaceId} onClose={close} />
  );
}
