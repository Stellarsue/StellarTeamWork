CREATE INDEX CONCURRENTLY idx_issue_view_issue_workspace_issue
    ON issue_view_issue (workspace_id, issue_id, view_id);
