CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_scope_subjects ON rag_scope (workspace_id, project_id, chat_folder_id, chat_session_id);
