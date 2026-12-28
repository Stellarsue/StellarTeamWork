CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_category_workspace_user_name
    ON accounting_category (workspace_id, user_id, lower(name));
