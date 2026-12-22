-- Restore the previous launch contract for a rollback to the CLI-based server.
UPDATE runtime_profile
SET runtime_type = 'codex', protocol_family = 'codex', command_name = 'codex',
    fixed_args = jsonb_build_array(
        '-c', 'model_provider=multica_openai_compatible',
        '-c', 'model_providers.multica_openai_compatible.name="OpenAI Compatible"',
        '-c', 'model_providers.multica_openai_compatible.base_url=' || to_json(openai_base_url)::text,
        '-c', 'model_providers.multica_openai_compatible.env_key="MULTICA_OPENAI_COMPATIBLE_API_KEY"',
        '-c', 'model=' || to_json(openai_model)::text
    ), updated_at = now()
WHERE profile_kind = 'openai_compatible';

UPDATE agent_runtime r
SET provider = 'codex', updated_at = now()
FROM runtime_profile p
WHERE r.profile_id = p.id AND r.workspace_id = p.workspace_id
    AND p.profile_kind = 'openai_compatible';

ALTER TABLE runtime_profile
    DROP CONSTRAINT IF EXISTS runtime_profile_protocol_family_check,
    ADD CONSTRAINT runtime_profile_protocol_family_check
    CHECK (protocol_family IN (
        'claude',
        'codebuddy',
        'codex',
        'copilot',
        'opencode',
        'codearts',
        'openclaw',
        'hermes',
        'pi',
        'cursor',
        'kimi',
        'reasonix',
        'dsh',
        'kiro',
        'antigravity',
        'qoder',
        'qoderclicn',
        'traecli',
        'deveco',
        'grok',
        'qwen',
        'qwenpaw',
        'mcode',
        'muse',
        'dim',
        'zeroclaw',
        'devin',
        'zcode',
        'droid',
        'amp'
    )) NOT VALID;
