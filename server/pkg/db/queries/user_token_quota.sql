-- name: GetUserTokenQuota :one
-- Instance-wide quota plus all-time token usage and the sum of workspace
-- member allowances already assigned from this total.
SELECT
    q.token_limit,
    COALESCE((
        SELECT SUM(tu.input_tokens + tu.output_tokens + tu.cache_read_tokens + tu.cache_write_tokens)::bigint
        FROM task_usage tu
        JOIN agent_task_queue atq ON atq.id = tu.task_id
        WHERE COALESCE(atq.accountable_user_id, atq.originator_user_id) = sqlc.arg(user_id)
    ), 0)::bigint AS token_used,
    COALESCE((
        SELECT SUM(aq.token_limit)::bigint
        FROM account_token_quota aq
        WHERE aq.user_id = sqlc.arg(user_id)
          AND aq.token_limit IS NOT NULL
    ), 0)::bigint AS token_allocated
FROM (SELECT sqlc.arg(user_id)::uuid AS user_id) scope
LEFT JOIN user_token_quota q ON q.user_id = scope.user_id;

-- name: SetUserTokenQuota :exec
INSERT INTO user_token_quota (user_id, token_limit, updated_at)
VALUES (sqlc.arg(user_id), sqlc.narg(token_limit), now())
ON CONFLICT (user_id) DO UPDATE SET
    token_limit = EXCLUDED.token_limit,
    updated_at = now();

-- name: ListInstanceUsers :many
-- Every live registered account, including users with no workspace yet.
SELECT
    u.id,
    u.name,
    u.email,
    u.avatar_url,
    u.created_at,
    u.updated_at,
    u.disabled_at,
    (u.password_hash IS NOT NULL) AS has_password,
    q.token_limit,
    COALESCE(usage.token_used, 0)::bigint AS token_used,
    COALESCE(alloc.token_allocated, 0)::bigint AS token_allocated
FROM "user" u
LEFT JOIN user_token_quota q ON q.user_id = u.id
LEFT JOIN (
    SELECT
        COALESCE(atq.accountable_user_id, atq.originator_user_id) AS user_id,
        SUM(tu.input_tokens + tu.output_tokens + tu.cache_read_tokens + tu.cache_write_tokens)::bigint AS token_used
    FROM task_usage tu
    JOIN agent_task_queue atq ON atq.id = tu.task_id
    WHERE COALESCE(atq.accountable_user_id, atq.originator_user_id) IS NOT NULL
    GROUP BY 1
) usage ON usage.user_id = u.id
LEFT JOIN (
    SELECT user_id, SUM(token_limit)::bigint AS token_allocated
    FROM account_token_quota
    WHERE token_limit IS NOT NULL
    GROUP BY user_id
) alloc ON alloc.user_id = u.id
WHERE u.deleted_at IS NULL
ORDER BY u.created_at DESC, u.id;

-- name: GetInstanceUser :one
SELECT
    u.id,
    u.name,
    u.email,
    u.avatar_url,
    u.created_at,
    u.updated_at,
    u.disabled_at,
    (u.password_hash IS NOT NULL) AS has_password,
    q.token_limit,
    COALESCE((
        SELECT SUM(tu.input_tokens + tu.output_tokens + tu.cache_read_tokens + tu.cache_write_tokens)::bigint
        FROM task_usage tu
        JOIN agent_task_queue atq ON atq.id = tu.task_id
        WHERE COALESCE(atq.accountable_user_id, atq.originator_user_id) = u.id
    ), 0)::bigint AS token_used,
    COALESCE((
        SELECT SUM(aq.token_limit)::bigint
        FROM account_token_quota aq
        WHERE aq.user_id = u.id
          AND aq.token_limit IS NOT NULL
    ), 0)::bigint AS token_allocated
FROM "user" u
LEFT JOIN user_token_quota q ON q.user_id = u.id
WHERE u.id = sqlc.arg(user_id)
  AND u.deleted_at IS NULL;

-- name: UpdateInstanceUser :one
UPDATE "user" SET
    name = sqlc.arg(name),
    email = lower(trim(sqlc.arg(email))),
    updated_at = now()
WHERE id = sqlc.arg(id)
  AND deleted_at IS NULL
RETURNING id, name, email, avatar_url, created_at, updated_at, onboarded_at, onboarding_questionnaire, cloud_waitlist_email, cloud_waitlist_reason, starter_content_state, language, profile_description, timezone, whats_new_seen_version, star_prompt_shown_count, star_prompt_last_shown_at, star_prompt_starred_at, deleted_at, disabled_at, github_user_id, github_login, git_name, git_email;

-- name: SetInstanceUserPassword :one
UPDATE "user" SET
    password_hash = crypt(sqlc.arg(password), gen_salt('bf', 12)),
    updated_at = now()
WHERE id = sqlc.arg(id)
  AND deleted_at IS NULL
RETURNING id, name, email, avatar_url, created_at, updated_at, onboarded_at, onboarding_questionnaire, cloud_waitlist_email, cloud_waitlist_reason, starter_content_state, language, profile_description, timezone, whats_new_seen_version, star_prompt_shown_count, star_prompt_last_shown_at, star_prompt_starred_at, deleted_at, disabled_at, github_user_id, github_login, git_name, git_email;

-- name: ListInstanceUserMemberships :many
SELECT
    m.user_id,
    m.workspace_id,
    w.name AS workspace_name,
    w.slug AS workspace_slug,
    m.role
FROM member m
JOIN workspace w ON w.id = m.workspace_id
WHERE m.user_id = ANY(sqlc.arg(user_ids)::uuid[])
ORDER BY w.name, w.id;
