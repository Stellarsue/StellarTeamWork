package db

import (
	"context"

	"github.com/jackc/pgx/v5/pgtype"
)

const deleteRagSessionDataSQL = `
WITH removed_memberships AS (
    DELETE FROM rag_scope_source
    WHERE workspace_id = $1
      AND scope_id IN (
          SELECT id FROM rag_scope
          WHERE workspace_id = $1
            AND kind = 'chat_session'
            AND chat_session_id = $2
      )
), removed_runs AS (
    DELETE FROM rag_retrieval_run
    WHERE workspace_id = $1
      AND chat_session_id = $2
)
DELETE FROM rag_scope
WHERE workspace_id = $1
  AND kind = 'chat_session'
  AND chat_session_id = $2
`

type DeleteRagSessionDataParams struct {
	WorkspaceID   pgtype.UUID `json:"workspace_id"`
	ChatSessionID pgtype.UUID `json:"chat_session_id"`
}

// DeleteRagSessionData removes the session-owned scope and retrieval audit.
// Sources remain available when a project or folder scope still references them.
func (q *Queries) DeleteRagSessionData(ctx context.Context, arg DeleteRagSessionDataParams) error {
	_, err := q.db.Exec(ctx, deleteRagSessionDataSQL, arg.WorkspaceID, arg.ChatSessionID)
	return err
}
