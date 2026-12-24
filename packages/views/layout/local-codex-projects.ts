import { api } from "@multica/core/api";
import type {
  LocalCodexThreadDetail,
  LocalCodexThreadRecord,
  SyncLocalCodexThreadRequest,
} from "@multica/core/types";

export interface LocalCodexProject {
  id: string;
  name: string;
  paths: string[];
}

export interface LocalCodexThread {
  id: string;
  project: string | null;
  title: string;
  updated: string | number | null;
  archived: boolean;
  model: string | null;
  branch: string | null;
  /** Server-side copy id, when this local record has been synchronized. */
  remoteId?: string;
  /** Stable id for the local Codex installation that supplied this record. */
  sourceId?: string;
  /** Original Codex thread id, used when rendering a server-only record. */
  localThreadId?: string;
  /** Multica project containing the server-side copy, when known. */
  workspaceProjectId?: string | null;
}

export interface LocalCodexMessage {
  role: "user" | "assistant" | "progress";
  text: string;
  time: string | number | null;
}

export interface LocalCodexTranscript {
  messages: LocalCodexMessage[];
}

export interface LocalCodexIndex {
  projects: LocalCodexProject[];
  threads: LocalCodexThread[];
}

export const LOCAL_CODEX_INDEX_KEY = ["local-codex", "index"] as const;
export const LOCAL_CODEX_PROJECT_LINKS_KEY = ["local-codex", "project-links"] as const;
export const REMOTE_LOCAL_CODEX_THREADS_KEY = ["local-codex", "remote-threads"] as const;
const LOCAL_CODEX_PROJECT_LINKS_STORAGE_KEY = "multica.local-codex-project-links";
const LOCAL_CODEX_SOURCE_ID_STORAGE_KEY = "multica.local-codex-source-id";

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function parseLocalCodexIndex(value: unknown): LocalCodexIndex {
  if (!value || typeof value !== "object") throw new Error("本地 Codex 返回了无效数据");
  const payload = value as { projects?: unknown; threads?: unknown };
  const projects = Array.isArray(payload.projects)
    ? payload.projects.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as { id?: unknown; name?: unknown; paths?: unknown };
        const id = asString(row.id);
        if (!id) return [];
        const paths = Array.isArray(row.paths)
          ? row.paths.filter((path): path is string => typeof path === "string" && path.trim().length > 0)
          : [];
        return [{ id, name: asString(row.name) ?? id, paths }];
      })
    : [];
  const threads = Array.isArray(payload.threads)
    ? payload.threads.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const id = asString(row.id);
        if (!id) return [];
        return [
          {
            id,
            project: asString(row.project),
            title: asString(row.title) ?? "未命名会话",
            updated:
              typeof row.updated === "number" || typeof row.updated === "string" ? row.updated : null,
            archived: row.archived === true,
            model: asString(row.model),
            branch: asString(row.branch),
          },
        ];
      })
    : [];
  return { projects, threads };
}

function parseLocalCodexTranscript(value: unknown): LocalCodexTranscript {
  if (!value || typeof value !== "object") throw new Error("本地 Codex 返回了无效会话");
  const rows = Array.isArray((value as { messages?: unknown }).messages)
    ? (value as { messages: unknown[] }).messages
    : [];
  const messages = rows.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const role = row.role === "user" || row.role === "assistant" || row.role === "progress" ? row.role : null;
    const text = row.text;
    if (!role) return [];
    if (typeof text !== "string") return [];
    const time = typeof row.time === "string" || typeof row.time === "number" ? row.time : null;
    return [{ role: role as LocalCodexMessage["role"], text, time }];
  });
  return { messages };
}

async function requestLocalCodex(route: string, body: Record<string, unknown> = {}) {
  const request = () =>
    fetch(`/auth/local-codex/${route}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Multica-Local": "1",
      },
      body: JSON.stringify(body),
    });
  let response = await request();
  if (response.status === 403) {
    const pairResponse = await fetch("/auth/local-codex/pair", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Multica-Local": "1",
      },
      body: "{}",
    });
    if (pairResponse.ok) response = await request();
    else if (pairResponse.status === 401) response = pairResponse;
  }
  return response;
}

async function throwLocalCodexError(response: Response): Promise<never> {
  if (response.status === 401) {
    throw new Error("本地 Codex 读取需要先登录 Multica");
  }
  if (response.status === 403) {
    throw new Error("当前浏览器尚未获得本地 Codex 授权，请先运行本地 Codex 授权程序");
  }
  if (response.status === 404) {
    throw new Error("本地 Codex 读取服务未接入，请先启动本地 Codex 读取器或桌面网关");
  }
  if (response.status === 503) {
    throw new Error("本地 Codex 读取器不可用，请确认读取服务正在运行");
  }
  if (response.status === 500 || response.status === 502) {
    throw new Error("Windows 本地 Codex 网关未启动，请先运行 deploy/local-windows/install-gateway.ps1");
  }
  throw new Error(`读取本地 Codex 失败（HTTP ${response.status}）`);
}

export async function fetchLocalCodexIndex(): Promise<LocalCodexIndex> {
  const response = await requestLocalCodex("index");
  if (!response.ok) await throwLocalCodexError(response);
  return parseLocalCodexIndex(await response.json());
}

export async function fetchLocalCodexThread(threadId: string): Promise<LocalCodexTranscript> {
  const response = await requestLocalCodex("thread", { id: threadId });
  if (!response.ok) await throwLocalCodexError(response);
  return parseLocalCodexTranscript(await response.json());
}

export async function fetchRemoteLocalCodexThreads(): Promise<LocalCodexThreadRecord[]> {
  return (await api.listLocalCodexThreads()).threads;
}

export async function fetchRemoteLocalCodexThread(threadId: string): Promise<LocalCodexTranscript> {
  const detail = await api.getLocalCodexThread(threadId);
  return {
    messages: detail.messages.map((message) => ({
      role: message.role,
      text: message.text,
      time: message.time,
    })),
  };
}

function localCodexTime(value: LocalCodexMessage["time"]): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && value.trim() !== "") return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function localCodexUpdated(value: LocalCodexThread["updated"]): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && value.trim() !== "") return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getLocalCodexSourceId(): string {
  if (typeof window === "undefined") return "server-render";
  const existing = window.localStorage.getItem(LOCAL_CODEX_SOURCE_ID_STORAGE_KEY)?.trim();
  if (existing) return existing;
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  window.localStorage.setItem(LOCAL_CODEX_SOURCE_ID_STORAGE_KEY, generated);
  return generated;
}

function projectIdForLocalCodexProject(
  localProjectId: string | null,
  links: Readonly<Record<string, string>>,
): string | null {
  if (!localProjectId) return null;
  return Object.entries(links).find(([, linkedLocalProjectId]) => linkedLocalProjectId === localProjectId)?.[0] ?? null;
}

function syncRequestForLocalCodexThread(
  thread: LocalCodexThread,
  transcript: LocalCodexTranscript,
  projectId: string | null,
): SyncLocalCodexThreadRequest {
  return {
    source_id: getLocalCodexSourceId(),
    local_thread_id: thread.localThreadId ?? thread.id,
    local_project_id: thread.project,
    project_id: projectId,
    title: thread.title,
    updated: localCodexUpdated(thread.updated),
    archived: thread.archived,
    model: thread.model,
    branch: thread.branch,
    messages: transcript.messages.map((message, ordinal) => ({
      ordinal,
      role: message.role,
      text: message.text,
      time: localCodexTime(message.time),
    })),
  };
}

export async function syncLocalCodexThread(
  thread: LocalCodexThread,
  transcript: LocalCodexTranscript,
  projectId?: string | null,
): Promise<LocalCodexThreadDetail> {
  return api.syncLocalCodexThread(
    syncRequestForLocalCodexThread(thread, transcript, projectId ?? thread.workspaceProjectId ?? null),
  );
}

/** Synchronize all records currently visible from the local Codex reader. */
export async function syncLocalCodexThreads(
  threads: readonly LocalCodexThread[],
  projectLinks: Readonly<Record<string, string>>,
): Promise<number> {
  let synced = 0;
  for (const thread of threads) {
    if (thread.remoteId) continue;
    try {
      const transcript = await fetchLocalCodexThread(thread.localThreadId ?? thread.id);
      await syncLocalCodexThread(thread, transcript, projectIdForLocalCodexProject(thread.project, projectLinks));
      synced += 1;
    } catch {
      // A single unreadable local transcript must not stop the remaining sync.
    }
  }
  return synced;
}

export function mergeLocalCodexThreads(
  localThreads: readonly LocalCodexThread[],
  remoteThreads: readonly LocalCodexThreadRecord[],
  projectLinks: Readonly<Record<string, string>>,
): LocalCodexThread[] {
  const sourceId = getLocalCodexSourceId();
  const remoteByLocalKey = new Map(
    remoteThreads.map((thread) => [`${thread.source_id}:${thread.local_thread_id}`, thread] as const),
  );
  const seenRemoteIds = new Set<string>();
  const merged = localThreads.map((thread) => {
    const remote = remoteByLocalKey.get(`${sourceId}:${thread.localThreadId ?? thread.id}`);
    if (!remote) return thread;
    seenRemoteIds.add(remote.id);
    return {
      ...thread,
      remoteId: remote.id,
      sourceId: remote.source_id,
      localThreadId: remote.local_thread_id,
      workspaceProjectId: remote.project_id,
      updated: remote.updated ?? thread.updated,
      title: remote.title || thread.title,
    };
  });
  for (const remote of remoteThreads) {
    if (seenRemoteIds.has(remote.id)) continue;
    merged.push({
      id: remote.id,
      remoteId: remote.id,
      sourceId: remote.source_id,
      localThreadId: remote.local_thread_id,
      project: remote.local_project_id,
      workspaceProjectId: remote.project_id ?? projectIdForLocalCodexProject(remote.local_project_id, projectLinks),
      title: remote.title || "未命名会话",
      updated: remote.updated,
      archived: remote.archived,
      model: remote.model,
      branch: remote.branch,
    });
  }
  return merged;
}

export function readLocalCodexProjectLinks(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(LOCAL_CODEX_PROJECT_LINKS_STORAGE_KEY) ?? "{}");
    if (!value || typeof value !== "object") return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        ([projectId, localProjectId]) => typeof projectId === "string" && typeof localProjectId === "string",
      ),
    );
  } catch {
    return {};
  }
}

export function rememberLocalCodexProjectLink(multicaProjectId: string, localProjectId: string) {
  const links = { ...readLocalCodexProjectLinks(), [multicaProjectId]: localProjectId };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(LOCAL_CODEX_PROJECT_LINKS_STORAGE_KEY, JSON.stringify(links));
  }
  return links;
}

export function localCodexThreadHref(thread: LocalCodexThread): string {
  const params = new URLSearchParams({ thread: thread.id });
  if (thread.project) params.set("project", thread.project);
  return `/auth/local-codex/#${params.toString()}`;
}
