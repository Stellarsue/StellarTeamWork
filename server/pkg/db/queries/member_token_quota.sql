-- name: GetMemberTokenQuota :one
-- A missing quota row and a NULL token_limit both mean no explicit cap.
-- Usage is attributed to the accountable human, falling back to the originator
-- for older task rows that predate accountable_user_id.
SELECT
    q.token_limit,
    COALESCE((
        SELECT SUM(tu.input_tokens + tu.output_tokens + tu.cache_read_tokens + tu.cache_write_tokens)::bigint
        FROM task_usage tu
        JOIN agent_task_queue atq ON atq.id = tu.task_id
        JOIN agent a ON a.id = atq.agent_id
        WHERE a.workspace_id = sqlc.arg(workspace_id)
          AND COALESCE(atq.accountable_user_id, atq.originator_user_id) = sqlc.arg(user_id)
    ), 0)::bigint AS token_used
FROM (
    SELECT
        sqlc.arg(workspace_id)::uuid AS workspace_id,
        sqlc.arg(user_id)::uuid AS user_id
) scope
LEFT JOIN account_token_quota q
  ON q.workspace_id = scope.workspace_id AND q.user_id = scope.user_id;

-- name: SetMemberTokenQuota :exec
INSERT INTO account_token_quota (workspace_id, user_id, token_limit, updated_at)
VALUES (
    sqlc.arg(workspace_id),
    sqlc.arg(user_id),
    sqlc.narg(token_limit),
    now()
)
ON CONFLICT (workspace_id, user_id) DO UPDATE SET
    token_limit = EXCLUDED.token_limit,
    updated_at = now();

-- name: DeleteMemberTokenQuota :exec
-- A member's workspace allowance is released when the member leaves or is
-- demoted to a guest, so it stops counting against the user's total quota.
DELETE FROM account_token_quota
WHERE workspace_id = sqlc.arg(workspace_id)
  AND user_id = sqlc.arg(user_id);
