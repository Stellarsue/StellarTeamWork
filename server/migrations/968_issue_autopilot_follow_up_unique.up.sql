CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_issue_autopilot_follow_up
    ON issue_autopilot_follow_up (workspace_id, issue_id, autopilot_id);
