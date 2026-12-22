-- Preserve the profile, machine binding, and secret while retiring the CLI launch arguments.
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
    ) OR (profile_kind = 'openai_compatible' AND protocol_family = 'openai_compatible')) NOT VALID;

UPDATE runtime_profile
SET runtime_type = 'openai_compatible', protocol_family = 'openai_compatible',
    command_name = '', fixed_args = '[]'::jsonb, updated_at = now()
WHERE profile_kind = 'openai_compatible';

UPDATE agent_runtime r
SET provider = 'openai_compatible', updated_at = now()
FROM runtime_profile p
WHERE r.profile_id = p.id AND r.workspace_id = p.workspace_id
    AND p.profile_kind = 'openai_compatible';
