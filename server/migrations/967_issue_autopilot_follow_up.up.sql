-- A durable relation between a task and an automation that should run after
-- the task reaches done. Relationships are validated in the application layer
-- so workspace and project visibility rules stay consistent with the API.
CREATE TABLE issue_autopilot_follow_up (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    issue_id UUID NOT NULL,
    autopilot_id UUID NOT NULL,
    created_by_type TEXT NOT NULL CHECK (created_by_type IN ('member')),
    created_by_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'triggered', 'failed')),
    triggered_at TIMESTAMPTZ,
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE autopilot_run DROP CONSTRAINT IF EXISTS autopilot_run_source_check;
ALTER TABLE autopilot_run ADD CONSTRAINT autopilot_run_source_check
    CHECK (source IN ('schedule', 'manual', 'webhook', 'api', 'follow_up'));
