import { api } from "@multica/core/api";
import type {
  LocalCodexThreadDetail,
  LocalCodexThreadRecord,
  Project,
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
  /** Stellarsue project containing the server-side copy, when known. */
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

export interface LocalCodexChangeFile {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  patch: string;
  binary: boolean;
  truncated: boolean;
}

export interface LocalCodexChanges {
  files: LocalCodexChangeFile[];
  additions: number;
  deletions: number;
  truncated: boolean;
}

export interface LocalCodexIndex {
  projects: LocalCodexProject[];
  threads: LocalCodexThread[];
}

export const LOCAL_CODEX_PROJECT_DESCRIPTION = "来自本地 Codex 项目";

export function isLocalCodexProjectDescription(project: Pick<Project, "description">): boolean {
  return project.description?.trimStart().startsWith(LOCAL_CODEX_PROJECT_DESCRIPTION) ?? false;
}

export const LOCAL_CODEX_INDEX_KEY = ["local-codex", "index"] as const;
export const LOCAL_CODEX_PROJECT_LINKS_KEY = ["local-codex", "project-links"] as const;
export const REMOTE_LOCAL_CODEX_THREADS_KEY = ["local-codex", "remote-threads"] as const;
const LOCAL_CODEX_PROJECT_LINKS_STORAGE_KEY = "multica.local-codex-project-links";
const LOCAL_CODEX_SOURCE_ID_STORAGE_KEY = "multica.local-codex-source-id";
const DEFAULT_LOCAL_CODEX_GATEWAY_URL = "http://127.0.0.1:47362";

let localCodexGatewayToken: { value: string; expiresAt: number } | null = null;
let localCodexGatewayTokenRequest: Promise<string> | null = null;

function isLocalWebOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      (url.port === "" || url.port === "3000")
    );
  } catch {
    return false;
  }
}

export function resolveLocalCodexGatewayUrl(
  configured: string | undefined,
  pageOrigin?: string,
): string {
  const explicit = configured?.trim();
  // The local Web app has a same-origin Next.js rewrite for this path. Using
  // it keeps the Gateway request on the page origin and avoids opening a
  // visible loopback bridge window in browsers that enforce Private Network
  // Access for plain HTTP pages. A remote page must keep using the loopback
  // Gateway, however, because its own origin does not serve local Codex data.
  if (!explicit && pageOrigin && isLocalWebOrigin(pageOrigin)) return pageOrigin;
  return (explicit || DEFAULT_LOCAL_CODEX_GATEWAY_URL).replace(/\/+$/, "");
}

function localCodexGatewayUrl(): string {
  const configured =
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_LOCAL_CODEX_GATEWAY_URL?.trim() : undefined;
  return resolveLocalCodexGatewayUrl(
    configured,
    typeof window !== "undefined" ? window.location.origin : undefined,
  );
}

function localCodexRequestUrl(gatewayUrl: string, route: string): string {
  const base = gatewayUrl.replace(/\/+$/, "");
  return base.endsWith("/auth/local-codex")
    ? `${base}/${route}`
    : `${base}/auth/local-codex/${route}`;
}

function isSameOriginGateway(gatewayUrl: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URL(gatewayUrl, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function needsLoopbackBridge(gatewayUrl: string): boolean {
  if (typeof window === "undefined" || window.isSecureContext || isSameOriginGateway(gatewayUrl)) return false;
  try {
    const url = new URL(gatewayUrl);
    return (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

type LocalCodexBridgeResponse = {
  type?: unknown;
  id?: unknown;
  status?: unknown;
  body?: unknown;
  error?: unknown;
};

let localCodexBridgeWindow: Window | null = null;
let localCodexBridgeReady: Promise<void> | null = null;
let localCodexBridgeError: Error | null = null;

function resetLocalCodexBridge(): void {
  const bridgeWindow = localCodexBridgeWindow;
  localCodexBridgeWindow = null;
  localCodexBridgeReady = null;
  localCodexBridgeError = null;
  if (bridgeWindow && !bridgeWindow.closed) bridgeWindow.close();
}

/**
 * Open the loopback bridge during the user's click gesture. A top-level
 * loopback window is allowed by Chromium even when the Stellarsue page itself is
 * plain HTTP. An iframe is rejected by the browser's local-network checks.
 */
export function primeLocalCodexBridge(): void {
  const gatewayUrl = localCodexGatewayUrl();
  if (!needsLoopbackBridge(gatewayUrl) || typeof window === "undefined") return;
  if (localCodexBridgeWindow && !localCodexBridgeWindow.closed && localCodexBridgeReady) return;

  localCodexBridgeError = null;
  const gatewayOrigin = new URL(gatewayUrl).origin;
  const bridgeUrl = localCodexRequestUrl(gatewayUrl, "bridge");
  // This must be opened from a user gesture. Do not fall back to a regular
  // tab when the browser rejects the popup features. A visible bridge tab is
  // surprising and can look like the login flow was redirected.
  const bridgeWindow = window.open(
    bridgeUrl,
    "multica-local-codex-bridge",
    "popup,width=1,height=1,left=-10000,top=-10000",
  );
  if (!bridgeWindow) {
    localCodexBridgeWindow = null;
    localCodexBridgeError = new Error("浏览器阻止了本地 Codex 桥接窗口，请允许此站点使用弹出窗口后重试");
    localCodexBridgeReady = Promise.reject(localCodexBridgeError);
    void localCodexBridgeReady.catch(() => undefined);
    return;
  }

  localCodexBridgeWindow = bridgeWindow;
  localCodexBridgeReady = new Promise<void>((resolve, reject) => {
    let timeout = 0;
    const onMessage = (event: MessageEvent<LocalCodexBridgeResponse>) => {
      if (
        event.source !== bridgeWindow ||
        event.origin !== gatewayOrigin ||
        event.data?.type !== "multica-local-codex-ready"
      ) {
        return;
      }
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      resolve();
    };
    window.addEventListener("message", onMessage);
    timeout = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resetLocalCodexBridge();
      localCodexBridgeError = new Error("本地 Codex Gateway 桥接窗口加载超时，请重试");
      reject(localCodexBridgeError);
    }, 10_000);
  });
  void localCodexBridgeReady.catch(() => undefined);
  bridgeWindow.blur();
  window.focus();
}

async function requestViaLoopbackBridge(
  gatewayUrl: string,
  route: string,
  body: Record<string, unknown>,
  token: string,
): Promise<Response> {
  if (typeof window === "undefined") throw new Error("本地 Codex 桥接页面不可用");
  const gatewayOrigin = new URL(gatewayUrl).origin;
  const bridgeWindow = localCodexBridgeWindow;
  const bridgeReady = localCodexBridgeReady;
  if (!bridgeWindow || bridgeWindow.closed || !bridgeReady) {
    throw localCodexBridgeError ?? new Error("请点击扫描或刷新按钮启动本地 Codex，然后再重试");
  }
  try {
    await bridgeReady;
  } catch (error) {
    resetLocalCodexBridge();
    throw error;
  }
  const requestId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `local-codex-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let timeout = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
    };
    timeout = window.setTimeout(() => {
      finish();
      reject(new Error("本地 Codex Gateway 桥接页面加载超时"));
    }, 10_000);
    const onMessage = (event: MessageEvent<LocalCodexBridgeResponse>) => {
      if (event.source !== bridgeWindow || event.origin !== gatewayOrigin) return;
      const message = event.data;
      if (
        !message ||
        message.type !== "multica-local-codex-response" ||
        message.id !== requestId
      ) {
        return;
      }
      finish();
      const status = typeof message.status === "number" ? message.status : 0;
      if (status <= 0) {
        reject(new TypeError(typeof message.error === "string" ? message.error : "本地 Codex Gateway 请求失败"));
        return;
      }
      resolve(
        new Response(typeof message.body === "string" ? message.body : "", {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    };
    window.addEventListener("message", onMessage);
    bridgeWindow.postMessage(
      {
        type: "multica-local-codex-request",
        id: requestId,
        route,
        token,
        body,
      },
      gatewayOrigin,
    );
  });
}

async function getLocalCodexGatewayToken(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && localCodexGatewayToken && localCodexGatewayToken.expiresAt > now + 30_000) {
    return localCodexGatewayToken.value;
  }
  if (localCodexGatewayTokenRequest) return localCodexGatewayTokenRequest;

  localCodexGatewayTokenRequest = api
    .issueLocalCodexGatewayToken()
    .then(({ token, expires_in }) => {
      if (typeof token !== "string" || token.trim() === "") throw new Error("本地 Codex 授权令牌无效");
      const seconds = typeof expires_in === "number" && Number.isFinite(expires_in) ? expires_in : 600;
      localCodexGatewayToken = { value: token, expiresAt: now + Math.max(60, seconds) * 1000 };
      return token;
    })
    .finally(() => {
      localCodexGatewayTokenRequest = null;
    });
  return localCodexGatewayTokenRequest;
}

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

function parseLocalCodexChanges(value: unknown): LocalCodexChanges {
  if (!value || typeof value !== "object") throw new Error("本地 Codex 返回了无效改动");
  const payload = value as Record<string, unknown>;
  const files = Array.isArray(payload.files)
    ? payload.files.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const path = asString(row.path);
        const status = row.status;
        if (
          !path ||
          (status !== "modified" && status !== "added" && status !== "deleted" && status !== "renamed")
        ) {
          return [];
        }
        const normalizedStatus = status as LocalCodexChangeFile["status"];
        const numberValue = (value: unknown): number =>
          typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
        return [
          {
            path,
            status: normalizedStatus,
            additions: numberValue(row.additions),
            deletions: numberValue(row.deletions),
            patch: typeof row.patch === "string" ? row.patch : "",
            binary: row.binary === true,
            truncated: row.truncated === true,
          },
        ];
      })
    : [];
  const numberValue = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  return {
    files,
    additions: numberValue(payload.additions),
    deletions: numberValue(payload.deletions),
    truncated: payload.truncated === true,
  };
}

async function requestLocalCodex(route: string, body: Record<string, unknown> = {}) {
  const request = async (forceRefresh = false) => {
    const token = await getLocalCodexGatewayToken(forceRefresh);
    const gatewayUrl = localCodexGatewayUrl();
    if (needsLoopbackBridge(gatewayUrl)) {
      return requestViaLoopbackBridge(gatewayUrl, route, body, token);
    }
    return fetch(localCodexRequestUrl(gatewayUrl, route), {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          "X-Stellarsue-Local": "1",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
  };
  let response = await request();
  if (response.status === 401) {
    localCodexGatewayToken = null;
    response = await request(true);
  }
  return response;
}

async function throwLocalCodexError(response: Response): Promise<never> {
  if (response.status === 401) {
    throw new Error("本地 Codex 读取需要先登录 Stellarsue");
  }
  if (response.status === 403) {
    throw new Error("本地 Codex Gateway 拒绝了当前网页来源，请检查 Gateway 配置");
  }
  if (response.status === 404) {
    throw new Error("本地 Codex Gateway 未启动，请先启动本机 Gateway");
  }
  if (response.status === 503) {
    throw new Error("本地 Codex 读取器不可用，请确认读取服务正在运行");
  }
  if (response.status === 500 || response.status === 502) throw new Error("本地 Codex Gateway 未启动");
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

export async function fetchLocalCodexChanges(threadId: string): Promise<LocalCodexChanges> {
  const response = await requestLocalCodex("changes", { id: threadId });
  if (!response.ok) await throwLocalCodexError(response);
  return parseLocalCodexChanges(await response.json());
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
  projectIdOverride?: string | null,
): Promise<number> {
  let synced = 0;
  for (const thread of threads) {
    if (thread.remoteId) continue;
    try {
      const transcript = await fetchLocalCodexThread(thread.localThreadId ?? thread.id);
      await syncLocalCodexThread(
        thread,
        transcript,
        projectIdOverride ?? projectIdForLocalCodexProject(thread.project, projectLinks),
      );
      synced += 1;
    } catch (error) {
      // A single unreadable local transcript must not stop the remaining sync.
      console.warn("[local-codex] transcript sync failed", {
        threadId: thread.localThreadId ?? thread.id,
        error,
      });
    }
  }
  return synced;
}

function normalizeLocalPath(value: string): string {
  return value.trim().replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();
}

function localPathMatches(left: string, right: string): boolean {
  const a = normalizeLocalPath(left);
  const b = normalizeLocalPath(right);
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function normalizedProjectName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

async function resolveLocalCodexProjectIds(project: Project, index: LocalCodexIndex): Promise<string[]> {
  const projectLinks = readLocalCodexProjectLinks();
  const ids = new Set<string>();
  const linkedId = projectLinks[project.id];
  if (linkedId) ids.add(linkedId);

  try {
    const resources = await api.listProjectResources(project.id);
    const localPaths = resources.resources.flatMap((resource) => {
      if (resource.resource_type !== "local_directory") return [];
      const localPath = resource.resource_ref && "local_path" in resource.resource_ref
        ? resource.resource_ref.local_path
        : null;
      return typeof localPath === "string" && localPath.trim() ? [localPath] : [];
    });
    for (const localProject of index.projects) {
      if (localProject.paths.some((path) => localPaths.some((localPath) => localPathMatches(path, localPath)))) {
        ids.add(localProject.id);
      }
    }
  } catch (error) {
    console.warn("[local-codex] project resource matching failed", error);
  }

  // Older imported projects may have no stored mapping and no local directory
  // resource. A unique name match still lets their Codex history be attached
  // to the intended Stellarsue project without mixing similarly named projects.
  if (ids.size === 0) {
    const title = normalizedProjectName(project.title);
    const sameName = index.projects.filter((localProject) => normalizedProjectName(localProject.name) === title);
    if (sameName.length === 1) ids.add(sameName[0]!.id);
  }
  return [...ids];
}

/** Re-read and synchronize every local Codex thread belonging to one project. */
export async function syncLocalCodexProject(project: Project): Promise<number> {
  const index = await fetchLocalCodexIndex();
  const localProjectIds = await resolveLocalCodexProjectIds(project, index);
  if (localProjectIds.length === 0) return 0;
  const threadsById = new Map(index.threads.map((thread) => [thread.id, thread] as const));
  const threads = new Map(
    index.threads
      .filter((thread) => thread.project && localProjectIds.includes(thread.project))
      .map((thread) => [thread.id, thread] as const),
  );
  // A previous sync can have stored the local project while leaving the
  // Stellarsue project unset. Reuse the server's local-thread identifiers to
  // rebind those records even when the reader now reports the thread as
  // projectless.
  try {
    const remoteThreads = await fetchRemoteLocalCodexThreads();
    for (const remote of remoteThreads) {
      if (!remote.local_project_id || !localProjectIds.includes(remote.local_project_id)) continue;
      const local = threadsById.get(remote.local_thread_id);
      if (local) threads.set(local.id, local);
    }
  } catch (error) {
    console.warn("[local-codex] remote project matching failed", error);
  }
  return syncLocalCodexThreads([...threads.values()], readLocalCodexProjectLinks(), project.id);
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

export function localCodexThreadHref(
  thread: LocalCodexThread,
  baseHref = "/auth/local-codex/",
): string {
  const params = new URLSearchParams({ thread: thread.id });
  if (thread.project) params.set("project", thread.project);
  return `${baseHref.replace(/\/+$/, "")}/#${params.toString()}`;
}
