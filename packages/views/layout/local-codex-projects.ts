export interface LocalCodexProject {
  id: string;
  name: string;
  paths: string[];
}

export interface LocalCodexThread {
  id: string;
  project: string | null;
  title: string;
  updated: string | null;
  archived: boolean;
  model: string | null;
  branch: string | null;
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
const LOCAL_CODEX_PROJECT_LINKS_STORAGE_KEY = "multica.local-codex-project-links";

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
            updated: asString(row.updated),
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
