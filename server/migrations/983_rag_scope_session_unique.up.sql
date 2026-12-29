CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_scope_session_unique
    ON rag_scope (workspace_id, chat_session_id)
    WHERE kind = 'chat_session' AND chat_session_id IS NOT NULL;
