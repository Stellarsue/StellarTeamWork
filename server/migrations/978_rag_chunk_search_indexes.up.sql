CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_rag_chunk_search_vector ON rag_chunk USING GIN (search_vector);
