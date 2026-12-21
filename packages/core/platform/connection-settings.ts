export type ConnectionMode = "local" | "remote";

export interface ConnectionSettings {
  mode: ConnectionMode;
  /** Backend origin used by the browser when local mode is selected. */
  localApiUrl: string;
  /** Backend origin used by the browser when remote mode is selected. */
  remoteApiUrl: string;
}

export const CONNECTION_SETTINGS_KEY = "multica_connection_settings";
// An empty local URL keeps the browser on the frontend origin. The Next.js
// proxy forwards it to the local backend, so auth cookies remain same-origin.
// Users can enter http://localhost:8080 explicitly when they need a direct
// local backend connection.
export const DEFAULT_LOCAL_API_URL = "";

export const DEFAULT_CONNECTION_SETTINGS: ConnectionSettings = {
  mode: "local",
  localApiUrl: DEFAULT_LOCAL_API_URL,
  remoteApiUrl: "",
};

function normalizeUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    const pathname = url.pathname.replace(/\/+$/, "");
    if (pathname.endsWith("/api")) url.pathname = pathname.slice(0, -4) || "/";
    else url.pathname = pathname || "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function sanitizeConnectionSettings(value: unknown): ConnectionSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const mode = input.mode === "remote" ? "remote" : "local";
  return {
    mode,
    localApiUrl: normalizeUrl(input.localApiUrl),
    remoteApiUrl: normalizeUrl(input.remoteApiUrl),
  };
}

export function readConnectionSettings(): ConnectionSettings {
  if (typeof window === "undefined") return DEFAULT_CONNECTION_SETTINGS;
  try {
    const raw = window.localStorage.getItem(CONNECTION_SETTINGS_KEY);
    return raw ? sanitizeConnectionSettings(JSON.parse(raw)) : DEFAULT_CONNECTION_SETTINGS;
  } catch {
    return DEFAULT_CONNECTION_SETTINGS;
  }
}

export function saveConnectionSettings(value: ConnectionSettings): ConnectionSettings {
  const next = sanitizeConnectionSettings(value);
  if (typeof window !== "undefined") {
    window.localStorage.setItem(CONNECTION_SETTINGS_KEY, JSON.stringify(next));
  }
  return next;
}

export function resolveConnectionApiBaseUrl(settings: ConnectionSettings): string {
  return settings.mode === "remote" ? settings.remoteApiUrl : settings.localApiUrl;
}
