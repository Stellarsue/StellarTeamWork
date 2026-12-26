CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_entry_user
    ON accounting_entry (user_id, id);
