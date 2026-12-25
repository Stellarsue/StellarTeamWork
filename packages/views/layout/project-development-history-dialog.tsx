"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bot,
  CalendarDays,
  Check,
  ChevronRight,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
} from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Markdown } from "@multica/ui/markdown";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { api } from "@multica/core/api";
import { projectDevelopmentHistoryOptions, projectKeys } from "@multica/core/projects";
import type {
  Project,
  ProjectDevelopmentHistoryConversation,
  ProjectDevelopmentHistoryResponse,
  ProjectDevelopmentHistoryWeek,
} from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useT } from "../i18n";
import {
  fetchLocalCodexIndex,
  fetchRemoteLocalCodexThreads,
  primeLocalCodexBridge,
  readLocalCodexProjectLinks,
  syncLocalCodexThreads,
  type LocalCodexIndex,
} from "./local-codex-projects";

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function conversationTitle(
  conversation: ProjectDevelopmentHistoryConversation,
  untitled: string,
): string {
  return conversation.title || untitled;
}

function ConversationMarkdown({
  conversation,
  field,
  empty,
}: {
  conversation: ProjectDevelopmentHistoryConversation;
  field: "request_markdown" | "resolution_markdown";
  empty: string;
}) {
  return (
    <Markdown mode="full" className="mt-2 text-body">
      {conversation[field] || empty}
    </Markdown>
  );
}

function ConversationProcess({
  conversation,
  empty,
}: {
  conversation: ProjectDevelopmentHistoryConversation;
  empty: string;
}) {
  if (conversation.messages.length === 0) {
    return <p className="mt-2 text-caption text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="mt-3 space-y-3">
      {conversation.messages.map((message) => (
        <div key={`${conversation.id}-${message.ordinal}`} className="rounded-lg border bg-background/70 p-3">
          <div className="text-micro font-medium uppercase tracking-wide text-muted-foreground">
            {message.role === "user" ? "User" : message.role === "assistant" ? "Assistant" : "Progress"}
          </div>
          <Markdown mode="minimal" className="mt-1 text-caption">
            {message.content || empty}
          </Markdown>
        </div>
      ))}
    </div>
  );
}

function developmentSummaryItems(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^(?:[-*]\s+|\d+[、.]\s*)/, ""));
}

function normalizeLocalPath(value: string): string {
  return value.trim().replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();
}

function localPathMatches(left: string, right: string): boolean {
  const a = normalizeLocalPath(left);
  const b = normalizeLocalPath(right);
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function normalizedProjectName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

async function resolveLocalCodexProjectIds(project: Project, index: LocalCodexIndex): Promise<string[]> {
  const projectLinks = readLocalCodexProjectLinks();
  const ids = new Set<string>();
  const linkedId = projectLinks[project.id];
  if (linkedId) ids.add(linkedId);

  try {
    const resources = await api.listProjectResources(project.id);
    const localPaths = resources.resources.flatMap((resource) => {
      if (resource.resource_type !== "local_directory") return [];
      const localPath = resource.resource_ref && "local_path" in resource.resource_ref
        ? resource.resource_ref.local_path
        : null;
      return typeof localPath === "string" && localPath.trim() ? [localPath] : [];
    });
    for (const localProject of index.projects) {
      if (localProject.paths.some((path) => localPaths.some((localPath) => localPathMatches(path, localPath)))) {
        ids.add(localProject.id);
      }
    }
  } catch (error) {
    console.warn("[local-codex] project resource matching failed", error);
  }

  // Older imported projects may have no stored mapping and no local directory
  // resource. A unique name match still lets their Codex history be attached
  // to the intended Multica project without mixing similarly named projects.
  if (ids.size === 0) {
    const title = normalizedProjectName(project.title);
    const sameName = index.projects.filter((localProject) => normalizedProjectName(localProject.name) === title);
    if (sameName.length === 1) ids.add(sameName[0]!.id);
  }
  return [...ids];
}

async function syncLocalCodexProject(project: Project): Promise<number> {
  const index = await fetchLocalCodexIndex();
  const localProjectIds = await resolveLocalCodexProjectIds(project, index);
  if (localProjectIds.length === 0) return 0;
  const threadsById = new Map(index.threads.map((thread) => [thread.id, thread] as const));
  const threads = new Map(
    index.threads
      .filter((thread) => thread.project && localProjectIds.includes(thread.project))
      .map((thread) => [thread.id, thread] as const),
  );
  // A previous sync can have stored the local project while leaving the
  // Multica project unset. Reuse the server's local-thread identifiers to
  // rebind those records even when the reader now reports the thread as
  // projectless.
  try {
    const remoteThreads = await fetchRemoteLocalCodexThreads();
    for (const remote of remoteThreads) {
      if (!remote.local_project_id || !localProjectIds.includes(remote.local_project_id)) continue;
      const local = threadsById.get(remote.local_thread_id);
      if (local) threads.set(local.id, local);
    }
  } catch (error) {
    console.warn("[local-codex] remote project matching failed", error);
  }
  return syncLocalCodexThreads([...threads.values()], readLocalCodexProjectLinks(), project.id);
}

function DevelopmentSummary({
  markdown,
  empty,
  separator,
}: {
  markdown: string;
  empty: string;
  separator: string;
}) {
  const items = developmentSummaryItems(markdown);
  if (items.length === 0) {
    return <p className="text-body text-muted-foreground">{empty}</p>;
  }
  return (
    <ol className="space-y-3">
      {items.map((item, index) => (
        <li key={`${index}-${item}`} className="flex items-start gap-3">
          <span className="mt-0.5 min-w-6 text-right text-caption font-semibold tabular-nums text-brand">
            {index + 1}{separator}
          </span>
          <Markdown mode="minimal" className="min-w-0 flex-1 text-body leading-7">
            {item}
          </Markdown>
        </li>
      ))}
    </ol>
  );
}

function WeekSummaryCard({
  week,
  active,
  onSelect,
  conversationsLabel,
  messagesLabel,
}: {
  week: ProjectDevelopmentHistoryWeek;
  active: boolean;
  onSelect: () => void;
  conversationsLabel: string;
  messagesLabel: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={`development-history-week-${week.week_start}`}
      onClick={onSelect}
      className={
        "group relative w-full overflow-hidden rounded-2xl border bg-gradient-to-br from-card via-card to-brand/[0.04] p-4 text-left shadow-sm transition-all duration-150 ease-ui-out hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none motion-reduce:transition-none " +
        (active ? "border-brand bg-brand/5 ring-1 ring-brand/30" : "border-surface-border")
      }
    >
      <span className={"absolute inset-y-0 left-0 w-1 transition-colors " + (active ? "bg-brand" : "bg-brand/20 group-hover:bg-brand/60")} />
      <div className="relative flex items-center gap-3">
        <span className={"flex size-11 shrink-0 items-center justify-center rounded-xl shadow-sm " + (active ? "bg-brand text-white" : "bg-brand/10 text-brand")}>
          <CalendarDays className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="text-title-sm font-semibold tracking-tight text-foreground">
              {formatDate(week.week_start)} – {formatDate(week.week_end)}
            </span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1"><MessageSquare className="size-3.5" />{week.thread_count} {conversationsLabel}</span>
            <span>{week.message_count} {messagesLabel}</span>
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>
    </button>
  );
}

export function ProjectDevelopmentHistoryDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("layout");
  const wsId = useWorkspaceId();
  const queryClient = useQueryClient();
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [selectedWeekStart, setSelectedWeekStart] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const historyQuery = useQuery({
    ...projectDevelopmentHistoryOptions(wsId, project?.id ?? ""),
    enabled: !!project?.id,
    queryFn: async () => {
      if (!project) return { created: false, config: null, weeks: [], total_threads: 0, total_messages: 0 };
      const current = await api.getProjectDevelopmentHistory(project.id);
      let synced = 0;
      try {
        synced = await syncLocalCodexProject(project);
      } catch (error) {
        console.warn("[local-codex] development history bridge failed", error);
      }
      // A created history stores a snapshot. Rebuild it after the local
      // bridge uploads new transcripts so an earlier empty snapshot does not
      // hide the conversations that are now available in the database.
      if (current.created && (synced > 0 || current.weeks.length === 0)) {
        return api.refreshProjectDevelopmentHistory(project.id);
      }
      return current;
    },
  });
  const agentsQuery = useQuery({
    ...agentListOptions(wsId),
    enabled: !!wsId && !historyQuery.data?.created,
  });
  const agents = useMemo(
    () => (agentsQuery.data ?? []).filter((agent) => !agent.archived_at),
    [agentsQuery.data],
  );

  useEffect(() => {
    if (open) {
      setSelectedAgentId("");
      setSelectedWeekStart(null);
    }
  }, [open, project?.id]);

  const updateHistory = (data: ProjectDevelopmentHistoryResponse) => {
    if (!project) return;
    queryClient.setQueryData(projectKeys.developmentHistory(wsId, project.id), data);
  };

  const createHistory = async () => {
    if (!project || !selectedAgentId || saving) return;
    setSaving(true);
    try {
      try {
        await syncLocalCodexProject(project);
      } catch (error) {
        console.warn("[local-codex] development history bridge failed", error);
      }
      updateHistory(await api.createProjectDevelopmentHistory(project.id, selectedAgentId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const refreshHistory = async () => {
    if (!project || saving) return;
    setSaving(true);
    try {
      primeLocalCodexBridge();
      try {
        await syncLocalCodexProject(project);
      } catch (error) {
        console.warn("[local-codex] development history bridge failed", error);
      }
      updateHistory(await api.refreshProjectDevelopmentHistory(project.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const history: ProjectDevelopmentHistoryResponse = historyQuery.data ?? {
    created: false,
    config: null,
    weeks: [],
    total_threads: 0,
    total_messages: 0,
  };
  const created = history.created;
  const firstWeekStart = history.weeks[0]?.week_start ?? null;
  const activeWeekStart = history.weeks.some((week) => week.week_start === selectedWeekStart)
    ? selectedWeekStart
    : firstWeekStart;
  const activeWeek = history.weeks.find((week) => week.week_start === activeWeekStart);

  useEffect(() => {
    if (created && firstWeekStart && !selectedWeekStart) setSelectedWeekStart(firstWeekStart);
    if (!created) setSelectedWeekStart(null);
  }, [created, firstWeekStart, selectedWeekStart]);

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent
        className="relative flex h-[min(88%,56rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-6xl"
        aria-busy={saving}
      >
        {saving && (
          <div
            className="absolute inset-0 z-20 flex items-center justify-center rounded-[inherit] bg-background/95 px-8 backdrop-blur-sm"
            role="status"
            aria-live="polite"
          >
            <div className="flex max-w-sm flex-col items-center text-center">
              <div className="relative mb-4 flex size-14 items-center justify-center rounded-full bg-brand/10 text-brand">
                <Sparkles className="size-6 animate-pulse motion-reduce:animate-none" />
                <Loader2 className="absolute -inset-1 size-16 animate-spin text-brand/50 motion-reduce:animate-none" />
              </div>
              <div className="text-body font-medium text-foreground">
                {t(($) => $.panels.work.development_history.waiting_title)}
              </div>
              <div className="mt-2 text-caption text-muted-foreground">
                {t(($) => $.panels.work.development_history.waiting_description)}
              </div>
            </div>
          </div>
        )}
        <DialogHeader className="shrink-0 border-b px-6 py-5 pr-14">
          <div className="flex items-center gap-2">
            <History className="size-4 text-brand" />
            <DialogTitle>
              {t(($) => $.panels.work.development_history.title)}
              {project ? ` · ${project.title}` : ""}
            </DialogTitle>
          </div>
          <DialogDescription>
            {created
              ? t(($) => $.panels.work.development_history.timeline_hint)
              : t(($) => $.panels.work.development_history.not_created)}
          </DialogDescription>
        </DialogHeader>

        {historyQuery.isPending ? (
          <div className="flex min-h-48 flex-1 items-center justify-center text-caption text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin motion-reduce:animate-none" />
            {t(($) => $.sidebar.local_codex_session_loading)}
          </div>
        ) : historyQuery.error ? (
          <div className="m-6 rounded-lg border border-warning/40 bg-warning/10 p-4 text-caption text-warning">
            {historyQuery.error instanceof Error ? historyQuery.error.message : String(historyQuery.error)}
          </div>
        ) : !created ? (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
            <div className="w-full max-w-lg rounded-xl border bg-card p-6 shadow-surface">
              <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <Bot className="size-5" />
              </div>
              <h3 className="text-heading font-semibold">{t(($) => $.panels.work.development_history.create_title)}</h3>
              <p className="mt-2 text-body text-muted-foreground">
                {t(($) => $.panels.work.development_history.description)}
              </p>
              <label className="mt-6 block text-caption font-medium text-foreground" htmlFor="development-history-agent">
                {t(($) => $.panels.work.development_history.agent_label)}
              </label>
              <select
                id="development-history-agent"
                value={selectedAgentId}
                onChange={(event) => setSelectedAgentId(event.target.value)}
                disabled={agentsQuery.isPending || saving}
                className="mt-2 h-10 w-full rounded-lg border border-input bg-background px-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">{agentsQuery.isPending ? "…" : t(($) => $.panels.work.development_history.agent_label)}</option>
                {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
              </select>
              {agents.length === 0 && !agentsQuery.isPending && (
                <p className="mt-2 text-caption text-muted-foreground">
                  {t(($) => $.panels.work.development_history.no_agents)}
                </p>
              )}
              <Button className="mt-6 w-full" disabled={!selectedAgentId || saving} onClick={() => void createHistory()}>
                {saving && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />}
                {t(($) => $.panels.work.development_history.create)}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-[minmax(19rem,0.85fr)_minmax(0,1.15fr)]">
            <div className="min-h-0 overflow-y-auto pr-1" data-testid="development-history-timeline">
              {history.weeks.length === 0 ? (
                <div className="flex min-h-64 items-center justify-center rounded-xl border border-dashed bg-muted/20 p-6 text-center text-caption text-muted-foreground">
                  {t(($) => $.panels.work.development_history.empty)}
                </div>
              ) : (
                <div className="relative space-y-4 pl-8 before:absolute before:bottom-4 before:left-3 before:top-4 before:w-px before:bg-border">
                  {history.weeks.map((week) => (
                    <div key={week.week_start} className="relative">
                      <span className="absolute -left-[2.1rem] top-5 flex size-6 items-center justify-center rounded-full border-4 border-surface-raised bg-brand text-white">
                        <CalendarDays className="size-3" />
                      </span>
                      <WeekSummaryCard
                        week={week}
                        active={week.week_start === activeWeekStart}
                        onSelect={() => setSelectedWeekStart(week.week_start)}
                        conversationsLabel={t(($) => $.panels.work.development_history.conversations)}
                        messagesLabel={t(($) => $.panels.work.development_history.messages)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <aside className="min-h-0 overflow-hidden rounded-2xl border border-surface-border bg-surface-raised shadow-surface" data-testid="development-history-detail">
              {activeWeek ? (
                <div className="flex h-full min-h-0 flex-col">
                  <div className="shrink-0 border-b border-surface-border bg-gradient-to-br from-brand/10 via-surface-raised to-surface-raised px-5 py-4">
                    <div className="flex items-start gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-sm">
                        <CalendarDays className="size-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-title-sm font-semibold text-foreground">
                          {formatDate(activeWeek.week_start)} – {formatDate(activeWeek.week_end)}
                        </h3>
                        <p className="mt-1 truncate text-caption text-muted-foreground">
                          {history.config?.agent_name}
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2 text-micro text-muted-foreground">
                      <span className="rounded-full border border-surface-border bg-background/70 px-2.5 py-1">
                        {activeWeek.thread_count} {t(($) => $.panels.work.development_history.conversations)}
                      </span>
                      <span className="rounded-full border border-surface-border bg-background/70 px-2.5 py-1">
                        {activeWeek.message_count} {t(($) => $.panels.work.development_history.messages)}
                      </span>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                    <section className="rounded-2xl bg-gradient-to-br from-brand/15 via-brand/5 to-background p-5 shadow-sm ring-1 ring-brand/20">
                      <div className="flex items-center gap-2 text-caption font-semibold text-brand">
                        <Sparkles className="size-4" />
                        {t(($) => $.panels.work.development_history.summary)}
                      </div>
                      <div className="mt-4">
                        <DevelopmentSummary
                          markdown={activeWeek.summary_markdown}
                          empty={t(($) => $.panels.work.development_history.no_summary)}
                          separator={t(($) => $.panels.work.development_history.summary_item_separator)}
                        />
                      </div>
                    </section>

                    <section className="mt-5 rounded-2xl border border-surface-border bg-background/55 p-4">
                      <h4 className="flex items-center gap-2 text-caption font-semibold text-foreground">
                        <MessageSquare className="size-4 text-muted-foreground" />
                        {t(($) => $.panels.work.development_history.focus)}
                      </h4>
                      <div className="mt-3 divide-y divide-surface-border">
                        {activeWeek.conversations.map((conversation) => (
                          <article key={`request-${conversation.id}`} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex items-center gap-2 text-caption font-medium text-foreground">
                              <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
                              <span className="truncate">
                                {conversationTitle(conversation, t(($) => $.panels.work.development_history.untitled))}
                              </span>
                            </div>
                            <ConversationMarkdown
                              conversation={conversation}
                              field="request_markdown"
                              empty={t(($) => $.panels.work.development_history.no_summary)}
                            />
                          </article>
                        ))}
                      </div>
                    </section>

                    <section className="mt-5 rounded-2xl border border-brand/20 bg-brand/5 p-4">
                      <h4 className="flex items-center gap-2 text-caption font-semibold text-brand">
                        <Check className="size-4" />
                        {t(($) => $.panels.work.development_history.resolution)}
                      </h4>
                      <div className="mt-3 divide-y divide-brand/15">
                        {activeWeek.conversations.map((conversation) => (
                          <article key={`resolution-${conversation.id}`} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex items-center gap-2 text-caption font-medium text-foreground">
                              <span className="size-1.5 shrink-0 rounded-full bg-brand/70" />
                              <span className="truncate">
                                {conversationTitle(conversation, t(($) => $.panels.work.development_history.untitled))}
                              </span>
                            </div>
                            <ConversationMarkdown
                              conversation={conversation}
                              field="resolution_markdown"
                              empty={t(($) => $.panels.work.development_history.no_summary)}
                            />
                          </article>
                        ))}
                      </div>
                    </section>

                    <section className="mt-5 rounded-2xl border border-surface-border bg-card p-4">
                      <h4 className="text-caption font-semibold text-muted-foreground">
                        {t(($) => $.panels.work.development_history.process)}
                      </h4>
                      <div className="mt-3 space-y-2">
                        {activeWeek.conversations.map((conversation) => (
                          <details key={`process-${conversation.id}`} className="rounded-xl border border-surface-border bg-muted/20 px-3 py-2 transition-colors hover:bg-muted/35">
                            <summary className="cursor-pointer text-caption font-medium text-foreground marker:text-muted-foreground">
                              {conversationTitle(conversation, t(($) => $.panels.work.development_history.untitled))}
                            </summary>
                            <ConversationProcess
                              conversation={conversation}
                              empty={t(($) => $.panels.work.development_history.no_summary)}
                            />
                          </details>
                        ))}
                      </div>
                    </section>
                  </div>
                </div>
              ) : (
                <div className="flex min-h-64 items-center justify-center p-6 text-center text-caption text-muted-foreground">
                  {t(($) => $.panels.work.development_history.select_timeline)}
                </div>
              )}
            </aside>
          </div>
        )}

        {created && (
          <DialogFooter className="shrink-0 border-t px-6 py-4">
            <Button variant="outline" onClick={() => void refreshHistory()} disabled={saving}>
              {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="size-3.5" />}
              {t(($) => $.panels.work.development_history.refresh)}
            </Button>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t(($) => $.sidebar.cancel)}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
