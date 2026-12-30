-- Look up a user's workspace allowances when enforcing the instance-wide total.
CREATE INDEX CONCURRENTLY IF NOT EXISTS account_token_quota_user_idx
    ON account_token_quota (user_id);
