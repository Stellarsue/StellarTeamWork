-- name: CreateIssueView :one
INSERT INTO issue_view (
    workspace_id, owner_id, name, scope_type, scope_id, scope_variant,
    visibility, definition_version, query, display, assignment_mode
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
RETURNING *;

-- name: ListIssueViewsForUser :many
-- One surface's selector list: the caller's own views plus workspace-shared
-- ones, for a single (scope_type, scope_id) container. scope_id is NULL for
-- workspace and my scopes, so compare NULL-safely.
SELECT * FROM issue_view
WHERE workspace_id = $1
  AND scope_type = $2
  AND scope_id IS NOT DISTINCT FROM sqlc.narg('scope_id')::uuid
  AND (owner_id = $3 OR visibility = 'workspace')
ORDER BY created_at ASC
-- Hard response cap: the bar/panel are not built for more than this, and
-- every row carries full query/display JSON. The create quota keeps real
-- data far below it; the LIMIT is the abuse backstop.
LIMIT 200;

-- name: ListAllIssueViewsForUser :many
-- Every view the caller can open, across all scopes: the All views
-- directory and the sidebar's starred list resolve against this.
SELECT * FROM issue_view
WHERE workspace_id = $1
  AND (owner_id = $2 OR visibility = 'workspace')
ORDER BY created_at ASC
LIMIT 500;

-- name: CountIssueViewsByOwner :one
SELECT COUNT(*) FROM issue_view
WHERE workspace_id = $1 AND owner_id = $2;

-- name: GetIssueView :one
-- Defense-in-depth: workspace_id is a SQL-layer tenant guard. Authorization
-- (owner vs shared) happens in the handler so unauthorized reads 404.
SELECT * FROM issue_view
WHERE id = $1 AND workspace_id = $2;

-- Autopilot saves and dispatches lock the view while validating it and adding
-- an issue membership. This serializes those writes with view deletion.
-- name: LockIssueViewForUpdate :one
SELECT * FROM issue_view
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;

-- name: UpdateIssueView :one
-- Optimistic concurrency: the row only updates when the caller's revision
-- matches; zero rows back means either a stale revision (409) or a vanished
-- view (404) — the handler re-reads to tell them apart.
UPDATE issue_view SET
    name = $3,
    visibility = $4,
    scope_variant = $5,
    query = $6,
    display = $7,
    revision = revision + 1,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND revision = $8
RETURNING *;

-- name: DeleteIssueView :one
-- Every view delete sweeps its sidebar pins in the same statement: a pin
-- whose view is gone is invisible in the UI (view pins never auto-unpin)
-- and would otherwise be unremovable forever.
WITH deleted AS (
    DELETE FROM issue_view
    WHERE issue_view.id = $1 AND issue_view.workspace_id = $2
    RETURNING issue_view.id
),
swept_issue_memberships AS (
    DELETE FROM issue_view_issue
    WHERE issue_view_issue.view_id IN (SELECT deleted.id FROM deleted)
),
swept_pins AS (
    DELETE FROM pinned_item
    WHERE pinned_item.item_type = 'view'
      AND pinned_item.workspace_id = $2
      AND pinned_item.item_id IN (SELECT deleted.id FROM deleted)
),
swept_summaries AS (
    DELETE FROM issue_view_summary
    WHERE issue_view_summary.view_id IN (SELECT deleted.id FROM deleted)
),
cleared_autopilots AS (
    UPDATE autopilot
    SET issue_view_id = NULL, updated_at = now()
    WHERE issue_view_id IN (SELECT deleted.id FROM deleted)
    RETURNING id
)
SELECT deleted.id
FROM deleted
CROSS JOIN (SELECT count(*) FROM cleared_autopilots) AS cleared;

-- name: ListIssueViewsForIssue :many
SELECT v.*
FROM issue_view v
JOIN issue_view_issue membership ON membership.view_id = v.id
WHERE v.workspace_id = $1
  AND membership.workspace_id = $1
  AND membership.issue_id = $2
  AND (v.owner_id = $3 OR v.visibility = 'workspace')
ORDER BY v.created_at ASC;

-- name: AddIssueViewIssue :exec
INSERT INTO issue_view_issue (workspace_id, view_id, issue_id)
VALUES ($1, $2, $3)
ON CONFLICT (view_id, issue_id) DO NOTHING;

-- name: DeleteIssueViewIssue :execrows
DELETE FROM issue_view_issue
WHERE workspace_id = $1 AND view_id = $2 AND issue_id = $3;

-- name: DeleteIssueViewsByProjectScope :exec
-- Project deletion cleanup: called inside DeleteProject's application
-- transaction so project views never outlive their surface. Their sidebar
-- pins fall in the same statement (see DeleteIssueView).
WITH deleted AS (
    DELETE FROM issue_view
    WHERE issue_view.workspace_id = $1 AND issue_view.scope_type = 'project' AND issue_view.scope_id = $2
    RETURNING issue_view.id
),
swept_issue_memberships AS (
    DELETE FROM issue_view_issue
    WHERE issue_view_issue.view_id IN (SELECT deleted.id FROM deleted)
),
cleared_autopilots AS (
    UPDATE autopilot
    SET issue_view_id = NULL, updated_at = now()
    WHERE issue_view_id IN (SELECT deleted.id FROM deleted)
    RETURNING id
)
DELETE FROM pinned_item
WHERE pinned_item.item_type = 'view'
  AND pinned_item.workspace_id = $1
  AND pinned_item.item_id IN (SELECT deleted.id FROM deleted);

-- name: DeletePrivateIssueViewsByOwner :exec
-- Member removal: a departed member's private views are unreachable by every
-- remaining member while still consuming their quota — same rule as private
-- quick actions. Shared views are workspace furniture and survive. Pins on
-- the deleted views fall in the same statement (see DeleteIssueView).
WITH deleted AS (
    DELETE FROM issue_view
    WHERE issue_view.workspace_id = $1 AND issue_view.owner_id = $2 AND issue_view.visibility = 'private'
    RETURNING issue_view.id
),
swept_issue_memberships AS (
    DELETE FROM issue_view_issue
    WHERE issue_view_issue.view_id IN (SELECT deleted.id FROM deleted)
),
cleared_autopilots AS (
    UPDATE autopilot
    SET issue_view_id = NULL, updated_at = now()
    WHERE issue_view_id IN (SELECT deleted.id FROM deleted)
    RETURNING id
)
DELETE FROM pinned_item
WHERE pinned_item.item_type = 'view'
  AND pinned_item.workspace_id = $1
  AND pinned_item.item_id IN (SELECT deleted.id FROM deleted);

-- name: DeleteIssueViewPreferencesByUser :exec
DELETE FROM issue_view_preference
WHERE workspace_id = $1 AND user_id = $2;
