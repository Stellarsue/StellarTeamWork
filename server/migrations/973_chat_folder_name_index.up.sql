CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_chat_folder_owner_name
    ON chat_folder (workspace_id, creator_id, lower(name));
