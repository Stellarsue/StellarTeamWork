"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Newspaper, Search } from "@multica/ui/icons";
import { api, errorCode, type NewsEngineConfig, type NewsSearchResponse } from "@multica/core/api";
import { useCurrentWorkspace } from "@multica/core/paths";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "./settings-layout";

const DEFAULT_DAYS = "7";
const DEFAULT_LANGUAGE = "zh";
const DEFAULT_LIMIT = "20";

const DEFAULT_NEWS_ENDPOINTS = {
  tavily: "https://api.tavily.com/search",
  brave: "https://api.search.brave.com/res/v1/news/search",
  newsapi: "https://newsapi.org/v2/everything",
  bocha: "https://api.bocha.cn/v1/web-search",
} as const;

function defaultNewsEndpoint(provider: string) {
  return DEFAULT_NEWS_ENDPOINTS[provider as keyof typeof DEFAULT_NEWS_ENDPOINTS] ?? "";
}

function formatPublishedAt(value: string, locale: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function NewsEngineTab() {
  const { t, i18n } = useT("settings");
  const workspace = useCurrentWorkspace();
  const workspaceId = workspace?.id ?? "";
  const [provider, setProvider] = useState("tavily");
  const [apiKey, setApiKey] = useState("");
  const [endpoint, setEndpoint] = useState<string>(DEFAULT_NEWS_ENDPOINTS.tavily);
  const [config, setConfig] = useState<NewsEngineConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [configError, setConfigError] = useState("");
  const [configSaved, setConfigSaved] = useState(false);
  const [query, setQuery] = useState("");
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [response, setResponse] = useState<NewsSearchResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    setConfigLoading(true);
    setConfigError("");
    api.getNewsEngineConfig(workspaceId).then((result) => {
      if (!active) return;
      setConfig(result);
      if (result.provider) setProvider(result.provider);
      setEndpoint(result.endpoint || defaultNewsEndpoint(result.provider || "tavily"));
    }).catch((cause) => {
      if (active) setConfigError(cause instanceof Error ? cause.message : t(($) => $.news_engine.config_load_failed));
    }).finally(() => {
      if (active) setConfigLoading(false);
    });
    return () => { active = false; };
  }, [workspaceId, t]);

  const saveConfig = async () => {
    if (!workspaceId || configSaving) return;
    setConfigSaving(true);
    setConfigError("");
    setConfigSaved(false);
    try {
      const result = await api.updateNewsEngineConfig(workspaceId, { provider, apiKey, endpoint });
      setConfig(result);
      setApiKey("");
      setConfigSaved(true);
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : t(($) => $.news_engine.config_save_failed));
    } finally {
      setConfigSaving(false);
    }
  };

  const clearConfig = async () => {
    if (!workspaceId || configSaving) return;
    setConfigSaving(true);
    setConfigError("");
    setConfigSaved(false);
    try {
      const result = await api.updateNewsEngineConfig(workspaceId, { provider, clear: true });
      setConfig(result);
      setApiKey("");
      setEndpoint(defaultNewsEndpoint(provider));
      setConfigSaved(true);
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : t(($) => $.news_engine.config_save_failed));
    } finally {
      setConfigSaving(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError("");
    try {
      const result = await api.searchNews({
        query: trimmed,
        language,
        days: Number(days),
        maxResults: Number(limit),
      });
      setResponse(result);
    } catch (cause) {
      setResponse(null);
      if (errorCode(cause) === "news_search_unavailable") {
        setError(t(($) => $.news_engine.not_configured));
      } else {
        setError(cause instanceof Error ? cause.message : t(($) => $.news_engine.search_failed));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <SettingsTab
      title={t(($) => $.news_engine.title)}
      description={t(($) => $.news_engine.description)}
      scope="workspace"
    >
      <SettingsSection
        title={t(($) => $.news_engine.config_title)}
        description={t(($) => $.news_engine.config_hint)}
      >
        <SettingsCard>
          <SettingsRow label={t(($) => $.news_engine.provider_label)} size="select">
            <Select
              items={[
                { value: "tavily", label: "Tavily" },
                { value: "brave", label: "Brave News" },
                { value: "newsapi", label: "NewsAPI" },
                { value: "bocha", label: "Bocha" },
              ]}
              value={provider}
              onValueChange={(value) => {
                if (!value) return;
                const previousDefault = defaultNewsEndpoint(provider);
                setProvider(value);
                if (!endpoint.trim() || endpoint === previousDefault) {
                  setEndpoint(defaultNewsEndpoint(value));
                }
              }}
            >
              <SelectTrigger className="w-48" aria-label={t(($) => $.news_engine.provider_label)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tavily">Tavily</SelectItem>
                <SelectItem value="brave">Brave News</SelectItem>
                <SelectItem value="newsapi">NewsAPI</SelectItem>
                <SelectItem value="bocha">Bocha</SelectItem>
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow
            label={t(($) => $.news_engine.api_key_label)}
            description={config?.apiKeyConfigured ? t(($) => $.news_engine.api_key_configured) : undefined}
            size="text"
          >
            <Input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={config?.apiKeyConfigured ? t(($) => $.news_engine.api_key_placeholder) : t(($) => $.news_engine.api_key_required)}
              aria-label={t(($) => $.news_engine.api_key_label)}
              className="sm:w-96"
              autoComplete="new-password"
            />
          </SettingsRow>
          <SettingsRow
            label={t(($) => $.news_engine.endpoint_label)}
            description={t(($) => $.news_engine.endpoint_hint)}
            size="text"
          >
            <Input
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder={t(($) => $.news_engine.endpoint_placeholder)}
              aria-label={t(($) => $.news_engine.endpoint_label)}
              className="sm:w-96"
              autoComplete="url"
            />
          </SettingsRow>
          {configError ? (
            <div role="alert" className="border-t border-destructive/20 px-4 py-3 text-body text-destructive">
              {configError}
            </div>
          ) : null}
          {configSaved ? (
            <div role="status" className="border-t border-success/20 px-4 py-3 text-body text-success">
              {t(($) => $.news_engine.config_saved)}
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 border-t border-surface-border px-4 py-3.5">
            <Button type="button" variant="outline" onClick={clearConfig} disabled={configLoading || configSaving || config?.source !== "workspace"}>
              {t(($) => $.news_engine.config_clear)}
            </Button>
            <Button type="button" onClick={saveConfig} disabled={configLoading || configSaving || (!apiKey.trim() && !(config?.source === "workspace" && config.provider === provider))}>
              {configSaving ? t(($) => $.news_engine.config_saving) : t(($) => $.news_engine.config_save)}
            </Button>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t(($) => $.news_engine.search_title)}>
        <SettingsCard>
          <form onSubmit={submit}>
            <SettingsRow
              label={t(($) => $.news_engine.query_label)}
              description={t(($) => $.news_engine.query_hint)}
              size="text"
              align="start"
            >
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t(($) => $.news_engine.query_placeholder)}
                aria-label={t(($) => $.news_engine.query_label)}
                className="sm:w-96"
                autoComplete="off"
              />
            </SettingsRow>
            <SettingsRow label={t(($) => $.news_engine.language_label)} size="select">
              <Select
                items={[
                  { value: "zh", label: t(($) => $.news_engine.language_zh) },
                  { value: "en", label: t(($) => $.news_engine.language_en) },
                  { value: "ja", label: t(($) => $.news_engine.language_ja) },
                ]}
                value={language}
                onValueChange={(value) => value && setLanguage(value)}
              >
                <SelectTrigger className="w-48" aria-label={t(($) => $.news_engine.language_label)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="zh">{t(($) => $.news_engine.language_zh)}</SelectItem>
                  <SelectItem value="en">{t(($) => $.news_engine.language_en)}</SelectItem>
                  <SelectItem value="ja">{t(($) => $.news_engine.language_ja)}</SelectItem>
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow label={t(($) => $.news_engine.time_range_label)} size="select">
              <Select
                items={[
                  { value: "1", label: t(($) => $.news_engine.time_day) },
                  { value: "7", label: t(($) => $.news_engine.time_week) },
                  { value: "30", label: t(($) => $.news_engine.time_month) },
                  { value: "365", label: t(($) => $.news_engine.time_year) },
                ]}
                value={days}
                onValueChange={(value) => value && setDays(value)}
              >
                <SelectTrigger className="w-48" aria-label={t(($) => $.news_engine.time_range_label)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">{t(($) => $.news_engine.time_day)}</SelectItem>
                  <SelectItem value="7">{t(($) => $.news_engine.time_week)}</SelectItem>
                  <SelectItem value="30">{t(($) => $.news_engine.time_month)}</SelectItem>
                  <SelectItem value="365">{t(($) => $.news_engine.time_year)}</SelectItem>
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow label={t(($) => $.news_engine.limit_label)} size="select">
              <Select
                items={[
                  { value: "10", label: "10" },
                  { value: "20", label: "20" },
                  { value: "50", label: "50" },
                ]}
                value={limit}
                onValueChange={(value) => value && setLimit(value)}
              >
                <SelectTrigger className="w-48" aria-label={t(($) => $.news_engine.limit_label)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">10</SelectItem>
                  <SelectItem value="20">20</SelectItem>
                  <SelectItem value="50">50</SelectItem>
                </SelectContent>
              </Select>
            </SettingsRow>
            <div className="flex justify-end border-t border-surface-border px-4 py-3.5">
              <Button type="submit" disabled={loading || !query.trim()}>
                <Search aria-hidden="true" className="size-4" />
                {loading ? t(($) => $.news_engine.searching) : t(($) => $.news_engine.search_button)}
              </Button>
            </div>
          </form>
        </SettingsCard>
      </SettingsSection>

      {error ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-body text-destructive">
          {error}
        </div>
      ) : null}

      {response ? (
        <>
          <SettingsSection title={t(($) => $.news_engine.providers_title)}>
            <SettingsCard>
              {response.providers.length ? (
                response.providers.map((provider) => (
                  <div key={provider.name} className="flex items-center justify-between gap-4 px-4 py-3 text-body">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          provider.status === "ok" ? "bg-success" : "bg-destructive",
                        )}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <span className="block truncate font-medium">{provider.name || provider.provider}</span>
                        {provider.error ? (
                          <span className="block truncate text-caption text-destructive">{provider.error}</span>
                        ) : null}
                      </div>
                    </div>
                    <span className="shrink-0 text-caption text-muted-foreground">
                      {provider.count} {t(($) => $.news_engine.provider_results)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="px-4 py-5 text-body text-muted-foreground">{t(($) => $.news_engine.no_provider_status)}</div>
              )}
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t(($) => $.news_engine.results_title)}>
            {response.articles.length ? (
              <div className="space-y-3">
                {response.articles.map((article, index) => (
                  <article key={`${article.url}-${index}`} className="rounded-lg border border-surface-border bg-surface px-4 py-4">
                    <div className="flex items-start justify-between gap-4">
                      <h3 className="min-w-0 text-body font-semibold leading-6">
                        <a
                          href={article.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-foreground underline-offset-4 hover:underline"
                        >
                          {article.title || article.url}
                        </a>
                      </h3>
                      <Newspaper aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-caption text-muted-foreground">
                      <span>{article.source || article.provider}</span>
                      {article.publishedAt ? <span>·</span> : null}
                      {article.publishedAt ? <span>{formatPublishedAt(article.publishedAt, i18n.language)}</span> : null}
                    </div>
                    {article.description ? <p className="mt-2 text-body leading-6 text-muted-foreground">{article.description}</p> : null}
                  </article>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-surface-border px-4 py-8 text-center text-body text-muted-foreground">
                {t(($) => $.news_engine.no_results)}
              </div>
            )}
          </SettingsSection>
        </>
      ) : (
        <SettingsSection>
          <div className="rounded-lg border border-dashed border-surface-border px-4 py-8 text-center text-body text-muted-foreground">
            {t(($) => $.news_engine.empty_state)}
          </div>
        </SettingsSection>
      )}
    </SettingsTab>
  );
}
