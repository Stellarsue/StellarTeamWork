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
