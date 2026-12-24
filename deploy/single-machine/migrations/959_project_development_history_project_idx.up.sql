CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_project_development_history_workspace_project
    ON project_development_history (workspace_id, project_id);
