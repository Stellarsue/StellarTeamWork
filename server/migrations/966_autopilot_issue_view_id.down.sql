DROP INDEX IF EXISTS idx_autopilot_issue_view;

ALTER TABLE autopilot
    DROP COLUMN IF EXISTS issue_view_id;
