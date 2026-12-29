-- Personal folders for the Chat history sidebar. These folders are separate
-- from workspace projects and intentionally have no foreign keys so cleanup is
-- handled by the application while existing chat writes stay online.
CREATE TABLE chat_folder (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    creator_id UUID NOT NULL,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE chat_session
    ADD COLUMN IF NOT EXISTS chat_folder_id UUID;
