CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_chat_folder_owner
    ON chat_folder (workspace_id, creator_id, created_at, id);
