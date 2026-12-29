CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_retrieval_run_session_created ON rag_retrieval_run (workspace_id, chat_session_id, created_at DESC);
