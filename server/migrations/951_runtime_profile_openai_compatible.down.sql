ALTER TABLE runtime_profile
    DROP CONSTRAINT IF EXISTS runtime_profile_kind_check,
    DROP COLUMN IF EXISTS env_sealed,
    DROP COLUMN IF EXISTS env,
    DROP COLUMN IF EXISTS openai_model,
    DROP COLUMN IF EXISTS openai_base_url,
    DROP COLUMN IF EXISTS profile_kind;
