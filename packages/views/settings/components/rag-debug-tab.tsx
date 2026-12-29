"use client";

import { useState, type FormEvent } from "react";
import { Loader2, Search } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useMutation } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { RagDebugResponse } from "@multica/core/types";
import { useT } from "../../i18n";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsTab,
} from "./settings-layout";

function readPositiveInteger(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Workspace owner/admin tool for inspecting the active RAG retrieval policy. */
export function RagDebugTab() {
  const { t } = useT("settings");
  const workspace = useCurrentWorkspace();
  const [sessionId, setSessionId] = useState("");
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState("5");
  const [maxTokens, setMaxTokens] = useState("1200");
  const [validationError, setValidationError] = useState("");

  const debugQuery = useMutation<RagDebugResponse, Error>({
    mutationFn: async () => {
      if (!workspace?.id) throw new Error(t(($) => $.rag_debug.workspace_missing));
      return api.debugWorkspaceRag(workspace.id, {
        sessionId: sessionId.trim(),
        query: query.trim(),
        topK: readPositiveInteger(topK, 5),
        maxTokens: readPositiveInteger(maxTokens, 1200),
      });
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
    <SettingsTab
      title={t(($) => $.rag_debug.title)}
      description={t(($) => $.rag_debug.description)}
      scope="workspace-only"
    >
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
                  <Loader2 className="animate-spin" aria-hidden="true" />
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
    </SettingsTab>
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
