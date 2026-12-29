"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, RefreshCw } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { paths } from "@multica/core/paths";
import { useT } from "../i18n";
import { useBackOrReplace, useNavigation } from "../navigation";
import {
  fetchLocalCodexIndex,
  fetchLocalCodexThread,
  LOCAL_CODEX_INDEX_KEY,
  primeLocalCodexBridge,
  type LocalCodexProject,
  type LocalCodexThread,
} from "./local-codex-projects";
import { LocalCodexChangesCard } from "./local-codex-changes-card";

function formatUpdated(value: LocalCodexThread["updated"]): string {
  if (value === null) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function projectName(project: LocalCodexProject | undefined): string {
  return project?.name || project?.id || "";
}

export function LocalCodexPage() {
  const { t } = useT("layout");
  const navigation = useNavigation();
  const backOrReplace = useBackOrReplace();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const indexQuery = useQuery({
    queryKey: LOCAL_CODEX_INDEX_KEY,
    queryFn: fetchLocalCodexIndex,
    retry: false,
    staleTime: 0,
  });
  const selectedThread = indexQuery.data?.threads.find((thread) => thread.id === selectedThreadId) ?? null;

  useEffect(() => {
    const fragment = navigation.hash.startsWith("#") ? navigation.hash.slice(1) : navigation.hash;
    const params = new URLSearchParams(fragment || navigation.searchParams.toString());
    const threadId = params.get("thread");
    const projectId = params.get("project");
    if (!threadId || !indexQuery.data) return;
    const thread = indexQuery.data.threads.find((item) => item.id === threadId);
    if (!thread) return;
    setSelectedProjectId(projectId || thread.project);
    setSelectedThreadId(thread.id);
  }, [indexQuery.data, navigation.hash, navigation.searchParams]);
  const transcriptQuery = useQuery({
    queryKey: ["local-codex", "standalone-thread", selectedThreadId ?? ""],
    queryFn: () => fetchLocalCodexThread(selectedThreadId ?? ""),
    enabled: Boolean(selectedThreadId),
    retry: false,
  });
  const visibleThreads = useMemo(
    () =>
      (indexQuery.data?.threads ?? []).filter(
        (thread) => selectedProjectId === null || thread.project === selectedProjectId,
      ),
    [indexQuery.data?.threads, selectedProjectId],
  );
  const selectedProject = indexQuery.data?.projects.find((project) => project.id === selectedProjectId);
  const backPath = useMemo(() => {
    const segments = navigation.pathname.split("/").filter(Boolean);
    return segments[0] && segments[0] !== "auth" && segments[1] === "local-codex"
      ? paths.workspace(segments[0]).issues()
      : paths.root();
  }, [navigation.pathname]);

  return (
    <main className="min-h-svh bg-page-canvas px-4 py-6 text-foreground md:px-8">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="ghost" size="sm" onClick={() => backOrReplace(backPath)}>
            <ArrowLeft />
            {t(($) => $.window.go_back)}
          </Button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-heading-2 font-semibold">{t(($) => $.nav.local_codex)}</h1>
            <p className="text-caption text-muted-foreground">
              {t(($) => $.sidebar.local_codex_project_count, { count: indexQuery.data?.projects.length ?? 0 })}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              primeLocalCodexBridge();
              setSelectedThreadId(null);
              void indexQuery.refetch();
            }}
            disabled={indexQuery.isFetching}
          >
            {indexQuery.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {t(($) => $.sidebar.rescan_local_codex)}
          </Button>
        </header>

        {indexQuery.error ? (
          <section className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-caption text-warning">
            {indexQuery.error instanceof Error ? indexQuery.error.message : t(($) => $.sidebar.local_codex_session_empty)}
          </section>
        ) : indexQuery.isPending ? (
          <section className="flex min-h-40 items-center justify-center text-caption text-muted-foreground">
            <Loader2 className="mr-2 animate-spin" />
            {t(($) => $.sidebar.scanning_local_codex)}
          </section>
        ) : (
          <div className="grid min-h-[60vh] grid-cols-1 overflow-hidden rounded-xl border border-surface-border bg-card md:grid-cols-[18rem_minmax(0,1fr)_minmax(0,1.6fr)]">
            <section className="border-b border-surface-border md:border-r md:border-b-0">
              <div className="border-b border-surface-border px-4 py-3 text-body font-semibold">
                {t(($) => $.nav.projects)}
              </div>
              <div className="max-h-[60vh] overflow-y-auto p-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedProjectId(null);
                    setSelectedThreadId(null);
                  }}
                  className={`w-full rounded-md px-3 py-2 text-left text-caption ${
                    selectedProjectId === null ? "bg-brand/10 text-brand" : "hover:bg-surface-hover"
                  }`}
                >
                  {t(($) => $.nav.projects)}
                </button>
                {(indexQuery.data?.projects ?? []).map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(project.id);
                      setSelectedThreadId(null);
                    }}
                    className={`mt-1 w-full rounded-md px-3 py-2 text-left text-caption ${
                      selectedProjectId === project.id ? "bg-brand/10 text-brand" : "hover:bg-surface-hover"
                    }`}
                    title={project.paths.join("\n")}
                  >
                    <span className="block truncate font-medium">{project.name}</span>
                    <span className="mt-1 block truncate text-micro text-muted-foreground">
                      {project.paths[0] ?? ""}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <section className="border-b border-surface-border md:border-r md:border-b-0">
              <div className="border-b border-surface-border px-4 py-3 text-body font-semibold">
                {selectedProject ? projectName(selectedProject) : t(($) => $.nav.local_codex)}
              </div>
              <div className="max-h-[60vh] overflow-y-auto p-2">
                {visibleThreads.length === 0 ? (
                  <p className="p-3 text-caption text-muted-foreground">
                    {t(($) => $.sidebar.local_codex_session_empty)}
                  </p>
                ) : (
                  visibleThreads.map((thread) => (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => setSelectedThreadId(thread.id)}
                      className={`mt-1 w-full rounded-md px-3 py-2 text-left ${
                        selectedThreadId === thread.id ? "bg-brand/10" : "hover:bg-surface-hover"
                      }`}
                    >
                      <span className="block truncate text-caption font-medium">{thread.title}</span>
                      <span className="mt-1 block truncate text-micro text-muted-foreground">
                        {[thread.model, formatUpdated(thread.updated)].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            <section className="min-w-0">
              <div className="border-b border-surface-border px-4 py-3 text-body font-semibold">
                {selectedThread?.title ?? t(($) => $.sidebar.local_codex_session_empty)}
              </div>
              <div className="max-h-[60vh] overflow-y-auto px-4 py-3">
                {transcriptQuery.isPending ? (
                  <div className="flex min-h-32 items-center justify-center text-caption text-muted-foreground">
                    <Loader2 className="mr-2 animate-spin" />
                    {t(($) => $.sidebar.local_codex_session_loading)}
                  </div>
                ) : transcriptQuery.error ? (
                  <p className="text-caption text-warning">
                    {transcriptQuery.error instanceof Error
                      ? transcriptQuery.error.message
                      : t(($) => $.sidebar.local_codex_session_empty)}
                  </p>
                ) : transcriptQuery.data?.messages.length ? (
                  <div className="space-y-4">
                    {transcriptQuery.data.messages.map((message, index) => (
                      <article key={`${message.time ?? "message"}-${index}`} className="rounded-lg border border-surface-border p-3">
                        <div className="mb-2 text-micro font-medium text-muted-foreground">
                          {message.role === "user"
                            ? t(($) => $.sidebar.local_codex_message_user)
                            : message.role === "progress"
                              ? t(($) => $.sidebar.local_codex_message_progress)
                              : t(($) => $.sidebar.local_codex_message_assistant)}
                        </div>
                        <pre className="whitespace-pre-wrap break-words font-sans text-caption leading-6">
                          {message.text}
                        </pre>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-32 items-center justify-center text-caption text-muted-foreground">
                    {t(($) => $.sidebar.local_codex_session_empty)}
                  </div>
                )}
                <LocalCodexChangesCard threadId={selectedThreadId} />
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
