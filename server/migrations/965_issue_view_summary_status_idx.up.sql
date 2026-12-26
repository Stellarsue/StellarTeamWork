CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_view_summary_status
    ON issue_view_summary (workspace_id, creator_id, status, updated_at DESC);
