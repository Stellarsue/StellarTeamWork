/** A source returned by the workspace RAG debug endpoint. */
export interface RagDebugHit {
  source_id: string | null;
  source_type: string;
  scope_key: string;
  title: string;
  content: string;
  score: number;
  [key: string]: unknown;
}

/** The normalized response used by the settings RAG inspector. */
export interface RagDebugResponse {
  query: string;
  policy_revision: string;
  scope_keys: string[];
  hits: RagDebugHit[];
  token_count: number;
  status: string;
}

export interface DebugWorkspaceRagRequest {
  sessionId: string;
  query: string;
  topK?: number;
  maxTokens?: number;
}

export interface DebugWorkspaceRagScopeRequest {
  query: string;
  topK?: number;
  maxTokens?: number;
}

/** Counts of the RAG rows visible to the requesting owner/admin. */
export interface RagLibraryStats {
  scope_count: number;
  enabled_scope_count: number;
  source_count: number;
  indexed_source_count: number;
  chunk_count: number;
  transcript_message_count: number;
  retrieval_run_count: number;
}

/** One server-enforced retrieval namespace stored in the workspace. */
export interface RagScopeView {
  id: string;
  kind: string;
  workspace_id: string;
  project_id: string;
  folder_id: string;
  session_id: string;
  owner_id: string;
  enabled: boolean;
  status: string;
  revision: number;
  settings: Record<string, unknown>;
  source_count: number;
  chunk_count: number;
  transcript_message_count: number;
  label: string;
  updated_at: string;
}

/** An indexed knowledge source attached to at least one visible scope. */
export interface RagSourceSummary {
  id: string;
  source_type: string;
  source_ref: Record<string, unknown>;
  title: string;
  content_hash: string;
  source_revision: string;
  status: string;
  error?: string;
  chunk_count: number;
  scope_keys: string[];
  scope_ids: string[];
  updated_at: string;
}

/** One recorded retrieval run without its hit payload. */
export interface RagRetrievalRunSummary {
  id: string;
  task_id?: string;
  chat_session_id: string;
  session_title: string;
  query: string;
  hit_count: number;
  scope_count: number;
  chunk_count: number;
  policy_revision: string;
  created_at: string;
}

export interface RagLibraryResponse {
  stats: RagLibraryStats;
  scopes: RagScopeView[];
  sources: RagSourceSummary[];
  runs: RagRetrievalRunSummary[];
}

export interface RagScopeDetailResponse {
  scope: RagScopeView;
  sources: RagSourceSummary[];
  runs: RagRetrievalRunSummary[];
}

export interface RagSourceChunk {
  id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  index_version: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface RagSourceDetailResponse {
  source: RagSourceSummary;
  chunks: RagSourceChunk[];
}

export interface RagRetrievalRunDetailResponse {
  id: string;
  task_id?: string;
  chat_session_id: string;
  session_title: string;
  query: string;
  scope_ids: string[];
  scope_keys: string[];
  chunk_ids: string[];
  hits: RagDebugHit[];
  token_count: number;
  policy_revision: string;
  status: string;
  created_at: string;
}
