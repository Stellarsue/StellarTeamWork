-- This table was briefly shipped under an earlier migration number. Keep the
-- create idempotent so an existing self-hosted database can record the current
-- migration number without dropping or rebuilding its history.
CREATE TABLE IF NOT EXISTS project_development_history (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id       UUID NOT NULL,
    project_id         UUID NOT NULL,
    created_by_user_id UUID NOT NULL,
    agent_id           UUID NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    refreshed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, project_id)
);
