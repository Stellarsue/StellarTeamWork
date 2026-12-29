CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_chat_session_chat_folder
    ON chat_session (chat_folder_id)
    WHERE chat_folder_id IS NOT NULL;
