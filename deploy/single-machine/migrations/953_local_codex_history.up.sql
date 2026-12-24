-- A server-side copy of a user's local Codex history.
-- The source files remain on the local computer. These rows are explicitly
-- owned by the account that uploaded them and are not shared through the
-- workspace unless a future feature adds that policy.
CREATE TABLE local_codex_thread (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id       UUID NOT NULL,
    user_id            UUID NOT NULL,
    source_id          TEXT NOT NULL,
    local_thread_id    TEXT NOT NULL,
    local_project_id   TEXT,
    project_id         UUID,
    title              TEXT NOT NULL DEFAULT '',
    model              TEXT,
    git_branch         TEXT,
    local_updated_at_ms BIGINT,
    archived           BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    synced_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, user_id, source_id, local_thread_id)
);

CREATE TABLE local_codex_message (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id         UUID NOT NULL,
    ordinal           INT NOT NULL,
    role              TEXT NOT NULL,
    content           TEXT NOT NULL,
    local_created_at_ms BIGINT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (thread_id, ordinal)
);
