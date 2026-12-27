-- Issue to automation follow-up relations

-- name: ListIssueAutopilotFollowUps :many
SELECT *
FROM issue_autopilot_follow_up
WHERE workspace_id = $1
  AND issue_id = $2
ORDER BY created_at ASC, id ASC;

-- name: GetIssueAutopilotFollowUp :one
SELECT *
FROM issue_autopilot_follow_up
WHERE id = $1
  AND workspace_id = $2
  AND issue_id = $3;

-- name: UpsertIssueAutopilotFollowUp :one
INSERT INTO issue_autopilot_follow_up (
    id, workspace_id, issue_id, autopilot_id, created_by_type, created_by_id, status
)
VALUES ($1, $2, $3, $4, $5, $6, 'pending')
ON CONFLICT (workspace_id, issue_id, autopilot_id) DO UPDATE SET
    -- A failed attempt can be retried as a fresh run. Keep the relation id
    -- stable while it is pending or already triggered so duplicate requests
    -- cannot create a second dispatch.
    id = CASE
        WHEN issue_autopilot_follow_up.status = 'failed' THEN EXCLUDED.id
        ELSE issue_autopilot_follow_up.id
    END,
    created_by_type = EXCLUDED.created_by_type,
    created_by_id = EXCLUDED.created_by_id,
    status = 'pending',
    triggered_at = NULL,
    failure_reason = NULL,
    updated_at = now()
RETURNING *;

-- name: ClaimIssueAutopilotFollowUps :many
UPDATE issue_autopilot_follow_up
SET status = 'triggered',
    triggered_at = now(),
    updated_at = now()
WHERE workspace_id = $1
  AND issue_id = $2
  AND status = 'pending'
RETURNING *;

-- name: MarkIssueAutopilotFollowUpFailed :one
UPDATE issue_autopilot_follow_up
SET status = 'failed',
    failure_reason = $4,
    updated_at = now()
WHERE id = $1
  AND workspace_id = $2
  AND issue_id = $3
RETURNING *;

-- name: DeleteIssueAutopilotFollowUp :exec
DELETE FROM issue_autopilot_follow_up
WHERE workspace_id = $1
  AND issue_id = $2
  AND autopilot_id = $3;
