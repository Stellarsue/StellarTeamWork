CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_entry_workspace_user_occurred
    ON accounting_entry (workspace_id, user_id, occurred_at DESC, id DESC);
