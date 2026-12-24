CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_local_codex_thread_workspace_user_project
    ON local_codex_thread (workspace_id, user_id, project_id, updated_at DESC);
