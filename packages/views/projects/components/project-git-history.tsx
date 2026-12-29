"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ExternalLink,
  FolderGit,
  History,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import {
  GithubCommitListSchema,
  LocalGitHistoryResultSchema,
  parseWithFallback,
} from "@multica/core/api";
import type {
  GithubRepoResourceRef,
  LocalGitHistoryResult,
  LocalDirectoryResourceRef,
  ProjectGitCommit,
  ProjectResource,
} from "@multica/core/types";
import { useUpdateProjectResource } from "@multica/core/projects";
import { useWorkspaceId } from "@multica/core/hooks";
import { cn } from "@multica/ui/lib/utils";
import { repoShortLabel } from "../../common/github-url";
import { readLocalGitHistory } from "../../platform";
import { useT } from "../../i18n";
import {
  GIT_GRAPH_LANE_WIDTH,
  GIT_GRAPH_ROW_HEIGHT,
  GIT_GRAPH_X_OFFSET,
  buildGitGraph,
  type GitGraphEdge,
  type GitGraphRow,
} from "./project-git-graph";
import {
  ObjectSection,
  ObjectSectionCard,
  ObjectSectionEmpty,
} from "../../layout/object-page";

type GithubResource = ProjectResource & { resource_ref: GithubRepoResourceRef };
type LocalDirectoryResource = ProjectResource & {
  resource_ref: LocalDirectoryResourceRef;
};
type GitResource = GithubResource | LocalDirectoryResource;

type HistoryState = "ready" | "not_repo" | "unavailable";

interface GitHistoryQueryResult {
  commits: ProjectGitCommit[];
  state: HistoryState;
  source?: "live" | "snapshot";
}

interface GithubCommitApiRow {
  sha: string;
  html_url: string | null;
  parents: Array<{ sha: string }>;
  commit: {
    message: string;
    author: { name: string; date: string | null } | null;
  };
}

const emptyGithubCommitList: GithubCommitApiRow[] = [];
const emptyLocalGitHistory: LocalGitHistoryResult = {
  ok: false,
  commits: [],
  reason: "error",
};

function isGithubResource(resource: ProjectResource): resource is GithubResource {
  return resource.resource_type === "github_repo";
}

function githubRepositoryParts(url: string): { owner: string; repo: string } | null {
  const scp = url.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i);
  if (scp?.[1] && scp[2]) return { owner: scp[1], repo: scp[2] };

  try {
    const parsed = new URL(url);
    if (!["github.com", "www.github.com"].includes(parsed.hostname.toLowerCase())) return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    const owner = parts[0];
    const repo = parts[1]?.replace(/\.git$/, "");
    if (!owner || !repo) return null;
    return { owner, repo };
  } catch {
    return null;
  }
}

function resourceLabel(resource: GitResource): string {
  const storedLabel = resource.label?.trim();
  if (storedLabel) return storedLabel;
  if (isGithubResource(resource)) return repoShortLabel(resource.resource_ref.url);

  const parts = resource.resource_ref.local_path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? resource.resource_ref.local_path;
}

function resourceKey(resource: GitResource): string {
  return isGithubResource(resource)
    ? `${resource.id}:github:${resource.resource_ref.url}:${resource.resource_ref.ref ?? ""}`
    : `${resource.id}:local:${resource.resource_ref.local_path}`;
}

async function loadGithubHistory(resource: GithubResource): Promise<GitHistoryQueryResult> {
  const parts = githubRepositoryParts(resource.resource_ref.url);
  if (!parts) throw new Error("Invalid GitHub repository URL");

  const query = new URLSearchParams({ per_page: "8" });
  if (resource.resource_ref.ref?.trim()) query.set("sha", resource.resource_ref.ref.trim());
  const response = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(parts.owner)}/${encodeURIComponent(parts.repo)}/commits?${query.toString()}`,
    { headers: { Accept: "application/vnd.github+json" } },
  );
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);

  const rows = parseWithFallback(
    await response.json(),
    GithubCommitListSchema,
    emptyGithubCommitList,
    { endpoint: "github repository commits" },
  );
  const commits = rows
    .filter((row) => row.sha)
    .map((row): ProjectGitCommit => ({
      sha: row.sha,
      short_sha: row.sha.slice(0, 7),
      parent_shas: row.parents.map((parent) => parent.sha).filter(Boolean),
      message: row.commit.message,
      author_name: row.commit.author?.name ?? "",
      authored_at: row.commit.author?.date ?? null,
      url: row.html_url,
    }));
  return { commits, state: "ready" };
}

async function loadLocalHistory(
  resource: LocalDirectoryResource,
): Promise<GitHistoryQueryResult> {
  const cachedHistory = resource.resource_ref.git_history;
  const result = parseWithFallback(
    await readLocalGitHistory(resource.resource_ref.local_path, 8),
    LocalGitHistoryResultSchema,
    emptyLocalGitHistory,
    { endpoint: "desktop local repository commits" },
  );
  if (result.ok) return { commits: result.commits, state: "ready", source: "live" };
  if (result.reason === "unsupported" && Array.isArray(cachedHistory)) {
    return { commits: cachedHistory, state: "ready", source: "snapshot" };
  }
  if (result.reason === "not_repo") return { commits: [], state: "not_repo" };
  if (result.reason === "unsupported") return { commits: [], state: "unavailable" };
  throw new Error(result.error || "Unable to read local Git history");
}

async function loadHistory(resource: GitResource): Promise<GitHistoryQueryResult> {
  return isGithubResource(resource)
    ? loadGithubHistory(resource)
    : loadLocalHistory(resource);
}

function formatCommitDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

const GRAPH_COLOR_CLASSES = [
  "text-sky-500",
  "text-amber-500",
  "text-pink-500",
  "text-violet-500",
  "text-cyan-500",
] as const;

function graphColorClass(colorIndex: number): string {
  return GRAPH_COLOR_CLASSES[colorIndex % GRAPH_COLOR_CLASSES.length] ?? GRAPH_COLOR_CLASSES[0];
}

function graphLaneX(lane: number): number {
  return GIT_GRAPH_X_OFFSET + lane * GIT_GRAPH_LANE_WIDTH;
}

function graphPath(edge: GitGraphEdge, fromY: number, toY: number): string {
  const fromX = graphLaneX(edge.fromLane);
  const toX = graphLaneX(edge.toLane);
  if (fromX === toX) return `M ${fromX} ${fromY} L ${toX} ${toY}`;
  const middleY = (fromY + toY) / 2;
  return `M ${fromX} ${fromY} C ${fromX} ${middleY} ${toX} ${middleY} ${toX} ${toY}`;
}

function CommitGraph({ row, width }: { row: GitGraphRow; width: number }) {
  const centerY = GIT_GRAPH_ROW_HEIGHT / 2;
  const nodeX = graphLaneX(row.lane);
  const colorClass = graphColorClass(row.colorIndex);

  return (
    <svg
      aria-hidden="true"
      className="shrink-0 overflow-visible"
      width={width}
      height={GIT_GRAPH_ROW_HEIGHT}
      viewBox={`0 0 ${width} ${GIT_GRAPH_ROW_HEIGHT}`}
    >
      {row.passthrough.map((edge) => (
        <path
          key={`pass-${edge.fromLane}-${edge.toLane}`}
          d={graphPath(edge, 0, GIT_GRAPH_ROW_HEIGHT)}
          className={graphColorClass(edge.colorIndex)}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2.5"
        />
      ))}
      <path
        d={`M ${nodeX} 0 L ${nodeX} ${centerY}`}
        className={colorClass}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2.5"
      />
      {row.outgoing.map((edge, index) => (
        <path
          key={`out-${edge.toLane}-${index}`}
          d={graphPath(edge, centerY, GIT_GRAPH_ROW_HEIGHT)}
          className={graphColorClass(edge.colorIndex)}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="2.5"
        />
      ))}
      <circle cx={nodeX} cy={centerY} r="4.5" className={colorClass} fill="currentColor" />
    </svg>
  );
}

function CommitRow({
  row,
  graphWidth,
  openLabel,
}: {
  row: GitGraphRow;
  graphWidth: number;
  openLabel: string;
}) {
  const { commit } = row;
  const content = (
    <div className="flex min-h-14 min-w-0 items-center gap-3 px-3 py-2.5">
      <CommitGraph row={row} width={graphWidth} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-body font-medium">{commit.message}</p>
        <p className="truncate text-caption text-muted-foreground">
          {commit.author_name}
          {commit.authored_at ? ` · ${formatCommitDate(commit.authored_at)}` : ""}
        </p>
      </div>
      <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
        {commit.short_sha || commit.sha.slice(0, 7)}
      </code>
      {commit.url ? <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
    </div>
  );

  if (!commit.url) return <div>{content}</div>;
  return (
    <a
      href={commit.url}
      target="_blank"
      rel="noreferrer"
      aria-label={`${openLabel}: ${commit.message}`}
      className="block transition-colors hover:bg-accent/50"
    >
      {content}
    </a>
  );
}

export function ProjectGitHistorySection({
  resource,
  readOnly = false,
}: {
  resource: GitResource;
  readOnly?: boolean;
}) {
  const { t } = useT("projects");
  const wsId = useWorkspaceId();
  const updateResource = useUpdateProjectResource(wsId, resource.project_id);
  const syncKey = useRef<string | null>(null);
  const cachedHistory = isGithubResource(resource)
    ? undefined
    : resource.resource_ref.git_history;
  const query = useQuery({
    queryKey: ["project-git-history", resourceKey(resource), cachedHistory],
    queryFn: () => loadHistory(resource),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (
      readOnly ||
      isGithubResource(resource) ||
      query.data?.source !== "live"
    ) {
      return;
    }

    const commits = query.data.commits;
    const existing = resource.resource_ref.git_history;
    if (JSON.stringify(existing) === JSON.stringify(commits)) return;

    const nextKey = `${resource.id}:${JSON.stringify(commits)}`;
    if (syncKey.current === nextKey) return;
    syncKey.current = nextKey;

    void updateResource
      .mutateAsync({
        resourceId: resource.id,
        data: {
          resource_ref: {
            ...resource.resource_ref,
            git_history: commits,
          },
        },
      })
      .catch(() => undefined);
  }, [query.data, readOnly, resource, updateResource]);

  const commits = query.data?.commits ?? [];
  const graph = buildGitGraph(commits);
  const graphWidth = Math.max(
    GIT_GRAPH_X_OFFSET * 2 + GIT_GRAPH_LANE_WIDTH,
    GIT_GRAPH_X_OFFSET * 2 + graph.laneCount * GIT_GRAPH_LANE_WIDTH,
  );
  const count = query.data?.state === "ready" ? commits.length : undefined;
  const label = resourceLabel(resource);

  return (
    <ObjectSection
      collapsible
      title={t(($) => $.git_history.section_header)}
      count={count}
      action={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.git_history.refresh)}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={cn("size-3.5", query.isFetching && "animate-spin")} />
        </Button>
      }
    >
      <div className="mb-2 flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
        <FolderGit className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="shrink-0">{t(($) => $.git_history.repository)}</span>
        <span className="truncate" title={label}>{label}</span>
      </div>

      {query.isPending ? (
        <ObjectSectionEmpty
          icon={Loader2}
          description={t(($) => $.git_history.loading)}
          className="animate-pulse"
        />
      ) : query.isError ? (
        <ObjectSectionEmpty
          icon={TriangleAlert}
          description={t(($) => $.git_history.error)}
        />
      ) : query.data?.state === "unavailable" ? (
        <ObjectSectionEmpty
          icon={FolderGit}
          description={t(($) => $.git_history.unavailable)}
        />
      ) : query.data?.state === "not_repo" ? (
        <ObjectSectionEmpty
          icon={TriangleAlert}
          description={t(($) => $.git_history.not_repo)}
        />
      ) : commits.length === 0 ? (
        <ObjectSectionEmpty
          icon={History}
          description={t(($) => $.git_history.empty)}
        />
      ) : (
        <ObjectSectionCard>
          {graph.rows.map((row) => (
            <CommitRow
              key={row.commit.sha}
              row={row}
              graphWidth={graphWidth}
              openLabel={t(($) => $.git_history.open_commit)}
            />
          ))}
        </ObjectSectionCard>
      )}
    </ObjectSection>
  );
}
