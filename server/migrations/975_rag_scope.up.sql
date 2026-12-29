-- RAG scope metadata and source membership.
--
-- These tables intentionally use application-managed soft references. Chat
-- folders and sessions already use the same pattern, and keeping the RAG
-- tables independent lets indexing jobs survive ordinary chat cleanup while
-- the service performs bounded, explicit cleanup.
CREATE TABLE rag_scope (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('project', 'chat_folder', 'chat_session')),
    project_id UUID,
    chat_folder_id UUID,
    chat_session_id UUID,
    owner_id UUID,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    settings JSONB NOT NULL DEFAULT '{}',
    revision BIGINT NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'deleted')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (kind = 'project' AND project_id IS NOT NULL AND chat_folder_id IS NULL AND chat_session_id IS NULL)
        OR (kind = 'chat_folder' AND chat_folder_id IS NOT NULL AND chat_session_id IS NULL)
        OR (kind = 'chat_session' AND chat_session_id IS NOT NULL AND chat_folder_id IS NULL)
    )
);

CREATE TABLE rag_source (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('chat_message', 'attachment', 'doc', 'issue', 'comment', 'project_resource', 'text')),
    source_ref JSONB NOT NULL DEFAULT '{}',
    content_hash TEXT NOT NULL,
    source_revision TEXT NOT NULL DEFAULT '1',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'indexed', 'failed', 'deleted')),
    error TEXT,
    acl_revision BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, source_type, content_hash, source_revision)
);

CREATE TABLE rag_scope_source (
    workspace_id UUID NOT NULL,
    scope_id UUID NOT NULL,
    source_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_id, source_id)
);

CREATE TABLE rag_chunk (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    source_id UUID NOT NULL,
    chunk_index INT NOT NULL,
    content TEXT NOT NULL,
    search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
    token_count INT NOT NULL DEFAULT 0,
    metadata JSONB NOT NULL DEFAULT '{}',
    index_version TEXT NOT NULL DEFAULT 'fts-v1',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_id, chunk_index, index_version)
);

CREATE TABLE rag_retrieval_run (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    task_id UUID,
    chat_session_id UUID NOT NULL,
    query TEXT NOT NULL,
    scope_ids UUID[] NOT NULL DEFAULT '{}',
    chunk_ids UUID[] NOT NULL DEFAULT '{}',
    results JSONB NOT NULL DEFAULT '[]',
    policy_revision TEXT NOT NULL DEFAULT 'fts-v1',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
