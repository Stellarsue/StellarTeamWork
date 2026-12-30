-- Per-workspace token allowances for human accounts.
-- NULL token_limit means no explicit cap. Relationships are maintained by the
-- application because account deletion and workspace cleanup are asynchronous.
CREATE TABLE IF NOT EXISTS account_token_quota (
    workspace_id UUID NOT NULL,
    user_id UUID NOT NULL,
    token_limit BIGINT CHECK (token_limit IS NULL OR token_limit >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS account_token_quota_user_idx
    ON account_token_quota (user_id);
