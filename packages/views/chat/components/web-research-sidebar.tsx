"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Check,
  ChevronRight,
  ExternalLink,
  Globe,
  Minus,
  PanelRightClose,
  Plus,
  RotateCcw,
  Search,
} from "@multica/ui/icons";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@multica/ui/components/ui/collapsible";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useReducedMotion } from "@multica/core/appearance";
import { useT } from "../../i18n";
import type { TimelineItem as ChatTimelineItem } from "../../common/task-transcript/build-timeline";
import { unwrapToolOutput } from "../../common/task-transcript/trace-event-presenter";

export interface WebResearchSource {
  id: string;
  title: string;
  url: string;
  imageUrl?: string;
  snippet?: string;
}

export interface WebResearchStep {
  id: string;
  query: string;
  tool: string;
  status: "running" | "complete";
  sources: WebResearchSource[];
}

const SEARCH_TOOL_PATTERN = /(?:^|[_-])(web|browser|browse|fetch|serp|tavily|perplexity)(?:$|[_-])/i;
const MAX_SOURCES_PER_STEP = 12;

function isSearchTool(tool: string | undefined): boolean {
  return Boolean(tool && SEARCH_TOOL_PATTERN.test(tool));
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = stringValue(record[key]);
    if (value) return value;
  }
  return undefined;
}

function safeUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function imageUrlFromRecord(record: Record<string, unknown>): string | undefined {
  const raw = firstString(record, [
    "image",
    "image_url",
    "imageUrl",
    "thumbnail",
    "thumbnail_url",
    "thumbnailUrl",
    "favicon",
  ]);
  return safeUrl(raw);
}

function faviconUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

function sourceFromRecord(record: Record<string, unknown>, id: string): WebResearchSource | null {
  const url = safeUrl(firstString(record, ["url", "link", "href", "source_url", "sourceUrl"]));
  const title = firstString(record, ["title", "headline", "name"]);
  if (!url || !title) return null;
  return {
    id,
    title,
    url,
    imageUrl: imageUrlFromRecord(record) ?? faviconUrl(url),
    snippet: firstString(record, ["snippet", "description", "summary", "content"]),
  };
}

function parseJsonOutput(raw: string | undefined): unknown {
  if (!raw) return null;
  const unwrapped = unwrapToolOutput(raw).trim();
  if (!unwrapped) return null;
  try {
    const parsed = JSON.parse(unwrapped) as unknown;
    if (typeof parsed === "string") {
      try {
        return JSON.parse(parsed) as unknown;
      } catch {
        return parsed;
      }
    }
    return parsed;
  } catch {
    return unwrapped;
  }
}

function collectSourceRecords(value: unknown, out: WebResearchSource[], seen: Set<string>, depth = 0): void {
  if (depth > 6 || out.length >= MAX_SOURCES_PER_STEP) return;
  if (Array.isArray(value)) {
    for (const child of value) collectSourceRecords(child, out, seen, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;

  const record = value as Record<string, unknown>;
  const candidate = sourceFromRecord(record, `source-${out.length}`);
  if (candidate && !seen.has(candidate.url)) {
    seen.add(candidate.url);
    out.push(candidate);
  }
  for (const child of Object.values(record)) {
    collectSourceRecords(child, out, seen, depth + 1);
    if (out.length >= MAX_SOURCES_PER_STEP) return;
  }
}

function parseMarkdownSources(raw: string | undefined): WebResearchSource[] {
  if (!raw) return [];
  const sources: WebResearchSource[] = [];
  const seen = new Set<string>();
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) && sources.length < MAX_SOURCES_PER_STEP) {
    const title = match[1]?.trim();
    const url = safeUrl(match[2]);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ id: `source-${sources.length}`, title, url });
  }
  return sources;
}

function searchQuery(item: ChatTimelineItem): string {
  const input = item.input;
  if (!input) return "";
  for (const key of ["query", "q", "search_query", "searchQuery", "prompt"]) {
    const value = stringValue(input[key]);
    if (value) return value;
  }
  return "";
}

function resultForCall(item: ChatTimelineItem, items: readonly ChatTimelineItem[], index: number): ChatTimelineItem | undefined {
  if (item.callId) {
    const paired = items.find((candidate) => candidate.type === "tool_result" && candidate.callId === item.callId);
    if (paired) return paired;
  }
  for (let next = index + 1; next < items.length; next += 1) {
    const candidate = items[next];
    if (candidate?.type === "tool_use") break;
    if (candidate?.type === "tool_result") return candidate;
  }
  return undefined;
}

/** Extracts web-search calls into a UI-safe research chain. */
export function collectWebResearch(items: readonly ChatTimelineItem[]): WebResearchStep[] {
  const steps: WebResearchStep[] = [];
  const seenResultSeq = new Set<number>();
  items.forEach((item, index) => {
    if (item.type !== "tool_use" || !isSearchTool(item.tool)) return;
    const result = resultForCall(item, items, index);
    if (result) seenResultSeq.add(result.seq);
    const raw = result?.output;
    const sources: WebResearchSource[] = [];
    const seenUrls = new Set<string>();
    collectSourceRecords(parseJsonOutput(raw), sources, seenUrls);
    if (sources.length === 0) sources.push(...parseMarkdownSources(raw));
    steps.push({
      id: `research-${item.seq}`,
      query: searchQuery(item) || "Web search",
      tool: item.tool ?? "web_search",
      status: result ? "complete" : "running",
      sources: sources.map((source, sourceIndex) => ({ ...source, id: `research-${item.seq}-${sourceIndex}` })),
    });
  });

  // Some older transcripts only persisted the result tool name. Keep those
  // visible when no matching tool_use exists, instead of silently dropping the
  // evidence from the research panel.
  items.forEach((item) => {
    if (item.type !== "tool_result" || !isSearchTool(item.tool) || seenResultSeq.has(item.seq)) return;
    const sources: WebResearchSource[] = [];
    collectSourceRecords(parseJsonOutput(item.output), sources, new Set<string>());
    if (sources.length === 0) sources.push(...parseMarkdownSources(item.output));
    steps.push({
      id: `research-result-${item.seq}`,
      query: "Web search result",
      tool: item.tool ?? "web_search",
      status: "complete",
      sources: sources.map((source, sourceIndex) => ({ ...source, id: `research-result-${item.seq}-${sourceIndex}` })),
    });
  });

  return steps;
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function SourceCard({ source, index }: { source: WebResearchSource; index: number }) {
  const reduceMotion = useReducedMotion();
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <motion.a
      href={source.url}
      target="_blank"
      rel="noreferrer"
      initial={reduceMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.15, delay: Math.min(index * 0.025, 0.15) }}
      className="group block rounded-lg border border-border/70 bg-background/80 p-2.5 transition-colors hover:border-brand/40 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    >
      <div className="flex items-start gap-2">
        {source.imageUrl && !imageFailed ? (
          <img
            src={source.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="size-10 shrink-0 rounded-md border border-border/60 bg-muted object-cover"
          />
        ) : (
          <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted text-muted-foreground">
            <Globe className="size-4" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-label font-medium leading-snug text-foreground group-hover:text-brand">
            {source.title}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className="truncate">{hostname(source.url)}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </div>
        </div>
      </div>
      {source.snippet ? (
        <p className="mt-2 line-clamp-2 text-caption leading-relaxed text-muted-foreground">{source.snippet}</p>
      ) : null}
    </motion.a>
  );
}

function ResearchStep({ step, index, isLast }: { step: WebResearchStep; index: number; isLast: boolean }) {
  const { t } = useT("chat");
  const [open, setOpen] = useState(index === 0);
  return (
    <div className="relative pl-6">
      {!isLast ? <div className="absolute left-[7px] top-2 bottom-[-12px] w-px bg-border" aria-hidden="true" /> : null}
      <div
        className={cn(
          "absolute left-0 top-1.5 z-10 flex size-4 items-center justify-center rounded-full border bg-background",
          step.status === "complete" ? "border-brand/50 text-brand" : "border-warning/60 text-warning",
        )}
        aria-hidden="true"
      >
        {step.status === "complete" ? <Check className="size-2.5" /> : <Search className="size-2.5" />}
      </div>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full min-w-0 items-start gap-1.5 rounded-md px-1 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring">
          <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none", open && "rotate-90")} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-caption font-medium text-foreground">{step.query}</span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              {step.sources.length > 0
                ? t(($) => $.research.sources, { count: step.sources.length })
                : step.status === "running"
                  ? t(($) => $.research.searching)
                  : t(($) => $.research.no_link_preview)}
            </span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-2 pb-3 pt-1">
            {step.sources.length > 0 ? (
              step.sources.map((source, sourceIndex) => <SourceCard key={source.id} source={source} index={sourceIndex} />)
            ) : (
              <div className="rounded-md border border-dashed border-border/70 px-2.5 py-3 text-caption text-muted-foreground">
                {step.status === "running"
                  ? t(($) => $.research.waiting)
                  : t(($) => $.research.no_link_preview)}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

export function WebResearchSidebar({
  steps,
  taskId,
  onCollapse,
}: {
  steps: WebResearchStep[];
  taskId?: string | null;
  onCollapse?: () => void;
}) {
  const { t } = useT("chat");
  const [zoom, setZoom] = useState(1);
  const clampedZoom = Math.max(0.8, Math.min(1.4, zoom));
  const sourceCount = useMemo(() => steps.reduce((count, step) => count + step.sources.length, 0), [steps]);
  useEffect(() => {
    setZoom(1);
  }, [taskId]);

  return (
    <aside className="flex h-full min-h-0 flex-col bg-background" aria-label={t(($) => $.research.panel_label)}>
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2.5">
        <div className="flex size-7 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Search className="size-3.5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-label font-semibold text-foreground">{t(($) => $.research.title)}</h2>
          <p className="text-[11px] text-muted-foreground">
            {t(($) => $.research.searches, { count: steps.length })} · {t(($) => $.research.sources, { count: sourceCount })}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          {onCollapse ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={t(($) => $.research.collapse)}
              aria-label={t(($) => $.research.collapse)}
              onClick={onCollapse}
            >
              <PanelRightClose aria-hidden="true" />
            </Button>
          ) : null}
          <div className="flex items-center gap-0.5" aria-label={t(($) => $.research.controls_aria)}>
            <Button type="button" variant="ghost" size="icon-xs" title={t(($) => $.research.zoom_out)} aria-label={t(($) => $.research.zoom_out)} onClick={() => setZoom((value) => Math.max(0.8, value - 0.1))}>
              <Minus aria-hidden="true" />
            </Button>
            <button
              type="button"
              title={t(($) => $.research.reset_zoom)}
              aria-label={t(($) => $.research.reset_zoom_to, { percent: Math.round(clampedZoom * 100) })}
              onClick={() => setZoom(1)}
              className="min-w-10 rounded-md px-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            >
              {Math.round(clampedZoom * 100)}%
            </button>
            <Button type="button" variant="ghost" size="icon-xs" title={t(($) => $.research.zoom_in)} aria-label={t(($) => $.research.zoom_in)} onClick={() => setZoom((value) => Math.min(1.4, value + 0.1))}>
              <Plus aria-hidden="true" />
            </Button>
            <Button type="button" variant="ghost" size="icon-xs" title={t(($) => $.research.reset_zoom)} aria-label={t(($) => $.research.reset_zoom)} onClick={() => setZoom(1)}>
              <RotateCcw aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-3">
        {steps.length === 0 ? (
          <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 px-4 text-center text-muted-foreground">
            <Globe className="size-6 text-faint-foreground" aria-hidden="true" />
            <p className="text-caption">{t(($) => $.research.empty)}</p>
          </div>
        ) : (
          <div style={{ zoom: clampedZoom }}>
            <div className="space-y-3">
              {steps.map((step, index) => (
                <ResearchStep key={step.id} step={step} index={index} isLast={index === steps.length - 1} />
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
