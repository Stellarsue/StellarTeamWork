"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  FileText,
  Folder,
  History,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
} from "@multica/ui/icons";
import { Badge } from "@multica/ui/components/ui/badge";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { api } from "@multica/core/api";
import { useCurrentWorkspace } from "@multica/core/paths";
import {
  ragKeys,
  ragLibraryOptions,
  ragRunOptions,
  ragScopeOptions,
  ragSourceOptions,
} from "@multica/core/rag/queries";
import type {
  RagDebugResponse,
  RagLibraryStats,
  RagRetrievalRunSummary,
  RagScopeView,
  RagSourceSummary,
} from "@multica/core/types";
import { useLocale, useT } from "../../i18n";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsTab,
} from "./settings-layout";

const ROW_BUTTON_CLASS =
  "flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring";

type RagSelection =
  | { kind: "scope"; id: string }
  | { kind: "source"; id: string }
  | { kind: "run"; id: string };

function readPositiveInteger(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function formatDateTime(value: string, locale: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Mirrors the backend Scope.Key() so the inspector can show the exact key. */
function scopeKey(scope: RagScopeView): string {
  return `${scope.kind}:${scope.workspace_id}:${scope.project_id}:${scope.folder_id}:${scope.session_id}`;
}

/** Workspace owner/admin tool for inspecting the active RAG store and policy. */
export function RagDebugTab() {
  const workspace = useCurrentWorkspace();
  const wsId = workspace?.id ?? "";
  const [selection, setSelection] = useState<RagSelection | null>(null);
  const back = () => setSelection(null);

  if (selection?.kind === "scope") {
    return (
      <RagScopeDetailView
        key={selection.id}
        wsId={wsId}
        scopeId={selection.id}
        onBack={back}
        onOpenSource={(id) => setSelection({ kind: "source", id })}
        onOpenRun={(id) => setSelection({ kind: "run", id })}
      />
    );
  }
  if (selection?.kind === "source") {
    return <RagSourceDetailView key={selection.id} wsId={wsId} sourceId={selection.id} onBack={back} />;
  }
  if (selection?.kind === "run") {
    return <RagRunDetailView key={selection.id} wsId={wsId} runId={selection.id} onBack={back} />;
  }
  return (
    <RagLibraryView
      wsId={wsId}
      onOpenScope={(id) => setSelection({ kind: "scope", id })}
      onOpenSource={(id) => setSelection({ kind: "source", id })}
      onOpenRun={(id) => setSelection({ kind: "run", id })}
    />
  );
}

function LoadingRow({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 px-4 py-8 text-caption text-muted-foreground">
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {label}
    </div>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <div className="px-4 py-6 text-center text-caption text-muted-foreground">{children}</div>
  );
}

function ErrorRow({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-body text-destructive"
    >
      {children}
    </div>
  );
}

function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick} className="-ml-2">
      <ArrowLeft aria-hidden="true" />
      {label}
    </Button>
  );
}

function ScopeKindIcon({ kind }: { kind: string }) {
  const Icon = kind === "project" ? Layers : kind === "chat_folder" ? Folder : MessageSquare;
  return <Icon className="size-4" aria-hidden="true" />;
}

function ScopeKindBadge({ kind }: { kind: string }) {
  const { t } = useT("settings");
  const label =
    kind === "project"
      ? t(($) => $.rag_debug.kind_project)
      : kind === "chat_folder"
        ? t(($) => $.rag_debug.kind_folder)
        : kind === "chat_session"
          ? t(($) => $.rag_debug.kind_session)
          : kind;
  return <Badge variant="secondary">{label}</Badge>;
}

function SourceTypeBadge({ sourceType }: { sourceType: string }) {
  const { t } = useT("settings");
  const label =
    sourceType === "text"
      ? t(($) => $.rag_debug.source_type_text)
      : sourceType === "doc"
        ? t(($) => $.rag_debug.source_type_doc)
        : sourceType;
  return <Badge variant="secondary">{label || "—"}</Badge>;
}

function SourceStatusBadge({ status }: { status: string }) {
  const { t } = useT("settings");
  const label =
    status === "indexed"
      ? t(($) => $.rag_debug.source_status_indexed)
      : status === "pending"
        ? t(($) => $.rag_debug.source_status_pending)
        : status === "failed"
          ? t(($) => $.rag_debug.source_status_failed)
          : status;
  return (
    <Badge variant={status === "failed" ? "destructive" : status === "indexed" ? "secondary" : "outline"}>
      {label || "—"}
    </Badge>
  );
}

function RagStat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-title-lg font-semibold tabular-nums">{value}</div>
      {hint ? <div className="mt-0.5 text-caption text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function RagLibraryView({
  wsId,
  onOpenScope,
  onOpenSource,
  onOpenRun,
}: {
  wsId: string;
  onOpenScope: (id: string) => void;
  onOpenSource: (id: string) => void;
  onOpenRun: (id: string) => void;
}) {
  const { t } = useT("settings");
  const libraryQuery = useQuery({ ...ragLibraryOptions(wsId), enabled: !!wsId });
  const library = libraryQuery.data;

  return (
    <SettingsTab
      title={t(($) => $.rag_debug.title)}
      description={t(($) => $.rag_debug.description)}
      scope="workspace-only"
      actions={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void libraryQuery.refetch()}
          aria-label={t(($) => $.rag_debug.library_refresh)}
          disabled={libraryQuery.isFetching || !wsId}
        >
          <RefreshCw
            aria-hidden="true"
            className={libraryQuery.isFetching ? "animate-spin motion-reduce:animate-none" : undefined}
          />
        </Button>
      }
    >
      {!wsId ? (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.rag_debug.workspace_missing)}
        </p>
      ) : libraryQuery.isLoading ? (
        <SettingsCard>
          <LoadingRow label={t(($) => $.rag_debug.library_loading)} />
        </SettingsCard>
      ) : libraryQuery.isError ? (
        <ErrorRow>
          {libraryQuery.error instanceof Error && libraryQuery.error.message
            ? libraryQuery.error.message
            : t(($) => $.rag_debug.library_failed)}
        </ErrorRow>
      ) : library ? (
        <>
          <RagLibraryOverview stats={library.stats} />
          <RagScopeList scopes={library.scopes} onOpen={onOpenScope} />
          <RagSourceList sources={library.sources} onOpen={onOpenSource} />
          <RagRunList runs={library.runs} onOpen={onOpenRun} />
        </>
      ) : null}
      <ManualSessionDebug wsId={wsId} />
    </SettingsTab>
  );
}

function RagLibraryOverview({ stats }: { stats: RagLibraryStats }) {
  const { t } = useT("settings");
  const description =
    stats.enabled_scope_count > 0
      ? t(($) => $.rag_debug.overview_active, {
          count: stats.enabled_scope_count,
          sources: stats.source_count,
          messages: stats.transcript_message_count,
        })
      : stats.scope_count > 0
        ? t(($) => $.rag_debug.overview_inactive)
        : t(($) => $.rag_debug.library_empty);
  return (
    <SettingsSection title={t(($) => $.rag_debug.library_overview_title)} description={description}>
      <SettingsCard>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-4 py-4 sm:grid-cols-3 lg:grid-cols-5">
          <RagStat
            label={t(($) => $.rag_debug.stat_scopes)}
            value={stats.scope_count}
            hint={t(($) => $.rag_debug.stat_scopes_hint, { enabled: stats.enabled_scope_count })}
          />
          <RagStat
            label={t(($) => $.rag_debug.stat_sources)}
            value={stats.source_count}
            hint={t(($) => $.rag_debug.stat_sources_hint, { indexed: stats.indexed_source_count })}
          />
          <RagStat label={t(($) => $.rag_debug.stat_chunks)} value={stats.chunk_count} />
          <RagStat label={t(($) => $.rag_debug.stat_messages)} value={stats.transcript_message_count} />
          <RagStat label={t(($) => $.rag_debug.stat_runs)} value={stats.retrieval_run_count} />
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}

function RagScopeRow({ scope, onOpen }: { scope: RagScopeView; onOpen: () => void }) {
  const { t } = useT("settings");
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className={ROW_BUTTON_CLASS}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <ScopeKindIcon kind={scope.kind} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-body font-medium">
            {scope.label || t(($) => $.rag_debug.scope_untitled)}
          </span>
          <ScopeKindBadge kind={scope.kind} />
          {!scope.enabled ? (
            <Badge variant="outline">{t(($) => $.rag_debug.scope_disabled)}</Badge>
          ) : null}
        </span>
        <span className="mt-0.5 block text-caption text-muted-foreground">
          {t(($) => $.rag_debug.scope_meta, {
            sources: scope.source_count,
            chunks: scope.chunk_count,
            messages: scope.transcript_message_count,
          })}
          {scope.updated_at ? ` · ${formatDateTime(scope.updated_at, locale)}` : ""}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
    </button>
  );
}

function RagSourceRow({ source, onOpen }: { source: RagSourceSummary; onOpen: () => void }) {
  const { t } = useT("settings");
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className={ROW_BUTTON_CLASS}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <FileText className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-body font-medium">
            {source.title || t(($) => $.rag_debug.source_untitled)}
          </span>
          <SourceTypeBadge sourceType={source.source_type} />
          <SourceStatusBadge status={source.status} />
        </span>
        <span className="mt-0.5 block text-caption text-muted-foreground">
          {t(($) => $.rag_debug.source_meta, {
            chunks: source.chunk_count,
            scopes: source.scope_ids.length,
          })}
          {source.updated_at ? ` · ${formatDateTime(source.updated_at, locale)}` : ""}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
    </button>
  );
}

function RagRunRow({ run, onOpen }: { run: RagRetrievalRunSummary; onOpen: () => void }) {
  const { t } = useT("settings");
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className={ROW_BUTTON_CLASS}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <History className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium">{run.query || "—"}</span>
        <span className="mt-0.5 block truncate text-caption text-muted-foreground">
          {run.session_title || t(($) => $.rag_debug.session_untitled)} ·{" "}
          {t(($) => $.rag_debug.run_hits, { count: run.hit_count })} ·{" "}
          {formatDateTime(run.created_at, locale)}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
    </button>
  );
}

function RagScopeList({
  scopes,
  onOpen,
}: {
  scopes: RagScopeView[];
  onOpen: (id: string) => void;
}) {
  const { t } = useT("settings");
  return (
    <SettingsSection
      title={t(($) => $.rag_debug.scopes_title)}
      description={t(($) => $.rag_debug.scopes_description)}
    >
      <SettingsCard>
        {scopes.length === 0 ? (
          <EmptyRow>{t(($) => $.rag_debug.scopes_empty)}</EmptyRow>
        ) : (
          scopes.map((scope) => (
            <RagScopeRow key={scope.id} scope={scope} onOpen={() => onOpen(scope.id)} />
          ))
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

function RagSourceList({
  sources,
  onOpen,
}: {
  sources: RagSourceSummary[];
  onOpen: (id: string) => void;
}) {
  const { t } = useT("settings");
  return (
    <SettingsSection
      title={t(($) => $.rag_debug.sources_title)}
      description={t(($) => $.rag_debug.sources_description)}
    >
      <SettingsCard>
        {sources.length === 0 ? (
          <EmptyRow>{t(($) => $.rag_debug.sources_empty)}</EmptyRow>
        ) : (
          sources.map((source) => (
            <RagSourceRow key={source.id} source={source} onOpen={() => onOpen(source.id)} />
          ))
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

function RagRunList({
  runs,
  onOpen,
}: {
  runs: RagRetrievalRunSummary[];
  onOpen: (id: string) => void;
}) {
  const { t } = useT("settings");
  return (
    <SettingsSection
      title={t(($) => $.rag_debug.runs_title)}
      description={t(($) => $.rag_debug.runs_description)}
    >
      <SettingsCard>
        {runs.length === 0 ? (
          <EmptyRow>{t(($) => $.rag_debug.runs_empty)}</EmptyRow>
        ) : (
          runs.map((run) => (
            <RagRunRow key={run.id} run={run} onOpen={() => onOpen(run.id)} />
          ))
        )}
      </SettingsCard>
    </SettingsSection>
  );
}

function RagScopeDetailView({
  wsId,
  scopeId,
  onBack,
  onOpenSource,
  onOpenRun,
}: {
  wsId: string;
  scopeId: string;
  onBack: () => void;
  onOpenSource: (id: string) => void;
  onOpenRun: (id: string) => void;
}) {
  const { t } = useT("settings");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const detailQuery = useQuery({ ...ragScopeOptions(wsId, scopeId), enabled: !!wsId });
  const detail = detailQuery.data;
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState("5");
  const [maxTokens, setMaxTokens] = useState("1200");
  const [validationError, setValidationError] = useState("");

  const debugQuery = useMutation<RagDebugResponse, Error>({
    mutationFn: async () => {
      if (!wsId) throw new Error(t(($) => $.rag_debug.workspace_missing));
      return api.debugWorkspaceRagScope(wsId, scopeId, {
        query: query.trim(),
        topK: readPositiveInteger(topK, 5),
        maxTokens: readPositiveInteger(maxTokens, 1200),
      });
    },
    onSuccess: () => {
      if (wsId) void queryClient.invalidateQueries({ queryKey: ragKeys.all(wsId) });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!query.trim()) {
      setValidationError(t(($) => $.rag_debug.required_query_error));
      return;
    }
    setValidationError("");
    debugQuery.mutate();
  };

  return (
    <SettingsTab
      title={detail?.scope.label || t(($) => $.rag_debug.scope_untitled)}
      description={t(($) => $.rag_debug.scope_detail_description)}
      scope="workspace-only"
      breadcrumb={<BackButton label={t(($) => $.rag_debug.back_to_library)} onClick={onBack} />}
    >
      {!wsId ? (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.rag_debug.workspace_missing)}
        </p>
      ) : detailQuery.isLoading ? (
        <SettingsCard>
          <LoadingRow label={t(($) => $.rag_debug.library_loading)} />
        </SettingsCard>
      ) : detailQuery.isError ? (
        <ErrorRow>
          {detailQuery.error instanceof Error && detailQuery.error.message
            ? detailQuery.error.message
            : t(($) => $.rag_debug.library_failed)}
        </ErrorRow>
      ) : detail ? (
        <>
          <SettingsSection title={t(($) => $.rag_debug.scope_info_title)}>
            <SettingsCard>
              <SettingsRow label={t(($) => $.rag_debug.scope_kind)}>
                <ScopeKindBadge kind={detail.scope.kind} />
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.status)}>
                {detail.scope.enabled ? (
                  <Badge variant="secondary">{t(($) => $.rag_debug.scope_state_enabled)}</Badge>
                ) : (
                  <Badge variant="outline">{t(($) => $.rag_debug.scope_state_disabled)}</Badge>
                )}
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_key)} align="start" size="none">
                <code className="block max-w-full break-all text-caption text-muted-foreground">
                  {scopeKey(detail.scope)}
                </code>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.stat_sources)}>
                <span className="text-body tabular-nums text-muted-foreground">
                  {detail.scope.source_count}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.stat_chunks)}>
                <span className="text-body tabular-nums text-muted-foreground">
                  {detail.scope.chunk_count}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_messages)}>
                <span className="text-body tabular-nums text-muted-foreground">
                  {detail.scope.transcript_message_count}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_revision)}>
                <span className="text-body tabular-nums text-muted-foreground">
                  {detail.scope.revision}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_updated)}>
                <span className="text-caption text-muted-foreground">
                  {formatDateTime(detail.scope.updated_at, locale) || "—"}
                </span>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          {!detail.scope.enabled ? (
            <p className="text-caption leading-5 text-muted-foreground">
              {t(($) => $.rag_debug.scope_disabled_notice)}
            </p>
          ) : null}

          <SettingsSection
            title={t(($) => $.rag_debug.scope_test_title)}
            description={
              detail.scope.kind === "chat_session"
                ? t(($) => $.rag_debug.scope_test_description_session)
                : t(($) => $.rag_debug.scope_test_description_scope)
            }
          >
            <form onSubmit={submit}>
              <SettingsCard>
                <SettingsRow
                  label={t(($) => $.rag_debug.query_label)}
                  description={t(($) => $.rag_debug.query_hint)}
                  size="text"
                  align="start"
                >
                  <Textarea
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t(($) => $.rag_debug.query_placeholder)}
                    rows={3}
                    aria-label={t(($) => $.rag_debug.query_label)}
                  />
                </SettingsRow>
                <SettingsRow
                  label={t(($) => $.rag_debug.top_k)}
                  description={t(($) => $.rag_debug.top_k_hint)}
                  size="code"
                >
                  <Input
                    type="number"
                    min={1}
                    value={topK}
                    onChange={(event) => setTopK(event.target.value)}
                    aria-label={t(($) => $.rag_debug.top_k)}
                  />
                </SettingsRow>
                <SettingsRow
                  label={t(($) => $.rag_debug.max_tokens)}
                  description={t(($) => $.rag_debug.max_tokens_hint)}
                  size="code"
                >
                  <Input
                    type="number"
                    min={1}
                    value={maxTokens}
                    onChange={(event) => setMaxTokens(event.target.value)}
                    aria-label={t(($) => $.rag_debug.max_tokens)}
                  />
                </SettingsRow>
                <SettingsRow label="" className="justify-end">
                  <Button type="submit" disabled={debugQuery.isPending}>
                    {debugQuery.isPending ? (
                      <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <Search aria-hidden="true" />
                    )}
                    {debugQuery.isPending
                      ? t(($) => $.rag_debug.running)
                      : t(($) => $.rag_debug.run)}
                  </Button>
                </SettingsRow>
              </SettingsCard>
            </form>
            {validationError ? (
              <p role="alert" className="mt-3 text-caption text-destructive">
                {validationError}
              </p>
            ) : null}
            {debugQuery.error ? (
              <p role="alert" className="mt-3 text-caption text-destructive">
                {debugQuery.error.message || t(($) => $.rag_debug.failed)}
              </p>
            ) : null}
          </SettingsSection>

          {debugQuery.data ? <RagDebugResult result={debugQuery.data} /> : null}

          <SettingsSection title={t(($) => $.rag_debug.scope_sources_title)}>
            <SettingsCard>
              {detail.sources.length === 0 ? (
                <EmptyRow>{t(($) => $.rag_debug.sources_empty)}</EmptyRow>
              ) : (
                detail.sources.map((source) => (
                  <RagSourceRow
                    key={source.id}
                    source={source}
                    onOpen={() => onOpenSource(source.id)}
                  />
                ))
              )}
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t(($) => $.rag_debug.scope_runs_title)}>
            <SettingsCard>
              {detail.runs.length === 0 ? (
                <EmptyRow>{t(($) => $.rag_debug.runs_empty)}</EmptyRow>
              ) : (
                detail.runs.map((run) => (
                  <RagRunRow key={run.id} run={run} onOpen={() => onOpenRun(run.id)} />
                ))
              )}
            </SettingsCard>
          </SettingsSection>
        </>
      ) : null}
    </SettingsTab>
  );
}

function RagSourceDetailView({
  wsId,
  sourceId,
  onBack,
}: {
  wsId: string;
  sourceId: string;
  onBack: () => void;
}) {
  const { t } = useT("settings");
  const locale = useLocale();
  const detailQuery = useQuery({ ...ragSourceOptions(wsId, sourceId), enabled: !!wsId });
  const detail = detailQuery.data;

  return (
    <SettingsTab
      title={detail?.source.title || t(($) => $.rag_debug.source_untitled)}
      description={t(($) => $.rag_debug.source_detail_description)}
      scope="workspace-only"
      breadcrumb={<BackButton label={t(($) => $.rag_debug.back_to_library)} onClick={onBack} />}
    >
      {!wsId ? (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.rag_debug.workspace_missing)}
        </p>
      ) : detailQuery.isLoading ? (
        <SettingsCard>
          <LoadingRow label={t(($) => $.rag_debug.library_loading)} />
        </SettingsCard>
      ) : detailQuery.isError ? (
        <ErrorRow>
          {detailQuery.error instanceof Error && detailQuery.error.message
            ? detailQuery.error.message
            : t(($) => $.rag_debug.library_failed)}
        </ErrorRow>
      ) : detail ? (
        <>
          <SettingsSection title={t(($) => $.rag_debug.source_type)}>
            <SettingsCard>
              <SettingsRow label={t(($) => $.rag_debug.source_type)}>
                <SourceTypeBadge sourceType={detail.source.source_type} />
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.status)}>
                <SourceStatusBadge status={detail.source.status} />
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.source_chunks)}>
                <span className="text-body tabular-nums text-muted-foreground">
                  {detail.source.chunk_count}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_keys)} align="start" size="none">
                <div className="max-w-full whitespace-pre-wrap break-words text-caption text-muted-foreground">
                  {detail.source.scope_keys.length ? detail.source.scope_keys.join("\n") : "—"}
                </div>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.scope_updated)}>
                <span className="text-caption text-muted-foreground">
                  {formatDateTime(detail.source.updated_at, locale) || "—"}
                </span>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection
            title={t(($) => $.rag_debug.source_chunks_title, { count: detail.chunks.length })}
          >
            <SettingsCard>
              {detail.chunks.length === 0 ? (
                <EmptyRow>{t(($) => $.rag_debug.source_chunks_empty)}</EmptyRow>
              ) : (
                detail.chunks.map((chunk) => (
                  <div key={chunk.id} className="space-y-1.5 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
                      <span>
                        {t(($) => $.rag_debug.source_chunk_meta, {
                          index: chunk.chunk_index,
                          tokens: chunk.token_count,
                        })}
                      </span>
                      <span>{chunk.index_version}</span>
                    </div>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-caption leading-5 text-muted-foreground">
                      {chunk.content}
                    </pre>
                  </div>
                ))
              )}
            </SettingsCard>
          </SettingsSection>
        </>
      ) : null}
    </SettingsTab>
  );
}

function RagRunDetailView({
  wsId,
  runId,
  onBack,
}: {
  wsId: string;
  runId: string;
  onBack: () => void;
}) {
  const { t } = useT("settings");
  const locale = useLocale();
  const detailQuery = useQuery({ ...ragRunOptions(wsId, runId), enabled: !!wsId });
  const detail = detailQuery.data;

  return (
    <SettingsTab
      title={t(($) => $.rag_debug.run_detail_title)}
      description={t(($) => $.rag_debug.run_detail_description)}
      scope="workspace-only"
      breadcrumb={<BackButton label={t(($) => $.rag_debug.back_to_library)} onClick={onBack} />}
    >
      {!wsId ? (
        <p role="alert" className="text-caption text-destructive">
          {t(($) => $.rag_debug.workspace_missing)}
        </p>
      ) : detailQuery.isLoading ? (
        <SettingsCard>
          <LoadingRow label={t(($) => $.rag_debug.library_loading)} />
        </SettingsCard>
      ) : detailQuery.isError ? (
        <ErrorRow>
          {detailQuery.error instanceof Error && detailQuery.error.message
            ? detailQuery.error.message
            : t(($) => $.rag_debug.library_failed)}
        </ErrorRow>
      ) : detail ? (
        <>
          <SettingsSection title={t(($) => $.rag_debug.run_detail_title)}>
            <SettingsCard>
              <SettingsRow label={t(($) => $.rag_debug.query_label)} align="start" size="none">
                <div className="max-w-full whitespace-pre-wrap break-words text-body">
                  {detail.query || "—"}
                </div>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.run_session)}>
                <span className="text-body text-muted-foreground">
                  {detail.session_title || t(($) => $.rag_debug.session_untitled)}
                </span>
              </SettingsRow>
              <SettingsRow label={t(($) => $.rag_debug.run_created)}>
                <span className="text-caption text-muted-foreground">
                  {formatDateTime(detail.created_at, locale) || "—"}
                </span>
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>
          <RagDebugResult
            result={{
              query: detail.query,
              policy_revision: detail.policy_revision,
              scope_keys: detail.scope_keys,
              hits: detail.hits,
              token_count: detail.token_count,
              status: detail.status,
            }}
          />
        </>
      ) : null}
    </SettingsTab>
  );
}

function ManualSessionDebug({ wsId }: { wsId: string }) {
  const { t } = useT("settings");
  const queryClient = useQueryClient();
  const [sessionId, setSessionId] = useState("");
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState("5");
  const [maxTokens, setMaxTokens] = useState("1200");
  const [validationError, setValidationError] = useState("");

  const debugQuery = useMutation<RagDebugResponse, Error>({
    mutationFn: async () => {
      if (!wsId) throw new Error(t(($) => $.rag_debug.workspace_missing));
      return api.debugWorkspaceRag(wsId, {
        sessionId: sessionId.trim(),
        query: query.trim(),
        topK: readPositiveInteger(topK, 5),
        maxTokens: readPositiveInteger(maxTokens, 1200),
      });
    },
    onSuccess: () => {
      if (wsId) void queryClient.invalidateQueries({ queryKey: ragKeys.all(wsId) });
    },
  });

  const result = debugQuery.data;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedSessionId = sessionId.trim();
    const trimmedQuery = query.trim();
    if (!trimmedSessionId || !trimmedQuery) {
      setValidationError(t(($) => $.rag_debug.required_error));
      return;
    }
    setValidationError("");
    debugQuery.mutate();
  };

  return (
    <>
      <SettingsSection
        title={t(($) => $.rag_debug.query_title)}
        description={t(($) => $.rag_debug.query_description)}
      >
        <form onSubmit={submit}>
          <SettingsCard>
            <SettingsRow
              label={t(($) => $.rag_debug.session_id)}
              description={t(($) => $.rag_debug.session_id_hint)}
              size="text"
            >
              <Input
                value={sessionId}
                onChange={(event) => setSessionId(event.target.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
                autoComplete="off"
                aria-label={t(($) => $.rag_debug.session_id)}
              />
            </SettingsRow>
            <SettingsRow
              label={t(($) => $.rag_debug.query_label)}
              description={t(($) => $.rag_debug.query_hint)}
              size="text"
              align="start"
            >
              <Textarea
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t(($) => $.rag_debug.query_placeholder)}
                rows={4}
                aria-label={t(($) => $.rag_debug.query_label)}
              />
            </SettingsRow>
            <SettingsRow
              label={t(($) => $.rag_debug.top_k)}
              description={t(($) => $.rag_debug.top_k_hint)}
              size="code"
            >
              <Input
                type="number"
                min={1}
                value={topK}
                onChange={(event) => setTopK(event.target.value)}
                aria-label={t(($) => $.rag_debug.top_k)}
              />
            </SettingsRow>
            <SettingsRow
              label={t(($) => $.rag_debug.max_tokens)}
              description={t(($) => $.rag_debug.max_tokens_hint)}
              size="code"
            >
              <Input
                type="number"
                min={1}
                value={maxTokens}
                onChange={(event) => setMaxTokens(event.target.value)}
                aria-label={t(($) => $.rag_debug.max_tokens)}
              />
            </SettingsRow>
            <SettingsRow label="" className="justify-end">
              <Button type="submit" disabled={debugQuery.isPending}>
                {debugQuery.isPending ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Search aria-hidden="true" />
                )}
                {debugQuery.isPending
                  ? t(($) => $.rag_debug.running)
                  : t(($) => $.rag_debug.run)}
              </Button>
            </SettingsRow>
          </SettingsCard>
        </form>
        {validationError ? (
          <p role="alert" className="mt-3 text-caption text-destructive">
            {validationError}
          </p>
        ) : null}
        {debugQuery.error ? (
          <p role="alert" className="mt-3 text-caption text-destructive">
            {debugQuery.error.message || t(($) => $.rag_debug.failed)}
          </p>
        ) : null}
      </SettingsSection>

      {result ? <RagDebugResult result={result} /> : null}
    </>
  );
}

function RagDebugResult({ result }: { result: RagDebugResponse }) {
  const { t } = useT("settings");
  return (
    <SettingsSection
      title={t(($) => $.rag_debug.result_title)}
      description={t(($) => $.rag_debug.result_description)}
    >
      <SettingsCard>
        <SettingsRow label={t(($) => $.rag_debug.status)}>
          <span className="text-body text-muted-foreground">{result.status}</span>
        </SettingsRow>
        <SettingsRow label={t(($) => $.rag_debug.policy_revision)}>
          <code className="text-caption text-muted-foreground">
            {result.policy_revision || "—"}
          </code>
        </SettingsRow>
        <SettingsRow label={t(($) => $.rag_debug.scope_keys)} align="start">
          <div className="max-w-full whitespace-pre-wrap break-words text-caption text-muted-foreground">
            {result.scope_keys.length ? result.scope_keys.join("\n") : "—"}
          </div>
        </SettingsRow>
        <SettingsRow label={t(($) => $.rag_debug.token_count)}>
          <span className="text-body text-muted-foreground">{result.token_count}</span>
        </SettingsRow>
      </SettingsCard>

      <SettingsSection
        title={t(($) => $.rag_debug.hits_title, { count: result.hits.length })}
        anchor="rag-hits"
      >
        <SettingsCard>
          {result.hits.length ? (
            result.hits.map((hit, index) => (
              <div key={`${hit.source_id ?? "hit"}-${index}`} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-body font-medium">
                    {hit.title || hit.source_id || t(($) => $.rag_debug.untitled_hit)}
                  </div>
                  <div className="text-caption text-muted-foreground">
                    {hit.source_type || "source"} · {hit.score.toFixed(3)}
                  </div>
                </div>
                {hit.scope_key ? (
                  <div className="text-caption text-muted-foreground">{hit.scope_key}</div>
                ) : null}
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-caption leading-5 text-muted-foreground">
                  {hit.content || "—"}
                </pre>
              </div>
            ))
          ) : (
            <div className="px-4 py-6 text-center text-caption text-muted-foreground">
              {t(($) => $.rag_debug.no_hits)}
            </div>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  );
}
