-- name: GetIssueViewSummary :one
SELECT * FROM issue_view_summary
WHERE workspace_id = $1 AND view_id = $2;

-- name: GetIssueViewSummaryByID :one
SELECT * FROM issue_view_summary
WHERE workspace_id = $1 AND id = $2;

-- name: GetIssueViewSummaryByChatSession :one
SELECT * FROM issue_view_summary
WHERE workspace_id = $1 AND chat_session_id = $2 AND status = 'pending';

-- name: UpsertIssueViewSummary :one
INSERT INTO issue_view_summary (
    workspace_id, view_id, creator_id, agent_id, chat_session_id,
    generation, status, snapshot, content, task_count, completed_task_count,
    started_at, completed_at, updated_at
)
VALUES ($1, $2, $3, $4, $5, 1, 'pending', $6, NULL, $7, $8, now(), NULL, now())
ON CONFLICT (workspace_id, view_id) DO UPDATE SET
    creator_id = EXCLUDED.creator_id,
    agent_id = EXCLUDED.agent_id,
    chat_session_id = EXCLUDED.chat_session_id,
    generation = issue_view_summary.generation + 1,
    status = 'pending',
    snapshot = EXCLUDED.snapshot,
    content = NULL,
    task_count = EXCLUDED.task_count,
    completed_task_count = EXCLUDED.completed_task_count,
    started_at = now(),
    completed_at = NULL,
    updated_at = now()
RETURNING *;

-- name: ListPendingIssueViewSummariesForCreator :many
SELECT * FROM issue_view_summary
WHERE workspace_id = $1 AND creator_id = $2 AND status = 'pending'
ORDER BY updated_at ASC;

-- name: CompleteIssueViewSummary :one
UPDATE issue_view_summary SET
    status = $5,
    content = $6,
    completed_at = now(),
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND creator_id = $3
  AND generation = $4 AND status = 'pending'
RETURNING *;
