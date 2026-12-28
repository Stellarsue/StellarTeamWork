"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Code2, FileCode } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import {
  fetchLocalCodexChanges,
  type LocalCodexChangeFile,
} from "./local-codex-projects";

const EMPTY_CHANGE_FILES: LocalCodexChangeFile[] = [];

function patchLineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) return "text-muted-foreground";
  if (line.startsWith("+")) return "bg-success/10 text-foreground";
  if (line.startsWith("-")) return "bg-destructive/10 text-foreground";
  if (line.startsWith("@@")) return "bg-muted/60 text-muted-foreground";
  return "text-foreground";
}

function ChangePatch({ file }: { file: LocalCodexChangeFile }) {
  const { t } = useT("layout");

  if (file.binary) {
    return (
      <div className="p-4 text-caption text-muted-foreground">
        {t(($) => $.sidebar.local_codex_change_binary)}
      </div>
    );
  }
  if (!file.patch) {
    return (
      <div className="p-4 text-caption text-muted-foreground">
        {t(($) => $.sidebar.local_codex_change_empty)}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto border-t border-surface-border bg-page-canvas font-mono text-micro leading-5">
      {file.patch.split("\n").map((line, index) => (
        <div key={`${index}-${line}`} className={cn("min-w-max px-3", patchLineClass(line))}>
          {line || " "}
        </div>
      ))}
      {file.truncated ? (
        <div className="border-t border-surface-border bg-warning/10 px-3 py-2 font-sans text-caption text-warning">
          {t(($) => $.sidebar.local_codex_change_truncated)}
        </div>
      ) : null}
    </div>
  );
}

export function LocalCodexChangesCard({ threadId }: { threadId: string | null }) {
  const { t } = useT("layout");
  const [showFiles, setShowFiles] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const changesQuery = useQuery({
    queryKey: ["local-codex", "changes", threadId ?? ""],
    queryFn: () => fetchLocalCodexChanges(threadId ?? ""),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 5_000,
    refetchInterval: 10_000,
  });
  const changes = changesQuery.data;
  const files = changes?.files ?? EMPTY_CHANGE_FILES;
  const selectedFile = files.find((file) => file.path === selectedPath) ?? files[0] ?? null;

  useEffect(() => {
    if (!files.some((file) => file.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? null);
    }
  }, [files, selectedPath]);

  useEffect(() => {
    setShowFiles(true);
    setShowDiff(false);
    setSelectedPath(null);
  }, [threadId]);

  if (!threadId || !changes || changesQuery.isPending || changesQuery.error || files.length === 0) return null;

  return (
    <section
      data-mc="local-codex-changes-card"
      className="mx-auto mb-6 w-full max-w-4xl overflow-hidden rounded-2xl border border-surface-border bg-card shadow-surface md:mb-8"
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-4 md:px-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <Code2 className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-body font-semibold">
            {t(($) => $.sidebar.local_codex_changes_title, { count: files.length })}
          </h3>
          <div className="mt-1 flex items-center gap-2 text-caption font-mono">
            <span className="text-success">+{changes.additions}</span>
            <span className="text-destructive">-{changes.deletions}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowDiff((value) => !value)}
          className="rounded-button px-3 py-2 text-caption font-medium text-brand transition-colors hover:bg-brand/10"
        >
          {showDiff
            ? t(($) => $.sidebar.local_codex_hide_changes)
            : t(($) => $.sidebar.local_codex_view_changes)}
        </button>
      </div>

      {showFiles ? (
        <div className="border-t border-surface-border px-2 py-2">
          {files.map((file) => {
            const selected = selectedFile?.path === file.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => {
                  setSelectedPath(file.path);
                  setShowDiff(true);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-caption transition-colors",
                  selected ? "bg-surface-selected" : "hover:bg-surface-hover",
                )}
              >
                <FileCode className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-foreground">{file.path}</span>
                {file.additions > 0 ? <span className="shrink-0 font-mono text-success">+{file.additions}</span> : null}
                {file.deletions > 0 ? <span className="shrink-0 font-mono text-destructive">-{file.deletions}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {showDiff && selectedFile ? <ChangePatch file={selectedFile} /> : null}

      {changes.truncated ? (
        <div className="border-t border-surface-border bg-warning/10 px-4 py-2 text-caption text-warning">
          {t(($) => $.sidebar.local_codex_changes_truncated)}
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => setShowFiles((value) => !value)}
        className="flex w-full items-center justify-center gap-2 border-t border-surface-border px-4 py-3 text-caption font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
      >
        {showFiles
          ? t(($) => $.sidebar.local_codex_hide_files)
          : t(($) => $.sidebar.local_codex_show_files)}
        {showFiles ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
      </button>
    </section>
  );
}
