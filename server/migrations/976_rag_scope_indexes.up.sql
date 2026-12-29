CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_scope_workspace_kind ON rag_scope (workspace_id, kind, status);
