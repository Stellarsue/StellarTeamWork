-- Allow create_issue autopilots to add each created issue to a manual saved view.
-- Issue views deliberately have no database foreign keys, so application
-- transactions clear this reference when a view is removed.
ALTER TABLE autopilot
    ADD COLUMN IF NOT EXISTS issue_view_id UUID;

CREATE INDEX IF NOT EXISTS idx_autopilot_issue_view ON autopilot(issue_view_id);
