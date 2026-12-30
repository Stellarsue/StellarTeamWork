-- Instance-wide token allowances for registered users. Workspace member
-- allowances are capped by this total; a NULL token_limit means unlimited.
CREATE TABLE IF NOT EXISTS user_token_quota (
    user_id UUID PRIMARY KEY,
    token_limit BIGINT CHECK (token_limit IS NULL OR token_limit >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Workspace allowances whose membership is gone (or is now a guest) must not
-- keep counting against the user's total. New removals release the row in the
-- membership-removal transaction.
DELETE FROM account_token_quota aq
WHERE NOT EXISTS (
    SELECT 1
    FROM member m
    WHERE m.workspace_id = aq.workspace_id
      AND m.user_id = aq.user_id
      AND m.role <> 'guest'
);
