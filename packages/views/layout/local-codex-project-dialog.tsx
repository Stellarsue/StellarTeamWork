"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCreateProject } from "@multica/core/projects/mutations";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { CreateProjectRequest } from "@multica/core/types";
import { Check, FolderOpen, Loader2, RefreshCw, Scan } from "@multica/ui/icons";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Button } from "@multica/ui/components/ui/button";
import { useLocalDaemonStatus } from "../platform/use-local-daemon-status";
import { useT } from "../i18n";
import {
  fetchLocalCodexIndex,
  LOCAL_CODEX_INDEX_KEY,
  LOCAL_CODEX_PROJECT_DESCRIPTION,
  LOCAL_CODEX_PROJECT_LINKS_KEY,
  REMOTE_LOCAL_CODEX_THREADS_KEY,
  primeLocalCodexBridge,
  rememberLocalCodexProjectLink,
  readLocalCodexProjectLinks,
  syncLocalCodexThreads,
} from "./local-codex-projects";

function lastPathPart(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "本地 Codex 项目";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请重试";
}

export function LocalCodexProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("layout");
  const workspace = useCurrentWorkspace();
  const wsId = workspace?.id ?? "";
  const daemonStatus = useLocalDaemonStatus();
  const createProject = useCreateProject();
  const queryClient = useQueryClient();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const { data: runtimes = [] } = useQuery({
    ...runtimeListOptions(wsId),
    enabled: open && Boolean(wsId),
  });
  const indexQuery = useQuery({
    queryKey: LOCAL_CODEX_INDEX_KEY,
    queryFn: fetchLocalCodexIndex,
    enabled: open,
    staleTime: 0,
  });

  useEffect(() => {
    if (open) {
      setSelectedIds(new Set());
      setCreateError(null);
    }
  }, [open]);

  const projects = indexQuery.data?.projects ?? [];
  const threadsByProject = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of indexQuery.data?.threads ?? []) {
      if (thread.project) counts.set(thread.project, (counts.get(thread.project) ?? 0) + 1);
    }
    return counts;
  }, [indexQuery.data?.threads]);
  const daemonId =
    daemonStatus.daemonId ??
    runtimes.find(
      (runtime) =>
        runtime.runtime_mode === "local" &&
        runtime.status === "online" &&
        runtime.daemon_id &&
        runtime.provider.toLowerCase().includes("codex"),
    )?.daemon_id ??
    runtimes.find(
      (runtime) => runtime.runtime_mode === "local" && runtime.status === "online" && runtime.daemon_id,
    )?.daemon_id ??
    null;
  const selectedProjects = projects.filter((project) => selectedIds.has(project.id));
  const selectedProjectsNeedDaemon = selectedProjects.some((project) => project.paths.length > 0);

  const toggleProject = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createSelectedProjects = async () => {
    if (selectedProjects.length === 0) return;
    if (selectedProjectsNeedDaemon && !daemonId) {
      setCreateError(t(($) => $.sidebar.local_codex_daemon_missing));
      return;
    }
    const selectedDaemonId = daemonId;
    setCreating(true);
    setCreateError(null);
    let created = 0;
    try {
      for (const project of selectedProjects) {
        const path = project.paths[0];
        const resources = path && selectedDaemonId
          ? [{
              resource_type: "local_directory" as const,
              label: project.name || lastPathPart(path),
              resource_ref: {
                local_path: path,
                daemon_id: selectedDaemonId,
                label: project.name || lastPathPart(path),
                execution_mode: "in_place" as const,
              },
            }]
          : undefined;
        const request: CreateProjectRequest = {
          title: project.name || lastPathPart(path ?? ""),
          description: project.paths.length > 0
            ? `${LOCAL_CODEX_PROJECT_DESCRIPTION}\n${project.paths.join("\n")}`
            : LOCAL_CODEX_PROJECT_DESCRIPTION,
          ...(resources ? { resources } : {}),
        };
        const createdProject = await createProject.mutateAsync(request);
        queryClient.setQueryData(
          LOCAL_CODEX_PROJECT_LINKS_KEY,
          rememberLocalCodexProjectLink(createdProject.id, project.id),
        );
        created += 1;
      }
      // The work sidebar normally performs this in the background. The scan
      // dialog can also be opened from Docs, Chat or Settings, where that
      // sidebar is not mounted. Start the same sync here so creating a local
      // project always uploads its Codex transcripts to the active workspace.
      const threads = indexQuery.data?.threads ?? [];
      if (threads.length > 0) {
        const links = readLocalCodexProjectLinks();
        void syncLocalCodexThreads(threads, links).then((synced) => {
          void queryClient.invalidateQueries({ queryKey: [...REMOTE_LOCAL_CODEX_THREADS_KEY, wsId] });
          if (synced > 0) toast.success(t(($) => $.sidebar.local_codex_sync_success, { count: synced }));
        });
      }
      toast.success(`已创建 ${created} 个项目`);
      onOpenChange(false);
    } catch (error) {
      setCreateError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const scanError = indexQuery.error ? errorMessage(indexQuery.error) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scan className="size-4" />
            {t(($) => $.sidebar.scan_local_codex_projects)}
          </DialogTitle>
          <DialogDescription>
            {t(($) => $.sidebar.local_codex_scan_description)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-muted-foreground">
            {indexQuery.isFetching
              ? t(($) => $.sidebar.scanning_local_codex)
              : t(($) => $.sidebar.local_codex_project_count, { count: projects.length })}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              primeLocalCodexBridge();
              void indexQuery.refetch();
            }}
            disabled={indexQuery.isFetching}
          >
            {indexQuery.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {t(($) => $.sidebar.rescan_local_codex)}
          </Button>
        </div>

        {scanError ? (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-caption text-warning">
            {scanError}
          </div>
        ) : indexQuery.isPending ? (
          <div className="flex min-h-36 items-center justify-center text-caption text-muted-foreground">
            <Loader2 className="mr-2 animate-spin" />{t(($) => $.sidebar.scanning_local_codex)}
          </div>
        ) : projects.length === 0 ? (
          <div className="flex min-h-36 items-center justify-center rounded-lg border border-dashed text-caption text-muted-foreground">
            {t(($) => $.sidebar.no_local_codex_projects)}
          </div>
        ) : (
          <div className="grid max-h-[min(50vh,28rem)] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-3">
            {projects.map((project) => {
              const selected = selectedIds.has(project.id);
              const path = project.paths[0];
              return (
                <button
                  key={project.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleProject(project.id)}
                  className={`group rounded-lg border p-3 text-left transition-colors ${
                    selected ? "border-brand bg-brand/10" : "border-surface-border hover:bg-surface-hover"
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${
                        selected ? "border-brand bg-brand text-brand-foreground" : "border-muted-foreground/50"
                      }`}
                      aria-hidden="true"
                    >
                      {selected && <Check className="size-3" />}
                    </span>
                    <FolderOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium">{project.name}</span>
                      <span className="mt-1 block truncate font-mono text-micro text-muted-foreground" title={path}>
                        {path ?? "未找到项目目录"}
                      </span>
                      <span className="mt-2 block text-micro text-muted-foreground">
                        {t(($) => $.sidebar.local_codex_threads, { count: threadsByProject.get(project.id) ?? 0 })}
                      </span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {(createError || (selectedProjectsNeedDaemon && !daemonId)) && (
          <p className="text-caption text-warning">
            {createError ?? t(($) => $.sidebar.local_codex_daemon_missing)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t(($) => $.sidebar.cancel)}
          </Button>
          <Button
            type="button"
            onClick={() => void createSelectedProjects()}
            disabled={selectedProjects.length === 0 || (selectedProjectsNeedDaemon && !daemonId) || creating}
          >
            {creating && <Loader2 className="animate-spin" />}
            {selectedProjects.length > 0
              ? t(($) => $.sidebar.create_selected_projects, { count: selectedProjects.length })
              : t(($) => $.sidebar.create_selected_projects, { count: 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
