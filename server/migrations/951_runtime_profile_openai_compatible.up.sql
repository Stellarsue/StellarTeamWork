-- OpenAI-compatible runtime profiles keep their endpoint metadata separate
-- from the launch command and keep the API key in the sealed environment
-- column. There are no database foreign keys or cascades here.
ALTER TABLE runtime_profile
    ADD COLUMN IF NOT EXISTS profile_kind TEXT NOT NULL DEFAULT 'cli',
    ADD COLUMN IF NOT EXISTS openai_base_url TEXT,
    ADD COLUMN IF NOT EXISTS openai_model TEXT,
    ADD COLUMN IF NOT EXISTS env JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS env_sealed BYTEA;

ALTER TABLE runtime_profile
    DROP CONSTRAINT IF EXISTS runtime_profile_kind_check,
    ADD CONSTRAINT runtime_profile_kind_check
    CHECK (profile_kind IN ('cli', 'openai_compatible')) NOT VALID;
