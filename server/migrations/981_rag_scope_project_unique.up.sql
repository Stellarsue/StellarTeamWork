CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_scope_project_unique
    ON rag_scope (workspace_id, project_id)
    WHERE kind = 'project' AND project_id IS NOT NULL;
