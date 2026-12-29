CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_scope_folder_unique
    ON rag_scope (workspace_id, chat_folder_id, COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE kind = 'chat_folder' AND chat_folder_id IS NOT NULL;
