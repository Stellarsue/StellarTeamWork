export type LocalCodexMessageRole = "user" | "assistant" | "progress";

export interface LocalCodexMessageRecord {
  ordinal: number;
  role: LocalCodexMessageRole;
  text: string;
  time: number | null;
}

export interface LocalCodexThreadRecord {
  id: string;
  source_id: string;
  local_thread_id: string;
  local_project_id: string | null;
  project_id: string | null;
  title: string;
  updated: number | null;
  archived: boolean;
  model: string | null;
  branch: string | null;
}

export interface LocalCodexThreadDetail extends LocalCodexThreadRecord {
  messages: LocalCodexMessageRecord[];
}

export interface SyncLocalCodexThreadMessage {
  ordinal: number;
  role: LocalCodexMessageRole;
  text: string;
  time: number | null;
}

export interface SyncLocalCodexThreadRequest {
  source_id: string;
  local_thread_id: string;
  local_project_id?: string | null;
  project_id?: string | null;
  title?: string;
  updated?: number | null;
  archived?: boolean;
  model?: string | null;
  branch?: string | null;
  messages: SyncLocalCodexThreadMessage[];
}

export interface ListLocalCodexThreadsResponse {
  threads: LocalCodexThreadRecord[];
  total: number;
}
