CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_local_codex_message_thread_ordinal
    ON local_codex_message (thread_id, ordinal);
